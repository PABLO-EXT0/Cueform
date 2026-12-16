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
