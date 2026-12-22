package com.cueform.audio

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.util.Log
import android.view.KeyEvent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import java.io.File

private const val PREFS = "cueform_resume"
private const val CHANNEL = "cueform_resume"
private const val NOTIFICATION_ID = 4783

/** The last loaded song, kept on disk so it survives the process. */
internal object ResumeStore {
    /** [item] is null for a stream: its address expires and only the app can fetch a new one. */
    class Saved(val title: String, val item: MediaItem?, val positionMs: Long, val volume: Float)

    private fun prefs(context: Context) =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun save(context: Context, item: MediaItem, positionMs: Long, volume: Float) {
        val uri = item.localConfiguration?.uri
        val metadata = item.mediaMetadata
        // Stream addresses and their request headers are never written to disk.
        val path = if (uri?.scheme == "file") uri.path else null
        prefs(context).edit()
            .putString("path", path)
            .putString("mimeType", item.localConfiguration?.mimeType)
            .putString("title", metadata.title?.toString())
            .putString("artist", metadata.artist?.toString())
            .putString("album", metadata.albumTitle?.toString())
            .putString("artwork", metadata.artworkUri?.toString())
            .putLong("positionMs", positionMs)
            .putFloat("volume", volume)
            .apply()
    }

    fun load(context: Context): Saved? {
        val prefs = prefs(context)
        val title = prefs.getString("title", null) ?: return null
        val item = prefs.getString("path", null)
            ?.let { File(it) }
            ?.takeIf { it.exists() }
            ?.let { file ->
                val metadata = MediaMetadata.Builder()
                    .setTitle(title)
                    .setArtist(prefs.getString("artist", null))
                    .setAlbumTitle(prefs.getString("album", null))
                    .setArtworkUri(prefs.getString("artwork", null)?.let { Uri.parse(it) })
                    .build()
                MediaItem.Builder()
                    .setMediaId(Uri.fromFile(file).toString())
                    .setUri(Uri.fromFile(file))
                    .setMimeType(prefs.getString("mimeType", null))
                    .setMediaMetadata(metadata)
                    .build()
            }
        return Saved(title, item, prefs.getLong("positionMs", 0L), prefs.getFloat("volume", 1.0f))
    }

    fun clear(context: Context) {
        prefs(context).edit().clear().apply()
    }

    fun cancelNotification(context: Context) {
        NotificationManagerCompat.from(context).cancel(NOTIFICATION_ID)
    }

    /** Offers to open the app, for a song the service cannot play without it. */
    fun showOpenAppNotification(context: Context, title: String) {
        val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.getSystemService(NotificationManager::class.java)?.createNotificationChannel(
                NotificationChannel(CHANNEL, "Resume playback", NotificationManager.IMPORTANCE_LOW)
            )
        }
        val icon = context.resources.getIdentifier("ic_stat_cueform", "drawable", context.packageName)
        val notification = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(if (icon != 0) icon else android.R.drawable.ic_media_play)
            .setContentTitle("Open Cueform to resume")
            .setContentText(title)
            .setContentIntent(
                PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_IMMUTABLE)
            )
            .setAutoCancel(true)
            .build()
        try {
            NotificationManagerCompat.from(context).notify(NOTIFICATION_ID, notification)
        } catch (_: SecurityException) {
            // POST_NOTIFICATIONS not granted
        }
    }
}

/**
 * Receives a headset or Bluetooth Play press when no media session is alive. The service is only
 * started when it can actually play: started in the foreground with nothing to play, Android would
 * crash it. Media3's own receiver cannot make that check, as it gives subclasses no context.
 */
class CueformMediaButtonReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_MEDIA_BUTTON) return
        @Suppress("DEPRECATION")
        val key = intent.getParcelableExtra<KeyEvent>(Intent.EXTRA_KEY_EVENT) ?: return
        if (key.action != KeyEvent.ACTION_DOWN || key.repeatCount != 0) return
        if (key.keyCode != KeyEvent.KEYCODE_MEDIA_PLAY &&
            key.keyCode != KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE &&
            key.keyCode != KeyEvent.KEYCODE_HEADSETHOOK
        ) {
            return
        }

        // With the app running, the player can fetch a fresh stream address itself.
        if (!PlaybackBridgeState.appAttached.get()) {
            val saved = ResumeStore.load(context) ?: return
            if (saved.item == null) {
                ResumeStore.showOpenAppNotification(context, saved.title)
                return
            }
        }

        try {
            ContextCompat.startForegroundService(
                context,
                Intent(intent).setClass(context, PlaybackService::class.java)
            )
        } catch (e: IllegalStateException) {
            Log.w("CueformPlayback", "Could not start playback from a media button: ${e.message}")
        }
    }
}
