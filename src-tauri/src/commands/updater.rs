use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

pub use crate::installation::UPDATER_FEED_URL;

/// Cross-platform update availability status returned to the frontend.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub available: bool,
    pub current_version: String,
    pub latest_version: Option<String>,
    pub notes: Option<String>,
    pub pub_date: Option<String>,
    pub platform: String,
}

#[cfg_attr(not(target_os = "android"), allow(dead_code))]
#[derive(Debug, Deserialize)]
struct LatestFeed {
    version: String,
    #[serde(default)]
    notes: Option<String>,
    #[serde(default)]
    pub_date: Option<String>,
    #[serde(default)]
    platforms: HashMap<String, FeedPlatform>,
}

#[cfg_attr(not(target_os = "android"), allow(dead_code))]
#[derive(Debug, Deserialize)]
struct FeedPlatform {
    url: String,
    #[serde(default)]
    sha256: Option<String>,
}

/// Returns `true` when `candidate` is strictly newer than `current` using numeric `major.minor.patch` comparison.
pub fn is_newer_semver(current: &str, candidate: &str) -> bool {
    match (parse_semver_triplet(current), parse_semver_triplet(candidate)) {
        (Some(cur), Some(cand)) => cand > cur,
        _ => false,
    }
}

fn parse_semver_triplet(raw: &str) -> Option<(u64, u64, u64)> {
    let clean = raw
        .trim()
        .strip_prefix('v')
        .or_else(|| raw.trim().strip_prefix('V'))
        .unwrap_or(raw.trim());
    let core = clean.split(['-', '+']).next()?.trim();
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some((major, minor, patch))
}

/// Largest APK accepted (today's is well under half of this).
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
const MAX_APK_BYTES: u64 = 512 * 1024 * 1024;

/// Where this project's release files live. Matches the URLs written by the release workflow.
const RELEASE_PATH: &str = "/pablo-ext0/cueform/releases/";

fn is_plain_https(url: &url::Url) -> bool {
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
}

/// An APK (or feed) URL published by this project.
fn is_release_url(url: &url::Url) -> bool {
    is_plain_https(url)
        && url.host_str() == Some("github.com")
        && url.path().to_ascii_lowercase().starts_with(RELEASE_PATH)
}

/// GitHub serves release files by redirecting to its own asset hosts.
fn is_allowed_redirect(url: &url::Url) -> bool {
    is_release_url(url)
        || (is_plain_https(url)
            && url
                .host_str()
                .is_some_and(|h| h.ends_with(".githubusercontent.com")))
}

#[allow(dead_code)]
fn release_redirects() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 5 {
            attempt.error("too many redirects")
        } else if is_allowed_redirect(attempt.url()) {
            attempt.follow()
        } else {
            attempt.error("redirect leaves the project's release location")
        }
    })
}

/// The APK URL and hash from the feed, both mandatory.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
fn verified_target(target: &FeedPlatform) -> AppResult<(url::Url, String)> {
    let url = url::Url::parse(&target.url)
        .ok()
        .filter(is_release_url)
        .ok_or_else(|| {
            AppError::Download("update URL is not a Cueform release download".into())
        })?;
    let sha = target.sha256.as_deref().map(str::trim).unwrap_or_default();
    if sha.len() != 64 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(AppError::Download(
            "update feed has no valid SHA-256 for the APK".into(),
        ));
    }
    Ok((url, sha.to_ascii_lowercase()))
}

/// Streams the APK to `path`, enforcing the size cap and hash. Leaves no file on failure.
#[cfg(any(target_os = "android", test))]
async fn save_apk(
    mut resp: reqwest::Response,
    path: &std::path::Path,
    expected_sha: &str,
    max_bytes: u64,
) -> AppResult<()> {
    use sha2::{Digest, Sha256};
    use tokio::io::AsyncWriteExt;

    let too_large = || AppError::Download("update APK is larger than allowed".into());
    let result = async {
        if resp.content_length().is_some_and(|n| n > max_bytes) {
            return Err(too_large());
        }
        let mut file = tokio::fs::File::create(path)
            .await
            .map_err(|err| AppError::Download(format!("failed to create update APK file: {err}")))?;
        let mut hasher = Sha256::new();
        let mut total = 0u64;
        while let Some(chunk) = resp
            .chunk()
            .await
            .map_err(|err| AppError::Download(format!("APK stream read error: {err}")))?
        {
            total += chunk.len() as u64;
            if total > max_bytes {
                return Err(too_large());
            }
            hasher.update(&chunk);
            file.write_all(&chunk)
                .await
                .map_err(|err| AppError::Download(format!("failed writing APK file: {err}")))?;
        }
        file.flush()
            .await
            .map_err(|err| AppError::Download(format!("failed flushing APK file: {err}")))?;
        let actual: String = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect();
        if actual != expected_sha {
            return Err(AppError::Download(format!(
                "APK SHA-256 mismatch (expected {expected_sha}, got {actual})"
            )));
        }
        Ok(())
    }
    .await;
    if result.is_err() {
        // Our own temporary download.
        let _ = tokio::fs::remove_file(path).await;
    }
    result
}

#[allow(dead_code)]
async fn fetch_latest_feed() -> AppResult<LatestFeed> {
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(20))
        .user_agent("Cueform-Updater/1.0")
        .https_only(true)
        .redirect(release_redirects())
        .build()
        .map_err(|err| AppError::InvalidInput(format!("failed to build updater client: {err}")))?;

    let resp = client
        .get(UPDATER_FEED_URL)
        .send()
        .await
        .map_err(|err| AppError::InvalidInput(format!("failed to reach update feed: {err}")))?;

    if !resp.status().is_success() {
        return Err(AppError::InvalidInput(format!(
            "update feed returned HTTP {}",
            resp.status()
        )));
    }

    resp.json::<LatestFeed>()
        .await
        .map_err(|err| AppError::InvalidInput(format!("invalid update feed JSON: {err}")))
}

/// Checks whether a newer release is available for the current OS/platform.
#[tauri::command]
pub async fn check_for_update(app: tauri::AppHandle) -> AppResult<UpdateCheckResult> {
    let current_version = env!("CARGO_PKG_VERSION").to_string();

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        use tauri_plugin_updater::UpdaterExt;

        let updater = app
            .updater()
            .map_err(|err| AppError::InvalidInput(format!("updater unavailable: {err}")))?;
        let update = updater
            .check()
            .await
            .map_err(|err| AppError::InvalidInput(format!("update check failed: {err}")))?;

        let platform = format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH);
        match update {
            Some(up) => Ok(UpdateCheckResult {
                available: true,
                current_version,
                latest_version: Some(up.version.clone()),
                notes: up.body.clone(),
                pub_date: up.date.as_ref().map(|d| d.to_string()),
                platform,
            }),
            None => Ok(UpdateCheckResult {
                available: false,
                current_version: current_version.clone(),
                latest_version: Some(current_version),
                notes: None,
                pub_date: None,
                platform,
            }),
        }
    }

    #[cfg(target_os = "android")]
    {
        let _ = app;
        let feed = fetch_latest_feed().await?;
        let has_apk = feed.platforms.contains_key("android-aarch64");
        let newer = has_apk && is_newer_semver(&current_version, &feed.version);
        Ok(UpdateCheckResult {
            available: newer,
            current_version,
            latest_version: Some(feed.version),
            notes: feed.notes,
            pub_date: feed.pub_date,
            platform: "android-aarch64".to_string(),
        })
    }
}

/// Downloads and installs the latest release for the active platform.
#[tauri::command]
pub async fn install_update(app: tauri::AppHandle) -> AppResult<String> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        use tauri_plugin_updater::UpdaterExt;

        let updater = app
            .updater()
            .map_err(|err| AppError::InvalidInput(format!("updater unavailable: {err}")))?;
        let Some(update) = updater
            .check()
            .await
            .map_err(|err| AppError::InvalidInput(format!("update check failed: {err}")))?
        else {
            return Ok("UP_TO_DATE".to_string());
        };

        update
            .download_and_install(|_, _| {}, || {})
            .await
            .map_err(|err| AppError::Download(format!("update install failed: {err}")))?;

        app.restart();
    }

    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        use tauri_plugin_android_audio::AndroidAudioExt;

        let feed = fetch_latest_feed().await?;
        let current_version = env!("CARGO_PKG_VERSION");
        if !is_newer_semver(current_version, &feed.version) {
            return Ok("UP_TO_DATE".to_string());
        }

        let target = feed
            .platforms
            .get("android-aarch64")
            .ok_or_else(|| AppError::Download("no android-aarch64 build in latest.json".into()))?;
        let (apk_url, expected_sha) = verified_target(target)?;

        let cache_dir = app
            .path()
            .app_cache_dir()
            .map_err(|err| AppError::Download(format!("failed to resolve app cache dir: {err}")))?;
        std::fs::create_dir_all(&cache_dir).map_err(|err| {
            AppError::Download(format!("failed to create update cache directory: {err}"))
        })?;
        let apk_path = cache_dir.join("cueform-update.apk");

        let client = reqwest::Client::builder()
            .connect_timeout(std::time::Duration::from_secs(15))
            .read_timeout(std::time::Duration::from_secs(45))
            .user_agent("Cueform-Updater/1.0")
            .https_only(true)
            .redirect(release_redirects())
            .build()
            .map_err(|err| AppError::Download(format!("failed to build APK download client: {err}")))?;

        let resp = client
            .get(apk_url)
            .send()
            .await
            .map_err(|err| AppError::Download(format!("failed to download APK: {err}")))?;

        if !resp.status().is_success() {
            return Err(AppError::Download(format!(
                "APK download returned HTTP {}",
                resp.status()
            )));
        }

        save_apk(resp, &apk_path, &expected_sha, MAX_APK_BYTES).await?;

        let apk_str = apk_path.to_string_lossy().into_owned();
        let app_clone = app.clone();
        let outcome = tokio::task::spawn_blocking(move || app_clone.android_audio().install_apk(apk_str))
            .await
            .map_err(|err| AppError::Download(format!("installer bridge failed: {err}")))?
            .map_err(|err| AppError::Download(err.to_string()))?;

        Ok(outcome.status)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_comparison_handles_v_prefixes_and_run_numbers() {
        assert!(is_newer_semver("0.1.0", "0.1.1"));
        assert!(is_newer_semver("0.1.2", "v0.1.10"));
        assert!(is_newer_semver("0.1.99", "0.2.0"));
        assert!(!is_newer_semver("0.1.5", "0.1.5"));
        assert!(!is_newer_semver("0.2.0", "0.1.99"));
        assert!(!is_newer_semver("0.1.0", "invalid"));
    }

    fn target(url: &str, sha: Option<&str>) -> FeedPlatform {
        FeedPlatform {
            url: url.into(),
            sha256: sha.map(Into::into),
        }
    }

    #[test]
    fn apk_must_come_from_the_release_location_with_a_hash() {
        let good = "https://github.com/PABLO-EXT0/Cueform/releases/download/cueform-v0.1.90/Cueform.apk";
        let sha = "A".repeat(64);
        let (_, got) = verified_target(&target(good, Some(&format!(" {sha}\n")))).unwrap();
        assert_eq!(got, "a".repeat(64));
        for bad_sha in [None, Some(""), Some("deadbeef")] {
            assert!(verified_target(&target(good, bad_sha)).is_err());
        }
        for url in [
            "http://github.com/PABLO-EXT0/Cueform/releases/download/v/a.apk",
            "https://github.com.evil.example/PABLO-EXT0/Cueform/releases/download/v/a.apk",
            "https://github.com/someone/Cueform/releases/download/v/a.apk",
            "https://github.com/PABLO-EXT0/Cueform/releases/../../../x/y/a.apk",
            "https://user@github.com/PABLO-EXT0/Cueform/releases/download/v/a.apk",
            "https://github.com:8443/PABLO-EXT0/Cueform/releases/download/v/a.apk",
            "https://objects.githubusercontent.com/a.apk",
            "file:///sdcard/a.apk",
        ] {
            assert!(verified_target(&target(url, Some(&sha))).is_err(), "{url}");
        }
    }

    #[test]
    fn redirects_stay_on_https_github() {
        let ok = |u: &str| is_allowed_redirect(&url::Url::parse(u).unwrap());
        assert!(ok("https://release-assets.githubusercontent.com/x?sig=1"));
        assert!(ok("https://objects.githubusercontent.com/x"));
        assert!(ok("https://github.com/PABLO-EXT0/Cueform/releases/download/v/latest.json"));
        assert!(!ok("http://release-assets.githubusercontent.com/x"));
        assert!(!ok("https://evilgithubusercontent.com/x"));
        assert!(!ok("https://evil.example/a.apk"));
        assert!(is_release_url(&url::Url::parse(UPDATER_FEED_URL).unwrap()));
    }

    #[tokio::test]
    async fn saved_apk_is_size_capped_and_hash_checked() {
        use sha2::{Digest, Sha256};
        let path = std::env::temp_dir().join(format!("cueform-apk-test-{}", uuid::Uuid::new_v4()));
        let resp = || reqwest::Response::from(tauri::http::Response::new("apk-bytes"));
        let sha: String = Sha256::digest(b"apk-bytes").iter().map(|b| format!("{b:02x}")).collect();

        save_apk(resp(), &path, &sha, 100).await.unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"apk-bytes");
        assert!(save_apk(resp(), &path, &sha, 3).await.is_err());
        assert!(!path.exists());
        assert!(save_apk(resp(), &path, &"0".repeat(64), 100).await.is_err());
        assert!(!path.exists());
    }

    #[test]
    fn latest_feed_parses_android_and_desktop_platforms() {
        let json = r#"{
            "version": "0.1.4",
            "notes": "Added Linux audio backend",
            "pub_date": "2026-12-06T12:00:00Z",
            "platforms": {
                "linux-x86_64": {
                    "url": "https://example.invalid/agmusic.AppImage",
                    "signature": "SIG_LINUX"
                },
                "android-aarch64": {
                    "url": "https://example.invalid/agmusic.apk",
                    "signature": "",
                    "sha256": "deadbeef"
                }
            }
        }"#;
        let feed: LatestFeed = serde_json::from_str(json).unwrap();
        assert_eq!(feed.version, "0.1.4");
        assert!(feed.platforms.contains_key("linux-x86_64"));
        let android = feed.platforms.get("android-aarch64").unwrap();
        assert_eq!(android.sha256.as_deref(), Some("deadbeef"));

        // tauri-plugin-updater v2 requires every platform object in latest.json to carry a string `signature`.
        let raw: serde_json::Value = serde_json::from_str(json).unwrap();
        for (_target, entry) in raw["platforms"].as_object().unwrap() {
            assert!(entry["signature"].is_string());
        }
    }
}
