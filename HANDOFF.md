# Handoff: last Cueform release (2026-12-22)

PR 58 is merged to `main` (0b071d8): the ports of PRs 52 and 28 and the new app icon. PRs 57, 52, 28 and 48 are closed.

## Left
1. Release run 86: https://github.com/PABLO-EXT0/Cueform/actions/runs/51025247574
   When all builds pass, PABLO approves "Review deployments". If a build fails on a Gradle plugin download, re-run failed jobs.
2. Check that the feed serves 0.1.86:
   https://github.com/PABLO-EXT0/Cueform/releases/download/cueform-channel/latest.json
3. On a phone: play a few songs signed in, check yt-dlp updates itself, check the new icon.

## Not tested
The new Android yt-dlp updater on a device or against real GitHub.

## Minor review notes, not fixed
Doubled error prefixes in `innertube.rs`; the InnerTube trail can reach UI messages (`stores/utils.ts`);
Android fallback retry ignores the excluded codec; Settings shows raw SKIPPED_BUSY / ALREADY_RUNNING.
