package top.umamusumelivewiki.tracen

import android.annotation.SuppressLint
import android.content.*
import android.content.pm.ActivityInfo
import android.content.pm.ApplicationInfo
import android.content.res.Configuration
import android.graphics.Color
import android.media.*
import android.net.Uri
import android.os.Bundle
import android.view.*
import android.webkit.*
import android.widget.*
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.core.graphics.ColorUtils
import androidx.core.graphics.Insets
import androidx.core.view.*
import org.json.JSONObject

private const val HALL = "/src/battle/client/hall.html"
private const val GAME = "/zh-Hans/music/battle"

class GameActivity : ComponentActivity() {
    private lateinit var stage: FrameLayout
    private lateinit var game: WebView
    private val origin by lazy { getString(R.string.origin) }
    private val debug by lazy { applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0 }
    private var port: WebMessagePort? = null
    private var pendingRoom: String? = null
    private var lastInsets = ""
    private var playing = false
    private var focused = false
    private var foreground = false
    private var failed = false
    private var stopped = false
    private var hallReady = false
    private val updater by lazy { AppUpdater.get(this) }

    internal fun inHall() = hallReady && !failed && !playing && pendingRoom == null &&
        game.url?.let { Uri.parse(it).encodedPath == HALL } == true
    internal fun canPrompt() = inHall() && foreground && !isFinishing
    internal fun canInstallInBackground() = stopped && inHall()
    internal fun updateState(state: String) {
        if (inHall()) send("update", state)
    }
    private val manager by lazy { getSystemService(AudioManager::class.java) }
    private val audioRequest by lazy {
        AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
            .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_GAME)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
            .setWillPauseWhenDucked(true)
            .setOnAudioFocusChangeListener { change ->
                if (change == AudioManager.AUDIOFOCUS_LOSS) focused = false
                send("audio", if (change == AudioManager.AUDIOFOCUS_GAIN && foreground) "ready" else "pause")
            }.build()
    }
    private val unplugged = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) send("audio", "unplugged")
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        volumeControlStream = AudioManager.STREAM_MUSIC
        WindowCompat.setDecorFitsSystemWindows(window, false)
        stage = FrameLayout(this).apply { setBackgroundColor(getColor(R.color.jade)) }
        setContentView(stage)
        // Edge-to-edge WebView: keep IME resize padding natively and bridge cutout/multi-window insets to CSS.
        ViewCompat.setOnApplyWindowInsetsListener(stage) { view, insets ->
            val cut = insets.getInsets(WindowInsetsCompat.Type.displayCutout())
            val bars = if (isInMultiWindowMode) insets.getInsets(WindowInsetsCompat.Type.systemBars()) else Insets.NONE
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            val density = resources.displayMetrics.density.coerceAtLeast(1f)
            val topPx = (maxOf(cut.top, bars.top) / density).toInt()
            val rightPx = (maxOf(cut.right, bars.right) / density).toInt()
            val bottomPx = (maxOf(cut.bottom, bars.bottom) / density).toInt()
            val leftPx = (maxOf(cut.left, bars.left) / density).toInt()
            view.setPadding(0, 0, 0, ime.bottom)
            lastInsets = JSONObject()
                .put("top", topPx)
                .put("right", rightPx)
                .put("bottom", bottomPx)
                .put("left", leftPx)
                .toString()
            send("insets", lastInsets)
            WindowInsetsCompat.Builder(insets)
                .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
                .build()
        }
        immerse()
        pendingRoom = room(intent)
        updater.attach(this)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (failed || port == null) moveTaskToBack(true) else send("back")
            }
        })
        androidx.core.content.ContextCompat.registerReceiver(this, unplugged,
            IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY), androidx.core.content.ContextCompat.RECEIVER_NOT_EXPORTED)
        startGame()
    }

    private fun immerse() {
        WindowCompat.getInsetsController(window, stage).apply {
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            hide(WindowInsetsCompat.Type.systemBars())
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus && ::stage.isInitialized) immerse()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (::stage.isInitialized) {
            immerse()
            ViewCompat.requestApplyInsets(stage)
        }
    }

    private fun allowed(uri: Uri) = uri.isHierarchical && uri.scheme + "://" + uri.encodedAuthority == origin &&
        (uri.encodedPath in setOf(HALL, GAME, "/battle") ||
            uri.encodedPath?.matches(Regex("/zh-Hans/games/[a-z0-9-]+")) == true)

    private fun room(intent: Intent?) = intent?.data?.takeIf(::allowed)?.getQueryParameter("room")
        ?.takeIf { it.matches(Regex("[A-Za-z0-9]{6}")) }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        room(intent)?.let {
            if (port == null) pendingRoom = it else send("room", it)
        }
    }

    private fun openOutside(uri: Uri) {
        if (uri.scheme == "https" && uri.host == "wpa.qq.com" && uri.path == "/msgrd") {
            val qq = uri.getQueryParameter("uin")
            if (qq != null && qq.matches(Regex("[1-9][0-9]{4,11}"))) {
                val target = Uri.parse("mqqwpa://im/chat?chat_type=wpa&uin=$qq&version=1&src_type=web")
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, target).setPackage("com.tencent.mobileqq"))
                } catch (_: ActivityNotFoundException) {
                    getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("QQ", qq))
                    notifyUser("未找到 QQ，已复制 QQ 号")
                }
                return
            }
        }
        if (allowed(uri) || uri.scheme !in setOf("https", "http", "mailto")) return
        val action = if (uri.scheme == "mailto") Intent.ACTION_SENDTO else Intent.ACTION_VIEW
        try { startActivity(Intent(action, uri).addCategory(Intent.CATEGORY_BROWSABLE)) }
        catch (_: ActivityNotFoundException) { notifyUser("未找到可打开此链接的应用") }
    }

    private fun send(type: String, value: String = "") {
        val message = JSONObject().put("type", type).put("value", value)
        port?.postMessage(WebMessage(message.toString()))
    }

    private fun sound(active: Boolean) {
        if (active && !focused && foreground) {
            focused = manager.requestAudioFocus(audioRequest) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
            if (!focused) send("audio", "pause")
        } else if (!active && focused) {
            manager.abandonAudioFocusRequest(audioRequest)
            focused = false
        }
    }

    private fun handle(message: JSONObject) {
        val value = message.optString("value")
        when (message.optString("type")) {
            "edge" -> if (value.matches(Regex("#[0-9a-fA-F]{6}"))) {
                val color = Color.parseColor(value)
                stage.setBackgroundColor(color)
                val light = ColorUtils.calculateLuminance(color) > 0.5
                WindowCompat.getInsetsController(window, stage).apply {
                    isAppearanceLightStatusBars = light
                    isAppearanceLightNavigationBars = light
                }
            }
            "background" -> moveTaskToBack(true)
            "update" -> if (canPrompt()) updater.action(this, value)
            "external" -> openOutside(Uri.parse(value))
            "match" -> {
                playing = value == "active"
                stage.keepScreenOn = playing
                sound(playing)
            }
            "audio" -> sound(playing || value == "active")
            "orientation" -> requestedOrientation = when(value) {
                "vertical" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
                "horizontal" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                else -> ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            }
            "haptic" -> game.performHapticFeedback(when (value) {
                "award" -> HapticFeedbackConstants.LONG_PRESS
                "hit" -> HapticFeedbackConstants.VIRTUAL_KEY
                "miss" -> HapticFeedbackConstants.CONTEXT_CLICK
                else -> HapticFeedbackConstants.CLOCK_TICK
            })
            "save", "share" -> exportPoster(value, message.getString("type") == "share")
            "ready" -> {
                hallReady = game.url?.let { Uri.parse(it).encodedPath == HALL } == true
                if (inHall()) updater.publish()
                if (lastInsets.isNotEmpty()) send("insets", lastInsets)
                pendingRoom?.let { send("room", it) }
                pendingRoom = null
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun startGame() {
        hallReady = false
        failed = false
        if (::game.isInitialized) {
            port?.close()
            port = null
            stage.removeAllViews()
            game.destroy()
        }
        WebView.setWebContentsDebuggingEnabled(debug)
        game = WebView(this).apply {
            setBackgroundColor(getColor(R.color.jade))
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                mediaPlaybackRequiresUserGesture = false
                useWideViewPort = true
                loadWithOverviewMode = true
                textZoom = textZoom.coerceIn(100, 112)
                // Keep the bridge protocol independent of the installed APK version.
                userAgentString += " TracenMobile/1 TracenBuild/${BuildConfig.VERSION_CODE}"
                setSupportMultipleWindows(false)
            }
            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                    picking?.onReceiveValue(null)
                    picking = callback
                    chooseImage.launch("image/*")
                    return true
                }
            }
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    if (request.isForMainFrame && updater.installing && inHall()) return true
                    if (!request.isForMainFrame || allowed(request.url)) return false
                    if (request.hasGesture()) openOutside(request.url)
                    return true
                }

                override fun onPageFinished(view: WebView, url: String) {
                    if (failed || view !== game || !allowed(Uri.parse(url)) || port != null) return
                    // Only the main game document at our exact origin receives the message port.
                    val ports = view.createWebMessageChannel()
                    port = ports[0]
                    ports[0].setWebMessageCallback(object : WebMessagePort.WebMessageCallback() {
                        override fun onMessage(channel: WebMessagePort, msg: WebMessage) {
                            if (port !== ports[0]) return
                            val payload = runCatching { JSONObject(msg.data ?: "") }.getOrNull() ?: return
                            handle(payload)
                        }
                    })
                    view.postWebMessage(WebMessage("tracen", arrayOf(ports[1])), Uri.parse(origin))
                    if (lastInsets.isNotEmpty()) send("insets", lastInsets)
                }
                override fun onPageStarted(view: WebView, url: String, icon: android.graphics.Bitmap?) {
                    if (view !== game) return
                    hallReady = false
                    port?.close()
                    port = null
                    stage.setBackgroundColor(getColor(R.color.jade))
                    playing = false
                    stage.keepScreenOn = false
                    sound(false)
                }
                override fun onReceivedError(view: WebView, req: WebResourceRequest, err: WebResourceError) {
                    if (view === game && req.isForMainFrame) offline()
                }
                override fun onReceivedHttpError(view: WebView, req: WebResourceRequest, res: WebResourceResponse) {
                    if (view === game && req.isForMainFrame) offline()
                }
                override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                    if (view === game) { stage.removeView(view); offline() }
                    return true
                }
            }
        }
        stage.addView(game, FrameLayout.LayoutParams(-1, -1))
        val target = if (pendingRoom != null) GAME else intent.data?.takeIf(::allowed)?.let {
            if (it.path == GAME && it.getQueryParameter("tab") in listOf("rank", "achievements", "multi"))
                GAME + "?tab=" + it.getQueryParameter("tab") else HALL
        } ?: HALL
        game.loadUrl(origin + target)
        // Keep the window insets in sync after a renderer recovery.
        ViewCompat.requestApplyInsets(stage)
    }

    private fun offline() {
        if (failed) return
        failed = true
        playing = false
        sound(false)
        stage.keepScreenOn = false
        port?.close()
        port = null
        stage.setBackgroundColor(getColor(R.color.jade))
        game.visibility = View.GONE
        stage.addView(ReconnectView(this, ::startGame), FrameLayout.LayoutParams(-1, -1))
        ViewCompat.requestApplyInsets(stage)
    }

    private var picking: ValueCallback<Array<Uri>>? = null
    private val chooseImage = registerForActivityResult(androidx.activity.result.contract.ActivityResultContracts.GetContent()) {
        picking?.onReceiveValue(it?.let { uri -> arrayOf(uri) })
        picking = null
    }

    override fun onStart() {
        super.onStart()
        stopped = false
    }

    override fun onResume() {
        super.onResume()
        foreground = true
        if (::game.isInitialized && !failed) {
            game.onResume()
            if (playing) sound(true)
            if (!playing || focused) send("audio", "ready")
            if (inHall()) updater.resume(this)
        }
    }

    override fun onPause() {
        foreground = false
        if (!failed) { send("audio", "pause"); game.onPause() }
        sound(false)
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onStop() {
        super.onStop()
        stopped = true
        if (inHall()) updater.background()
    }

    override fun onDestroy() {
        updater.detach(this)
        unregisterReceiver(unplugged)
        picking?.onReceiveValue(null)
        port?.close()
        stage.removeAllViews()
        game.destroy()
        super.onDestroy()
    }
}
