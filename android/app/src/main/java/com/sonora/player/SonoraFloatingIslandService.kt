package com.sonora.player

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.graphics.PixelFormat
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.provider.Settings
import android.view.Gravity
import android.view.WindowManager
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.ComposeView
import androidx.core.app.NotificationCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.setViewTreeLifecycleOwner
import androidx.lifecycle.setViewTreeViewModelStoreOwner
import androidx.savedstate.SavedStateRegistry
import androidx.savedstate.SavedStateRegistryController
import androidx.savedstate.SavedStateRegistryOwner
import androidx.savedstate.setViewTreeSavedStateRegistryOwner

class SonoraFloatingIslandService :
    Service(),
    LifecycleOwner,
    SavedStateRegistryOwner,
    ViewModelStoreOwner {

    private val lifecycleRegistry = LifecycleRegistry(this)
    private val savedStateController = SavedStateRegistryController.create(this)
    private val store = ViewModelStore()

    override val lifecycle: Lifecycle
        get() = lifecycleRegistry

    override val savedStateRegistry: SavedStateRegistry
        get() = savedStateController.savedStateRegistry

    override val viewModelStore: ViewModelStore
        get() = store

    private var windowManager: WindowManager? = null
    private var composeOverlayView: ComposeView? = null
    private var overlayParams: WindowManager.LayoutParams? = null
    private var isExpandedState by mutableStateOf(false)

    override fun onCreate() {
        super.onCreate()
        savedStateController.performRestore(null)
        lifecycleRegistry.handleLifecycleEvent(Lifecycle.Event.ON_CREATE)
        lifecycleRegistry.handleLifecycleEvent(Lifecycle.Event.ON_START)
        lifecycleRegistry.handleLifecycleEvent(Lifecycle.Event.ON_RESUME)
        windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_HIDE -> {
                removeOverlaySafely()
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_SHOW_OR_UPDATE, null -> {
                if (!Settings.canDrawOverlays(this)) {
                    SonoraPlaybackRepository.refreshOverlayPermission(this)
                    removeOverlaySafely()
                    stopForeground(STOP_FOREGROUND_REMOVE)
                    stopSelf()
                    return START_NOT_STICKY
                }
                startForeground(NOTIFICATION_ID, buildForegroundNotification())
                ensureOverlayAttached()
            }
        }
        return START_STICKY
    }

    private fun ensureOverlayAttached() {
        if (composeOverlayView != null) return

        val screenMetrics = resources.displayMetrics
        val topSafeY = (44f * screenMetrics.density).toInt()

        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            } else {
                @Suppress("DEPRECATION")
                WindowManager.LayoutParams.TYPE_PHONE
            },
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
            x = 0
            y = topSafeY
        }

        val view = ComposeView(this).apply {
            setViewTreeLifecycleOwner(this@SonoraFloatingIslandService)
            setViewTreeSavedStateRegistryOwner(this@SonoraFloatingIslandService)
            setViewTreeViewModelStoreOwner(this@SonoraFloatingIslandService)
            setContent {
                val snapshot by SonoraPlaybackRepository.snapshot.collectAsState()
                if (snapshot.currentTrack != null && snapshot.islandEnabled && !snapshot.islandDismissed) {
                    LiquidGlassFloatingIsland(
                        snapshot = snapshot,
                        isExpanded = isExpandedState,
                        onToggleExpand = { isExpandedState = !isExpandedState },
                        onDragDelta = { dx, dy ->
                            val currentParams = overlayParams ?: return@LiquidGlassFloatingIsland
                            val maxHalfX = (screenMetrics.widthPixels * 0.35f).toInt()
                            val maxY = (screenMetrics.heightPixels * 0.78f).toInt()
                            currentParams.x = (currentParams.x + dx.toInt()).coerceIn(-maxHalfX, maxHalfX)
                            currentParams.y = (currentParams.y + dy.toInt()).coerceIn(topSafeY, maxY)
                            runCatching {
                                windowManager?.updateViewLayout(this, currentParams)
                            }
                        },
                        onDragEnd = {
                            val currentParams = overlayParams ?: return@LiquidGlassFloatingIsland
                            // Gently snap horizontal center when close to top-center notch zone
                            if (kotlin.math.abs(currentParams.x) < (24f * screenMetrics.density)) {
                                currentParams.x = 0
                                runCatching {
                                    windowManager?.updateViewLayout(this, currentParams)
                                }
                            }
                        },
                        onTogglePlayPause = {
                            SonoraMediaService.dispatchCommand(
                                this@SonoraFloatingIslandService,
                                SonoraMediaService.ACTION_TOGGLE
                            )
                        },
                        onNext = {
                            SonoraMediaService.dispatchCommand(
                                this@SonoraFloatingIslandService,
                                SonoraMediaService.ACTION_NEXT
                            )
                        },
                        onPrevious = {
                            SonoraMediaService.dispatchCommand(
                                this@SonoraFloatingIslandService,
                                SonoraMediaService.ACTION_PREVIOUS
                            )
                        },
                        onSeekTo = { positionMs ->
                            val bundle = Bundle().apply {
                                putLong(SonoraMediaService.EXTRA_POSITION_MS, positionMs)
                            }
                            SonoraMediaService.dispatchCommand(
                                this@SonoraFloatingIslandService,
                                SonoraMediaService.ACTION_SEEK,
                                bundle
                            )
                        },
                        onOpenApp = {
                            val openIntent = Intent(
                                this@SonoraFloatingIslandService,
                                SonoraWebViewActivity::class.java
                            ).apply {
                                flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                                    Intent.FLAG_ACTIVITY_SINGLE_TOP or
                                    Intent.FLAG_ACTIVITY_CLEAR_TOP
                            }
                            startActivity(openIntent)
                        },
                        onDismiss = {
                            isExpandedState = false
                            SonoraPlaybackRepository.dismissIslandForCurrentSession()
                            removeOverlaySafely()
                            stopForeground(STOP_FOREGROUND_REMOVE)
                            stopSelf()
                        }
                    )
                }
            }
        }

        overlayParams = params
        composeOverlayView = view
        runCatching {
            windowManager?.addView(view, params)
        }.onFailure {
            composeOverlayView = null
            overlayParams = null
        }
    }

    private fun removeOverlaySafely() {
        val view = composeOverlayView ?: return
        runCatching {
            windowManager?.removeViewImmediate(view)
        }
        composeOverlayView = null
        overlayParams = null
    }

    private fun buildForegroundNotification(): Notification {
        val channelId = "sonora_floating_island"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java)
            if (nm.getNotificationChannel(channelId) == null) {
                val channel = NotificationChannel(
                    channelId,
                    getString(R.string.island_notification_channel),
                    NotificationManager.IMPORTANCE_LOW
                ).apply {
                    setShowBadge(false)
                }
                nm.createNotificationChannel(channel)
            }
        }

        val openIntent = PendingIntent.getActivity(
            this,
            101,
            Intent(this, SonoraWebViewActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        return NotificationCompat.Builder(this, channelId)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle(getString(R.string.island_notification_title))
            .setContentText(getString(R.string.island_notification_subtitle))
            .setOngoing(true)
            .setSilent(true)
            .setContentIntent(openIntent)
            .build()
    }

    override fun onDestroy() {
        removeOverlaySafely()
        lifecycleRegistry.handleLifecycleEvent(Lifecycle.Event.ON_PAUSE)
        lifecycleRegistry.handleLifecycleEvent(Lifecycle.Event.ON_STOP)
        lifecycleRegistry.handleLifecycleEvent(Lifecycle.Event.ON_DESTROY)
        store.clear()
        super.onDestroy()
    }

    companion object {
        const val ACTION_SHOW_OR_UPDATE = "com.sonora.player.overlay.SHOW"
        const val ACTION_HIDE = "com.sonora.player.overlay.HIDE"
        private const val NOTIFICATION_ID = 4102
    }
}
