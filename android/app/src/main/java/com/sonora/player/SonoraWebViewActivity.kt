package com.sonora.player

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat

class SonoraWebViewActivity : ComponentActivity() {

    private var webView: WebView? = null

    private val overlayPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) {
        SonoraPlaybackRepository.refreshOverlayPermission(this)
        SonoraMediaService.dispatchCommand(this, SonoraMediaService.ACTION_UPDATE_ISLAND_STATE)
    }

    private val notificationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { _ ->
        // Playback continues normally even if notifications are declined
    }

    private val nativeEventListener: (String) -> Unit = { eventJson ->
        runOnUiThread {
            val view = webView ?: return@runOnUiThread
            view.evaluateJavascript(
                "window.__sonoraReceiveNativeEvent && window.__sonoraReceiveNativeEvent($eventJson);",
                null
            )
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        window.statusBarColor = Color.parseColor("#070709")
        window.navigationBarColor = Color.parseColor("#070709")

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(
                    this,
                    Manifest.permission.POST_NOTIFICATIONS
                ) != PackageManager.PERMISSION_GRANTED
            ) {
                notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }

        val targetUrl = BuildConfig.SONORA_WEB_URL
        SonoraPlaybackRepository.webAppOrigin = targetUrl
        SonoraPlaybackRepository.refreshOverlayPermission(this)

        val createdWebView = WebView(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.parseColor("#070709"))

            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                mediaPlaybackRequiresUserGesture = false
                useWideViewPort = true
                loadWithOverviewMode = true
                allowFileAccess = false
                allowContentAccess = true
                cacheMode = WebSettings.LOAD_DEFAULT
                mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            }

            CookieManager.getInstance().apply {
                setAcceptCookie(true)
                setAcceptThirdPartyCookies(this@apply, true)
            }

            addJavascriptInterface(
                SonoraJsBridge(
                    context = applicationContext,
                    onRequestOverlayPermission = { launchOverlayPermissionSettings() }
                ),
                "SonoraAndroidBridge"
            )

            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(
                    view: WebView?,
                    request: WebResourceRequest?
                ): Boolean {
                    val uri = request?.url ?: return false
                    val targetHost = Uri.parse(targetUrl).host
                    val isSameAppHost = uri.host == targetHost
                    val isGoogleAuth = uri.host?.endsWith("google.com") == true ||
                        uri.host?.endsWith("googleapis.com") == true ||
                        uri.host?.endsWith("firebaseapp.com") == true
                    if (isSameAppHost || isGoogleAuth) {
                        return false
                    }
                    runCatching {
                        startActivity(Intent(Intent.ACTION_VIEW, uri))
                    }
                    return true
                }
            }

            webChromeClient = WebChromeClient()
            loadUrl(targetUrl)
        }

        webView = createdWebView
        setContentView(createdWebView)
        SonoraPlaybackRepository.registerWebEventListener(nativeEventListener)

        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    val current = webView
                    if (current != null && current.canGoBack()) {
                        current.goBack()
                    } else {
                        moveTaskToBack(true)
                    }
                }
            }
        )
    }

    override fun onResume() {
        super.onResume()
        SonoraPlaybackRepository.refreshOverlayPermission(this)
        SonoraMediaService.dispatchCommand(this, SonoraMediaService.ACTION_UPDATE_ISLAND_STATE)
    }

    private fun launchOverlayPermissionSettings() {
        if (Settings.canDrawOverlays(this)) {
            SonoraPlaybackRepository.refreshOverlayPermission(this)
            return
        }
        runOnUiThread {
            val intent = Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:$packageName")
            )
            overlayPermissionLauncher.launch(intent)
        }
    }

    override fun onDestroy() {
        SonoraPlaybackRepository.unregisterWebEventListener(nativeEventListener)
        webView?.let {
            it.removeJavascriptInterface("SonoraAndroidBridge")
            it.destroy()
        }
        webView = null
        super.onDestroy()
    }
}
