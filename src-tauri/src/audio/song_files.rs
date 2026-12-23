//! A bounded folder with one small file per song, for what was measured in its sound.

use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use sha2::{Digest, Sha256};

const TMP_EXT: &str = "tmp";

pub(super) struct SongFiles {
    pub dir: PathBuf,
    pub ext: &'static str,
    /// Starts every file and changes with the format, so old and foreign files are not read.
    pub magic: &'static [u8],
    pub max_entries: usize,
}

impl SongFiles {
    pub fn path(&self, plugin_id: &str, track_id: &str) -> PathBuf {
        let hash = Sha256::digest(format!("{plugin_id}\0{track_id}").as_bytes());
        let name: String = hash.iter().map(|b| format!("{b:02x}")).collect();
        self.dir.join(format!("{name}.{}", self.ext))
    }

    /// What was stored for the song. Reading counts as use, so it is pruned later.
    pub fn get(&self, plugin_id: &str, track_id: &str) -> Option<Vec<u8>> {
        let path = self.path(plugin_id, track_id);
        let data = fs::read(&path).ok()?;
        let content = data.strip_prefix(self.magic)?.to_vec();
        if let Ok(file) = File::options().write(true).open(&path) {
            let _ = file.set_modified(SystemTime::now());
        }
        Some(content)
    }

    /// The folder is created on first write.
    pub fn put(&self, plugin_id: &str, track_id: &str, content: &[u8]) -> std::io::Result<()> {
        fs::create_dir_all(&self.dir)?;
        let path = self.path(plugin_id, track_id);
        let tmp = path.with_extension(TMP_EXT);
        let mut file = File::create(&tmp)?;
        file.write_all(self.magic)?;
        file.write_all(content)?;
        drop(file);
        fs::rename(&tmp, &path)?;
        self.prune();
        Ok(())
    }

    /// Drops the least recently used entries. Only files this store names are ever removed.
    pub fn prune(&self) {
        let Ok(entries) = fs::read_dir(&self.dir) else {
            return;
        };
        let mut ours: Vec<(SystemTime, PathBuf)> = entries
            .filter_map(Result::ok)
            .map(|e| e.path())
            .filter(|p| self.is_entry_name(p))
            .filter_map(|p| Some((fs::metadata(&p).ok()?.modified().ok()?, p)))
            .collect();
        if ours.len() <= self.max_entries {
            return;
        }
        ours.sort();
        let extra = ours.len() - self.max_entries;
        for (_, path) in ours.into_iter().take(extra) {
            let _ = fs::remove_file(path);
        }
    }

    /// `<64 hex digits>.<ext>`
    fn is_entry_name(&self, path: &Path) -> bool {
        path.extension().is_some_and(|e| e == self.ext)
            && path
                .file_stem()
                .and_then(|s| s.to_str())
                .is_some_and(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
    }
}
