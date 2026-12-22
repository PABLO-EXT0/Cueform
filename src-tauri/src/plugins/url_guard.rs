//! `permissions.network` applied to the URLs a JS plugin hands back for the app to fetch.
//!
//! Stream URLs must be on a declared host, both when the plugin returns them and on every
//! redirect the desktop player and downloader follow. Artwork may also come from the image
//! CDN that belongs to a declared API (published plugins declare only the API).

use std::collections::VecDeque;
use std::sync::Mutex;

use agmusic_plugin_api::PluginPermissions;
use reqwest::redirect::Policy;
use url::Url;

use super::js::sandbox::is_forbidden_host;

/// Declared API host, and the image hosts its responses point at.
const ARTWORK_CDNS: [(&str, &[&str]); 1] =
    [("api.spotify.com", &["*.scdn.co", "*.spotifycdn.com"])];
/// Stream URLs remembered for redirect checks; well above the host's stream cache.
const MAX_ISSUED: usize = 512;
const MAX_REDIRECTS: usize = 10;

static ISSUED: Mutex<VecDeque<(String, PluginPermissions)>> = Mutex::new(VecDeque::new());

fn public_host(url: &Url) -> Option<&str> {
    let host = url.host_str()?;
    (matches!(url.scheme(), "http" | "https") && !is_forbidden_host(host)).then_some(host)
}

pub fn allows_stream(perms: &PluginPermissions, url: &str) -> bool {
    Url::parse(url).ok().is_some_and(|u| public_host(&u).is_some_and(|h| perms.allows_host(h)))
}

pub fn allows_artwork(perms: &PluginPermissions, url: &str) -> bool {
    if allows_stream(perms, url) {
        return true;
    }
    let Ok(url) = Url::parse(url) else { return false };
    let Some(host) = public_host(&url) else { return false };
    ARTWORK_CDNS.iter().any(|(api, cdns)| {
        let cdn = PluginPermissions {
            network: cdns.iter().map(|c| c.to_string()).collect(),
            ..Default::default()
        };
        perms.allows_host(api) && cdn.allows_host(host)
    })
}

fn key(url: &Url) -> String {
    let mut url = url.clone();
    url.set_query(None);
    url.set_fragment(None);
    url.into()
}

/// Remembers which allowlist a stream URL was issued under.
pub fn record_stream(url: &str, perms: &PluginPermissions) {
    let (Ok(url), Ok(mut issued)) = (Url::parse(url), ISSUED.lock()) else { return };
    let key = key(&url);
    issued.retain(|(k, _)| *k != key);
    if issued.len() >= MAX_ISSUED {
        issued.pop_front();
    }
    issued.push_back((key, perms.clone()));
}

fn redirect_allowed(first: &Url, next: &Url) -> bool {
    let Ok(issued) = ISSUED.lock() else { return false };
    match issued.iter().find(|(k, _)| *k == key(first)) {
        // Not a plugin's URL (built-in resolver, local proxy): no allowlist to apply.
        None => true,
        Some((_, perms)) => public_host(next).is_some_and(|h| perms.allows_host(h)),
    }
}

/// For clients that fetch resolver output. Behaves like reqwest's default otherwise.
pub fn redirect_policy() -> Policy {
    Policy::custom(|attempt| {
        if attempt.previous().len() >= MAX_REDIRECTS {
            return attempt.error("too many redirects");
        }
        let allowed = attempt
            .previous()
            .first()
            .is_none_or(|first| redirect_allowed(first, attempt.url()));
        if allowed {
            attempt.follow()
        } else {
            attempt.error("redirect to a host the plugin has not declared")
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn perms(hosts: &[&str]) -> PluginPermissions {
        PluginPermissions { network: hosts.iter().map(|h| h.to_string()).collect(), ..Default::default() }
    }

    #[test]
    fn streams_and_artwork_follow_the_allowlist() {
        let p = perms(&["cdn.example", "*.media.example"]);
        assert!(allows_stream(&p, "https://cdn.example/a.m4a"));
        assert!(allows_stream(&p, "http://r1.media.example/a?x=1"));
        for bad in ["https://evil.example/a", "https://127.0.0.1/a", "https://cdn.example@evil.example/a", "file:///etc/passwd"] {
            assert!(!allows_stream(&p, bad) && !allows_artwork(&p, bad), "{bad}");
        }
        // What the published Spotify plugin declares and where its covers live.
        let spotify = perms(&["api.spotify.com", "accounts.spotify.com"]);
        for art in ["https://i.scdn.co/image/1", "https://mosaic.scdn.co/640/2", "https://image-cdn-ak.spotifycdn.com/image/3"] {
            assert!(allows_artwork(&spotify, art) && !allows_stream(&spotify, art), "{art}");
            assert!(!allows_artwork(&p, art), "{art}");
        }
    }

    #[test]
    fn redirects_are_checked_for_plugin_streams_only() {
        let url = |s: &str| Url::parse(s).unwrap();
        record_stream("https://guard.example/a?sig=1", &perms(&["guard.example"]));
        let first = url("https://guard.example/a?sig=1&range=0-1");
        assert!(redirect_allowed(&first, &url("https://guard.example/b")));
        assert!(!redirect_allowed(&first, &url("https://evil.example/b")));
        assert!(!redirect_allowed(&first, &url("http://127.0.0.1/b")));
        assert!(redirect_allowed(&url("https://rr1.googlevideo.com/v"), &url("https://rr2.googlevideo.com/v")));
    }
}
