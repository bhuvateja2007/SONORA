package com.sonora.player

import android.content.Context
import android.os.Bundle
import android.provider.Settings
import android.webkit.JavascriptInterface

class SonoraJsBridge(
    private val context: Context,
    private val onRequestOverlayPermission: () -> Unit
) {
    @JavascriptInterface
    fun isAndroidApp(): Boolean = true

    @JavascriptInterface
    fun playTrack(payloadJson: String) {
        val obj = runCatching { org.json.JSONObject(payloadJson) }.getOrNull() ?: return
        val parsed = NativeTrackPayload.fromJson(obj) ?: return
        val extras = Bundle().apply {
            putString(SonoraMediaService.EXTRA_TRACK_JSON, parsed.toJson().toString())
        }
        SonoraMediaService.dispatchCommand(context, SonoraMediaService.ACTION_PLAY_TRACK, extras)
    }

    @JavascriptInterface
    fun pause() {
        SonoraMediaService.dispatchCommand(context, SonoraMediaService.ACTION_PAUSE)
    }

    @JavascriptInterface
    fun resume() {
        SonoraMediaService.dispatchCommand(context, SonoraMediaService.ACTION_RESUME)
    }

    @JavascriptInterface
    fun seekTo(positionMs: Long) {
        val extras = Bundle().apply {
            putLong(SonoraMediaService.EXTRA_POSITION_MS, positionMs.coerceAtLeast(0L))
        }
        SonoraMediaService.dispatchCommand(context, SonoraMediaService.ACTION_SEEK, extras)
    }

    @JavascriptInterface
    fun next() {
        SonoraMediaService.dispatchCommand(context, SonoraMediaService.ACTION_NEXT)
    }

    @JavascriptInterface
    fun previous() {
        SonoraMediaService.dispatchCommand(context, SonoraMediaService.ACTION_PREVIOUS)
    }

    @JavascriptInterface
    fun setQueue(queueJson: String) {
        val queue = NativeTrackPayload.parseList(queueJson)
        SonoraPlaybackRepository.updateQueue(queue)
    }

    @JavascriptInterface
    fun setRepeatShuffle(repeatMode: String, shuffle: Boolean) {
        SonoraPlaybackRepository.updateRepeatShuffle(
            repeatMode = RepeatMode.fromWire(repeatMode),
            shuffle = shuffle
        )
    }

    @JavascriptInterface
    fun setIslandEnabled(enabled: Boolean) {
        SonoraPlaybackRepository.setIslandEnabled(enabled)
        SonoraMediaService.dispatchCommand(context, SonoraMediaService.ACTION_UPDATE_ISLAND_STATE)
    }

    @JavascriptInterface
    fun hasOverlayPermission(): Boolean {
        return Settings.canDrawOverlays(context)
    }

    @JavascriptInterface
    fun requestOverlayPermission() {
        onRequestOverlayPermission()
    }

    @JavascriptInterface
    fun getPlaybackState(): String {
        return SonoraPlaybackRepository.snapshot.value.toEventJson()
    }
}
