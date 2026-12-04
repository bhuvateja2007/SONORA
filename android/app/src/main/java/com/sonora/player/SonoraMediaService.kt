package com.sonora.player

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.webkit.CookieManager
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

@OptIn(UnstableApi::class)
class SonoraMediaService : MediaSessionService() {

    private var player: ExoPlayer? = null
    private var mediaSession: MediaSession? = null
    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var positionJob: Job? = null

    override fun onCreate() {
        super.onCreate()

        val okHttpClient = OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .addInterceptor { chain ->
                val request = chain.request()
                val urlStr = request.url.toString()
                val cookieHeader = runCatching {
                    CookieManager.getInstance().getCookie(urlStr)
                }.getOrNull().orEmpty()

                val origin = runCatching {
                    val uri = Uri.parse(SonoraPlaybackRepository.webAppOrigin)
                    val portPart = if (uri.port != -1) ":${uri.port}" else ""
                    "${uri.scheme}://${uri.host}$portPart"
                }.getOrDefault(SonoraPlaybackRepository.webAppOrigin)

                val builder = request.newBuilder()
                if (cookieHeader.isNotBlank()) {
                    builder.header("Cookie", cookieHeader)
                }
                if (origin.isNotBlank()) {
                    builder.header("Origin", origin)
                    builder.header("Referer", "$origin/")
                }
                chain.proceed(builder.build())
            }
            .build()

        val dataSourceFactory = OkHttpDataSource.Factory(okHttpClient)
        val audioAttributes = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build()

        val exoPlayer = ExoPlayer.Builder(this)
            .setMediaSourceFactory(DefaultMediaSourceFactory(dataSourceFactory))
            .setAudioAttributes(audioAttributes, true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build()

        exoPlayer.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                val snap = SonoraPlaybackRepository.snapshot.value
                when (playbackState) {
                    Player.STATE_BUFFERING -> {
                        SonoraPlaybackRepository.updateTransportState(
                            isBuffering = true,
                            positionMs = exoPlayer.currentPosition,
                            durationMs = exoPlayer.duration.takeIf { it > 0 } ?: snap.durationMs,
                            clearError = true
                        )
                    }
                    Player.STATE_READY -> {
                        SonoraPlaybackRepository.updateTransportState(
                            isPlaying = exoPlayer.isPlaying,
                            isBuffering = false,
                            positionMs = exoPlayer.currentPosition,
                            durationMs = exoPlayer.duration.takeIf { it > 0 } ?: snap.durationMs,
                            clearError = true
                        )
                        syncFloatingIslandVisibility()
                    }
                    Player.STATE_ENDED -> {
                        val completedId = snap.currentTrack?.id
                        SonoraPlaybackRepository.updateTransportState(
                            isPlaying = false,
                            isBuffering = false,
                            positionMs = exoPlayer.duration.takeIf { it > 0 } ?: snap.positionMs,
                            completedTrackId = completedId
                        )
                        handleTrackEnded(exoPlayer)
                    }
                    Player.STATE_IDLE -> {
                        SonoraPlaybackRepository.updateTransportState(
                            isPlaying = false,
                            isBuffering = false
                        )
                    }
                }
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                SonoraPlaybackRepository.updateTransportState(
                    isPlaying = isPlaying,
                    positionMs = exoPlayer.currentPosition
                )
                syncFloatingIslandVisibility()
            }

            override fun onPlayerError(error: PlaybackException) {
                SonoraPlaybackRepository.updateTransportState(
                    isPlaying = false,
                    isBuffering = false,
                    error = error.localizedMessage ?: "Audio stream interrupted"
                )
            }
        })

        player = exoPlayer

        val launchIntent = Intent(this, SonoraWebViewActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val sessionActivityPendingIntent = PendingIntent.getActivity(
            this,
            0,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        mediaSession = MediaSession.Builder(this, exoPlayer)
            .setSessionActivity(sessionActivityPendingIntent)
            .build()

        positionJob = serviceScope.launch {
            while (isActive) {
                if (exoPlayer.isPlaying) {
                    SonoraPlaybackRepository.updateTransportState(
                        positionMs = exoPlayer.currentPosition,
                        durationMs = exoPlayer.duration.takeIf { it > 0 }
                    )
                }
                delay(500L)
            }
        }
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? {
        return mediaSession
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        super.onStartCommand(intent, flags, startId)
        val exo = player ?: return START_STICKY
        when (intent?.action) {
            ACTION_PLAY_TRACK -> {
                val rawJson = intent.getStringExtra(EXTRA_TRACK_JSON) ?: return START_STICKY
                val obj = runCatching { org.json.JSONObject(rawJson) }.getOrNull() ?: return START_STICKY
                val payload = NativeTrackPayload.fromJson(obj) ?: return START_STICKY
                playTrackPayload(exo, payload)
            }
            ACTION_PAUSE -> {
                exo.pause()
            }
            ACTION_RESUME -> {
                exo.playWhenReady = true
                exo.play()
            }
            ACTION_TOGGLE -> {
                if (exo.isPlaying) exo.pause() else {
                    exo.playWhenReady = true
                    exo.play()
                }
            }
            ACTION_SEEK -> {
                val posMs = intent.getLongExtra(EXTRA_POSITION_MS, 0L).coerceAtLeast(0L)
                exo.seekTo(posMs)
                SonoraPlaybackRepository.updateTransportState(positionMs = posMs)
            }
            ACTION_NEXT -> {
                skipRelative(exo, forward = true)
            }
            ACTION_PREVIOUS -> {
                if (exo.currentPosition > 3500L) {
                    exo.seekTo(0L)
                    SonoraPlaybackRepository.updateTransportState(positionMs = 0L)
                } else {
                    skipRelative(exo, forward = false)
                }
            }
            ACTION_UPDATE_ISLAND_STATE -> {
                syncFloatingIslandVisibility()
            }
        }
        return START_STICKY
    }

    private fun playTrackPayload(exo: ExoPlayer, payload: NativeTrackPayload) {
        SonoraPlaybackRepository.updateCurrentTrack(payload)
        val artworkUri = payload.artworkUrl.takeIf {
            it.startsWith("https://") || it.startsWith("http://")
        }?.let { Uri.parse(it) }

        val metadata = MediaMetadata.Builder()
            .setTitle(payload.title)
            .setArtist(payload.artist)
            .setAlbumTitle(payload.album)
            .setArtworkUri(artworkUri)
            .build()

        val mediaItem = MediaItem.Builder()
            .setMediaId(payload.id)
            .setUri(payload.streamUrl)
            .setMediaMetadata(metadata)
            .build()

        exo.setMediaItem(mediaItem)
        if (payload.startPositionMs > 0L) {
            exo.seekTo(payload.startPositionMs)
        }
        exo.prepare()
        exo.playWhenReady = true
        syncFloatingIslandVisibility()
    }

    private fun handleTrackEnded(exo: ExoPlayer) {
        val snap = SonoraPlaybackRepository.snapshot.value
        if (snap.repeatMode == RepeatMode.ONE) {
            exo.seekTo(0L)
            exo.playWhenReady = true
            return
        }
        if (snap.queue.isEmpty()) return
        val currentIdx = snap.queue.indexOfFirst { it.id == snap.currentTrack?.id }
        if (currentIdx == -1) return
        if (currentIdx == snap.queue.lastIndex && snap.repeatMode == RepeatMode.OFF && !snap.shuffleEnabled) {
            return
        }
        skipRelative(exo, forward = true)
    }

    private fun skipRelative(exo: ExoPlayer, forward: Boolean) {
        val snap = SonoraPlaybackRepository.snapshot.value
        val queue = snap.queue
        if (queue.isEmpty()) return

        val currentIdx = queue.indexOfFirst { it.id == snap.currentTrack?.id }.coerceAtLeast(0)
        val nextTrack = if (snap.shuffleEnabled && queue.size > 1) {
            val candidates = queue.filterIndexed { index, _ -> index != currentIdx }
            candidates.random()
        } else {
            val nextIndex = if (forward) {
                (currentIdx + 1) % queue.size
            } else {
                (currentIdx - 1 + queue.size) % queue.size
            }
            queue[nextIndex]
        }
        playTrackPayload(exo, nextTrack)
    }

    private fun syncFloatingIslandVisibility() {
        val snap = SonoraPlaybackRepository.snapshot.value
        val hasOverlay = Settings.canDrawOverlays(this)
        if (hasOverlay != snap.hasOverlayPermission) {
            SonoraPlaybackRepository.refreshOverlayPermission(this)
        }
        val shouldShow = hasOverlay && snap.islandEnabled && !snap.islandDismissed && snap.currentTrack != null
        val islandIntent = Intent(this, SonoraFloatingIslandService::class.java).apply {
            action = if (shouldShow) {
                SonoraFloatingIslandService.ACTION_SHOW_OR_UPDATE
            } else {
                SonoraFloatingIslandService.ACTION_HIDE
            }
        }
        runCatching {
            if (shouldShow && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                startForegroundService(islandIntent)
            } else {
                startService(islandIntent)
            }
        }
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        val exo = player
        if (exo == null || !exo.playWhenReady || exo.mediaItemCount == 0) {
            stopSelf()
        }
    }

    override fun onDestroy() {
        positionJob?.cancel()
        serviceScope.cancel()
        mediaSession?.run {
            player.release()
            release()
        }
        mediaSession = null
        player = null
        super.onDestroy()
    }

    companion object {
        const val ACTION_PLAY_TRACK = "com.sonora.player.action.PLAY_TRACK"
        const val ACTION_PAUSE = "com.sonora.player.action.PAUSE"
        const val ACTION_RESUME = "com.sonora.player.action.RESUME"
        const val ACTION_TOGGLE = "com.sonora.player.action.TOGGLE"
        const val ACTION_SEEK = "com.sonora.player.action.SEEK"
        const val ACTION_NEXT = "com.sonora.player.action.NEXT"
        const val ACTION_PREVIOUS = "com.sonora.player.action.PREVIOUS"
        const val ACTION_UPDATE_ISLAND_STATE = "com.sonora.player.action.UPDATE_ISLAND_STATE"

        const val EXTRA_TRACK_JSON = "extra_track_json"
        const val EXTRA_POSITION_MS = "extra_position_ms"

        fun dispatchCommand(context: Context, action: String, extras: Bundle? = null) {
            val intent = Intent(context, SonoraMediaService::class.java).apply {
                this.action = action
                if (extras != null) putExtras(extras)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && action == ACTION_PLAY_TRACK) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }
    }
}
