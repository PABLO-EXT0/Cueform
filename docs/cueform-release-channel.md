# Cueform release feed

## Current setup (single feed)

- Decision: there is one Cueform update feed. Vesper is discontinued; nothing is published under the Vesper name. The `legacy-install` feature and `scripts/prepare-legacy-install.py` are not used.
- Both feed URLs serve the same manifest:
  - `https://github.com/PABLO-EXT0/Cueform/releases/latest/download/latest.json` (old Vesper installs, identity `com.agmusic.app`)
  - `https://github.com/PABLO-EXT0/Cueform/releases/download/cueform-channel/latest.json` (current Cueform installs, identity `com.cueform`)
- Each release is tagged `cueform-v<version>` and marked latest. The publish job uploads the same `latest.json` to the `cueform-channel` prerelease.
- Identity is `com.cueform` everywhere (Android application ID, Tauri identifier, desktop keyring service).
- Old Vesper installs update to Cueform side by side (Android installs a second app next to Vesper).
- Library migration from Vesper:
  - Desktop: Cueform imports Vesper data automatically on first launch.
  - Android: a guided flow exports from Vesper and imports into Cueform. Android sandboxing blocks reading another app's storage, so this cannot be automatic.
- The publish job fails if any asset name contains `vesper`, or if the AppImage, Windows setup.exe or Android APK is missing. After publishing it fetches both feed URLs and checks the version and Android URL.

## History: two-variant compatibility rollout (superseded)


The product is Cueform in both variants. Installation identities are permanent
compatibility keys, not stale branding. Never uninstall an existing player to
perform this update or rewrite either installation's data into the other.

| Property | In-place compatibility variant | Existing Cueform variant |
| --- | --- | --- |
| Android application / Tauri identifier | `com.agmusic.app` | `com.cueform` |
| Update feed | `/releases/latest/download/latest.json` | `/releases/download/cueform-channel/latest.json` |
| Database in the existing Tauri app data directory | `agmusic.db` | `cueform.db` |
| Desktop keyring service | `com.agmusic.app` | `com.cueform` |
| Rust build feature | `legacy-install` | default |

`installation.rs` selects the database, keyring and feed together. Startup refuses
an identifier/feature mismatch before opening data. Both variants retain the same
SQLite schema, settings keys, private sync Gist filename, download/plugin folders,
`.secrets.json` layout and archive formats. No copying, deletion, or automatic
merging of installations is introduced. Account tokens never belong in logs or
release artifacts. Archive transfer remains optional and excludes credentials.

### Prepare and validate

Use a disposable checkout of main at `cae70a8d47da5f4e7b5834a7250189a8d9ee6210`
or newer. Run `python scripts/test-installation-identities.py` first.

For a compatibility build run:

```sh
python scripts/prepare-legacy-install.py --platform android --version 0.1.73
npx tauri android build --features legacy-install --apk --target aarch64
```

Use `--platform desktop` in a separate clean checkout, then
`npx tauri build --features legacy-install`. Preparation preserves Android activity,
widget and audio-service packages, notification channels and remote preferences.
The desktop preparation retains Vesper's packaging productName and `agmusic`
executable so Tauri's existing NSIS and Linux installer identity is not silently
changed. Window title, UI, tray and icons are Cueform. Do not remove the internal
Vesper packaging name until installer detection and upgrade paths are verified.

`legacy-compat-staging.yml` is manual, read-only and artifact-only. It never creates
releases or writes manifests. It builds all three platforms with the feature and
checks the Android package, versionName, versionCode increase and signing
certificate equality against the public v0.1.71 APK. Existing `release.yml` and the
Cueform channel remain unchanged. Workflow dispatch on a staging branch may need
the workflow to exist on the default branch first; do not bypass repository rules.

### Required release gates

1. Build signed staging artifacts with the existing protected signing credentials.
   Verify signatures with the updater public key embedded in released clients.
   Inspect the final APK using `aapt2 dump badging` and
   `apksigner verify --print-certs`. Pin its certificate digest to the baseline and
   require a greater versionCode than every legacy APK eligible for this feed.
2. On a disposable Android device install v0.1.71, seed tracks, playlists, settings,
   downloads, folder grants, account login and widget pairing. Open Settings,
   check for updates against a test feed and accept the system update prompt.
   Verify package stays `com.agmusic.app`, app label/icon becomes Cueform, and all
   seeded state and offline playback survive. Repeat with an older APK. Do not
   use uninstall, clear-data, downgrade or signature-bypass flags.
3. On Windows inspect the released NSIS installer and registry uninstall/install
   locations. Test v0.1.71 to compatibility installer through Settings. Check
   executable replacement, one app entry, shortcuts, WebView storage, database,
   downloaded files and keyring access. Earlier releases such as v0.1.5 used
   **AGMusic**, not Vesper, as productName: inventory those installer paths and
   add explicit detection before claiming all old Windows installers update in
   place. The prepared Vesper packaging alone does not prove that case.
4. On Linux inspect released AppImage executable/desktop IDs and Debian package
   metadata. Test an update from the installed AppImage at its existing path and
   a Debian package upgrade. Preserve data and existing desktop integration.
   Confirm old AGMusic desktop entries are handled without deleting libraries.
5. Independently seed an existing `com.cueform` installation, update it on its own
   feed, and verify it is unchanged by a compatibility install. Test both apps
   on the same device. Never point either feed at the other variant's artifacts.
6. Generate each manifest from an explicit per-variant asset inventory, not a
   broad glob over both sets. Verify all platform URLs, detached signatures and
   APK hash/package/certificate match the respective variant. Stage manifests as
   artifacts, test the actual Settings update entry point, and report results
   before requesting the protected production release approval.
7. Only after approval, publish the compatibility assets as a versioned release
   and make its manifest available through the legacy latest-stable URL. Keep
   Cueform releases/channel prerelease and `latest=false` so they never replace
   that legacy feed. Preserve the existing Cueform manifest and all old assets.
   Fetch both public feeds again and verify identities and URLs after publishing.

### Evidence and limits of this preparation

Main was verified identical to the commit above. Public feeds returned legacy
0.1.71 and Cueform 0.1.72 at inspection. Both APKs contain signer certificate
SHA-256 `4337c2e515b4c37174f49f9c38f9750d0013e4fd415b341fa8781636bde32314`
(extracted from their APK v2 signing blocks; this extraction is not cryptographic
signature validation). The staging workflow uses Android's verifier for that gate.
No compatibility APK/desktop installer has yet been built or installed, and no
live feed has been changed. Native signing, device data preservation and Windows
installer behavior remain release gates, not completed tests.
