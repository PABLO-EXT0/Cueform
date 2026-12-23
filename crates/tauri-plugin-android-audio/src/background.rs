//! Calls `BackgroundBridge.run` from Rust while no Activity exists.
//!
//! Tauri's mobile plugin calls are dispatched through the Activity. After the user swipes the app
//! away, playback can keep running in the same process with no Activity, so they go through here.

use std::sync::{
    atomic::{AtomicBool, Ordering},
    OnceLock,
};

use jni::{
    objects::{GlobalRef, JString, JValue},
    JNIEnv, JavaVM,
};
use serde::{de::DeserializeOwned, Serialize};

use crate::{Error, Result};

static BRIDGE: OnceLock<(JavaVM, GlobalRef)> = OnceLock::new();
static UI_GONE: AtomicBool = AtomicBool::new(false);

/// Native half of `BackgroundBridge.register`. Keeps the VM and a global ref to the class, because
/// `FindClass` would not see app classes from a native thread. Never panics across the FFI.
#[no_mangle]
pub extern "system" fn Java_com_cueform_audio_BackgroundBridge_nativeAttach(
    env: JNIEnv,
    class: jni::objects::JClass,
) {
    let (Ok(vm), Ok(class)) = (env.get_java_vm(), env.new_global_ref(class)) else {
        return;
    };
    let _ = BRIDGE.set((vm, class));
}

/// Set while no Activity is alive, so commands bypass Tauri's Activity-bound route.
pub fn set_ui_gone(gone: bool) {
    UI_GONE.store(gone, Ordering::SeqCst);
}

pub(crate) fn ui_gone() -> bool {
    UI_GONE.load(Ordering::SeqCst)
}

/// Shape of the string returned by `BackgroundBridge.run`.
#[derive(serde::Deserialize)]
struct Response {
    ok: bool,
    data: serde_json::Value,
}

/// Runs `command` on the Kotlin plugin and blocks until it responds. Must not be called on the
/// main thread, which is where the Kotlin side runs the command.
pub(crate) fn run<T: DeserializeOwned>(command: &str, payload: impl Serialize) -> Result<T> {
    let (vm, class) = BRIDGE
        .get()
        .ok_or_else(|| Error::Background("background bridge is not attached".into()))?;
    let payload = serde_json::to_string(&payload)?;
    let raw = call_run(vm, class, command, &payload)?;
    let response: Response = serde_json::from_str(&raw)?;
    if response.ok {
        Ok(serde_json::from_value(response.data)?)
    } else {
        let message = response
            .data
            .get("message")
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned)
            .unwrap_or_else(|| response.data.to_string());
        Err(Error::Background(message))
    }
}

fn call_run(vm: &JavaVM, class: &GlobalRef, command: &str, payload: &str) -> Result<String> {
    // Detaches on drop when this thread was not attached already.
    let mut env = vm
        .attach_current_thread()
        .map_err(|e| Error::Background(e.to_string()))?;

    // Frees the strings after each call even when the thread was attached before us.
    let outcome = env.with_local_frame(16, |env| invoke_run(env, class, command, payload));
    outcome.map_err(|e| {
        // A Java exception stays pending until it is cleared; log it and report it.
        if env.exception_check().unwrap_or(false) {
            let _ = env.exception_describe();
            let _ = env.exception_clear();
            Error::Background(format!(
                "BackgroundBridge.run threw while running {command}"
            ))
        } else {
            Error::Background(e.to_string())
        }
    })
}

fn invoke_run(
    env: &mut JNIEnv,
    class: &GlobalRef,
    command: &str,
    payload: &str,
) -> jni::errors::Result<String> {
    let command = env.new_string(command)?;
    let payload = env.new_string(payload)?;
    let value = env.call_static_method(
        class,
        "run",
        "(Ljava/lang/String;Ljava/lang/String;)Ljava/lang/String;",
        &[JValue::Object(&command), JValue::Object(&payload)],
    )?;
    let result = JString::from(value.l()?);
    let json = env.get_string(&result)?.into();
    Ok(json)
}
