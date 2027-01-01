package com.cueform.audio

import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.ServiceInfo
import android.content.IntentFilter
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.audiofx.LoudnessEnhancer
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.Process
import android.util.Log
import android.view.KeyEvent
import androidx.annotation.OptIn
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.ForwardingPlayer
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.BaseDataSource
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.HttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.session.DefaultMediaNotificationProvider
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

private const val TAG = "CueformPlayback"
private const val YOUTUBE_CHUNK_BYTES = 2_097_152L
private const val LOUDNESS_TARGET_GAIN_MB = 400
private const val STREAM_MAX_AGE_MS = 30L * 60L * 1000L
private const val NETWORK_WAIT_TIMEOUT_MS = 60_000L
private val RETRY_DELAYS_MS = longArrayOf(1_000L, 2_000L, 4_000L, 8_000L, 15_000L)
private val EXPIRED_STREAM_HTTP_CODES = setOf(401, 403, 404, 410)
private const val RESUME_SAVE_INTERVAL_MS = 10_000L
// Media3 1.5.1 leaves the foreground at once on pause; this keeps the process alive for a Play press.
private const val PAUSE_GRACE_MS = 10L * 60L * 1000L
private const val IDLE_NOTIFICATION_WATCHDOG_MS = 60_000L
private const val FOCUS_RETRY_DELAY_MS = 1_000L
private const val FOCUS_RETRY_LIMIT = 10
private const val ANDROID_AUTO_PACKAGE = "com.google.android.projection.gearhead"

/**
 * Thread-safe store holding custom HTTP request headers for the active media stream.
 */
object StreamHeadersStore {
    private val headers = ConcurrentHashMap<String, String>()

    /** Replaces the active header map atomically relative to concurrent readers. */
    @Synchronized
    fun setHeaders(newHeaders: Map<String, String>?) {
        headers.clear()
        if (!newHeaders.isNullOrEmpty()) {
            headers.putAll(newHeaders)
        }
    }

    /** Returns an immutable snapshot of the current HTTP headers. */
    @Synchronized
    fun snapshot(): Map<String, String> = HashMap(headers)
}

/**
 * Shared playback state bridged between [PlaybackService] and [AudioPlugin].
 */
object PlaybackBridgeState {
    val audioSessionId = AtomicInteger(C.AUDIO_SESSION_ID_UNSET)
    val pendingAction = AtomicReference<String?>(null)
    val lastError = AtomicReference<String?>(null)
    val autoRetryCount = AtomicInteger(0)

    /** True once the app (and with it the Rust player) is running in this process. */
    val appAttached = AtomicBoolean(false)
    val normalizationEnabled = AtomicBoolean(false)
    val skipSilenceEnabled = AtomicBoolean(false)

    /**
     * Last user-requested volume. Kept outside the player so it can be re-applied whenever a new
     * ExoPlayer is created (service restart) and on every track change, which would otherwise
     * leave a fresh player at 1.0.
     */
    @Volatile
    var userVolume: Float = 1.0f
    @Volatile
    var lastMediaItem: MediaItem? = null
    @Volatile
    var lastPositionMs: Long = 0L

    /** Wall-clock time (ms) when [lastMediaItem]'s stream URL was loaded by loadAndPlay. */
    @Volatile
    var lastLoadedAtMs: Long = 0L

    /** True while the user wants audio playing (set by play/pause commands). Gates auto-retries. */
    val userWantsPlay = AtomicBoolean(false)

    /** True when the current stream URL is known to be stale and must be re-resolved before playing. */
    val reloadRequired = AtomicBoolean(false)

    /** Bumped whenever pending retries must be discarded (e.g. a new item was loaded). */
    val retryGeneration = AtomicInteger(0)

    @Volatile
    var pendingRetryRunnable: Runnable? = null

    val pauseOnMuteEnabled = AtomicBoolean(false)
    val resumeOnBluetoothEnabled = AtomicBoolean(false)
    val preferredAudioDeviceId = AtomicReference<String?>(null)
    val songEar = SongEar()

    @Volatile
    var activePlayer: ExoPlayer? = null
    private var loudnessEnhancer: LoudnessEnhancer? = null
    private val mainHandler = Handler(Looper.getMainLooper())

    /** Invalidates scheduled retries and removes any that are still queued on the main looper. */
    fun cancelPendingRetries() {
        retryGeneration.incrementAndGet()
        runOnMainLooper {
            pendingRetryRunnable?.let { mainHandler.removeCallbacks(it) }
            pendingRetryRunnable = null
        }
    }

    /** Updates silence skipping and applies it to the active [ExoPlayer] on the main looper. */
    @OptIn(UnstableApi::class)
    fun applySkipSilence(enabled: Boolean) {
        skipSilenceEnabled.set(enabled)
        runOnMainLooper {
            activePlayer?.skipSilenceEnabled = enabled
        }
    }

    /** Resolves and applies the preferred output [AudioDeviceInfo] (or system default) on the main looper. */
    fun applyPreferredDevice(context: Context, deviceId: String?) {
        val normalizedId = deviceId?.trim()?.takeIf { it.isNotEmpty() }
        preferredAudioDeviceId.set(normalizedId)
        val targetDevice = if (normalizedId == null) {
            null
        } else {
            val audioManager = context.getSystemService(AudioManager::class.java)
            audioManager?.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
                ?.firstOrNull { it.id.toString() == normalizedId }
        }
        if (normalizedId != null && targetDevice == null) {
            // Preferred device is gone (unplugged / disconnected): forget it so routing falls back
            // to the system default instead of retrying a stale id forever.
            Log.w(TAG, "Preferred audio device $normalizedId not found; clearing preference")
            preferredAudioDeviceId.set(null)
        }
        runOnMainLooper {
            activePlayer?.setPreferredAudioDevice(targetDevice)
        }
    }

    private fun runOnMainLooper(action: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            action()
        } else {
            mainHandler.post(action)
        }
    }

    /** Updates the active audio session ID and re-attaches [LoudnessEnhancer] if needed. */
    @Synchronized
    fun updateAudioSessionId(sessionId: Int) {
        audioSessionId.set(sessionId)
        try {
            loudnessEnhancer?.release()
        } catch (_: Exception) {
        }
        loudnessEnhancer = null

        if (sessionId != C.AUDIO_SESSION_ID_UNSET && sessionId > 0 && normalizationEnabled.get()) {
            try {
                val enhancer = LoudnessEnhancer(sessionId)
                enhancer.setTargetGain(LOUDNESS_TARGET_GAIN_MB)
                enhancer.enabled = true
                loudnessEnhancer = enhancer
            } catch (_: Exception) {
            }
        }
    }

    /** Enables or disables loudness normalization on the active audio session. */
    @Synchronized
    fun setNormalization(enabled: Boolean) {
        normalizationEnabled.set(enabled)
        if (enabled) {
            val sessionId = audioSessionId.get()
            if (sessionId != C.AUDIO_SESSION_ID_UNSET && sessionId > 0) {
                try {
                    val enhancer = loudnessEnhancer ?: LoudnessEnhancer(sessionId).also {
                        loudnessEnhancer = it
                    }
                    enhancer.setTargetGain(LOUDNESS_TARGET_GAIN_MB)
                    enhancer.enabled = true
                } catch (_: Exception) {
                }
            }
        } else {
            try {
                loudnessEnhancer?.enabled = false
            } catch (_: Exception) {
            }
        }
    }
}

/**
 * [BaseDataSource] wrapper that fetches `googlevideo.com` streams in 2 MiB `&range=`
 * chunks when `clen` is present and no `range=` parameter is already set, delegating
 * all other HTTP requests straight through to [upstream].
 */
@OptIn(UnstableApi::class)
private class YouTubeRangeDataSource(
    private val upstream: DefaultHttpDataSource
) : BaseDataSource(true) {

    private var isRangeMode = false
    private var opened = false
    private var isChunkOpen = false
    private var baseUri: Uri? = null
    private var clen: Long = 0L
    private var currentPos: Long = 0L
    private var endPos: Long = 0L
    private var chunkRemaining: Long = 0L
    private var chunkBytesRead: Long = 0L
    private var requestHeaders: Map<String, String> = emptyMap()

    override fun open(dataSpec: DataSpec): Long {
        isRangeMode = false
        isChunkOpen = false
        opened = false

        val uri = dataSpec.uri
        val host = uri.host?.lowercase().orEmpty()
        val parsedClen = uri.getQueryParameter("clen")?.toLongOrNull()
        val uriString = uri.toString()
        val hasRange = uriString.contains("&range=") || uriString.contains("?range=")

        if (!host.contains("googlevideo.com") || parsedClen == null || parsedClen <= 0L || hasRange) {
            transferInitializing(dataSpec)
            val length = upstream.open(dataSpec)
            opened = true
            transferStarted(dataSpec)
            return length
        }

        isRangeMode = true
        baseUri = uri
        clen = parsedClen
        currentPos = dataSpec.position.coerceAtLeast(0L)
        endPos = if (dataSpec.length != C.LENGTH_UNSET.toLong()) {
            minOf(clen, currentPos + dataSpec.length)
        } else {
            clen
        }
        requestHeaders = dataSpec.httpRequestHeaders

        transferInitializing(dataSpec)
        if (currentPos < endPos) {
            openNextChunk()
        }
        opened = true
        transferStarted(dataSpec)
        return (endPos - currentPos).coerceAtLeast(0L)
    }

    override fun read(buffer: ByteArray, offset: Int, readLength: Int): Int {
        if (!isRangeMode) {
            val bytesRead = upstream.read(buffer, offset, readLength)
            if (bytesRead > 0) {
                bytesTransferred(bytesRead)
            }
            return bytesRead
        }

        if (readLength == 0) {
            return 0
        }

        while (true) {
            if (currentPos >= endPos) {
                return C.RESULT_END_OF_INPUT
            }

            if (!isChunkOpen || chunkRemaining <= 0L) {
                openNextChunk()
            }

            val toRead = minOf(readLength.toLong(), chunkRemaining).toInt()
            val bytesRead = try {
                upstream.read(buffer, offset, toRead)
            } catch (e: IOException) {
                closeChunk()
                if (currentPos < endPos) {
                    openNextChunk()
                    val retryToRead = minOf(readLength.toLong(), chunkRemaining).toInt()
                    upstream.read(buffer, offset, retryToRead)
                } else {
                    throw e
                }
            }
            if (bytesRead == C.RESULT_END_OF_INPUT) {
                val readFromChunk = chunkBytesRead
                closeChunk()
                if (currentPos < endPos) {
                    if (readFromChunk > 0L) {
                        // Chunk ended early but delivered data: continue with the next chunk.
                        openNextChunk()
                        continue
                    }
                    // An empty chunk before the requested range was served. Throw so the player's
                    // error/retry path runs instead of silently ending the track.
                    throw IOException(
                        "Unexpected end of stream at $currentPos of $endPos (chunk bytes read: $readFromChunk)"
                    )
                }
                return C.RESULT_END_OF_INPUT
            }

            if (bytesRead > 0) {
                currentPos += bytesRead
                chunkRemaining -= bytesRead
                chunkBytesRead += bytesRead
                bytesTransferred(bytesRead)
                if (chunkRemaining <= 0L) {
                    closeChunk()
                }
            }
            return bytesRead
        }
    }

    override fun getUri(): Uri? {
        return if (isRangeMode) {
            upstream.uri ?: baseUri
        } else {
            upstream.uri
        }
    }

    override fun getResponseHeaders(): Map<String, List<String>> {
        return upstream.responseHeaders
    }

    override fun close() {
        try {
            if (isRangeMode) {
                closeChunk()
            } else {
                runCatching { upstream.close() }
            }
        } finally {
            baseUri = null
            requestHeaders = emptyMap()
            isRangeMode = false
            if (opened) {
                opened = false
                transferEnded()
            }
        }
    }

    private fun openNextChunk() {
        closeChunk()
        val uriStr = baseUri?.toString() ?: throw IOException("Missing base URI for chunked read")
        val chunkStart = currentPos
        val chunkEnd = minOf(chunkStart + YOUTUBE_CHUNK_BYTES - 1L, endPos - 1L)
        val separator = if (uriStr.contains("?")) "&" else "?"
        val chunkUri = Uri.parse("${uriStr}${separator}range=${chunkStart}-${chunkEnd}")
        val chunkSpec = DataSpec.Builder()
            .setUri(chunkUri)
            .setPosition(0L)
            .setLength(C.LENGTH_UNSET.toLong())
            .setHttpMethod(DataSpec.HTTP_METHOD_GET)
            .setHttpRequestHeaders(requestHeaders)
            .build()

        val retryDelaysMs = longArrayOf(250L, 700L)
        var lastException: IOException? = null
        for (attempt in 0..retryDelaysMs.size) {
            try {
                upstream.open(chunkSpec)
                chunkRemaining = (chunkEnd - chunkStart) + 1L
                chunkBytesRead = 0L
                isChunkOpen = true
                return
            } catch (e: IOException) {
                isChunkOpen = false
                chunkRemaining = 0L
                chunkBytesRead = 0L
                runCatching { upstream.close() }
                lastException = e
                if (attempt < retryDelaysMs.size) {
                    try {
                        Thread.sleep(retryDelaysMs[attempt])
                    } catch (_: InterruptedException) {
                        Thread.currentThread().interrupt()
                        throw e
                    }
                }
            }
        }
        throw lastException ?: IOException("Failed to open chunk")
    }

    private fun closeChunk() {
        if (isChunkOpen) {
            isChunkOpen = false
            chunkRemaining = 0L
            chunkBytesRead = 0L
            runCatching { upstream.close() }
        }
    }
}

/**
 * [DataSource.Factory] that applies the latest [StreamHeadersStore] headers and wraps HTTP
 * streams with [YouTubeRangeDataSource] while supporting local URIs via [DefaultDataSource].
 */
@OptIn(UnstableApi::class)
private class HeaderAwareDataSourceFactory(
    private val context: Context
) : DataSource.Factory {
    override fun createDataSource(): DataSource {
        val currentHeaders = StreamHeadersStore.snapshot()
        var userAgent: String? = null
        val requestProperties = LinkedHashMap<String, String>(currentHeaders.size)

        for ((key, value) in currentHeaders) {
            if (key.equals("User-Agent", ignoreCase = true)) {
                userAgent = value
            } else {
                requestProperties[key] = value
            }
        }

        val httpFactory = DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(15_000)
            .setReadTimeoutMs(20_000)
            .setUserAgent(userAgent)
            .setDefaultRequestProperties(requestProperties)

        val rangeAwareHttpFactory = DataSource.Factory {
            YouTubeRangeDataSource(httpFactory.createDataSource())
        }

        return DefaultDataSource.Factory(context, rangeAwareHttpFactory).createDataSource()
    }
}

/**
 * Background Media3 [MediaSessionService] hosting [ExoPlayer] and exposing a [MediaSession]
 * for lock-screen, notification, and Bluetooth media controls.
 */
class PlaybackService : MediaSessionService() {
    private var mediaSession: MediaSession? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private var audioManager: AudioManager? = null
    private var audioDeviceCallback: AudioDeviceCallback? = null
    private var volumeReceiver: BroadcastReceiver? = null
    private var transitionWakeLock: PowerManager.WakeLock? = null
    @Volatile
    private var isServiceDestroyed = false
    private var exoPlayer: ExoPlayer? = null
    private var networkWaitCallback: ConnectivityManager.NetworkCallback? = null
    private var networkWaitResume: Runnable? = null
    private var pauseGraceRunnable: Runnable? = null
    /** Whether the service was in the foreground when the current pause began. */
    private var pauseGraceForeground = false
    private var idleWatchdogRunnable: Runnable? = null
    /** Whether the last notification update asked to run in the foreground. */
    private var inForeground = false
    /** Set while our own play() runs, so an audio focus refusal it causes is not a user pause. */
    private var requestingFocus = false

    private val resumeSaveTick = object : Runnable {
        override fun run() {
            saveResumeState()
            if (exoPlayer?.isPlaying == true) {
                mainHandler.postDelayed(this, RESUME_SAVE_INTERVAL_MS)
            }
        }
    }

    /** Writes what is loaded to disk, for a Play press after the process has been killed. */
    private fun saveResumeState() {
        val p = exoPlayer ?: return
        if (p.mediaItemCount == 0) return
        val item = p.currentMediaItem ?: return
        val position = if (p.playbackState == Player.STATE_ENDED) 0L else p.currentPosition
        ResumeStore.save(this, item, position.coerceAtLeast(0L), PlaybackBridgeState.userVolume)
    }

    /** In a fresh process, brings back the last downloaded song. Streams need the app. */
    private fun restoreResumeState() {
        if (PlaybackBridgeState.lastMediaItem != null) return
        val saved = ResumeStore.load(this) ?: return
        val item = saved.item ?: return
        PlaybackBridgeState.lastMediaItem = item
        PlaybackBridgeState.lastPositionMs = saved.positionMs
        if (!PlaybackBridgeState.appAttached.get()) {
            PlaybackBridgeState.userVolume = saved.volume
        }
    }

    /**
     * The service is exported so the system can reach it. Our own app gets everything; the system,
     * Bluetooth, Android Auto and apps the user allowed to control media get the transport
     * controls; any other app is turned away.
     */
    @OptIn(UnstableApi::class)
    private fun isAllowedController(controller: MediaSession.ControllerInfo): Boolean {
        val uid = controller.uid
        val legacy =
            controller.controllerVersion == MediaSession.ControllerInfo.LEGACY_CONTROLLER_VERSION
        // Before Android 9 the platform does not say who pressed a lock screen or headset button.
        if (uid < 0) return legacy
        if (uid % 100_000 < Process.FIRST_APPLICATION_UID) return true
        // A platform-session caller we cannot even see already holds the session token; apps that
        // bind to the service are always visible to us.
        val packages = packageManager.getPackagesForUid(uid) ?: return legacy || controller.isTrusted
        // The package name is the caller's own claim, so it must belong to the calling uid.
        if (controller.packageName !in packages) return false
        if (controller.isTrusted || controller.packageName == ANDROID_AUTO_PACKAGE) return true
        return runCatching {
            val info = packageManager.getApplicationInfo(controller.packageName, 0)
            info.flags and ApplicationInfo.FLAG_SYSTEM != 0
        }.getOrDefault(false)
    }

    /**
     * Schedules the next in-place retry after [RETRY_DELAYS_MS] [attempt], tagged with the current
     * retry generation so a later loadAndPlay silently invalidates it.
     */
    private fun scheduleRetry(attempt: Int) {
        val generation = PlaybackBridgeState.retryGeneration.get()
        val delayMs = RETRY_DELAYS_MS[attempt.coerceIn(0, RETRY_DELAYS_MS.size - 1)]
        val runnable = Runnable {
            PlaybackBridgeState.pendingRetryRunnable = null
            if (!isRetryCurrent(generation)) return@Runnable
            if (isNetworkAvailable()) {
                attemptRetry(generation)
            } else {
                waitForNetworkThenRetry(generation)
            }
        }
        PlaybackBridgeState.pendingRetryRunnable = runnable
        mainHandler.postDelayed(runnable, delayMs)
    }

    private fun isRetryCurrent(generation: Int): Boolean {
        return !isServiceDestroyed &&
            generation == PlaybackBridgeState.retryGeneration.get() &&
            PlaybackBridgeState.userWantsPlay.get()
    }

    private fun attemptRetry(generation: Int) {
        if (!isRetryCurrent(generation)) return
        val p = exoPlayer ?: return
        runCatching {
            val pos = p.currentPosition.coerceAtLeast(0L)
            p.seekTo(pos)
            p.prepare()
            p.playWhenReady = true
        }.onFailure { err ->
            Log.w(TAG, "Stream retry failed: ${err.message}")
        }
    }

    private fun isNetworkAvailable(): Boolean {
        val cm = getSystemService(ConnectivityManager::class.java) ?: return true
        return runCatching {
            val active = cm.activeNetwork ?: return@runCatching false
            cm.getNetworkCapabilities(active)
                ?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
        }.getOrDefault(true)
    }

    /** Waits for an INTERNET-capable network (max [NETWORK_WAIT_TIMEOUT_MS]) and then retries. */
    private fun waitForNetworkThenRetry(generation: Int) {
        val cm = getSystemService(ConnectivityManager::class.java)
        if (cm == null) {
            attemptRetry(generation)
            return
        }
        cancelNetworkWait()
        val resumed = AtomicBoolean(false)
        val resume = Runnable {
            if (resumed.compareAndSet(false, true)) {
                cancelNetworkWait()
                attemptRetry(generation)
            }
        }
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                mainHandler.post(resume)
            }
        }
        networkWaitCallback = callback
        networkWaitResume = resume
        mainHandler.postDelayed(resume, NETWORK_WAIT_TIMEOUT_MS)
        val request = NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build()
        runCatching { cm.registerNetworkCallback(request, callback) }
            .onFailure { err ->
                Log.w(TAG, "Network callback unavailable, retrying without waiting: ${err.message}")
                mainHandler.post(resume)
            }
    }

    private fun cancelNetworkWait() {
        networkWaitResume?.let { mainHandler.removeCallbacks(it) }
        networkWaitResume = null
        networkWaitCallback?.let { callback ->
            runCatching {
                getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(callback)
            }
        }
        networkWaitCallback = null
    }

    /** Saves position and item so a reload can resume; leaves the player's queue untouched. */
    private fun saveResumePoint() {
        val p = exoPlayer ?: return
        if (p.mediaItemCount > 0) {
            PlaybackBridgeState.lastPositionMs = p.currentPosition.coerceAtLeast(0L)
            p.currentMediaItem?.let { PlaybackBridgeState.lastMediaItem = it }
        }
    }

    /** Asks Rust to re-resolve a fresh stream URL (pendingAction "reload") and reports why. */
    private fun requestReload(message: String) {
        saveResumePoint()
        PlaybackBridgeState.lastError.set(message)
        PlaybackBridgeState.reloadRequired.set(true)
        PlaybackBridgeState.pendingAction.set("reload")
        acquireTransitionWakeLock()
    }

    /**
     * Records that the stream needs a reload without signalling Rust. Used while the user is paused,
     * so a stale error never auto-starts playback; the next play() performs the reload.
     */
    private fun markReloadRequiredSilently() {
        saveResumePoint()
        PlaybackBridgeState.reloadRequired.set(true)
    }

    private fun isStreamStale(item: MediaItem?): Boolean {
        if (item == null) return false
        if (item.localConfiguration?.uri?.scheme == "file") return false
        return System.currentTimeMillis() - PlaybackBridgeState.lastLoadedAtMs > STREAM_MAX_AGE_MS
    }

    /** Walks the cause chain and returns the HTTP status of the first InvalidResponseCodeException. */
    private fun findHttpStatusCode(error: Throwable): Int? {
        var current: Throwable? = error
        var depth = 0
        while (current != null && depth < 8) {
            if (current is HttpDataSource.InvalidResponseCodeException) {
                return current.responseCode
            }
            val next = current.cause
            if (next === current) break
            current = next
            depth++
        }
        return null
    }

    private fun playWhenReadyReasonName(reason: Int): String {
        return when (reason) {
            Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST -> "USER_REQUEST"
            Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS -> "AUDIO_FOCUS_LOSS"
            Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_BECOMING_NOISY -> "AUDIO_BECOMING_NOISY"
            Player.PLAY_WHEN_READY_CHANGE_REASON_REMOTE -> "REMOTE"
            Player.PLAY_WHEN_READY_CHANGE_REASON_END_OF_MEDIA_ITEM -> "END_OF_MEDIA_ITEM"
            else -> "UNKNOWN($reason)"
        }
    }

    /**
     * Single play entry point shared by the ForwardingPlayer, Bluetooth auto-resume and session
     * resumption. Never replays an old stream URL: if it is stale, errored or idle, it requests a
     * fresh URL from Rust instead.
     */
    private fun handlePlayOrRecover(p: ExoPlayer) {
        val cachedItem = PlaybackBridgeState.lastMediaItem
        val isLocal = cachedItem?.localConfiguration?.uri?.scheme == "file"
        val onHold = p.playWhenReady &&
            p.playbackSuppressionReason == Player.PLAYBACK_SUPPRESSION_REASON_TRANSIENT_AUDIO_FOCUS_LOSS
        val action = decidePlayPress(
            hasItem = p.mediaItemCount > 0,
            isLocal = isLocal,
            reloadRequired = PlaybackBridgeState.reloadRequired.get(),
            isIdle = p.playbackState == Player.STATE_IDLE,
            onHold = onHold,
            inCall = (audioManager?.mode ?: AudioManager.MODE_NORMAL) != AudioManager.MODE_NORMAL,
        )

        when (action) {
            PlayPressAction.WAIT -> return
            PlayPressAction.RELOAD_ONLY -> {
                cancelRetriesForReload()
                PlaybackBridgeState.reloadRequired.set(true)
                PlaybackBridgeState.pendingAction.set("reload")
                acquireTransitionWakeLock()
            }
            PlayPressAction.PLAY, PlayPressAction.PLAY_AND_RELOAD -> {
                val reload = action == PlayPressAction.PLAY_AND_RELOAD
                if (reload) {
                    // Play first so the service goes foreground with audio focus; Rust swaps the URL after.
                    PlaybackBridgeState.lastPositionMs = p.currentPosition.coerceAtLeast(0L)
                    cancelRetriesForReload()
                    PlaybackBridgeState.reloadRequired.set(true)
                }
                PlaybackBridgeState.autoRetryCount.set(0)
                // prepare() with playWhenReady already true requests audio focus too, so cover it.
                val wasRequestingFocus = requestingFocus
                requestingFocus = true
                try {
                    goForegroundForPlay()
                    if (p.playbackState == Player.STATE_IDLE) {
                        p.seekTo(p.currentPosition.coerceAtLeast(0L))
                        p.prepare()
                    } else if (p.playbackState == Player.STATE_ENDED) {
                        p.seekTo(0L)
                    }
                    playWithFocusRetry(p)
                } finally {
                    requestingFocus = wasRequestingFocus
                }
                if (reload) {
                    PlaybackBridgeState.pendingAction.set("reload")
                    acquireTransitionWakeLock()
                }
            }
        }
    }

    /**
     * Android 15 and newer refuse audio focus to an app that is neither on screen nor running a
     * foreground service, and Media3 only goes foreground once playback has started. So a Play press
     * after the pause grace ran out was refused until the app was opened. Go foreground first, with
     * the media notification that is already showing.
     */
    @OptIn(UnstableApi::class)
    private fun goForegroundForPlay() {
        val shown = getSystemService(NotificationManager::class.java)
            ?.activeNotifications
            ?.firstOrNull { it.id == DefaultMediaNotificationProvider.DEFAULT_NOTIFICATION_ID }
            ?: return
        runCatching {
            ContextCompat.startForegroundService(this, Intent(this, PlaybackService::class.java))
            ServiceCompat.startForeground(
                this,
                shown.id,
                shown.notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
            )
            inForeground = true
        }.onFailure { err ->
            Log.w(TAG, "Could not go foreground for Play: ${err.message}")
        }
    }

    /**
     * Calls play() and, if audio focus is refused (common right after a call), retries once a second
     * while the user still wants audio. Retries are cancelled like other retries (pause, stop, new item).
     */
    private fun playWithFocusRetry(p: ExoPlayer, attempt: Int = 0) {
        val generation = PlaybackBridgeState.retryGeneration.get()
        val wasRequestingFocus = requestingFocus
        requestingFocus = true
        try {
            p.play()
        } finally {
            requestingFocus = wasRequestingFocus
        }
        if (p.playWhenReady) return
        if (attempt >= FOCUS_RETRY_LIMIT) {
            // The last retry was refused too: the player is really paused now, so stop auto-retrying.
            PlaybackBridgeState.userWantsPlay.set(false)
            // Nothing will play, so let the foreground go after the usual grace.
            startPauseGrace(p)
            return
        }
        val runnable = Runnable {
            PlaybackBridgeState.pendingRetryRunnable = null
            if (isRetryCurrent(generation)) playWithFocusRetry(p, attempt + 1)
        }
        PlaybackBridgeState.pendingRetryRunnable = runnable
        mainHandler.postDelayed(runnable, FOCUS_RETRY_DELAY_MS)
    }

    /**
     * Keeps the service in the foreground for a while after a pause, so a Play press from the
     * notification still reaches a live process (e.g. after a call).
     */
    private fun startPauseGrace(p: ExoPlayer) {
        val session = mediaSession ?: return
        val loaded = p.playbackState == Player.STATE_READY || p.playbackState == Player.STATE_BUFFERING
        if (p.mediaItemCount == 0 || !loaded) return
        endPauseGrace()
        pauseGraceForeground = inForeground
        val expiry = Runnable {
            pauseGraceRunnable = null
            onUpdateNotification(session, false)
        }
        pauseGraceRunnable = expiry
        mainHandler.postDelayed(expiry, PAUSE_GRACE_MS)
    }

    private fun endPauseGrace() {
        pauseGraceRunnable?.let { mainHandler.removeCallbacks(it) }
        pauseGraceRunnable = null
    }

    private fun cancelIdleWatchdog() {
        idleWatchdogRunnable?.let { mainHandler.removeCallbacks(it) }
        idleWatchdogRunnable = null
    }

    private fun cancelRetriesForReload() {
        PlaybackBridgeState.cancelPendingRetries()
        cancelNetworkWait()
    }

    private fun acquireTransitionWakeLock() {
        val powerManager = getSystemService(PowerManager::class.java) ?: return
        val lock = transitionWakeLock ?: powerManager.newWakeLock(
            PowerManager.PARTIAL_WAKE_LOCK,
            "Cueform:TransitionWakeLock"
        ).apply {
            setReferenceCounted(false)
            transitionWakeLock = this
        }
        runCatching { lock.acquire(15_000L) }
    }

    private fun releaseTransitionWakeLock() {
        runCatching {
            transitionWakeLock?.let { lock ->
                if (lock.isHeld) {
                    lock.release()
                }
            }
        }
    }

    @OptIn(UnstableApi::class)
    override fun onCreate() {
        super.onCreate()
        isServiceDestroyed = false

        val audioAttributes = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build()

        val dataSourceFactory = HeaderAwareDataSourceFactory(applicationContext)
        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(30_000, 120_000, 250, 1_500)
            .build()

        restoreResumeState()

        val player = ExoPlayer.Builder(this, SongEarRenderersFactory(this, PlaybackBridgeState.songEar))
            .setAudioAttributes(audioAttributes, true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .setLoadControl(loadControl)
            .setMediaSourceFactory(DefaultMediaSourceFactory(dataSourceFactory))
            .build()

        PlaybackBridgeState.activePlayer = player
        exoPlayer = player
        player.skipSilenceEnabled = PlaybackBridgeState.skipSilenceEnabled.get()
        player.volume = PlaybackBridgeState.userVolume
        PlaybackBridgeState.preferredAudioDeviceId.get()?.let { preferredId ->
            PlaybackBridgeState.applyPreferredDevice(applicationContext, preferredId)
        }
        PlaybackBridgeState.updateAudioSessionId(player.audioSessionId)

        val manager = getSystemService(AudioManager::class.java)
        audioManager = manager

        val deviceCallback = object : AudioDeviceCallback() {
            override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>) {
                val hasBluetoothOutput = addedDevices.any { device ->
                    device.isSink && isBluetoothAudioDevice(device.type)
                }
                if (hasBluetoothOutput && PlaybackBridgeState.resumeOnBluetoothEnabled.get()) {
                    mainHandler.post {
                        if (!isServiceDestroyed &&
                            player.mediaItemCount > 0 &&
                            !player.isPlaying &&
                            player.playerError == null &&
                            !PlaybackBridgeState.reloadRequired.get()
                        ) {
                            PlaybackBridgeState.userWantsPlay.set(true)
                            handlePlayOrRecover(player)
                        }
                    }
                }
                val preferredId = PlaybackBridgeState.preferredAudioDeviceId.get()
                if (preferredId != null) {
                    PlaybackBridgeState.applyPreferredDevice(applicationContext, preferredId)
                }
            }
        }
        audioDeviceCallback = deviceCallback
        manager?.registerAudioDeviceCallback(deviceCallback, mainHandler)

        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                if (intent?.action != "android.media.VOLUME_CHANGED_ACTION") return
                val streamType = intent.getIntExtra(
                    "android.media.EXTRA_VOLUME_STREAM_TYPE",
                    AudioManager.STREAM_MUSIC
                )
                if (streamType != AudioManager.STREAM_MUSIC) return
                val currentManager = audioManager ?: return
                if (PlaybackBridgeState.pauseOnMuteEnabled.get() &&
                    currentManager.getStreamVolume(AudioManager.STREAM_MUSIC) == 0
                ) {
                    mainHandler.post {
                        if (!isServiceDestroyed && player.isPlaying) {
                            // The person muted the phone: a retry after a stream error must not start it again.
                            PlaybackBridgeState.userWantsPlay.set(false)
                            player.pause()
                        }
                    }
                }
            }
        }
        volumeReceiver = receiver
        ContextCompat.registerReceiver(
            this,
            receiver,
            IntentFilter("android.media.VOLUME_CHANGED_ACTION"),
            ContextCompat.RECEIVER_NOT_EXPORTED
        )

        player.addListener(object : Player.Listener {
            override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
                if (player.volume != PlaybackBridgeState.userVolume) {
                    player.volume = PlaybackBridgeState.userVolume
                }
                // The queue was cleared: a later Play press must not bring the song back.
                if (mediaItem == null && player.mediaItemCount == 0) {
                    ResumeStore.clear(this@PlaybackService)
                } else {
                    saveResumeState()
                }
                val activeItem = mediaItem ?: player.currentMediaItem
                if (activeItem != null) {
                    PlaybackBridgeState.lastMediaItem = activeItem
                    PlaybackBridgeState.lastPositionMs = player.currentPosition.coerceAtLeast(0L)
                }
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                Log.i(TAG, "isPlaying changed: $isPlaying, state=${player.playbackState}")
                mainHandler.removeCallbacks(resumeSaveTick)
                resumeSaveTick.run()
                if (player.mediaItemCount > 0) {
                    PlaybackBridgeState.lastPositionMs = player.currentPosition.coerceAtLeast(0L)
                    player.currentMediaItem?.let { PlaybackBridgeState.lastMediaItem = it }
                }
            }

            override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
                Log.i(
                    TAG,
                    "playWhenReady changed: $playWhenReady, reason=${playWhenReadyReasonName(reason)}"
                )
                // Headphones unplugged or focus taken for good: the user effectively paused, so do
                // not auto-retry into playback. Our own refused play() is not a pause.
                if (!playWhenReady && !requestingFocus &&
                    (reason == Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_BECOMING_NOISY ||
                        reason == Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS)
                ) {
                    PlaybackBridgeState.userWantsPlay.set(false)
                }
                if (playWhenReady) {
                    endPauseGrace()
                } else {
                    // Also while focus is refused for our own play(): the service must stay foreground.
                    startPauseGrace(player)
                }
            }

            override fun onPositionDiscontinuity(
                oldPosition: Player.PositionInfo,
                newPosition: Player.PositionInfo,
                reason: Int
            ) {
                saveResumeState()
            }

            @OptIn(UnstableApi::class)
            override fun onPlayerError(error: PlaybackException) {
                Log.e(TAG, "ExoPlayer error: ${error.errorCodeName} - ${error.message}", error)
                if (!PlaybackBridgeState.userWantsPlay.get()) {
                    // Paused: never start playback from an error. Remember that the URL is stale and
                    // let the next play() request a fresh one.
                    markReloadRequiredSilently()
                    return
                }

                val httpStatus = findHttpStatusCode(error)
                if (httpStatus != null && httpStatus in EXPIRED_STREAM_HTTP_CODES) {
                    // Signed googlevideo URL expired: retrying the same URL can never succeed.
                    Log.w(TAG, "Stream URL expired (HTTP $httpStatus); requesting a fresh URL")
                    cancelRetriesForReload()
                    requestReload("stream expired (HTTP $httpStatus)")
                    return
                }

                val attempt = PlaybackBridgeState.autoRetryCount.getAndIncrement()
                if (attempt < RETRY_DELAYS_MS.size) {
                    acquireTransitionWakeLock()
                    scheduleRetry(attempt)
                } else {
                    // Retries exhausted: keep position and item, let Rust reload with a fresh URL.
                    cancelRetriesForReload()
                    requestReload(error.message ?: error.errorCodeName)
                }
            }

            override fun onPlaybackStateChanged(playbackState: Int) {
                Log.i(TAG, "Playback state changed: $playbackState, isPlaying=${player.isPlaying}")
                if (player.volume != PlaybackBridgeState.userVolume) {
                    player.volume = PlaybackBridgeState.userVolume
                }
                if (player.mediaItemCount > 0) {
                    PlaybackBridgeState.lastPositionMs = player.currentPosition.coerceAtLeast(0L)
                    player.currentMediaItem?.let { PlaybackBridgeState.lastMediaItem = it }
                }
                if (playbackState == Player.STATE_READY) {
                    PlaybackBridgeState.autoRetryCount.set(0)
                    PlaybackBridgeState.lastError.set(null)
                    PlaybackBridgeState.reloadRequired.set(false)
                    // The URL works after all, so a reload Rust has not taken yet is not needed.
                    PlaybackBridgeState.pendingAction.compareAndSet("reload", null)
                    releaseTransitionWakeLock()
                } else if (playbackState == Player.STATE_ENDED) {
                    acquireTransitionWakeLock()
                }
            }

            override fun onAudioSessionIdChanged(audioSessionId: Int) {
                PlaybackBridgeState.updateAudioSessionId(audioSessionId)
            }
        })

        val forwardingPlayer = object : ForwardingPlayer(player) {
            override fun getAvailableCommands(): Player.Commands {
                return super.getAvailableCommands()
                    .buildUpon()
                    .addAll(
                        Player.COMMAND_PLAY_PAUSE,
                        Player.COMMAND_SEEK_TO_NEXT,
                        Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM,
                        Player.COMMAND_SEEK_TO_PREVIOUS,
                        Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM
                    )
                    .build()
            }

            override fun isCommandAvailable(command: Int): Boolean {
                return when (command) {
                    Player.COMMAND_PLAY_PAUSE,
                    Player.COMMAND_SEEK_TO_NEXT,
                    Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM,
                    Player.COMMAND_SEEK_TO_PREVIOUS,
                    Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM -> true
                    else -> super.isCommandAvailable(command)
                }
            }

            override fun play() {
                PlaybackBridgeState.userWantsPlay.set(true)
                handlePlayOrRecover(player)
            }

            override fun pause() {
                PlaybackBridgeState.userWantsPlay.set(false)
                super.pause()
            }

            override fun stop() {
                // A stopped player must not be revived by the error-retry path.
                PlaybackBridgeState.userWantsPlay.set(false)
                super.stop()
            }

            override fun setPlayWhenReady(playWhenReady: Boolean) {
                if (playWhenReady) {
                    PlaybackBridgeState.userWantsPlay.set(true)
                    handlePlayOrRecover(player)
                } else {
                    PlaybackBridgeState.userWantsPlay.set(false)
                    super.setPlayWhenReady(false)
                }
            }

            override fun seekToNext() {
                acquireTransitionWakeLock()
                PlaybackBridgeState.pendingAction.set("next")
            }

            override fun seekToNextMediaItem() {
                acquireTransitionWakeLock()
                PlaybackBridgeState.pendingAction.set("next")
            }

            override fun seekToPrevious() {
                acquireTransitionWakeLock()
                PlaybackBridgeState.pendingAction.set("prev")
            }

            override fun seekToPreviousMediaItem() {
                acquireTransitionWakeLock()
                PlaybackBridgeState.pendingAction.set("prev")
            }
        }

        val smallIconRes = resources.getIdentifier("ic_stat_cueform", "drawable", packageName)
        if (smallIconRes != 0) {
            val notificationProvider = DefaultMediaNotificationProvider.Builder(this).build()
            notificationProvider.setSmallIcon(smallIconRes)
            setMediaNotificationProvider(notificationProvider)
        }

        val sessionBuilder = MediaSession.Builder(this, forwardingPlayer)
        sessionBuilder.setCallback(object : MediaSession.Callback {
            @Suppress("DEPRECATION") // Intent.getParcelableExtra(String) is the overload that works on minSdk 24.
            @OptIn(UnstableApi::class)
            override fun onMediaButtonEvent(
                session: MediaSession,
                controllerInfo: MediaSession.ControllerInfo,
                intent: Intent
            ): Boolean {
                // While a call holds focus, playWhenReady stays true, so the default toggle would pause
                // when the notification shows Play. Turn that press into a play request instead.
                val keyCode = intent.getParcelableExtra<KeyEvent>(Intent.EXTRA_KEY_EVENT)?.keyCode
                if (keyCode == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE &&
                    session.isMediaNotificationController(controllerInfo) &&
                    player.playWhenReady &&
                    player.playbackSuppressionReason != Player.PLAYBACK_SUPPRESSION_REASON_NONE
                ) {
                    forwardingPlayer.play()
                    return true
                }
                return super.onMediaButtonEvent(session, controllerInfo, intent)
            }

            override fun onConnect(
                session: MediaSession,
                controller: MediaSession.ControllerInfo
            ): MediaSession.ConnectionResult {
                val result = super.onConnect(session, controller)
                if (controller.uid == Process.myUid()) return result
                if (!isAllowedController(controller)) {
                    Log.w(TAG, "Rejected media controller ${controller.packageName}")
                    return MediaSession.ConnectionResult.reject()
                }
                // Outside apps may control playback, not choose what gets loaded.
                return MediaSession.ConnectionResult.accept(
                    result.availableSessionCommands,
                    result.availablePlayerCommands.buildUpon()
                        .removeAll(Player.COMMAND_SET_MEDIA_ITEM, Player.COMMAND_CHANGE_MEDIA_ITEMS)
                        .build()
                )
            }

            @OptIn(UnstableApi::class)
            override fun onPlaybackResumption(
                mediaSession: MediaSession,
                controller: MediaSession.ControllerInfo
            ): ListenableFuture<MediaSession.MediaItemsWithStartPosition> {
                val item = PlaybackBridgeState.lastMediaItem
                if (item != null && (isStreamStale(item) || PlaybackBridgeState.reloadRequired.get())) {
                    // Do not replay an expired URL: hand off to Rust to resolve a fresh one.
                    PlaybackBridgeState.reloadRequired.set(true)
                    PlaybackBridgeState.pendingAction.set("reload")
                    return Futures.immediateFuture(
                        MediaSession.MediaItemsWithStartPosition(emptyList(), 0, C.TIME_UNSET)
                    )
                }
                if (item != null) {
                    val pos = PlaybackBridgeState.lastPositionMs.coerceAtLeast(0L)
                    return Futures.immediateFuture(
                        MediaSession.MediaItemsWithStartPosition(listOf(item), 0, pos)
                    )
                }
                return super.onPlaybackResumption(mediaSession, controller)
            }
        })
        val launchIntent = packageManager.getLaunchIntentForPackage(packageName)
        if (launchIntent != null) {
            val launchPendingIntent = PendingIntent.getActivity(
                this,
                0,
                launchIntent,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )
            sessionBuilder.setSessionActivity(launchPendingIntent)
        }
        mediaSession = sessionBuilder.build()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        super.onStartCommand(intent, flags, startId)
        return START_STICKY
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? {
        return mediaSession
    }

    override fun onUpdateNotification(session: MediaSession, startInForegroundRequired: Boolean) {
        val p = exoPlayer
        if (p == null || p.mediaItemCount == 0) {
            // Nothing left to show: Media3 must remove the notification and leave the foreground.
            endPauseGrace()
            cancelIdleWatchdog()
            super.onUpdateNotification(session, startInForegroundRequired)
            inForeground = false
            return
        }
        if (p.playbackState == Player.STATE_IDLE) {
            // A failed stream. Removing the notification now would drop the Play button while a
            // retry or reload is pending, and the Play press needs that process alive.
            endPauseGrace()
            if (PlaybackBridgeState.userWantsPlay.get()) {
                if (idleWatchdogRunnable == null) {
                    // Bounded: if nothing recovers in time, only leave the foreground. The notification
                    // stays (with its Play button); calling super here would remove it.
                    val watchdog = Runnable {
                        idleWatchdogRunnable = null
                        if (exoPlayer?.playbackState == Player.STATE_IDLE) {
                            stopForeground(Service.STOP_FOREGROUND_DETACH)
                            inForeground = false
                        }
                    }
                    idleWatchdogRunnable = watchdog
                    mainHandler.postDelayed(watchdog, IDLE_NOTIFICATION_WATCHDOG_MS)
                }
                return
            }
            cancelIdleWatchdog()
            // Not wanted: keep the notification for a later Play press but release the foreground.
            stopForeground(Service.STOP_FOREGROUND_DETACH)
            inForeground = false
            return
        }
        cancelIdleWatchdog()
        val inGrace = pauseGraceRunnable != null
        val foreground = startInForegroundRequired || (inGrace && pauseGraceForeground)
        super.onUpdateNotification(session, foreground)
        inForeground = foreground
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        val player = mediaSession?.player
        if (player == null ||
            (!player.playWhenReady && !player.isPlaying) ||
            (player.mediaItemCount == 0 && PlaybackBridgeState.lastMediaItem == null)
        ) {
            stopSelf()
        }
    }

    private fun isBluetoothAudioDevice(type: Int): Boolean {
        if (type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) {
            return true
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            if (type == AudioDeviceInfo.TYPE_BLE_HEADSET || type == AudioDeviceInfo.TYPE_BLE_SPEAKER) {
                return true
            }
        }
        return false
    }

    override fun onDestroy() {
        isServiceDestroyed = true
        mainHandler.removeCallbacksAndMessages(null)
        PlaybackBridgeState.cancelPendingRetries()
        cancelNetworkWait()
        exoPlayer = null
        releaseTransitionWakeLock()
        transitionWakeLock = null
        audioDeviceCallback?.let { callback ->
            runCatching { audioManager?.unregisterAudioDeviceCallback(callback) }
            audioDeviceCallback = null
        }
        volumeReceiver?.let { receiver ->
            runCatching { unregisterReceiver(receiver) }
            volumeReceiver = null
        }
        audioManager = null
        PlaybackBridgeState.activePlayer = null
        PlaybackBridgeState.updateAudioSessionId(C.AUDIO_SESSION_ID_UNSET)
        mediaSession?.run {
            player.release()
            release()
            mediaSession = null
        }
        super.onDestroy()
    }
}
