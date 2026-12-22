package com.cueform.audio

import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.security.MessageDigest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class YtDlpUpdaterTest {
    private val payload = "new".toByteArray()
    private val hash = MessageDigest.getInstance("SHA-256").digest(payload).joinToString("") { "%02x".format(it) }
    private val good = "$hash  yt-dlp\n"

    private fun release(sums: String) = { name: String ->
        ByteArrayInputStream(if (name == "SHA2-256SUMS") sums.toByteArray() else payload)
    }

    private fun installed(): File =
        File(Files.createTempDirectory("ytdlp").toFile(), "yt-dlp").apply { writeText("old") }

    private fun now(replace: () -> Unit): Boolean {
        replace()
        return true
    }

    private fun assertUnchanged(dest: File) {
        assertEquals("old", dest.readText())
        assertEquals(listOf("yt-dlp"), dest.parentFile!!.list()!!.toList())
    }

    @Test
    fun installsOnlyAVerifiedDownload() {
        val dest = installed()
        assertEquals("DONE", YtDlpUpdater.update(dest, release(good), swap = ::now))
        assertEquals("new", dest.readText())
        assertEquals("ALREADY_UP_TO_DATE", YtDlpUpdater.update(dest, release(good), swap = ::now))
    }

    @Test
    fun badChecksumMissingEntryOrOversizeKeepTheOldFile() {
        val wrong = "${"0".repeat(64)}  yt-dlp\n"
        val other = "$hash  yt-dlp.exe\n"
        for ((sums, max) in listOf(wrong to 100L, other to 100L, good to 2L)) {
            val dest = installed()
            // A 2-byte cap would also reject hashing the 3-byte old file.
            if (max < 3) dest.delete()
            assertThrows(IOException::class.java) {
                YtDlpUpdater.update(dest, release(sums), max, ::now)
            }
            if (max >= 3) assertUnchanged(dest) else assertEquals(0, dest.parentFile!!.list()!!.size)
        }
    }

    @Test
    fun busyKeepsTheOldFile() {
        val dest = installed()
        assertEquals("SKIPPED_BUSY", YtDlpUpdater.update(dest, release(good)) { false })
        assertUnchanged(dest)
    }
}
