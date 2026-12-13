# Vesper Stream Worker (`workers/stream-worker`)

A first-party Cloudflare Worker implementing Vesper's high-bitrate & lossless HTTP stream protocol:

- `GET /health` — Active backend status
- `GET /search?q=...` — Concurrent search across configured backends
- `GET /stream/:id?quality=lossless` — Resolves the highest-quality stream (`FLAC` / `ALAC` / `320 kbps AAC`)
- `GET /audio/:backend/:id` — Secure audio proxy (keeps your Navidrome / Jellyfin credentials and R2 bucket private inside Cloudflare secrets)

---

## Supported Backends (Cascading Priority)

Backends run in the order listed in `BACKENDS` (default: `subsonic,jellyfin,r2,saavn`). Any unconfigured backend is skipped automatically:

1. **`subsonic`** *(True Lossless FLAC / ALAC)* — Connects to your personal **Navidrome**, **Subsonic**, **Gonic**, or **Airsonic** server (`format=raw` when `Prefer Lossless` is enabled in Vesper, `maxBitRate=320` otherwise).
2. **`jellyfin`** *(True Lossless FLAC / ALAC)* — Connects to your personal **Jellyfin** music library (`static=true` for lossless, 320 kbps AAC transcode otherwise).
3. **`r2`** *(True Lossless FLAC / ALAC / WAV / MP3)* — Serves files directly from a private **Cloudflare R2** bucket with full HTTP `Range` seeking support. Name files `Artist - Title.flac` or upload an optional `index.json` catalog.
4. **`saavn`** *(320 kbps AAC Fallback, Zero Setup)* — Works immediately out of the box with no accounts or servers needed, returning 320 kbps AAC `.mp4` streams for supported tracks.

> **Why doesn't the default fallback return FLAC?**  
> Public fallback sources only serve compressed 320 kbps AAC. Connect your own Navidrome/Subsonic, Jellyfin, or Cloudflare R2 library to stream genuine lossless FLAC/ALAC into Vesper.

---

## Quick Deploy

```bash
cd workers/stream-worker
npm install
npx wrangler login
npx wrangler deploy
```

Wrangler prints your deployed URL, for example:
`https://vesper-stream-worker.<your-subdomain>.workers.dev`

Paste that base URL into **Vesper -> Settings -> High-bitrate source (extension)**, click **Add** -> **Test**, and enable **Try my extension server first**.

---

## Connecting Lossless Backends

### Option A: Navidrome / Subsonic

In `wrangler.toml`, uncomment or add under `[vars]`:

```toml
SUBSONIC_URL = "https://music.yourdomain.com"
SUBSONIC_USER = "vesper"
```

Store your password securely as a Cloudflare secret, then redeploy:

```bash
npx wrangler secret put SUBSONIC_PASSWORD
npx wrangler deploy
```

### Option B: Jellyfin

In `wrangler.toml` under `[vars]`:

```toml
JELLYFIN_URL = "https://jellyfin.yourdomain.com"
```

Store your Jellyfin API key as a secret and redeploy:

```bash
npx wrangler secret put JELLYFIN_API_KEY
npx wrangler deploy
```

### Option C: Cloudflare R2

Create a bucket and uncomment the `[[r2_buckets]]` block in `wrangler.toml`:

```bash
npx wrangler r2 bucket create vesper-lossless-audio
```

Upload tracks named `Artist - Title.flac` (or add `index.json`), then run `npx wrangler deploy`.

---

## Local Verification

```bash
npm run typecheck
npm test
```
