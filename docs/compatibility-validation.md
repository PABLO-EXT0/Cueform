# Compatibility staging validation

Base: `cae70a8d47da5f4e7b5834a7250189a8d9ee6210` (GitHub main, verified by compare).

Passed:

- 163 frontend tests across 15 files (`npm test`).
- TypeScript checking and Vite production build (`npm run build`).
- Actual frontend Settings → Storage & Backup entry point at 1440×900 and
  390×844: neutral Import library archive heading and archive picker visible.
  This browser check does not exercise native installation or archive I/O.
- Disposable Android and desktop preparation tests, including rejecting a repeated
  transformation and preserving the default Cueform configuration.
- Standalone Rust identity selection tests in both default and legacy-install
  feature modes, selecting the matching database, keyring and feed.
- YAML parse of both workflows; staging has contents:read, manual trigger,
  three build jobs and no publish job. Existing release workflow is unchanged.
- `git diff --check`.
- Public feed inspection: legacy 0.1.71 still selects Vesper assets; Cueform 0.1.72
  still selects Cueform assets.
- Public APK v2 certificate extraction found the same certificate in both baseline
  APKs. This is a certificate comparison, not full signature verification:
  `4337c2e515b4c37174f49f9c38f9750d0013e4fd415b341fa8781636bde32314`.

Not passed / not performed:

- Full `cargo test --workspace --locked` stopped in glib-sys because this computer
  lacks the glib-2.0 development package/pkg-config metadata. The changed Rust
  integration has therefore not been fully compiled here.
- `cargo fmt --all -- --check` reports widespread pre-existing formatting differences
  in untouched workspace files. No wholesale formatting was applied.
- No signing secrets were read, no compatibility installers built, no physical or
  emulated device upgrades performed, no native data-preservation claim made.
- No staging workflow dispatched and no live feed/release changed. Protected
  release approval, signed artifact checks and the native upgrade matrix in
  cueform-release-channel.md remain required.
- Historical Windows AGMusic installer paths need detection and testing in addition
  to the prepared recent Vesper identity. This blocks a claim of universal legacy
  desktop upgrade compatibility.

## Approved logo audit

The existing main assets already use the approved gold waveform and cue-point
diamond. No new artwork was generated. The desktop `icon.png` pixels exactly match
the approved cloud `Cueform icon 512.png` (PNG encoding differs); the frontend SVG
matches the approved SVG byte-for-byte. Visual inspection confirmed the tray,
Android launcher and adaptive foreground use that mark. Windows ICO contains sizes
16, 24, 32, 48, 64, 128 and 256. Tauri bundle config references the Cueform icon set;
the window/taskbar default derives from it, and tray code loads `icons/tray.png`.

Android manifests reference the launcher/round launcher; API 26 adaptive XML uses
the waveform foreground and API 33 adds the Cueform monochrome drawable. The
notification vector contains both waveform and diamond in white; playback,
download and remote notifications reference `ic_stat_cueform`. The compatibility
preparation tests now require desktop and Android artwork resources to remain
byte-identical in both transformed variants, even when application/component IDs
change. Thus retaining legacy IDs cannot restore the Vesper artwork.

Native launcher, notification shade, installer, taskbar and tray rendering has not
been tested on a device/desktop. The existing released APK obfuscates resource
entry names, so a source-name ZIP lookup cannot verify its manifest/resource
mapping. Inspect final signed staging resources with Android build tools and
verify those runtime views as part of the native release gate.
