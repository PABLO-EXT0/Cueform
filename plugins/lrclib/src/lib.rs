use agmusic_plugin_api::{
    LyricLine, Lyrics, LyricsPlugin, Plugin, PluginError, PluginManifest, PluginResult, Track,
};
use async_trait::async_trait;
use reqwest::{Client, StatusCode};
use serde::Deserialize;
use tracing::{debug, warn};

const PLUGIN_ID: &str = "lrclib";
const LRCLIB_GET_URL: &str = "https://lrclib.net/api/get";
const LRCLIB_SEARCH_URL: &str = "https://lrclib.net/api/search";
const LRCLIB_USER_AGENT: &str = "Cueform/0.1.0 (https://github.com/PABLO-EXT0/agmusic)";

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LrcLibEntry {
    #[serde(default)]
    track_name: Option<String>,
    #[serde(default)]
    artist_name: Option<String>,
    /// Length of the version LRCLIB timed, in seconds. May be fractional or null.
    #[serde(default)]
    duration: Option<f64>,
    #[serde(default)]
    synced_lyrics: Option<String>,
    #[serde(default)]
    plain_lyrics: Option<String>,
    #[serde(default)]
    instrumental: bool,
}

/// Lyrics plugin backed by the public LRCLIB API.
pub struct LrclibPlugin {
    manifest: PluginManifest,
    http: Client,
}

impl LrclibPlugin {
    /// Creates a new [`LrclibPlugin`] using `rustls-tls` and the embedded `plugin.json` manifest.
    pub fn new() -> PluginResult<Self> {
        let manifest = PluginManifest::from_json_str(include_str!("../plugin.json"))?;
        let http = Client::builder()
            .user_agent(LRCLIB_USER_AGENT)
            .build()
            .map_err(|err| PluginError::Internal(format!("failed to build HTTP client: {err}")))?;
        Ok(Self { manifest, http })
    }

    async fn fetch_exact_match(&self, track: &Track) -> PluginResult<Option<Lyrics>> {
        let title = track.title.trim();
        let artist = track.artists.join(", ");
        let artist_trimmed = artist.trim();
        if title.is_empty() || artist_trimmed.is_empty() {
            return Ok(None);
        }

        let mut params: Vec<(&str, String)> = vec![
            ("track_name", title.to_string()),
            ("artist_name", artist_trimmed.to_string()),
        ];
        if let Some(album) = track.album.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            params.push(("album_name", album.to_string()));
        }
        if track.duration_ms > 0 {
            params.push(("duration", (track.duration_ms / 1000).to_string()));
        }

        let response = self
            .http
            .get(LRCLIB_GET_URL)
            .header("User-Agent", LRCLIB_USER_AGENT)
            .query(&params)
            .send()
            .await
            .map_err(|err| PluginError::Network(format!("LRCLIB /api/get request failed: {err}")))?;

        match response.status() {
            StatusCode::NOT_FOUND => return Ok(None),
            StatusCode::TOO_MANY_REQUESTS => return Err(PluginError::RateLimited),
            status if !status.is_success() => {
                let body = response.text().await.unwrap_or_default();
                return Err(PluginError::Network(format!(
                    "HTTP {status} from LRCLIB /api/get: {}",
                    truncate_error(&body)
                )));
            }
            _ => {}
        }

        let entry = response.json::<LrcLibEntry>().await.map_err(|err| {
            PluginError::Network(format!("invalid JSON from LRCLIB /api/get: {err}"))
        })?;
        Ok(entry_to_lyrics(&track.id, entry))
    }

    async fn fetch_search_match(&self, track: &Track) -> PluginResult<Option<Lyrics>> {
        let primary_artist = track
            .artists
            .first()
            .map(String::as_str)
            .map(str::trim)
            .unwrap_or("");
        let query = format!("{} {}", track.title.trim(), primary_artist)
            .trim()
            .to_string();
        if query.is_empty() {
            return Ok(None);
        }

        let response = self
            .http
            .get(LRCLIB_SEARCH_URL)
            .header("User-Agent", LRCLIB_USER_AGENT)
            .query(&[("q", query.as_str())])
            .send()
            .await
            .map_err(|err| {
                PluginError::Network(format!("LRCLIB /api/search request failed: {err}"))
            })?;

        match response.status() {
            StatusCode::NOT_FOUND => return Ok(None),
            StatusCode::TOO_MANY_REQUESTS => return Err(PluginError::RateLimited),
            status if !status.is_success() => {
                let body = response.text().await.unwrap_or_default();
                return Err(PluginError::Network(format!(
                    "HTTP {status} from LRCLIB /api/search: {}",
                    truncate_error(&body)
                )));
            }
            _ => {}
        }

        let entries = response.json::<Vec<LrcLibEntry>>().await.map_err(|err| {
            PluginError::Network(format!("invalid JSON from LRCLIB /api/search: {err}"))
        })?;

        Ok(select_search_match(
            &track.id,
            &track.title,
            &track.artists,
            track.duration_ms,
            entries,
        ))
    }
}

#[async_trait]
impl Plugin for LrclibPlugin {
    fn manifest(&self) -> &PluginManifest {
        &self.manifest
    }

    fn as_lyrics(&self) -> Option<&dyn LyricsPlugin> {
        Some(self)
    }
}

#[async_trait]
impl LyricsPlugin for LrclibPlugin {
    async fn get_lyrics(&self, track: &Track) -> PluginResult<Option<Lyrics>> {
        if track.title.trim().is_empty() {
            return Ok(None);
        }

        let exact = match self.fetch_exact_match(track).await {
            Ok(Some(lyrics)) if lyrics.synced => return Ok(Some(lyrics)),
            // Plain-only exact match: still look for synced lyrics before settling for it.
            Ok(Some(lyrics)) => Some(lyrics),
            Ok(None) => {
                debug!(track_id = %track.id, "LRCLIB /api/get returned no lyrics, falling back to /api/search");
                None
            }
            Err(PluginError::RateLimited) => return Err(PluginError::RateLimited),
            Err(err) => {
                warn!(track_id = %track.id, error = %err, "LRCLIB /api/get failed, falling back to /api/search");
                None
            }
        };

        choose_between_exact_and_search(exact, self.fetch_search_match(track).await)
    }
}

/// Picks the final result when the exact lookup and the search fallback both ran.
///
/// Synced lyrics from either source win. A plain-only exact match is kept when the search
/// yields nothing synced, and a search failure never discards that plain result.
fn choose_between_exact_and_search(
    exact: Option<Lyrics>,
    search: PluginResult<Option<Lyrics>>,
) -> PluginResult<Option<Lyrics>> {
    match (exact, search) {
        (Some(_), Ok(Some(found))) if found.synced => Ok(Some(found)),
        (Some(plain), Ok(_)) => Ok(Some(plain)),
        (Some(plain), Err(err)) => {
            warn!(error = %err, "LRCLIB /api/search failed; keeping plain exact-match lyrics");
            Ok(Some(plain))
        }
        (None, search) => search,
    }
}

/// Lowercases a title or artist and keeps only letters and digits, after dropping
/// "(feat. ...)" / "[feat. ...]" groups and any "feat."/"ft."/"featuring" tail.
fn normalise_name(raw: &str) -> String {
    let lower = raw.to_lowercase();

    let mut without_groups = String::new();
    let mut rest = lower.as_str();
    while let Some(open) = rest.find(['(', '[']) {
        let close_char = if rest[open..].starts_with('(') { ')' } else { ']' };
        let Some(close_rel) = rest[open..].find(close_char) else {
            break;
        };
        let close = open + close_rel;
        without_groups.push_str(&rest[..open]);
        if feat_start(&rest[open + 1..close]).is_none() {
            without_groups.push_str(&rest[open..=close]);
        }
        rest = &rest[close + 1..];
    }
    without_groups.push_str(rest);

    if let Some(at) = feat_start(&without_groups) {
        without_groups.truncate(at);
    }

    without_groups.chars().filter(|c| c.is_alphanumeric()).collect()
}

/// Byte index of the first standalone "feat", "featuring" or "ft" marker followed by `.`,
/// whitespace or the end of the text.
fn feat_start(text: &str) -> Option<usize> {
    for (index, _) in text.char_indices() {
        let starts_word = text[..index]
            .chars()
            .next_back()
            .is_none_or(|c| !c.is_alphanumeric());
        if !starts_word {
            continue;
        }
        let rest = &text[index..];
        for marker in ["featuring", "feat", "ft"] {
            if let Some(after) = rest.strip_prefix(marker) {
                if after.chars().next().is_none_or(|c| c == '.' || c.is_whitespace()) {
                    return Some(index);
                }
            }
        }
    }
    None
}

/// Tolerance, in seconds, between a search result's length and the track's length.
const DURATION_TOLERANCE_SECS: f64 = 3.0;

/// Chooses the search result that best matches the track.
///
/// Only entries that look like the same song (title and primary artist match after
/// normalisation) and carry lyrics are considered; if there are none, every entry with
/// lyrics is considered. When the track length is known, synced lyrics are used only if the
/// closest timed version is within [`DURATION_TOLERANCE_SECS`]. Otherwise the words are
/// returned as plain text, because their timing belongs to another version.
fn select_search_match(
    track_id: &str,
    title: &str,
    artists: &[String],
    duration_ms: u64,
    entries: Vec<LrcLibEntry>,
) -> Option<Lyrics> {
    struct Candidate {
        same_song: bool,
        exact_title: bool,
        duration_secs: Option<f64>,
        lyrics: Lyrics,
    }

    let track_title = normalise_name(title);
    let track_artist = artists
        .first()
        .map(|artist| normalise_name(artist))
        .unwrap_or_default();

    let candidates: Vec<Candidate> = entries
        .into_iter()
        .filter_map(|entry| {
            let entry_title = normalise_name(entry.track_name.as_deref().unwrap_or(""));
            let exact_title = !track_title.is_empty() && entry_title == track_title;
            let same_song = is_same_song(
                &track_title,
                &track_artist,
                entry.track_name.as_deref().unwrap_or(""),
                entry.artist_name.as_deref().unwrap_or(""),
            );
            let duration_secs = entry.duration.filter(|d| d.is_finite() && *d > 0.0);
            let lyrics = entry_to_lyrics(track_id, entry)?;
            Some(Candidate { same_song, exact_title, duration_secs, lyrics })
        })
        .collect();

    let pool: Vec<Candidate> = if candidates.iter().any(|c| c.same_song) {
        let same_song: Vec<Candidate> = candidates.into_iter().filter(|c| c.same_song).collect();
        // An entry whose title equals the track's exactly beats looser containment matches,
        // even when that entry only has plain text.
        if same_song.iter().any(|c| c.exact_title) {
            same_song.into_iter().filter(|c| c.exact_title).collect()
        } else {
            same_song
        }
    } else {
        candidates
    };

    // Every pooled candidate has lyrics, so a candidate without synced lyrics has plain text.
    let synced_index = pool.iter().position(|c| c.lyrics.synced);

    let Some(track_secs) = (duration_ms > 0).then(|| duration_ms as f64 / 1000.0) else {
        return pool.into_iter().nth(synced_index.unwrap_or(0)).map(|c| c.lyrics);
    };

    if synced_index.is_none() {
        return pool.into_iter().next().map(|c| c.lyrics);
    }

    // Closest timed candidate; ties keep LRCLIB's order because only strictly smaller wins.
    let mut closest: Option<(usize, f64)> = None;
    for (index, candidate) in pool.iter().enumerate() {
        if !candidate.lyrics.synced {
            continue;
        }
        let Some(secs) = candidate.duration_secs else {
            continue;
        };
        let diff = (secs - track_secs).abs();
        if closest.is_none_or(|(_, best)| diff < best) {
            closest = Some((index, diff));
        }
    }

    if let Some((index, diff)) = closest {
        if diff <= DURATION_TOLERANCE_SECS {
            return pool.into_iter().nth(index).map(|c| c.lyrics);
        }
    }

    // Synced lyrics with unknown length are accepted; plain-only entries never qualify here.
    if let Some(index) = pool
        .iter()
        .position(|c| c.lyrics.synced && c.duration_secs.is_none())
    {
        return pool.into_iter().nth(index).map(|c| c.lyrics);
    }

    // Only out-of-tolerance timings are left: keep the words, drop the timing.
    let (index, _) = closest?;
    let timed = pool.into_iter().nth(index)?.lyrics;
    let plain_text = timed.plain_text.or_else(|| {
        let joined = timed
            .lines
            .iter()
            .map(|line| line.text.as_str())
            .collect::<Vec<_>>()
            .join("\n");
        (!joined.is_empty()).then_some(joined)
    });
    plain_text.map(|text| Lyrics {
        track_id: track_id.to_string(),
        synced: false,
        lines: Vec::new(),
        plain_text: Some(text),
        source: PLUGIN_ID.to_string(),
    })
}

fn is_same_song(track_title: &str, track_artist: &str, entry_title: &str, entry_artist: &str) -> bool {
    let entry_title = normalise_name(entry_title);
    if track_title.is_empty() || entry_title.is_empty() {
        return false;
    }
    let title_matches = entry_title == track_title
        || entry_title.contains(track_title)
        || track_title.contains(&entry_title);
    if !title_matches {
        return false;
    }
    if track_artist.is_empty() {
        return true;
    }
    let entry_artist = normalise_name(entry_artist);
    if entry_artist.is_empty() {
        return false;
    }
    entry_artist.contains(track_artist) || track_artist.contains(&entry_artist)
}

fn entry_to_lyrics(track_id: &str, entry: LrcLibEntry) -> Option<Lyrics> {
    if entry.instrumental
        && entry.synced_lyrics.as_deref().is_none_or(|s| s.trim().is_empty())
        && entry.plain_lyrics.as_deref().is_none_or(|s| s.trim().is_empty())
    {
        return None;
    }

    let plain_text = entry
        .plain_lyrics
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    if let Some(raw_synced) = entry.synced_lyrics.as_deref() {
        let lines = parse_lrc_lines(raw_synced);
        if !lines.is_empty() {
            let fallback_plain = plain_text.or_else(|| {
                let joined = lines
                    .iter()
                    .map(|l| l.text.as_str())
                    .collect::<Vec<_>>()
                    .join("\n");
                if joined.is_empty() {
                    None
                } else {
                    Some(joined)
                }
            });
            return Some(Lyrics {
                track_id: track_id.to_string(),
                synced: true,
                lines,
                plain_text: fallback_plain,
                source: PLUGIN_ID.to_string(),
            });
        }
    }

    plain_text.map(|text| Lyrics {
        track_id: track_id.to_string(),
        synced: false,
        lines: Vec::new(),
        plain_text: Some(text),
        source: PLUGIN_ID.to_string(),
    })
}

/// Parses LRC formatted text into chronologically sorted [`LyricLine`] entries.
///
/// Supports `[mm:ss.xx]`, `[mm:ss.xxx]`, `[mm:ss]`, and multiple timestamp tags per line
/// such as `[00:12.34][01:02.34]Text`. Non-timestamp metadata tags are ignored.
pub fn parse_lrc_lines(raw_lrc: &str) -> Vec<LyricLine> {
    let mut lines = Vec::new();

    for raw_line in raw_lrc.lines() {
        let mut remaining = raw_line.trim();
        if remaining.is_empty() {
            continue;
        }

        let mut timestamps = Vec::new();
        while remaining.starts_with('[') {
            let Some(close_idx) = remaining.find(']') else {
                break;
            };
            let tag = &remaining[1..close_idx];
            if let Some(ms) = parse_lrc_timestamp(tag) {
                timestamps.push(ms);
                remaining = remaining[close_idx + 1..].trim_start();
            } else {
                break;
            }
        }

        if timestamps.is_empty() {
            continue;
        }

        let text = remaining.trim();
        if text.is_empty() {
            continue;
        }

        for time_ms in timestamps {
            lines.push(LyricLine {
                time_ms,
                text: text.to_string(),
                translation: None,
            });
        }
    }

    lines.sort_by_key(|line| line.time_ms);
    lines
}

fn parse_lrc_timestamp(tag: &str) -> Option<u64> {
    let trimmed = tag.trim();
    let (mins_str, rest) = trimmed.split_once(':')?;
    if mins_str.is_empty() || !mins_str.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let mins = mins_str.parse::<u64>().ok()?;

    let (secs_str, frac_ms) = if let Some((s, f)) = rest.split_once('.').or_else(|| rest.split_once(':')) {
        if f.is_empty() || !f.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        let frac = parse_fraction_ms(f)?;
        (s, frac)
    } else {
        (rest, 0)
    };

    if secs_str.is_empty() || !secs_str.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let secs = secs_str.parse::<u64>().ok()?;
    if secs >= 60 {
        return None;
    }

    mins.checked_mul(60)?
        .checked_add(secs)?
        .checked_mul(1000)?
        .checked_add(frac_ms)
}

fn parse_fraction_ms(frac: &str) -> Option<u64> {
    let bytes = frac.as_bytes();
    match bytes.len() {
        1 => frac.parse::<u64>().ok()?.checked_mul(100),
        2 => frac.parse::<u64>().ok()?.checked_mul(10),
        3 => frac.parse::<u64>().ok(),
        _ => frac[..3].parse::<u64>().ok(),
    }
}

fn truncate_error(text: &str) -> &str {
    const MAX_LEN: usize = 200;
    if text.len() <= MAX_LEN {
        text
    } else {
        let mut end = MAX_LEN;
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        &text[..end]
    }
}

#[cfg(test)]
mod tests {
    use agmusic_plugin_api::PluginCapability;

    use super::*;

    #[test]
    fn manifest_parses_with_lyrics_capability() {
        let plugin = LrclibPlugin::new().expect("lrclib plugin should initialize");
        let manifest = plugin.manifest();
        assert_eq!(manifest.id, "lrclib");
        assert_eq!(manifest.name, "LRCLIB Lyrics");
        assert!(manifest.has_capability(PluginCapability::Lyrics));
        assert!(!manifest.has_capability(PluginCapability::Catalog));
        assert!(plugin.as_lyrics().is_some());
        assert!(plugin.as_catalog().is_none());
    }

    #[test]
    fn parse_lrc_lines_handles_centiseconds_milliseconds_and_multiple_tags() {
        let raw = "\
[ar:Signal Runner]
[ti:Midnight Signal]
[01:02.345]Second verse
[00:12.34][02:05.50]Repeated chorus
[00:05.5]Intro line
[00:30]Whole second line
[00:45.00]
";

        let lines = parse_lrc_lines(raw);
        assert_eq!(lines.len(), 5);

        assert_eq!(lines[0].time_ms, 5_500);
        assert_eq!(lines[0].text, "Intro line");

        assert_eq!(lines[1].time_ms, 12_340);
        assert_eq!(lines[1].text, "Repeated chorus");

        assert_eq!(lines[2].time_ms, 30_000);
        assert_eq!(lines[2].text, "Whole second line");

        assert_eq!(lines[3].time_ms, 62_345);
        assert_eq!(lines[3].text, "Second verse");

        assert_eq!(lines[4].time_ms, 125_500);
        assert_eq!(lines[4].text, "Repeated chorus");
    }

    #[test]
    fn parse_lrc_lines_ignores_malformed_and_preserves_bracketed_lyric_text() {
        let raw = "\
[by:Someone]
[invalid:99]Should be skipped
[00:10.00][Intro] Spoken word
[00:75.00]Invalid seconds
";

        let lines = parse_lrc_lines(raw);
        assert_eq!(lines.len(), 1);
        assert_eq!(lines[0].time_ms, 10_000);
        assert_eq!(lines[0].text, "[Intro] Spoken word");
    }

    #[test]
    fn entry_to_lyrics_falls_back_to_plain_lyrics_and_skips_empty_instrumental() {
        let plain_entry = LrcLibEntry {
            synced_lyrics: Some("[ar:Only Metadata]".to_string()),
            plain_lyrics: Some("  Line one\nLine two  ".to_string()),
            ..Default::default()
        };
        let plain_lyrics = entry_to_lyrics("t1", plain_entry).expect("plain fallback");
        assert!(!plain_lyrics.synced);
        assert!(plain_lyrics.lines.is_empty());
        assert_eq!(plain_lyrics.plain_text.as_deref(), Some("Line one\nLine two"));
        assert_eq!(plain_lyrics.source, "lrclib");

        let instrumental_entry = LrcLibEntry {
            instrumental: true,
            ..Default::default()
        };
        assert!(entry_to_lyrics("t2", instrumental_entry).is_none());
    }

    // ---- search selection ----

    const TRACK_ID: &str = "t1";

    fn search_track_args(title: &str, artist: &str, duration_ms: u64) -> (String, Vec<String>, u64) {
        (title.to_string(), vec![artist.to_string()], duration_ms)
    }

    fn timed_entry(title: &str, artist: &str, duration: Option<f64>, lyric: &str) -> LrcLibEntry {
        LrcLibEntry {
            track_name: Some(title.to_string()),
            artist_name: Some(artist.to_string()),
            duration,
            synced_lyrics: Some(format!("[00:01.00]{lyric}\n[00:05.00]{lyric} again")),
            ..Default::default()
        }
    }

    fn plain_entry(title: &str, artist: &str, duration: Option<f64>, lyric: &str) -> LrcLibEntry {
        LrcLibEntry {
            track_name: Some(title.to_string()),
            artist_name: Some(artist.to_string()),
            duration,
            plain_lyrics: Some(lyric.to_string()),
            ..Default::default()
        }
    }

    fn select(title: &str, artist: &str, duration_ms: u64, entries: Vec<LrcLibEntry>) -> Option<Lyrics> {
        let (title, artists, duration_ms) = search_track_args(title, artist, duration_ms);
        select_search_match(TRACK_ID, &title, &artists, duration_ms, entries)
    }

    #[test]
    fn search_skips_first_result_with_wrong_length() {
        let entries = vec![
            timed_entry("Song", "Artist", Some(250.0), "radio intro"),
            timed_entry("Song", "Artist", Some(201.0), "album words"),
        ];
        let lyrics = select("Song", "Artist", 200_000, entries).expect("a match");
        assert!(lyrics.synced);
        assert_eq!(lyrics.lines[0].text, "album words");
    }

    #[test]
    fn search_ignores_a_different_song_even_when_its_length_is_closer() {
        let entries = vec![
            timed_entry("Different Tune", "Artist", Some(200.0), "wrong song"),
            timed_entry("Song", "Artist", Some(230.0), "right song, other cut"),
        ];
        let lyrics = select("Song", "Artist", 200_000, entries).expect("a match");
        assert_eq!(lyrics.plain_text.as_deref(), Some("right song, other cut\nright song, other cut again"));
        assert!(!lyrics.synced, "out-of-tolerance timing must become plain text");
    }

    #[test]
    fn search_prefers_exact_title_over_containment_even_when_plain() {
        let entries = vec![
            timed_entry("Welcome Home", "Artist", Some(200.0), "containment words"),
            plain_entry("Home", "Artist", Some(240.0), "exact plain words"),
        ];
        let lyrics = select("Home", "Artist", 200_000, entries).expect("a match");
        assert!(!lyrics.synced);
        assert_eq!(lyrics.plain_text.as_deref(), Some("exact plain words"));
    }

    #[test]
    fn search_out_of_tolerance_becomes_plain_text_without_timing() {
        let entries = vec![timed_entry("Song", "Artist", Some(212.0), "sped up")];
        let lyrics = select("Song", "Artist", 200_000, entries).expect("a match");
        assert!(!lyrics.synced);
        assert!(lyrics.lines.is_empty());
        assert_eq!(lyrics.plain_text.as_deref(), Some("sped up\nsped up again"));
    }

    #[test]
    fn search_prefers_unknown_length_synced_over_out_of_tolerance() {
        let entries = vec![
            timed_entry("Song", "Artist", Some(240.0), "far"),
            timed_entry("Song", "Artist", None, "unknown length"),
        ];
        let lyrics = select("Song", "Artist", 200_000, entries).expect("a match");
        assert!(lyrics.synced);
        assert_eq!(lyrics.lines[0].text, "unknown length");
    }

    #[test]
    fn search_within_tolerance_uses_closest_and_keeps_order_on_ties() {
        let entries = vec![
            timed_entry("Song", "Artist", Some(202.0), "first tie"),
            timed_entry("Song", "Artist", Some(198.0), "second tie"),
            timed_entry("Song", "Artist", Some(200.5), "closest"),
        ];
        let lyrics = select("Song", "Artist", 200_000, entries).expect("a match");
        assert!(lyrics.synced);
        assert_eq!(lyrics.lines[0].text, "closest");

        let tie = vec![
            timed_entry("Song", "Artist", Some(202.0), "first tie"),
            timed_entry("Song", "Artist", Some(198.0), "second tie"),
        ];
        let lyrics = select("Song", "Artist", 200_000, tie).expect("a match");
        assert_eq!(lyrics.lines[0].text, "first tie");
    }

    #[test]
    fn search_with_unknown_track_length_takes_first_synced() {
        let entries = vec![
            plain_entry("Song", "Artist", Some(10.0), "plain first"),
            timed_entry("Song", "Artist", Some(999.0), "synced second"),
            timed_entry("Song", "Artist", Some(120.0), "synced third"),
        ];
        let lyrics = select("Song", "Artist", 0, entries).expect("a match");
        assert!(lyrics.synced);
        assert_eq!(lyrics.lines[0].text, "synced second");
    }

    #[test]
    fn search_with_unknown_track_length_and_no_synced_takes_first_plain() {
        let entries = vec![
            plain_entry("Song", "Artist", None, "first plain"),
            plain_entry("Song", "Artist", None, "second plain"),
        ];
        let lyrics = select("Song", "Artist", 0, entries).expect("a match");
        assert!(!lyrics.synced);
        assert_eq!(lyrics.plain_text.as_deref(), Some("first plain"));
    }

    #[test]
    fn search_without_synced_candidates_takes_first_plain_even_when_length_is_known() {
        let entries = vec![
            plain_entry("Song", "Artist", Some(300.0), "first plain"),
            plain_entry("Song", "Artist", Some(200.0), "second plain"),
        ];
        let lyrics = select("Song", "Artist", 200_000, entries).expect("a match");
        assert!(!lyrics.synced);
        assert_eq!(lyrics.plain_text.as_deref(), Some("first plain"));
    }

    #[test]
    fn search_matches_feat_titles_and_artists() {
        let entries = vec![
            timed_entry("Song (feat. Guest)", "Artist & Friend", Some(200.0), "featured version"),
        ];
        let lyrics = select("Song [Remastered] feat. Other", "Artist", 200_000, entries).expect("a match");
        assert!(lyrics.synced);
        assert_eq!(lyrics.lines[0].text, "featured version");

        assert_eq!(normalise_name("Song ft. X"), "song");
        assert_eq!(normalise_name("Song featuring X"), "song");
        assert_eq!(normalise_name("Song [feat. X]"), "song");
        assert_eq!(normalise_name("Featherweight"), "featherweight");
        assert_eq!(normalise_name("Don't Stop (2011 Mix)"), "dontstop2011mix");
    }

    #[test]
    fn search_requires_matching_primary_artist_when_track_has_one() {
        let entries = vec![timed_entry("Song", "Someone Else", Some(200.0), "not them")];
        let lyrics = select("Song", "Artist", 200_000, entries).expect("a match");
        assert!(lyrics.synced);
        assert_eq!(lyrics.lines[0].text, "not them", "no same-song entry: all entries are considered as before");
    }

    #[test]
    fn search_without_track_artist_skips_artist_check() {
        let entries = vec![timed_entry("Song", "Anyone", Some(200.0), "any artist")];
        let lyrics = select("Song", "", 200_000, entries).expect("a match");
        assert_eq!(lyrics.lines[0].text, "any artist");
    }

    #[test]
    fn choose_keeps_plain_exact_match_unless_search_is_synced() {
        let plain = Lyrics {
            track_id: TRACK_ID.to_string(),
            synced: false,
            lines: Vec::new(),
            plain_text: Some("exact plain".to_string()),
            source: PLUGIN_ID.to_string(),
        };
        let synced = Lyrics {
            synced: true,
            lines: vec![LyricLine { time_ms: 1000, text: "searched".to_string(), translation: None }],
            plain_text: Some("searched".to_string()),
            ..plain.clone()
        };

        let picked = choose_between_exact_and_search(Some(plain.clone()), Ok(Some(synced.clone()))).unwrap();
        assert_eq!(picked, Some(synced));

        let picked = choose_between_exact_and_search(Some(plain.clone()), Ok(None)).unwrap();
        assert_eq!(picked, Some(plain.clone()));

        let picked = choose_between_exact_and_search(Some(plain.clone()), Ok(Some(plain.clone()))).unwrap();
        assert_eq!(picked, Some(plain.clone()));

        let failed = PluginError::Network("search down".to_string());
        let picked = choose_between_exact_and_search(Some(plain.clone()), Err(failed)).unwrap();
        assert_eq!(picked, Some(plain));

        let picked = choose_between_exact_and_search(None, Err(PluginError::Network("down".into())));
        assert!(picked.is_err());
    }
}
