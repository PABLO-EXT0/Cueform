// Lossless Stream Worker plugin for Vesper (API v3, QuickJS sandbox).
// Resolves FLAC / ALAC / 320 kbps streams from the user's own Cloudflare Worker
// (Navidrome, Jellyfin, R2, or 320 kbps fallback) and returns `null` when unconfigured
// or unmatched so Vesper falls back seamlessly to YouTube Music.

const VARIANT_MARKERS = [
  "karaoke",
  "instrumental",
  "nightcore",
  "sped up",
  "slowed",
  "reverb",
  "remix",
  "cover",
  "lofi",
  "8d",
  "piano",
  "techno",
];

function norm(input) {
  return String(input || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripBrackets(input) {
  return norm(
    String(input || "")
      .replace(/\([^)]*\)/g, " ")
      .replace(/\[[^\]]*\]/g, " "),
  );
}

function splitArtists(raw) {
  return String(raw || "")
    .toLowerCase()
    .replace(/\b(feat\.?|ft\.?|featuring|with)\b/g, ",")
    .replace(/\s+&\s+|\s+x\s+/g, ",")
    .split(/[,/;]/)
    .map(norm)
    .filter(Boolean);
}

function scoreCandidate(target, cand) {
  if (!cand || !cand.id || !cand.title) return -1;

  const targetDurSec = target.durationMs > 0 ? target.durationMs / 1000 : 0;
  const candDurSec = typeof cand.duration === "number" ? cand.duration : 0;
  if (targetDurSec > 0 && candDurSec > 0 && Math.abs(targetDurSec - candDurSec) > 8) {
    return -1;
  }

  const targetTitle = norm(target.title);
  const targetBase = stripBrackets(target.title);
  const candTitle = norm(cand.title);
  const candBase = stripBrackets(cand.title);

  // Reject remix/karaoke/nightcore covers unless requested in the target title.
  for (let i = 0; i < VARIANT_MARKERS.length; i++) {
    const marker = VARIANT_MARKERS[i];
    if (candTitle.includes(marker) && !targetTitle.includes(marker)) {
      return -1;
    }
  }

  let score = 0;
  if (candTitle === targetTitle || (targetBase && candBase === targetBase)) {
    score += 70;
  } else if (
    (targetBase && candBase.includes(targetBase)) ||
    (candBase && targetBase.includes(candBase))
  ) {
    score += 50;
  } else {
    return -1;
  }

  const targetArtists = (target.artists || []).flatMap(splitArtists);
  if (targetArtists.length > 0) {
    const candArtists = splitArtists(cand.artist || "");
    let matchedArtist = false;
    for (let i = 0; i < targetArtists.length && !matchedArtist; i++) {
      const ta = targetArtists[i];
      for (let j = 0; j < candArtists.length; j++) {
        const ca = candArtists[j];
        if (ca === ta || ca.includes(ta) || ta.includes(ca)) {
          matchedArtist = true;
          break;
        }
      }
    }
    if (matchedArtist) {
      score += 30;
    } else if (candArtists.length > 0) {
      return -1;
    }
  }

  if (cand.lossless === true) {
    score += 10;
  }
  return score;
}

function parseKbps(raw) {
  const m = /(\d+)/.exec(String(raw || ""));
  if (!m) return 0;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function fetchStream(baseUrl, trackId, qualityQuery) {
  const url =
    baseUrl +
    "/stream/" +
    encodeURIComponent(trackId) +
    (qualityQuery ? "?quality=" + qualityQuery : "");
  const res = host.fetch(url, { headers: { Accept: "application/json" } });
  if (res.status < 200 || res.status >= 300) return null;
  let data;
  try {
    data = JSON.parse(res.body);
  } catch (_) {
    return null;
  }
  if (!data || typeof data.url !== "string" || !data.url.startsWith("https://")) {
    return null;
  }
  return data;
}

function resolveStream(track, _quality) {
  const rawBase = host.getSetting("workerUrl");
  if (!rawBase) return null;
  const baseUrl = String(rawBase).trim().replace(/\/+$/, "");
  if (!baseUrl.startsWith("https://")) return null;

  const preferLossless = host.getSetting("preferLossless") !== "false";
  const losslessOnly = host.getSetting("losslessOnly") !== "false";

  const firstArtist =
    Array.isArray(track.artists) && track.artists.length > 0
      ? String(track.artists[0] || "").trim()
      : "";
  const query = [String(track.title || "").trim(), firstArtist]
    .filter(Boolean)
    .join(" ");
  if (!query) return null;

  const searchRes = host.fetch(baseUrl + "/search?q=" + encodeURIComponent(query), {
    headers: { Accept: "application/json" },
  });
  if (searchRes.status < 200 || searchRes.status >= 300) return null;

  let searchData;
  try {
    searchData = JSON.parse(searchRes.body);
  } catch (_) {
    return null;
  }

  const candidates = Array.isArray(searchData && searchData.tracks)
    ? searchData.tracks
    : [];
  const minScore =
    Array.isArray(track.artists) && track.artists.length > 0 ? 80 : 60;

  let best = null;
  let bestScore = -1;
  for (let i = 0; i < candidates.length; i++) {
    const s = scoreCandidate(track, candidates[i]);
    if (s >= minScore && s > bestScore) {
      best = candidates[i];
      bestScore = s;
    }
  }
  if (!best) return null;

  let stream = preferLossless ? fetchStream(baseUrl, best.id, "lossless") : null;
  if (!stream) {
    stream = fetchStream(baseUrl, best.id, "");
  }
  if (!stream) return null;

  const fmt = String(stream.format || "").toLowerCase();
  const codec = String(stream.codec || "").toLowerCase();
  const qual = String(stream.quality || "").toLowerCase();

  const isFlac = fmt.includes("flac") || codec.includes("flac") || qual.includes("flac");
  const isAlac = fmt.includes("alac") || codec.includes("alac") || qual.includes("alac");
  const isWav = fmt.includes("wav") || codec.includes("wav") || qual.includes("wav");
  const isLossless = isFlac || isAlac || isWav;
  const isMp3 = fmt.includes("mp3") || fmt.includes("mpeg") || codec.includes("mp3");
  const isOgg =
    fmt.includes("ogg") ||
    fmt.includes("opus") ||
    codec.includes("opus") ||
    codec.includes("vorbis");

  const bitrate = parseKbps(stream.quality) || (isLossless ? 1411 : 320);
  if (losslessOnly && !isLossless && bitrate < 300) {
    return null;
  }

  const mimeType = isFlac
    ? "audio/flac"
    : isWav
      ? "audio/wav"
      : isMp3
        ? "audio/mpeg"
        : isOgg
          ? "audio/ogg"
          : "audio/mp4";

  return {
    url: stream.url,
    mimeType,
    bitrate,
    resolvedTrackId: String(best.id),
  };
}
