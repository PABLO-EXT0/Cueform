package com.cueform.audio

import android.Manifest
import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.MediaMetadataRetriever
import android.media.audiofx.AudioEffect
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.DocumentsContract
import android.provider.Settings
import android.util.Base64
import android.util.Log
import android.webkit.CookieManager
import android.webkit.WebView
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import androidx.activity.result.ActivityResult
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.google.common.util.concurrent.ListenableFuture
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import java.text.Normalizer
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.Callable
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.locks.ReentrantReadWriteLock

@InvokeArg
internal class TransferArgs { var writing: Boolean = false }

@InvokeArg
internal class LoadTrackArgs {
    var url: String? = null
    var title: String? = null
    var artist: String? = null
    var album: String? = null
    var artworkUrl: String? = null
    var mimeType: String? = null
    var headers: Map<String, String>? = null
}

@InvokeArg
internal class GetPositionArgs {
    var peek: Boolean = false
}

@InvokeArg
internal class HeardFramesArgs {
    var after: Long = 0L
}

@InvokeArg
internal class SeekArgs {
    var positionMs: Long = 0L
}

@InvokeArg
internal class VolumeArgs {
    var volume: Float = 1.0f
}

@InvokeArg
internal class SpeedArgs {
    var speed: Float = 1.0f
}

@InvokeArg
internal class NormalizationArgs {
    var enabled: Boolean = false
}

@InvokeArg
internal class BooleanToggleArgs {
    var enabled: Boolean = false
}

@InvokeArg
internal class AudioDeviceArgs {
    var deviceId: String? = null
}

@InvokeArg
internal class YtDlpResolveArgs {
    var url: String? = null
    var cookie: String? = null
    var priority: String? = null
}

@InvokeArg
internal class DownloadNotificationArgs {
    var activeCount: Int = 0
    var completedCount: Int = 0
    var failedCount: Int = 0
    var pausedCount: Int = 0
    var progressPercent: Int = 0
    var currentTitle: String? = null
    var dismiss: Boolean = false
}

@InvokeArg
internal class ImportLocalFolderArgs {
    var downloadsDir: String? = null
}

@InvokeArg
internal class InstallApkArgs {
    var apkPath: String? = null
}

@InvokeArg
internal class OpenUrlArgs {
    var url: String? = null
}

@InvokeArg
internal class PackageNameArgs {
    var packageName: String? = null
}

/** Legacy Vesper app package. Package queries and launches are restricted to this value only. */
private const val VESPER_PACKAGE_NAME = "com.agmusic.app"

/**
 * Tauri v2 Android plugin bridging Rust playback, audio effect, and yt-dlp commands to
 * [PlaybackService] and the embedded `youtubedl-android` runtime.
 */
@TauriPlugin
class AudioPlugin(private val activity: Activity) : Plugin(activity) {
    @Command
    fun transferDocument(invoke: Invoke) {
        val writing = invoke.parseArgs(TransferArgs::class.java).writing
        val intent = Intent(if (writing) Intent.ACTION_CREATE_DOCUMENT else Intent.ACTION_OPEN_DOCUMENT).apply {
            type = "application/zip"
            addCategory(Intent.CATEGORY_OPENABLE)
            if (writing) putExtra(Intent.EXTRA_TITLE, "cueform-transfer.zip")
        }
        startActivityForResult(invoke, intent, "transferDocumentSelected")
    }

    @ActivityCallback
    fun transferDocumentSelected(invoke: Invoke, result: ActivityResult) {
        val uri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null) {
            invoke.reject("Document selection cancelled")
            return
        }
        try {
            val writing = invoke.parseArgs(TransferArgs::class.java).writing
            val descriptor = activity.contentResolver.openFileDescriptor(uri, if (writing) "rwt" else "r")
                ?: throw IllegalStateException("Document could not be opened")
            invoke.resolve(JSObject().apply { put("fd", descriptor.detachFd()) })
        } catch (e: Exception) {
            invoke.reject("Could not open transfer document", e)
        }
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val mainExecutor = Executor { runnable ->
        if (Looper.myLooper() == Looper.getMainLooper()) {
            runnable.run()
        } else {
            mainHandler.post(runnable)
        }
    }

    private val playbackExecutor = Executors.newSingleThreadExecutor()
    private val playbackWorker = YtDlpWorker(activity.applicationContext, "playback")
    private val playbackSeq = AtomicLong(0L)

    private val backgroundExecutor = Executors.newFixedThreadPool(3)
    private val backgroundWorkerPool = ArrayBlockingQueue<YtDlpWorker>(3)
    private val maintenanceExecutor = Executors.newSingleThreadExecutor()
    // Own thread so a hung update download cannot block folder import or anything else on maintenanceExecutor.
    private val updateExecutor = Executors.newSingleThreadExecutor()
    private val updateRunning = AtomicBoolean(false)
    private val cliFallbackExecutor = Executors.newCachedThreadPool()
    private val ytdlpLock = Any()

    // Readers: anything that boots or runs yt-dlp (worker, CLI). Writer: the update's file swap.
    // The update only tries the write lock, so a queued writer never stalls a resolve; it polls
    // for a moment with no resolve active.
    private val ytdlpSwapLock = ReentrantReadWriteLock()
    private val allWorkers = mutableListOf(playbackWorker)
    private val updateQueued = AtomicBoolean(false)

    @Volatile
    private var lastUpdateAttemptMs = 0L

    @Volatile
    private var ytdlpInitialized: Boolean = false

    private var controllerFuture: ListenableFuture<MediaController>? = null
    private var isDestroyed: Boolean = false

    init {
        // The app is here to act on button presses from now on. Ones taken while only the service
        // was running are old news.
        if (!PlaybackBridgeState.appAttached.getAndSet(true)) {
            PlaybackBridgeState.pendingAction.set(null)
            PlaybackBridgeState.lastError.set(null)
        }
        ResumeStore.cancelNotification(activity.applicationContext)

        backgroundWorkerPool.offer(YtDlpWorker(activity.applicationContext, "bg-1"))
        backgroundWorkerPool.offer(YtDlpWorker(activity.applicationContext, "bg-2"))
        backgroundWorkerPool.offer(YtDlpWorker(activity.applicationContext, "bg-3"))
        allWorkers.addAll(backgroundWorkerPool)
        // Keep the bundled yt-dlp current without delaying startup or playback.
        mainHandler.postDelayed({ scheduleYtDlpUpdate(force = false) }, 30_000L)

        mainHandler.post {
            if (!isDestroyed) {
                ensureControllerFuture()
            }
        }

        playbackExecutor.execute {
            runCatching {
                ensureYtDlpInitialized()
                ytdlpSwapLock.readOrProceed(YtDlpPolicy.READ_LOCK_WAIT_MS) { _ -> playbackWorker.warmUp() }
            }.onFailure { err ->
                Log.w("AudioPlugin", "playbackWorker warmUp deferred: ${err.message}")
            }
        }
    }

    override fun load(webView: WebView) {
        super.load(webView)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                activity,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                ActivityCompat.requestPermissions(
                    activity,
                    arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                    1001
                )
            }
        }
    }

    private fun ensureControllerFuture(): ListenableFuture<MediaController> {
        val existing = controllerFuture
        if (existing != null) {
            if (!existing.isDone) {
                return existing
            }
            val existingController = try {
                existing.get()
            } catch (_: Exception) {
                null
            }
            if (existingController != null && existingController.isConnected) {
                return existing
            }
            // Failed, released or disconnected (e.g. the service was killed): rebuild it.
            Log.w("AudioPlugin", "MediaController is disconnected or failed; rebuilding")
            runCatching { MediaController.releaseFuture(existing) }
            controllerFuture = null
            ensurePlaybackServiceStarted()
        }

        val appContext = activity.applicationContext
        val sessionToken = SessionToken(
            appContext,
            ComponentName(appContext, PlaybackService::class.java)
        )
        val listener = object : MediaController.Listener {
            override fun onDisconnected(controller: MediaController) {
                mainExecutor.execute {
                    val current = controllerFuture
                    if (current != null && current.isDone &&
                        runCatching { current.get() }.getOrNull() === controller
                    ) {
                        controllerFuture = null
                    }
                }
            }
        }
        val future = MediaController.Builder(appContext, sessionToken)
            .setListener(listener)
            .buildAsync()
        controllerFuture = future
        return future
    }

    private fun withController(invoke: Invoke, action: (MediaController) -> Unit) {
        mainHandler.post {
            if (isDestroyed) {
                invoke.reject("AudioPlugin has been destroyed")
                return@post
            }
            val future = ensureControllerFuture()
            if (future.isDone) {
                dispatchToController(future, invoke, action)
            } else {
                future.addListener(
                    { dispatchToController(future, invoke, action) },
                    mainExecutor
                )
            }
        }
    }

    private fun dispatchToController(
        future: ListenableFuture<MediaController>,
        invoke: Invoke,
        action: (MediaController) -> Unit,
        attempt: Int = 0
    ) {
        val controller = try {
            future.get()
        } catch (e: Exception) {
            if (controllerFuture === future) {
                controllerFuture = null
            }
            invoke.reject("Failed to connect to PlaybackService: ${e.message}", e)
            return
        }

        if (!controller.isConnected) {
            // Stale controller (service restarted or released): rebuild once and retry the command.
            if (attempt >= 1) {
                invoke.reject("PlaybackService is not connected")
                return
            }
            if (controllerFuture === future) {
                controllerFuture = null
            }
            runCatching { MediaController.releaseFuture(future) }
            ensurePlaybackServiceStarted()
            val rebuilt = ensureControllerFuture()
            if (rebuilt.isDone) {
                dispatchToController(rebuilt, invoke, action, attempt + 1)
            } else {
                rebuilt.addListener(
                    { dispatchToController(rebuilt, invoke, action, attempt + 1) },
                    mainExecutor
                )
            }
            return
        }

        try {
            action(controller)
        } catch (e: Exception) {
            invoke.reject("Audio playback command failed: ${e.message}", e)
        }
    }

    /**
     * [foreground] only when a new item is about to play. A foreground start must be followed by a
     * foreground notification within seconds, which a resume that first has to fetch a fresh URL
     * (or a player with nothing loaded) cannot promise; Media3 goes foreground by itself once
     * playback starts.
     */
    private fun ensurePlaybackServiceStarted(foreground: Boolean = false) {
        runCatching {
            val appContext = activity.applicationContext
            val intent = Intent(appContext, PlaybackService::class.java)
            if (foreground) {
                ContextCompat.startForegroundService(appContext, intent)
            } else {
                appContext.startService(intent)
            }
        }.onFailure { err ->
            Log.w("AudioPlugin", "Failed to start PlaybackService: ${err.message}")
        }
    }

    private fun ensureYtDlpInitialized() {
        if (!ytdlpInitialized) {
            synchronized(ytdlpLock) {
                if (!ytdlpInitialized) {
                    YoutubeDL.getInstance().init(activity.applicationContext)
                    ytdlpInitialized = true
                }
            }
        }
    }

    @Command
    fun loadAndPlay(invoke: Invoke) {
        val args = try {
            invoke.parseArgs(LoadTrackArgs::class.java)
        } catch (e: Exception) {
            invoke.reject("Invalid loadAndPlay arguments: ${e.message}", e)
            return
        }

        val url = args.url?.takeIf { it.isNotBlank() }
        if (url == null) {
            invoke.reject("loadAndPlay requires a non-empty url")
            return
        }

        // A new item supersedes anything still pending from the previous one.
        PlaybackBridgeState.cancelPendingRetries()
        PlaybackBridgeState.pendingAction.set(null)
        PlaybackBridgeState.reloadRequired.set(false)
        PlaybackBridgeState.lastError.set(null)
        PlaybackBridgeState.autoRetryCount.set(0)

        val mediaUri = if (url.startsWith("file://")) {
            val path = Uri.parse(url).path
            val file = path?.takeIf { it.isNotBlank() }?.let { File(it) }
            if (file == null || !file.exists()) {
                invoke.reject("Downloaded file missing")
                return
            }
            Uri.fromFile(file)
        } else {
            Uri.parse(url)
        }

        StreamHeadersStore.setHeaders(args.headers)

        val metadataBuilder = MediaMetadata.Builder()
            .setTitle(args.title ?: "")
            .setArtist(args.artist ?: "")

        args.album?.takeIf { it.isNotBlank() }?.let { metadataBuilder.setAlbumTitle(it) }
        args.artworkUrl?.takeIf { it.isNotBlank() }?.let { artwork ->
            metadataBuilder.setArtworkUri(Uri.parse(artwork))
        }

        val itemBuilder = MediaItem.Builder()
            .setMediaId(url)
            .setUri(mediaUri)
            .setMediaMetadata(metadataBuilder.build())

        val normalizedMime = args.mimeType?.substringBefore(';')?.trim()?.takeIf { it.isNotBlank() }
        normalizedMime?.let { itemBuilder.setMimeType(it) }
        val mediaItem = itemBuilder.build()

        PlaybackBridgeState.lastMediaItem = mediaItem
        PlaybackBridgeState.lastPositionMs = 0L
        PlaybackBridgeState.lastLoadedAtMs = System.currentTimeMillis()

        ensurePlaybackServiceStarted(foreground = true)
        withController(invoke) { controller ->
            try {
                controller.setMediaItem(mediaItem)
                controller.volume = PlaybackBridgeState.userVolume
                controller.prepare()
                controller.play()
            } catch (e: Exception) {
                // Prepare/load failed: drop the half-initialised item so the player is not left
                // stuck in a loading state, then let the caller surface the error.
                PlaybackBridgeState.lastError.set(e.message ?: e.javaClass.simpleName)
                runCatching { controller.stop() }
                runCatching { controller.clearMediaItems() }
                throw e
            }
            invoke.resolve()
        }
    }

    @Command
    fun pause(invoke: Invoke) {
        withController(invoke) { controller ->
            controller.pause()
            invoke.resolve()
        }
    }

    @Command
    fun resume(invoke: Invoke) {
        ensurePlaybackServiceStarted()
        withController(invoke) { controller ->
            if (controller.playbackState == Player.STATE_IDLE && controller.mediaItemCount > 0) {
                controller.prepare()
            }
            controller.play()
            invoke.resolve()
        }
    }

    @Command
    fun seek(invoke: Invoke) {
        val args = try {
            invoke.parseArgs(SeekArgs::class.java)
        } catch (e: Exception) {
            invoke.reject("Invalid seek arguments: ${e.message}", e)
            return
        }

        val targetMs = args.positionMs.coerceAtLeast(0L)
        withController(invoke) { controller ->
            controller.seekTo(targetMs)
            invoke.resolve()
        }
    }

    @Command
    fun setVolume(invoke: Invoke) {
        val args = try {
            invoke.parseArgs(VolumeArgs::class.java)
        } catch (e: Exception) {
            invoke.reject("Invalid setVolume arguments: ${e.message}", e)
            return
        }

        val clampedVolume = args.volume.coerceIn(0.0f, 1.0f)
        PlaybackBridgeState.userVolume = clampedVolume
        withController(invoke) { controller ->
            controller.volume = clampedVolume
            invoke.resolve()
        }
    }

    @Command
    fun setPlaybackSpeed(invoke: Invoke) {
        val args = try {
            invoke.parseArgs(SpeedArgs::class.java)
        } catch (e: Exception) {
            invoke.reject("Invalid setPlaybackSpeed arguments: ${e.message}", e)
            return
        }

        val clampedSpeed = args.speed.coerceIn(0.5f, 2.0f)
        withController(invoke) { controller ->
            controller.setPlaybackSpeed(clampedSpeed)
            invoke.resolve()
        }
    }

    @Command
    fun setNormalization(invoke: Invoke) {
        val args = try {
            invoke.parseArgs(NormalizationArgs::class.java)
        } catch (e: Exception) {
            invoke.reject("Invalid setNormalization arguments: ${e.message}", e)
            return
        }

        PlaybackBridgeState.setNormalization(args.enabled)
        invoke.resolve()
    }

    @Command
    fun setSkipSilence(invoke: Invoke) {
        val args = try {
            invoke.parseArgs(BooleanToggleArgs::class.java)
        } catch (e: Exception) {
            invoke.reject("Invalid setSkipSilence arguments: ${e.message}", e)
            return
        }

        mainHandler.post {
            if (isDestroyed) {
                invoke.reject("AudioPlugin has been destroyed")
                return@post
            }
            PlaybackBridgeState.applySkipSilence(args.enabled)
            invoke.resolve()
        }
    }

    @Command
    fun setPauseOnMute(invoke: Invoke) {
        val args = try {
            invoke.parseArgs(BooleanToggleArgs::class.java)
        } catch (e: Exception) {
            invoke.reject("Invalid setPauseOnMute arguments: ${e.message}", e)
            return
        }

        PlaybackBridgeState.pauseOnMuteEnabled.set(args.enabled)
        invoke.resolve()
    }

    @Command
    fun setResumeOnBluetooth(invoke: Invoke) {
        val args = try {
            invoke.parseArgs(BooleanToggleArgs::class.java)
        } catch (e: Exception) {
            invoke.reject("Invalid setResumeOnBluetooth arguments: ${e.message}", e)
            return
        }

        PlaybackBridgeState.resumeOnBluetoothEnabled.set(args.enabled)
        invoke.resolve()
    }

    @Command
    fun listAudioDevices(invoke: Invoke) {
        val audioManager = activity.applicationContext.getSystemService(AudioManager::class.java)
        if (audioManager == null) {
            invoke.reject("AudioManager is unavailable")
            return
        }

        val activeId = PlaybackBridgeState.preferredAudioDeviceId.get()
        val devicesArray = JSONArray()

        val defaultDevice = JSObject().apply {
            put("id", "")
            put("name", "System Default")
            put("kind", "default")
            put("isDefault", true)
            put("isActive", activeId.isNullOrEmpty())
        }
        devicesArray.put(defaultDevice)

        val outputs = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
            .sortedBy { audioDevicePriority(it.type) }
        val seenKeys = HashSet<String>()

        for (device in outputs) {
            if (!device.isSink) continue
            val kind = audioDeviceKind(device.type) ?: continue
            val rawName = device.productName?.toString()?.trim().orEmpty()
            val name = rawName.ifEmpty { defaultDeviceNameForKind(kind) }
            val dedupKey = "$kind|${name.lowercase()}"
            if (!seenKeys.add(dedupKey)) continue

            val id = device.id.toString()
            val obj = JSObject().apply {
                put("id", id)
                put("name", name)
                put("kind", kind)
                put("isDefault", false)
                put("isActive", !activeId.isNullOrEmpty() && activeId == id)
            }
            devicesArray.put(obj)
        }

        val result = JSObject()
        result.put("devices", devicesArray)
        invoke.resolve(result)
    }

    @Command
    fun setAudioDevice(invoke: Invoke) {
        val args = try {
            invoke.parseArgs(AudioDeviceArgs::class.java)
        } catch (e: Exception) {
            invoke.reject("Invalid setAudioDevice arguments: ${e.message}", e)
            return
        }

        val deviceId = args.deviceId?.trim()?.takeIf { it.isNotEmpty() }
        PlaybackBridgeState.applyPreferredDevice(activity.applicationContext, deviceId)
        invoke.resolve()
    }

    private fun audioDeviceKind(type: Int): String? {
        if (type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) {
            return "speaker"
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
            type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER_SAFE
        ) {
            return "speaker"
        }
        if (type == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
            type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES ||
            type == AudioDeviceInfo.TYPE_LINE_ANALOG ||
            type == AudioDeviceInfo.TYPE_LINE_DIGITAL ||
            type == AudioDeviceInfo.TYPE_AUX_LINE
        ) {
            return "wired"
        }
        if (type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP ||
            type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
        ) {
            return "bluetooth"
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            (type == AudioDeviceInfo.TYPE_BLE_HEADSET ||
                type == AudioDeviceInfo.TYPE_BLE_SPEAKER ||
                type == AudioDeviceInfo.TYPE_BLE_BROADCAST)
        ) {
            return "bluetooth"
        }
        if (type == AudioDeviceInfo.TYPE_USB_DEVICE ||
            type == AudioDeviceInfo.TYPE_USB_ACCESSORY
        ) {
            return "usb"
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            type == AudioDeviceInfo.TYPE_USB_HEADSET
        ) {
            return "usb"
        }
        return null
    }

    private fun audioDevicePriority(type: Int): Int {
        if (type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP) return 0
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            (type == AudioDeviceInfo.TYPE_BLE_HEADSET ||
                type == AudioDeviceInfo.TYPE_BLE_SPEAKER)
        ) {
            return 1
        }
        if (type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) return 2
        return 0
    }

    private fun defaultDeviceNameForKind(kind: String): String {
        return when (kind) {
            "speaker" -> "Speaker"
            "wired" -> "Wired Headphones"
            "bluetooth" -> "Bluetooth Audio"
            "usb" -> "USB Audio"
            else -> "Audio Output"
        }
    }

    @Command
    fun openEqualizer(invoke: Invoke) {
        val intent = Intent(AudioEffect.ACTION_DISPLAY_AUDIO_EFFECT_CONTROL_PANEL).apply {
            putExtra(AudioEffect.EXTRA_AUDIO_SESSION, PlaybackBridgeState.audioSessionId.get())
            putExtra(AudioEffect.EXTRA_PACKAGE_NAME, activity.packageName)
            putExtra(AudioEffect.EXTRA_CONTENT_TYPE, AudioEffect.CONTENT_TYPE_MUSIC)
        }

        try {
            activity.startActivityForResult(intent, 1002)
            invoke.resolve()
        } catch (_: ActivityNotFoundException) {
            invoke.reject("No system equalizer found on this device")
        } catch (e: Exception) {
            invoke.reject("Failed to open system equalizer: ${e.message}", e)
        }
    }

    @Command
    fun openBatteryOptimizationSettings(invoke: Invoke) {
        try {
            val intent = Intent(
                Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                Uri.parse("package:${activity.packageName}")
            )
            activity.startActivity(intent)
            invoke.resolve()
        } catch (_: Exception) {
            try {
                val fallback = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
                activity.startActivity(fallback)
                invoke.resolve()
            } catch (e: Exception) {
                invoke.reject("Failed to open battery optimization settings: ${e.message}", e)
            }
        }
    }

    @Command
    fun openExternalUrl(invoke: Invoke) {
        val args = invoke.parseArgs(OpenUrlArgs::class.java)
        val url = args.url?.trim().orEmpty()
        if (!url.startsWith("https://")) {
            invoke.reject("Only https:// URLs are allowed")
            return
        }
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(intent)
            invoke.resolve()
        } catch (e: Exception) {
            invoke.reject("Failed to open external URL: ${e.message}", e)
        }
    }

    /** Reports whether the legacy Vesper app (`com.agmusic.app`) is installed. Other packages are rejected. */
    @Suppress("DEPRECATION")
    @Command
    fun isPackageInstalled(invoke: Invoke) {
        val args = try {
            invoke.parseArgs(PackageNameArgs::class.java)
        } catch (e: Exception) {
            invoke.reject("Invalid isPackageInstalled arguments: ${e.message}", e)
            return
        }

        val packageName = args.packageName?.trim().orEmpty()
        if (packageName != VESPER_PACKAGE_NAME) {
            invoke.reject("isPackageInstalled is only allowed for $VESPER_PACKAGE_NAME")
            return
        }

        try {
            val packageManager = activity.packageManager
            val installed = try {
                if (Build.VERSION.SDK_INT >= 33) {
                    packageManager.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0L))
                } else {
                    packageManager.getPackageInfo(packageName, 0)
                }
                true
            } catch (_: PackageManager.NameNotFoundException) {
                false
            }
            val result = JSObject()
            result.put("installed", installed)
            invoke.resolve(result)
        } catch (e: Exception) {
            invoke.reject("Failed to check installed package: ${e.message}", e)
        }
    }

    /** Launches the legacy Vesper app (`com.agmusic.app`) via its launch intent. Other packages are rejected. */
    @Command
    fun openApp(invoke: Invoke) {
        val args = try {
            invoke.parseArgs(PackageNameArgs::class.java)
        } catch (e: Exception) {
            invoke.reject("Invalid openApp arguments: ${e.message}", e)
            return
        }

        val packageName = args.packageName?.trim().orEmpty()
        if (packageName != VESPER_PACKAGE_NAME) {
            invoke.reject("openApp is only allowed for $VESPER_PACKAGE_NAME")
            return
        }

        try {
            val launchIntent = activity.packageManager.getLaunchIntentForPackage(packageName)
            if (launchIntent == null) {
                val result = JSObject()
                result.put("opened", false)
                invoke.resolve(result)
                return
            }
            launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            activity.startActivity(launchIntent)
            val result = JSObject()
            result.put("opened", true)
            invoke.resolve(result)
        } catch (e: Exception) {
            invoke.reject("Failed to open Vesper: ${e.message}", e)
        }
    }

    @Command
    fun stop(invoke: Invoke) {
        withController(invoke) { controller ->
            controller.stop()
            controller.clearMediaItems()
            invoke.resolve()
        }
    }

    @Command
    fun getPosition(invoke: Invoke) {
        // Diagnostics only peeks, so it cannot swallow a next/prev press or an error meant for the
        // playback monitor. The normal poll sends no arguments.
        val peek = runCatching { invoke.parseArgs(GetPositionArgs::class.java).peek }.getOrDefault(false)
        withController(invoke) { controller ->
            val positionMs = controller.currentPosition.coerceAtLeast(0L)
            val rawDuration = controller.duration
            val durationMs = if (rawDuration == C.TIME_UNSET || rawDuration < 0L) 0L else rawDuration
            val playbackState = controller.playbackState
            val playWhenReady = controller.playWhenReady
            // Buffering is not a pause: intent to play plus a loaded/buffering player counts as playing.
            val isPlaying = playWhenReady &&
                (playbackState == Player.STATE_READY || playbackState == Player.STATE_BUFFERING)
            // Media3 keeps playWhenReady through a short focus loss (call, navigation prompt) and
            // resumes by itself, so the standing position is not a stall.
            val onHold = isPlaying && controller.playbackSuppressionReason ==
                Player.PLAYBACK_SUPPRESSION_REASON_TRANSIENT_AUDIO_FOCUS_LOSS
            val pendingAction = PlaybackBridgeState.pendingAction.let {
                if (peek) it.get() else it.getAndSet(null)
            }
            val playerError = PlaybackBridgeState.lastError.let {
                if (peek) it.get() else it.getAndSet(null)
            }

            val result = JSObject()
            result.put("positionMs", positionMs)
            result.put("durationMs", durationMs)
            result.put("isPlaying", isPlaying)
            result.put("playWhenReady", playWhenReady)
            result.put("onHold", onHold)
            result.put("ended", playbackState == Player.STATE_ENDED)
            result.put("playbackState", playbackState)
            result.put("pendingAction", pendingAction ?: JSONObject.NULL)
            result.put("error", playerError ?: JSONObject.NULL)
            result.put("outputDevice", resolveOutputDeviceName() ?: JSONObject.NULL)
            invoke.resolve(result)
        }
    }

    @Command
    fun heardFrames(invoke: Invoke) {
        try {
            val heard = PlaybackBridgeState.songEar.heardSince(invoke.parseArgs(HeardFramesArgs::class.java).after)
            val chunks = JSONArray()
            for (run in heard.runs) {
                val data = Base64.encodeToString(run.data, Base64.NO_WRAP)
                chunks.put(JSONObject().put("first", run.first).put("data", data))
            }
            val result = JSObject()
            result.put("epoch", heard.epoch)
            result.put("next", heard.next)
            result.put("chunks", chunks)
            invoke.resolve(result)
        } catch (e: Exception) {
            invoke.reject("Failed to read what was heard: ${e.message}", e)
        }
    }

    /**
     * Name of the output device audio is routed to: the preferred device if set, otherwise the first
     * Bluetooth A2DP / wired / USB output, otherwise the built-in speaker. Null when unknown.
     */
    private fun resolveOutputDeviceName(): String? {
        return try {
            val audioManager = activity.applicationContext.getSystemService(AudioManager::class.java)
                ?: return null
            val outputs = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS).filter { it.isSink }
            val preferredId = PlaybackBridgeState.preferredAudioDeviceId.get()
            val chosen = outputs.firstOrNull { preferredId != null && it.id.toString() == preferredId }
                ?: outputs.firstOrNull { it.type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP }
                ?: outputs.firstOrNull {
                    it.type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES ||
                        it.type == AudioDeviceInfo.TYPE_WIRED_HEADSET
                }
                ?: outputs.firstOrNull {
                    it.type == AudioDeviceInfo.TYPE_USB_DEVICE ||
                        it.type == AudioDeviceInfo.TYPE_USB_HEADSET ||
                        it.type == AudioDeviceInfo.TYPE_USB_ACCESSORY
                }
                ?: outputs.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
                ?: return null
            chosen.productName?.toString()?.trim()?.takeIf { it.isNotEmpty() }
                ?: defaultDeviceNameForKind(audioDeviceKind(chosen.type) ?: "speaker")
        } catch (_: Exception) {
            null
        }
    }

    @Command
    fun resolveViaYtDlp(invoke: Invoke) {
        val args = try {
            invoke.parseArgs(YtDlpResolveArgs::class.java)
        } catch (e: Exception) {
            invoke.reject("Invalid resolveViaYtDlp arguments: ${e.message}", e)
            return
        }

        val url = args.url?.takeIf { it.isNotBlank() }
        if (url == null) {
            invoke.reject("resolveViaYtDlp requires a non-empty url")
            return
        }
        val rawCookie = args.cookie?.trim()?.takeIf { it.isNotEmpty() }
        val isBackground = args.priority.equals("background", ignoreCase = true)

        if (!isBackground) {
            val mySeq = playbackSeq.incrementAndGet()
            playbackWorker.abortIfBusy()
            playbackExecutor.execute {
                if (playbackSeq.get() != mySeq || isDestroyed) {
                    invoke.reject("Playback stream resolution superseded")
                    return@execute
                }
                try {
                    ensureYtDlpInitialized()
                    val result = resolveWithWorkerOrFallback(
                        worker = playbackWorker,
                        url = url,
                        rawCookie = rawCookie,
                        isStillRelevant = { playbackSeq.get() == mySeq && !isDestroyed },
                    )
                    if (playbackSeq.get() != mySeq || isDestroyed) {
                        invoke.reject("Playback stream resolution superseded")
                    } else {
                        invoke.resolve(result)
                    }
                } catch (e: Exception) {
                    if (playbackSeq.get() != mySeq) {
                        invoke.reject("Playback stream resolution superseded")
                    } else {
                        val concise = summarizeYtDlpError(e.message)
                        invoke.reject("yt-dlp resolve failed: $concise", e)
                    }
                }
            }
        } else {
            backgroundExecutor.execute {
                if (isDestroyed) {
                    invoke.reject("AudioPlugin has been destroyed")
                    return@execute
                }
                val worker = backgroundWorkerPool.take()
                try {
                    ensureYtDlpInitialized()
                    val result = resolveWithWorkerOrFallback(
                        worker = worker,
                        url = url,
                        rawCookie = rawCookie,
                        isStillRelevant = { !isDestroyed },
                    )
                    invoke.resolve(result)
                } catch (e: Exception) {
                    val concise = summarizeYtDlpError(e.message)
                    invoke.reject("yt-dlp resolve failed: $concise", e)
                } finally {
                    backgroundWorkerPool.offer(worker)
                }
            }
        }
    }

    private fun resolveWithWorkerOrFallback(
        worker: YtDlpWorker,
        url: String,
        rawCookie: String?,
        isStillRelevant: () -> Boolean,
    ): JSObject {
        // One budget shared by the lock wait, the worker, the cookie-less retry and the CLI.
        val deadline = SystemClock.elapsedRealtime() + YtDlpPolicy.TOTAL_BUDGET_MS
        return ytdlpSwapLock.readOrProceed(YtDlpPolicy.READ_LOCK_WAIT_MS) { gotLock ->
            resolveWithWorkerOrFallbackLocked(worker, url, rawCookie, isStillRelevant, deadline, gotLock)
        }
    }

    private fun resolveWithWorkerOrFallbackLocked(
        worker: YtDlpWorker,
        url: String,
        rawCookie: String?,
        isStillRelevant: () -> Boolean,
        deadline: Long,
        gotLock: Boolean,
    ): JSObject {
        fun left() = YtDlpPolicy.remainingMs(deadline, SystemClock.elapsedRealtime())
        var cookie = rawCookie
        var lastErr: Exception
        try {
            return workerJsonToStreamResult(worker.resolve(url, cookie, left()))
        } catch (workerErr: Exception) {
            lastErr = workerErr
        }
        try {
            // Covers both YtDlpExtractionException and infrastructure failures: either way the next
            // path gets a chance, as long as this request is still the one the user wants.
            if (!isStillRelevant()) throw lastErr
            Log.w("AudioPlugin", "YtDlpWorker[${worker.name}] failed (${lastErr.message}); ${left()}ms left")
            if (cookie != null && YtDlpPolicy.shouldRetryWithoutCookie(lastErr.message) && left() >= YtDlpPolicy.MIN_ATTEMPT_MS) {
                Log.w("AudioPlugin", "retrying yt-dlp worker without cookies")
                cookie = null
                try {
                    return workerJsonToStreamResult(worker.resolve(url, null, left()))
                } catch (retryErr: Exception) {
                    lastErr = retryErr
                    if (!isStillRelevant()) throw lastErr
                }
            }
            if (left() < YtDlpPolicy.MIN_ATTEMPT_MS) throw lastErr
            Log.w("AudioPlugin", "falling back to yt-dlp CLI (${left()}ms left)")
            return resolveViaYoutubeDLCliWithTimeout(url, cookie, left(), gotLock)
        } catch (e: Exception) {
            if (YtDlpPolicy.isOutdatedError(e.message) || YtDlpPolicy.isOutdatedError(lastErr.message)) {
                scheduleYtDlpUpdate(force = true)
            }
            throw e
        }
    }

    /**
     * Runs the CLI fallback on a separate executor with a hard limit so a hung yt-dlp process
     * cannot wedge the single playback executor. On timeout the child process is destroyed.
     */
    private fun resolveViaYoutubeDLCliWithTimeout(url: String, rawCookie: String?, timeoutMs: Long, outerGotLock: Boolean): JSObject {
        val processId = "cli-fallback-${System.nanoTime()}"
        val future = cliFallbackExecutor.submit(
            Callable {
                // Outer wait already timed out: do not wait a second time.
                ytdlpSwapLock.readOrProceed(if (outerGotLock) YtDlpPolicy.READ_LOCK_WAIT_MS else 0L) { _ ->
                    resolveViaYoutubeDLCli(url, rawCookie, processId)
                }
            }
        )
        try {
            return future.get(timeoutMs, TimeUnit.MILLISECONDS)
        } catch (e: TimeoutException) {
            future.cancel(true)
            runCatching { YoutubeDL.getInstance().destroyProcessById(processId) }
            throw IllegalStateException("yt-dlp CLI fallback timed out after ${timeoutMs}ms", e)
        } catch (e: ExecutionException) {
            throw (e.cause as? Exception) ?: e
        }
    }

    private fun workerJsonToStreamResult(json: JSONObject): JSObject {
        val streamUrl = json.optString("url", "")
        if (streamUrl.isBlank()) {
            throw IllegalStateException("yt-dlp worker output missing stream url")
        }

        val result = JSObject()
        result.put("url", streamUrl)
        result.put("mimeType", json.optString("mimeType", "audio/mp4"))
        result.put("bitrate", json.optInt("bitrate", 128).coerceAtLeast(0))

        val rawHeaders = json.optJSONObject("headers")
        if (rawHeaders != null && rawHeaders.length() > 0) {
            val headersObj = JSObject()
            val keys = rawHeaders.keys()
            while (keys.hasNext()) {
                val key = keys.next()
                val value = rawHeaders.optString(key, "")
                if (value.isNotEmpty()) {
                    headersObj.put(key, value)
                }
            }
            if (headersObj.length() > 0) {
                result.put("headers", headersObj)
            }
        }
        return result
    }

    private fun resolveViaYoutubeDLCli(url: String, rawCookie: String?, processId: String): JSObject {
        var cookieFile: File? = null
        try {
            val cacheDir = File(activity.cacheDir, "ytdlp-cache").apply { mkdirs() }
            val request = YoutubeDLRequest(url)
                .addOption("-f", "bestaudio/best")
                .addOption("--no-playlist")
                .addOption("--no-update")
                .addOption("--no-warnings")
                .addOption("--no-check-formats")
                .addOption("--skip-download")
                .addOption("--dump-single-json")
                .addOption("--extractor-args", "youtube:skip=hls,dash,translated_subs")
                .addOption("--socket-timeout", "12")
                .addOption("--cache-dir", cacheDir.absolutePath)

            if (!rawCookie.isNullOrEmpty()) {
                cookieFile = writeNetscapeCookieFile(rawCookie)
                request.addOption("--cookies", cookieFile.absolutePath)
            }

            val processResponse = YoutubeDL.getInstance().execute(request, processId, null)
            val rawOut = processResponse.out.trim()
            if (rawOut.isEmpty()) {
                throw IllegalStateException(summarizeYtDlpError(processResponse.err))
            }

            val json = JSONObject(rawOut)
            val streamUrl = json.optString("url", "")
            if (streamUrl.isBlank()) {
                throw IllegalStateException("yt-dlp JSON output missing stream url")
            }

            val ext = json.optString("ext", "").lowercase()
            val acodec = json.optString("acodec", "").lowercase()
            val mimeType = when {
                ext == "webm" || acodec.contains("opus") -> "audio/webm"
                ext == "m4a" || ext == "mp4" || acodec.contains("aac") || acodec.contains("mp4a") -> "audio/mp4"
                else -> "audio/mp4"
            }

            val rawAbr = json.optDouble("abr", 128.0)
            val bitrate = if (rawAbr.isNaN()) 128 else rawAbr.toInt().coerceAtLeast(0)

            val result = JSObject()
            result.put("url", streamUrl)
            result.put("mimeType", mimeType)
            result.put("bitrate", bitrate)

            val rawHeaders = json.optJSONObject("http_headers")
            if (rawHeaders != null && rawHeaders.length() > 0) {
                val headersObj = JSObject()
                val keys = rawHeaders.keys()
                while (keys.hasNext()) {
                    val key = keys.next()
                    val value = rawHeaders.optString(key, "")
                    if (value.isNotEmpty()) {
                        headersObj.put(key, value)
                    }
                }
                if (headersObj.length() > 0) {
                    result.put("headers", headersObj)
                }
            }

            return result
        } finally {
            cookieFile?.let { file ->
                runCatching { file.delete() }
            }
        }
    }

    @Command
    fun signInYouTubeMusic(invoke: Invoke) {
        mainHandler.post {
            if (isDestroyed) {
                invoke.reject("AudioPlugin has been destroyed")
                return@post
            }

            YouTubeLoginBridge.start { cookie, error ->
                if (!cookie.isNullOrBlank()) {
                    val result = JSObject()
                    result.put("cookie", cookie)
                    invoke.resolve(result)
                } else {
                    invoke.reject(error ?: "Sign-in cancelled")
                }
            }

            try {
                val intent = Intent(activity, YouTubeLoginActivity::class.java)
                activity.startActivity(intent)
            } catch (e: Exception) {
                YouTubeLoginBridge.finishError("Failed to open YouTube sign-in: ${e.message}")
            }
        }
    }

    @Command
    fun clearYouTubeCookies(invoke: Invoke) {
        mainHandler.post {
            try {
                val manager = CookieManager.getInstance()
                manager.removeAllCookies {
                    manager.flush()
                    invoke.resolve()
                }
            } catch (e: Exception) {
                invoke.reject("Failed to clear YouTube cookies: ${e.message}", e)
            }
        }
    }

    private fun writeNetscapeCookieFile(rawCookie: String): File {
        val file = File.createTempFile("yt_cookies_", ".txt", activity.cacheDir)
        val sb = StringBuilder("# Netscape HTTP Cookie File\n")
        for (part in rawCookie.split(";")) {
            val idx = part.indexOf('=')
            if (idx <= 0) continue
            val name = part.substring(0, idx).trim()
            val value = part.substring(idx + 1).trim()
            if (name.isEmpty() || value.isEmpty()) continue
            sb.append(".youtube.com\tTRUE\t/\tTRUE\t0\t").append(name).append('\t').append(value).append('\n')
            sb.append(".music.youtube.com\tTRUE\t/\tTRUE\t0\t").append(name).append('\t').append(value).append('\n')
        }
        file.writeText(sb.toString())
        return file
    }

    private fun summarizeYtDlpError(raw: String?): String {
        val text = raw?.trim().orEmpty()
        if (text.isEmpty()) {
            return "yt-dlp returned empty output"
        }
        val lines = text.lines().map { it.trim() }.filter { it.isNotEmpty() }
        // Prefer yt-dlp's ERROR: lines; otherwise keep every line. Joining (instead of taking only the
        // last line) keeps both halves of a combined "fast: ... | default: ..." message.
        val errorLines = lines.filter { it.startsWith("ERROR:") }
        val summary = (errorLines.ifEmpty { lines }).joinToString(" | ").ifEmpty { text }
        return capErrorSummary(summary)
    }

    /**
     * Caps an error summary at about 400 chars, keeping both the start and the end: a combined
     * message's second half and a trailing "timed out" must survive the cut.
     */
    private fun capErrorSummary(text: String): String {
        if (text.length <= MAX_ERROR_SUMMARY_CHARS) {
            return text
        }
        val half = MAX_ERROR_SUMMARY_CHARS / 2
        return text.take(half) + " ... " + text.takeLast(MAX_ERROR_SUMMARY_CHARS - half - 5)
    }

    companion object {
        private const val DOWNLOAD_CHANNEL_ID = "cueform_downloads"
        private const val DOWNLOAD_NOTIFICATION_ID = 2001
        private const val YTDLP_PREFS = "cueform_ytdlp"
        private const val PREF_UPDATE_OK_MS = "update_ok_ms"
        private const val MAX_ERROR_SUMMARY_CHARS = 400
    }

    private fun ensureDownloadNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = activity.getSystemService(NotificationManager::class.java) ?: return
            if (manager.getNotificationChannel(DOWNLOAD_CHANNEL_ID) == null) {
                val channel = NotificationChannel(
                    DOWNLOAD_CHANNEL_ID,
                    "Downloads",
                    NotificationManager.IMPORTANCE_LOW
                ).apply {
                    description = "Offline track and playlist download progress"
                    setShowBadge(false)
                }
                manager.createNotificationChannel(channel)
            }
        }
    }

    @Command
    fun updateDownloadNotification(invoke: Invoke) {
        val args = invoke.parseArgs(DownloadNotificationArgs::class.java)
        try {
            ensureDownloadNotificationChannel()
            val manager = NotificationManagerCompat.from(activity)
            val hasAny = args.activeCount > 0 || args.pausedCount > 0 || args.completedCount > 0 || args.failedCount > 0
            if (args.dismiss || !hasAny) {
                manager.cancel(DOWNLOAD_NOTIFICATION_ID)
                invoke.resolve()
                return
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                ContextCompat.checkSelfPermission(
                    activity,
                    Manifest.permission.POST_NOTIFICATIONS
                ) != PackageManager.PERMISSION_GRANTED
            ) {
                invoke.resolve()
                return
            }

            val launchIntent = activity.packageManager
                .getLaunchIntentForPackage(activity.packageName)
                ?.apply {
                    flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                }
            val contentIntent = launchIntent?.let { intent ->
                val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                } else {
                    PendingIntent.FLAG_UPDATE_CURRENT
                }
                PendingIntent.getActivity(activity, DOWNLOAD_NOTIFICATION_ID, intent, flags)
            }

            val pct = args.progressPercent.coerceIn(0, 100)
            val builder = NotificationCompat.Builder(activity, DOWNLOAD_CHANNEL_ID)
                .setOnlyAlertOnce(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
            if (contentIntent != null) {
                builder.setContentIntent(contentIntent)
            }

            val customIcon = activity.resources.getIdentifier("ic_stat_cueform", "drawable", activity.packageName)
            val activeIcon = if (customIcon != 0) customIcon else android.R.drawable.stat_sys_download
            val pausedIcon = if (customIcon != 0) customIcon else android.R.drawable.ic_media_pause
            val doneIcon = if (customIcon != 0) customIcon else android.R.drawable.stat_sys_download_done

            if (args.activeCount > 0) {
                val plural = if (args.activeCount == 1) "" else "s"
                builder
                    .setSmallIcon(activeIcon)
                    .setContentTitle("Downloading ${args.activeCount} track$plural ($pct%)")
                    .setContentText(args.currentTitle ?: "Preparing download...")
                    .setOngoing(true)
                    .setAutoCancel(false)
                    .setProgress(100, pct, pct == 0)
            } else if (args.pausedCount > 0) {
                val plural = if (args.pausedCount == 1) "" else "s"
                builder
                    .setSmallIcon(pausedIcon)
                    .setContentTitle("Downloads paused (${args.pausedCount} track$plural remaining)")
                    .setContentText("Tap to open Cueform and resume")
                    .setOngoing(false)
                    .setAutoCancel(true)
                    .setProgress(100, pct, false)
            } else {
                val plural = if (args.completedCount == 1) "" else "s"
                val title = if (args.failedCount > 0) {
                    "Downloads finished (${args.failedCount} failed)"
                } else {
                    "Downloads complete"
                }
                builder
                    .setSmallIcon(doneIcon)
                    .setContentTitle(title)
                    .setContentText("${args.completedCount} track$plural ready offline")
                    .setOngoing(false)
                    .setAutoCancel(true)
                    .setProgress(0, 0, false)
            }

            manager.notify(DOWNLOAD_NOTIFICATION_ID, builder.build())
        } catch (_: SecurityException) {
        } catch (_: Exception) {
        }
        invoke.resolve()
    }

    @Command
    fun importLocalFolder(invoke: Invoke) {
        val args = runCatching { invoke.parseArgs(ImportLocalFolderArgs::class.java) }.getOrNull()
        val destDirPath = args?.downloadsDir?.takeIf { it.isNotBlank() }
            ?: File(activity.filesDir.parentFile ?: activity.filesDir, "downloads").absolutePath

        mainHandler.post {
            if (isDestroyed) {
                invoke.reject("AudioPlugin has been destroyed")
                return@post
            }

            FolderPickerBridge.start { treeUri, error ->
                if (treeUri == null) {
                    invoke.reject(error ?: "Folder selection cancelled")
                    return@start
                }
                maintenanceExecutor.execute {
                    try {
                        val payload = scanAndImportSafFolder(treeUri, File(destDirPath))
                        invoke.resolve(payload)
                    } catch (e: Exception) {
                        invoke.reject(e.message ?: "Failed to import audio folder", e)
                    }
                }
            }

            try {
                val intent = Intent(activity, FolderPickerActivity::class.java)
                activity.startActivity(intent)
            } catch (e: Exception) {
                FolderPickerBridge.finishError("Failed to open folder picker: ${e.message}")
            }
        }
    }

    private data class SafDocEntry(
        val docId: String,
        val uri: Uri,
        val displayName: String,
        val mimeType: String,
        val sizeBytes: Long,
        val orderNum: Int,
        val dupPrefix: Int?,
        val cleanStem: String,
    )

    private fun scanAndImportSafFolder(treeUri: Uri, destDir: File): JSObject {
        val resolver = activity.contentResolver
        val treeDocId = DocumentsContract.getTreeDocumentId(treeUri)
        val folderName = querySafDisplayName(resolver, treeUri, treeDocId)
            ?: treeDocId.substringAfterLast(':').substringAfterLast('/').ifBlank { "Imported Folder" }

        val supportedExts = setOf("m4a", "mp3", "flac", "ogg", "opus", "wav", "webm", "aac")
        val rawDocs = ArrayList<SafDocEntry>()
        val subFolders = ArrayList<String>()

        fun enumerateDir(parentDocId: String, collectSubDirs: Boolean) {
            val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId)
            val projection = arrayOf(
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE,
                DocumentsContract.Document.COLUMN_SIZE
            )
            resolver.query(childrenUri, projection, null, null, null)?.use { cursor ->
                val idCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
                val nameCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
                val mimeCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_MIME_TYPE)
                val sizeCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_SIZE)

                while (cursor.moveToNext()) {
                    if (idCol < 0 || nameCol < 0) continue
                    val docId = cursor.getString(idCol) ?: continue
                    val displayName = cursor.getString(nameCol) ?: continue
                    if (displayName.startsWith(".")) continue
                    val mime = if (mimeCol >= 0) cursor.getString(mimeCol).orEmpty() else ""
                    val size = if (sizeCol >= 0 && !cursor.isNull(sizeCol)) cursor.getLong(sizeCol) else 0L

                    if (mime == DocumentsContract.Document.MIME_TYPE_DIR) {
                        if (collectSubDirs) {
                            subFolders.add(docId)
                        }
                        continue
                    }

                    val ext = displayName.substringAfterLast('.', "").lowercase()
                    if (!supportedExts.contains(ext) && !mime.lowercase().startsWith("audio/")) {
                        continue
                    }

                    val stem = displayName.substringBeforeLast('.')
                    val dupMatch = Regex("^([12])\\s+(\\d+)\\s+(.+)$").find(stem.trim())
                    val ordMatch = Regex("^(\\d+)\\s+(.+)$").find(stem.trim())
                    val dupPrefix = dupMatch?.groupValues?.get(1)?.toIntOrNull()
                    val orderNum = dupMatch?.groupValues?.get(2)?.toIntOrNull()
                        ?: ordMatch?.groupValues?.get(1)?.toIntOrNull()
                        ?: Int.MAX_VALUE
                    val cleanStem = dupMatch?.groupValues?.get(3)?.trim()
                        ?: ordMatch?.groupValues?.get(2)?.trim()
                        ?: stem.trim()

                    rawDocs.add(
                        SafDocEntry(
                            docId = docId,
                            uri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId),
                            displayName = displayName,
                            mimeType = mime,
                            sizeBytes = size.coerceAtLeast(0L),
                            orderNum = orderNum,
                            dupPrefix = dupPrefix,
                            cleanStem = cleanStem,
                        )
                    )
                }
            }
        }

        enumerateDir(treeDocId, collectSubDirs = true)
        if (rawDocs.isEmpty() && subFolders.isNotEmpty()) {
            for (subDocId in subFolders) {
                enumerateDir(subDocId, collectSubDirs = false)
            }
        }

        val canonicalKeys = HashSet<String>()
        for (doc in rawDocs) {
            if (doc.dupPrefix == null) {
                canonicalKeys.add("${doc.orderNum}|${foldForMatch(doc.cleanStem)}")
            }
        }

        val sortedDocs = rawDocs
            .filter { doc ->
                doc.dupPrefix == null || !canonicalKeys.contains("${doc.orderNum}|${foldForMatch(doc.cleanStem)}")
            }
            .sortedWith(compareBy<SafDocEntry> { it.orderNum }.thenBy { it.displayName.lowercase() })

        if (sortedDocs.isEmpty()) {
            throw IllegalStateException("No supported audio files found in selected folder")
        }

        if (!destDir.exists()) {
            destDir.mkdirs()
        }

        val tracksArray = JSONArray()
        val seenMetaKeys = HashSet<String>()

        for (doc in sortedDocs) {
            val ext = doc.displayName.substringAfterLast('.', "").lowercase()
                .ifBlank { extensionFromMimeLocal(doc.mimeType) }
            val fileHash = sha1Hex16("${doc.displayName}|${doc.sizeBytes}")
            val trackId = "local_$fileHash"
            val destFile = File(destDir, "local_${trackId}.$ext")

            val actualSize = if (destFile.exists() && doc.sizeBytes > 0L && destFile.length() == doc.sizeBytes) {
                destFile.length()
            } else {
                val input = resolver.openInputStream(doc.uri)
                    ?: throw IllegalStateException("Unable to read ${doc.displayName}")
                val tempFile = File(destDir, "${destFile.name}.tmp")
                var copiedBytes = 0L
                input.use { src ->
                    FileOutputStream(tempFile).use { dst ->
                        val buffer = ByteArray(64 * 1024)
                        while (true) {
                            val read = src.read(buffer)
                            if (read < 0) break
                            dst.write(buffer, 0, read)
                            copiedBytes += read
                        }
                    }
                }
                if (destFile.exists()) {
                    destFile.delete()
                }
                if (!tempFile.renameTo(destFile)) {
                    tempFile.copyTo(destFile, overwrite = true)
                    tempFile.delete()
                }
                copiedBytes
            }

            val meta = extractLocalAudioMeta(destFile, doc.cleanStem, ext, doc.mimeType)
            val dedupKey = "${foldForMatch(meta.title)}|${foldForMatch(meta.artists.joinToString(","))}"
            if (!seenMetaKeys.add(dedupKey)) {
                continue
            }

            val item = JSObject()
            item.put("id", trackId)
            item.put("title", meta.title)
            val artistsArr = JSONArray()
            meta.artists.forEach { artistsArr.put(it) }
            item.put("artists", artistsArr)
            item.put("album", meta.album ?: JSONObject.NULL)
            item.put("durationMs", meta.durationMs)
            item.put("filePath", destFile.absolutePath)
            item.put("mimeType", meta.mimeType)
            item.put("bitrate", meta.bitrate)
            item.put("fileSize", actualSize)
            tracksArray.put(item)
        }

        if (tracksArray.length() == 0) {
            throw IllegalStateException("No playable audio tracks imported from folder")
        }

        val result = JSObject()
        result.put("folderName", folderName)
        result.put("tracks", tracksArray)
        return result
    }

    private fun querySafDisplayName(
        resolver: android.content.ContentResolver,
        treeUri: Uri,
        docId: String,
    ): String? {
        return runCatching {
            val docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId)
            resolver.query(
                docUri,
                arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME),
                null,
                null,
                null
            )?.use { cursor ->
                if (cursor.moveToFirst() && !cursor.isNull(0)) {
                    cursor.getString(0)?.takeIf { it.isNotBlank() }
                } else {
                    null
                }
            }
        }.getOrNull()
    }

    private data class ExtractedLocalMeta(
        val title: String,
        val artists: List<String>,
        val album: String?,
        val durationMs: Long,
        val mimeType: String,
        val bitrate: Int,
    )

    private fun extractLocalAudioMeta(
        file: File,
        cleanStem: String,
        ext: String,
        fallbackDocMime: String,
    ): ExtractedLocalMeta {
        val retriever = MediaMetadataRetriever()
        var rawTitle: String? = null
        var rawArtist: String? = null
        var rawAlbum: String? = null
        var durationMs = 0L
        var bitrateKbps = 128
        var retrieverMime: String? = null

        try {
            retriever.setDataSource(file.absolutePath)
            rawTitle = sanitizeTag(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE))
            rawArtist = sanitizeTag(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST))
                ?: sanitizeTag(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUMARTIST))
            rawAlbum = sanitizeTag(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM))
            durationMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
                ?.toLongOrNull()?.coerceAtLeast(0L) ?: 0L
            val rawBps = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_BITRATE)?.toLongOrNull()
            if (rawBps != null && rawBps > 0L) {
                bitrateKbps = ((rawBps + 500L) / 1000L).toInt().coerceAtLeast(1)
            }
            retrieverMime = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_MIMETYPE)
                ?.trim()?.takeIf { it.startsWith("audio/") }
        } catch (e: Exception) {
            Log.w("AudioPlugin", "MediaMetadataRetriever failed for ${file.name}: ${e.message}")
        } finally {
            runCatching { retriever.release() }
        }

        val (inferredTitle, inferredArtists) = inferTitleArtistFromStem(cleanStem)
        val finalTitle = rawTitle ?: inferredTitle
        val finalArtists = when {
            rawArtist != null -> rawArtist.split(",", ";")
                .map { it.trim() }
                .filter { it.isNotEmpty() }
                .ifEmpty { listOf(rawArtist) }
            inferredArtists.isNotEmpty() -> inferredArtists
            else -> listOf("Unknown Artist")
        }

        val mime = retrieverMime
            ?: mimeTypeFromExtLocal(ext).ifBlank { fallbackDocMime.ifBlank { "audio/mp4" } }

        return ExtractedLocalMeta(
            title = finalTitle,
            artists = finalArtists,
            album = rawAlbum,
            durationMs = durationMs,
            mimeType = mime,
            bitrate = bitrateKbps,
        )
    }

    private fun sanitizeTag(raw: String?): String? {
        val trimmed = raw?.trim().orEmpty()
        if (trimmed.isEmpty()) return null
        val lower = trimmed.lowercase()
        if (lower == "null" || lower == "none" || lower == "unknown" || lower == "<unknown>") {
            return null
        }
        return trimmed
    }

    private fun inferTitleArtistFromStem(cleanStem: String): Pair<String, List<String>> {
        val idx = cleanStem.indexOf(" - ")
        if (idx > 0) {
            val left = cleanStem.substring(0, idx).trim()
            val right = cleanStem.substring(idx + 3).trim()
            if (left.isNotEmpty() && right.isNotEmpty()) {
                val artists = left.split(Regex(",|&|\\bfeat\\.?\\b|\\bft\\.?\\b", RegexOption.IGNORE_CASE))
                    .map { it.trim() }
                    .filter { it.isNotEmpty() }
                return Pair(right, artists)
            }
        }
        return Pair(cleanStem.ifBlank { "Untitled Track" }, emptyList())
    }

    private fun foldForMatch(text: String): String {
        val nfkc = Normalizer.normalize(text, Normalizer.Form.NFKC)
        val nfkd = Normalizer.normalize(nfkc, Normalizer.Form.NFKD)
        val noMarks = Regex("\\p{Mn}+").replace(nfkd, "")
        return noMarks.lowercase().replace(Regex("[^a-z0-9]+"), " ").trim()
    }

    private fun sha1Hex16(input: String): String {
        val digest = MessageDigest.getInstance("SHA-1").digest(input.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }.take(16)
    }

    private fun extensionFromMimeLocal(mime: String): String {
        val m = mime.lowercase()
        return when {
            m.contains("flac") -> "flac"
            m.contains("mpeg") || m.contains("mp3") -> "mp3"
            m.contains("ogg") || m.contains("opus") -> "ogg"
            m.contains("wav") -> "wav"
            m.contains("webm") -> "webm"
            else -> "m4a"
        }
    }

    private fun mimeTypeFromExtLocal(ext: String): String {
        return when (ext.lowercase()) {
            "m4a", "aac", "mp4" -> "audio/mp4"
            "mp3" -> "audio/mpeg"
            "flac" -> "audio/flac"
            "ogg", "opus" -> "audio/ogg"
            "wav" -> "audio/wav"
            "webm" -> "audio/webm"
            else -> "audio/mp4"
        }
    }

    @Command
    fun installApk(invoke: Invoke) {
        val args = try {
            invoke.parseArgs(InstallApkArgs::class.java)
        } catch (e: Exception) {
            invoke.reject("Invalid installApk arguments: ${e.message}", e)
            return
        }

        val path = args.apkPath?.trim().orEmpty()
        if (path.isEmpty()) {
            invoke.reject("installApk requires a non-empty apkPath")
            return
        }

        val apkFile = File(path)
        if (!apkFile.exists() || !apkFile.isFile) {
            invoke.reject("Update APK file not found at $path")
            return
        }

        installIfSameApp(activity, apkFile, invoke, mainHandler) {
            if (isDestroyed) {
                invoke.reject("AudioPlugin has been destroyed")
                return@installIfSameApp
            }

            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                    !activity.packageManager.canRequestPackageInstalls()
                ) {
                    val permIntent = Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:${activity.packageName}")
                    ).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    activity.startActivity(permIntent)
                    val res = JSObject()
                    res.put("status", "PERMISSION_REQUIRED")
                    invoke.resolve(res)
                    return@installIfSameApp
                }

                val apkUri = FileProvider.getUriForFile(
                    activity,
                    "${activity.packageName}.fileprovider",
                    apkFile
                )
                val installIntent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(apkUri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                activity.startActivity(installIntent)
                val res = JSObject()
                res.put("status", "INSTALLER_LAUNCHED")
                invoke.resolve(res)
            } catch (e: Exception) {
                invoke.reject("Failed to launch APK installer: ${e.message}", e)
            }
        }
    }

    /** Single path for manual and automatic updates; updateExecutor serializes callers. */
    private fun runYtDlpUpdate(): String {
        ensureYtDlpInitialized()
        lastUpdateAttemptMs = System.currentTimeMillis()
        val binary = File(
            activity.noBackupFilesDir,
            "${YoutubeDL.baseName}/${YoutubeDL.ytdlpDirName}/${YoutubeDL.ytdlpBin}"
        )
        val status = YtDlpUpdater.update(binary, YtDlpUpdater::openReleaseFile, swap = ::swapYtDlpWhenIdle)
        if (status != "SKIPPED_BUSY") {
            activity.getSharedPreferences(YTDLP_PREFS, Context.MODE_PRIVATE)
                .edit().putLong(PREF_UPDATE_OK_MS, System.currentTimeMillis()).apply()
        }
        Log.i("AudioPlugin", "yt-dlp update finished: $status")
        return status
    }

    /** Runs [replace] while no resolve is active, then makes the workers load the new file. */
    private fun swapYtDlpWhenIdle(replace: () -> Unit): Boolean {
        val writeLock = ytdlpSwapLock.writeLock()
        // Poll (not a timed tryLock, which would queue and block new resolves) for a quiet moment.
        val giveUpAt = SystemClock.elapsedRealtime() + YtDlpPolicy.TOTAL_BUDGET_MS + 10_000L
        while (!writeLock.tryLock()) {
            if (SystemClock.elapsedRealtime() >= giveUpAt) return false
            Thread.sleep(250)
        }
        try {
            replace()
            allWorkers.forEach { it.restart() }
            runCatching { File(activity.cacheDir, "ytdlp-cache").deleteRecursively() }
        } finally {
            writeLock.unlock()
        }
        return true
    }

    /** Background update, rate limited; a failure leaves the current version untouched. */
    private fun scheduleYtDlpUpdate(force: Boolean) {
        if (isDestroyed) return
        val lastOk = activity.getSharedPreferences(YTDLP_PREFS, Context.MODE_PRIVATE).getLong(PREF_UPDATE_OK_MS, 0L)
        if (!YtDlpPolicy.updateDue(System.currentTimeMillis(), lastOk, lastUpdateAttemptMs, force)) return
        if (updateRunning.get() || !updateQueued.compareAndSet(false, true)) return
        runCatching {
            updateExecutor.execute {
                try {
                    runYtDlpUpdate()
                } catch (e: Exception) {
                    Log.w("AudioPlugin", "background yt-dlp update failed: ${e.message}")
                } finally {
                    updateQueued.set(false)
                }
            }
        }.onFailure { updateQueued.set(false) }
    }

    @Command
    fun updateYtDlp(invoke: Invoke) {
        if (updateQueued.get() || !updateRunning.compareAndSet(false, true)) {
            invoke.resolve(JSObject().apply { put("status", "ALREADY_RUNNING") })
            return
        }
        updateExecutor.execute {
            try {
                val status = runYtDlpUpdate()
                val result = JSObject()
                result.put("status", status)
                invoke.resolve(result)
            } catch (e: Exception) {
                invoke.reject("yt-dlp update failed: ${e.message}", e)
            } finally {
                updateRunning.set(false)
            }
        }
    }

    @Suppress("OVERRIDE_DEPRECATION")
    override fun onDestroy() {
        mainExecutor.execute {
            isDestroyed = true
            controllerFuture?.let { MediaController.releaseFuture(it) }
            controllerFuture = null
        }
        playbackWorker.shutdown()
        backgroundWorkerPool.forEach { it.shutdown() }
        playbackExecutor.shutdownNow()
        backgroundExecutor.shutdownNow()
        maintenanceExecutor.shutdownNow()
        updateExecutor.shutdownNow()
        cliFallbackExecutor.shutdownNow()
        super.onDestroy()
    }
}
