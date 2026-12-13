//! Diagnostics report: tool/resolver/audio checks plus privacy redaction for the copyable text.

use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

/// Short, stable public video used to exercise the stream resolvers.
pub const DIAGNOSTICS_TEST_VIDEO_ID: &str = "jNQXAC9IVRE";

/// Outcome of a single named check.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CheckResult {
    pub name: String,
    pub ok: bool,
    pub elapsed_ms: Option<u64>,
    pub detail: Option<String>,
}

impl CheckResult {
    pub fn new(name: impl Into<String>, ok: bool, elapsed_ms: Option<u64>, detail: Option<String>) -> Self {
        Self { name: name.into(), ok, elapsed_ms, detail }
    }
}

/// Everything shown in the Diagnostics panel. `report_text` is the redacted, copyable form.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsReport {
    pub generated_at: i64,
    pub app_version: String,
    pub os: String,
    pub tools: Vec<CheckResult>,
    pub resolvers: Vec<CheckResult>,
    pub audio: Vec<CheckResult>,
    pub recent_errors: Vec<String>,
    pub report_text: String,
}

/// Runs `program args` with a clean library environment and a hard timeout; returns trimmed stdout.
#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub async fn run_tool(program: &std::path::Path, args: &[&str], timeout: Duration) -> Result<String, String> {
    let mut cmd = tokio::process::Command::new(program);
    cmd.kill_on_drop(true);
    cmd.args(args);
    // Bundled (AppImage) library paths break system binaries such as python-based yt-dlp.
    for var in [
        "LD_LIBRARY_PATH",
        "LD_PRELOAD",
        "APPIMAGE",
        "APPDIR",
        "PYTHONHOME",
        "PYTHONPATH",
    ] {
        cmd.env_remove(var);
    }
    match tokio::time::timeout(timeout, cmd.output()).await {
        Err(_) => Err(format!("timed out after {}s", timeout.as_secs())),
        Ok(Err(err)) if err.kind() == std::io::ErrorKind::NotFound => Err("not found".into()),
        Ok(Err(err)) => Err(err.to_string()),
        Ok(Ok(out)) if out.status.success() => {
            Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
        }
        Ok(Ok(out)) => {
            let stderr = String::from_utf8_lossy(&out.stderr);
            Err(stderr.lines().next().unwrap_or("exited with error").to_string())
        }
    }
}

/// Finds `name` on `PATH`.
#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub fn find_on_path(name: &str) -> Option<std::path::PathBuf> {
    let bin = if cfg!(windows) { format!("{name}.exe") } else { name.to_string() };
    std::env::split_paths(&std::env::var_os("PATH")?)
        .map(|d| d.join(&bin))
        .find(|c| c.is_file())
}

/// Checks that `name` exists and reports its version (first line of `--version`).
#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub async fn check_tool(label: &str, path: Option<std::path::PathBuf>) -> CheckResult {
    let Some(path) = path else {
        return CheckResult::new(label, false, None, Some("not found".into()));
    };
    let started = Instant::now();
    match run_tool(&path, &["--version"], Duration::from_secs(10)).await {
        Ok(out) => CheckResult::new(
            label,
            true,
            Some(started.elapsed().as_millis() as u64),
            Some(format!("{} ({})", out.lines().next().unwrap_or(""), path.display())),
        ),
        Err(err) => CheckResult::new(
            label,
            false,
            Some(started.elapsed().as_millis() as u64),
            Some(format!("{err} ({})", path.display())),
        ),
    }
}

/// Times a full `yt-dlp` resolution of the test video (the last-resort resolver).
#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub async fn probe_ytdlp_resolve(path: &std::path::Path) -> CheckResult {
    let url = format!("https://music.youtube.com/watch?v={DIAGNOSTICS_TEST_VIDEO_ID}");
    let started = Instant::now();
    let res = run_tool(
        path,
        &["-f", "bestaudio", "--no-playlist", "--no-update", "--no-warnings", "--simulate", "--print", "format_id", &url],
        Duration::from_secs(40),
    )
    .await;
    let elapsed = Some(started.elapsed().as_millis() as u64);
    match res {
        Ok(out) => CheckResult::new("resolver: yt-dlp", true, elapsed, Some(format!("format {}", out.lines().next().unwrap_or("?")))),
        Err(err) => CheckResult::new("resolver: yt-dlp", false, elapsed, Some(err)),
    }
}

const SECRET_KEYS: &[&str] = &[
    "sapisid", "__secure-3papisid", "__secure-1papisid", "apisid", "ssid", "hsid", "sid", "sidcc",
    "psid", "papisid", "token", "access_token", "refresh_token", "id_token", "authorization",
    "cookie", "visitor_data", "visitordata", "x-goog-visitor-id", "pot", "po_token", "api_key",
    "apikey", "key", "password", "secret", "signature", "sig", "lsig", "client_secret", "code",
];

fn is_value_end(c: char) -> bool {
    c.is_whitespace() || matches!(c, ';' | '&' | '"' | '\'' | ',' | ')' | '}' | ']')
}

fn is_key_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '_' | '-')
}

/// Removes secrets and user-identifying paths from free text before it is shown or copied.
///
/// Redacts: URL query strings, `key=value`/`key: value` pairs for token/cookie-like keys,
/// `Bearer` tokens, whole `Cookie:`/`Authorization:` lines, and the account name inside home
/// directory paths (`/home/<user>`, `/Users/<user>`, `C:\Users\<user>`).
pub fn redact(input: &str) -> String {
    let mut text = redact_home_paths(input);
    text = redact_urls(&text);
    text = redact_key_values(&text);
    redact_bearer(&text)
}

fn redact_home_paths(input: &str) -> String {
    let mut out = input.to_string();
    for var in ["USER", "USERNAME", "LOGNAME"] {
        if let Ok(name) = std::env::var(var) {
            if name.len() >= 3 && !matches!(name.as_str(), "root" | "user" | "admin") {
                out = out.replace(&name, "<user>");
            }
        }
    }
    for marker in ["/home/", "/Users/", "\\Users\\", "/users/"] {
        let mut result = String::with_capacity(out.len());
        let mut rest = out.as_str();
        while let Some(idx) = rest.find(marker) {
            let after = idx + marker.len();
            result.push_str(&rest[..after]);
            let tail = &rest[after..];
            let end = tail
                .find(|c: char| matches!(c, '/' | '\\' | ' ' | '"' | '\'' | ')' | ':') || c.is_whitespace())
                .unwrap_or(tail.len());
            if end > 0 {
                result.push_str("<user>");
            }
            rest = &tail[end..];
        }
        result.push_str(rest);
        out = result;
    }
    out
}

fn redact_urls(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    loop {
        let http = rest.find("http://");
        let https = rest.find("https://");
        let Some(start) = [http, https].into_iter().flatten().min() else {
            out.push_str(rest);
            break;
        };
        out.push_str(&rest[..start]);
        let tail = &rest[start..];
        let end = tail.find(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | ')' | '>')).unwrap_or(tail.len());
        let url = &tail[..end];
        match url.find('?') {
            Some(q) => {
                out.push_str(&url[..q]);
                out.push_str("?<redacted>");
            }
            None => out.push_str(url),
        }
        rest = &tail[end..];
    }
    out
}

fn redact_key_values(input: &str) -> String {
    let chars: Vec<char> = input.chars().collect();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    while i < chars.len() {
        if !is_key_char(chars[i]) || (i > 0 && is_key_char(chars[i - 1])) {
            out.push(chars[i]);
            i += 1;
            continue;
        }
        let mut j = i;
        while j < chars.len() && is_key_char(chars[j]) {
            j += 1;
        }
        let key: String = chars[i..j].iter().collect();
        let lower = key.to_ascii_lowercase();
        let secret = SECRET_KEYS.contains(&lower.as_str())
            || lower.starts_with("__secure-")
            || lower.ends_with("_token")
            || lower.ends_with("-token");
        // Accept `key=value`, `key: value`, and `key":"value` shaped text.
        let mut k = j;
        while k < chars.len() && matches!(chars[k], '"' | '\'') {
            k += 1;
        }
        while k < chars.len() && chars[k] == ' ' {
            k += 1;
        }
        let has_sep = k < chars.len() && matches!(chars[k], '=' | ':');
        if secret && has_sep {
            k += 1;
            while k < chars.len() && (chars[k] == ' ' || matches!(chars[k], '"' | '\'')) {
                k += 1;
            }
            let whole_line = matches!(lower.as_str(), "cookie" | "authorization");
            let mut e = k;
            while e < chars.len() && if whole_line { chars[e] != '\n' } else { !is_value_end(chars[e]) } {
                e += 1;
            }
            out.extend(&chars[i..k]);
            out.push_str("<redacted>");
            i = e;
        } else {
            out.push_str(&key);
            i = j;
        }
    }
    out
}

fn redact_bearer(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(idx) = rest.to_ascii_lowercase().find("bearer ") {
        let after = idx + "bearer ".len();
        out.push_str(&rest[..after]);
        let tail = &rest[after..];
        let end = tail.find(is_value_end).unwrap_or(tail.len());
        if end > 0 {
            out.push_str("<redacted>");
        }
        rest = &tail[end..];
    }
    out.push_str(rest);
    out
}

fn format_section(out: &mut String, title: &str, rows: &[CheckResult]) {
    out.push_str(&format!("\n## {title}\n"));
    if rows.is_empty() {
        out.push_str("(none)\n");
    }
    for r in rows {
        let timing = r.elapsed_ms.map(|ms| format!(" [{ms} ms]")).unwrap_or_default();
        let detail = r.detail.as_deref().map(|d| format!(" - {d}")).unwrap_or_default();
        out.push_str(&format!("- {} {}{}{}\n", if r.ok { "OK  " } else { "FAIL" }, r.name, timing, detail));
    }
}

/// Builds the redacted plain-text report from structured results.
pub fn build_report_text(report: &DiagnosticsReport) -> String {
    let mut out = String::new();
    out.push_str(&format!(
        "Vesper diagnostics\nversion {} on {}\ngenerated {}\n",
        report.app_version,
        report.os,
        chrono::DateTime::from_timestamp(report.generated_at, 0)
            .map(|d| d.to_rfc3339())
            .unwrap_or_default()
    ));
    format_section(&mut out, "Tools", &report.tools);
    format_section(&mut out, "Stream resolvers (test video)", &report.resolvers);
    format_section(&mut out, "Audio output", &report.audio);
    out.push_str("\n## Recent errors\n");
    if report.recent_errors.is_empty() {
        out.push_str("(none)\n");
    }
    for e in &report.recent_errors {
        out.push_str(&format!("- {e}\n"));
    }
    redact(&out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_home_paths_urls_cookies_and_tokens() {
        let raw = "failed /home/alice/.local/share/yt-dlp (C:\\Users\\Bob\\x) \
            https://rr1.googlevideo.com/videoplayback?id=1&sig=AAA&pot=ZZZ \
            Cookie: SAPISID=abc123; __Secure-3PSID=xyz\nAuthorization: Bearer ya29.tok\n\
            access_token=sekret&ok=1 visitorData=CgtABC";
        let out = redact(raw);
        for leaked in ["alice", "Bob", "AAA", "ZZZ", "abc123", "xyz", "ya29", "sekret", "CgtABC"] {
            assert!(!out.contains(leaked), "leaked {leaked}: {out}");
        }
        assert!(out.contains("/home/<user>/.local"));
        assert!(out.contains("videoplayback?<redacted>"));
        assert!(out.contains("ok=1"));
    }

    #[test]
    fn plain_text_is_untouched() {
        let s = "audio output thread did not respond within 2s (48000 Hz)";
        assert_eq!(redact(s), s);
    }

    #[test]
    fn report_text_is_redacted_and_lists_sections() {
        let report = DiagnosticsReport {
            generated_at: 0,
            app_version: "1.0".into(),
            os: "linux".into(),
            tools: vec![CheckResult::new("yt-dlp", true, Some(12), Some("2025.1.1 (/home/carol/bin/yt-dlp)".into()))],
            resolvers: vec![CheckResult::new("IOS", false, Some(40), Some("HTTP 403 key=abcdef".into()))],
            audio: vec![],
            recent_errors: vec!["boom".into()],
            report_text: String::new(),
        };
        let text = build_report_text(&report);
        assert!(text.contains("## Tools") && text.contains("FAIL IOS [40 ms]"));
        assert!(!text.contains("carol") && !text.contains("abcdef"));
        assert!(text.contains("- boom"));
    }
}
