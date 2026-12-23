use tauri::{
    plugin::{Builder, TauriPlugin},
    AppHandle, Manager, Runtime,
};

pub use models::*;

#[cfg(target_os = "android")]
mod background;
#[cfg(not(target_os = "android"))]
mod desktop;
#[cfg(target_os = "android")]
mod mobile;
mod models;

#[cfg(target_os = "android")]
pub use background::set_ui_gone;

#[cfg(not(target_os = "android"))]
pub use desktop::AndroidAudio;
#[cfg(target_os = "android")]
pub use mobile::AndroidAudio;

/// Result alias for `tauri-plugin-android-audio` operations.
pub type Result<T> = std::result::Result<T, Error>;

/// Errors returned by the Android audio plugin bridge.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error(transparent)]
    Tauri(#[from] tauri::Error),
    #[cfg(mobile)]
    #[error(transparent)]
    PluginInvoke(#[from] tauri::plugin::mobile::PluginInvokeError),
    #[error(transparent)]
    Json(#[from] serde_json::Error),
    #[error("operation is only supported on Android")]
    Unsupported,
    /// Failure from the native background bridge; carries the plugin's reject message when present.
    #[cfg(target_os = "android")]
    #[error("{0}")]
    Background(String),
}

impl serde::Serialize for Error {
    fn serialize<S>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error>
    where
        S: serde::ser::Serializer,
    {
        serializer.serialize_str(self.to_string().as_ref())
    }
}

/// Extension trait for accessing [`AndroidAudio`] from any Tauri [`Manager`].
pub trait AndroidAudioExt<R: Runtime> {
    fn android_audio(&self) -> &AndroidAudio<R>;
}

impl<R: Runtime, T: Manager<R>> AndroidAudioExt<R> for T {
    fn android_audio(&self) -> &AndroidAudio<R> {
        self.state::<AndroidAudio<R>>().inner()
    }
}

/// Returns whether the legacy Vesper app (`com.agmusic.app`) is installed. Android only.
#[allow(non_snake_case)]
#[tauri::command]
fn isPackageInstalled<R: Runtime>(
    app: AppHandle<R>,
    package_name: String,
) -> Result<PackageInstalledResponse> {
    app.android_audio().is_package_installed(package_name)
}

/// Launches the legacy Vesper app (`com.agmusic.app`) if installed. Android only.
#[allow(non_snake_case)]
#[tauri::command]
fn openApp<R: Runtime>(app: AppHandle<R>, package_name: String) -> Result<AppOpenedResponse> {
    app.android_audio().open_app(package_name)
}

/// Builds and registers the `android-audio` Tauri plugin.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("android-audio")
        .invoke_handler(tauri::generate_handler![isPackageInstalled, openApp])
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            let android_audio = mobile::init(app, api)?;
            #[cfg(not(target_os = "android"))]
            let android_audio = desktop::init(app, api)?;
            app.manage(android_audio);
            Ok(())
        })
        .build()
}
