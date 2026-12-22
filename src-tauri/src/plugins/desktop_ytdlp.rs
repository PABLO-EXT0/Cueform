use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

use agmusic_plugin_api::{AudioStream, PluginError};
use agmusic_plugin_ytmusic::PrivateCookieFile;
use serde_json::Value;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};
use tokio::io::AsyncWriteExt;

use crate::error::{AppError, AppResult};

const YTDLP_CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
/// Release builds are about 35 MB.
const MAX_YTDLP_BYTES: u64 = 150 * 1024 * 1024;
const MAX_SUMS_BYTES: u64 = 64 * 1024;

/// Returns the managed binary path for desktop `yt-dlp` inside app data.
pub fn managed_ytdlp_path(app: &AppHandle) -> AppResult<PathBuf> {
    let bin_name = if cfg!(windows) {
        "yt-dlp.exe"
    } else {
        "yt-dlp"
    };
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|err| AppError::Audio(format!("failed to resolve app data dir: {err}")))?
        .join("bin");
    Ok(dir.join(bin_name))
}

fn official_ytdlp_url() -> &'static str {
    if cfg!(target_os = "windows") {
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe"
    } else if cfg!(target_os = "macos") {
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos"
    } else {
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux"
    }
}

fn find_ytdlp_on_path() -> Option<PathBuf> {
    let bin_name = if cfg!(windows) {
        "yt-dlp.exe"
    } else {
        "yt-dlp"
    };
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let candidate = dir.join(bin_name);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

async fn download_managed_ytdlp(dest: &Path) -> AppResult<()> {
    let client = reqwest::Client::builder()
        .https_only(true)
        .connect_timeout(YTDLP_CONNECT_TIMEOUT)
        .timeout(Duration::from_secs(120))
        .user_agent("Cueform/1.0")
        .build()
        .map_err(|err| AppError::Audio(format!("failed to build HTTP client: {err}")))?;
    let url = official_ytdlp_url();
    let (release, asset) = url.rsplit_once('/').unwrap_or((url, ""));
    download_verified(&client, release, asset, dest, MAX_YTDLP_BYTES).await
}

async fn get_ok(client: &reqwest::Client, url: &str) -> AppResult<reqwest::Response> {
    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|err| AppError::Audio(format!("failed to download yt-dlp: {err}")))?;
    if !resp.status().is_success() {
        return Err(AppError::Audio(format!("yt-dlp download failed with HTTP {}", resp.status())));
    }
    Ok(resp)
}

/// Looks up `asset` in the release's `SHA2-256SUMS` (`<hex>  <name>` per line).
fn expected_sha256(sums: &str, asset: &str) -> Option<String> {
    sums.lines().find_map(|line| {
        let (hex, name) = line.trim().split_once(char::is_whitespace)?;
        (name.trim_start().trim_start_matches('*') == asset && hex.len() == 64)
            .then(|| hex.to_ascii_lowercase())
    })
}

/// Reads the body into `out`, giving up beyond `max` bytes. Returns the SHA-256 in hex.
async fn save_capped(
    mut resp: reqwest::Response,
    out: &mut (impl tokio::io::AsyncWrite + Unpin),
    max: u64,
) -> AppResult<String> {
    let too_large = || AppError::Audio("yt-dlp download is larger than expected".into());
    if resp.content_length().is_some_and(|len| len > max) {
        return Err(too_large());
    }
    let (mut hash, mut total) = (Sha256::new(), 0u64);
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|err| AppError::Audio(format!("failed to read yt-dlp download: {err}")))?
    {
        total += chunk.len() as u64;
        if total > max {
            return Err(too_large());
        }
        hash.update(&chunk);
        out.write_all(&chunk)
            .await
            .map_err(|err| AppError::Audio(format!("failed to write yt-dlp binary: {err}")))?;
    }
    out.flush()
        .await
        .map_err(|err| AppError::Audio(format!("failed to write yt-dlp binary: {err}")))?;
    Ok(format!("{:x}", hash.finalize()))
}

/// Downloads `asset` from `release` and puts it at `dest` only if it matches the release's
/// checksum list. On any failure whatever is already at `dest` stays as it was.
async fn download_verified(
    client: &reqwest::Client,
    release: &str,
    asset: &str,
    dest: &Path,
    max: u64,
) -> AppResult<()> {
    let mut sums = Vec::new();
    let resp = get_ok(client, &format!("{release}/SHA2-256SUMS")).await?;
    save_capped(resp, &mut sums, MAX_SUMS_BYTES).await?;
    let expected = expected_sha256(&String::from_utf8_lossy(&sums), asset)
        .ok_or_else(|| AppError::Audio(format!("no checksum published for {asset}")))?;

    if let Some(parent) = dest.parent() {
        tokio::fs::create_dir_all(parent).await.map_err(|err| {
            AppError::Audio(format!("failed to create bin directory: {err}"))
        })?;
    }
    let tmp_path = dest.with_extension(format!("{}.part", uuid::Uuid::new_v4().simple()));
    let result = async {
        let resp = get_ok(client, &format!("{release}/{asset}")).await?;
        let mut file = tokio::fs::File::create(&tmp_path)
            .await
            .map_err(|err| AppError::Audio(format!("failed to create yt-dlp file: {err}")))?;
        if save_capped(resp, &mut file, max).await? != expected {
            return Err(AppError::Audio("yt-dlp download failed its checksum".into()));
        }
        drop(file);

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            tokio::fs::set_permissions(&tmp_path, std::fs::Permissions::from_mode(0o755))
                .await
                .map_err(|err| AppError::Audio(format!("failed to chmod yt-dlp binary: {err}")))?;
        }

        tokio::fs::rename(&tmp_path, dest)
            .await
            .map_err(|err| AppError::Audio(format!("failed to finalize yt-dlp binary: {err}")))
    }
    .await;
    if result.is_err() {
        let _ = tokio::fs::remove_file(&tmp_path).await;
    }
    result
}

/// Locates an existing `yt-dlp` binary or downloads the official standalone release into app data.
pub async fn find_or_download_ytdlp(app: &AppHandle) -> AppResult<PathBuf> {
    let managed = managed_ytdlp_path(app)?;
    if managed.is_file() {
        return Ok(managed);
    }
    if let Some(sys) = find_ytdlp_on_path() {
        return Ok(sys);
    }
    download_managed_ytdlp(&managed).await?;
    Ok(managed)
}

/// Downloads or updates the managed `yt-dlp` binary and returns its installed version status.
pub async fn update_desktop_ytdlp(app: &AppHandle) -> AppResult<String> {
    let managed = managed_ytdlp_path(app)?;
    download_managed_ytdlp(&managed).await?;

    let mut cmd = tokio::process::Command::new(&managed);
    cmd.arg("--version");
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);

    let out = cmd
        .output()
        .await
        .map_err(|err| AppError::Audio(format!("failed to verify yt-dlp version: {err}")))?;

    let version = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if out.status.success() && !version.is_empty() {
        Ok(format!("yt-dlp updated to {version}"))
    } else {
        Ok("yt-dlp updated cleanly".to_string())
    }
}

/// Converts a browser `Cookie` header string into Netscape cookie file format.
pub fn format_netscape_cookies(cookie_header: &str) -> String {
    let mut out = String::from("# Netscape HTTP Cookie File\n");
    for part in cookie_header.split(';') {
        let trimmed = part.trim();
        let Some((name, value)) = trimmed.split_once('=') else {
            continue;
        };
        let key = name.trim();
        let val = value.trim();
        // A control character would corrupt the line, and yt-dlp prints bad lines to stderr.
        if key.is_empty() || trimmed.contains(char::is_control) {
            continue;
        }
        for domain in [".youtube.com", ".google.com"] {
            out.push_str(&format!("{domain}\tTRUE\t/\tTRUE\t2147483647\t{key}\t{val}\n"));
        }
    }
    out
}

fn mime_type_from_ext(ext: Option<&str>, acodec: Option<&str>) -> String {
    match ext.unwrap_or_default().to_ascii_lowercase().as_str() {
        "m4a" | "mp4" | "aac" => "audio/mp4".to_string(),
        "webm" => "audio/webm".to_string(),
        "opus" => "audio/opus".to_string(),
        "ogg" => "audio/ogg".to_string(),
        "mp3" => "audio/mpeg".to_string(),
        "flac" => "audio/flac".to_string(),
        "wav" => "audio/wav".to_string(),
        _ => match acodec.unwrap_or_default().to_ascii_lowercase().as_str() {
            c if c.contains("opus") => "audio/webm".to_string(),
            c if c.contains("mp4a") => "audio/mp4".to_string(),
            _ => "audio/mpeg".to_string(),
        },
    }
}

/// Parses `--dump-single-json` stdout from `yt-dlp` into an [`AudioStream`].
pub fn parse_ytdlp_json_stream(stdout: &str) -> Result<AudioStream, PluginError> {
    let json: Value = serde_json::from_str(stdout.trim())
        .map_err(|err| PluginError::Internal(format!("invalid yt-dlp JSON output: {err}")))?;

    let stream_url = json
        .get("url")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            json.get("requested_formats")
                .and_then(Value::as_array)
                .and_then(|arr| arr.last())
                .and_then(|v| v.get("url"))
                .and_then(Value::as_str)
        })
        .ok_or_else(|| PluginError::Network("yt-dlp did not return a stream URL".into()))?
        .to_string();

    let ext = json.get("ext").and_then(Value::as_str);
    let acodec = json.get("acodec").and_then(Value::as_str);
    let mime_type = mime_type_from_ext(ext, acodec);
    let bitrate = json
        .get("abr")
        .and_then(Value::as_f64)
        .or_else(|| json.get("tbr").and_then(Value::as_f64))
        .filter(|v| *v > 0.0)
        .map(|v| v.round() as u32)
        .unwrap_or(128);

    let mut headers = HashMap::new();
    if let Some(obj) = json.get("http_headers").and_then(Value::as_object) {
        for (k, v) in obj {
            if let Some(s) = v.as_str() {
                headers.insert(k.clone(), s.to_string());
            }
        }
    }

    Ok(AudioStream {
        url: stream_url,
        mime_type,
        bitrate,
        expires_at: None,
        headers: if headers.is_empty() {
            None
        } else {
            Some(headers)
        },
        resolver_plugin_id: "ytmusic".to_string(),
        resolved_track_id: None,
    })
}

fn is_retryable_cookie_error(msg: &str) -> bool {
    let lower = msg.to_ascii_lowercase();
    lower.contains("the page needs to be reloaded") || lower.contains("sign in to confirm")
}

async fn run_ytdlp_once(
    bin: &Path,
    url: &str,
    cookie: Option<&str>,
) -> Result<AudioStream, PluginError> {
    let mut cmd = tokio::process::Command::new(bin);
    cmd.kill_on_drop(true);
    cmd.args([
        "-f",
        "bestaudio[acodec^=opus]/bestaudio[ext=webm]/bestaudio[acodec=mp4a.40.2]/bestaudio[ext=m4a]/bestaudio/best",
        "--no-playlist",
        "--dump-single-json",
        "--no-warnings",
    ]);

    // Held until return; dropping the future (cancellation) removes the file as well.
    let _cookie_file = match cookie {
        Some(raw_cookie) => {
            let file = PrivateCookieFile::create(&format_netscape_cookies(raw_cookie))
                .map_err(|err| PluginError::Internal(format!("failed to stage cookie file: {err}")))?;
            cmd.arg("--cookies").arg(file.path());
            Some(file)
        }
        None => None,
    };

    cmd.arg(url);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);

    let output = tokio::time::timeout(Duration::from_secs(30), cmd.output())
        .await
        .map_err(|_| PluginError::Network("yt-dlp stream resolution timed out".into()))?
        .map_err(|err| {
            if err.kind() == std::io::ErrorKind::NotFound {
                PluginError::Network("yt-dlp is not installed or not on PATH".into())
            } else {
                PluginError::Network(format!("failed to run yt-dlp: {err}"))
            }
        })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let first_line = stderr.lines().next().unwrap_or("yt-dlp exited with error");
        return Err(PluginError::Network(format!(
            "yt-dlp fallback failed: {first_line}"
        )));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    parse_ytdlp_json_stream(&stdout)
}

/// Resolves a playable YouTube/YTMusic audio stream via desktop `yt-dlp`.
pub async fn resolve_via_desktop_ytdlp(
    app: &AppHandle,
    url: &str,
    cookie: Option<String>,
) -> Result<AudioStream, PluginError> {
    let bin = find_or_download_ytdlp(app)
        .await
        .map_err(|err| PluginError::Network(err.to_string()))?;

    let cleaned_cookie = cookie
        .map(|c| c.trim().to_string())
        .filter(|c| !c.is_empty());

    match run_ytdlp_once(&bin, url, cleaned_cookie.as_deref()).await {
        Ok(stream) => Ok(stream),
        Err(PluginError::Network(ref msg))
            if cleaned_cookie.is_some() && is_retryable_cookie_error(msg) =>
        {
            tracing::warn!(
                error = %msg,
                "yt-dlp failed with cookie session error, retrying anonymously"
            );
            run_ytdlp_once(&bin, url, None).await
        }
        Err(err) => Err(err),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Serves `SHA2-256SUMS` and the asset `bin` from a loopback port.
    async fn release(sums: String, body: &'static [u8]) -> String {
        use tokio::io::AsyncReadExt;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            loop {
                let (mut s, _) = listener.accept().await.unwrap();
                let mut buf = [0u8; 2048];
                let n = s.read(&mut buf).await.unwrap();
                let body = if String::from_utf8_lossy(&buf[..n]).contains("SHA2-256SUMS") {
                    sums.as_bytes()
                } else {
                    body
                };
                let head = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                let _ = s.write_all(head.as_bytes()).await;
                let _ = s.write_all(body).await;
            }
        });
        url
    }

    #[tokio::test]
    async fn download_is_installed_only_when_checksum_and_size_are_right() {
        let dir = std::env::temp_dir().join(format!("ytdlp-sum-{}", uuid::Uuid::new_v4()));
        let dest = dir.join("yt-dlp");
        let client = reqwest::Client::new();
        let good = format!("{:x}  bin\n", Sha256::digest(b"payload"));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(&dest, "old").unwrap();

        let wrong = format!("{}  bin\n", "0".repeat(64));
        let other = good.replace("  bin", "  other");
        for (sums, max) in [(wrong, 100), (other, 100), (good.clone(), 3)] {
            let base = release(sums, b"payload").await;
            assert!(download_verified(&client, &base, "bin", &dest, max).await.is_err());
            assert_eq!(std::fs::read(&dest).unwrap(), b"old");
            assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        }

        let base = release(good, b"payload").await;
        download_verified(&client, &base, "bin", &dest, 100).await.unwrap();
        assert_eq!(std::fs::read(&dest).unwrap(), b"payload");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn format_netscape_cookies_writes_youtube_and_google_entries() {
        let formatted = format_netscape_cookies("SAPISID=abc123; PREF=f6=400");
        assert!(formatted.contains("# Netscape HTTP Cookie File"));
        assert!(formatted.contains(".youtube.com\tTRUE\t/\tTRUE\t2147483647\tSAPISID\tabc123"));
        assert!(formatted.contains(".google.com\tTRUE\t/\tTRUE\t2147483647\tPREF\tf6=400"));
    }

    #[test]
    fn parse_ytdlp_json_stream_extracts_url_headers_mime_and_bitrate() {
        let sample = r#"{
            "url": "https://rr1---sn.googlevideo.com/videoplayback?id=1",
            "ext": "webm",
            "acodec": "opus",
            "abr": 128.4,
            "http_headers": {
                "User-Agent": "Mozilla/5.0"
            }
        }"#;
        let stream = parse_ytdlp_json_stream(sample).unwrap();
        assert_eq!(stream.url, "https://rr1---sn.googlevideo.com/videoplayback?id=1");
        assert_eq!(stream.mime_type, "audio/webm");
        assert_eq!(stream.bitrate, 128);
        assert_eq!(
            stream
                .headers
                .as_ref()
                .and_then(|h| h.get("User-Agent"))
                .map(String::as_str),
            Some("Mozilla/5.0")
        );
    }

    #[test]
    fn retryable_cookie_error_matches_reload_and_signin_prompts() {
        assert!(is_retryable_cookie_error(
            "yt-dlp fallback failed: ERROR: [youtube] qp7U1B3bdEA: The page needs to be reloaded."
        ));
        assert!(is_retryable_cookie_error(
            "ERROR: Sign in to confirm you’re not a bot"
        ));
        assert!(!is_retryable_cookie_error(
            "ERROR: Video unavailable"
        ));
    }

    /// Owner-only while `yt-dlp` runs, and gone when the run fails or is cancelled.
    #[cfg(unix)]
    #[tokio::test]
    async fn cookie_file_is_private_and_removed_on_error_and_cancel() {
        let dir = std::env::temp_dir().join(format!("yt-host-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        for (tag, then) in [("fail", "exit 1"), ("cancel", "exec sleep 30")] {
            let bin = dir.join(tag);
            let seen = dir.join(format!("{tag}.seen"));
            let script = format!(
                "#!/bin/sh\nwhile [ $# -gt 0 ]; do [ \"$1\" = --cookies ] && {{ ls -l \"$2\" | cut -c1-10; echo \"$2\"; }} > '{}'; shift; done\n{then}\n",
                seen.display()
            );
            // Written by a child process so no open write handle can cause "text file busy".
            let status = std::process::Command::new("sh")
                .args(["-c", "printf %s \"$1\" > \"$2\" && chmod 755 \"$2\"", "sh", &script])
                .arg(&bin)
                .status()
                .unwrap();
            assert!(status.success());

            let run = run_ytdlp_once(&bin, "url", Some("SID=abc"));
            let res = tokio::time::timeout(Duration::from_secs(2), run).await;
            assert_eq!(res.is_err(), tag == "cancel");

            let seen = std::fs::read_to_string(seen).unwrap();
            let (perms, path) = seen.trim().split_once('\n').unwrap();
            assert_eq!(perms, "-rw-------");
            assert!(!Path::new(path).exists());
        }
        let _ = std::fs::remove_dir_all(dir);
    }
}
