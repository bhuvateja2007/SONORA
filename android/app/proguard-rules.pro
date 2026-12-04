# Keep Media3, OkHttp, and WebView JS bridge annotations intact
-keepattributes *Annotation*
-keepclassmembers class com.sonora.player.SonoraJsBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.sonora.player.PlaybackStateModelsKt { *; }
