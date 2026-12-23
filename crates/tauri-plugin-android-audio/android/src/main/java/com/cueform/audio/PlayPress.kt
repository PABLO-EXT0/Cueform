package com.cueform.audio

/** What a Play press from the app or the notification should do. */
enum class PlayPressAction {
    /** Nothing is loaded: ask Rust for a fresh item. */
    RELOAD_ONLY,

    /** A call holds focus and playWhenReady is still true: Media3 resumes by itself when the call ends. */
    WAIT,

    /** Start playback now (foreground and audio focus at once), then ask Rust for a fresh URL. */
    PLAY_AND_RELOAD,

    PLAY,
}

/**
 * Decides a Play press without touching Android, so it can be unit tested. Stream age is not an
 * input: an expired URL is detected by its HTTP error and reloaded while the service is foreground.
 */
fun decidePlayPress(
    hasItem: Boolean,
    isLocal: Boolean,
    reloadRequired: Boolean,
    isIdle: Boolean,
    onHold: Boolean,
    inCall: Boolean,
): PlayPressAction = when {
    !hasItem -> PlayPressAction.RELOAD_ONLY
    onHold && inCall -> PlayPressAction.WAIT
    reloadRequired || (isIdle && !isLocal) -> PlayPressAction.PLAY_AND_RELOAD
    else -> PlayPressAction.PLAY
}
