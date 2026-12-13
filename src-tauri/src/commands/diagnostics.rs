use tauri::{AppHandle, State};

use crate::core::diagnostics::{
    build_report_text, CheckResult, DiagnosticsReport, DIAGNOSTICS_TEST_VIDEO_ID,
};
use crate::error::AppResult;
use crate::AppState;

/// Runs all diagnostics checks (tools, resolvers, audio output, recent errors) and returns the
/// structured results plus a redacted plain-text report suitable for copying.
#[tauri::command]
pub async fn run_diagnostics(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<DiagnosticsReport> {
    let mut tools: Vec<CheckResult> = Vec::new();
    let mut resolvers: Vec<CheckResult> = Vec::new();

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        use crate::core::diagnostics::{check_tool, find_on_path, probe_ytdlp_resolve};
        let managed = crate::plugins::desktop_ytdlp::managed_ytdlp_path(&app)
            .ok()
            .filter(|p| p.is_file());
        let on_path = find_on_path("yt-dlp");
        tools.push(check_tool("yt-dlp (PATH)", on_path.clone()).await);
        if managed.is_some() {
            tools.push(check_tool("yt-dlp (managed)", managed.clone()).await);
        }
        // Recent yt-dlp releases need an external JS runtime to solve YouTube challenges.
        let mut js_found = false;
        for rt in ["deno", "node", "bun", "qjs"] {
            if let Some(path) = find_on_path(rt) {
                let res = check_tool(&format!("JS runtime: {rt}"), Some(path)).await;
                js_found |= res.ok;
                tools.push(res);
            }
        }
        if !js_found {
            tools.push(CheckResult::new(
                "JS runtime (deno/node/bun/qjs)",
                false,
                None,
                Some("none found on PATH; yt-dlp may fail YouTube challenges".into()),
            ));
        }

        let probe_bin = on_path.or(managed);
        let (clients, ytdlp) = tokio::join!(
            state.ytmusic.probe_player_clients(DIAGNOSTICS_TEST_VIDEO_ID),
            async {
                match probe_bin {
                    Some(bin) => Some(probe_ytdlp_resolve(&bin).await),
                    None => None,
                }
            }
        );
        for c in clients {
            resolvers.push(CheckResult::new(
                format!("resolver: {}", c.client),
                c.ok,
                Some(c.elapsed_ms),
                c.detail,
            ));
        }
        if let Some(y) = ytdlp {
            resolvers.push(y);
        }
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = &app;
        let started = std::time::Instant::now();
        let clients = state.ytmusic.probe_player_clients(DIAGNOSTICS_TEST_VIDEO_ID).await;
        for c in clients {
            resolvers.push(CheckResult::new(
                format!("resolver: {}", c.client),
                c.ok,
                Some(c.elapsed_ms),
                c.detail,
            ));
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
            Some(format!("engine restarts this session: {}", out.engine_generation.saturating_sub(1))),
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

    let mut report = DiagnosticsReport {
        generated_at: chrono::Utc::now().timestamp(),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        os: format!("{} {}", std::env::consts::OS, std::env::consts::ARCH),
        tools,
        resolvers,
        audio,
        recent_errors,
        report_text: String::new(),
    };
    report.report_text = build_report_text(&report);
    Ok(report)
}

/// Tears down and recreates the audio output so playback can recover without restarting the app.
#[tauri::command]
pub async fn reset_audio_output(state: State<'_, AppState>) -> AppResult<()> {
    state.playback.reset_audio_output().await
}
