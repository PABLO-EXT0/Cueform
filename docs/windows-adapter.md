# Windows compatibility adapter: implemented staging prototype

This supersedes the implementation gap described in windows-compatibility-followup.md.
It does not authorize publication. No live feed or CI trigger has changed.

## Behavior

`src-tauri/nsis/legacy-adapter.nsi` is a self-contained Tauri NSIS template for the
known executable-only x64 Windows payload. Preparation deliberately refuses extra
bundle resources/external binaries until their installation behavior is audited.

- UI, publisher, setup/uninstall icons and replacement shortcuts use Cueform.
  The stock NSIS welcome graphic is not used. Internal AGMusic/Vesper keys and
  paths are retained when selected; the app identifier stays `com.agmusic.app`.
- Inventory runs before install-file writes. Both registry views are inspected;
  identical observations are deduplicated, while conflicts and multiple legacy
  registrations exit **73**. No implicit selection or uninstall occurs. Resolve
  ambiguous registrations explicitly before retrying; the adapter does not
  delete registry entries to resolve them.
- A single current-user AGMusic, Vesper or adapter-created CueformLegacy install
  is replaced at its exact registered path. Missing files/version, inconsistent
  paths/binary names, junction/symlink ancestry, machine-wide registrations and
  overlapping normal-Cueform/data paths stop the update.
- `/D=` cannot redirect a registered update. `/UPDATE` with no matching legacy
  registration stops rather than creating a parallel installation.
- A manual clean install uses `%LOCALAPPDATA%\Cueform Legacy` and the internal
  CueformLegacy registration; it refuses a nonempty destination. Normal Cueform
  registration/data remains separate. Subsequent adapter updates recognize this
  registration too. The read-only inventory/planner now recognizes it as well.
- WebView2 must already be installed; otherwise an actionable prerequisite error
  stops before files are copied. This prototype does not download or silently
  install a runtime. Test both prerequisite-present and missing cases.
- An exclusive executable-open check refuses to replace a running player. A new
  executable is staged under a versioned filename, the old executable is retained
  under `agmusic-previous-VERSION.exe`, and promotion failure attempts to restore
  the old executable. Existing staging/backup conflicts stop without overwriting
  them. These backups are executable backups, not a promise of database rollback.
- The installer never executes an uninstaller, kills a player, recursively removes
  folders, opens a database/keyring, renames a data directory or changes credentials.
  It replaces only the application executable/uninstaller, its own marker,
  selected registration and verified owned shortcuts. Normal `Cueform.lnk` is
  untouched; neutral shortcut-name collisions stop before installation.
- The replacement uninstaller requires interactive confirmation, refuses silent
  operation, validates its own selected registration and removes only its app
  executable/marker/uninstaller and selected uninstall key. It has no data-delete
  option and retains libraries, settings and executable backups. It is not called
  during updates. Uninstall shortcut cleanup is intentionally conservative.

## Build integration for the next authorized artifact run

On a fresh checkout containing the prior follow-up and this commit, change **only
the Windows preparation step** to:

```sh
python scripts/prepare-legacy-install.py --platform desktop --windows-adapter --version 0.1.74
npx tauri build --features legacy-install --bundles nsis
```

Use a fresh eligible version chosen by root. Keep Linux on its existing desktop
identity path and Android on its package-preserving preparation. Normal com.cueform
release builds never select the custom template. Tauri still signs the resulting
installer with the existing updater signing key after bundling; verify the final
signature against actual historic client keys before using any manifest.

No workflow change or run is included here. The previous Android directory and
installer-icon fixes can be integrated independently. This adapter is another
reviewable local commit/patch and must not be published from the compile fixture.

## Verification completed here

- Disposable preparation tests cover Android, Vesper desktop, AGMusic desktop and
  the single Windows adapter, including canonical artwork preservation and guard
  against reapplying the transformation.
- Six read-only Windows planning tests pass.
- Actual NSIS **3.11** compilation against the genuine already-built staging
  `agmusic.exe` passes with `-WX` (warnings treated as errors). This verifies NSIS
  syntax/plugin references, including generated uninstaller code. It does not
  execute Windows logic or prove the Tauri renderer/build integration.
- The compiled setup PE has seven icon resources, all pixel-identical to approved
  Cueform ICO sizes. `verify-pe-icons.py` can also check the installed application
  and generated uninstaller in the native matrix.
- PowerShell 7.5 parser accepts the native harness. A guard-only invocation on this
  Linux computer refuses before registry access because it is not a disposable
  GitHub-hosted Windows runner. No installer was executed here.

The local `Cueform-adapter-compile-test.exe` reuses the previous 0.1.73 app binary
with fixture installer metadata. It is unsigned, **compile evidence only**, and
must never be distributed or placed in an updater manifest.

## Disposable native upgrade matrix (prepared, not run)

`scripts/windows/test-native-adapter.ps1` requires explicit
`-AllowDisposableRunner`, `GITHUB_ACTIONS=true`, `RUNNER_OS=Windows` and
`RUNNER_ENVIRONMENT=github-hosted`. It refuses any existing player registration or
player data. Use four separate fresh VMs/jobs; never reuse a profile between cases
and never clean up a case by silently uninstalling a player.

| Scenario | Genuine fixture | Expected result |
| --- | --- | --- |
| clean | no historic install; WebView2 present | new CueformLegacy registration at neutral default path |
| AGMusic | pinned 0.1.18 installer/hash, custom path | same AGMusic key/path, Cueform display name, original exe backup |
| Vesper | pinned 0.1.71 installer/hash, custom path | same Vesper key/path, Cueform display name, original exe backup |
| dual | both genuine installers | exit 73; installation files and registry state unchanged |

The harness pins actual public installer SHA-256 values, installs each into the
fresh VM without `/R`, seeds synthetic SQLite settings/playlist markers and audio,
and separately protects normal-Cueform data and a fixture installation. It watches
Win32 process-start events for `uninstall.exe`. All scenarios compare hashes of
existing library/settings/protected files; ambiguous dual installation also checks
complete existing-installation file sets and exact registry snapshots. Successful
cases verify installed version/display name, unchanged destination, the old
executable backup, and setup/app/generated-uninstaller icon pixels.

On each fresh Windows runner after building/downloading the correct adapter:

```powershell
python -m pip install Pillow
powershell -NoProfile -File scripts/windows/test-native-adapter.ps1 `
  -Scenario AGMusic -Adapter C:\path\Cueform-setup.exe `
  -ExpectedVersion 0.1.74 -AllowDisposableRunner
```

Repeat using distinct fresh jobs for clean, Vesper and dual. The script refuses
self-hosted runners and user computers. It does not launch a real player or
inspect account tokens. Therefore even a passing matrix proves installer-level
file preservation, not SQLite migrations, library UI or audio playback.

Before release also test stale/malformed keys, HKLM scope rejection, locked exe,
missing WebView2, normal-Cueform-only update rejection, shortcut conflicts,
cancellation and executable promotion failure. Then run the app's **Settings
updater** against a test manifest on disposable installs, open the real library,
check preferences/playlists/offline files and native tray/taskbar surfaces. Real
account/keyring login and OEM/device-specific behavior need user-controlled tests
without logging tokens. Protected production release approval and the two-feed
transaction/rollback gates in windows-compatibility-followup.md still apply.

## Artifact-only CI integration

The staging workflow now selects `--windows-adapter` for its Windows build, signs
that final raw EXE using the existing Tauri signing step, and verifies it before
upload. The production workflow and protected release environment are unchanged.
Four dependent fresh Windows jobs download **that same artifact**, verify its
recorded SHA-256/signature/version/source commit, fetch it through a loopback
`windows-x86_64` test manifest, and run clean/AGMusic/Vesper/dual native cases.
Each successful case uploads a public JSON result with the exact installer hash.

The verification CLI pins `minisign-verify = 0.3.0`, as locked by the actual
historic .18/.71 apps, and implements tauri-plugin-updater 2.14.1's authenticated
signature/trusted-version checks. It uses each tag's actual public config; both
historic verifier checks must pass. Tampered bytes and a mismatched announced
version must fail. The new artifact additionally requires a signed version token.
This same verifier was run successfully against the prior signed 0.1.73 canary
with both old configs before CI wiring. No signing material was accessed locally.

Inspection of the actual locked updater shows it accepts a signed raw EXE,
launches it with `/P /UPDATE /R /ARGS` by default, then exits. The adapter now
supports passive progress/automatic close, authenticated manifest version checks
in CI, and direct `/R` relaunch with argument forwarding without logging arguments.
A bounded executable-lock retry accommodates the old process's normal exit;
there is no forced termination. Native file-preservation cases exercise `/P
/UPDATE` and intentionally omit `/R` to keep the player from migrating/writing
synthetic database fixtures during installer-only checks. Relaunch and the real
Settings UI remain separate runtime verification gates; do not claim those were
covered by the four file-preservation cases.

`latest.test.json` is loopback-only metadata included with CI artifacts. Never
publish it or substitute it for either live updater feed. It maps the exact final
EXE/signature into the old client's expected platform shape, not a wrapper ZIP,
a manually re-signed substitute, or the separate com.cueform installer.
