package com.sonora.player

import android.graphics.RenderEffect
import android.graphics.Shader
import android.os.Build
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode as AnimRepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.MusicNote
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.SkipNext
import androidx.compose.material.icons.rounded.SkipPrevious
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asComposeRenderEffect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import kotlin.math.roundToInt

private val SonoraObsidian = Color(0xFF070709)
private val SonoraGlassBase = Color(0xCC121318)
private val SonoraElectricOrange = Color(0xFFFF7138)

@Composable
fun LiquidGlassFloatingIsland(
    snapshot: NativePlaybackSnapshot,
    onToggleExpand: () -> Unit,
    isExpanded: Boolean,
    onDragDelta: (dx: Float, dy: Float) -> Unit,
    onDragEnd: () -> Unit,
    onTogglePlayPause: () -> Unit,
    onNext: () -> Unit,
    onPrevious: () -> Unit,
    onSeekTo: (Long) -> Unit,
    onOpenApp: () -> Unit,
    onDismiss: () -> Unit
) {
    val track = snapshot.currentTrack ?: return
    val accentColor = remember(track.accentHex) {
        parseHexColorOrDefault(track.accentHex, SonoraElectricOrange)
    }

    val glassShape = RoundedCornerShape(if (isExpanded) 28.dp else 999.dp)

    Box(
        modifier = Modifier
            .widthIn(min = 216.dp, max = if (isExpanded) 356.dp else 292.dp)
            .animateContentSize(
                animationSpec = spring(
                    dampingRatio = Spring.DampingRatioLowBouncy,
                    stiffness = Spring.StiffnessMediumLow
                )
            )
            .pointerInput(Unit) {
                detectDragGestures(
                    onDragEnd = onDragEnd,
                    onDragCancel = onDragEnd
                ) { change, dragAmount ->
                    change.consume()
                    onDragDelta(dragAmount.x, dragAmount.y)
                }
            }
            .clip(glassShape)
            .background(SonoraGlassBase)
    ) {
        // Android 12+ hardware frosted glass blur layer with smoked obsidian tint fallback for API 26-30
        Box(
            modifier = Modifier
                .matchParentSize()
                .then(
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        Modifier.graphicsLayer {
                            renderEffect = RenderEffect
                                .createBlurEffect(36f, 36f, Shader.TileMode.CLAMP)
                                .asComposeRenderEffect()
                        }
                    } else {
                        Modifier
                    }
                )
                .background(
                    Brush.verticalGradient(
                        colors = listOf(
                            Color(0xD91A1B23),
                            Color(0xE60B0C10)
                        )
                    )
                )
        )

        // Subtle dynamic hue + top liquid glass specular rim
        Box(
            modifier = Modifier
                .matchParentSize()
                .background(
                    Brush.radialGradient(
                        colors = listOf(
                            accentColor.copy(alpha = 0.22f),
                            Color.Transparent
                        )
                    )
                )
                .border(
                    width = 1.dp,
                    brush = Brush.verticalGradient(
                        colors = listOf(
                            Color(0x47FFFFFF),
                            Color(0x18FFFFFF),
                            Color(0x28FFFFFF)
                        )
                    ),
                    shape = glassShape
                )
        )

        if (!isExpanded) {
            CollapsedLiquidPill(
                track = track,
                isPlaying = snapshot.isPlaying,
                isBuffering = snapshot.isBuffering,
                accentColor = accentColor,
                onTapPill = onToggleExpand,
                onTogglePlayPause = onTogglePlayPause
            )
        } else {
            ExpandedLiquidCard(
                track = track,
                snapshot = snapshot,
                accentColor = accentColor,
                onCollapse = onToggleExpand,
                onTogglePlayPause = onTogglePlayPause,
                onNext = onNext,
                onPrevious = onPrevious,
                onSeekTo = onSeekTo,
                onOpenApp = onOpenApp,
                onDismiss = onDismiss
            )
        }
    }
}

@Composable
private fun CollapsedLiquidPill(
    track: NativeTrackPayload,
    isPlaying: Boolean,
    isBuffering: Boolean,
    accentColor: Color,
    onTapPill: () -> Unit,
    onTogglePlayPause: () -> Unit
) {
    Row(
        modifier = Modifier
            .clickable(onClick = onTapPill)
            .padding(horizontal = 10.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(9.dp)
    ) {
        IslandArtworkThumb(
            artworkUrl = track.artworkUrl,
            sizeDp = 30
        )

        Column(
            modifier = Modifier.weight(1f, fill = false),
            verticalArrangement = Arrangement.Center
        ) {
            Text(
                text = track.title,
                color = Color.White,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            Text(
                text = track.artist,
                color = Color.White.copy(alpha = 0.68f),
                fontSize = 10.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }

        if (isBuffering) {
            CircularProgressIndicator(
                modifier = Modifier.size(16.dp),
                strokeWidth = 2.dp,
                color = SonoraElectricOrange
            )
        } else {
            SymmetricWaveformVisualizer(
                isPlaying = isPlaying,
                accentColor = accentColor
            )
        }

        Box(
            modifier = Modifier
                .size(28.dp)
                .clip(CircleShape)
                .background(Color.White.copy(alpha = 0.10f))
                .clickable(onClick = onTogglePlayPause),
            contentAlignment = Alignment.Center
        ) {
            Icon(
                imageVector = if (isPlaying) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
                contentDescription = if (isPlaying) "Pause" else "Play",
                tint = Color.White,
                modifier = Modifier.size(17.dp)
            )
        }
    }
}

@Composable
private fun ExpandedLiquidCard(
    track: NativeTrackPayload,
    snapshot: NativePlaybackSnapshot,
    accentColor: Color,
    onCollapse: () -> Unit,
    onTogglePlayPause: () -> Unit,
    onNext: () -> Unit,
    onPrevious: () -> Unit,
    onSeekTo: (Long) -> Unit,
    onOpenApp: () -> Unit,
    onDismiss: () -> Unit
) {
    val durationMs = snapshot.durationMs.coerceAtLeast(track.durationMs).coerceAtLeast(1L)
    var draggingFraction by remember { mutableStateOf<Float?>(null) }
    val currentFraction = draggingFraction ?: (snapshot.positionMs.toFloat() / durationMs.toFloat()).coerceIn(0f, 1f)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Box(modifier = Modifier.clickable(onClick = onOpenApp)) {
                IslandArtworkThumb(artworkUrl = track.artworkUrl, sizeDp = 50)
            }

            Column(
                modifier = Modifier
                    .weight(1f)
                    .clickable(onClick = onOpenApp)
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Text(
                        text = track.format.uppercase(),
                        color = SonoraElectricOrange,
                        fontSize = 9.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = 0.8.sp
                    )
                    Text(
                        text = "SONORA",
                        color = Color.White.copy(alpha = 0.45f),
                        fontSize = 9.sp,
                        letterSpacing = 1.sp
                    )
                }
                Text(
                    text = track.title,
                    color = Color.White,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = track.artist,
                    color = Color.White.copy(alpha = 0.68f),
                    fontSize = 12.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }

            SymmetricWaveformVisualizer(
                isPlaying = snapshot.isPlaying,
                accentColor = accentColor
            )

            IconButton(
                onClick = onDismiss,
                modifier = Modifier.size(28.dp)
            ) {
                Icon(
                    imageVector = Icons.Rounded.Close,
                    contentDescription = "Dismiss island",
                    tint = Color.White.copy(alpha = 0.72f),
                    modifier = Modifier.size(16.dp)
                )
            }
        }

        Column(modifier = Modifier.fillMaxWidth()) {
            Slider(
                value = currentFraction,
                onValueChange = { draggingFraction = it },
                onValueChangeFinished = {
                    val target = draggingFraction ?: return@Slider
                    draggingFraction = null
                    onSeekTo((target * durationMs).toLong())
                },
                colors = SliderDefaults.colors(
                    thumbColor = Color.White,
                    activeTrackColor = SonoraElectricOrange,
                    inactiveTrackColor = Color.White.copy(alpha = 0.16f)
                ),
                modifier = Modifier.height(22.dp)
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text(
                    text = formatTimeMs((currentFraction * durationMs).toLong()),
                    color = Color.White.copy(alpha = 0.56f),
                    fontSize = 10.sp
                )
                Text(
                    text = formatTimeMs(durationMs),
                    color = Color.White.copy(alpha = 0.56f),
                    fontSize = 10.sp
                )
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Text(
                text = "Collapse",
                color = Color.White.copy(alpha = 0.62f),
                fontSize = 11.sp,
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .clickable(onClick = onCollapse)
                    .padding(horizontal = 8.dp, vertical = 4.dp)
            )

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                IconButton(
                    onClick = onPrevious,
                    modifier = Modifier.size(34.dp)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.SkipPrevious,
                        contentDescription = "Previous track",
                        tint = Color.White,
                        modifier = Modifier.size(22.dp)
                    )
                }

                Box(
                    modifier = Modifier
                        .size(42.dp)
                        .clip(CircleShape)
                        .background(SonoraElectricOrange)
                        .clickable(onClick = onTogglePlayPause),
                    contentAlignment = Alignment.Center
                ) {
                    AnimatedVisibility(
                        visible = snapshot.isBuffering,
                        enter = fadeIn(),
                        exit = fadeOut()
                    ) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(18.dp),
                            strokeWidth = 2.dp,
                            color = SonoraObsidian
                        )
                    }
                    if (!snapshot.isBuffering) {
                        Icon(
                            imageVector = if (snapshot.isPlaying) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
                            contentDescription = if (snapshot.isPlaying) "Pause" else "Play",
                            tint = SonoraObsidian,
                            modifier = Modifier.size(24.dp)
                        )
                    }
                }

                IconButton(
                    onClick = onNext,
                    modifier = Modifier.size(34.dp)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.SkipNext,
                        contentDescription = "Next track",
                        tint = Color.White,
                        modifier = Modifier.size(22.dp)
                    )
                }
            }

            Text(
                text = "Open App",
                color = SonoraElectricOrange,
                fontSize = 11.sp,
                fontWeight = FontWeight.Medium,
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .clickable(onClick = onOpenApp)
                    .padding(horizontal = 8.dp, vertical = 4.dp)
            )
        }
    }
}

@Composable
private fun IslandArtworkThumb(artworkUrl: String, sizeDp: Int) {
    Box(
        modifier = Modifier
            .size(sizeDp.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(Color(0xFF1F212B)),
        contentAlignment = Alignment.Center
    ) {
        if (artworkUrl.isNotBlank()) {
            AsyncImage(
                model = artworkUrl,
                contentDescription = "Track artwork",
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize()
            )
        } else {
            Icon(
                imageVector = Icons.Rounded.MusicNote,
                contentDescription = null,
                tint = SonoraElectricOrange,
                modifier = Modifier.size((sizeDp * 0.55f).dp)
            )
        }
    }
}

@Composable
private fun SymmetricWaveformVisualizer(isPlaying: Boolean, accentColor: Color) {
    val transition = rememberInfiniteTransition(label = "island-wave")
    val phase by transition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 760, easing = LinearEasing),
            repeatMode = AnimRepeatMode.Reverse
        ),
        label = "wave-phase"
    )

    val multipliers = listOf(0.45f, 0.9f, 1.0f, 0.9f, 0.45f)
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(2.dp),
        modifier = Modifier.height(16.dp)
    ) {
        multipliers.forEachIndexed { idx, base ->
            val dynamicScale = if (isPlaying) {
                val offset = ((idx % 2) * 0.35f)
                val pulse = ((phase + offset) % 1f)
                (0.32f + pulse * 0.68f) * base
            } else {
                0.28f
            }
            val barHeight = (4f + 11f * dynamicScale).roundToInt().dp
            Box(
                modifier = Modifier
                    .width(2.5.dp)
                    .height(barHeight)
                    .clip(RoundedCornerShape(2.dp))
                    .background(if (idx == 2) SonoraElectricOrange else accentColor.copy(alpha = 0.85f))
            )
        }
    }
}

private fun formatTimeMs(ms: Long): String {
    val totalSec = (ms / 1000L).coerceAtLeast(0L)
    val mins = totalSec / 60L
    val secs = totalSec % 60L
    return "%d:%02d".format(mins, secs)
}

private fun parseHexColorOrDefault(hex: String, fallback: Color): Color {
    return runCatching {
        val clean = hex.trim()
        val normalized = if (clean.startsWith("#")) clean else "#$clean"
        Color(android.graphics.Color.parseColor(normalized))
    }.getOrDefault(fallback)
}
