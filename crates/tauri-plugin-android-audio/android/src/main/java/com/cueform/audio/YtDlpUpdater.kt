package com.cueform.audio

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.URL
import java.security.MessageDigest
import javax.net.ssl.HttpsURLConnection

/**
 * Updates the `yt-dlp` zipimport binary, installing it only when it matches the release's
 * `SHA2-256SUMS` (the same check as desktop_ytdlp.rs). Used instead of the library's
 * `updateYoutubeDL`, which verifies nothing. Kept free of Android types so JVM tests can run it.
 */
internal object YtDlpUpdater {
    private const val RELEASE_URL = "https://github.com/yt-dlp/yt-dlp/releases/latest/download"
    private const val ASSET = "yt-dlp"
    private const val SUMS = "SHA2-256SUMS"
    private const val PART_SUFFIX = ".part"

    /** The asset is a few MB. */
    private const val MAX_ASSET_BYTES = 50L * 1024 * 1024
    private const val MAX_SUMS_BYTES = 64L * 1024
    private const val MAX_DOWNLOAD_MS = 5L * 60 * 1000

    /** Opens a file of the latest release over HTTPS. */
    fun openReleaseFile(name: String): InputStream {
        val connection = URL("$RELEASE_URL/$name").openConnection() as HttpsURLConnection
        connection.connectTimeout = 10_000
        connection.readTimeout = 15_000
        connection.setRequestProperty("User-Agent", "Cueform/1.0")
        val code = connection.responseCode
        if (code != HttpsURLConnection.HTTP_OK || connection.url.protocol != "https") {
            connection.disconnect()
            throw IOException("yt-dlp download failed with HTTP $code")
        }
        return connection.inputStream
    }

    /**
     * Brings [dest] up to date. [swap] must call its argument at a moment when nothing is using
     * yt-dlp and return true, or return false without calling it. On any failure [dest] stays
     * as it was.
     *
     * @return `DONE`, `ALREADY_UP_TO_DATE` or `SKIPPED_BUSY`
     */
    fun update(
        dest: File,
        open: (String) -> InputStream,
        maxBytes: Long = MAX_ASSET_BYTES,
        swap: (() -> Unit) -> Boolean,
    ): String {
        val sums = java.io.ByteArrayOutputStream()
        open(SUMS).use { copyCapped(it, sums, MAX_SUMS_BYTES) }
        val expected = expectedSha256(sums.toString("UTF-8"), ASSET)
            ?: throw IOException("no checksum published for $ASSET")
        if (dest.isFile && dest.inputStream().use { copyCapped(it, null, maxBytes) } == expected) {
            return "ALREADY_UP_TO_DATE"
        }

        val dir = dest.parentFile ?: throw IOException("yt-dlp path has no directory")
        // Left behind if the process was killed during an earlier download.
        dir.listFiles()?.filter { it.name.endsWith(PART_SUFFIX) }?.forEach { it.delete() }
        val part = File.createTempFile(ASSET, PART_SUFFIX, dir)
        try {
            val actual = open(ASSET).use { input ->
                FileOutputStream(part).use { output ->
                    val digest = copyCapped(input, output, maxBytes)
                    output.fd.sync()
                    digest
                }
            }
            if (actual != expected) throw IOException("yt-dlp download failed its checksum")
            val swapped = swap {
                // A rename replaces the old file in one step.
                if (!part.renameTo(dest)) throw IOException("failed to install the yt-dlp update")
            }
            return if (swapped) "DONE" else "SKIPPED_BUSY"
        } finally {
            part.delete()
        }
    }

    /** Looks up [asset] in a `SHA2-256SUMS` list (`<hex>  <name>` per line). */
    fun expectedSha256(sums: String, asset: String): String? =
        sums.lineSequence().firstNotNullOfOrNull { line ->
            val fields = line.trim().split(Regex("\\s+"), limit = 2)
            if (fields.size == 2 && fields[1].trimStart('*') == asset && fields[0].length == 64) {
                fields[0].lowercase()
            } else {
                null
            }
        }

    /** Copies at most [max] bytes (failing beyond that) and returns their SHA-256 in hex. */
    private fun copyCapped(input: InputStream, output: OutputStream?, max: Long): String {
        val digest = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(64 * 1024)
        val startedAt = System.nanoTime()
        var total = 0L
        while (true) {
            val count = input.read(buffer)
            if (count < 0) break
            total += count
            if (total > max) throw IOException("yt-dlp download is larger than expected")
            if ((System.nanoTime() - startedAt) / 1_000_000 > MAX_DOWNLOAD_MS) {
                throw IOException("yt-dlp download took too long")
            }
            digest.update(buffer, 0, count)
            output?.write(buffer, 0, count)
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }
}
