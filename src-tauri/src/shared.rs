//! Songs other apps hand to Cueform, and where Cueform says it can be started.
//!
//! On a computer the paths arrive as program arguments, also from a second start while this one
//! is open. On Android the activity copies what was shared into `shared-inbox` in the app's data
//! folder. Either way the window asks for them with `import_shared_songs`.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::{Manager, State};

use crate::commands::library::{is_audio_file, local_entry};
use crate::error::{AppError, AppResult};
use crate::AppState;

/// The playlist sent songs are gathered in.
const PLAYLIST: &str = "Sent to Cueform";
/// Where Android's `MainActivity` puts its copies.
const INBOX: &str = "shared-inbox";

/// Paths given on the command line that nobody has asked for yet.
#[derive(Default)]
pub struct Waiting(Mutex<Vec<PathBuf>>);

impl Waiting {
    /// Keeps the arguments that are audio files. `cwd` is what a relative one starts from.
    /// Returns whether there were any.
    pub fn add<I: IntoIterator<Item = String>>(&self, args: I, cwd: &Path) -> bool {
        let songs: Vec<PathBuf> = args
            .into_iter()
            .map(|arg| cwd.join(arg))
            .filter(|path| is_audio_file(path) && path.is_file())
            .collect();
        let any = !songs.is_empty();
        if let Ok(mut waiting) = self.0.lock() {
            waiting.extend(songs);
        }
        any
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedImport {
    pub added: u32,
    /// Songs that were in the playlist already.
    pub skipped: u32,
    /// Files that could not be read.
    pub failed: u32,
    pub playlist: String,
}

/// Takes in whatever has been sent since the last call. `None` when nothing was.
#[tauri::command]
pub async fn import_shared_songs(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    waiting: State<'_, Waiting>,
) -> AppResult<Option<SharedImport>> {
    static ONE_AT_A_TIME: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _turn = ONE_AT_A_TIME.lock().await;

    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|err| AppError::Database(format!("failed to resolve app data dir: {err}")))?;
    let mut songs: Vec<PathBuf> = match waiting.0.lock() {
        Ok(mut list) => std::mem::take(&mut *list),
        Err(_) => Vec::new(),
    };
    let copies = inbox_files(&data_dir.join(INBOX));
    songs.extend(copies.iter().cloned());
    if songs.is_empty() {
        return Ok(None);
    }

    let given = songs.clone();
    let downloads = data_dir.join("downloads");
    let (entries, failed) = tokio::task::spawn_blocking(move || {
        let mut entries = Vec::new();
        let mut failed = 0;
        for song in &songs {
            let name = song.file_name().map(PathBuf::from).unwrap_or_default();
            match local_entry(song, &name, &downloads) {
                Ok(entry) => entries.push(entry),
                Err(err) => {
                    tracing::warn!(error = %err, "could not take in a sent song");
                    failed += 1;
                }
            }
        }
        (entries, failed)
    })
    .await
    .map_err(|err| AppError::Download(format!("taking in songs failed: {err}")))?;

    let (mut added, mut skipped) = (0, 0);
    if !entries.is_empty() {
        let (_, new, known) = state
            .db
            .import_local_audio_playlist(PLAYLIST, &entries)
            .inspect_err(|_| {
                // Kept for the next try: the arguments are not anywhere else.
                if let Ok(mut list) = waiting.0.lock() {
                    list.extend(given.iter().filter(|path| !copies.contains(path)).cloned());
                }
            })?;
        (added, skipped) = (new, known);
    }
    // Copied into the library, or unreadable: either way the inbox copy is done with.
    for copy in copies {
        let _ = std::fs::remove_file(copy);
    }
    Ok(Some(SharedImport {
        added,
        skipped,
        failed,
        playlist: PLAYLIST.to_string(),
    }))
}

/// Finished copies only: one still being written is named `.part`. A second song of the same
/// name lies one folder further down.
fn inbox_files(inbox: &Path) -> Vec<PathBuf> {
    let found = |folder: &Path| {
        std::fs::read_dir(folder)
            .into_iter()
            .flatten()
            .flatten()
            .map(|entry| entry.path())
            .collect::<Vec<_>>()
    };
    let mut files = found(inbox);
    let below: Vec<PathBuf> = files.iter().filter(|path| path.is_dir()).cloned().collect();
    files.extend(below.iter().flat_map(|folder| found(folder)));
    files.retain(|path| path.is_file() && is_audio_file(path));
    files.sort();
    files
}

/// Writes where this program is started from to `<data>/vortexmc-apps/cueform`, one line, so
/// that PABLO's other apps can hand it files.
#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub fn announce() {
    if cfg!(debug_assertions) {
        return; // a build being worked on must not take the installed app's place
    }
    // An AppImage runs from a mount that is gone tomorrow; APPIMAGE names the file itself.
    let program = std::env::var_os("APPIMAGE")
        .map(PathBuf::from)
        .or_else(|| std::env::current_exe().ok());
    let Some(program) = program else { return };
    #[cfg(target_os = "windows")]
    let base = std::env::var_os("APPDATA").map(PathBuf::from);
    #[cfg(not(target_os = "windows"))]
    let base = std::env::var_os("XDG_DATA_HOME")
        .filter(|dir| !dir.is_empty())
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|home| Path::new(&home).join(".local/share")));
    let Some(folder) = base.map(|dir| dir.join("vortexmc-apps")) else {
        return;
    };
    let written = std::fs::create_dir_all(&folder)
        .and_then(|()| std::fs::write(folder.join("cueform"), format!("{}\n", program.display())));
    if let Err(err) = written {
        tracing::warn!(error = %err, "other apps will not find Cueform");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_audio_files_that_exist_are_kept() {
        let dir = std::env::temp_dir().join(format!("cueform-shared-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for name in ["a b.MP3", "clip.mp4", "half.mp3.part"] {
            std::fs::write(dir.join(name), b"x").unwrap();
        }
        let waiting = Waiting::default();
        let args = ["a b.MP3", "clip.mp4", "gone.mp3", "--flag"].map(String::from);
        assert!(waiting.add(args, &dir));
        assert_eq!(*waiting.0.lock().unwrap(), [dir.join("a b.MP3")]);
        assert_eq!(inbox_files(&dir), [dir.join("a b.MP3")]);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
