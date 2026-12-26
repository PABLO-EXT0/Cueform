package com.cueform

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebSettings
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.WindowCompat
import java.lang.ref.WeakReference

class MainActivity : TauriActivity() {
  private var webViewRef: WeakReference<WebView>? = null

  companion object {
    private var sharedWebView: WeakReference<WebView>? = null

    /** True while the phone remote screen is open and connected: volume keys go to the desktop. */
    @Volatile
    var captureVolumeKeys = false

    private fun runJs(js: String) {
      val wv = sharedWebView?.get() ?: return
      wv.post { wv.evaluateJavascript(js, null) }
    }

    /** Notification / widget buttons: toggle, next or prev (fixed names only). */
    fun sendRemoteCommand(name: String) {
      if (name == "toggle" || name == "next" || name == "prev") {
        runJs("window.__cueformRemoteCommand && window.__cueformRemoteCommand('$name')")
      }
    }
  }

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    val code = event.keyCode
    if (captureVolumeKeys && (code == KeyEvent.KEYCODE_VOLUME_UP || code == KeyEvent.KEYCODE_VOLUME_DOWN)) {
      if (event.action == KeyEvent.ACTION_DOWN) {
        val dir = if (code == KeyEvent.KEYCODE_VOLUME_UP) 1 else -1
        runJs("window.__cueformVolumeKey && window.__cueformVolumeKey($dir)")
      }
      return true
    }
    return super.dispatchKeyEvent(event)
  }

  override fun onPause() {
    captureVolumeKeys = false
    super.onPause()
  }

  override fun onStop() {
    captureVolumeKeys = false
    super.onStop()
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    // No side bars, edge stretch or pinch zoom, so it behaves like an app.
    webView.overScrollMode = View.OVER_SCROLL_NEVER
    webView.isVerticalScrollBarEnabled = false
    webView.isHorizontalScrollBarEnabled = false
    webView.settings.setSupportZoom(false)
    sharedWebView = WeakReference(webView)
    webView.addJavascriptInterface(RemoteBridge(applicationContext), "CueformRemoteNative")
    webView.addJavascriptInterface(SystemBarsBridge(this), "CueformSystemBars")
    webView.settings.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
    webView.settings.mediaPlaybackRequiresUserGesture = false
    webViewRef = WeakReference(webView)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    takeShared(intent)
  }

  /** Copies the songs another app shared into the inbox, then tells the window to take them in. */
  private fun takeShared(intent: Intent?) {
    if (intent == null) return
    // Reopening from the recent apps list brings the old intent back, without leave to read it.
    if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
    val uris = SharedSongs.from(intent)
    if (uris.isEmpty()) return
    val context = applicationContext
    Thread {
      SharedSongs.copy(context, uris)
      runJs("window.__cueformSharedSongs && window.__cueformSharedSongs()")
    }.start()
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    // The launch screen is dark: the bar icons start light, and services/systemBars.ts sets them later.
    enableEdgeToEdge(
      statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
      navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
    )
    super.onCreate(savedInstanceState)
    if (savedInstanceState == null) takeShared(intent)

    if (Build.VERSION.SDK_INT >= 33 &&
      checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
    ) {
      requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 4782)
    }

    onBackPressedDispatcher.addCallback(
      this,
      object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
          val webView = webViewRef?.get()
          if (webView == null) {
            moveTaskToBack(true)
            return
          }
          webView.evaluateJavascript(
            "(function(){ return typeof window.__cueformHandleBack === 'function' ? window.__cueformHandleBack() : false; })()"
          ) { result ->
            if (result != "true") {
              runOnUiThread { moveTaskToBack(true) }
            }
          }
        }
      }
    )
  }
}

/** Exposed to JS as `window.CueformSystemBars`: status and navigation bar icons follow the app theme. */
class SystemBarsBridge(activity: Activity) {
  private val activityRef = WeakReference(activity)

  @JavascriptInterface
  fun setDark(dark: Boolean) {
    val activity = activityRef.get() ?: return
    activity.runOnUiThread {
      val bars = WindowCompat.getInsetsController(activity.window, activity.window.decorView)
      bars.isAppearanceLightStatusBars = !dark
      bars.isAppearanceLightNavigationBars = !dark
    }
  }
}
