package com.cueform

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import android.util.Log
import android.webkit.MimeTypeMap
import java.io.File

/** Songs another app shares with Cueform: copied while the leave to read them lasts. */
object SharedSongs {
  private val KNOWN = setOf("mp3", "m4a", "flac", "ogg", "opus", "wav", "aac", "webm")

  fun from(intent: Intent): List<Uri> {
    @Suppress("DEPRECATION")
    val found: List<Uri> = when (intent.action) {
      Intent.ACTION_SEND ->
        listOfNotNull(
          if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
          else intent.getParcelableExtra(Intent.EXTRA_STREAM),
        )
      Intent.ACTION_SEND_MULTIPLE ->
        (
          if (Build.VERSION.SDK_INT >= 33) intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
          else intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM)
        ).orEmpty()
      else -> emptyList()
    }
    return found
  }

  /** `shared-inbox` in the app's data folder is where `src/shared.rs` looks. */
  fun copy(context: Context, uris: List<Uri>) {
    val inbox = File(context.applicationInfo.dataDir, "shared-inbox").apply { mkdirs() }
    for (uri in uris) {
      // Only content another app hands over: never a path, never our own files.
      if (uri.scheme != ContentResolver.SCHEME_CONTENT) continue
      if (uri.authority.orEmpty().substringAfterLast('@').startsWith(context.packageName)) continue
      var part: File? = null
      try {
        val name = nameFor(context, uri) ?: continue
        val input = context.contentResolver.openInputStream(uri) ?: continue
        part = File.createTempFile("song", ".part", inbox)
        input.use { from -> part.outputStream().use { to -> from.copyTo(to) } }
        place(part, inbox, name)
      } catch (e: Exception) {
        Log.w("Cueform", "Could not copy a shared song", e)
        part?.delete()
      }
    }
  }

  /** Gives a finished copy its name. Two songs called the same keep both: a folder sets one apart. */
  @Synchronized
  private fun place(part: File, inbox: File, name: String) {
    var target = File(inbox, name)
    var number = 2
    // Not a number in the name: the name is how the library knows a song it already has.
    while (target.exists()) target = File(File(inbox, "${number++}").apply { mkdirs() }, name)
    part.renameTo(target)
  }

  /** At most [bytes] of UTF-8, cut from the front so that the ending stays. */
  private fun shortened(name: String, bytes: Int): String {
    var kept = name
    while (kept.toByteArray().size > bytes) kept = kept.substring(kept.offsetByCodePoints(0, 1))
    return kept
  }

  /** The sender's file name, made safe, with an ending the library knows. Null for anything else. */
  private fun nameFor(context: Context, uri: Uri): String? {
    val sent = context.contentResolver
      .query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
      ?.use { if (it.moveToFirst()) it.getString(0) else null }
      ?: uri.lastPathSegment
      ?: return null
    val safe = shortened(sent.substringAfterLast('/').substringAfterLast('\\').trimStart('.'), 200)
    if (safe.substringAfterLast('.', "").lowercase() in KNOWN) return safe
    val type = context.contentResolver.getType(uri) ?: return null
    val ending = MimeTypeMap.getSingleton().getExtensionFromMimeType(type)
    return if (ending != null && ending in KNOWN) "$safe.$ending" else null
  }
}
