package com.ziliaoku.app.floating

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Outline
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.text.InputType
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.StyleSpan
import android.text.style.TypefaceSpan
import android.util.Base64
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.ziliaoku.app.BuildConfig
import com.ziliaoku.app.LocalOcr
import com.ziliaoku.app.R
import com.ziliaoku.app.gateway.GatewayTransport
import com.ziliaoku.app.phone.ZlkAccessibilityService
import com.ziliaoku.app.widget.WidgetStore
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sign
import kotlin.math.sin
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import java.util.concurrent.atomic.AtomicBoolean
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * 4.0 系统级悬浮球 Agent（安卓）：
 * - 悬浮在微信 / 雨课堂 / 浏览器等其他 App 上面（WindowManager TYPE_APPLICATION_OVERLAY + 前台服务 specialUse）
 * - 两套皮肤：mika 白底圆形 logo 球（对齐 Mika 空闲态）/ pocket 同款圆球 + 在线绿点
 * - 可拖动、松手吸附最近屏幕边缘、记住位置；点圆球展开成白底聊天卡片（带输入框），聊天记录持久化并与 App 内悬浮球同步
 * - 只读查询（课表 / 截止 / 待办 / 复习）拿小组件快照本地直答，不耗流量
 * - 自由对话走 OpenAI 兼容接口（读 zlk_class_ai 配置，Keystore 解密 Key，规则与 AiBridge 一致），最多 2 句短答
 * - 写操作 / 对外发布类指令（加待办、记一笔、记住、发帖等）写入 pending_query 并切回完整 Agent 让其确认执行
 */
class FloatingBallService : Service() {

    companion object {
        const val PREFS = "zlk_floatball"
        const val KEY_PENDING_QUERY = "pending_query"
        const val KEY_CHAT_HISTORY = "chat_history"
        const val KEY_PERSONA_LAYER = "agent_persona_layer"
        const val KEY_PERSONA_TEMPERATURE = "agent_persona_temperature"
        // 4.4.0 悬浮胶囊设置（由 FloatingBallBridge.setCapsuleConfig 从 Web 设置页同步）
        const val KEY_CAPSULE_IDLE_OPACITY = "capsule_idle_opacity"
        const val KEY_CAPSULE_CARD_SIZE = "capsule_card_size"
        const val KEY_CAPSULE_HIDE_AT_EDGE = "capsule_hide_at_edge"
        /** 4.4.29：逐字上屏的节拍（毫秒），约一帧。 */
        const val STREAM_TICK_MS = 16L
        const val KEY_CAPSULE_HIDE_FULLSCREEN = "capsule_hide_fullscreen"
        const val KEY_CAPSULE_HOLD_TO_TALK = "capsule_hold_to_talk"
        const val KEY_CAPSULE_ENTRIES = "capsule_entries"
        const val KEY_CAPSULE_MODE = "capsule_mode"
        // 4.4.4：卡片输入框提示；长按输入框直接说话转文字（对齐豆包）
        const val INPUT_HINT = "问资料哭 Agent…（长按说话）"
        // 4.4.5：语音转文字的去向 / 输入框按住多久算长按
        private const val DICT_NONE = 0
        private const val DICT_INPUT = 1
        private const val DICT_SEND = 2
        private const val DICT_HOLD_MS = 280L
        // 4.4.3：外观页自定义 Logo 存这里；不存在就用默认沙僧头像
        const val AVATAR_FILE = "float_avatar.png"
        const val ACTION_START = "com.ziliaoku.app.floating.action.START"
        const val ACTION_STOP = "com.ziliaoku.app.floating.action.STOP"
        const val ACTION_RESTORE = "com.ziliaoku.app.floating.action.RESTORE"
        // 被系统/划卡杀掉后由闹钟或粘性重启拉回来时用：只恢复服务与浮球，不改用户的隐藏选择
        const val ACTION_REVIVE = "com.ziliaoku.app.floating.action.REVIVE"
        // P2：这一轮问答的轮次 id（X-Zlk-Turn），进程被杀重开后凭它去电脑上取回结果
        const val KEY_PENDING_TURN = "pending_turn_v1"
        private const val REVIVE_REQUEST_CODE = 40734
        private const val CHANNEL_ID = "ziliaoku-floating-agent"
        private const val NOTIFICATION_ID = 40732
        private const val IDLE_FADE_DELAY_MS = 3000L
        // 4.4.2：照 Mika CapsuleFade / CapsuleEdge：3 秒后 400ms 淡到静置不透明度；贴边 180ms 缩到 0.6 淡出（Mika CARD_OUT_MS=180 / CARD_FROM_SCALE=0.6）
        private const val IDLE_FADE_MS = 400L
        private const val TUCK_ANIM_MS = 180L
        private const val TUCK_SLIVER_DP = 20
        // 贴在屏幕边的「沙僧探头」只露 20dp，且非常淡（不高于 20%，设置更淡则跟设置）
        private const val EDGE_PEEK_ALPHA = 0.20f
        private const val EDGE_SNAP_DP = 12
        private const val AI_PREFS = "zlk_class_ai"
        private const val KEY_ALIAS = "zlk_class_ai_key_v1"
        private const val TAG = "ZlkFloat"
        /** 4.4.18：全链路阶段日志统一 tag，和 AiBridge / TS 侧同一套。 */
        private const val TRACE_TAG = "ZlkTrace"
        private const val PANEL_SIZE_SCHEMA = 2
        // 与前端 localGateway.ts 同一套本机网关默认值（家里电脑 7777 面板 + Basalt）
        // 4.4.26 P2-⑤：局域网地址不再写死在代码里，构建时读 .env.local 的 VITE_ZLK_GATEWAY_LAN（缺省 192.168.1.101:7777）
        private val DEFAULT_ENDPOINT = BuildConfig.ZLK_GATEWAY_LAN.trim().trimEnd('/').removeSuffix("/v1") + "/v1"
        private const val DEFAULT_MODEL = "Qwen4-35B-A3B-Uncensored"
        // 4.4.27：APK 不再内置网关令牌 —— 令牌由「设置 → 模型 → 设备配对」用面板配对码换回来，Keystore 加密存 aiKeyEnc

        @Volatile private var instance: FloatingBallService? = null
        @Volatile private var appForeground: Boolean = false
        @Volatile private var systemFullscreenFlag: Boolean = false

        /** 4.4.3：胶囊模式只有 off / always，旧 tasks / 缺失都按 always（对齐前端 normalizeCapsuleMode）。 */
        fun capsuleMode(p: SharedPreferences): String = if (p.getString(KEY_CAPSULE_MODE, "always") == "off") "off" else "always"

        fun isRunning(): Boolean = instance != null

        /** 4.4.3：快捷设置磁贴 / 设置页统一入口：写 enabled + capsule_mode，并真的启停服务。 */
        fun setCapsuleEnabled(context: Context, on: Boolean) {
            val p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            p.edit().putBoolean("enabled", on).putString(KEY_CAPSULE_MODE, if (on) "always" else "off").apply()
            if (on) start(context, p.getString("style", FloatingBallLogic.STYLE_MIKA) ?: FloatingBallLogic.STYLE_MIKA)
            else {
                instance?.refreshCapsuleConfig()
                stop(context)
            }
        }

        /** 4.4.3：无障碍服务上报的「当前前台窗口是否全屏」，用于「全屏时隐藏胶囊」。 */
        fun setSystemFullscreen(full: Boolean) {
            if (systemFullscreenFlag == full) return
            systemFullscreenFlag = full
            instance?.onSystemFullscreen(full)
        }

        fun onAvatarChanged() {
            instance?.onAvatarChanged()
        }

        /** 与 Mika 一致：App 在前台时隐藏原生球，退到桌面/其他 App 后接着显示。 */
        fun setAppForeground(foreground: Boolean) {
            appForeground = foreground
            instance?.onAppForeground(foreground)
        }

        fun start(context: Context, style: String) {
            val intent = Intent(context, FloatingBallService::class.java)
                .setAction(ACTION_START)
                .putExtra("style", FloatingBallLogic.normalizeStyle(style))
            runCatching { ContextCompat.startForegroundService(context, intent) }
        }

        fun stop(context: Context) {
            runCatching { context.stopService(Intent(context, FloatingBallService::class.java)) }
        }

        /** Web 设置页改了胶囊配置后立刻让悬浮球按新值重排（变淡/贴边/尺寸）。 */
        fun onCapsuleConfigChanged() {
            instance?.refreshCapsuleConfig()
        }
    }

    private data class ChatMsg(val role: String, val text: String, val id: String = "", val image: String = "")
    private data class AiCfg(val endpoint: String, val model: String, val apiKey: String)

    private val main = Handler(Looper.getMainLooper())
    private val prefs by lazy { getSharedPreferences(PREFS, MODE_PRIVATE) }
    private lateinit var wm: WindowManager

    private var root: View? = null
    private var params: WindowManager.LayoutParams? = null
    private var style: String = FloatingBallLogic.STYLE_MIKA
    private var expanded: Boolean = false
    private var started: Boolean = false

    private val messages = mutableListOf<ChatMsg>()
    private var busy: Boolean = false
    // P3 真流式：边收边显示的草稿正文（逐字上屏，结束后清空并由 addMessage 落正式消息）
    // 4.4.29：streamReceived = 已从 SSE 收到的全文，streamingText = 已画到屏幕上的前缀。
    // 以前是「每 90ms 整段重画」，一次跳 3–6 个字看着像一段一段蹦；现在 16ms 吐 1 个字，和窗口链路的 rAF 同观感。
    private var streamReceived: String = ""
    private var streamingText: String = ""
    private var streamTickScheduled: Boolean = false
    private var streamDraftView: TextView? = null
    private val streamTickRunnable = Runnable {
        streamTickScheduled = false
        if (!busy) return@Runnable
        val backlog = streamReceived.length - streamingText.length
        val step = FloatingBallLogic.typewriterStep(backlog)
        if (step <= 0) return@Runnable
        streamingText = streamReceived.substring(0, streamingText.length + step)
        paintStreamDraft()
        if (streamingText.length < streamReceived.length) scheduleStreamTick()
    }
    private var chatScroll: ScrollView? = null
    private var chatList: LinearLayout? = null
    private var inputView: EditText? = null
    // 4.4.10：卡片输入行 + 内联语音条（长按输入框时直接占 EditText 的槽位，单层，不盖 overlay）
    private var inputRowRef: LinearLayout? = null
    private var inputHud: VoiceHudView? = null
    private var quickScroll: View? = null
    private var clearLink: TextView? = null
    // 4.4.26：原生悬浮卡的用户取消入口——回复中发送键变红色停止键，点了断连 + 按 callId 叫网关取消
    private var sendBtn: TextView? = null
    private val cardCancel = AtomicBoolean(false)
    @Volatile private var cardConn: HttpURLConnection? = null
    @Volatile private var cardCallId: String = ""
    private var cardTurnSeq: Int = 0

    // 键盘避让 / 自由缩放状态
    private var imeVisible = false
    private var cardImeTop = 0
    private var preImeX = 0
    private var preImeY = 0
    private var preImeW = 0
    private var preImeH = 0
    private var preImeValid = false
    private var imeProbeToken = 0

    // 4.4.0 悬浮胶囊：扇形入口 / 静置变淡 / 贴边收半圆 / 真全屏 / 语音 / 隐藏
    private var arcOverlay: View? = null
    private var arcOpen = false
    private var tucked = false
    private var dockedSide = 0 // 0 悬浮中 / 1 贴左 / 2 贴右
    private var userHidden = false
    private var isFullscreen = false
    private var systemFullscreen = false
    private var cardRef: LinearLayout? = null
    private var headerRef: LinearLayout? = null
    private var outerRef: CardRootLayout? = null
    private var resizeGripRef: View? = null
    private var fullscreenBtn: ImageView? = null
    private var fullPrevX = 0
    private var fullPrevY = 0
    private var fullPrevW = 0
    private var fullPrevH = 0
    private var fullPrevValid = false
    // 4.4.5：语音转文字全部走本机离线流式识别（DictationEngine），不再用系统 SpeechRecognizer
    private var dictEngine: DictationEngine? = null
    private var listening = false
    private var dictSession = 0
    private var dictTarget = DICT_NONE
    private var talkByTouch = false
    private var dictReleasing = false
    private var dictCancelArmed = false
    private var dictBaseText = ""
    private var dictHoldJob: Runnable? = null
    private var dictHoldFired = false
    private var dictDownRawY = 0f
    private var modelLink: TextView? = null
    private var modelProgressPct = -1
    // 4.4.6：按住说话的底部语音可视化（悬浮球状态=千问式胶囊语音条，卡片展开=豆包式大语音面板）
    private var voiceHud: VoiceHudView? = null
    private var screenshotBusy = false
    private var ballContent: View? = null
    private var edgeSliver: EdgeSliverView? = null
    private var pendingTuckSide = 0
    private val idleFadeRunnable = Runnable { applyIdleState() }
    private val tuckCommitRunnable = Runnable { commitTuck() }

    /** 键盘开着时低频确认它还在：卡片挪到键盘上方后 IME inset 会变 0，只靠一次回调会漏掉键盘收起。 */
    private val imeWatch = object : Runnable {
        override fun run() {
            if (!expanded || !imeVisible) return
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val v = root ?: return
                val insets = v.rootWindowInsets
                if (insets != null) {
                    val ime = insets.getInsets(WindowInsets.Type.ime()).bottom
                    val top = insets.getInsets(WindowInsets.Type.statusBars() or WindowInsets.Type.displayCutout()).top
                    applyImeBottom(ime, top)
                }
            }
            if (expanded && imeVisible && root != null) main.postDelayed(this, 280L)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        instance = this
        wm = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        style = FloatingBallLogic.normalizeStyle(prefs.getString("style", FloatingBallLogic.STYLE_MIKA))
        systemFullscreen = systemFullscreenFlag
        startForegroundSafely()
        if (!Settings.canDrawOverlays(this)) {
            stopSelf()
            return
        }
        messages.clear()
        messages.addAll(loadStoredMessages())
        showBall()
        recoverPendingTurn()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // intent == null：进程被系统清掉后按 START_STICKY 粘性重启，按「复活」处理
        when (val action = intent?.action ?: ACTION_REVIVE) {
            ACTION_STOP -> {
                teardown()
                return START_NOT_STICKY
            }
            ACTION_RESTORE -> {
                userHidden = false
                prefs.edit().putBoolean("enabled", true).putString(KEY_CAPSULE_MODE, "always").apply()
                updateForegroundNotification(false)
                if (!expanded && root == null && !appForeground && Settings.canDrawOverlays(this)) showBall()
            }
            ACTION_REVIVE -> {
                // 划卡被杀后闹钟/粘性重启拉回来：只把浮球和通知恢复，不改用户是否隐藏
                updateForegroundNotification(false)
                if (!userHidden && root == null && !appForeground && Settings.canDrawOverlays(this)) showBall()
            }
            ACTION_START -> {
                userHidden = false
                updateForegroundNotification(false)
                val want = FloatingBallLogic.normalizeStyle(intent?.getStringExtra("style") ?: style)
                val changed = want != style
                style = want
                prefs.edit().putString("style", style).apply()
                if (root == null) {
                    if (!appForeground && Settings.canDrawOverlays(this)) showBall()
                } else if (changed && !expanded) {
                    expanded = false
                    removeRoot()
                    showBall()
                }
            }
            else -> if (action.isNotBlank()) android.util.Log.w(TAG, "unknown action: $action")
        }
        // START_STICKY：服务被系统回收（非 STOP 主动停）时系统会重建并回调 intent == null 的 onStartCommand
        return START_STICKY
    }

    /**
     * ColorOS 最近任务上滑划卡 = 连前台服务一起杀（events 日志 am_kill … with swipe up）。
     * 被划掉时用闹钟 1.2 秒后把自己拉回来（PendingIntent.getForegroundService），让「正在等模型回话」的那一轮继续活着。
     * 注意：一键「清理全部」若把 App 彻底强停（force-stop），任何闹钟/粘性都不会生效——那时靠 P2 存档重开后补拉结果。
     */
    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        if (!keepAliveWanted()) return
        runCatching {
            val am = getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val intent = Intent(this, FloatingBallService::class.java).setAction(ACTION_REVIVE)
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            val pi = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) PendingIntent.getForegroundService(this, REVIVE_REQUEST_CODE, intent, flags)
            else PendingIntent.getService(this, REVIVE_REQUEST_CODE, intent, flags)
            val at = SystemClock.elapsedRealtime() + 1200L
            val exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()
            if (exact) am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, pi)
            else am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, pi)
        }
    }

    /** 用户开着悬浮胶囊才需要在被划卡后自动复活（隐藏了就不打扰）。 */
    private fun keepAliveWanted(): Boolean = prefs.getBoolean("enabled", true) && capsuleMode(prefs) != "off"

    override fun onDestroy() {
        instance = null
        cancelIdle()
        stopAllSpeech()
        removeRoot()
        super.onDestroy()
    }

    /* ───────────── 窗口与几何 ───────────── */

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun screenSize(): Pair<Int, Int> {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            runCatching { wm.currentWindowMetrics.bounds }.getOrNull()?.let { return Pair(it.width(), it.height()) }
        }
        val dm = resources.displayMetrics
        return Pair(dm.widthPixels, dm.heightPixels)
    }

    private fun topSafeInset(): Int {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val top = runCatching {
                wm.currentWindowMetrics.windowInsets
                    .getInsetsIgnoringVisibility(WindowInsets.Type.statusBars() or WindowInsets.Type.displayCutout()).top
            }.getOrDefault(0)
            if (top > 0) return top
        }
        val id = resources.getIdentifier("status_bar_height", "dimen", "android")
        return if (id > 0) resources.getDimensionPixelSize(id) else dp(28)
    }

    private fun overlayType(): Int =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        else @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE

    private fun removeArcOverlay() {
        val arc = arcOverlay ?: return
        arcOverlay = null
        arcOpen = false
        runCatching { wm.removeView(arc) }
    }

    private fun removeRoot() {
        cancelIdle()
        removeArcOverlay()
        main.removeCallbacks(tuckCommitRunnable)
        pendingTuckSide = 0
        ballContent = null
        edgeSliver = null
        val view = root ?: return
        root = null
        params = null
        imeProbeToken++
        main.removeCallbacks(imeWatch)
        imeVisible = false
        cardImeTop = 0
        preImeValid = false
        isFullscreen = false
        tucked = false
        cardRef = null
        headerRef = null
        outerRef = null
        resizeGripRef = null
        fullscreenBtn = null
        runCatching { wm.removeView(view) }
    }

    private fun capsuleEnabled(): Boolean = capsuleMode(prefs) != "off"

    private fun hideFullscreenEnabled(): Boolean = prefs.getBoolean(KEY_CAPSULE_HIDE_FULLSCREEN, false)

    private fun shouldShowBallNow(): Boolean =
        capsuleEnabled() && !appForeground && !userHidden && Settings.canDrawOverlays(this) && !(hideFullscreenEnabled() && systemFullscreen)

    private fun showBall() {
        if (!shouldShowBallNow()) return
        removeRoot()
        expanded = false
        // 与 Mika 同尺寸：40dp 头像圆球 + 4dp 阴影/触摸留边（窗口 48dp）
        val size = dp(48)
        val (sw, sh) = screenSize()
        val savedX = prefs.getInt("x", -1)
        val savedY = prefs.getInt("y", -1)
        val defaultX = sw - size - dp(4)
        val rawX = if (savedX >= 0) savedX else defaultX
        // 4.4.1：松手后可以停在屏幕中间，按存下来的位置原样还原，不再强制吸边
        val x = rawX.coerceIn(0, max(0, sw - size))
        val y = (if (savedY >= 0) savedY else sh - size - dp(140)).coerceIn(0, max(0, sh - size))
        val wlp = WindowManager.LayoutParams(
            size, size, overlayType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH or
                // 4.4.1：贴边半圆要把 48dp 窗口挪到屏幕外只露 20dp；没有 NO_LIMITS 时系统会把负 x 夹回 0（旧版收不进屏幕的原因）
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            this.x = x
            this.y = y
        }
        val view = if (style == FloatingBallLogic.STYLE_POCKET) buildPocketBall() else buildMikaBall()
        ballContent = view.findViewWithTag("zlk_ball_content")
        edgeSliver = view.findViewWithTag("zlk_edge_sliver")
        edgeSliver?.visibility = View.GONE
        ballContent?.let { it.visibility = View.VISIBLE; it.alpha = 1f; it.scaleX = 1f; it.scaleY = 1f }
        attachBallGestures(view)
        root = view
        params = wlp
        runCatching { wm.addView(view, wlp) }.onFailure { stopSelf() }
        updateDockedSide()
        view.alpha = 1f
        scheduleIdle()
    }

    private fun onAppForeground(foreground: Boolean) {
        main.post {
            if (foreground) {
                expanded = false
                removeRoot()
            } else {
                if (!busy) {
                    val stored = loadStoredMessages()
                    if (stored.isNotEmpty()) {
                        messages.clear()
                        messages.addAll(stored)
                    }
                }
                if (root == null && shouldShowBallNow()) {
                    showBall()
                }
            }
        }
    }

    /** 4.4.3：系统全屏切换（无障碍检测到的前台窗口）时按「全屏时隐藏胶囊」显隐。 */
    private fun onSystemFullscreen(full: Boolean) {
        main.post {
            systemFullscreen = full
            refreshCapsuleConfig()
        }
    }

    /** 4.4.3：外观页换了/恢复了 Logo：没展开时重建球和贴边探头，立刻换图。 */
    private fun onAvatarChanged() {
        main.post {
            if (expanded) return@post
            if (root != null) removeRoot()
            if (shouldShowBallNow()) showBall()
        }
    }

    /** 松手：只在前距边不超过 12dp 时轻吸一下，其余位置原样停住（用户可以放在屏幕中间）。 */
    private fun settleAfterDrag() {
        val view = root ?: return
        val lp = params ?: return
        val (sw, _) = screenSize()
        val threshold = dp(EDGE_SNAP_DP)
        if (lp.x <= threshold) lp.x = 0
        else if (lp.x >= sw - lp.width - threshold) lp.x = max(0, sw - lp.width)
        tucked = false
        runCatching { wm.updateViewLayout(view, lp) }
        prefs.edit().putInt("x", lp.x).putInt("y", lp.y).apply()
        updateDockedSide()
    }

    private fun updateDockedSide() {
        val lp = params ?: return
        val (sw, _) = screenSize()
        val edge = dp(4)
        dockedSide = when {
            lp.x <= edge -> 1
            lp.x >= sw - lp.width - edge -> 2
            else -> 0
        }
    }

    /* ───────────── 4.4.0 静置变淡 / 贴边收半圆 / 配置刷新 ───────────── */

    private fun cancelIdle() {
        main.removeCallbacks(idleFadeRunnable)
    }

    private fun scheduleIdle() {
        cancelIdle()
        if (root == null || expanded || arcOpen || busy || listening) return
        main.postDelayed(idleFadeRunnable, IDLE_FADE_DELAY_MS)
    }

    private fun idleAlpha(): Float = prefs.getInt(KEY_CAPSULE_IDLE_OPACITY, 40).coerceIn(10, 100) / 100f

    /** 贴边探头用非常淡的透明度（默认 20%），用户把静置透明度调得更低时跟随设置。 */
    private fun edgePeekAlpha(): Float = minOf(idleAlpha(), EDGE_PEEK_ALPHA)

    private fun cardScaleFactor(): Float = when (prefs.getString(KEY_CAPSULE_CARD_SIZE, "normal")) {
        "small" -> 0.85f
        "large" -> 1.15f
        "xlarge" -> 1.30f
        else -> 1.0f
    }

    private fun holdToTalkEnabled(): Boolean = prefs.getBoolean(KEY_CAPSULE_HOLD_TO_TALK, true)

    private fun hideAtEdgeEnabled(): Boolean = prefs.getBoolean(KEY_CAPSULE_HIDE_AT_EDGE, true)

    private fun capsuleEntries(): List<String> {
        val allowed = listOf("askScreen", "talk", "type", "favorites", "newChat", "teach", "openApp")
        val defaults = listOf("askScreen", "talk", "type", "favorites")
        val picked = mutableListOf<String>()
        for (id in (prefs.getString(KEY_CAPSULE_ENTRIES, "") ?: "").split(",")) {
            val t = id.trim()
            if (t in allowed && t !in picked) picked.add(t)
            if (picked.size >= 4) break
        }
        for (d in defaults) if (picked.size < 4 && d !in picked) picked.add(d)
        return picked.take(4)
    }

    private fun entryLabel(id: String): String = when (id) {
        "askScreen" -> "问这一屏"
        "talk" -> "说话"
        "type" -> "打字"
        "favorites" -> "常用任务"
        "newChat" -> "新对话"
        "teach" -> "教资料哭"
        "openApp" -> "打开资料哭"
        else -> id
    }

    /** 设置页改了静置透明度 / 贴边隐藏 / 卡片大小时即时生效。 */
    private fun refreshCapsuleConfig() {
        // 4.4.3：胶囊被关掉 / 全屏隐藏生效 → 收起球；重新打开且不在前台 → 补显示
        if (!capsuleEnabled() || (hideFullscreenEnabled() && systemFullscreen)) {
            cancelIdle()
            if (!expanded) removeRoot()
            return
        }
        if (expanded) return
        val view = root
        if (view == null) {
            if (shouldShowBallNow()) showBall()
            return
        }
        cancelIdle()
        if (tucked && !hideAtEdgeEnabled()) untuckBall()
        view.animate()?.cancel()
        view.alpha = 1f
        scheduleIdle()
    }

    /** Mika CapsuleFade / CapsuleEdge：静置 3 秒后，中间位置只变淡到设定不透明度；贴边且开「贴边自动隐藏」则缩小淡出换成半圆。 */
    private fun applyIdleState() {
        if (expanded || arcOpen || busy || listening) return
        val view = root ?: return
        if (tucked) {
            view.animate()?.cancel()
            view.animate()?.alpha(edgePeekAlpha())?.setDuration(200L)?.start()
            return
        }
        if (hideAtEdgeEnabled() && dockedSide != 0) {
            tuckBall()
        } else {
            view.animate()?.cancel()
            view.animate()?.alpha(idleAlpha())?.setDuration(IDLE_FADE_MS)?.start()
        }
    }

    /** 贴边自动隐藏：先照 Mika 朝贴边方向缩小 + 淡出，再把 48dp 窗口挪到屏幕外只露 20dp 半圆（带箭头）。 */
    private fun tuckBall() {
        if (expanded || tucked || dockedSide == 0) return
        val view = root ?: return
        val ball = ballContent ?: return
        cancelIdle()
        tucked = true
        pendingTuckSide = dockedSide
        view.animate()?.cancel()
        ball.animate()?.cancel()
        view.alpha = 1f
        ball.visibility = View.VISIBLE
        ball.alpha = 1f
        ball.scaleX = 1f
        ball.scaleY = 1f
        ball.pivotX = if (dockedSide == 1) 0f else ball.width.toFloat()
        ball.pivotY = ball.height / 2f
        ball.animate()
            .scaleX(0.6f).scaleY(0.6f).alpha(0f)
            .setDuration(TUCK_ANIM_MS)
            .start()
        main.removeCallbacks(tuckCommitRunnable)
        main.postDelayed(tuckCommitRunnable, TUCK_ANIM_MS + 10L)
    }

    private fun commitTuck() {
        if (!tucked || expanded) return
        val view = root ?: return
        val lp = params ?: return
        val ball = ballContent ?: return
        val sliver = edgeSliver ?: return
        val side = pendingTuckSide.takeIf { it != 0 } ?: dockedSide
        if (side == 0) {
            untuckBall()
            return
        }
        val (sw, _) = screenSize()
        ball.animate()?.cancel()
        ball.visibility = View.GONE
        ball.alpha = 1f
        ball.scaleX = 1f
        ball.scaleY = 1f
        sliver.side = side
        sliver.invalidate()
        sliver.layoutParams = FrameLayout.LayoutParams(
            dp(TUCK_SLIVER_DP), dp(40),
            Gravity.CENTER_VERTICAL or (if (side == 1) Gravity.END else Gravity.START),
        )
        sliver.visibility = View.VISIBLE
        sliver.alpha = 1f
        lp.x = if (side == 1) dp(TUCK_SLIVER_DP) - lp.width else sw - dp(TUCK_SLIVER_DP)
        view.alpha = 0f
        runCatching { wm.updateViewLayout(view, lp) }
        view.animate()?.alpha(edgePeekAlpha())?.setDuration(200L)?.start()
    }

    private fun untuckBall() {
        if (!tucked) return
        tucked = false
        pendingTuckSide = 0
        main.removeCallbacks(tuckCommitRunnable)
        val view = root ?: return
        val lp = params ?: return
        val (sw, _) = screenSize()
        view.animate()?.cancel()
        ballContent?.animate()?.cancel()
        edgeSliver?.animate()?.cancel()
        view.alpha = 1f
        edgeSliver?.visibility = View.GONE
        ballContent?.let {
            it.visibility = View.VISIBLE
            it.alpha = 1f
            it.scaleX = 1f
            it.scaleY = 1f
        }
        if (dockedSide != 0) lp.x = if (dockedSide == 1) 0 else max(0, sw - lp.width)
        runCatching { wm.updateViewLayout(view, lp) }
    }

    private fun attachBallGestures(view: View) {
        var downX = 0f
        var downY = 0f
        var startX = 0
        var startY = 0
        var moved = false
        var longPressed = false
        var revealedFromEdge = false
        var longPressJob: Runnable? = null
        var holdCancelArmed = false
        view.setOnTouchListener { _, ev ->
            val lp = params ?: return@setOnTouchListener false
            when (ev.actionMasked) {
                MotionEvent.ACTION_OUTSIDE -> {
                    // 4.4.4 修：点贴边探头时窗口自己从屏外挪回屏内（x 变 1248），系统会把同一根手指判成「窗外」再补一个 OUTSIDE，
                    // 导致刚唤醒就立刻又收起、第二次点不到。坐标落在当前窗口范围内的一律当误报忽略。
                    val inWindow = ev.rawX >= lp.x && ev.rawX <= lp.x + lp.width && ev.rawY >= lp.y && ev.rawY <= lp.y + lp.height
                    if (!inWindow && hideAtEdgeEnabled() && !tucked && dockedSide != 0 && !expanded && !arcOpen && !busy && !listening) {
                        cancelIdle()
                        tuckBall()
                    }
                    true
                }
                MotionEvent.ACTION_DOWN -> {
                    cancelIdle()
                    view.animate()?.cancel()
                    revealedFromEdge = tucked
                    if (tucked) untuckBall()
                    edgeSliver?.animate()?.cancel()
                    ballContent?.animate()?.cancel()
                    view.alpha = 1f
                    ballContent?.let {
                        it.visibility = View.VISIBLE
                        it.alpha = 1f
                        it.scaleX = 1f
                        it.scaleY = 1f
                    }
                    downX = ev.rawX
                    downY = ev.rawY
                    startX = lp.x
                    startY = lp.y
                    moved = false
                    longPressed = false
                    holdCancelArmed = false
                    // 4.4.4：贴边收起时也支持长按说话（以前贴边第一下只能唤醒，长按没反应）
                    if (holdToTalkEnabled()) {
                        val job = Runnable {
                            if (!moved && !longPressed) {
                                longPressed = true
                                view.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
                                startBallHoldTalk()
                            }
                        }
                        longPressJob = job
                        main.postDelayed(job, 320L)
                    }
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = ev.rawX - downX
                    val dy = ev.rawY - downY
                    // 4.4.6：长按说话期间不拖球——上移超过 64dp = 准备取消（底部语音条提示变「松开 取消」）
                    if (longPressed && talkByTouch && listening) {
                        val cancel = dy < -dp(64)
                        if (cancel != holdCancelArmed) {
                            holdCancelArmed = cancel
                            voiceHud?.setCancelArmed(cancel)
                        }
                        return@setOnTouchListener true
                    }
                    if (!moved && hypot(dx.toDouble(), dy.toDouble()) > dp(6)) {
                        moved = true
                        longPressJob?.let { main.removeCallbacks(it) }
                        longPressJob = null
                    }
                    if (moved) {
                        val (sw, sh) = screenSize()
                        tucked = false
                        dockedSide = 0
                        lp.x = (startX + dx.toInt()).coerceIn(0, max(0, sw - lp.width))
                        lp.y = (startY + dy.toInt()).coerceIn(0, max(0, sh - lp.height))
                        runCatching { wm.updateViewLayout(view, lp) }
                    }
                    true
                }
                MotionEvent.ACTION_UP -> {
                    longPressJob?.let { main.removeCallbacks(it) }
                    longPressJob = null
                    if (moved) {
                        settleAfterDrag()
                        scheduleIdle()
                    } else if (longPressed) {
                        // 4.4.6：长按说话松手——上移过 → 取消；否则停止收音等识别结果自动发送
                        if (holdCancelArmed) {
                            cancelSpeech()
                            scheduleIdle()
                        } else if (talkByTouch && listening && dictTarget == DICT_SEND && !dictReleasing) {
                            dictReleasing = true
                            voiceHud?.setHint("正在转文字…")
                            dictEngine?.stop()
                        }
                        holdCancelArmed = false
                    } else {
                        // Mika：点贴边半圆只把球唤醒出来，不直接弹扇形；再点一次球才展开
                        if (revealedFromEdge) scheduleIdle() else openArcMenu()
                    }
                    true
                }
                MotionEvent.ACTION_CANCEL -> {
                    longPressJob?.let { main.removeCallbacks(it) }
                    longPressJob = null
                    holdCancelArmed = false
                    if (moved) settleAfterDrag() else if (longPressed && talkByTouch && listening) {
                        cancelSpeech()
                    }
                    scheduleIdle()
                    true
                }
                else -> false
            }
        }
    }

    /**
     * 贴边隐藏用「沙僧探头」logo（替代 4.4.1 的灰白半圆+箭头）：
     * 把 40dp 沙僧圆头像圆心压在屏幕实边上，只露出靠屏内的半张脸（20dp），窗口很淡（edgePeekAlpha ≤20%）。
     */
    private inner class EdgeSliverView(context: Context) : View(context) {
        var side: Int = 1
        private val avatar: Bitmap? = runCatching { loadAvatarBitmap() ?: BitmapFactory.decodeResource(resources, R.drawable.ic_float_avatar) }.getOrNull()
        private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = 0xFFFFFFFF.toInt()
            style = Paint.Style.FILL
        }
        private val ring = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = 0xFFF0F1F2.toInt()
            style = Paint.Style.STROKE
            strokeWidth = dp(1).toFloat()
        }
        private val bitmapPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
        private val clip = Path()
        private val dst = RectF()

        override fun onDraw(canvas: Canvas) {
            val r = height / 2f
            val cx = if (side == 1) 0f else width.toFloat()
            val cy = r
            canvas.drawCircle(cx, cy, r, fill)
            val bmp = avatar
            if (bmp != null) {
                val avatarR = r - ring.strokeWidth
                clip.reset()
                clip.addCircle(cx, cy, avatarR, Path.Direction.CW)
                dst.set(cx - avatarR, cy - avatarR, cx + avatarR, cy + avatarR)
                canvas.save()
                canvas.clipPath(clip)
                canvas.drawBitmap(bmp, null, dst, bitmapPaint)
                canvas.restore()
            }
            canvas.drawCircle(cx, cy, r - ring.strokeWidth / 2f, ring)
        }
    }

    private fun expand() {
        if (!busy) {
            val stored = loadStoredMessages()
            messages.clear()
            messages.addAll(stored)
        }
        val (sw, sh) = screenSize()
        removeRoot()
        expanded = true
        // 卡片对齐 Mika：可见卡面默认 322dp 宽、屏幕 58% 高（窗口多留 16dp 给圆角和阴影）；
        // 极客可拖右下角自由缩放，顶部按钮一键放大，尺寸记住。
        val density = resources.displayMetrics.density
        val screenWDp = (sw / density).toInt()
        val screenHDp = (sh / density).toInt()
        val maxWDp = min(656, screenWDp - 16)
        val maxHDp = min(816, screenHDp - 64)
        val schema = prefs.getInt("panel_size_schema", 0)
        val savedW = if (schema >= PANEL_SIZE_SCHEMA) prefs.getInt("panel_w", 0) else 0
        val savedH = if (schema >= PANEL_SIZE_SCHEMA) prefs.getInt("panel_h", 0) else 0
        // 4.4.0 卡片大小四档（小 85% / 标准 100% / 大 115% / 特大 130%），没有拖过尺寸时按档位算默认大小
        val baseH = min((sh * 0.58f).roundToInt() + dp(16), min(dp(616), max(dp(316), sh - dp(64))))
        val scaledH = (baseH * cardScaleFactor()).roundToInt().coerceIn(min(dp(316), sh - dp(64)), max(dp(316), sh - dp(64)))
        val defaultHDp = (scaledH / density).roundToInt()
        val defaultWDp = ((min(dp(338), sw - dp(16)) * cardScaleFactor()) / density).roundToInt()
        val wDp = (if (savedW > 0) savedW else defaultWDp).coerceIn(276, max(276, maxWDp))
        val hDp = (if (savedH > 0) savedH else defaultHDp).coerceIn(316, max(316, maxHDp))
        val w = min(dp(wDp), sw - dp(16))
        val h = min(dp(hDp), sh - dp(64))
        val margin = dp(8)
        val safeTop = topSafeInset() + margin
        val defaultX = ((sw - w) / 2).coerceIn(margin, max(margin, sw - w - margin))
        val defaultY = (sh - h - dp(96)).coerceIn(safeTop, max(safeTop, sh - h - margin))
        val savedX = prefs.getInt("panel_x", Int.MIN_VALUE)
        val savedY = prefs.getInt("panel_y", Int.MIN_VALUE)
        val x = if (savedX != Int.MIN_VALUE && savedY != Int.MIN_VALUE)
            savedX.coerceIn(margin, max(margin, sw - w - margin)) else defaultX
        val y = if (savedX != Int.MIN_VALUE && savedY != Int.MIN_VALUE)
            savedY.coerceIn(safeTop, max(safeTop, sh - h - margin)) else defaultY
        val wlp = WindowManager.LayoutParams(
            w, h, overlayType(),
            WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            this.x = x
            this.y = y
            softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
            // 真全屏时要能铺到刘海/挖孔和状态栏区域（进全屏后由 header 自己让出顶部 inset）
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }
        val card = buildExpandedCard()
        card.setOnKeyListener { _, keyCode, event ->
            if (keyCode == KeyEvent.KEYCODE_BACK && event.action == KeyEvent.ACTION_UP) {
                if (isFullscreen) exitFullscreen() else collapse()
                true
            } else false
        }
        // 浮层窗口系统不会自动按输入法缩，自己读 IME insets 把卡片抬到键盘上方并缩到刚好放下
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            card.setOnApplyWindowInsetsListener { _, insets ->
                val ime = insets.getInsets(WindowInsets.Type.ime()).bottom
                val top = insets.getInsets(WindowInsets.Type.statusBars() or WindowInsets.Type.displayCutout()).top
                applyImeBottom(ime, top)
                insets
            }
        }
        root = card
        params = wlp
        runCatching { wm.addView(card, wlp) }.onFailure { stopSelf() }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) card.requestApplyInsets()
        renderMessages()
    }

    /** 聚焦输入框后 IME 动画结束前多探几次，防止某些机型不回调 WindowInsets。 */
    private fun pulseImeCheck() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
        val token = ++imeProbeToken
        for (delay in longArrayOf(80L, 180L, 320L, 520L, 800L)) {
            main.postDelayed({
                if (!expanded || token != imeProbeToken) return@postDelayed
                val insets = root?.rootWindowInsets ?: return@postDelayed
                val ime = insets.getInsets(WindowInsets.Type.ime()).bottom
                val top = insets.getInsets(WindowInsets.Type.statusBars() or WindowInsets.Type.displayCutout()).top
                applyImeBottom(ime, top)
            }, delay)
        }
    }

    private fun applyImeBottom(rawBottom: Int, windowTopInset: Int = 0) {
        val view = root ?: return
        val lp = params ?: return
        val (sw, sh) = screenSize()
        val loc = IntArray(2)
        view.getLocationOnScreen(loc)
        val windowBottom = loc[1] + view.height
        val imeShowing = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
            view.rootWindowInsets?.isVisible(WindowInsets.Type.ime()) == true
        // 浮层窗口的 IME inset 是「输入法盖住本窗口的高度」，不是整屏键盘高度：
        // 用窗口底边 - inset 得到屏幕上的键盘顶边；卡片挪到键盘上方后 inset 变 0，
        // 靠 WindowInsets.isVisible(ime())（以及 imeWatch 定时确认）判断键盘还在不在。
        val rawTop = if (rawBottom > 0) windowBottom - rawBottom else 0
        Log.d(TAG, "ime apply raw=$rawBottom winBottom=$windowBottom rawTop=$rawTop showing=$imeShowing visible=$imeVisible lp=${lp.width}x${lp.height}@${lp.x},${lp.y}")
        if (!imeShowing && rawTop <= dp(32)) {
            main.removeCallbacks(imeWatch)
            if (imeVisible) {
                imeVisible = false
                cardImeTop = 0
                if (preImeValid) {
                    lp.x = preImeX
                    lp.y = preImeY
                    lp.width = preImeW
                    lp.height = preImeH
                    preImeValid = false
                    runCatching { wm.updateViewLayout(view, lp) }
                    chatScroll?.post { chatScroll?.fullScroll(View.FOCUS_DOWN) }
                }
            }
            return
        }
        val imeTopRaw = when {
            rawTop > 0 -> rawTop
            cardImeTop > 0 -> cardImeTop
            else -> return
        }
        // 候选栏多一行少一行不跟着抖；键盘变高立刻让，明显变矮（切表情/收起）才跟
        val imeTop = when {
            !imeVisible || cardImeTop <= 0 -> imeTopRaw
            imeTopRaw <= cardImeTop -> imeTopRaw
            imeTopRaw - cardImeTop > dp(48) -> imeTopRaw
            else -> cardImeTop
        }
        if (!imeVisible) {
            preImeX = lp.x
            preImeY = lp.y
            preImeW = lp.width
            preImeH = lp.height
            preImeValid = true
        }
        imeVisible = true
        cardImeTop = imeTop
        val safeTop = max(if (windowTopInset > 0) windowTopInset else topSafeInset(), dp(24))
        val topLimit = safeTop + dp(8)
        val bottomLimit = imeTop - dp(8)
        val newW: Int
        val newH: Int
        val newX: Int
        val newY: Int
        if (isFullscreen) {
            // 全屏时键盘弹出：整屏保持宽度铺满，高度缩到键盘上沿（y=0 不动）
            newW = sw
            newH = max(dp(250), bottomLimit)
            newX = 0
            newY = 0
        } else {
            val available = max(dp(190), bottomLimit - topLimit)
            val desiredH = if (preImeValid) preImeH else lp.height
            newH = min(desiredH, available).coerceAtLeast(min(dp(250), available))
            newW = min(lp.width, min(dp(656), sw - dp(16)))
            newY = (bottomLimit - newH).coerceIn(topLimit, max(topLimit, sh - newH))
            val maxX = max(0, sw - newW - dp(8))
            newX = lp.x.coerceIn(min(dp(8), maxX), maxX)
        }
        main.removeCallbacks(imeWatch)
        main.postDelayed(imeWatch, 280L)
        if (lp.width == newW && lp.height == newH && lp.x == newX && lp.y == newY) return
        Log.d(TAG, "ime fit imeTop=$imeTop rawTop=$rawTop -> ${newW}x${newH}@$newX,$newY")
        lp.width = newW
        lp.height = newH
        lp.x = newX
        lp.y = newY
        runCatching { wm.updateViewLayout(view, lp) }
        chatScroll?.post { chatScroll?.fullScroll(View.FOCUS_DOWN) }
    }

    private fun collapse() {
        removeRoot()
        expanded = false
        chatList = null
        chatScroll = null
        inputView = null
        quickScroll = null
        clearLink = null
        if (Settings.canDrawOverlays(this)) showBall()
    }

    private fun persistCardSize(widthPx: Int, heightPx: Int) {
        if (isFullscreen) return
        val density = resources.displayMetrics.density
        val editor = prefs.edit()
            .putInt("panel_w", (widthPx / density).roundToInt())
            .putInt("panel_h", (heightPx / density).roundToInt())
            .putInt("panel_size_schema", PANEL_SIZE_SCHEMA)
        val lp = params
        if (lp != null && !imeVisible) {
            editor.putInt("panel_x", lp.x).putInt("panel_y", lp.y)
        }
        editor.apply()
    }

    private fun defaultCardWidthPx(sw: Int): Int {
        val maxW = max(dp(276), sw - dp(16))
        val base = min(dp(338), maxW)
        return (base * cardScaleFactor()).roundToInt().coerceIn(min(dp(276), maxW), maxW)
    }

    private fun defaultCardHeightPx(sh: Int): Int {
        val maxH = max(dp(316), sh - dp(64))
        val base = min((sh * 0.58f).roundToInt() + dp(16), min(dp(616), maxH))
        return (base * cardScaleFactor()).roundToInt().coerceIn(min(dp(316), maxH), maxH)
    }

    /** 拖右下角自由缩放：左上角不动，右下角跟手，限制在屏幕内。 */
    private fun resizeCardFromTopLeft(widthPx: Int, heightPx: Int, startX: Int, startY: Int, persist: Boolean = false) {
        if (imeVisible) return
        val view = root ?: return
        val lp = params ?: return
        val (sw, sh) = screenSize()
        val minW = dp(276)
        val minH = dp(316)
        val maxW = max(minW, min(dp(656), sw - startX - dp(8)))
        val maxH = max(minH, min(dp(816), sh - startY - dp(8)))
        val nw = widthPx.coerceIn(minW, maxW)
        val nh = heightPx.coerceIn(minH, maxH)
        val maxX = max(0, sw - nw - dp(8))
        lp.x = startX.coerceIn(min(dp(8), maxX), maxX)
        lp.y = startY.coerceIn(0, max(0, sh - nh - dp(8)))
        lp.width = nw
        lp.height = nh
        runCatching { wm.updateViewLayout(view, lp) }
        if (persist) persistCardSize(nw, nh)
    }

    /** 一键放大/还原：保持右下角锚点，卡片向右上长。 */
    private fun resizeCardKeepingBottomRight(widthPx: Int, heightPx: Int) {
        val view = root ?: return
        val lp = params ?: return
        val (sw, sh) = screenSize()
        val minW = dp(276)
        val minH = dp(316)
        val imeOn = imeVisible && cardImeTop > 0
        val topLimit = if (imeOn) topSafeInset() + dp(8) else 0
        val bottomLimit = if (imeOn) cardImeTop - dp(8) else sh - dp(8)
        val maxW = max(minW, sw - dp(16))
        val maxH = max(minH, if (imeOn) max(minH, bottomLimit - topLimit) else min(dp(816), sh - dp(64)))
        val nw = widthPx.coerceIn(minW, maxW)
        val nh = heightPx.coerceIn(minH, maxH)
        val bottom = min(lp.y + lp.height, bottomLimit)
        lp.width = nw
        lp.height = nh
        val maxX = max(0, sw - nw - dp(8))
        // 一键放大/还原都保持左右居中，四角留白对称，不贴屏幕边
        lp.x = ((sw - nw) / 2).coerceIn(min(dp(8), maxX), maxX)
        lp.y = (bottom - nh).coerceIn(topLimit, max(topLimit, bottomLimit - nh))
        runCatching { wm.updateViewLayout(view, lp) }
        persistCardSize(nw, nh)
    }

    private fun teardown() {
        removeRoot()
        chatList = null
        chatScroll = null
        inputView = null
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) stopForeground(STOP_FOREGROUND_REMOVE)
        else @Suppress("DEPRECATION") stopForeground(true)
        stopSelf()
    }

    private fun buildNotification(hidden: Boolean): android.app.Notification {
        val open = PendingIntent.getActivity(
            this, 0,
            packageManager.getLaunchIntentForPackage(packageName) ?: Intent(),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentIntent(open)
        if (hidden) {
            val restoreIntent = Intent(this, FloatingBallService::class.java).setAction(ACTION_RESTORE)
            val restore = PendingIntent.getService(
                this, 40733, restoreIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            return builder
                .setContentTitle("悬浮胶囊已隐藏")
                .setContentText("点「恢复胶囊」重新显示；或进资料哭 › 个人 Agent › 悬浮胶囊 再打开")
                .addAction(0, "恢复胶囊", restore)
                .setOngoing(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .build()
        }
        return builder
            .setContentTitle("悬浮球 Agent 运行中")
            .setContentText("点悬浮胶囊可问这一屏、说话、打字，或直接让 Agent 帮你办事")
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .build()
    }

    private fun updateForegroundNotification(hidden: Boolean) {
        runCatching {
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            manager.notify(NOTIFICATION_ID, buildNotification(hidden))
        }
    }

    private fun startForegroundSafely() {
        if (started) return
        started = true
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(CHANNEL_ID, "悬浮球 Agent", NotificationManager.IMPORTANCE_MIN).apply {
                description = "在其他应用上层显示资料哭悬浮球 / 悬浮胶囊"
                setShowBadge(false)
            }
            manager.createNotificationChannel(channel)
        }
        val notification = buildNotification(false)
        val ok = runCatching {
            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        }.isSuccess
        if (!ok) {
            // 没能占到前台（系统不让起前台服务）：主动收尾，避免之后被系统按「没调 startForeground」强杀
            started = false
            runCatching { stopSelf() }
        }
    }

    /* ───────────── 绘制工具 ───────────── */

    private fun rounded(bg: Int, radiusDp: Int, strokeColor: Int = 0, strokeDp: Int = 0): Drawable =
        ContinuousCornerDrawable(
            bg = bg,
            radiusPx = dp(radiusDp).toFloat(),
            strokeColor = strokeColor,
            strokePx = if (strokeDp > 0) dp(strokeDp).toFloat() else 0f,
        )

    private fun oval(bg: Int, strokeColor: Int = 0, strokeDp: Int = 0): GradientDrawable =
        GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(bg)
            if (strokeDp > 0) setStroke(dp(strokeDp), strokeColor)
        }

    private fun roundedTop(bg: Int, radiusDp: Int): GradientDrawable = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        setColor(bg)
        val r = dp(radiusDp).toFloat()
        cornerRadii = floatArrayOf(r, r, r, r, 0f, 0f, 0f, 0f)
    }

    /**
     * iOS 连续曲率（squircle 近似）背景。
     *
     * Android 的 GradientDrawable 只能画普通四分之一圆弧（直线曲率 0 到圆弧曲率突变）；
     * 这里在每个角的内切圆区域用超椭圆方程采样：指数 n=2 即普通圆弧，n≈5 时转弯更早、
     * 角部更饱满，接近 UIKit `cornerCurve = .continuous` 的观感。
     * 系统阴影与 clipToOutline 仍由 [getOutline] 的同半径圆角近似提供（Outline 不支持自定义曲线）。
     */
    private class ContinuousCornerDrawable(
        bg: Int,
        private val radiusPx: Float,
        strokeColor: Int = 0,
        private val strokePx: Float = 0f,
    ) : Drawable() {
        private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.FILL
            color = bg
        }
        private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            color = strokeColor
            strokeWidth = strokePx
        }
        private val shape = Path()

        override fun onBoundsChange(b: Rect) {
            super.onBoundsChange(b)
            rebuild(b.width().toFloat(), b.height().toFloat())
        }

        private fun rebuild(w: Float, h: Float) {
            shape.reset()
            if (w <= 0f || h <= 0f) return
            val r = radiusPx.coerceAtMost(minOf(w, h) / 2f)
            if (r <= 0f) {
                shape.addRect(0f, 0f, w, h, Path.Direction.CW)
                return
            }
            // 超椭圆指数与每角采样段数：n 越大越接近连续曲率，22 段在手机密度下已无折线感。
            val exponent = 2.0 / 5.0
            val segments = 22
            // 圆心 x/y + 起止角（弧度），按顺时针：左上、右上、右下、左下。
            val corners = arrayOf(
                doubleArrayOf(r.toDouble(), r.toDouble(), Math.PI, Math.PI * 1.5),
                doubleArrayOf((w - r).toDouble(), r.toDouble(), Math.PI * 1.5, Math.PI * 2.0),
                doubleArrayOf((w - r).toDouble(), (h - r).toDouble(), 0.0, Math.PI / 2.0),
                doubleArrayOf(r.toDouble(), (h - r).toDouble(), Math.PI / 2.0, Math.PI),
            )
            var first = true
            for (c in corners) {
                val cx = c[0]
                val cy = c[1]
                for (i in 0..segments) {
                    val t = c[2] + (c[3] - c[2]) * i / segments
                    val cos = cos(t)
                    val sin = sin(t)
                    val x = cx + r * sign(cos) * abs(cos).pow(exponent)
                    val y = cy + r * sign(sin) * abs(sin).pow(exponent)
                    if (first) {
                        shape.moveTo(x.toFloat(), y.toFloat())
                        first = false
                    } else {
                        shape.lineTo(x.toFloat(), y.toFloat())
                    }
                }
            }
            shape.close()
        }

        override fun draw(canvas: Canvas) {
            canvas.drawPath(shape, fillPaint)
            if (strokePx > 0f) canvas.drawPath(shape, strokePaint)
        }

        override fun getOutline(outline: Outline) {
            outline.setRoundRect(bounds, radiusPx)
        }

        override fun setAlpha(alpha: Int) {
            fillPaint.alpha = alpha
            strokePaint.alpha = alpha
        }

        override fun setColorFilter(colorFilter: android.graphics.ColorFilter?) {
            fillPaint.colorFilter = colorFilter
            strokePaint.colorFilter = colorFilter
        }

        @Deprecated("Deprecated in Java")
        override fun getOpacity(): Int = PixelFormat.TRANSLUCENT
    }

    private fun textView(text: String, sizeSp: Float, color: Int, bold: Boolean = false): TextView =
        TextView(this).apply {
            this.text = text
            setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
            setTextColor(color)
            includeFontPadding = false
            if (bold) setTypeface(typeface, Typeface.BOLD)
        }

    private fun circleClip(image: ImageView): ImageView = image.apply {
        scaleType = ImageView.ScaleType.CENTER_CROP
        clipToOutline = true
        outlineProvider = object : ViewOutlineProvider() {
            override fun getOutline(view: View, outline: Outline) {
                outline.setOval(0, 0, view.width, view.height)
            }
        }
    }

    /** 4.4.3：用户自定义 Logo（外观页同步到 filesDir/float_avatar.png）；没有返回 null 用默认沙僧头像。 */
    private fun loadAvatarBitmap(): Bitmap? = runCatching {
        val f = File(filesDir, AVATAR_FILE)
        if (f.exists() && f.length() > 0) BitmapFactory.decodeFile(f.absolutePath) else null
    }.getOrNull()

    private fun setAvatarImage(image: ImageView) {
        val bmp = loadAvatarBitmap()
        if (bmp != null) image.setImageBitmap(bmp) else image.setImageResource(R.drawable.ic_float_avatar)
    }

    /** 4.4.0 悬浮球头像换回用户的沙僧头像（裁掉白边、主体放大，圆形裁切只留 1dp 白边）。 */
    private fun avatarView(sizeDp: Int): ImageView = circleClip(ImageView(this).apply {
        setAvatarImage(this)
    }).apply {
        layoutParams = FrameLayout.LayoutParams(dp(sizeDp), dp(sizeDp), Gravity.CENTER)
    }

    /* ───────────── 球态：两套皮肤 ───────────── */

    /** Mika 式圆形悬浮球：40dp 圆球 + 38dp 沙僧头像（1dp 白边），窗口 48dp 含阴影留边，无蓝色底。 */
    private fun buildMikaBall(): View {
        val wrap = FrameLayout(this).apply { setBackgroundColor(Color.TRANSPARENT) }
        val ball = FrameLayout(this).apply {
            tag = "zlk_ball_content"
            background = oval(0xFFFFFFFF.toInt(), 0xFFF0F1F2.toInt(), 1)
            elevation = dp(4).toFloat()
        }
        val avatar = circleClip(ImageView(this).apply {
            setAvatarImage(this)
        })
        ball.addView(avatar, FrameLayout.LayoutParams(dp(38), dp(38), Gravity.CENTER))
        wrap.addView(ball, FrameLayout.LayoutParams(dp(40), dp(40), Gravity.CENTER))
        addEdgeSliver(wrap)
        return wrap
    }

    /** Pocket 皮肤：同样是沙僧头像圆球，只在右下角多一个在线绿点。 */
    private fun buildPocketBall(): View {
        val wrap = FrameLayout(this).apply { setBackgroundColor(Color.TRANSPARENT) }
        val ball = FrameLayout(this).apply {
            tag = "zlk_ball_content"
            background = oval(0xFFFFFFFF.toInt(), 0xFFF0F1F2.toInt(), 1)
            elevation = dp(4).toFloat()
        }
        val avatar = circleClip(ImageView(this).apply {
            setAvatarImage(this)
        })
        ball.addView(avatar, FrameLayout.LayoutParams(dp(38), dp(38), Gravity.CENTER))
        val dot = View(this).apply {
            background = oval(0xFF22C55E.toInt(), Color.WHITE, 2)
            layoutParams = FrameLayout.LayoutParams(dp(9), dp(9), Gravity.BOTTOM or Gravity.END).apply {
                marginEnd = dp(2)
                bottomMargin = dp(2)
            }
        }
        ball.addView(dot)
        wrap.addView(ball, FrameLayout.LayoutParams(dp(40), dp(40), Gravity.CENTER))
        addEdgeSliver(wrap)
        return wrap
    }

    private fun addEdgeSliver(wrap: FrameLayout) {
        val sliver = EdgeSliverView(this).apply {
            tag = "zlk_edge_sliver"
            visibility = View.GONE
        }
        wrap.addView(sliver, FrameLayout.LayoutParams(
            dp(TUCK_SLIVER_DP), dp(40),
            Gravity.CENTER_VERTICAL or Gravity.START,
        ))
    }

    /* ───────────── 展开卡片 ───────────── */

    /** 卡片整窗拖拽：照录音悬浮字幕的 OverlayRootLayout 思路，根容器旁路观察触摸、非控件区整窗可拖。 */
    private fun setupCardDrag(rootView: CardRootLayout, scroll: ScrollView, controls: List<View>) {
        val threshold = dp(4)
        var startRawX = 0f
        var startRawY = 0f
        var startX = 0
        var startY = 0
        var dragging = false
        var ownGesture = false
        var chatPending = false
        rootView.shouldInterceptTouch = { ownGesture || dragging }
        rootView.touchObserver = observer@{ event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    startRawX = event.rawX
                    startRawY = event.rawY
                    dragging = false
                    ownGesture = false
                    chatPending = false
                    val lp = params ?: return@observer
                    startX = lp.x
                    startY = lp.y
                    if (isFullscreen) return@observer
                    val onControl = controls.any { hitView(it, rootView, event.x, event.y) }
                    val inChat = !onControl && hitView(scroll, rootView, event.x, event.y)
                    val chatScrollable = inChat && (scroll.canScrollVertically(1) || scroll.canScrollVertically(-1))
                    ownGesture = !onControl && !inChat && !imeVisible
                    chatPending = !onControl && inChat && chatScrollable && !imeVisible
                }
                MotionEvent.ACTION_MOVE -> {
                    val lp = params ?: return@observer
                    if (!isFullscreen && !imeVisible && (ownGesture || chatPending)) {
                        val dx = event.rawX - startRawX
                        val dy = event.rawY - startRawY
                        val distSq = dx * dx + dy * dy
                        if (chatPending && distSq > threshold * threshold) {
                            val horizontal = abs(dx) > abs(dy) * 1.15f
                            val canScrollDir = scroll.canScrollVertically(if (dy > 0) -1 else 1)
                            if (horizontal || !canScrollDir) {
                                chatPending = false
                                ownGesture = true
                                dragging = true
                                rootView.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
                            } else {
                                // 纵向且消息还能滚：本次手势交给消息区滚动
                                chatPending = false
                            }
                        } else if (ownGesture && !dragging && distSq > threshold * threshold) {
                            dragging = true
                            rootView.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
                        }
                        if (dragging) {
                            val (sw, sh) = screenSize()
                            val margin = dp(8)
                            val minY = topSafeInset() + margin
                            val maxX = max(margin, sw - lp.width - margin)
                            val maxY = max(minY, sh - lp.height - margin)
                            lp.x = (startX + dx.toInt()).coerceIn(margin, maxX)
                            lp.y = (startY + dy.toInt()).coerceIn(minY, maxY)
                            runCatching { wm.updateViewLayout(rootView, lp) }
                        }
                    }
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    if (dragging) {
                        params?.let { prefs.edit().putInt("panel_x", it.x).putInt("panel_y", it.y).apply() }
                    }
                    dragging = false
                    ownGesture = false
                    chatPending = false
                }
            }
        }
    }

    private fun hitView(view: View?, container: ViewGroup, x: Float, y: Float): Boolean {
        if (view == null || view.visibility != View.VISIBLE) return false
        val rect = Rect()
        view.getDrawingRect(rect)
        container.offsetDescendantRectToMyCoords(view, rect)
        return rect.contains(x.toInt(), y.toInt())
    }

    /**
     * 4.4.0：放大 = 真全屏（铺满整个屏幕，0,0 起、宽高=屏幕，去掉 8dp 留白和 24dp 圆角），
     * 不再像 4.3.x 那样被 maxW/maxH 夹成「接近全屏」；再点一次还原到放大前的卡片大小。
     */
    private fun toggleLargeCard() {
        if (imeVisible) return
        if (isFullscreen) exitFullscreen() else enterFullscreen()
    }

    private fun enterFullscreen() {
        if (isFullscreen) return
        val view = root ?: return
        val lp = params ?: return
        fullPrevX = lp.x
        fullPrevY = lp.y
        fullPrevW = lp.width
        fullPrevH = lp.height
        fullPrevValid = true
        isFullscreen = true
        val (sw, sh) = screenSize()
        // 先改样式再改窗口尺寸，避免全屏第一帧还带 8dp 白边
        outerRef?.setPadding(0, 0, 0, 0)
        cardRef?.apply {
            background = ColorDrawable(0xFFFFFFFF.toInt())
            elevation = 0f
            clipToOutline = false
        }
        headerRef?.setPadding(dp(12), topSafeInset() + dp(8), dp(10), dp(6))
        resizeGripRef?.visibility = View.GONE
        fullscreenBtn?.contentDescription = "退出全屏"
        // 白色全屏时尽量让系统把状态栏图标切成深色（部分 ROM 的悬浮窗没有这个控制权，失败忽略）
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            runCatching {
                view.windowInsetsController?.setSystemBarsAppearance(
                    WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS,
                    WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS,
                )
            }
        }
        lp.x = 0
        lp.y = 0
        lp.width = sw
        lp.height = sh
        runCatching { wm.updateViewLayout(view, lp) }
    }

    private fun exitFullscreen() {
        if (!isFullscreen) return
        val view = root ?: return
        val lp = params ?: return
        val (sw, sh) = screenSize()
        isFullscreen = false
        outerRef?.setPadding(dp(8), dp(8), dp(8), dp(8))
        cardRef?.apply {
            background = rounded(0xFFFFFFFF.toInt(), 24, 0xFFF0F1F2.toInt(), 1)
            elevation = dp(3).toFloat()
            clipToOutline = true
        }
        headerRef?.setPadding(dp(8), dp(8), dp(8), dp(6))
        resizeGripRef?.visibility = View.VISIBLE
        fullscreenBtn?.contentDescription = "全屏"
        val margin = dp(8)
        val maxW = max(dp(276), sw - dp(16))
        val maxH = max(dp(316), sh - dp(64))
        lp.width = (if (fullPrevValid) fullPrevW else defaultCardWidthPx(sw)).coerceIn(min(dp(276), maxW), maxW)
        lp.height = (if (fullPrevValid) fullPrevH else defaultCardHeightPx(sh)).coerceIn(min(dp(316), maxH), maxH)
        val safeTop = topSafeInset() + margin
        if (fullPrevValid) {
            lp.x = fullPrevX.coerceIn(margin, max(margin, sw - lp.width - margin))
            lp.y = fullPrevY.coerceIn(safeTop, max(safeTop, sh - lp.height - margin))
        } else {
            lp.x = ((sw - lp.width) / 2).coerceIn(margin, max(margin, sw - lp.width - margin))
            lp.y = max(safeTop, sh - lp.height - dp(96))
        }
        runCatching { wm.updateViewLayout(view, lp) }
    }

    private fun buildExpandedCard(): View {
        val outer = CardRootLayout(this).apply {
            setPadding(dp(8), dp(8), dp(8), dp(8))
            setBackgroundColor(Color.TRANSPARENT)
            isFocusableInTouchMode = true
        }
        outerRef = outer
        val controls = mutableListOf<View>()
        // 对齐 App 微信读书品牌规范：白底 / #F7F7F8 填充 / #F0F1F2 细线 / 冷灰文字 / #2E7BE9 唯一强调蓝
        val paper = 0xFFFFFFFF.toInt()
        val ink = 0xFF1A1A1A.toInt()
        val ink2 = 0xFF74787D.toInt()
        val ink3 = 0xFF9AA0A6.toInt()
        val line = 0xFFF0F1F2.toInt()
        val paper2 = 0xFFF7F7F8.toInt()
        val accent = 0xFF2E7BE9.toInt()
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = rounded(paper, 24, line, 1)
            elevation = dp(3).toFloat()
            clipToOutline = true
        }
        cardRef = card

        // 顶栏：对齐 Mika 紧凑头——28dp logo + 标题 + 一键放大/还原 + 收起，无「完整版」占位
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = rounded(paper, 0)
            setPadding(dp(8), dp(8), dp(8), dp(6))
        }
        headerRef = header
        val headAvatar = avatarView(28)
        header.addView(headAvatar, LinearLayout.LayoutParams(dp(28), dp(28)).apply { marginStart = dp(2) })
        val titles = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = dp(7) }
        }
        titles.addView(textView("资料哭 Agent", 14.5f, ink, true))
        header.addView(titles)

        val btnExpand = ImageView(this).apply {
            setImageResource(R.drawable.ic_float_expand)
            scaleType = ImageView.ScaleType.FIT_CENTER
            setPadding(dp(9), dp(9), dp(9), dp(9))
            contentDescription = "全屏"
            setOnClickListener { toggleLargeCard() }
        }
        fullscreenBtn = btnExpand
        header.addView(btnExpand, LinearLayout.LayoutParams(dp(34), dp(34)).apply { marginEnd = dp(1) })
        controls.add(btnExpand)
        val btnClose = textView("✕", 15f, ink3).apply {
            gravity = Gravity.CENTER
            setPadding(dp(6), dp(4), dp(6), dp(4))
            setOnClickListener { collapse() }
        }
        header.addView(btnClose, LinearLayout.LayoutParams(dp(30), dp(30)))
        controls.add(btnClose)
        card.addView(header)

        // 消息区（主体）
        val scroll = ScrollView(this).apply {
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f)
            isFillViewport = true
            setPadding(dp(2), dp(2), dp(2), dp(6))
            clipToPadding = false
        }
        val list = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT)
        }
        scroll.addView(list)
        card.addView(scroll)
        chatScroll = scroll
        chatList = list

        // 快捷提问：只在空态显示，聊起来后把空间让给消息
        val quickRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(dp(2), dp(2), dp(2), dp(4))
        }
        for (q in listOf("今天有什么课？", "截止雷达", "未完成待办")) {
            val chip = textView(q, 11.5f, ink2, false).apply {
                background = rounded(Color.WHITE, 13, line, 1)
                setPadding(dp(10), dp(4), dp(10), dp(4))
                setOnClickListener { startQuery(q) }
            }
            quickRow.addView(chip, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                marginEnd = dp(6)
            })
        }
        val quick = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            addView(quickRow)
        }
        quickScroll = quick
        controls.add(quick)
        card.addView(quick, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

        // 输入行：灰底圆角输入框 + 深色圆形发送键
        val inputRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(2), dp(4), dp(2), dp(4))
        }
        val edit = EditText(this).apply {
            hint = INPUT_HINT
            setHintTextColor(ink3)
            setTextColor(ink)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            background = rounded(paper2, 18)
            setPadding(dp(12), dp(9), dp(12), dp(9))
            maxLines = 3
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE
            imeOptions = EditorInfo.IME_ACTION_SEND
            setOnEditorActionListener { _, actionId, _ ->
                if (actionId == EditorInfo.IME_ACTION_SEND) {
                    startQuery(text?.toString() ?: "")
                    true
                } else false
            }
            setOnClickListener { pulseImeCheck() }
            setOnFocusChangeListener { _, hasFocus -> if (hasFocus) pulseImeCheck() else pulseImeCheck() }
            // 4.4.5：输入框长按说话（对齐豆包）——按住 280ms 开始听，边听边把字写进输入框，松手定稿；上滑取消；轻点照常弹键盘。
            // 自己接管触摸（不交给 EditText 的原生长按选字），否则长按会被系统的文字选择抢走。
            isLongClickable = false
            setOnTouchListener { v, ev ->
                val e = v as EditText
                when (ev.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        dictHoldJob?.let { main.removeCallbacks(it) }
                        dictHoldFired = false
                        dictDownRawY = ev.rawY
                        val job = Runnable {
                            dictHoldJob = null
                            if (!dictHoldFired && !busy && !listening) {
                                dictHoldFired = true
                                e.cancelLongPress()
                                startDictInput()
                            }
                        }
                        dictHoldJob = job
                        main.postDelayed(job, DICT_HOLD_MS)
                        true
                    }
                    MotionEvent.ACTION_MOVE -> {
                        if (dictHoldFired && dictTarget == DICT_INPUT && !dictReleasing) {
                            val cancel = ev.rawY - dictDownRawY < -dp(56)
                            if (cancel != dictCancelArmed) {
                                dictCancelArmed = cancel
                                voiceHud?.setCancelArmed(cancel)
                            }
                        }
                        true
                    }
                    MotionEvent.ACTION_UP -> {
                        dictHoldJob?.let { main.removeCallbacks(it) }
                        dictHoldJob = null
                        if (dictHoldFired) {
                            dictHoldFired = false
                            if (dictTarget == DICT_INPUT) finishDictInput()
                        } else if (dictTarget == DICT_NONE) {
                            e.requestFocus()
                            val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
                            imm?.showSoftInput(e, InputMethodManager.SHOW_IMPLICIT)
                            pulseImeCheck()
                        }
                        true
                    }
                    MotionEvent.ACTION_CANCEL -> {
                        dictHoldJob?.let { main.removeCallbacks(it) }
                        dictHoldJob = null
                        if (dictHoldFired) {
                            dictHoldFired = false
                            if (dictTarget == DICT_INPUT) cancelDictInput()
                        }
                        true
                    }
                    else -> true
                }
            }
        }
        inputView = edit
        inputRowRef = inputRow
        controls.add(edit)
        inputRow.addView(edit, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        val send = textView("↑", 17f, Color.WHITE, true).apply {
            gravity = Gravity.CENTER
            background = oval(accent)
            contentDescription = "发送"
            setOnClickListener {
                // 4.4.26：回复中同一个键变「停止」（跟窗口悬浮卡的红钮一致）
                if (busy) stopCardQuery() else startQuery(edit.text?.toString() ?: "")
            }
        }
        sendBtn = send
        controls.add(send)
        inputRow.addView(send, LinearLayout.LayoutParams(dp(34), dp(34)).apply { marginStart = dp(6) })
        card.addView(inputRow, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

        // 底部灰字小链接：清空对话（4.2.2 起个人 Agent 页只剩设置，没有完整版聊天页了，「回到完整版」已去掉）
        val footer = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            setPadding(dp(2), dp(2), dp(2), dp(4))
        }
        val clear = textView("清空对话", 11.5f, ink3).apply {
            setPadding(dp(6), dp(3), dp(6), dp(3))
            visibility = View.GONE
            setOnClickListener {
                messages.clear()
                saveStoredMessages()
                renderMessages()
            }
        }
        clearLink = clear
        footer.addView(clear)
        // 4.4.5：语音模型状态 / 听写提示（未安装时可点下载，下载中显示百分比）
        val ml = textView("", 11.5f, accent, false).apply {
            setPadding(dp(6), dp(3), dp(6), dp(3))
            visibility = View.GONE
        }
        modelLink = ml
        footer.addView(ml)
        controls.add(clear)
        card.addView(footer, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        updateModelFooter()

        outer.addView(card, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))

        // 右下角圆弧缩放：跟录音悬浮字幕同款 28dp 半透明弧，48dp 宽热区贴角，不挡发送键
        val resizeGrip = ImageView(this).apply {
            setImageResource(R.drawable.ic_float_resize)
            scaleType = ImageView.ScaleType.FIT_END
            alpha = 0.9f
            elevation = dp(20).toFloat()
            contentDescription = "拖动调整窗口大小"
            setOnTouchListener { v, ev ->
                val lp = params ?: return@setOnTouchListener false
                when (ev.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        if (imeVisible) return@setOnTouchListener true
                        v.tag = intArrayOf(ev.rawX.toInt(), ev.rawY.toInt(), lp.x, lp.y, lp.width, lp.height, 0)
                        v.alpha = 1f
                        true
                    }
                    MotionEvent.ACTION_MOVE -> {
                        val st = v.tag as? IntArray ?: return@setOnTouchListener false
                        val dx = ev.rawX.toInt() - st[0]
                        val dy = ev.rawY.toInt() - st[1]
                        if (abs(dx) > dp(2) || abs(dy) > dp(2)) st[6] = 1
                        if (st[6] == 1) resizeCardFromTopLeft(st[4] + dx, st[5] + dy, st[2], st[3])
                        true
                    }
                    MotionEvent.ACTION_UP -> {
                        val st = v.tag as? IntArray
                        if (st != null && st[6] == 1) {
                            persistCardSize(lp.width, lp.height)
                            chatScroll?.post { chatScroll?.fullScroll(View.FOCUS_DOWN) }
                        }
                        v.alpha = 0.9f
                        true
                    }
                    MotionEvent.ACTION_CANCEL -> {
                        val st = v.tag as? IntArray
                        if (st != null && st[6] == 1) persistCardSize(lp.width, lp.height)
                        v.alpha = 0.9f
                        true
                    }
                    else -> false
                }
            }
        }
        controls.add(resizeGrip)
        resizeGripRef = resizeGrip
        outer.addView(resizeGrip, FrameLayout.LayoutParams(dp(48), dp(28), Gravity.BOTTOM or Gravity.END))
        setupCardDrag(outer, scroll, controls)
        return outer
    }

    /** 把回复里的 Markdown 标记转成 Spannable：**加粗** 变粗体，`代码` 变等宽，围栏/标题符号去掉，不露星号。 */
    private fun markdownToSpannable(raw: String): CharSequence {
        val cleaned = raw.replace("\r\n", "\n").lines()
            .filterNot { it.trim().startsWith("```") }
            .joinToString("\n")
            .replace(Regex("(?m)^#{1,6}\\s+"), "")
        val sb = SpannableStringBuilder()
        var i = 0
        var boldStart = -1
        var codeStart = -1
        while (i < cleaned.length) {
            if (cleaned.startsWith("**", i)) {
                if (boldStart < 0) {
                    boldStart = sb.length
                } else {
                    if (sb.length > boldStart) sb.setSpan(StyleSpan(Typeface.BOLD), boldStart, sb.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    boldStart = -1
                }
                i += 2
                continue
            }
            if (cleaned[i] == '`') {
                if (codeStart < 0) {
                    codeStart = sb.length
                } else {
                    if (sb.length > codeStart) sb.setSpan(TypefaceSpan("monospace"), codeStart, sb.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    codeStart = -1
                }
                i += 1
                continue
            }
            sb.append(cleaned[i])
            i += 1
        }
        return sb
    }

    /** 4.4.26：发送键两态——空闲蓝色「↑」发送；回复中红色「■」停止。 */
    private fun updateSendButton() {
        val b = sendBtn ?: return
        if (busy) {
            b.text = "■"
            b.background = oval(0xFFE5484D.toInt())
            b.contentDescription = "停止"
        } else {
            b.text = "↑"
            b.background = oval(0xFF2E7BE9.toInt())
            b.contentDescription = "发送"
        }
    }

    /** 4.4.26：原生悬浮卡的用户取消入口（对应 TS 窗口链路的 stopTurn）。 */
    private fun stopCardQuery() {
        if (!busy) return
        val cid = cardCallId
        Log.d(TRACE_TAG, FloatingBallLogic.traceLine(cid.ifBlank { "card" }, "stop-tap", "busy=$busy"))
        cardCancel.set(true)
        cardTurnSeq++          // 让还在跑的那一轮回来时认领不到这次界面（不再落消息、不再追加增量）
        runCatching { cardConn?.disconnect() }
        busy = false
        resetStreamDraft()
        prefs.edit().remove(KEY_PENDING_TURN).apply()
        addMessage("assistant", "已停止。")
        // 除了断开连接，再按 callId 叫电脑端网关取消这次模型调用（连接断开没传到时模型也不会白算）
        if (cid.isNotBlank()) Thread {
            val cfg = readAiConfig()
            val base = FloatingBallLogic.chatCompletionsUrl(cfg.endpoint).substringBefore("/v1/").trimEnd('/')
            if (!base.startsWith("http")) return@Thread
            val out = GatewayTransport.post(
                url = "$base/agent/cancel/$cid",
                body = "{}",
                apiKey = cfg.apiKey,
                trace = { stage, detail -> Log.d(TRACE_TAG, FloatingBallLogic.traceLine(cid, "cancel-$stage", detail)) },
            )
            Log.d(TRACE_TAG, FloatingBallLogic.traceLine(cid, "cancel-done", out.javaClass.simpleName))
        }.apply { isDaemon = true }.start()
    }

    private fun renderMessages() {
        updateSendButton()
        val list = chatList ?: return
        list.removeAllViews()
        streamDraftView = null
        val panelWidth = params?.width ?: dp(322)
        quickScroll?.visibility = if (messages.isEmpty() && !busy) View.VISIBLE else View.GONE
        clearLink?.visibility = if (messages.isEmpty()) View.GONE else View.VISIBLE
        if (messages.isEmpty() && !busy) {
            val tip = textView("有什么可以帮你？", 12.5f, 0xFF9AA0A6.toInt()).apply {
                gravity = Gravity.CENTER
                setPadding(dp(8), dp(36), dp(8), dp(8))
            }
            list.addView(tip, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        }
        for (msg in messages) {
            if (msg.role == "user") {
                val block = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    gravity = Gravity.END
                }
                // 4.4.4：带截屏的用户消息，先在气泡上面挂一张缩略图（112×168dp，圆角裁剪）
                if (msg.image.isNotBlank()) {
                    val shot = decodeDataUrlBitmap(msg.image)
                    if (shot != null) {
                        val iv = ImageView(this).apply {
                            setImageBitmap(shot)
                            scaleType = ImageView.ScaleType.CENTER_CROP
                            clipToOutline = true
                            outlineProvider = object : ViewOutlineProvider() {
                                override fun getOutline(view: View, outline: Outline) {
                                    outline.setRoundRect(0, 0, view.width, view.height, dp(12).toFloat())
                                }
                            }
                            contentDescription = "刚才的屏幕截图"
                        }
                        block.addView(iv, LinearLayout.LayoutParams(dp(112), dp(168)).apply { bottomMargin = dp(4) })
                    }
                }
                val maxBubble = max(dp(200), (panelWidth * 0.82f).toInt())
                val bubble = textView(msg.text, 13.5f, Color.WHITE).apply {
                    setLineSpacing(dp(2).toFloat(), 1.0f)
                    setPadding(dp(11), dp(7), dp(11), dp(7))
                    background = rounded(0xFF2E7BE9.toInt(), 16)
                    maxWidth = maxBubble
                }
                block.addView(bubble, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT))
                list.addView(block, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                    topMargin = dp(8)
                })
            } else {
                // AI 回复：Mika 同款，直接铺在卡面纸上，不套头像、不套白气泡
                val reply = textView("", 13.5f, 0xFF1A1A1A.toInt()).apply {
                    setLineSpacing(2.5f * resources.displayMetrics.density, 1.08f)
                    setPadding(dp(1), 0, dp(1), 0)
                    text = markdownToSpannable(msg.text)
                }
                list.addView(reply, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                    topMargin = dp(8)
                })
            }
        }
        // P3 真流式：已收到字就边收边显示（和正式 AI 回复同款排版），还没出字时显示「正在思考…」
        if (busy && streamingText.isNotEmpty()) {
            val draft = textView("", 13.5f, 0xFF1A1A1A.toInt()).apply {
                setLineSpacing(2.5f * resources.displayMetrics.density, 1.08f)
                setPadding(dp(1), 0, dp(1), 0)
                text = markdownToSpannable(streamingText)
            }
            streamDraftView = draft
            list.addView(draft, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(8) })
        } else if (busy) {
            val typing = textView("正在思考…", 11.5f, 0xFF9AA0A6.toInt()).apply { setPadding(dp(2), dp(6), dp(2), dp(2)) }
            list.addView(typing, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(4) })
        }
        chatScroll?.post { chatScroll?.fullScroll(View.FOCUS_DOWN) }
    }

    /** 4.4.29：逐字上屏的节拍器，16ms 一拍（约一帧），落后多时 typewriterStep 自动加速。 */
    private fun scheduleStreamTick(delayMs: Long = STREAM_TICK_MS) {
        if (streamTickScheduled) return
        streamTickScheduled = true
        main.postDelayed(streamTickRunnable, delayMs)
    }

    /** 只改草稿这一条 TextView 的字，不重建整个列表（16ms 全量重排太重）；草稿还没建出来才走一次全量渲染。 */
    private fun paintStreamDraft() {
        if (!expanded) return
        val view = streamDraftView
        if (view == null) { renderMessages(); return }
        view.text = markdownToSpannable(streamingText)
        chatScroll?.post { chatScroll?.fullScroll(View.FOCUS_DOWN) }
    }

    /** 收尾/停止时把节拍器和草稿一起清掉。 */
    private fun resetStreamDraft() {
        main.removeCallbacks(streamTickRunnable)
        streamTickScheduled = false
        streamReceived = ""
        streamingText = ""
        streamDraftView = null
    }

    private fun addMessage(role: String, text: String, image: String = "") {
        val id = if (role == "user") "u-${System.currentTimeMillis()}-${messages.size}" else "a-${System.currentTimeMillis()}-${messages.size}"
        messages.add(ChatMsg(role, text, id, image))
        while (messages.size > 40) messages.removeAt(0)
        saveStoredMessages()
        renderMessages()
    }

    private fun loadStoredMessages(): List<ChatMsg> {
        val out = mutableListOf<ChatMsg>()
        try {
            val raw = prefs.getString(KEY_CHAT_HISTORY, "") ?: ""
            if (raw.isBlank()) return out
            val arr = JSONArray(raw)
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val role = o.optString("role", "")
                val text = o.optString("text", "")
                if ((role == "user" || role == "assistant") && text.isNotBlank()) {
                    val id = o.optString("id", "")
                    out.add(ChatMsg(role, text, id.ifBlank { "m-$i-${System.currentTimeMillis()}" }, o.optString("image", "")))
                }
            }
        } catch (_: Throwable) { /* 损坏的历史直接忽略 */ }
        return out.takeLast(40)
    }

    private fun saveStoredMessages() {
        try {
            val arr = JSONArray()
            for (m in messages.takeLast(40)) {
                arr.put(JSONObject().apply {
                    put("id", m.id)
                    put("role", m.role)
                    put("text", m.text)
                    if (m.image.isNotBlank()) put("image", m.image)
                })
            }
            prefs.edit().putString(KEY_CHAT_HISTORY, arr.toString()).apply()
        } catch (_: Throwable) { /* 写入失败不影响当前会话 */ }
    }

    /* ───────────── 4.4.0 胶囊扇形入口 / 动作 ───────────── */

    /** 点胶囊弹出 Mika 式扇形菜单：固定四格 + 隐藏，沿胶囊所在一侧展开成弧形。 */
    private fun openArcMenu() {
        if (expanded || arcOpen) return
        cancelIdle()
        untuckBall()
        root?.animate()?.alpha(1f)?.setDuration(100L)?.start()
        val lp = params ?: return
        val (sw, sh) = screenSize()
        val cx = lp.x + lp.width / 2f
        val cy = lp.y + lp.height / 2f
        val overlay = FrameLayout(this).apply { setBackgroundColor(Color.TRANSPARENT) }
        val scrim = View(this).apply {
            setBackgroundColor(0x08000000)
            setOnClickListener { closeArcMenu() }
        }
        overlay.addView(scrim, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        val ids = capsuleEntries() + "hide"
        val dir = if (cx <= sw / 2f) 1f else -1f
        val n = ids.size
        // 4.4.4 照 Mika ArcLayout：半径 124dp（≥6 个 165dp）、弧跨 150°（≥6 个 160°）；文字胶囊比 Mika 圆钮宽，
        // 量完再整段上下平移到安全区里，避免原来 96dp/28° 时「问这一屏」被「说话」压住半截。
        val radiusPx = dp(if (n >= 6) 165 else 124).toFloat()
        val spanDeg = if (n >= 6) 160f else 150f
        val spots = ArrayList<Triple<TextView, Int, Int>>()
        for ((i, id) in ids.withIndex()) {
            val label = if (id == "hide") "隐藏" else entryLabel(id)
            val pill = textView(label, 13f, 0xFF1A1A1A.toInt(), false).apply {
                gravity = Gravity.CENTER
                background = rounded(0xFFFFFFFF.toInt(), 20, 0xFFE5E7EB.toInt(), 1)
                elevation = dp(8).toFloat()
                setPadding(dp(14), dp(9), dp(14), dp(9))
                setOnClickListener {
                    closeArcMenu()
                    runCapsuleEntry(id)
                }
            }
            val ws = View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
            val hs = View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
            pill.measure(ws, hs)
            spots.add(Triple(pill, pill.measuredWidth, pill.measuredHeight))
        }
        val centerPts = ArrayList<Pair<Float, Float>>()
        for (i in ids.indices) {
            val deg = if (n == 1) 0f else -spanDeg / 2f + spanDeg * i / (n - 1).toFloat()
            val rad = Math.toRadians(deg.toDouble())
            centerPts.add((cx + dir * cos(rad).toFloat() * radiusPx) to (cy + sin(rad).toFloat() * radiusPx))
        }
        val topLimit = topSafeInset() + dp(8)
        val bottomLimit = sh - dp(8)
        val upper = centerPts.indices.minOf { centerPts[it].second - spots[it].third / 2f }
        val lower = centerPts.indices.maxOf { centerPts[it].second + spots[it].third / 2f }
        var shift = minOf(0f, bottomLimit - lower)
        if (upper + shift < topLimit) shift = topLimit - upper
        for (i in ids.indices) {
            val pill = spots[i].first
            val bw = spots[i].second
            val bh = spots[i].third
            val x = (centerPts[i].first - bw / 2f).roundToInt().coerceIn(dp(8), max(dp(8), sw - bw - dp(8)))
            val y = (centerPts[i].second + shift - bh / 2f).roundToInt().coerceIn(topLimit, max(topLimit, bottomLimit - bh))
            overlay.addView(pill, FrameLayout.LayoutParams(bw, bh).apply {
                gravity = Gravity.TOP or Gravity.START
                leftMargin = x
                topMargin = y
            })
        }
        val wlp = overlayParams()
        arcOverlay = overlay
        arcOpen = true
        runCatching { wm.addView(overlay, wlp) }.onFailure {
            arcOverlay = null
            arcOpen = false
            scheduleIdle()
        }
    }

    private fun overlayParams(): WindowManager.LayoutParams = WindowManager.LayoutParams(
        WindowManager.LayoutParams.MATCH_PARENT,
        WindowManager.LayoutParams.MATCH_PARENT,
        overlayType(),
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
            WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
        PixelFormat.TRANSLUCENT,
    ).apply { gravity = Gravity.TOP or Gravity.START }

    private fun closeArcMenu() {
        if (!arcOpen && arcOverlay == null) return
        removeArcOverlay()
        scheduleIdle()
    }

    private fun runCapsuleEntry(id: String) {
        when (id) {
            "askScreen" -> askScreen()
            "talk" -> performTalk()
            "type" -> expandAndFocus()
            "favorites" -> showQuickTasks()
            "newChat" -> newChatAndType()
            "teach", "openApp" -> { openApp("agent"); scheduleIdle() }
            "hide" -> hideCapsule()
            else -> scheduleIdle()
        }
    }

    private fun expandAndFocus() {
        expand()
        main.postDelayed({
            val edit = inputView ?: return@postDelayed
            edit.requestFocus()
            val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
            imm?.showSoftInput(edit, InputMethodManager.SHOW_IMPLICIT)
            pulseImeCheck()
        }, 160L)
    }

    private fun newChatAndType() {
        messages.clear()
        saveStoredMessages()
        expandAndFocus()
    }

    /** 隐藏胶囊（照 Mika 扇形「隐藏」）：和设置里把显示方式设为「关闭」同一处，停在后台，不再显示；重新打开去设置页。 */
    private fun hideCapsule() {
        userHidden = true
        expanded = false
        cancelIdle()
        stopAllSpeech()
        prefs.edit().putBoolean("enabled", false).putString(KEY_CAPSULE_MODE, "off").apply()
        removeRoot()
        Toast.makeText(this, "已隐藏悬浮胶囊：在「资料哭 › 个人 Agent › 悬浮胶囊」里重新打开", Toast.LENGTH_LONG).show()
        stopSelf()
    }

    /** 「问这一屏」：4.4.4 改成真截屏——点下去那一刻先把自己的球/扇形藏起来，等一帧用无障碍 takeScreenshot 截整屏，
     *  截图连同问题自动发给 AI（卡片里带缩略图）；截不到（系统不支持/受保护页面）才退回无障碍读屏文字。 */
    private fun askScreen() {
        if (screenshotBusy) return
        val svc = ZlkAccessibilityService.instance
        if (svc == null) {
            expand()
            addMessage("user", "问这一屏")
            addMessage("assistant", "截屏要先开启「无障碍服务」：系统设置 › 无障碍 › 资料哭 手机操控。开启后再点「问这一屏」。")
            return
        }
        screenshotBusy = true
        cancelIdle()
        if (tucked) untuckBall()
        val view = root
        view?.visibility = View.INVISIBLE
        main.postDelayed({
            svc.takeScreenShot { bmp ->
                if (root === view) view?.visibility = View.VISIBLE
                if (bmp == null) {
                    screenshotBusy = false
                    fallbackAskScreenByText()
                    return@takeScreenShot
                }
                Thread {
                    val fullUrl = bitmapToJpegDataUrl(bmp, 1024, 72)
                    val thumbUrl = bitmapToJpegDataUrl(bmp, 480, 58)
                    runCatching { bmp.recycle() }
                    val ocr = ocrDataUrl(fullUrl)
                    main.post {
                        screenshotBusy = false
                        expand()
                        startQuery(
                            "这一屏是什么？用两句话说清楚，并告诉我能帮我做什么。",
                            displayText = "问这一屏",
                            screenContext = ocr,
                            imageDataUrl = fullUrl,
                            thumbDataUrl = thumbUrl,
                        )
                    }
                }.apply { isDaemon = true }.start()
            }
        }, 180L)
    }

    private fun fallbackAskScreenByText() {
        val raw = runCatching { ZlkAccessibilityService.instance?.snapshotJson() }.getOrNull().orEmpty()
        val snap = if (raw.isBlank()) "" else parseScreenSnapshot(raw)
        expand()
        if (snap.isBlank()) {
            addMessage("user", "问这一屏")
            addMessage("assistant", "这一屏没截到（可能是不允许截图的页面），也没读到文字。换个页面再试。")
            return
        }
        startQuery(
            "这一屏是什么？用两句话说清楚，并告诉我能帮我做什么。",
            displayText = "问这一屏",
            screenContext = snap,
        )
    }

    /** Bitmap → data:image/jpeg;base64（最长边压到 maxSide 内，控制请求和本地存储体积）。 */
    private fun bitmapToJpegDataUrl(src: Bitmap, maxSide: Int, quality: Int): String {
        val longest = max(src.width, src.height)
        val scaled = if (longest > maxSide) {
            val ratio = maxSide.toFloat() / longest
            Bitmap.createScaledBitmap(src, max(1, (src.width * ratio).toInt()), max(1, (src.height * ratio).toInt()), true)
        } else src
        val out = ByteArrayOutputStream()
        scaled.compress(Bitmap.CompressFormat.JPEG, quality, out)
        if (scaled !== src) runCatching { scaled.recycle() }
        return "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }

    private fun decodeDataUrlBitmap(dataUrl: String): Bitmap? = runCatching {
        val comma = dataUrl.indexOf(',')
        val payload = if (comma >= 0) dataUrl.substring(comma + 1) else dataUrl
        val bytes = Base64.decode(payload, Base64.DEFAULT)
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
    }.getOrNull()

    /** 本机离线 OCR 兜底：模型不能读图时，至少把截图里的文字喂给它。 */
    private fun ocrDataUrl(dataUrl: String): String = runCatching {
        val ocr = LocalOcr()
        val raw = try { ocr.recognize(dataUrl) } finally { runCatching { ocr.release() } }
        val arr = JSONObject(raw).optJSONArray("lines") ?: return ""
        val sb = StringBuilder()
        for (i in 0 until arr.length()) {
            val t = arr.optJSONObject(i)?.optString("text", "")?.trim().orEmpty()
            if (t.isNotEmpty()) sb.append(t).append('\n')
        }
        sb.toString().trim()
    }.getOrDefault("")

    private fun parseScreenSnapshot(raw: String): String = runCatching {
        val o = JSONObject(raw)
        val arr = o.optJSONArray("elements") ?: return ""
        val texts = ArrayList<String>()
        for (i in 0 until arr.length()) {
            val e = arr.optJSONObject(i) ?: continue
            val t = e.optString("text", "").trim()
            val d = e.optString("desc", "").trim()
            if (t.isNotEmpty()) texts.add(t)
            if (d.isNotEmpty() && d != t) texts.add(d)
        }
        FloatingBallLogic.screenSnapshotText(o.optString("pkg", ""), o.optString("app", ""), texts)
    }.getOrDefault("")

    /** 常用任务：米卡同款「固定常用任务」弹层——放本机最常用的三条只读提问。 */
    private fun showQuickTasks() {
        if (expanded || arcOpen) return
        val (sw, _) = screenSize()
        val overlay = FrameLayout(this).apply { setBackgroundColor(Color.TRANSPARENT) }
        val scrim = View(this).apply {
            setBackgroundColor(0x26000000)
            setOnClickListener { closeArcMenu() }
        }
        overlay.addView(scrim, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = rounded(0xFFFFFFFF.toInt(), 20, 0xFFF0F1F2.toInt(), 1)
            elevation = dp(10).toFloat()
            setPadding(dp(14), dp(12), dp(14), dp(10))
            isClickable = true
        }
        card.addView(textView("常用任务", 12.5f, 0xFF9AA0A6.toInt(), true).apply {
            setPadding(dp(6), dp(4), dp(6), dp(8))
        })
        for (q in listOf("今天有什么课？", "截止雷达", "未完成待办")) {
            val row = textView(q, 14.5f, 0xFF1A1A1A.toInt(), false).apply {
                setPadding(dp(6), dp(13), dp(6), dp(13))
                setOnClickListener {
                    removeArcOverlay()
                    expand()
                    startQuery(q)
                }
            }
            card.addView(row, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        }
        val cancel = textView("取消", 13f, 0xFF9AA0A6.toInt(), false).apply {
            gravity = Gravity.CENTER
            setPadding(dp(6), dp(10), dp(6), dp(4))
            setOnClickListener { closeArcMenu() }
        }
        card.addView(cancel, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        val cardW = min(sw - dp(48), dp(300))
        overlay.addView(card, FrameLayout.LayoutParams(cardW, FrameLayout.LayoutParams.WRAP_CONTENT).apply { gravity = Gravity.CENTER })
        arcOverlay = overlay
        arcOpen = true
        runCatching { wm.addView(overlay, overlayParams()) }.onFailure {
            arcOverlay = null
            arcOpen = false
            scheduleIdle()
        }
    }

/* ───────────── 语音转文字（4.4.5：本机离线流式识别；扇形「说话」/长按胶囊自动发，输入框长按听写写回输入框） ───────────── */

    private fun dictListener(): DictationEngine.Listener = object : DictationEngine.Listener {
        override fun onState(session: Int, state: String) {
            if (session != dictSession || dictTarget == DICT_NONE) return
            when (state) {
                "loading" -> voiceHud?.setHint("正在准备语音引擎…")
                "listening" -> {
                    if (dictReleasing) return
                    voiceHud?.setHint(
                        when (dictTarget) {
                            DICT_INPUT -> "松手转文字，上移取消"
                            else -> if (talkByTouch) "松手发送，上移取消" else "请说话，说完自动发送"
                        },
                    )
                }
            }
        }

        override fun onLevel(session: Int, level: Float) {
            if (session != dictSession) return
            voiceHud?.setLevel(level)
        }

        override fun onPartial(session: Int, text: String) {
            if (session != dictSession || dictReleasing) return
            voiceHud?.setPartial(text)
            if (dictTarget != DICT_INPUT) return
            inputView?.let { e ->
                val shown = mergeDictated(dictBaseText, text)
                if (e.text.toString() != shown) {
                    e.setText(shown)
                    e.setSelection(shown.length)
                }
            }
        }

        override fun onFinal(session: Int, text: String) {
            if (session != dictSession) return
            val target = dictTarget
            val base = dictBaseText
            dictTarget = DICT_NONE
            dictSession += 1
            listening = false
            dictReleasing = false
            dictCancelArmed = false
            talkByTouch = false
            hideVoiceHud()
            val t = text.trim()
            when (target) {
                DICT_INPUT -> {
                    val edit = inputView
                    resetInputStyle()
                    if (edit != null) {
                        if (t.isEmpty()) {
                            edit.setText(base)
                            Toast.makeText(this@FloatingBallService, "没听清，再说一次", Toast.LENGTH_SHORT).show()
                        } else {
                            val merged = mergeDictated(base, t)
                            edit.setText(merged)
                            edit.setSelection(merged.length)
                            edit.requestFocus()
                            val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
                            imm?.showSoftInput(edit, InputMethodManager.SHOW_IMPLICIT)
                            pulseImeCheck()
                        }
                    }
                    updateModelFooter()
                    scheduleIdle()
                }
                DICT_SEND -> {
                    if (t.isEmpty()) {
                        Toast.makeText(this@FloatingBallService, "没听清，直接打字吧", Toast.LENGTH_SHORT).show()
                        expandAndFocus()
                    } else {
                        expand()
                        startQuery(t)
                    }
                }
            }
        }

        override fun onError(session: Int, message: String) {
            if (session != dictSession) return
            val target = dictTarget
            dictTarget = DICT_NONE
            dictSession += 1
            listening = false
            dictReleasing = false
            dictCancelArmed = false
            talkByTouch = false
            hideVoiceHud()
            if (target == DICT_INPUT) {
                resetInputStyle()
                inputView?.setText(dictBaseText)
                updateModelFooter()
            }
            Toast.makeText(this@FloatingBallService, message, Toast.LENGTH_SHORT).show()
            if (target == DICT_SEND) expandAndFocus() else scheduleIdle()
        }
    }

    private fun engine(): DictationEngine = dictEngine ?: DictationEngine(this).also { dictEngine = it }

    private fun mergeDictated(base: String, text: String): String {
        if (base.isBlank() || text.isBlank()) return base + text
        val last = base.last()
        val first = text.first()
        return if (last.code < 128 && first.code < 128 && last.isLetterOrDigit()) "$base $text" else base + text
    }

    /** 取消当前识别（不回调结果）。 */
    private fun cancelSpeech() {
        dictSession += 1
        dictTarget = DICT_NONE
        listening = false
        dictReleasing = false
        dictCancelArmed = false
        talkByTouch = false
        hideVoiceHud()
        dictEngine?.cancel()
    }

    /** 服务销毁 / 隐藏胶囊：取消当前识别并释放已加载的离线模型。 */
    private fun stopAllSpeech() {
        dictHoldJob?.let { main.removeCallbacks(it) }
        dictHoldJob = null
        dictHoldFired = false
        cancelSpeech()
        hideVoiceHud()
        dictEngine?.release()
        dictEngine = null
    }

    /* ───────────── 4.4.6 底部语音可视化（不可触摸的 overlay 窗口，跟手事件留给球/输入框） ───────────── */

    private fun showVoiceHud(mode: VoiceHudView.Mode, hint: String) {
        hideVoiceHud()
        val compact = mode == VoiceHudView.Mode.COMPACT
        val edit = inputView
        val row = inputRowRef
        // 4.4.10：卡片里（未放大全屏）长按输入框——千问语音条直接替换输入框本身：同一布局槽位、同宽同高同圆角（18dp），
        // 不再用 overlay 盖在输入框上面（那样是两层、比输入框大一圈）。EditText 隐藏，识别中的字由语音条自己画。
        if (compact && expanded && !isFullscreen && edit != null && row != null && edit.parent === row && edit.height > 0) {
            val hud = VoiceHudView(this).apply {
                this.mode = VoiceHudView.Mode.COMPACT
                inlineInput = true
                setHint(hint)
                setPartial("")
                setCancelArmed(false)
            }
            val idx = row.indexOfChild(edit)
            val h = edit.height
            row.addView(hud, idx, LinearLayout.LayoutParams(0, h, 1f))
            edit.visibility = View.GONE
            voiceHud = hud
            inputHud = hud
            root?.animate()?.alpha(1f)?.setDuration(80L)?.start()
            return
        }
        if (!Settings.canDrawOverlays(this)) return
        val view = VoiceHudView(this).apply {
            this.mode = mode
            setHint(hint)
            setPartial("")
            setCancelArmed(false)
        }
        var hudH = dp(if (compact) 152 else 300)
        val (sw, sh) = screenSize()
        val p = params
        // 4.4.7 修正：悬浮窗（未放大全屏）一律千问式克制胶囊，放大全屏才豆包式大渐变面板；
        // 4.4.10：卡片里的千问语音条改走上面的内联槽位；overlay 只剩球状态（长按球/扇形说话）贴球下方的胶囊，和全屏的豆包大面板
        var lpWidth = WindowManager.LayoutParams.MATCH_PARENT
        var lpX = 0
        var topY: Int
        if (!compact) {
            topY = max(0, sh - hudH)
        } else {
            val ballBottom = if (p != null) p.y + p.height else sh
            topY = (ballBottom + dp(6) - dp(64)).coerceIn(0, max(0, sh - hudH))
        }
        view.roundedBottom = false
        val lp = WindowManager.LayoutParams(
            lpWidth,
            hudH,
            overlayType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = lpX
            y = topY
        }
        runCatching { wm.addView(view, lp) }.onSuccess { voiceHud = view }
        root?.animate()?.alpha(1f)?.setDuration(80L)?.start()
    }

    private fun hideVoiceHud() {
        val v = voiceHud
        val inline = inputHud
        voiceHud = null
        inputHud = null
        if (inline != null) {
            runCatching { inputRowRef?.removeView(inline) }
            runCatching { inputView?.visibility = View.VISIBLE }
        }
        if (v != null && v !== inline) runCatching { wm.removeView(v) }
    }

    private fun resetInputStyle() {
        inputView?.let { e -> e.hint = INPUT_HINT }
    }

    private fun setFooterStatus(text: String?) {
        val link = modelLink ?: return
        if (text == null) { updateModelFooter(); return }
        link.visibility = View.VISIBLE
        link.text = text
        link.setOnClickListener(null)
    }

    private fun updateModelFooter() {
        val link = modelLink ?: return
        when {
            AsrModelStore.downloading -> {
                link.visibility = View.VISIBLE
                link.setOnClickListener(null)
                link.text = if (modelProgressPct in 1..100) "语音模型下载中 ${modelProgressPct}%" else "语音模型下载中…"
            }
            !AsrModelStore.installed(this) -> {
                link.visibility = View.VISIBLE
                link.text = "语音模型未安装（约 121MB）· 点此下载"
                link.setOnClickListener { startModelDownload() }
            }
            else -> {
                link.visibility = View.GONE
                link.setOnClickListener(null)
            }
        }
    }

    /** 没装模型时长按输入框 / 点扇形说话：把卡片里的下载链接摆出来，别让用户以为按坏了。 */
    private fun promptModelDownload() {
        if (root == null || !expanded) expand()
        modelProgressPct = -1
        updateModelFooter()
        setFooterStatus(if (AsrModelStore.downloading) "语音模型下载中…" else "语音转文字要先下载语音模型（约 121MB），点下面蓝字下载")
        if (!AsrModelStore.downloading) {
            main.postDelayed({ if (dictTarget == DICT_NONE && !AsrModelStore.installed(this)) updateModelFooter() }, 3500L)
        }
    }

    private fun startModelDownload() {
        if (AsrModelStore.downloading) return
        if (AsrModelStore.installed(this)) { updateModelFooter(); return }
        modelProgressPct = 0
        updateModelFooter()
        AsrModelStore.download(this, onProgress = { received, total ->
            val pct = if (total > 0) ((received * 100) / total).toInt().coerceIn(0, 100) else 0
            main.post {
                if (pct != modelProgressPct) {
                    modelProgressPct = pct
                    modelLink?.let { if (it.visibility == View.VISIBLE) it.text = "语音模型下载中 ${pct}%" }
                }
            }
        }, onDone = { ok, error ->
            main.post {
                modelProgressPct = -1
                if (ok) {
                    updateModelFooter()
                    Toast.makeText(this, "语音模型已就绪，再长按输入框说话", Toast.LENGTH_SHORT).show()
                } else {
                    modelLink?.visibility = View.VISIBLE
                    modelLink?.text = "下载失败（${error.take(18)}）· 点此重试，或到录音页下载"
                    modelLink?.setOnClickListener { startModelDownload() }
                }
            }
        })
    }

    /** 扇形「说话」：点一下开始听，说完（静音自动结束）直接发出。 */
    private fun performTalk() = startDictSend(byTouch = false)

    /** 长按胶囊：按住期间听，松开收尾自动发出。 */
    private fun startBallHoldTalk() = startDictSend(byTouch = true)

    /** 卡片输入框长按：开始听写（结果写回输入框，不直接发）。 */
    private fun startDictInput() {
        if (listening || busy) return
        val edit = inputView ?: return
        if (!AsrModelStore.installed(this)) { promptModelDownload(); return }
        val session = engine().start(dictListener(), autoStopSilenceMs = 0L)
        if (session < 0) {
            Toast.makeText(this, if (session == -3) "需要麦克风权限，先打字吧" else "语音暂时用不了，先打字吧", Toast.LENGTH_SHORT).show()
            return
        }
        dictSession = session
        dictTarget = DICT_INPUT
        listening = true
        dictReleasing = false
        dictCancelArmed = false
        talkByTouch = false
        dictBaseText = edit.text.toString()
        cancelIdle()
        // 4.4.7：悬浮窗小卡片长按输入框=千问式胶囊；放大全屏才豆包式大面板（打开 App 里的 React 球也是豆包式）
        edit.hint = "正在听，松手转文字…"
        val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
        imm?.hideSoftInputFromWindow(edit.windowToken, 0)
        // 4.4.10：卡片里（未全屏）走内联千问语音条（替换输入框本身）；放大全屏走豆包大面板
        showVoiceHud(if (isFullscreen) VoiceHudView.Mode.LARGE else VoiceHudView.Mode.COMPACT, "松手转文字，上移取消")
    }

    /** 输入框松手：上滑过 → 取消；否则收尾等定稿。 */
    private fun finishDictInput() {
        if (dictTarget != DICT_INPUT) return
        if (dictCancelArmed) { cancelDictInput(); return }
        if (dictReleasing) return
        dictReleasing = true
        voiceHud?.setPartial("")
        voiceHud?.setCancelArmed(false)
        voiceHud?.setHint("正在转文字…")
        dictEngine?.stop()
    }

    private fun cancelDictInput() {
        if (dictTarget != DICT_INPUT) return
        cancelSpeech()
        resetInputStyle()
        inputView?.setText(dictBaseText)
        updateModelFooter()
        scheduleIdle()
    }

    private fun startDictSend(byTouch: Boolean) {
        if (listening) return
        if (!AsrModelStore.installed(this)) { promptModelDownload(); return }
        val session = engine().start(
            dictListener(),
            autoStopSilenceMs = if (byTouch) 0L else DictationEngine.AUTO_STOP_SILENCE_MS,
        )
        if (session < 0) {
            Toast.makeText(this, if (session == -3) "需要麦克风权限，先打字吧" else "语音暂时用不了，先打字吧", Toast.LENGTH_SHORT).show()
            return
        }
        dictSession = session
        dictTarget = DICT_SEND
        listening = true
        talkByTouch = byTouch
        dictReleasing = false
        dictCancelArmed = false
        dictBaseText = ""
        cancelIdle()
        showVoiceHud(
            if (isFullscreen) VoiceHudView.Mode.LARGE else VoiceHudView.Mode.COMPACT,
            if (byTouch) "松手发送，上移取消" else "请说话，说完自动发送",
        )
    }

    /* ───────────── 问答逻辑 ───────────── */

    private fun startQuery(
        raw: String,
        displayText: String = raw,
        screenContext: String = "",
        imageDataUrl: String = "",
        thumbDataUrl: String = "",
    ) {
        val text = raw.trim()
        if (text.isEmpty() || busy) return
        inputView?.setText("")
        val hasImage = imageDataUrl.isNotBlank()
        // 4.4.4：「问这一屏」把截屏缩略图一起挂在用户气泡上，证明截的是哪一屏
        addMessage("user", displayText.trim().ifEmpty { text }, image = if (hasImage) thumbDataUrl.ifBlank { imageDataUrl } else "")

        if (screenContext.isBlank() && !hasImage && FloatingBallLogic.isActionQuery(text)) {
            prefs.edit().putString(KEY_PENDING_QUERY, text).apply()
            addMessage("assistant", "正在切回资料哭确认…")
            openApp("agent")
            collapse()
            return
        }

        val cards = loadDigest()
        if (screenContext.isBlank() && !hasImage) {
            val local = FloatingBallLogic.localAnswer(text, cards)
            if (local != null) {
                addMessage("assistant", local)
                return
            }
        }

        val cfg = readAiConfig()
        val url = FloatingBallLogic.chatCompletionsUrl(cfg.endpoint)
        if (url.isBlank()) {
            addMessage("assistant", "暂时答不了，稍后再试。")
            return
        }
        // 4.4.27：APK 不再内置令牌，还没配对就别空跑一趟网关
        if (FloatingBallLogic.isLocalGatewayUrl(url) && cfg.apiKey.isBlank()) {
            addMessage("assistant", "还没配对电脑令牌：打开资料哭「Personal Agent → 设置 → 模型 → 设备配对」，填电脑面板生成的 8 位配对码。")
            return
        }
        val baseSystem = FloatingBallLogic.buildSystemPrompt(
            FloatingBallLogic.cardDigest(cards),
            prefs.getString(KEY_PERSONA_LAYER, "") ?: "",
        )
        val system = when {
            hasImage -> baseSystem +
                "\n\n用户正在看手机上的另一个 App，点「问这一屏」截了那一瞬间的整屏截图并发给你。请结合截图回答；看不清就直说，别编。" +
                (if (screenContext.isNotBlank()) "\n本机 OCR 从截图里认出的文字（可能有错字）：\n" + screenContext else "")
            screenContext.isNotBlank() -> baseSystem +
                "\n\n用户正在看手机上的另一个 App，下面是无障碍读屏拿到的当前屏幕文字快照（不是资料哭页面）：\n" +
                screenContext + "\n回答时只依据这一屏能读到的文字，别说你看到了图片或画面。"
            else -> baseSystem
        }
        val prior = messages.dropLast(1).filter { it.role != "assistant" || !FloatingBallLogic.isFailedReplyText(it.text) }.takeLast(8)
        // P2：本机网关这一轮先记下轮次 id（请求头 X-Zlk-Turn）。进程被杀重开后 onCreate 凭它去电脑上补拉结果
        val turnId = if (FloatingBallLogic.isLocalGatewayUrl(url)) FloatingBallLogic.newTurnId() else ""
        if (turnId.isNotBlank()) prefs.edit().putString(KEY_PENDING_TURN, turnId).apply()
        // 4.4.26：这一轮的 callId 先定下来（点停止时靠它叫网关取消）；cardTurnSeq 用来挡住「停止后迟到的增量/回包」
        val callId = if (turnId.isNotBlank()) "card-$turnId" else FloatingBallLogic.newCallId()
        cardCallId = callId
        cardCancel.set(false)
        cardConn = null
        val myTurn = ++cardTurnSeq
        busy = true
        resetStreamDraft()
        renderMessages()
        Thread {
            // P3：本机网关真流式，正文增量回主线程收下，再由 16ms 节拍器逐字上屏
            val reply = requestChat(url, cfg, system, text, prior, imageDataUrl, if (hasImage) screenContext else "", turnId, callId) { piece ->
                main.post {
                    if (myTurn != cardTurnSeq || !busy) return@post
                    // 4.4.29：只收不发——真正上屏交给 16ms 节拍器逐字吐（引擎一个事件才 1–4 个字，直接画就是一段一段）
                    streamReceived += piece
                    scheduleStreamTick(0L)
                }
            }
            main.post {
                // 4.4.26：用户已点停止（stopCardQuery 已推进 cardTurnSeq 并落了「已停止。」）→ 这轮迟到的回包丢弃
                if (myTurn != cardTurnSeq) return@post
                resetStreamDraft()
                busy = false
                cardConn = null
                if (turnId.isNotBlank()) prefs.edit().remove(KEY_PENDING_TURN).apply()
                Log.d(TRACE_TAG, FloatingBallLogic.traceLine(callId, "render-done", "chars=${reply.length}"))
                addMessage("assistant", reply)
                // 卡片还开着时给卡片让回焦点；球态（答完已收起）重新排静置计时
                if (root != null && expanded) renderMessages() else scheduleIdle()
            }
        }.apply { isDaemon = true }.start()
    }

    /**
     * P2：进程被杀重开后，把上一轮结果从电脑端网关要回来。
     * 电脑端（controller.py）在流式被掐断后仍会把这一轮算完并存档 turns/<id>.json；这里轮询 /agent/turn/<id>。
     */
    private fun recoverPendingTurn() {
        val tid = (prefs.getString(KEY_PENDING_TURN, "") ?: "").trim()
        if (tid.isBlank()) return
        val cfg = readAiConfig()
        val chatUrl = FloatingBallLogic.chatCompletionsUrl(cfg.endpoint)
        if (chatUrl.isBlank()) { prefs.edit().remove(KEY_PENDING_TURN).apply(); return }
        Thread {
            val startedAt = System.currentTimeMillis()
            val deadline = startedAt + 90_000L
            var answer = ""
            var retry = true
            while (retry && System.currentTimeMillis() < deadline) {
                val rec = runCatching { fetchTurnRecord(chatUrl, tid, cfg.apiKey) }.getOrNull()
                val status = rec?.optString("status", "") ?: ""
                when (status) {
                    "done" -> {
                        answer = rec?.optString("text", "")?.trim().orEmpty()
                        if (answer.isBlank()) answer = "上一轮在电脑上只算到一半（还没得到最终答复手机就断了），再问一次吧。"
                        retry = false
                    }
                    "error" -> {
                        answer = "这一轮没能完成：" + (rec?.optString("error", "")?.takeIf { it.isNotBlank() } ?: "电脑那边报错了")
                        retry = false
                    }
                    // 刚重开那一会儿可能还没落盘，给 20 秒宽限再判「没送到」
                    "missing", "stale" -> if (System.currentTimeMillis() - startedAt > 20_000L) {
                        answer = "上一轮的问题没送到电脑（当时没连上），没有结果，再问一次吧。"
                        retry = false
                    }
                }
                if (retry && System.currentTimeMillis() < deadline) Thread.sleep(1500L)
            }
            if (retry) answer = "上一轮的结果还没取回来（电脑那边可能还在算或已经关机），过一会儿再问一次吧。"
            prefs.edit().remove(KEY_PENDING_TURN).apply()
            main.post {
                if (busy) return@post
                val last = messages.lastOrNull()
                if (last?.role == "assistant" && last.text == answer) return@post // 已经补过了，不重复
                addMessage("assistant", answer)
            }
        }.apply { isDaemon = true }.start()
    }

    /** 在电脑端网关的入口上轮询一轮问答的存档（4.4.25 起走 GatewayTransport.get）；都连不上返回 null。 */
    private fun fetchTurnRecord(chatUrl: String, tid: String, apiKey: String): JSONObject? {
        val base = chatUrl.substringBefore("/v1/").trimEnd('/')
        if (!base.startsWith("http")) return null
        val out = GatewayTransport.get("$base/agent/turn/$tid", apiKey, readTimeoutMs = 8_000)
        if (out is GatewayTransport.Outcome.Ok) return runCatching { JSONObject(out.text) }.getOrNull()
        return null
    }

    private fun loadDigest(): Map<String, FloatingBallLogic.CardDigest> {
        val kinds = listOf(
            "deadline", "courses", "next_course", "todo", "review", "exam_countdown",
            "continue_read", "week_progress", "library_stats", "recent_notes", "agent",
        )
        val map = LinkedHashMap<String, FloatingBallLogic.CardDigest>()
        for (kind in kinds) {
            val card = runCatching { WidgetStore.loadCard(this, kind) }.getOrNull() ?: continue
            map[kind] = FloatingBallLogic.CardDigest(card.title, card.lines, card.footer)
        }
        return map
    }

    private fun openApp(page: String) {
        runCatching {
            packageManager.getLaunchIntentForPackage(packageName)?.let {
                it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                it.putExtra("zlkOpenPage", page)
                startActivity(it)
            }
        }
    }

    /* ───────────── 模型请求（与 AiBridge 同一套配置与 Keystore） ───────────── */

    private fun readAiConfig(): AiCfg {
        val p = getSharedPreferences(AI_PREFS, MODE_PRIVATE)
        var endpoint = (p.getString("endpoint", "") ?: "").trim()
        var model = (p.getString("model", "") ?: "").trim()
        val apiKey = decryptKey(p.getString("apiKeyEnc", "") ?: "").trim()
        // 4.4.27：不再回退到内置 Key —— 没配对过 apiKey 就是空串，由 startQuery 提示去配对
        if (endpoint.isBlank()) endpoint = DEFAULT_ENDPOINT
        // 手机上存了电脑回环地址 → 自动换成局域网入口（4.4.26：地址来自 BuildConfig，不再写死）
        if (endpoint.startsWith("http://127.0.0.1:7777")) {
            val lan = BuildConfig.ZLK_GATEWAY_LAN.trim().trimEnd('/').removeSuffix("/v1")
            endpoint = endpoint.replace("http://127.0.0.1:7777", lan)
        }
        if (model.isBlank()) model = DEFAULT_MODEL
        return AiCfg(endpoint, model, apiKey)
    }

    private fun decryptKey(stored: String): String {
        if (stored.isBlank()) return ""
        return try {
            val parts = stored.split(".", limit = 2)
            if (parts.size != 2) return ""
            val iv = Base64.decode(parts[0], Base64.NO_WRAP)
            val body = Base64.decode(parts[1], Base64.NO_WRAP)
            val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            val key = (keyStore.getKey(KEY_ALIAS, null) as? javax.crypto.SecretKey) ?: return ""
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
            String(cipher.doFinal(body), StandardCharsets.UTF_8)
        } catch (_: Throwable) {
            ""
        }
    }

    private fun requestChat(
    url: String,
    cfg: AiCfg,
    system: String,
    userText: String,
    history: List<ChatMsg>,
    imageDataUrl: String = "",
    ocrText: String = "",
    turnId: String = "",
    forcedCallId: String = "",
    onDelta: ((String) -> Unit)? = null,
  ): String {
    // 4.4.25 P2：候选入口（局域网 → 公网隧道）、只在连接阶段失败才换入口、等头超时/看门狗/[DONE]
    // 全部交给 GatewayTransport（和窗口链路 AiBridge 共用同一份，不再各抄一套）。
    val callId = forcedCallId.ifBlank { if (turnId.isNotBlank()) "card-" + turnId else FloatingBallLogic.newCallId() }
    // 4.4.26：让用户点停止时能断掉这条连接（cardConn）
    val isCancelled: () -> Boolean = { cardCancel.get() }
    val trackConn: (HttpURLConnection?) -> Unit = { c -> cardConn = c }
    Log.d(TRACE_TAG, FloatingBallLogic.traceLine(callId, "native-recv", "turn=${turnId.ifBlank { "-" }} chars=${userText.length} hist=${history.size} img=${imageDataUrl.isNotBlank()}"))
    val trace: (String, String) -> Unit = { stage, detail -> Log.d(TRACE_TAG, FloatingBallLogic.traceLine(callId, stage, detail)) }
    val payloadSink: ((String) -> Unit)? = onDelta?.let { sink ->
      { payload ->
        val piece = FloatingBallLogic.sseContentDelta(payload)
        if (piece.isNotEmpty()) sink(piece)
      }
    }
    // 4.4.4：问这一屏先带图发（多模态 content）；模型不认图（4xx 这类 HTTP 拒绝）就退回纯文字 + 本机 OCR 文字
    if (imageDataUrl.isNotBlank()) {
      val vision = postOnceChat(url, cfg, system, userText, history, imageDataUrl, turnId, payloadSink, callId + "v", trace, isCancelled, trackConn)
      when (vision) {
        is GatewayTransport.Outcome.Ok -> return FloatingBallLogic.sanitizeReply(vision.text)
        is GatewayTransport.Outcome.Err -> {
          val kind = vision.failure.kind
          if (kind == GatewayTransport.KIND_CANCELLED) return "已停止。"
          if (kind == GatewayTransport.KIND_AUTH || kind == GatewayTransport.KIND_RATE_LIMITED ||
            kind == GatewayTransport.KIND_NOT_DELIVERED || kind == GatewayTransport.KIND_TIMEOUT ||
            kind == GatewayTransport.KIND_STREAM_BROKEN) {
            return vision.failure.message
          }
        }
      }
      val ocrNote = if (ocrText.isNotBlank()) ocrText else "（没有识别出文字）"
      val textOnly = userText + "\n\n（当前模型不能读图，只能依据刚才截图里本机 OCR 认出的文字回答；可能有个别错字：\n" + ocrNote + "\n）"
      return when (val retry = postOnceChat(url, cfg, system, textOnly, history, "", turnId, payloadSink, callId + "t", trace, isCancelled, trackConn)) {
        is GatewayTransport.Outcome.Ok -> FloatingBallLogic.sanitizeReply(retry.text)
        is GatewayTransport.Outcome.Err -> if (retry.failure.kind == GatewayTransport.KIND_CANCELLED) "已停止。" else retry.failure.message
      }
    }
    return when (val out = postOnceChat(url, cfg, system, userText, history, "", turnId, payloadSink, callId, trace, isCancelled, trackConn)) {
      is GatewayTransport.Outcome.Ok -> FloatingBallLogic.sanitizeReply(out.text)
      is GatewayTransport.Outcome.Err -> if (out.failure.kind == GatewayTransport.KIND_CANCELLED) "已停止。" else out.failure.message
    }
  }

  /** 组装 chat/completions 请求体并交给 GatewayTransport；流式正文累积在返回的 Ok.text 里，非流式解析 choices[0].message.content。 */
  private fun postOnceChat(
    url: String,
    cfg: AiCfg,
    system: String,
    userText: String,
    history: List<ChatMsg>,
    imageDataUrl: String,
    turnId: String = "",
    onPayload: ((String) -> Unit)? = null,
    callId: String = "",
    trace: (String, String) -> Unit = { _, _ -> },
    isCancelled: () -> Boolean = { false },
    onConn: ((HttpURLConnection?) -> Unit)? = null,
  ): GatewayTransport.Outcome {
    val userContent: Any = if (imageDataUrl.isNotBlank()) {
      JSONArray().apply {
        put(JSONObject().apply { put("type", "text"); put("text", userText) })
        put(JSONObject().apply { put("type", "image_url"); put("image_url", JSONObject().put("url", imageDataUrl)) })
      }
    } else userText
    val msgs = JSONArray().apply {
      put(JSONObject().apply { put("role", "system"); put("content", system) })
      for (m in history) {
        put(JSONObject().apply { put("role", m.role); put("content", m.text) })
      }
      put(JSONObject().apply { put("role", "user"); put("content", userContent) })
    }
    val streamMode = onPayload != null && FloatingBallLogic.isLocalGatewayUrl(url)
    val body = JSONObject().apply {
      put("model", cfg.model)
      put("stream", streamMode)
      // 4.1.7 人格页设了温度覆盖就用它（0–1.5）；没设保持原来的 0.6
      val tempOverride = prefs.getString(KEY_PERSONA_TEMPERATURE, "")?.toDoubleOrNull()?.coerceIn(0.0, 1.5)
      put("temperature", tempOverride ?: 0.6)
      // 家里电脑的 Basalt 35B：不关思考默认「想」两万多 token，一轮要 100 秒；关掉 + 限输出
      if (FloatingBallLogic.isLocalGatewayUrl(url)) {
        put("reasoning_effort", "none")
        put("max_tokens", 2048)
      }
      put("messages", msgs)
    }.toString()
    val out = GatewayTransport.post(
      url = url,
      body = body,
      apiKey = cfg.apiKey,
      turnId = turnId,
      callId = callId,
      onPayload = onPayload,
      onConn = onConn,
      isCancelled = isCancelled,
      trace = trace,
    )
    if (out is GatewayTransport.Outcome.Ok) {
      val text = out.text.trim()
      // 非流式（或网关没走 SSE 回了整包 JSON）：取 choices[0].message.content
      val parsed = if (text.startsWith("{")) runCatching {
        JSONObject(text).getJSONArray("choices").getJSONObject(0).getJSONObject("message").optString("content", "")
      }.getOrNull() else null
      val finalText = (parsed ?: text).trim().ifBlank { "再说一次？" }.take(2000)
      return GatewayTransport.Outcome.Ok(finalText, out.entry, out.delivered)
    }
    return out
  }
}

/** 浮窗根容器：旁路观察完整手势，非控件区按下即整窗接管，避免子 View 抢走拖动事件。 */
private class CardRootLayout(context: Context) : FrameLayout(context) {
    var touchObserver: ((MotionEvent) -> Unit)? = null
    var shouldInterceptTouch: (() -> Boolean)? = null

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        touchObserver?.invoke(ev)
        return super.dispatchTouchEvent(ev)
    }

    override fun onInterceptTouchEvent(ev: MotionEvent): Boolean = shouldInterceptTouch?.invoke() == true

    override fun onTouchEvent(ev: MotionEvent): Boolean = true
}