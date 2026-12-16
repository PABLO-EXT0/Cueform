//! Persistent installation identities. These are compatibility keys, not product names.
#[cfg(feature = "legacy-install")]
pub const DATABASE_FILENAME: &str = "agmusic.db";
#[cfg(not(feature = "legacy-install"))]
pub const DATABASE_FILENAME: &str = "cueform.db";
#[cfg(feature = "legacy-install")]
pub const KEYRING_SERVICE: &str = "com.agmusic.app";
#[cfg(not(feature = "legacy-install"))]
pub const KEYRING_SERVICE: &str = "com.cueform";
#[cfg(feature = "legacy-install")]
pub const UPDATER_FEED_URL: &str =
    "https://github.com/PABLO-EXT0/Cueform/releases/latest/download/latest.json";
#[cfg(not(feature = "legacy-install"))]
pub const UPDATER_FEED_URL: &str =
    "https://github.com/PABLO-EXT0/Cueform/releases/download/cueform-channel/latest.json";

#[cfg(feature = "legacy-install")]
pub const APPLICATION_ID: &str = "com.agmusic.app";
#[cfg(not(feature = "legacy-install"))]
pub const APPLICATION_ID: &str = "com.cueform";

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn storage_and_feed_follow_installation_identity() {
        if cfg!(feature = "legacy-install") {
            assert_eq!(APPLICATION_ID, "com.agmusic.app");
            assert_eq!(DATABASE_FILENAME, "agmusic.db");
            assert_eq!(KEYRING_SERVICE, "com.agmusic.app");
            assert!(UPDATER_FEED_URL.ends_with("/releases/latest/download/latest.json"));
        } else {
            assert_eq!(APPLICATION_ID, "com.cueform");
            assert_eq!(DATABASE_FILENAME, "cueform.db");
            assert_eq!(KEYRING_SERVICE, "com.cueform");
            assert!(UPDATER_FEED_URL.ends_with("/releases/download/cueform-channel/latest.json"));
        }
    }
}
