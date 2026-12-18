use tauri::{AppHandle, State};

use crate::core::diagnostics::{
    build_report_text, redact_report, CheckResult, DiagnosticsReport, DIAGNOSTICS_TEST_VIDEO_ID,
};
use crate::error::AppResult;
use crate::AppState;

/// Overall budget for `run_diagnostics`; unfinished checks are reported as timed out.
const DIAGNOSTICS_DEADLINE: std::time::Duration = std::time::Duration::from_secs(45);

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn probe_bin_present(specs: &[(String, Option<std::path::PathBuf>)]) -> bool {
    specs.first().is_some_and(|(_, p)| p.is_some())
        || specs
            .iter()
            .any(|(n, p)| n == "yt-dlp (managed)" && p.is_some())
}

/// One compact row: which client table is active and which clients are usable without a PO token.
fn config_row(source: &str, usable: &[String]) -> CheckResult {
    let list = if usable.is_empty() {
        "none".to_string()
    } else {
        usable.join(", ")
    };
    CheckResult::new(
        "resolver config",
        !usable.is_empty(),
        None,
        Some(format!("source: {source}; usable: {list}")),
    )
}

/// Runs all diagnostics checks (tools, resolvers, audio output, recent errors) and returns the
/// structured results plus a redacted plain-text report suitable for copying.
#[tauri::command]
pub async fn run_diagnostics(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<DiagnosticsReport> {
    let deadline = DIAGNOSTICS_DEADLINE;
    let mut tools: Vec<CheckResult> = Vec::new();
    let mut resolvers: Vec<CheckResult> = Vec::new();
    let mut timed_out = false;

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        use crate::core::diagnostics::{check_tool, find_on_path, probe_ytdlp_resolve};
        use std::sync::{Arc, Mutex};

        let managed = crate::plugins::desktop_ytdlp::managed_ytdlp_path(&app)
            .ok()
            .filter(|p| p.is_file());
        let on_path = find_on_path("yt-dlp");

        // Every tool check runs in parallel; each writes its own slot when it finishes so a
        // deadline still leaves the completed ones available.
        let mut specs: Vec<(String, Option<std::path::PathBuf>)> =
            vec![("yt-dlp (PATH)".into(), on_path.clone())];
        if managed.is_some() {
            specs.push(("yt-dlp (managed)".into(), managed.clone()));
        }
        // Recent yt-dlp releases need an external JS runtime to solve YouTube challenges.
        let js_start = specs.len();
        for rt in ["deno", "node", "bun", "qjs"] {
            if let Some(path) = find_on_path(rt) {
                specs.push((format!("JS runtime: {rt}"), Some(path)));
            }
        }
        let tool_slots: Arc<Mutex<Vec<Option<CheckResult>>>> =
            Arc::new(Mutex::new(vec![None; specs.len()]));
        let ytdlp_slot: Arc<Mutex<Option<CheckResult>>> = Arc::new(Mutex::new(None));
        let client_slot: Arc<Mutex<Option<Vec<CheckResult>>>> = Arc::new(Mutex::new(None));
        let probe_bin = on_path.or(managed);

        let run = async {
            let mut set = tokio::task::JoinSet::new();
            for (i, (label, path)) in specs.iter().cloned().enumerate() {
                let slots = Arc::clone(&tool_slots);
                set.spawn(async move {
                    let res = check_tool(&label, path).await;
                    slots.lock().unwrap_or_else(|e| e.into_inner())[i] = Some(res);
                });
            }
            let tools_fut = async { while set.join_next().await.is_some() {} };
            let ytdlp_fut = async {
                if let Some(bin) = probe_bin {
                    let res = probe_ytdlp_resolve(&bin).await;
                    *ytdlp_slot.lock().unwrap_or_else(|e| e.into_inner()) = Some(res);
                }
            };
            let clients_fut = async {
                let (source, usable) = state.ytmusic.client_config_summary().await;
                let clients = state
                    .ytmusic
                    .probe_player_clients(DIAGNOSTICS_TEST_VIDEO_ID)
                    .await;
                let mut rows = vec![config_row(&source, &usable)];
                rows.extend(clients.into_iter().map(|c| {
                    CheckResult::new(
                        format!("resolver: {}", c.client),
                        c.ok,
                        Some(c.elapsed_ms),
                        c.detail,
                    )
                }));
                *client_slot.lock().unwrap_or_else(|e| e.into_inner()) = Some(rows);
            };
            tokio::join!(tools_fut, ytdlp_fut, clients_fut);
        };
        if tokio::time::timeout(deadline, run).await.is_err() {
            timed_out = true;
        }

        let slots = tool_slots.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let mut js_found = false;
        for (i, slot) in slots.into_iter().enumerate() {
            let row = slot.unwrap_or_else(|| CheckResult::timed_out(specs[i].0.clone(), deadline));
            if i >= js_start {
                js_found |= row.ok;
            }
            tools.push(row);
        }
        if !js_found && !timed_out {
            tools.push(CheckResult::new(
                "JS runtime (deno/node/bun/qjs)",
                false,
                None,
                Some("none found on PATH; yt-dlp may fail YouTube challenges".into()),
            ));
        }
        let client_rows = client_slot.lock().unwrap_or_else(|e| e.into_inner()).take();
        match client_rows {
            Some(rows) => resolvers.extend(rows),
            None => resolvers.push(CheckResult::timed_out(
                "resolver: InnerTube clients",
                deadline,
            )),
        }
        let ytdlp_row = ytdlp_slot.lock().unwrap_or_else(|e| e.into_inner()).take();
        match ytdlp_row {
            Some(row) => resolvers.push(row),
            None if probe_bin_present(&specs) => {
                resolvers.push(CheckResult::timed_out("resolver: yt-dlp", deadline))
            }
            None => {}
        }
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = &app;
        let started = std::time::Instant::now();
        let res = tokio::time::timeout(
            deadline,
            state
                .ytmusic
                .probe_player_clients(DIAGNOSTICS_TEST_VIDEO_ID),
        )
        .await;
        match res {
            Ok(clients) => {
                let (source, usable) = state.ytmusic.client_config_summary().await;
                resolvers.push(config_row(&source, &usable));
                for c in clients {
                    resolvers.push(CheckResult::new(
                        format!("resolver: {}", c.client),
                        c.ok,
                        Some(c.elapsed_ms),
                        c.detail,
                    ));
                }
            }
            Err(_) => {
                timed_out = true;
                resolvers.push(CheckResult::timed_out(
                    "resolver: InnerTube clients",
                    deadline,
                ));
            }
        }
        tools.push(CheckResult::new(
            "yt-dlp / JS runtime",
            true,
            Some(started.elapsed().as_millis() as u64),
            Some("managed by the Android audio plugin (see Settings > Update yt-dlp)".into()),
        ));
    }

    let out = state.playback.output_diagnostics().await;
    let mut audio = vec![CheckResult::new(
        format!("backend: {}", out.backend),
        true,
        None,
        None,
    )];
    audio.push(CheckResult::new(
        "output device",
        out.device_name.is_some(),
        None,
        Some(match (&out.device_name, out.sample_rate, out.channels) {
            (Some(n), Some(r), Some(c)) => format!("{n} - {r} Hz, {c} ch"),
            _ => out.note.clone().unwrap_or_else(|| "unknown".into()),
        }),
    ));
    if let Some(resp) = out.engine_responsive {
        audio.push(CheckResult::new(
            "audio engine thread responds",
            resp,
            out.engine_response_ms,
            Some(format!(
                "engine restarts this session: {}",
                out.engine_generation.saturating_sub(1)
            )),
        ));
    }

    let recent_errors: Vec<String> = state
        .playback
        .recent_errors()
        .into_iter()
        .map(|e| {
            let when = chrono::DateTime::from_timestamp(e.timestamp, 0)
                .map(|d| d.format("%H:%M:%S").to_string())
                .unwrap_or_default();
            format!("{when} {}", e.message)
        })
        .collect();

    let report = DiagnosticsReport {
        generated_at: chrono::Utc::now().timestamp(),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        os: format!("{} {}", std::env::consts::OS, std::env::consts::ARCH),
        tools,
        resolvers,
        audio,
        recent_errors,
        timed_out,
        report_text: String::new(),
    };
    // Redact the structured fields too: the UI shows and may copy them directly.
    let mut report = redact_report(&report);
    report.report_text = build_report_text(&report);
    Ok(report)
}

/// Tears down and recreates the audio output so playback can recover without restarting the app.
#[tauri::command]
pub async fn reset_audio_output(state: State<'_, AppState>) -> AppResult<()> {
    state.playback.reset_audio_output().await
}
