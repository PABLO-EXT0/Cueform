package com.cueform.audio

import org.junit.Assert.assertEquals
import org.junit.Test

class PlayPressTest {
    private fun decide(
        hasItem: Boolean = true,
        isLocal: Boolean = false,
        reloadRequired: Boolean = false,
        isIdle: Boolean = false,
        onHold: Boolean = false,
        inCall: Boolean = false,
    ) = decidePlayPress(hasItem, isLocal, reloadRequired, isIdle, onHold, inCall)

    @Test
    fun noItemOnlyRequestsReload() {
        assertEquals(PlayPressAction.RELOAD_ONLY, decide(hasItem = false, isIdle = true))
    }

    @Test
    fun holdDuringCallWaitsForMediaThree() {
        assertEquals(PlayPressAction.WAIT, decide(onHold = true, inCall = true))
        assertEquals(PlayPressAction.WAIT, decide(onHold = true, inCall = true, reloadRequired = true))
    }

    @Test
    fun holdAfterCallPlays() {
        assertEquals(PlayPressAction.PLAY, decide(onHold = true, inCall = false))
    }

    @Test
    fun staleReloadRequiredPlaysAndReloads() {
        assertEquals(PlayPressAction.PLAY_AND_RELOAD, decide(reloadRequired = true))
    }

    @Test
    fun idleRemoteStreamPlaysAndReloads() {
        assertEquals(PlayPressAction.PLAY_AND_RELOAD, decide(isIdle = true, isLocal = false))
    }

    @Test
    fun idleLocalFileJustPlays() {
        assertEquals(PlayPressAction.PLAY, decide(isIdle = true, isLocal = true))
    }

    @Test
    fun loadedStreamPlaysRegardlessOfAge() {
        assertEquals(PlayPressAction.PLAY, decide())
    }
}
