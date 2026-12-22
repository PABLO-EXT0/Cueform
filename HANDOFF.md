# Handoff: last Cueform release (2026-12-22)

Branch `claude/project-thread-u5oxpj`. Not merged to `main` yet.

## Done (on this branch)
- Port of PR 52 (561ba4c): cookie only to player clients that accept it, per-client errors, one signed-out retry,
  Android yt-dlp auto-update with SHA2-256SUMS verification (`YtDlpUpdater.kt`).
- Port of PR 28 (686c1bd): codec rejection goes to the resolver that produced the stream, and stays excluded per video.
  PR 28's "Opus over AAC regardless of bitrate" ranking was left out on purpose (main already handles it).
- New Playhead app icon, PR 57 (merge 57ecf0b).

## Tested
- Before the icon merge: `cargo test --workspace` and `npm test` (224) passed; `tsc` passed.
- Not tested: `AudioPlugin.kt` and `YtDlpWorker.kt` are not compiled locally (PR checks compile them).
  The new updater is untested on a device or against real GitHub.

## Left
1. Review the diff against `main` (the Android updater downloads and runs code, so read it carefully).
2. Open a PR to `main`, wait for all 4 checks, merge. This starts the only release run that matters
   (run 85 failed on a Gradle plugin download and should not be re-run).
3. If the same download error hits the new run, re-run failed jobs. Then PABLO approves "Review deployments".
4. After the feed serves the new version, close PRs 52, 28 (note what was kept), 48 (not ported) and 57.

## Test
`npm ci && npm test && cargo test --workspace`

## Release
Merging to `main` runs `.github/workflows/release.yml`; version is 0.1.<run number>. Never bump by hand.
