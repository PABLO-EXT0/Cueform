// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

/// Configures WebKitGTK environment defaults on Linux Wayland sessions before
/// any threads or GTK/WebKit state are initialized.
#[cfg(target_os = "linux")]
fn configure_linux_webkit_env() {
    // On Wayland (especially hybrid Intel + NVIDIA), WebKitGTK's accelerated
    // compositing mode stalls/drops to ~5 FPS inside AppImages. Disabling
    // compositing mode while keeping DMA-BUF intact eliminates multi-hundred-ms
    // frame spikes without falling back from DMA-BUF rendering.
    let has_wayland = std::env::var_os("WAYLAND_DISPLAY").is_some_and(|v| !v.is_empty());
    if has_wayland && std::env::var_os("WEBKIT_DISABLE_COMPOSITING_MODE").is_none() {
        std::env::set_var("WEBKIT_DISABLE_COMPOSITING_MODE", "1");
    }
}

#[cfg(not(target_os = "linux"))]
fn configure_linux_webkit_env() {}

fn main() {
    configure_linux_webkit_env();
    agmusic_lib::run();
}
