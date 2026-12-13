// Echo-style Spotify Live Catalog & Playlist Import plugin for Vesper (API v3, QuickJS sandbox).
// Metadata-only catalog: playback resolves audio streams through Vesper's active StreamResolver
// (YouTube Music / Lossless / 320 kbps extension) using ISRC-first TrackMatcher scoring.

const API = "https://api.spotify.com/v1";
const LIKED_PLAYLIST_ID = "liked";
const PAGE = 50;
const PAGES_PER_CALL = 4;

function token() {
  const t = host.oauth.getAccessToken();
  if (!t) {
    throw new Error("Not signed in to Spotify. Open Settings > Plugins > Spotify > Account to sign in.");
  }
  return t;
}

function api(path, { soft404 = false } = {}) {
  const res = host.fetch(API + path, {
    headers: {
      Authorization: "Bearer " + token(),
      Accept: "application/json",
    },
  });
  if (res.status === 401) throw new Error("Spotify sign-in expired; please sign in again.");
  if (res.status === 403) {
    throw new Error("Spotify refused access (HTTP 403). Check your developer app User Management and scopes.");
  }
  if (res.status === 429) throw new Error("Spotify rate limit reached; try again shortly.");
  if (res.status === 404 && soft404) return null;
  if (res.status < 200 || res.status >= 300) throw new Error("Spotify returned HTTP " + res.status);
  try {
    return JSON.parse(res.body);
  } catch (_) {
    throw new Error("Spotify returned invalid JSON");
  }
}

function pickImage(images) {
  if (!Array.isArray(images) || images.length === 0) return undefined;
  return (images[0] && images[0].url) || undefined;
}

function yearFromDate(raw) {
  if (!raw || typeof raw !== "string") return undefined;
  const y = Number(raw.slice(0, 4));
  return Number.isInteger(y) && y > 1900 && y < 3000 ? y : undefined;
}

function totalOf(obj) {
  const n = obj && obj.total != null ? obj.total : null;
  return typeof n === "number" && n >= 0 ? n : undefined;
}

function toTrack(t, fallbackAlbum) {
  if (!t || t.is_local || (t.type && t.type !== "track") || !t.id || !t.name) return null;
  const alb = t.album || fallbackAlbum;
  return {
    id: String(t.id),
    title: String(t.name),
    artists: (t.artists || []).map((a) => a && a.name).filter(Boolean),
    album: (alb && alb.name) || undefined,
    albumId: (alb && alb.id) || undefined,
    durationMs: typeof t.duration_ms === "number" ? t.duration_ms : 0,
    isrc: (t.external_ids && t.external_ids.isrc) || undefined,
    artworkUrl: pickImage(alb && alb.images),
    explicit: typeof t.explicit === "boolean" ? t.explicit : undefined,
  };
}

function toAlbum(a) {
  if (!a || !a.id || !a.name) return null;
  return {
    id: String(a.id),
    title: String(a.name),
    artists: (a.artists || []).map((ar) => ar && ar.name).filter(Boolean),
    artworkUrl: pickImage(a.images),
    releaseYear: yearFromDate(a.release_date),
    trackCount: typeof a.total_tracks === "number" ? a.total_tracks : undefined,
  };
}

function toArtist(ar) {
  if (!ar || !ar.id || !ar.name) return null;
  return {
    id: String(ar.id),
    name: String(ar.name),
    artworkUrl: pickImage(ar.images),
    followers: ar.followers && typeof ar.followers.total === "number" ? ar.followers.total : undefined,
  };
}

function toPlaylist(p) {
  if (!p || !p.id || !p.name) return null;
  return {
    id: String(p.id),
    title: String(p.name),
    description: p.description || undefined,
    owner: (p.owner && (p.owner.display_name || p.owner.id)) || undefined,
    artworkUrl: pickImage(p.images),
    trackCount: totalOf(p.tracks) ?? totalOf(p.items) ?? 0,
  };
}

function search(query, searchType) {
  const q = encodeURIComponent(String(query || "").trim());
  if (!q) return { tracks: [], albums: [], artists: [], playlists: [] };

  let types;
  switch (searchType) {
    case "track":
      types = "track";
      break;
    case "album":
      types = "album";
      break;
    case "artist":
      types = "artist";
      break;
    case "playlist":
      types = "playlist";
      break;
    case "video":
      return { tracks: [], albums: [], artists: [], playlists: [] };
    default:
      types = "track,album,artist,playlist";
      break;
  }

  const data = api("/search?q=" + q + "&type=" + types + "&limit=20");
  return {
    tracks: ((data.tracks && data.tracks.items) || []).map((t) => toTrack(t)).filter(Boolean),
    albums: ((data.albums && data.albums.items) || []).map(toAlbum).filter(Boolean),
    artists: ((data.artists && data.artists.items) || []).map(toArtist).filter(Boolean),
    playlists: ((data.playlists && data.playlists.items) || []).map(toPlaylist).filter(Boolean),
  };
}

function getHomeFeed() {
  if (!host.oauth.getAccessToken()) return [];
  const sections = [];

  try {
    const recent = api("/me/player/recently-played?limit=15");
    const tracks = [];
    const seen = {};
    for (const item of recent.items || []) {
      const t = toTrack(item && item.track);
      if (t && !seen[t.id]) {
        seen[t.id] = true;
        tracks.push(t);
      }
    }
    if (tracks.length > 0) {
      sections.push({ id: "spotify-recent", title: "Recently Played", tracks, albums: [], playlists: [] });
    }
  } catch (_) {}

  try {
    const top = api("/me/top/tracks?limit=15&time_range=short_term");
    const tracks = (top.items || []).map((t) => toTrack(t)).filter(Boolean);
    if (tracks.length > 0) {
      sections.push({ id: "spotify-top", title: "Your Top Tracks", tracks, albums: [], playlists: [] });
    }
  } catch (_) {}

  try {
    const saved = api("/me/albums?limit=15");
    const albums = (saved.items || []).map((it) => toAlbum(it && it.album)).filter(Boolean);
    if (albums.length > 0) {
      sections.push({ id: "spotify-albums", title: "Saved Albums", tracks: [], albums, playlists: [] });
    }
  } catch (_) {}

  try {
    const pls = api("/me/playlists?limit=15");
    const playlists = (pls.items || []).map(toPlaylist).filter(Boolean);
    if (playlists.length > 0) {
      sections.push({ id: "spotify-playlists", title: "Your Playlists", tracks: [], albums: [], playlists });
    }
  } catch (_) {}

  return sections;
}

function getUserPlaylists() {
  if (!host.oauth.getAccessToken()) return [];
  const out = [];
  try {
    const liked = api("/me/tracks?limit=1");
    out.push({
      id: LIKED_PLAYLIST_ID,
      title: "Liked Songs",
      description: "Your Spotify Liked Songs",
      owner: "You",
      trackCount: totalOf(liked) ?? 0,
    });
  } catch (_) {}

  const pls = api("/me/playlists?limit=" + PAGE);
  for (const p of pls.items || []) {
    const m = toPlaylist(p);
    if (m) out.push(m);
  }
  return out;
}

function getPlaylistTracks(playlistId) {
  const id = String(playlistId);
  const out = [];
  let offset = 0;
  for (let i = 0; i < PAGES_PER_CALL; i++) {
    const q = "?limit=" + PAGE + "&offset=" + offset;
    const r =
      id === LIKED_PLAYLIST_ID
        ? api("/me/tracks" + q)
        : api("/playlists/" + encodeURIComponent(id) + "/tracks" + q, { soft404: true }) ||
          api("/playlists/" + encodeURIComponent(id) + "/items" + q);
    for (const it of r.items || []) {
      const t = toTrack(it && (it.track || it.item));
      if (t) out.push(t);
    }
    if (!r.next) break;
    offset += PAGE;
  }
  return out;
}

function getAlbum(albumId) {
  const a = api("/albums/" + encodeURIComponent(String(albumId)));
  const album = toAlbum(a);
  if (!album) throw new Error("Album not found");
  const tracks = ((a.tracks && a.tracks.items) || []).map((t) => toTrack(t, a)).filter(Boolean);
  return { album, tracks };
}

function getArtist(artistId) {
  const id = encodeURIComponent(String(artistId));
  const ar = api("/artists/" + id);
  const artist = toArtist(ar);
  if (!artist) throw new Error("Artist not found");
  const topRes = api("/artists/" + id + "/top-tracks?market=from_token");
  const topTracks = (topRes.tracks || []).map((t) => toTrack(t)).filter(Boolean);
  const albumsRes = api("/artists/" + id + "/albums?include_groups=album&limit=20");
  const singlesRes = api("/artists/" + id + "/albums?include_groups=single&limit=20");
  return {
    artist,
    topTracks,
    albums: (albumsRes.items || []).map(toAlbum).filter(Boolean),
    singles: (singlesRes.items || []).map(toAlbum).filter(Boolean),
  };
}

function getRelatedTracks(trackId) {
  const t = api("/tracks/" + encodeURIComponent(String(trackId)));
  const primaryArtistId = t && t.artists && t.artists[0] && t.artists[0].id;
  if (!primaryArtistId) return [];
  const top = api("/artists/" + encodeURIComponent(primaryArtistId) + "/top-tracks?market=from_token");
  return (top.tracks || []).map((x) => toTrack(x)).filter((x) => x && x.id !== String(trackId));
}

function listSources() {
  return getUserPlaylists().map((p) => ({
    id: p.id,
    name: p.title,
    trackCount: p.trackCount,
  }));
}

function fetchPlaylist(sourceId, cursor) {
  const id = String(sourceId);
  let offset = cursor == null || cursor === "" ? 0 : Number(cursor);
  if (!Number.isInteger(offset) || offset < 0) throw new Error("invalid cursor");
  const tracks = [];
  let more = true;
  for (let i = 0; i < PAGES_PER_CALL && more; i++) {
    const q = "?limit=" + PAGE + "&offset=" + offset;
    const r =
      id === LIKED_PLAYLIST_ID
        ? api("/me/tracks" + q)
        : api("/playlists/" + encodeURIComponent(id) + "/tracks" + q, { soft404: true }) ||
          api("/playlists/" + encodeURIComponent(id) + "/items" + q);
    for (const it of r.items || []) {
      const t = toTrack(it && (it.track || it.item));
      if (t) tracks.push(t);
    }
    offset += PAGE;
    more = Boolean(r.next);
  }
  return more ? { tracks, next: String(offset) } : { tracks };
}
