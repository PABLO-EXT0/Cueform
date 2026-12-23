package com.cueform.audio

import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.exoplayer.audio.AudioSink
import java.lang.reflect.Proxy
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.sin
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SongEarTest {
    private var now = 0L
    private val ear = SongEar { now }.apply { heardSince(0) }

    /** Takes at most [bytesPerOffer] bytes of a buffer each time it is offered. */
    private var bytesPerOffer = Int.MAX_VALUE
    private val realSink = Proxy.newProxyInstance(
        AudioSink::class.java.classLoader,
        arrayOf(AudioSink::class.java)
    ) { _, method, args ->
        if (method.name == "handleBuffer") {
            val buffer = args[0] as ByteBuffer
            buffer.position(buffer.position() + minOf(buffer.remaining(), bytesPerOffer))
            !buffer.hasRemaining()
        } else {
            null
        }
    } as AudioSink
    private val sink = SongEarSink(realSink, ear)

    private fun open(
        rate: Int = 48_000,
        channels: Int = 1,
        encoding: Int = C.ENCODING_PCM_16BIT,
        leadIn: Int = 0
    ) {
        sink.setPlayerId(null)
        sink.setOutputStreamOffsetUs(OFFSET_US)
        sink.flush()
        configure(rate, channels, encoding, leadIn)
    }

    private fun configure(rate: Int, channels: Int, encoding: Int = C.ENCODING_PCM_16BIT, leadIn: Int = 0) {
        val format = Format.Builder()
            .setSampleMimeType(MimeTypes.AUDIO_RAW)
            .setPcmEncoding(encoding)
            .setSampleRate(rate)
            .setChannelCount(channels)
            .setEncoderDelay(leadIn)
            .build()
        sink.configure(format, 0, null)
    }

    private fun tone(hz: Double, rate: Int, channels: Int, samples: Int, float: Boolean = false): ByteBuffer {
        val bytes = ByteBuffer.allocateDirect(samples * channels * (if (float) 4 else 2)).order(ByteOrder.nativeOrder())
        for (i in 0 until samples) {
            val x = sin(2 * PI * hz * i / rate)
            repeat(channels) { if (float) bytes.putFloat(x.toFloat()) else bytes.putShort((x * 32_767).toInt().toShort()) }
        }
        bytes.flip()
        return bytes
    }

    /** Plays [pcm] in buffers of 1,024 samples, stamped in whole microseconds. */
    private fun play(pcm: ByteBuffer, rate: Int, channels: Int, fromMs: Long, float: Boolean = false) {
        val step = channels * (if (float) 4 else 2)
        val samples = pcm.limit() / step
        var at = 0
        while (at < samples) {
            val count = minOf(1_024, samples - at)
            val part = pcm.duplicate().order(ByteOrder.nativeOrder())
            part.position(at * step).limit((at + count) * step)
            val timeUs = OFFSET_US + fromMs * 1_000 + at * 1_000_000L / rate
            while (!sink.handleBuffer(part, timeUs, 1)) Unit
            at += count
        }
    }

    private fun levels(run: HeardRun, frame: Int) =
        List(3) { run.data[frame * 3 + it].toInt() and 0xff }

    private fun assertTones(rate: Int, channels: Int, encoding: Int) {
        val float = encoding == C.ENCODING_PCM_FLOAT
        for ((band, hz) in listOf(60.0, 1_000.0, 5_000.0).withIndex()) {
            open(rate, channels, encoding)
            val after = ear.heardSince(0).next
            play(tone(hz, rate, channels, rate, float), rate, channels, 0, float)
            val run = ear.heardSince(after).runs.single()
            assertEquals(0, run.first)
            assertEquals(300, run.data.size)
            val loud = levels(run, 50)
            // A full sine is -3 dB, which is 244. 18 steps are 5 dB.
            assertTrue("$hz Hz: $loud", loud[band] in 238..248)
            for (other in 0..2) if (other != band) assertTrue("$hz Hz: $loud", loud[other] < loud[band] - 18)
        }
    }

    @Test
    fun tonesFillTheirBand() {
        assertTones(44_100, 2, C.ENCODING_PCM_16BIT)
        assertTones(48_000, 1, C.ENCODING_PCM_16BIT)
        assertTones(48_000, 2, C.ENCODING_PCM_FLOAT)
    }

    @Test
    fun silenceIsZeroAndOtherEncodingsAreIgnored() {
        open()
        play(ByteBuffer.allocateDirect(9_600), 48_000, 1, 0)
        val heard = ear.heardSince(0)
        assertArrayEquals(ByteArray(30), heard.runs.single().data)
        configure(48_000, 1, C.ENCODING_PCM_24BIT)
        play(tone(60.0, 48_000, 1, 4_800), 48_000, 1, 100)
        assertEquals(heard.next, ear.heardSince(0).next)
    }

    @Test
    fun aBufferOfferedAgainIsHeardOnceAndLeftAlone() {
        val pcm = tone(300.0, 48_000, 1, 48_000)
        open()
        play(pcm, 48_000, 1, 0)
        val atOnce = ear.heardSince(0).runs.single()

        open()
        bytesPerOffer = 700
        play(pcm, 48_000, 1, 0)
        val inPieces = ear.heardSince(0).runs.single()
        assertEquals(0, inPieces.first)
        assertArrayEquals(atOnce.data, inPieces.data)

        bytesPerOffer = 10
        val buffer = tone(300.0, 48_000, 1, 480)
        sink.handleBuffer(buffer, OFFSET_US, 1)
        assertEquals(10, buffer.position())
        assertEquals(960, buffer.limit())
    }

    @Test
    fun aBufferDroppedByASeekIsNotHeard() {
        open()
        bytesPerOffer = 10
        sink.handleBuffer(tone(60.0, 48_000, 1, 4_800), OFFSET_US, 1)
        sink.flush()
        bytesPerOffer = Int.MAX_VALUE
        play(tone(60.0, 48_000, 1, 4_800), 48_000, 1, 30_000)
        assertEquals(listOf(3_000), ear.heardSince(0).runs.map { it.first })
    }

    @Test
    fun framesFollowASeekWithinOneEpoch() {
        open(44_100, 2)
        play(tone(60.0, 44_100, 2, 44_100), 44_100, 2, 0)
        val before = ear.heardSince(0)
        sink.flush()
        play(tone(60.0, 44_100, 2, 44_100), 44_100, 2, 95_004)
        val after = ear.heardSince(before.next)
        assertEquals(before.epoch, after.epoch)
        // 95.004 s is inside a frame, so the first whole one starts at 95.01 s.
        assertEquals(listOf(9_501), after.runs.map { it.first })
        assertEquals(listOf(0, 9_501), ear.heardSince(0).runs.map { it.first })
        assertTrue(ear.heardSince(after.next).runs.isEmpty())
    }

    @Test
    fun aHitLandsInItsFrame() {
        val pcm = ByteBuffer.allocateDirect(44_100 * 2).order(ByteOrder.nativeOrder())
        // 0.5 s into what is audible, behind 2,112 samples that the sink cuts off.
        pcm.putShort((22_050 + 2_112) * 2, Short.MAX_VALUE)
        open(44_100, 1, leadIn = 2_112)
        play(pcm, 44_100, 1, 0)
        val run = ear.heardSince(0).runs.single()
        val loudest = (0 until run.data.size / 3).maxByOrNull { levels(run, it)[2] }
        assertEquals(0, run.first)
        assertEquals(50, loudest)

        // After a seek nothing is cut, and the player's position is the time stamp itself.
        sink.flush()
        val after = ear.heardSince(0).next
        play(pcm, 44_100, 1, 10_000)
        val later = ear.heardSince(after).runs.single()
        assertEquals(1_054, later.first + (0 until later.data.size / 3).maxByOrNull { levels(later, it)[2] }!!)
    }

    @Test
    fun anEpochIsAStream() {
        val pcm = tone(60.0, 48_000, 1, 4_800)
        assertEquals(0, ear.heardSince(0).epoch)
        open()
        play(pcm, 48_000, 1, 0)
        assertEquals(1, ear.heardSince(0).epoch)

        // The same song configured again is no new stream.
        configure(48_000, 1)
        play(pcm, 48_000, 1, 100)
        assertEquals(1, ear.heardSince(0).epoch)

        // The next song without a gap: only the offset changes. Nothing of the old song remains.
        sink.setOutputStreamOffsetUs(OFFSET_US + 200_000)
        sink.handleDiscontinuity()
        play(pcm, 48_000, 1, 200)
        val next = ear.heardSince(0)
        assertEquals(2, next.epoch)
        assertEquals(listOf(0), next.runs.map { it.first })

        // Another song on the same offset, and a reset, which only count once sound comes.
        open()
        assertEquals(2, ear.heardSince(0).epoch)
        play(pcm, 48_000, 1, 0)
        assertEquals(3, ear.heardSince(0).epoch)
        sink.reset()
        open()
        play(pcm, 48_000, 1, 0)
        assertEquals(4, ear.heardSince(0).epoch)
    }

    @Test
    fun listensOnlyWhileSomeoneAsks() {
        val pcm = tone(60.0, 48_000, 1, 48_000)
        open()
        now = 15_000
        play(pcm, 48_000, 1, 0)
        assertEquals(0, ear.heardSince(0).next)
        play(pcm, 48_000, 1, 1_000)
        assertEquals(listOf(100), ear.heardSince(0).runs.map { it.first })
    }

    @Test
    fun keepsTheLast90Seconds() {
        open(8_000)
        play(ByteBuffer.allocateDirect(8_000 * 100 * 2), 8_000, 1, 0)
        val heard = ear.heardSince(0)
        assertEquals(10_000, heard.next)
        assertEquals(1_000, heard.runs.single().first)
        assertEquals(27_000, heard.runs.single().data.size)
        assertEquals(9_990, ear.heardSince(9_990).runs.single().first)
        assertEquals(1_000, ear.heardSince(1_000_000).runs.single().first)
    }

    private companion object {
        const val OFFSET_US = 1_000_000_000_000L
    }
}
