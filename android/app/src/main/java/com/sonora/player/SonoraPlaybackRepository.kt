package com.sonora.player

import android.content.Context
import android.provider.Settings
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import java.util.concurrent.CopyOnWriteArraySet

object SonoraPlaybackRepository {
    private val _snapshot = MutableStateFlow(NativePlaybackSnapshot())
    val snapshot: StateFlow<NativePlaybackSnapshot> = _snapshot.asStateFlow()

    @Volatile
    var webAppOrigin: String = BuildConfig.SONORA_WEB_URL

    private val eventListeners = CopyOnWriteArraySet<(String) -> Unit>()

    fun registerWebEventListener(listener: (String) -> Unit) {
        eventListeners.add(listener)
    }

    fun unregisterWebEventListener(listener: (String) -> Unit) {
        eventListeners.remove(listener)
    }

    fun emitSnapshotToWeb(snapshotValue: NativePlaybackSnapshot = _snapshot.value) {
        val json = snapshotValue.toEventJson()
        eventListeners.forEach { listener ->
            runCatching { listener(json) }
        }
    }

    fun refreshOverlayPermission(context: Context) {
        val allowed = Settings.canDrawOverlays(context)
        _snapshot.update { it.copy(hasOverlayPermission = allowed) }
        emitSnapshotToWeb()
    }

    fun updateCurrentTrack(track: NativeTrackPayload?) {
        _snapshot.update { current ->
            current.copy(
                currentTrack = track,
                durationMs = track?.durationMs ?: 0L,
                positionMs = track?.startPositionMs ?: 0L,
                islandDismissed = false,
                error = null,
                completedTrackId = null
            )
        }
        emitSnapshotToWeb()
    }

    fun updateQueue(tracks: List<NativeTrackPayload>) {
        _snapshot.update { it.copy(queue = tracks) }
    }

    fun updateRepeatShuffle(repeatMode: RepeatMode, shuffle: Boolean) {
        _snapshot.update { it.copy(repeatMode = repeatMode, shuffleEnabled = shuffle) }
    }

    fun setIslandEnabled(enabled: Boolean) {
        _snapshot.update {
            it.copy(
                islandEnabled = enabled,
                islandDismissed = if (enabled) false else it.islandDismissed
            )
        }
        emitSnapshotToWeb()
    }

    fun dismissIslandForCurrentSession() {
        _snapshot.update { it.copy(islandDismissed = true) }
    }

    fun updateTransportState(
        isPlaying: Boolean? = null,
        isBuffering: Boolean? = null,
        positionMs: Long? = null,
        durationMs: Long? = null,
        error: String? = null,
        clearError: Boolean = false,
        completedTrackId: String? = null
    ) {
        _snapshot.update { prev ->
            prev.copy(
                isPlaying = isPlaying ?: prev.isPlaying,
                isBuffering = isBuffering ?: prev.isBuffering,
                positionMs = positionMs ?: prev.positionMs,
                durationMs = durationMs ?: prev.durationMs,
                error = if (clearError) null else (error ?: prev.error),
                completedTrackId = completedTrackId
            )
        }
        emitSnapshotToWeb()
    }
}
