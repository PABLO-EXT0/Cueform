package com.cueform.audio

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class YtDlpPolicyTest {
    @Test
    fun outdatedErrors() {
        assertTrue(YtDlpPolicy.isOutdatedError("ERROR: The page needs to be reloaded."))
        assertTrue(YtDlpPolicy.isOutdatedError("fast: Unable to extract initial data | default: Requested format is not available"))
        assertTrue(YtDlpPolicy.isOutdatedError("nsig extraction failed: Some formats may be missing"))
        assertFalse(YtDlpPolicy.isOutdatedError("Sign in to confirm you're not a bot"))
        assertFalse(YtDlpPolicy.isOutdatedError("Video unavailable"))
        assertFalse(YtDlpPolicy.isOutdatedError("Unable to download webpage: urlopen error timed out"))
        assertFalse(YtDlpPolicy.isOutdatedError(null))
    }

    @Test
    fun cookieRetry() {
        assertTrue(YtDlpPolicy.shouldRetryWithoutCookie("The page needs to be reloaded"))
        assertFalse(YtDlpPolicy.shouldRetryWithoutCookie("yt-dlp worker timed out after 9000ms"))
        assertFalse(YtDlpPolicy.shouldRetryWithoutCookie("Private video"))
        assertFalse(YtDlpPolicy.shouldRetryWithoutCookie("Sign in to confirm you're not a bot"))
    }

    @Test
    fun updateDue() {
        val day = YtDlpPolicy.UPDATE_INTERVAL_MS
        assertTrue(YtDlpPolicy.updateDue(1_000_000, 0, 0, false))
        assertFalse(YtDlpPolicy.updateDue(day, day - 1000, 0, false))
        assertTrue(YtDlpPolicy.updateDue(2 * day, day - 1000, day - 1000, false))
        assertFalse(YtDlpPolicy.updateDue(2 * day, 0, 2 * day - 1000, false))
        assertTrue(YtDlpPolicy.updateDue(2 * day, 2 * day - YtDlpPolicy.UPDATE_RETRY_MS, 2 * day - YtDlpPolicy.UPDATE_RETRY_MS, true))
        assertFalse(YtDlpPolicy.updateDue(2 * day, 2 * day - YtDlpPolicy.UPDATE_RETRY_MS + 1, 2 * day - YtDlpPolicy.UPDATE_RETRY_MS + 1, true))
    }

    @Test
    fun remaining() {
        assertEquals(6_000L, YtDlpPolicy.remainingMs(10_000, 4_000))
        assertEquals(0L, YtDlpPolicy.remainingMs(10_000, 12_000))
    }
}
