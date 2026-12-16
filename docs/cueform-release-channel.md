# Cueform and Vesper release channels

Vesper uses `/releases/latest/download/latest.json` and Android package `com.agmusic.app`.
Do not mark a Cueform GitHub release latest: Cueform is a separate install with Android
package `com.cueform` and a dedicated `cueform-channel` manifest. The channel manifest
points to immutable, versioned Cueform installer assets; the manifest asset itself is rolling.
If immutable GitHub releases are enforced for this repository, verify that the rolling
asset is supported before shipping; if not, implement a separate manifest host first.

1. Publish the compatible signed Vesper exporter through the existing protected release
   workflow. Verify the old updater manifest, signed assets, and Android package/version.
   Keep the Vesper exporter as the repository's latest stable release. The `vesper-legacy` branch archives the exact
   Vesper source and workflow; do not set it as the default branch.
2. Before renaming the music repository confirm clients follow GitHub release redirects.
   After renaming to `PABLO-EXT0/cueform`, check the old stable URL still redirects to and
   serves the same manifest and that its assets remain downloadable. Do not reuse the old
   repository name.
3. The Cueform workflow runs on source pushes to `main`, and can also be run manually
   with Publish off for artifacts only. Publishing first requires every platform
   to pass and then the protected release deployment to be approved. The workflow
   can publish only from `main` in the renamed repository.
4. Verify the new manifest returns Cueform signed desktop installers and a `com.cueform`
   APK, and that the legacy manifest and asset URLs still serve Vesper. Only then deploy
   the Cueform area of the website. Upgrade Vesper and export from Settings, then install
   Cueform separately, import in Settings, and validate the library before uninstalling.
