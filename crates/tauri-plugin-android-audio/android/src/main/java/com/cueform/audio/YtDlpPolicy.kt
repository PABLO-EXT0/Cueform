package com.cueform.audio

import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantReadWriteLock

/**
 * Runs [block] under the read lock, waiting at most [timeoutMs]; on timeout runs it anyway without the lock
 * (a stalled update download leaves the old files intact and the swap itself is brief, so going ahead beats failing).
 * [block] receives whether the lock was acquired.
 */
internal fun <T> ReentrantReadWriteLock.readOrProceed(timeoutMs: Long, block: (Boolean) -> T): T {
    val lock = readLock()
    val got = try {
        lock.tryLock(timeoutMs, TimeUnit.MILLISECONDS)
    } catch (e: InterruptedException) {
        Thread.currentThread().interrupt() // keep the flag; block's own blocking calls will then throw
        false
    }
    try {
        return block(got)
    } finally {
        if (got) lock.unlock()
    }
}

/** Pure decisions for the yt-dlp fallback (kept free of Android types so JVM tests can run them). */
internal object YtDlpPolicy {
    /** Fits inside the Rust caller's 45s resolve window minus the ~4s it spends before the fallback. */
    const val TOTAL_BUDGET_MS = 36_000L
    const val READ_LOCK_WAIT_MS = 3_000L
    const val MIN_ATTEMPT_MS = 5_000L
    const val UPDATE_INTERVAL_MS = 24L * 60 * 60 * 1000
    const val UPDATE_RETRY_MS = 15L * 60 * 1000

    private val outdatedMarkers = listOf(
        "page needs to be reloaded", "unable to extract", "nsig", "signature extraction failed",
        "requested format is not available",
    )
    private val networkMarkers = listOf(
        "timed out", "timeout", "unable to download", "urlopen error", "connection", "network is unreachable",
        "getaddrinfo", "temporary failure", "name resolution", "http error 5", "http error 429",
    )
    private val unavailableMarkers = listOf(
        "video unavailable", "private video", "video is not available", "members-only", "has been removed",
        "copyright", "not made this video available", "age-restricted", "confirm your age", "premieres in",
    )
    private val botMarkers = listOf("not a bot", "sign in to confirm")

    private fun String?.has(markers: List<String>): Boolean {
        val t = this?.lowercase() ?: return false
        return markers.any { t.contains(it) }
    }

    private fun isBenign(msg: String?) = msg.has(networkMarkers) || msg.has(unavailableMarkers) || msg.has(botMarkers)

    /** True when the extractor itself looks stale; network, bot-check and unavailable videos never count. */
    fun isOutdatedError(msg: String?): Boolean =
        msg.has(outdatedMarkers) && !msg.has(networkMarkers) && !msg.has(unavailableMarkers) && !msg.has(botMarkers)

    /** A signed-in failure is worth one cookie-less retry unless it is network, unavailable or a bot check. */
    fun shouldRetryWithoutCookie(msg: String?): Boolean = !isBenign(msg)

    fun updateDue(nowMs: Long, lastSuccessMs: Long, lastAttemptMs: Long, force: Boolean): Boolean {
        if (lastAttemptMs > 0 && nowMs - lastAttemptMs < UPDATE_RETRY_MS) return false
        return force || lastSuccessMs <= 0 || nowMs - lastSuccessMs >= UPDATE_INTERVAL_MS
    }

    fun remainingMs(deadlineMs: Long, nowMs: Long): Long = (deadlineMs - nowMs).coerceAtLeast(0L)
}
