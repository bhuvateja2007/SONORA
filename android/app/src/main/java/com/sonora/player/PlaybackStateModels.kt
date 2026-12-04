package com.sonora.player

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

enum class RepeatMode {
    OFF,
    ALL,
    ONE;

    companion object {
        fun fromWire(value: String?): RepeatMode {
            return when (value?.lowercase()) {
                "all" -> ALL
                "one" -> ONE
                else -> OFF
            }
        }
    }
}

data class NativeTrackPayload(
    val id: String,
    val title: String,
    val artist: String,
    val album: String,
    val streamUrl: String,
    val artworkUrl: String,
    val durationMs: Long,
    val source: String,
    val format: String,
    val startPositionMs: Long,
    val accentHex: String
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("id", id)
        put("title", title)
        put("artist", artist)
        put("album", album)
        put("streamUrl", streamUrl)
        put("artworkUrl", artworkUrl)
        put("durationMs", durationMs)
        put("source", source)
        put("format", format)
        put("startPositionMs", startPositionMs)
        put("accentHex", accentHex)
    }

    companion object {
        fun isSafeStreamUrl(rawUrl: String): Boolean {
            val trimmed = rawUrl.trim()
            if (trimmed.isEmpty()) return false
            if (trimmed.startsWith("blob:", ignoreCase = true) || trimmed.startsWith("data:", ignoreCase = true)) {
                return false
            }
            if (Regex("(access_token=|token=|authorization=)", RegexOption.IGNORE_CASE).containsMatchIn(trimmed)) {
                return false
            }
            val parsed = runCatching { Uri.parse(trimmed) }.getOrNull() ?: return false
            val scheme = parsed.scheme?.lowercase() ?: return false
            return scheme == "https" || scheme == "http"
        }

        fun fromJson(json: JSONObject): NativeTrackPayload? {
            val id = json.optString("id", "").trim()
            val streamUrl = json.optString("streamUrl", "").trim()
            if (id.isEmpty() || !isSafeStreamUrl(streamUrl)) return null
            return NativeTrackPayload(
                id = id.take(128),
                title = json.optString("title", "Untitled").ifBlank { "Untitled" }.take(160),
                artist = json.optString("artist", "Unknown Artist").ifBlank { "Unknown Artist" }.take(160),
                album = json.optString("album", "SONORA Vault").ifBlank { "SONORA Vault" }.take(160),
                streamUrl = streamUrl,
                artworkUrl = json.optString("artworkUrl", "").trim(),
                durationMs = json.optLong("durationMs", 0L).coerceAtLeast(0L),
                source = json.optString("source", "Google Drive").ifBlank { "Google Drive" },
                format = json.optString("format", "AUDIO").ifBlank { "AUDIO" }.take(32),
                startPositionMs = json.optLong("startPositionMs", 0L).coerceAtLeast(0L),
                accentHex = json.optString("accentHex", "#FF7138").ifBlank { "#FF7138" }
            )
        }

        fun parseList(rawJson: String): List<NativeTrackPayload> {
            return runCatching {
                val arr = JSONArray(rawJson)
                buildList {
                    for (i in 0 until arr.length()) {
                        val obj = arr.optJSONObject(i) ?: continue
                        fromJson(obj)?.let { add(it) }
                    }
                }
            }.getOrDefault(emptyList())
        }
    }
}

data class NativePlaybackSnapshot(
    val currentTrack: NativeTrackPayload? = null,
    val queue: List<NativeTrackPayload> = emptyList(),
    val isPlaying: Boolean = false,
    val isBuffering: Boolean = false,
    val positionMs: Long = 0L,
    val durationMs: Long = 0L,
    val repeatMode: RepeatMode = RepeatMode.OFF,
    val shuffleEnabled: Boolean = false,
    val islandEnabled: Boolean = true,
    val islandDismissed: Boolean = false,
    val hasOverlayPermission: Boolean = false,
    val error: String? = null,
    val completedTrackId: String? = null
) {
    fun toEventJson(): String = JSONObject().apply {
        put("trackId", currentTrack?.id ?: JSONObject.NULL)
        put("isPlaying", isPlaying)
        put("isBuffering", isBuffering)
        put("positionMs", positionMs.coerceAtLeast(0L))
        put("durationMs", durationMs.coerceAtLeast(0L))
        put("hasOverlayPermission", hasOverlayPermission)
        put("islandEnabled", islandEnabled)
        put("error", error ?: JSONObject.NULL)
        put("completedTrackId", completedTrackId ?: JSONObject.NULL)
    }.toString()
}
