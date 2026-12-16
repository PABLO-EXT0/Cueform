# Cueform

A plugin-based music player for **Android**, **Linux**, and **Windows**. Built with Tauri, Rust, and React.

## Get Cueform

Choose a [Cueform release](https://github.com/PABLO-EXT0/Cueform/releases?q=cueform-v) for your device:

- **Android (arm64):** APK
- **Linux (x86_64):** AppImage or Debian package
- **Windows (x86_64):** setup installer

After installing Cueform, check for updates in **Settings**. Cueform and Vesper use separate update feeds.

## Move your library from Vesper or AGMusic

1. Update Vesper in place to [v0.1.71](https://github.com/PABLO-EXT0/Cueform/releases/tag/v0.1.71). Do not uninstall Vesper.
2. In Vesper, open **Settings → Storage & Backup → Export for Cueform**. Save the ZIP somewhere with room for your music.
3. Install Cueform alongside Vesper. In Cueform, open **Settings → Storage & Backup → Import from Vesper / AGMusic** and select the ZIP.
4. Review the import report, restart Cueform, and check your playlists and offline music before removing Vesper. Keep the ZIP as a backup.

Import merges playlists, likes, history, available audio, and missing preferences. Service credentials, pairing keys, and plugin code do not transfer. Reconnect those services in Cueform. If local tracks were skipped, restore Vesper's access to them or import the folder directly in Cueform.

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
