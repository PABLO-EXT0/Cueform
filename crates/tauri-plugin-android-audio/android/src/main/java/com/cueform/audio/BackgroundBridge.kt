package com.cueform.audio

import android.os.Handler
import android.os.Looper
import android.util.Log
import app.tauri.plugin.Invoke
import org.json.JSONObject
import org.json.JSONTokener
import java.lang.reflect.InvocationTargetException
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

/**
 * Lets Rust call [AudioPlugin] commands when no Activity is alive. Music keeps playing after the
 * app is swiped from recents, and the Rust queue still needs to load tracks and poll position then.
 * Tauri's own route goes through the Activity, so it cannot be used there.
 */
object BackgroundBridge {
    private const val TAG = "BackgroundBridge"
    private const val TIMEOUT_SECONDS = 120L

    @Volatile
    private var plugin: AudioPlugin? = null

    fun register(plugin: AudioPlugin) {
        this.plugin = plugin
        try {
            nativeAttach()
        } catch (e: UnsatisfiedLinkError) {
            Log.w(TAG, "native library not loaded; background commands unavailable: ${e.message}")
        }
    }

    @JvmStatic
    private external fun nativeAttach()

    /**
     * Runs [command] on the plugin's main thread and blocks until it responds. Called from a Rust
     * worker thread only. Returns `{"ok":bool,"data":<raw JSON>}`, which is always valid JSON.
     */
    @JvmStatic
    fun run(command: String, payload: String): String {
        val target = plugin ?: return failure("AudioPlugin is not registered")
        if (Looper.myLooper() == Looper.getMainLooper()) {
            return failure("BackgroundBridge.run must not be called on the main thread")
        }

        val method = try {
            target.javaClass.getMethod(command, Invoke::class.java)
        } catch (_: NoSuchMethodException) {
            return failure("Unknown AudioPlugin command: $command")
        }

        val response = CompletableFuture<String>()
        try {
            val invoke = Invoke(
                0L,
                command,
                0L,
                1L,
                { callback, data -> response.complete(wrap(callback == 0L, data)) },
                payload,
                target.jsonMapper()
            )
            Handler(Looper.getMainLooper()).post {
                try {
                    method.invoke(target, invoke)
                } catch (e: InvocationTargetException) {
                    val cause = e.cause ?: e
                    Log.w(TAG, "$command failed: ${cause.message}")
                    response.complete(failure(cause.message ?: cause.javaClass.simpleName))
                } catch (e: Exception) {
                    response.complete(failure(e.message ?: e.javaClass.simpleName))
                }
            }
        } catch (e: Exception) {
            return failure(e.message ?: e.javaClass.simpleName)
        }

        return try {
            response.get(TIMEOUT_SECONDS, TimeUnit.SECONDS)
        } catch (_: TimeoutException) {
            failure("$command timed out")
        } catch (e: Exception) {
            failure(e.message ?: e.javaClass.simpleName)
        }
    }

    private fun wrap(ok: Boolean, data: String): String {
        val raw = data.trim().ifEmpty { "null" }
        val json = try {
            JSONTokener(raw).nextValue()
            raw
        } catch (_: Exception) {
            JSONObject.quote(raw)
        }
        return "{\"ok\":$ok,\"data\":$json}"
    }

    private fun failure(message: String): String =
        wrap(false, JSONObject().put("message", message).toString())
}
