# Cueform

A plugin-based music player for **Android**, **Linux**, and **Windows**. Built with Tauri, Rust, and React.

## Get Cueform

Choose a [Cueform release](https://github.com/PABLO-EXT0/Cueform/releases?q=cueform-v) for your device:

- **Android (arm64):** APK
- **Linux (x86_64):** AppImage or Debian package
- **Windows (x86_64):** setup installer

After installing Cueform, check for updates in **Settings**. Each installation uses the update feed compatible with its package and storage identity.

## Existing installations and library archives

Existing Cueform installations keep their current update channel and data. A staged
compatibility build prepares Cueform as an in-place update for older installations,
retaining their package, installer and storage identities. It is not released yet;
see [release gates](docs/cueform-release-channel.md). Do not uninstall your player.

For an optional transfer between separate installations, open **Settings → Storage &
Backup → Import library archive** and select an exported ZIP. JSON backups import
playlists and likes only. Keep the source library and archive until you have checked
your playlists and offline files. Service credentials, pairing keys and plugin code
do not transfer through archives; reconnect those services in the destination.

## Features

- **YouTube Music Integration**: Browse home feeds, search tracks/albums/artists/playlists/videos, view related tracks, and sign in to access personal playlists.
- **Offline Downloads & Local Files**: Download tracks or entire playlists with automatic retries and pause/resume support, plus import local music folders (`mp3`, `m4a`, `flac`, `ogg`, `opus`, `wav`, `aac`, `webm`) with metadata tagging.
- **Audio & Playback Controls**: Adaptive stream quality (Wi-Fi vs. cellular/download), queue management, shuffle/repeat, playback speed (`0.75x`–`2x`), loudness normalization, sleep timer, equalizer, and OS media controls / background playback.
- **Synced Lyrics**: Time-synced and plain lyrics powered by LRCLIB.
- **Library & Backups**: Liked songs, listening history, saved albums/artists, custom playlists (with deduplication & playlist merge), and JSON export/restore across devices.
- **Modular Plugin System**: Pluggable catalog, stream resolver, lyrics, and `yt-dlp` fallback engine. Installed plugins can also import playlists from other services ([docs/PLAYLIST_IMPORT.md](docs/PLAYLIST_IMPORT.md)).

## Remote Control

Optionally control the desktop player from an Android phone on the same Wi-Fi network: play/pause, skip, seek, volume, and queue editing. It is off by default and is enabled in **Settings > Remote Control**. See the [Remote Control guide](docs/REMOTE_CONTROL.md) for pairing, firewall setup, and security notes. The connection is plain `ws://` on the LAN, protected by a per-device token.

## Development

```bash
npm install
npm run tauri dev          # Run desktop app
npm test                   # Frontend unit tests
cargo test --workspace     # Rust workspace tests
```

## Uninstall

Windows: Settings > Apps > Installed apps > Cueform > Uninstall.

## Code signing policy

Windows releases are not signed yet. This project is applying to SignPath Foundation. Once accepted: free code
signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org).

Author, reviewer and approver: [PABLO-EXT0](https://github.com/PABLO-EXT0)

## Privacy

Cueform has no telemetry and no analytics. It connects to the network for what you use it for:

- YouTube Music (Google) for browsing, search, playback, downloads and, if you sign in, your playlists;
- LRCLIB for lyrics;
- GitHub to check for updates when it starts (not in offline mode);
- SponsorBlock, Discord status and Spotify playlist import, only if you turn them on or connect them;
- Remote Control on your own Wi-Fi network, only if you turn it on.

Plugins you install can contact other services. Each service has its own privacy policy.

## License

GPL-3.0-only, see [LICENSE](LICENSE).
