package com.cueform.audio

import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.os.Build
import android.os.Handler
import app.tauri.plugin.Invoke
import java.io.File
import kotlin.concurrent.thread

/**
 * Checks the downloaded update off the main thread (it reads the whole APK), then runs
 * [install] on [handler]. A check that itself crashes does not block updating: Android
 * still refuses an update signed with a different key.
 */
internal fun installIfSameApp(
    context: Context,
    apk: File,
    invoke: Invoke,
    handler: Handler,
    install: () -> Unit
) {
    thread(name = "cueform-apk-check") {
        val rejection = runCatching { apkRejection(context, apk) }.getOrNull()
        if (rejection != null) {
            invoke.reject(rejection)
        } else {
            handler.post { install() }
        }
    }
}

/** Why this APK must not be installed over the running app, or null if it may. */
@Suppress("DEPRECATION")
private fun apkRejection(context: Context, apk: File): String? {
    val pm = context.packageManager
    // Some Android versions only read an APK file's certificates with GET_SIGNATURES.
    var flags = PackageManager.GET_SIGNATURES
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        flags = flags or PackageManager.GET_SIGNING_CERTIFICATES
    }
    val update = pm.getPackageArchiveInfo(apk.absolutePath, flags)
        ?: pm.getPackageArchiveInfo(apk.absolutePath, 0)
        ?: return "The downloaded update is not a readable APK"
    if (update.packageName != context.packageName) {
        return "The downloaded update is a different app"
    }
    val mine = signersOf(pm.getPackageInfo(context.packageName, flags))
    val theirs = signersOf(update)
    if (mine.isNotEmpty() && theirs.isNotEmpty() && mine.none { it in theirs }) {
        return "The downloaded update is signed with a different key"
    }
    return null
}

/** Current signers, plus earlier ones after a key rotation. Empty if Android reports none. */
@Suppress("DEPRECATION")
private fun signersOf(info: PackageInfo): Set<Signature> {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        info.signingInfo?.let { signing ->
            val certs = if (signing.hasMultipleSigners()) {
                signing.apkContentsSigners
            } else {
                signing.signingCertificateHistory
            }
            if (!certs.isNullOrEmpty()) return certs.toSet()
        }
    }
    return info.signatures?.toSet().orEmpty()
}
