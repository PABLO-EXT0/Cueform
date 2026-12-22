use std::collections::HashMap;
use std::sync::Arc;

use agmusic_plugin_api::{
    Album, AlbumDetail, Artist, ArtistDetail, AudioStream, CatalogPlugin, FeedSection, ImportPage,
    ImportSource, LyricLine, Lyrics, LyricsPlugin, Plugin, PluginCapability, PluginError,
    PluginManifest, PluginResult, Playlist, PlaylistImportPlugin, ScrobblerPlugin, SearchResult,
    SearchType, StreamQuality, StreamResolverPlugin, Track,
};
use async_trait::async_trait;
use serde::Deserialize;

use super::sandbox::{run_plugin_call, HostBackend};
use crate::plugins::url_guard;

const MAX_LYRIC_LINES: usize = 5_000;
/// Max characters kept per synced lyric line.
const MAX_LYRIC_LINE_CHARS: usize = 500;
const MAX_PLAIN_CHARS: usize = 200_000;
const MAX_IMPORT_SOURCES: usize = 500;
const MAX_IMPORT_PAGE_TRACKS: usize = 500;
const MAX_CATALOG_ITEMS: usize = 200;
const MAX_FEED_SECTIONS: usize = 30;
const MAX_FIELD_CHARS: usize = 500;
const MAX_URL_CHARS: usize = 2_048;

/// A plugin implemented by a JavaScript entry file running in the QuickJS sandbox.
///
/// Supported capabilities in API v3:
/// - `catalog`: `search(query, searchType)`, `getHomeFeed()`, `getUserPlaylists()`,
///   `getPlaylistTracks(playlistId)`, `getAlbum(albumId)`, `getArtist(artistId)`, and optional
///   `getSearchSuggestions(query)`, `getRelatedTracks(trackId)`.
/// - `stream_resolver`: `resolveStream(track, quality)`.
/// - `scrobbler`: `nowPlaying(track)` and `scrobble(track, playedAtUnix)`.
/// - `lyrics`: `getLyrics(track)` returning `{ synced?: [{timeMs, text}], plain?: string }`.
/// - `playlist_import`: `listSources()` and `fetchPlaylist(sourceId, cursor)`.
///
/// Any of the functions may be async.
pub struct JsPlugin {
    manifest: PluginManifest,
    source: Arc<str>,
    backend: Arc<dyn HostBackend>,
}

impl JsPlugin {
    pub fn new(
        manifest: PluginManifest,
        source: String,
        backend: Arc<dyn HostBackend>,
    ) -> PluginResult<Self> {
        manifest.validate()?;
        for cap in &manifest.capabilities {
            if !matches!(
                cap,
                PluginCapability::Catalog
                    | PluginCapability::StreamResolver
                    | PluginCapability::Scrobbler
                    | PluginCapability::Lyrics
                    | PluginCapability::PlaylistImport
            ) {
                return Err(PluginError::InvalidManifest(format!(
                    "capability {cap:?} is not supported for JS plugins"
                )));
            }
        }
        if let Some(oauth) = &manifest.oauth {
            backend.register_oauth(&manifest.id, oauth);
        }
        Ok(Self { manifest, source: source.into(), backend })
    }

    async fn call(&self, export: &'static str, args: Vec<String>) -> PluginResult<Option<String>> {
        let (id, perms) = (self.manifest.id.clone(), self.manifest.permissions.clone());
        let (backend, source) = (self.backend.clone(), self.source.clone());
        tokio::task::spawn_blocking(move || {
            run_plugin_call(&id, &perms, &backend, &source, export, &args)
        })
        .await
        .map_err(|e| PluginError::Internal(format!("plugin task failed: {e}")))?
    }
}

#[async_trait]
impl Plugin for JsPlugin {
    fn manifest(&self) -> &PluginManifest {
        &self.manifest
    }

    fn as_catalog(&self) -> Option<&dyn CatalogPlugin> {
        self.manifest.has_capability(PluginCapability::Catalog).then_some(self)
    }

    fn as_stream_resolver(&self) -> Option<&dyn StreamResolverPlugin> {
        self.manifest
            .has_capability(PluginCapability::StreamResolver)
            .then_some(self)
    }

    fn as_scrobbler(&self) -> Option<&dyn ScrobblerPlugin> {
        self.manifest.has_capability(PluginCapability::Scrobbler).then_some(self)
    }

    fn as_lyrics(&self) -> Option<&dyn LyricsPlugin> {
        self.manifest.has_capability(PluginCapability::Lyrics).then_some(self)
    }

    fn as_playlist_import(&self) -> Option<&dyn PlaylistImportPlugin> {
        self.manifest.has_capability(PluginCapability::PlaylistImport).then_some(self)
    }
}

fn track_json(track: &Track) -> PluginResult<String> {
    serde_json::to_string(track).map_err(|e| PluginError::Internal(e.to_string()))
}

#[async_trait]
impl ScrobblerPlugin for JsPlugin {
    async fn now_playing(&self, track: &Track) -> PluginResult<()> {
        self.call("nowPlaying", vec![track_json(track)?]).await.map(|_| ())
    }

    async fn scrobble(&self, track: &Track, played_at_unix: i64) -> PluginResult<()> {
        self.call("scrobble", vec![track_json(track)?, played_at_unix.to_string()])
            .await
            .map(|_| ())
    }
}

/// Shape returned by a plugin's `getLyrics`.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsLyrics {
    #[serde(default)]
    synced: Option<Vec<JsLyricLine>>,
    #[serde(default)]
    plain: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsLyricLine {
    time_ms: f64,
    text: String,
}

/// Converts the JSON returned by a plugin into [`Lyrics`]; `None` when it holds no lyrics.
pub(super) fn parse_js_lyrics(track_id: &str, source: &str, json: &str) -> PluginResult<Option<Lyrics>> {
    let raw: Option<JsLyrics> = serde_json::from_str(json)
        .map_err(|e| PluginError::Internal(format!("invalid getLyrics result: {e}")))?;
    let Some(raw) = raw else { return Ok(None) };

    let mut lines: Vec<LyricLine> = raw
        .synced
        .unwrap_or_default()
        .into_iter()
        .filter(|l| l.time_ms.is_finite() && l.time_ms >= 0.0 && !l.text.trim().is_empty())
        .take(MAX_LYRIC_LINES)
        .map(|l| LyricLine { time_ms: l.time_ms as u64, text: l.text.trim().chars().take(MAX_LYRIC_LINE_CHARS).collect(), translation: None })
        .collect();
    lines.sort_by_key(|l| l.time_ms);

    let plain_text = raw
        .plain
        .map(|p| p.trim().chars().take(MAX_PLAIN_CHARS).collect::<String>())
        .filter(|p| !p.is_empty());

    if lines.is_empty() && plain_text.is_none() {
        return Ok(None);
    }
    let plain_text = plain_text.or_else(|| {
        let joined = lines.iter().map(|l| l.text.as_str()).collect::<Vec<_>>().join("\n");
        (!joined.is_empty()).then_some(joined)
    });
    Ok(Some(Lyrics {
        track_id: track_id.to_string(),
        synced: !lines.is_empty(),
        lines,
        plain_text,
        source: source.to_string(),
    }))
}

#[async_trait]
impl LyricsPlugin for JsPlugin {
    async fn get_lyrics(&self, track: &Track) -> PluginResult<Option<Lyrics>> {
        match self.call("getLyrics", vec![track_json(track)?]).await? {
            Some(json) => parse_js_lyrics(&track.id, &self.manifest.id, &json),
            None => Ok(None),
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsImportTrack {
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    title: String,
    #[serde(default)]
    artists: Vec<String>,
    #[serde(default)]
    album: Option<String>,
    #[serde(default)]
    duration_ms: Option<f64>,
    #[serde(default)]
    isrc: Option<String>,
    #[serde(default)]
    explicit: Option<bool>,
}

#[derive(Debug, Default, Deserialize)]
struct JsImportPage {
    #[serde(default)]
    tracks: Vec<JsImportTrack>,
    #[serde(default)]
    next: Option<String>,
}

fn clip(s: &str) -> String {
    s.trim().chars().take(MAX_FIELD_CHARS).collect()
}

/// Parses the result of `listSources()`; entries without id or name are dropped.
pub(super) fn parse_import_sources(json: &str) -> PluginResult<Vec<ImportSource>> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Raw {
        id: String,
        name: String,
        #[serde(default)]
        track_count: Option<f64>,
    }
    let raw: Option<Vec<Raw>> = serde_json::from_str(json)
        .map_err(|e| PluginError::Internal(format!("invalid listSources result: {e}")))?;
    Ok(raw
        .unwrap_or_default()
        .into_iter()
        .filter(|r| !r.id.trim().is_empty() && !r.name.trim().is_empty())
        .take(MAX_IMPORT_SOURCES)
        .map(|r| ImportSource {
            id: r.id,
            name: clip(&r.name),
            track_count: r.track_count.filter(|c| c.is_finite() && *c >= 0.0).map(|c| c as u32),
        })
        .collect())
}

/// Parses the result of `fetchPlaylist()` into model tracks owned by `plugin_id`. Tracks without
/// a title are dropped; they only serve as match queries and are never played directly.
pub(super) fn parse_import_page(plugin_id: &str, json: &str) -> PluginResult<ImportPage> {
    let raw: Option<JsImportPage> = serde_json::from_str(json)
        .map_err(|e| PluginError::Internal(format!("invalid fetchPlaylist result: {e}")))?;
    let raw = raw.unwrap_or_default();
    let tracks = raw
        .tracks
        .into_iter()
        .take(MAX_IMPORT_PAGE_TRACKS)
        .enumerate()
        .filter(|(_, t)| !t.title.trim().is_empty())
        .map(|(i, t)| Track {
            id: t.id.map(|s| clip(&s)).filter(|s| !s.is_empty()).unwrap_or_else(|| format!("import-{i}")),
            plugin_id: plugin_id.to_string(),
            title: clip(&t.title),
            artists: t.artists.iter().map(|a| clip(a)).filter(|a| !a.is_empty()).collect(),
            album: t.album.map(|a| clip(&a)).filter(|a| !a.is_empty()),
            album_id: None,
            duration_ms: t.duration_ms.filter(|d| d.is_finite() && *d >= 0.0).map_or(0, |d| d as u64),
            isrc: t.isrc.map(|s| clip(&s)).filter(|s| !s.is_empty()),
            artwork_url: None,
            explicit: t.explicit,
        })
        .collect();
    Ok(ImportPage { tracks, next: raw.next.map(|n| clip(&n)).filter(|n| !n.is_empty()) })
}

#[async_trait]
impl PlaylistImportPlugin for JsPlugin {
    async fn list_sources(&self) -> PluginResult<Vec<ImportSource>> {
        match self.call("listSources", vec![]).await? {
            Some(json) => parse_import_sources(&json),
            None => Ok(Vec::new()),
        }
    }

    async fn fetch_playlist(&self, source_id: &str, cursor: Option<&str>) -> PluginResult<ImportPage> {
        let enc = |v: &str| serde_json::to_string(v).map_err(|e| PluginError::Internal(e.to_string()));
        let args = vec![enc(source_id)?, cursor.map_or_else(|| Ok("null".to_string()), enc)?];
        match self.call("fetchPlaylist", args).await? {
            Some(json) => parse_import_page(&self.manifest.id, &json),
            None => Ok(ImportPage::default()),
        }
    }
}

fn clip_url(s: Option<String>) -> Option<String> {
    s.map(|u| u.trim().chars().take(MAX_URL_CHARS).collect::<String>())
        .filter(|u| u.starts_with("http://") || u.starts_with("https://"))
}

/// Covers from hosts the plugin has not declared are dropped.
fn artwork(manifest: &PluginManifest, url: Option<String>) -> Option<String> {
    clip_url(url).filter(|u| url_guard::allows_artwork(&manifest.permissions, u))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsTrack {
    #[serde(default)]
    id: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    artists: Vec<String>,
    #[serde(default)]
    album: Option<String>,
    #[serde(default)]
    album_id: Option<String>,
    #[serde(default)]
    duration_ms: Option<f64>,
    #[serde(default)]
    isrc: Option<String>,
    #[serde(default)]
    artwork_url: Option<String>,
    #[serde(default)]
    explicit: Option<bool>,
}

impl JsTrack {
    fn into_model(self, manifest: &PluginManifest) -> Option<Track> {
        let id = clip(&self.id);
        let title = clip(&self.title);
        if id.is_empty() || title.is_empty() {
            return None;
        }
        Some(Track {
            id,
            plugin_id: manifest.id.clone(),
            title,
            artists: self.artists.iter().map(|a| clip(a)).filter(|a| !a.is_empty()).collect(),
            album: self.album.map(|a| clip(&a)).filter(|a| !a.is_empty()),
            album_id: self.album_id.map(|a| clip(&a)).filter(|a| !a.is_empty()),
            duration_ms: self
                .duration_ms
                .filter(|d| d.is_finite() && *d >= 0.0)
                .map_or(0, |d| d as u64),
            isrc: self.isrc.map(|s| clip(&s)).filter(|s| !s.is_empty()),
            artwork_url: artwork(manifest, self.artwork_url),
            explicit: self.explicit,
        })
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsAlbum {
    #[serde(default)]
    id: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    artists: Vec<String>,
    #[serde(default)]
    artwork_url: Option<String>,
    #[serde(default)]
    release_year: Option<u16>,
    #[serde(default)]
    track_count: Option<u32>,
}

impl JsAlbum {
    fn into_model(self, manifest: &PluginManifest) -> Option<Album> {
        let id = clip(&self.id);
        let title = clip(&self.title);
        if id.is_empty() || title.is_empty() {
            return None;
        }
        Some(Album {
            id,
            plugin_id: manifest.id.clone(),
            title,
            artists: self.artists.iter().map(|a| clip(a)).filter(|a| !a.is_empty()).collect(),
            artwork_url: artwork(manifest, self.artwork_url),
            release_year: self.release_year,
            track_count: self.track_count,
        })
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsArtist {
    #[serde(default)]
    id: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    artwork_url: Option<String>,
    #[serde(default)]
    followers: Option<u64>,
}

impl JsArtist {
    fn into_model(self, manifest: &PluginManifest) -> Option<Artist> {
        let id = clip(&self.id);
        let name = clip(&self.name);
        if id.is_empty() || name.is_empty() {
            return None;
        }
        Some(Artist {
            id,
            plugin_id: manifest.id.clone(),
            name,
            artwork_url: artwork(manifest, self.artwork_url),
            followers: self.followers,
        })
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsPlaylist {
    #[serde(default)]
    id: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    owner: Option<String>,
    #[serde(default)]
    artwork_url: Option<String>,
    #[serde(default)]
    track_count: u32,
}

impl JsPlaylist {
    fn into_model(self, manifest: &PluginManifest) -> Option<Playlist> {
        let id = clip(&self.id);
        let title = clip(&self.title);
        if id.is_empty() || title.is_empty() {
            return None;
        }
        Some(Playlist {
            id,
            plugin_id: manifest.id.clone(),
            title,
            description: self.description.map(|s| clip(&s)).filter(|s| !s.is_empty()),
            owner: self.owner.map(|s| clip(&s)).filter(|s| !s.is_empty()),
            artwork_url: artwork(manifest, self.artwork_url),
            track_count: self.track_count,
        })
    }
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsSearchResult {
    #[serde(default)]
    tracks: Vec<JsTrack>,
    #[serde(default)]
    albums: Vec<JsAlbum>,
    #[serde(default)]
    artists: Vec<JsArtist>,
    #[serde(default)]
    playlists: Vec<JsPlaylist>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsFeedSection {
    #[serde(default)]
    id: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    tracks: Vec<JsTrack>,
    #[serde(default)]
    albums: Vec<JsAlbum>,
    #[serde(default)]
    playlists: Vec<JsPlaylist>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsAlbumDetail {
    album: JsAlbum,
    #[serde(default)]
    tracks: Vec<JsTrack>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsArtistDetail {
    artist: JsArtist,
    #[serde(default)]
    top_tracks: Vec<JsTrack>,
    #[serde(default)]
    albums: Vec<JsAlbum>,
    #[serde(default)]
    singles: Vec<JsAlbum>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsAudioStream {
    url: String,
    #[serde(default)]
    mime_type: Option<String>,
    #[serde(default)]
    bitrate: Option<u32>,
    #[serde(default)]
    expires_at: Option<i64>,
    #[serde(default)]
    headers: Option<HashMap<String, String>>,
    #[serde(default)]
    resolved_track_id: Option<String>,
}

fn enc_json<T: serde::Serialize + ?Sized>(val: &T) -> PluginResult<String> {
    serde_json::to_string(val).map_err(|e| PluginError::Internal(e.to_string()))
}

#[async_trait]
impl CatalogPlugin for JsPlugin {
    async fn search(&self, query: &str, search_type: SearchType) -> PluginResult<SearchResult> {
        let Some(json) = self
            .call("search", vec![enc_json(query)?, enc_json(&search_type)?])
            .await?
        else {
            return Ok(SearchResult::default());
        };
        let raw: Option<JsSearchResult> = serde_json::from_str(&json)
            .map_err(|e| PluginError::Internal(format!("invalid search result: {e}")))?;
        let raw = raw.unwrap_or_default();
        let pid = &self.manifest;
        Ok(SearchResult {
            tracks: raw.tracks.into_iter().take(MAX_CATALOG_ITEMS).filter_map(|t| t.into_model(pid)).collect(),
            albums: raw.albums.into_iter().take(MAX_CATALOG_ITEMS).filter_map(|a| a.into_model(pid)).collect(),
            artists: raw.artists.into_iter().take(MAX_CATALOG_ITEMS).filter_map(|a| a.into_model(pid)).collect(),
            playlists: raw.playlists.into_iter().take(MAX_CATALOG_ITEMS).filter_map(|p| p.into_model(pid)).collect(),
        })
    }

    async fn get_home_feed(&self) -> PluginResult<Vec<FeedSection>> {
        let json = match self.call("getHomeFeed", vec![]).await {
            Ok(Some(j)) => j,
            Ok(None) | Err(PluginError::Unsupported(_)) => return Ok(Vec::new()),
            Err(e) => return Err(e),
        };
        let raw: Option<Vec<JsFeedSection>> = serde_json::from_str(&json)
            .map_err(|e| PluginError::Internal(format!("invalid getHomeFeed result: {e}")))?;
        let pid = &self.manifest;
        Ok(raw
            .unwrap_or_default()
            .into_iter()
            .take(MAX_FEED_SECTIONS)
            .enumerate()
            .filter_map(|(i, s)| {
                let title = clip(&s.title);
                if title.is_empty() {
                    return None;
                }
                let id = clip(&s.id);
                Some(FeedSection {
                    id: if id.is_empty() { format!("{}-feed-{i}", pid.id) } else { id },
                    title,
                    tracks: s.tracks.into_iter().take(MAX_CATALOG_ITEMS).filter_map(|t| t.into_model(pid)).collect(),
                    albums: s.albums.into_iter().take(MAX_CATALOG_ITEMS).filter_map(|a| a.into_model(pid)).collect(),
                    playlists: s.playlists.into_iter().take(MAX_CATALOG_ITEMS).filter_map(|p| p.into_model(pid)).collect(),
                })
            })
            .collect())
    }

    async fn get_user_playlists(&self) -> PluginResult<Vec<Playlist>> {
        let json = match self.call("getUserPlaylists", vec![]).await {
            Ok(Some(j)) => j,
            Ok(None) | Err(PluginError::Unsupported(_)) => return Ok(Vec::new()),
            Err(e) => return Err(e),
        };
        let raw: Option<Vec<JsPlaylist>> = serde_json::from_str(&json)
            .map_err(|e| PluginError::Internal(format!("invalid getUserPlaylists result: {e}")))?;
        let pid = &self.manifest;
        Ok(raw
            .unwrap_or_default()
            .into_iter()
            .take(MAX_CATALOG_ITEMS)
            .filter_map(|p| p.into_model(pid))
            .collect())
    }

    async fn get_playlist_tracks(&self, playlist_id: &str) -> PluginResult<Vec<Track>> {
        let Some(json) = self
            .call("getPlaylistTracks", vec![enc_json(playlist_id)?])
            .await?
        else {
            return Ok(Vec::new());
        };
        let raw: Option<Vec<JsTrack>> = serde_json::from_str(&json)
            .map_err(|e| PluginError::Internal(format!("invalid getPlaylistTracks result: {e}")))?;
        let pid = &self.manifest;
        Ok(raw
            .unwrap_or_default()
            .into_iter()
            .take(MAX_CATALOG_ITEMS)
            .filter_map(|t| t.into_model(pid))
            .collect())
    }

    async fn get_album(&self, album_id: &str) -> PluginResult<AlbumDetail> {
        let json = self
            .call("getAlbum", vec![enc_json(album_id)?])
            .await?
            .ok_or_else(|| PluginError::NotFound(format!("album `{album_id}` not found")))?;
        let raw: JsAlbumDetail = serde_json::from_str(&json)
            .map_err(|e| PluginError::Internal(format!("invalid getAlbum result: {e}")))?;
        let pid = &self.manifest;
        let album = raw
            .album
            .into_model(pid)
            .ok_or_else(|| PluginError::Internal("getAlbum returned invalid album".into()))?;
        Ok(AlbumDetail {
            album,
            tracks: raw
                .tracks
                .into_iter()
                .take(MAX_CATALOG_ITEMS)
                .filter_map(|t| t.into_model(pid))
                .collect(),
        })
    }

    async fn get_artist(&self, artist_id: &str) -> PluginResult<ArtistDetail> {
        let json = self
            .call("getArtist", vec![enc_json(artist_id)?])
            .await?
            .ok_or_else(|| PluginError::NotFound(format!("artist `{artist_id}` not found")))?;
        let raw: JsArtistDetail = serde_json::from_str(&json)
            .map_err(|e| PluginError::Internal(format!("invalid getArtist result: {e}")))?;
        let pid = &self.manifest;
        let artist = raw
            .artist
            .into_model(pid)
            .ok_or_else(|| PluginError::Internal("getArtist returned invalid artist".into()))?;
        Ok(ArtistDetail {
            artist,
            top_tracks: raw.top_tracks.into_iter().take(MAX_CATALOG_ITEMS).filter_map(|t| t.into_model(pid)).collect(),
            albums: raw.albums.into_iter().take(MAX_CATALOG_ITEMS).filter_map(|a| a.into_model(pid)).collect(),
            singles: raw.singles.into_iter().take(MAX_CATALOG_ITEMS).filter_map(|a| a.into_model(pid)).collect(),
        })
    }

    async fn get_search_suggestions(&self, query: &str) -> PluginResult<Vec<String>> {
        let json = match self.call("getSearchSuggestions", vec![enc_json(query)?]).await {
            Ok(Some(j)) => j,
            Ok(None) | Err(PluginError::Unsupported(_)) => return Ok(Vec::new()),
            Err(e) => return Err(e),
        };
        let raw: Option<Vec<String>> = serde_json::from_str(&json)
            .map_err(|e| PluginError::Internal(format!("invalid getSearchSuggestions result: {e}")))?;
        Ok(raw
            .unwrap_or_default()
            .into_iter()
            .take(25)
            .map(|s| clip(&s))
            .filter(|s| !s.is_empty())
            .collect())
    }

    async fn get_related_tracks(&self, track_id: &str) -> PluginResult<Vec<Track>> {
        let json = match self.call("getRelatedTracks", vec![enc_json(track_id)?]).await {
            Ok(Some(j)) => j,
            Ok(None) | Err(PluginError::Unsupported(_)) => return Ok(Vec::new()),
            Err(e) => return Err(e),
        };
        let raw: Option<Vec<JsTrack>> = serde_json::from_str(&json)
            .map_err(|e| PluginError::Internal(format!("invalid getRelatedTracks result: {e}")))?;
        let pid = &self.manifest;
        Ok(raw
            .unwrap_or_default()
            .into_iter()
            .take(MAX_CATALOG_ITEMS)
            .filter_map(|t| t.into_model(pid))
            .collect())
    }
}

#[async_trait]
impl StreamResolverPlugin for JsPlugin {
    async fn resolve_stream(
        &self,
        track: &Track,
        quality: StreamQuality,
    ) -> PluginResult<AudioStream> {
        let json = self
            .call("resolveStream", vec![track_json(track)?, enc_json(&quality)?])
            .await?
            .ok_or_else(|| {
                PluginError::NotFound(format!("no stream returned for `{}`", track.id))
            })?;
        let raw: Option<JsAudioStream> = serde_json::from_str(&json)
            .map_err(|e| PluginError::Internal(format!("invalid resolveStream result: {e}")))?;
        let Some(raw) = raw else {
            return Err(PluginError::NotFound(format!(
                "no stream returned for `{}`",
                track.id
            )));
        };
        let url = clip_url(Some(raw.url)).ok_or_else(|| {
            PluginError::Internal("resolveStream returned non-http(s) url".into())
        })?;
        let perms = &self.manifest.permissions;
        if !url_guard::allows_stream(perms, &url) {
            let host = url::Url::parse(&url).ok().and_then(|u| u.host_str().map(str::to_string));
            return Err(PluginError::PermissionDenied(format!(
                "permission denied: stream host `{}` is not in permissions.network",
                host.unwrap_or_default()
            )));
        }
        url_guard::record_stream(&url, perms);
        Ok(AudioStream {
            url,
            mime_type: raw
                .mime_type
                .map(|m| clip(&m))
                .filter(|m| !m.is_empty())
                .unwrap_or_else(|| "audio/mp4".to_string()),
            bitrate: raw.bitrate.unwrap_or(128),
            expires_at: raw.expires_at,
            // A `Host` header would send the request somewhere other than the checked URL.
            headers: raw
                .headers
                .map(|mut h| {
                    h.retain(|k, _| !k.trim().eq_ignore_ascii_case("host"));
                    h
                })
                .filter(|h| !h.is_empty()),
            resolver_plugin_id: self.manifest.id.clone(),
            resolved_track_id: raw.resolved_track_id.map(|id| clip(&id)).filter(|id| !id.is_empty()),
        })
    }
}
