# Historic Windows installations and safe updater publication

**Update:** a compile-verified adapter prototype and fresh-VM test harness are now
implemented in [windows-adapter.md](windows-adapter.md); native installation tests
and release approval remain outstanding.

This follow-up is prepared separately from the active artifact run
[49750843158](https://github.com/PABLO-EXT0/Cueform/actions/runs/49750843158),
which builds commit `33468406d714e4465128c9f33f68c44fd80420d4`. It does not change
that run, publish an installer or alter a live manifest.

## Evidence from actual historic releases

Downloaded and inspected the NSIS metadata without executing either installer:

| Asset | SHA-256 | Embedded evidence |
| --- | --- | --- |
| [AGMusic 0.1.18](https://github.com/PABLO-EXT0/Cueform/releases/download/v0.1.18/AGMusic_0.1.18_x64-setup.exe) | `cd0579bba7391692251b47c3b537454e5ede14092428141531d5cc7f2a78bb85` | `agmusic.exe`, `Software\Microsoft\Windows\CurrentVersion\Uninstall\AGMusic`, `Software\agmusic\AGMusic`, `com.agmusic.app`, `AGMusic.lnk` |
| [Vesper 0.1.71](https://github.com/PABLO-EXT0/Cueform/releases/download/v0.1.71/Vesper_0.1.71_x64-setup.exe) | `a6ac730d12011c17c6514ba2ecb1dc5e0c9fbea63e7fffb787fe26e662c313f8` | `agmusic.exe`, `Software\Microsoft\Windows\CurrentVersion\Uninstall\Vesper`, `Software\agmusic\Vesper`, `com.agmusic.app`, `Vesper.lnk` |

Both hashes match GitHub's release asset digests. 7-Zip reports NSIS-3 Unicode
containers. Public installer metadata contains InstallLocation, UninstallString,
and product-specific folder names. This is static evidence of different installer
registrations, not proof that either product is currently installed on a user PC.

Available release tags with **AGMusic** productName are 0.1.5, .7, .8, .9, .10, .11,
.16 and .18. Available **Vesper** tags are .21, .22, .23, .24, .27, .29, .31, .32,
.33, .35, .40, .41, .42, .44, .46, .48, .50 through .64, .66 through .69 and .71.
The branding change is commit `24b1ea052fcc1a2c0a69c882d09fe7c6d06e5c45`, the
0.1.21 release target. Do not infer unlisted version numbers were released.
The 0.1.5 release API also confirms `AGMusic_0.1.5_x64-setup.exe`;
0.1.21 confirms `Vesper_0.1.21_x64-setup.exe`.

Historic app source in both families uses `app.path().app_data_dir()/agmusic.db`,
`.secrets.json` and the downloads directory; the desktop keyring service is
`com.agmusic.app`. Tauri's data path implementation uses the bundle identifier,
not productName. With the Windows dirs implementation this resolves the database
to `%APPDATA%\com.agmusic.app\agmusic.db`; WebView/local data uses
`%LOCALAPPDATA%\com.agmusic.app`. Existing Cueform uses the separate
`com.cueform` identity and `cueform.db`. No folder renaming or database copying is
needed to rebrand the legacy installation. Never merge or delete either data home.

Upstream Tauri NSIS source confirms productName controls `${UNINSTKEY}` and the
default installation folder; it restores a previous path from that key's
UninstallString. Current-user defaults are `$LOCALAPPDATA\${PRODUCTNAME}`;
per-machine defaults are Program Files. Registry evidence must take precedence
over these defaults for custom paths. The retrieved upstream templates are
reference evidence, not asserted to be byte-identical to the historical compiler:

- [installer.nsi](https://github.com/tauri-apps/tauri/blob/dev/crates/tauri-bundler/src/bundle/windows/nsis/installer.nsi), inspected SHA-256 `e313b8af98f5359f0008aeff78138e3b29e905537d79a30f4c709eaccecf4c10`.
- [reinstall.nsh](https://github.com/tauri-apps/tauri/blob/dev/crates/tauri-bundler/src/bundle/windows/nsis/includes/pages/reinstall.nsh), inspected SHA-256 `4657fe726a424158444f9c4e85e235f8b714f77f1b8af78a02aec6b74733d87e`.

The app's historical locks contain tauri-plugin-updater 2.14.1. Its inspected
source passes `/UPDATE` and install-mode arguments to NSIS, without passing the
originating executable's directory by default. Upstream NSIS update mode bypasses
uninstall for ordinary NSIS upgrades; WiX migration is an exception. Do not apply
WiX migration logic or call a registered uninstaller for this rollout.

## Prepared behavior and remaining implementation

`scripts/windows/collect-installations.ps1` reads only the exact AGMusic, Vesper
and Cueform uninstall keys in HKCU/HKLM, 32/64-bit views. It returns registration
metadata and executable existence, without reading account state or libraries.
`scripts/windows/plan-upgrade.py` validates that inventory and plans one target:

- One consistent legacy registration: retain that installation's exact path,
  registry scope, internal packaging identity, `agmusic.exe`, legacy data and keys.
- Multiple registrations: require explicit selection by hive/view/product ID;
  never guess which player originated the update. Conflicting same-path keys (identical cross-view observations are deduplicated),
  stale/missing executables, mismatched uninstall paths, or overlap with Cueform
  block automation. Do not silently clean up registry entries.
- Cueform-only or no legacy installation: this legacy updater must not install
  into the existing Cueform path or create a surprise new legacy installation.

The planner is read-only and **does not authorize or perform an upgrade**.
PowerShell collection still needs execution on a Windows runner/device. Run:

```powershell
powershell -NoProfile -File scripts/windows/collect-installations.ps1 > inventory.json
# Keep inventory local; it contains installation paths, never account tokens.
Get-Content -Raw inventory.json | python scripts/windows/plan-upgrade.py
```

Preparation now supports `--desktop-product AGMusic` as well as the default
`Vesper`, so each known packaging family can be built and tested independently.
This is useful for native fixtures; it is not a solution for the shared live feed.

## Safe shared-feed behavior

Old clients request one static manifest and the same `windows-x86_64` entry.
That endpoint cannot choose between AGMusic and Vesper. Do not publish a
Vesper-only installer and claim it upgrades AGMusic, or serve two alternatives in
an unsupported manifest field. Do not split by guessed installed version: both
families can coexist and clients do not send a usable installation-path selector.

The smallest complete release solution is one signed legacy Windows NSIS package
with a pinned/customized template that performs the read-only inventory before
selecting the exact existing target. Keep the internal registry key and path for
the chosen family; display Cueform in wizard, app registration display name,
shortcuts and all icons. Use the approved existing waveform/diamond assets.
Do not migrate to a new Cueform uninstall key or execute an old uninstaller.
For multiple valid targets, show an explicit installation chooser even when the
old updater requests passive mode, or abort with a clear instruction to rerun
interactively. A cancelled/ambiguous choice must leave every file and key intact.
Preserve the other installation and both data identities. No install-directory
recursion or data-folder cleanup is permitted. Compile this behavior and test it
before adding it to the shared feed. This adapter is not implemented by the
read-only planner or the current artifact run.

An alternative is to publish only after an independently tested bridge updater
can reliably select an installer, but old clients still need a compatible initial
Windows package. Version-only feed rules do not remove that requirement.

## Next native verification run (do not duplicate the active run)

Use a subsequent artifact-only run after reviewing the follow-up. On Windows:
compile/parse the PowerShell collector, run planner fixtures, build the AGMusic
and Vesper test variants, then build the universal adapter after implementation.
Verify the signed payloads with the actual historic updater public key. Install
historic .18 and .71 in disposable runner/VM profiles, including custom paths,
both-installed, stale keys, HKLM scope, cancellation and existing Cueform cases.
Test from the app Settings updater; invoking an installer directly alone does
not prove the updater flow. Check exact executable replacement, registry/shortcut
identity, no uninstaller invocation, app/window/taskbar/tray icons, WebView state,
playlists/settings/downloads and keyring-backed login. Hash synthetic library
files and compare pre/post; never print real credentials.

On Android, install historic APKs and the signed compatibility APK with `adb
install -r` (never uninstall, clear-data, downgrade or bypass signatures), seed
synthetic playlists, downloaded and external audio, preferences, pairing/widget
state and file grants. Assert package ID/certificate/versionCode, then launch and
check Settings, offline playback and canonical launcher/notification artwork.
Test existing com.cueform independently and both packages together. A physical
user device is needed only for OEM/file-grant/background-service behavior that
CI cannot reproduce; synthetic data-preservation tests can run in CI first.

## Publication transaction and rollback

1. Freeze exact commit and retain the current bytes/URLs/digests of **both** live
   manifests plus latest-stable release identity. Record artifact hashes,
   Android package/versionCode/certificate, and desktop signature verification.
   Keep public metadata only; do not export signing keys or account state.
2. Build versioned, immutable assets for both identities in separate directories
   and explicit inventories. Use a version greater than every released client,
   including the currently tested staging version if it becomes published. Keep
   all new releases prerelease and `latest=false` during testing.
3. Generate two manifests from those inventories. Legacy URLs must reference
   only the legacy Android APK/universal compatible desktop installers; Cueform
   URLs must reference only com.cueform-compatible assets. Verify every URL,
   hash and detached signature by downloading again. A manifest hash alone does
   not verify Android signature/package identity or native upgrade behavior.
4. Stage manifest bytes as artifacts and test them through the actual Settings
   flow on disposable installs. Add no production endpoint to an untested build.
   Confirm Cueform-only installations do not see or consume legacy assets.
5. Report the full native matrix, exact manifests and rollback snapshots to root.
   Obtain the existing protected GitHub release approval; never bypass it.
6. Publish the legacy versioned release and its manifest first as non-latest,
   verify assets, then deliberately make that release the latest stable to move
   `/releases/latest/download/latest.json`. Avoid a new stable release lacking
   latest.json. Keep Cueform releases/channel prerelease and `latest=false`.
   Do not promote com.cueform assets to latest stable.
7. Leave the existing Cueform channel untouched unless a separately verified
   Cueform update is ready. If updating it, upload only its tested latest.json
   after all referenced immutable assets are already downloadable. Save the
   previous manifest; replace the channel asset only under the protected flow.
8. Fetch both public endpoints after each promotion and test updater checks from
   one legacy and one Cueform client before announcing the release.

If a problem appears before any client installs, stop publication and restore
both saved manifest/latest-release selections, then fetch both feeds to verify.
If clients already upgraded, restoring a lower manifest version only stops new
upgrades; it does **not** downgrade those clients. Fix forward with a higher
version signed under the same package/installer identity. Do not try to downgrade
Android versionCode, uninstall the app, roll back a user's live SQLite files, or
switch a migrated install onto another identity. Retain all old versioned assets
and release snapshots so existing manifest URLs keep working. No automated
rollback should rewrite user data. Database changes require their own tested,
non-destructive recovery strategy before release.

## Existing CI result and prepared correction

The existing run completed with successful signed Windows and Linux artifact jobs.
Linux ran 257 Rust tests and 163 frontend tests successfully. This supersedes the
previous local GLib limitation for the staged commit's legacy-mode compilation.
No native device installation/data-preservation test ran.

Android stopped before compilation: Tauri required the source directory matching
`com.agmusic.app`, but preparation had only rewritten Kotlin package declarations.
This follow-up moves both app and audio-plugin Java package directories to their
legacy paths and asserts their existence in the disposable preparation tests.
A new artifact-only Android build must validate this fix before package/certificate
and versionCode gates can be claimed to pass. No duplicate run was started.

## Built Windows signature and icon inspection

Downloaded Windows artifact `16976561856` from the existing run. The resulting
`Vesper_0.1.73_x64-setup.exe` SHA-256 is
`2d4c0c00ca9ca1e079fcb9695adb26d2efd0c276114fbc2cce80d286cd54348c`.
Its detached updater signature and trusted-comment signature both verify with
the public key embedded in the released client configuration (Ed25519, including
the declared prehash mode). This is updater-signature verification, not Windows
Authenticode verification or an installation test.

Extracted `agmusic.exe` from the NSIS archive without running it. Its PE RT_ICON
resources match the approved Cueform ICO pixel-for-pixel at 16, 24, 32, 48, 64,
128 and 256 pixels. This verifies the compiled application's icon resources for
window/taskbar use; actual shell rendering remains untested.

The installer PE instead contains the **stock NSIS setup icon**. This corrects the
earlier source-only assumption that Tauri's app icon also covers the installer.
This follow-up explicitly sets both `bundle.windows.nsis.installerIcon` and
`uninstallerIcon` to `icons/icon.ico` in the shared default config, so both normal
Cueform and legacy variants use the approved icon. Preparation tests assert those
settings survive both desktop transformations. A fresh Windows artifact build
must verify the setup and generated uninstall icon resources after this fix.
No native tray or notification UI was exercised here.
