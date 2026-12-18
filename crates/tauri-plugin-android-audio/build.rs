const COMMANDS: &[&str] = &[
    "loadAndPlay",
    "pause",
    "resume",
    "seek",
    "setVolume",
    "stop",
    "getPosition",
    "isPackageInstalled",
    "openApp",
];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .build();
}
