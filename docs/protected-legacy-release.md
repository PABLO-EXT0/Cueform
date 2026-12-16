# Protected promotion of the tested compatibility release

Nothing in this change publishes automatically. `promote-legacy.yml` is manual,
main-only and uses the existing **release** environment. Its required reviewers
must be observable through GitHub's API; missing protection is a hard stop, not
something the workflow changes or approves. The modern publish job gains only a
shared publication concurrency lock; its protected environment is unchanged.

## Exact candidate and channel separation

The source is successful artifact run **49757818255**, commit
`de026193c14eeeb83baabcd0d7041331eafd2bff`, version **0.1.73**. All three Actions
artifact ZIP digests are pinned in `scripts/release/promotion.py`. Promotion does
not rebuild, re-sign or substitute files. It repeats desktop signature checks,
Windows hash verification, Android package/certificate/versionCode checks, and
modern APK identity verification. Test metadata and Actions ZIPs never become
updater assets.

The compatible release tag is **cueform-legacy-v0.1.73**. Its latest.json lists only
legacy-compatible files from that individually addressable tag. It keeps
`com.agmusic.app` and old installer/data identities. The modern
`/releases/download/cueform-channel/latest.json` is never written by this workflow.
Every modern platform URL must name an actual Cueform asset in one cueform-v tag,
whose source config uses com.cueform and the modern channel. Both the modern
version release and channel must remain prereleases and cannot own latest stable.
The modern APK must actually declare com.cueform.

## Minimum safe operator steps

1. Review the tested adapter PR and this readiness branch. Do not merge either
   automatically. Workflows must exist on the default branch before their manual
   dispatch can be used. The existing release environment's reviewer/branch
   policy remains in force; approve nothing as part of preparation.
2. Obtain passing real Settings updater/relaunch, synthetic library/settings,
   account/keyring and playback evidence from `release-readiness.yml`. The fixture
   runs only on a fresh hosted Windows VM, using genuine 0.1.71 and the exact
   signed candidate. A process-local HTTPS proxy serves only the legacy test feed
   and signed payload; no live feed is modified. Its temporary test CA is scoped
   to the disposable user store and removed afterwards. No IPC handlers are mocked.
   No credential values, TLS keys or request headers are published as evidence.
3. A missing audio endpoint may prevent hosted playback verification. That is an
   explicit remaining gate: promotion requires playbackVerified=true. Do not
   silently waive it. Review and supply supported-device evidence before changing
   that gate; authenticated real-account behavior remains a user-controlled test.
4. Once reviewed workflows are on main, dispatch **Cueform protected legacy
   promotion**, phase **stage-draft**. Read-only verification produces the exact
   asset inventory, Android identities and both live feed snapshots. Review the
   plan digest. The existing protected environment approval is the final step
   before creation/upload of the draft. This task does not dispatch it.
5. After authorized approval, stage-draft creates or resumes only the matching
   draft release, uploads all exact assets and latest.json without clobbering,
   downloads them through authenticated asset APIs to verify every hash, and
   confirms both live feeds/latest labels are unchanged. Conflicting assets stop.
   Record the successful stage run ID and planSHA256 from legacy-release-plan.
6. Review the draft and passing runtime evidence. Dispatch **promote** with that
   stage run ID, exact reviewed plan digest and successful runtime run ID. The
   workflow validates the prior stage run's main/manual identity and bundle,
   checks runtime evidence against the candidate hash, then waits for the same
   protected release approval. No branch/environment bypass is supported.
7. Promotion first publishes the versioned release with **make_latest=false**.
   It verifies every individually addressable public URL while the old latest
   pointer still serves 0.1.71. Only after those checks and a fresh snapshot lease
   does it set **make_latest=true**. It then verifies the legacy alias/feed bytes
   and confirms modern metadata is byte-identical. An interrupted non-latest
   publication can be resumed without rebuilding or overwriting assets.

A merge may also queue the existing modern build/publish workflow. Its publication
still needs its existing approval. Review/cancel or complete that independent job
before legacy cutover; both publishers share a lock. If modern metadata changes
between draft review and promotion, the snapshot lease fails and requires a new
reviewed plan. Do not overwrite a legitimate modern update to satisfy an old plan.
Avoid concurrent manual release edits during the cutover; GitHub pointer changes
are not an atomic transaction across external actors.

## Rollback and interruption recovery

The plan retains the prior latest release ID and exact legacy bytes/hash; promotion
writes rollback.json before mutation. All versioned assets remain in place.

Dispatch **rollback** with the successful stage plan run and reviewed digest,
through the same protected environment. It refuses to overwrite a newer unrelated
latest release. It selects only the saved prior stable release, verifies the old
legacy bytes and preserves the *current* modern feed unchanged. It does not hide,
draft, delete or modify the now-addressable compatibility release.

Restoring 0.1.71 stops further upgrades; it does **not** downgrade already upgraded
clients. Fix those forward with a higher compatible version under the same IDs,
certificate and storage paths. Never uninstall, decrease Android versionCode,
restore a live user's SQLite files blindly, or switch an installation's identity.
A failed API response can have an uncertain outcome: inspect current release,
assets and both feeds before retrying. The implementation's state/hash checks
support resumption but never clobber conflicting assets or an unrelated pointer.

## Verification and limits

`test-promotion.py` exercises mutation refusal, exact plan byte binding,
draft-only creation, runtime gating before writes, concurrent-channel detection,
and legacy-only rollback using offline fakes. `promotion-preview.yml` performs
read-only verification against the actual run artifacts and live labels/APKs.
Neither preview job can publish; no signing materials are used by promotion.

The prior native matrix proves installer-level data preservation for clean,
AGMusic, Vesper and dual registrations. The real Settings test is a separate gate.
Machine-wide, conflicting and ambiguous registrations stop safely. No current
personal installation is accessed by these workflows. Linux desktop interactive
playback and Android OEM/file-grant/background behavior still need supported-device
checks where CI does not cover them. Published account/login validity cannot be
proved with synthetic credentials; never export real tokens to fill that gap.
