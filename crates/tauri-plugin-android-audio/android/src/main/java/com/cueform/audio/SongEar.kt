package com.cueform.audio

import android.content.Context
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.analytics.PlayerId
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.ForwardingAudioSink
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.log10
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

/** What was heard after a sequence number. [next] is the number to ask with next time. */
class Heard(val epoch: Long, val next: Long, val runs: List<HeardRun>)

/** Consecutive 10 ms frames from frame [first] of the song on, three bytes each: low, mid, high. */
class HeardRun(val first: Int, val data: ByteArray)

/**
 * Measures how loud the low, mid and high sounds of the playing song are, every 10 ms.
 *
 * Everything but [heardSince] belongs to the playback thread. Frames are counted on the clock that
 * the player's position uses. That is not always the time stamp of the sound: the audio sink cuts
 * the encoder's silent lead-in off the start without moving its clock, so this does the same.
 */
class SongEar(private val nowMs: () -> Long = { System.nanoTime() / 1_000_000 }) {
    private val lock = Any()
    private val indices = IntArray(KEPT_FRAMES)
    private val levels = ByteArray(KEPT_FRAMES * BANDS)
    private var heardCount = 0L
    private var epochStart = 0L
    private var epoch = 0L

    @Volatile
    private var askedAtMs: Long? = null

    private var newStream = true
    private var offsetUs = 0L
    private var sampleRate = 0
    private var channels = 0
    private var encoding = C.ENCODING_INVALID
    private var leadInLeft = 0

    /** True when the next buffer's time stamp decides the position, instead of counting on. */
    private var positionUnknown = true
    private var nextSample = 0L

    private val low = arrayOf(Biquad(), Biquad())
    private val mid = arrayOf(Biquad(), Biquad())
    private val high = arrayOf(Biquad())
    private var lowEnergy = 0.0
    private var midEnergy = 0.0
    private var highEnergy = 0.0
    private var frame = 0L
    private var frameEnd = 0L

    /** False until a frame is measured from its first sample on. */
    private var inFrame = false

    /** Another song, or the same one opened again: the next sound starts a new epoch. */
    fun onNewStream() {
        newStream = true
        positionUnknown = true
    }

    /** [us] is what the player adds to the time in the song to get a buffer's time stamp. */
    fun onStreamOffset(us: Long) {
        if (us != offsetUs) onNewStream()
        offsetUs = us
    }

    /** [leadIn] is the number of samples per channel that the sink will cut off the start. */
    fun onFormat(encoding: Int, sampleRate: Int, channels: Int, leadIn: Int) {
        this.encoding = encoding
        this.channels = channels
        leadInLeft = leadIn.coerceAtLeast(0)
        positionUnknown = true
        if (sampleRate == this.sampleRate || sampleRate <= 0) return
        this.sampleRate = sampleRate
        low[0].lowPass(120.0, sampleRate)
        low[1].lowPass(120.0, sampleRate)
        mid[0].highPass(300.0, sampleRate)
        mid[1].lowPass(3_400.0, sampleRate)
        high[0].highPass(2_000.0, sampleRate)
    }

    /** The next buffer may come from another place in the song. */
    fun onJump() {
        positionUnknown = true
    }

    /** Hears the bytes [start] until [end] of [buffer], whose first sample has the time stamp [timeUs]. */
    fun hear(buffer: ByteBuffer, start: Int, end: Int, timeUs: Long) {
        if (end <= start) return
        if (newStream) {
            newStream = false
            synchronized(lock) {
                epoch++
                epochStart = heardCount
            }
        }
        val sampleBytes = when (encoding) {
            C.ENCODING_PCM_16BIT -> 2
            C.ENCODING_PCM_FLOAT -> 4
            else -> return
        }
        if (channels <= 0 || sampleRate <= 0) return

        val step = sampleBytes * channels
        val count = (end - start) / step
        val stamped = Math.floorDiv((timeUs - offsetUs) * sampleRate + 500_000L, 1_000_000L)
        // Time stamps are often rounded, so like the sink this counts samples and only believes the
        // stamp after a jump or when it is more than 200 ms away.
        if (positionUnknown || abs(stamped - nextSample) > sampleRate / 5) {
            positionUnknown = false
            nextSample = stamped
            inFrame = false
            forgetSound()
        }
        val cut = minOf(count, leadInLeft)
        leadInLeft -= cut
        val firstSample = nextSample
        nextSample += count - cut

        if (!isWanted()) {
            inFrame = false
            return
        }
        measure(buffer.duplicate().order(ByteOrder.nativeOrder()), start + cut * step, count - cut, step, firstSample)
    }

    private fun measure(pcm: ByteBuffer, start: Int, count: Int, step: Int, firstSample: Long) {
        val isFloat = encoding == C.ENCODING_PCM_FLOAT
        val scale = if (isFloat) 1.0 / channels else 1.0 / (32_768.0 * channels)
        var at = start
        for (sample in firstSample until firstSample + count) {
            if (inFrame && sample >= frameEnd) keepFrame()
            if (!inFrame) startFrameAt(sample)
            var sum = 0.0
            for (channel in 0 until channels) {
                sum += if (isFloat) pcm.getFloat(at + channel * 4).toDouble() else pcm.getShort(at + channel * 2).toDouble()
            }
            at += step
            val x = sum * scale
            val l = low[1].next(low[0].next(x))
            val m = mid[1].next(mid[0].next(x))
            val h = high[0].next(x)
            lowEnergy += l * l
            midEnergy += m * m
            highEnergy += h * h
        }
        if (inFrame && firstSample + count >= frameEnd) keepFrame()
    }

    /** Starts a frame if [sample] is the first one of it. */
    private fun startFrameAt(sample: Long) {
        val index = Math.floorDiv(sample * FRAMES_PER_SECOND, sampleRate.toLong())
        if (sample != firstSampleOf(index)) return
        frame = index
        frameEnd = firstSampleOf(index + 1)
        inFrame = true
        lowEnergy = 0.0
        midEnergy = 0.0
        highEnergy = 0.0
    }

    private fun firstSampleOf(index: Long): Long = -Math.floorDiv(-index * sampleRate, FRAMES_PER_SECOND)

    private fun keepFrame() {
        inFrame = false
        val samples = (frameEnd - firstSampleOf(frame)).toDouble()
        // Broken float samples would otherwise stay in the filters forever.
        if (!(lowEnergy + midEnergy + highEnergy).isFinite()) return forgetSound()
        if (frame < 0 || frame > Int.MAX_VALUE) return
        synchronized(lock) {
            val slot = (heardCount % KEPT_FRAMES).toInt()
            indices[slot] = frame.toInt()
            levels[slot * BANDS] = level(lowEnergy / samples)
            levels[slot * BANDS + 1] = level(midEnergy / samples)
            levels[slot * BANDS + 2] = level(highEnergy / samples)
            heardCount++
        }
    }

    private fun forgetSound() {
        low.forEach { it.clear() }
        mid.forEach { it.clear() }
        high.forEach { it.clear() }
    }

    private fun isWanted(): Boolean = askedAtMs?.let { nowMs() - it < INTEREST_MS } ?: false

    /**
     * Everything heard after the sequence number [after] in this epoch, as far as it is still kept.
     * Asking is also what keeps the ear listening: it stops 15 s after the last question.
     */
    fun heardSince(after: Long): Heard {
        askedAtMs = nowMs()
        val heardEpoch: Long
        val next: Long
        val frames: IntArray
        val bytes: ByteArray
        synchronized(lock) {
            heardEpoch = epoch
            next = heardCount
            val oldest = maxOf(epochStart, next - KEPT_FRAMES)
            // A number from the future was not given out by this ear, so start over.
            val from = if (after > next) oldest else maxOf(after, oldest)
            val count = (next - from).toInt()
            frames = IntArray(count)
            bytes = ByteArray(count * BANDS)
            for (i in 0 until count) {
                val slot = ((from + i) % KEPT_FRAMES).toInt()
                frames[i] = indices[slot]
                levels.copyInto(bytes, i * BANDS, slot * BANDS, (slot + 1) * BANDS)
            }
        }
        val runs = ArrayList<HeardRun>()
        var start = 0
        for (i in 1..frames.size) {
            if (i < frames.size && frames[i] == frames[i - 1] + 1) continue
            runs.add(HeardRun(frames[start], bytes.copyOfRange(start * BANDS, i * BANDS)))
            start = i
        }
        return Heard(heardEpoch, next, runs)
    }

    private companion object {
        const val BANDS = 3
        const val FRAMES_PER_SECOND = 100L
        const val KEPT_FRAMES = 9_000
        const val INTEREST_MS = 15_000L

        /** 0 is -72 dB and below, 255 is 0 dB. */
        fun level(meanSquare: Double): Byte =
            (((10.0 * log10(meanSquare) + 72.0) / 72.0).coerceIn(0.0, 1.0) * 255.0).roundToInt().toByte()
    }
}

/** A second-order Butterworth filter. */
private class Biquad {
    private var b0 = 0.0
    private var b1 = 0.0
    private var b2 = 0.0
    private var a1 = 0.0
    private var a2 = 0.0
    private var z1 = 0.0
    private var z2 = 0.0

    fun lowPass(hz: Double, sampleRate: Int) = design(hz, sampleRate, -1.0)

    fun highPass(hz: Double, sampleRate: Int) = design(hz, sampleRate, 1.0)

    private fun design(hz: Double, sampleRate: Int, side: Double) {
        val w = 2.0 * PI * minOf(hz, sampleRate * 0.45) / sampleRate
        val alpha = sin(w) / sqrt(2.0)
        val a0 = 1.0 + alpha
        b0 = (1.0 + side * cos(w)) / 2.0 / a0
        b1 = -side * (1.0 + side * cos(w)) / a0
        b2 = b0
        a1 = -2.0 * cos(w) / a0
        a2 = (1.0 - alpha) / a0
        clear()
    }

    fun clear() {
        z1 = 0.0
        z2 = 0.0
    }

    fun next(x: Double): Double {
        val y = b0 * x + z1
        z1 = b1 * x - a1 * y + z2
        z2 = b2 * x - a2 * y
        return y
    }
}

/** Lets [ear] hear every buffer that the real sink has taken. Nothing the ear does can stop the music. */
@OptIn(UnstableApi::class)
class SongEarSink(sink: AudioSink, private val ear: SongEar) : ForwardingAudioSink(sink) {
    /** Where the buffer began that the sink has not fully taken yet: it is offered again, moved on. */
    private var offeredFrom = NOTHING_OFFERED

    /** The renderer calls this whenever it is switched on: for each loaded song, but not for a seek. */
    override fun setPlayerId(playerId: PlayerId?) {
        super.setPlayerId(playerId)
        safely { ear.onNewStream() }
    }

    override fun setOutputStreamOffsetUs(outputStreamOffsetUs: Long) {
        super.setOutputStreamOffsetUs(outputStreamOffsetUs)
        safely { ear.onStreamOffset(outputStreamOffsetUs) }
    }

    override fun configure(inputFormat: Format, specifiedBufferSize: Int, outputChannels: IntArray?) {
        super.configure(inputFormat, specifiedBufferSize, outputChannels)
        safely {
            val isPcm = inputFormat.sampleMimeType == MimeTypes.AUDIO_RAW
            ear.onFormat(
                if (isPcm) inputFormat.pcmEncoding else C.ENCODING_INVALID,
                inputFormat.sampleRate,
                inputFormat.channelCount,
                inputFormat.encoderDelay
            )
        }
    }

    override fun handleBuffer(buffer: ByteBuffer, presentationTimeUs: Long, encodedAccessUnitCount: Int): Boolean {
        if (offeredFrom == NOTHING_OFFERED) offeredFrom = buffer.position()
        val taken = super.handleBuffer(buffer, presentationTimeUs, encodedAccessUnitCount)
        if (taken) {
            val start = offeredFrom
            offeredFrom = NOTHING_OFFERED
            safely { ear.hear(buffer, start, buffer.limit(), presentationTimeUs) }
        }
        return taken
    }

    override fun handleDiscontinuity() {
        super.handleDiscontinuity()
        safely { ear.onJump() }
    }

    override fun flush() {
        offeredFrom = NOTHING_OFFERED
        safely { ear.onJump() }
        super.flush()
    }

    override fun reset() {
        offeredFrom = NOTHING_OFFERED
        safely { ear.onNewStream() }
        super.reset()
    }

    private inline fun safely(listen: () -> Unit) {
        try {
            listen()
        } catch (_: Exception) {
        }
    }

    private companion object {
        const val NOTHING_OFFERED = -1
    }
}

/** The usual renderers, with [ear] listening to what goes into the audio sink. */
@OptIn(UnstableApi::class)
class SongEarRenderersFactory(context: Context, private val ear: SongEar) : DefaultRenderersFactory(context) {
    override fun buildAudioSink(
        context: Context,
        enableFloatOutput: Boolean,
        enableAudioTrackPlaybackParams: Boolean
    ): AudioSink? = super.buildAudioSink(context, enableFloatOutput, enableAudioTrackPlaybackParams)
        ?.let { SongEarSink(it, ear) }
}
