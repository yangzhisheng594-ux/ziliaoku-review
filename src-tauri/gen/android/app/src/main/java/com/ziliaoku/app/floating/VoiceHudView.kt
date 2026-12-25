package com.ziliaoku.app.floating

import android.content.Context
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.os.SystemClock
import android.view.View
import kotlin.math.PI
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

/**
 * 4.4.6：按住说话时的底部语音可视化（对齐千问 / 豆包）。
 * - COMPACT：悬浮球状态长按说话——底部蓝色圆角胶囊 + 白色律动声波 + 上方「松手发送，上移取消」。
 * - LARGE：卡片展开后长按输入框——整屏宽底部渐变语音面板 + 实时识别大字 + 大号声波（豆包那种更大更炫的显示）。
 * 纯自绘 View，加在不可触摸的 overlay 窗口里，不抢手指事件。
 */
class VoiceHudView(context: Context) : View(context) {
  enum class Mode { COMPACT, LARGE }

  var mode: Mode = Mode.COMPACT
    set(value) { field = value; invalidate() }

  /** 4.4.7：小卡片里的大面板裁成圆角底，和卡片圆角对齐。 */
  var roundedBottom: Boolean = false
  private val clipPath = android.graphics.Path()

  /** 4.4.9：卡片里长按输入框时，千问胶囊就做成输入框那一行本身的大小（0/-1 = 用默认球下方尺寸）。 */
  var compactPillHeightPx: Int = 0
  var compactBottomMarginPx: Int = -1
  var compactHintGapPx: Int = -1
  var compactHintTextSizeSp: Float = 13f

  /** 4.4.10：卡片内联模式——直接占输入框在布局里的槽位（单层），铺满自身宽高画输入框同款圆角蓝底。 */
  var inlineInput: Boolean = false

  private val density = resources.displayMetrics.density
  private fun dp(v: Float): Float = v * density
  private fun sp(v: Float): Float = v * resources.displayMetrics.scaledDensity

  private var level = 0.18f
  private var targetLevel = 0.18f
  private var phase = 0f
  private var lastFrameMs = 0L
  private var baseHint = "松手发送，上移取消"
  private var partial = ""
  private var cancelArmed = false

  private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val barPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.FILL
    color = 0xFFFFFFFF.toInt()
  }
  private val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    textAlign = Paint.Align.CENTER
    typeface = Typeface.DEFAULT
  }
  private val hintPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    textAlign = Paint.Align.CENTER
    typeface = Typeface.DEFAULT_BOLD
  }
  private val rect = RectF()

  fun setHint(text: String) {
    if (baseHint != text) { baseHint = text; invalidate() }
  }

  fun setPartial(text: String) {
    if (partial != text) { partial = text; invalidate() }
  }

  fun setLevel(value: Float) {
    targetLevel = value.coerceIn(0.08f, 1f)
  }

  fun setCancelArmed(armed: Boolean) {
    if (cancelArmed != armed) { cancelArmed = armed; invalidate() }
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val now = SystemClock.uptimeMillis()
    if (lastFrameMs == 0L) lastFrameMs = now
    val dt = (now - lastFrameMs).coerceIn(0L, 48L).toFloat()
    lastFrameMs = now
    phase += dt * 0.0042f
    level += (targetLevel - level) * min(1f, dt / 110f)
    // 说话时声波更狂，静默时也保留轻微呼吸，不是死条
    if (mode == Mode.COMPACT) { if (inlineInput) drawInline(canvas) else drawCompact(canvas) } else drawLarge(canvas)
    postInvalidateOnAnimation()
  }

  /** 4.4.10：卡片输入框内联语音条——和输入框同槽位同尺寸（圆角 18dp 对齐输入框背景），左侧实时识别字/提示，右侧细声波。 */
  private fun drawInline(canvas: Canvas) {
    val w = width.toFloat()
    val h = height.toFloat()
    val r = min(dp(18f), h / 2f)
    rect.set(0f, 0f, w, h)
    fillPaint.shader = LinearGradient(
      0f, 0f, w, 0f,
      intArrayOf(0xFF3F82FF.toInt(), 0xFF2B68F5.toInt(), 0xFF2157E8.toInt()),
      floatArrayOf(0f, 0.55f, 1f), Shader.TileMode.CLAMP,
    )
    fillPaint.alpha = if (cancelArmed) 150 else 255
    canvas.drawRoundRect(rect, r, r, fillPaint)
    fillPaint.shader = null
    fillPaint.alpha = 255

    val padL = dp(12f)
    val waveZone = dp(72f)
    val live = cancelArmed || partial.isNotBlank()
    val shownText = when {
      cancelArmed -> "松开 取消"
      partial.isNotBlank() -> partial
      else -> baseHint
    }
    textPaint.textAlign = Paint.Align.LEFT
    textPaint.typeface = Typeface.DEFAULT
    textPaint.textSize = if (live) sp(13.5f) else sp(12f)
    textPaint.color = if (live) 0xFFFFFFFF.toInt() else 0xE6FFFFFF.toInt()
    val fm = textPaint.fontMetrics
    val baseline = h / 2f - (fm.ascent + fm.descent) / 2f
    val maxW = (w - padL - waveZone).coerceAtLeast(dp(20f))
    var shown = shownText
    if (textPaint.measureText(shown) > maxW) {
      while (shown.length > 1 && textPaint.measureText("…" + shown.substring(1)) > maxW) shown = shown.substring(1)
      shown = "…" + shown
    }
    canvas.drawText(shown, padL, baseline, textPaint)

    val count = 13
    val step = dp(4.4f)
    val barW = dp(2.4f)
    val waveCx = w - padL - waveZone / 2f
    val maxH = h * 0.42f
    val minH = dp(3f)
    barPaint.color = if (cancelArmed) 0xCCFFFFFF.toInt() else 0xFFFFFFFF.toInt()
    val startX = waveCx - step * (count - 1) / 2f
    val cy = h / 2f
    for (i in 0 until count) {
      val x = startX + step * i
      val bh = barHeight(i, count, maxH, minH, 0.55)
      rect.set(x - barW / 2f, cy - bh / 2f, x + barW / 2f, cy + bh / 2f)
      canvas.drawRoundRect(rect, barW / 2f, barW / 2f, barPaint)
    }
  }

  private fun barHeight(index: Int, count: Int, maxH: Float, minH: Float, envelopePower: Double): Float {
    val t = index.toFloat() / (count - 1).toFloat()
    val envelope = sin(PI * t).toFloat().coerceAtLeast(0f).pow(envelopePower.toFloat())
    val a = 0.5f + 0.5f * sin(phase * 2.3f + index * 0.62f)
    val b = 0.5f + 0.5f * sin(phase * 3.9f - index * 1.07f + 1.3f)
    val osc = (a * 0.62f + b * 0.38f).coerceIn(0f, 1f)
    val amp = (0.28f + 0.72f * level).coerceIn(0.28f, 1f)
    return minH + (maxH - minH) * envelope * (0.16f + 0.84f * osc) * amp
  }

  private fun drawHintChip(canvas: Canvas, cx: Float, cy: Float, text: String, textSize: Float, textColor: Int, bgColor: Int) {
    hintPaint.typeface = Typeface.DEFAULT_BOLD
    hintPaint.textSize = textSize
    hintPaint.color = textColor
    val padH = dp(12f)
    val padV = dp(6f)
    val tw = hintPaint.measureText(text)
    val fm = hintPaint.fontMetrics
    val th = fm.descent - fm.ascent
    rect.set(cx - tw / 2f - padH, cy - th / 2f - padV, cx + tw / 2f + padH, cy + th / 2f + padV)
    fillPaint.shader = null
    fillPaint.color = bgColor
    canvas.drawRoundRect(rect, rect.height() / 2f, rect.height() / 2f, fillPaint)
    canvas.drawText(text, cx, cy - (fm.ascent + fm.descent) / 2f, hintPaint)
  }

  /** 千问式（克制）：底部蓝色圆角胶囊语音条 + 上方小提示。 */
  private fun drawCompact(canvas: Canvas) {
    val w = width.toFloat()
    val h = height.toFloat()
    val cx = w / 2f
    val pillW = min(dp(340f), w - dp(24f))
    val pillH = if (compactPillHeightPx > 0) compactPillHeightPx.toFloat() else dp(64f)
    val bottomMargin = if (compactBottomMarginPx >= 0) compactBottomMarginPx.toFloat() else dp(28f)
    val hintGap = if (compactHintGapPx >= 0) compactHintGapPx.toFloat() else dp(24f)
    val pillTop = h - bottomMargin - pillH
    val left = cx - pillW / 2f
    val right = cx + pillW / 2f

    // 提示胶囊（比大面板小一号，克制）
    val hintText = if (cancelArmed) "松开 取消" else baseHint
    drawHintChip(
      canvas, cx, pillTop - hintGap, hintText, sp(compactHintTextSizeSp),
      if (cancelArmed) 0xFFFFE3DE.toInt() else 0xE6FFFFFF.toInt(),
      if (cancelArmed) 0xB3B3261E.toInt() else 0x991A1F2A.toInt(),
    )

    // 胶囊底：千问式横向蓝渐变
    rect.set(left, pillTop, right, pillTop + pillH)
    fillPaint.shader = LinearGradient(
      left, pillTop, right, pillTop,
      intArrayOf(0xFF3F82FF.toInt(), 0xFF2B68F5.toInt(), 0xFF2157E8.toInt()),
      floatArrayOf(0f, 0.55f, 1f), Shader.TileMode.CLAMP,
    )
    fillPaint.alpha = if (cancelArmed) 150 else 255
    canvas.drawRoundRect(rect, pillH / 2f, pillH / 2f, fillPaint)
    fillPaint.shader = null
    fillPaint.alpha = 255

    // 声波：29 根白色细圆头条聚在中间（对齐千问：波形区约胶囊中间一半宽）
    val count = 29
    val step = dp(5.6f)
    val barW = dp(2.6f)
    val maxH = pillH * 0.46f
    val minH = dp(3.5f)
    val cy = pillTop + pillH / 2f
    barPaint.color = if (cancelArmed) 0xCCFFFFFF.toInt() else 0xFFFFFFFF.toInt()
    val startX = cx - step * (count - 1) / 2f
    for (i in 0 until count) {
      val x = startX + step * i
      val bh = barHeight(i, count, maxH, minH, 0.55)
      rect.set(x - barW / 2f, cy - bh / 2f, x + barW / 2f, cy + bh / 2f)
      canvas.drawRoundRect(rect, barW / 2f, barW / 2f, barPaint)
    }
  }

  /**
   * 豆包式深呼吸灯（4.4.11 按用户 8s 录屏逐帧量取复刻，view 高 300dp、贴屏幕底）：
   * - 底部大椭圆径向蓝光（中心 #1F76F2 → 渐淡到白），随语音电平 + 缓慢正弦做呼吸式鼓胀；
   * - 居中提示「松手发送，上移取消」12sp 常规白字（距底 90dp）；
   * - 51 根 2.5dp 圆头白条、间距 4.7dp、左右镜像对称，静默是 2.6dp 小点，说话时中间鼓到 16dp，两端 5 根淡出；
   * - 声波线下方中心一颗半透明浅灰白圆点（17.6dp，豆包手指落点指示）。
   */
  private fun drawLarge(canvas: Canvas) {
    val w = width.toFloat()
    val h = height.toFloat()
    val cx = w / 2f

    // 呼吸：半径随语音电平 + 缓慢正弦起伏（安静时轻呼吸，说话时鼓胀变亮）
    val breath = sin(phase * 1.4f)
    val k = (0.90f + 0.10f * level + 0.05f * breath).coerceIn(0.84f, 1.06f)
    val rx = min(w * 0.5f, dp(181f)) * k
    val ry = dp(144f) * k
    val glowCy = h - dp(81f)
    fillPaint.shader = null
    fillPaint.color = 0xFFFFFFFF.toInt()
    canvas.drawRect(0f, 0f, w, h, fillPaint)
    fillPaint.shader = RadialGradient(
      cx, glowCy, rx,
      intArrayOf(
        0xFF1F76F2.toInt(), 0xFF247CF2.toInt(), 0xFF3589F7.toInt(), 0xFF4E9CFA.toInt(),
        0xFF6DB3FB.toInt(), 0xFF94CEFF.toInt(), 0xFFBDE5FF.toInt(), 0xFFDBF4FF.toInt(),
        0xFFF3FDFF.toInt(), 0xFFFCFFFF.toInt(), 0xFFFFFFFF.toInt(),
      ),
      floatArrayOf(0f, 0.22f, 0.30f, 0.40f, 0.48f, 0.57f, 0.65f, 0.74f, 0.83f, 0.92f, 1f),
      Shader.TileMode.CLAMP,
    )
    canvas.save()
    canvas.scale(1f, ry / rx, cx, glowCy)
    canvas.drawRect(0f, glowCy - glowCy / (ry / rx) - 1f, w, glowCy + (h - glowCy) / (ry / rx) + 1f, fillPaint)
    canvas.restore()
    fillPaint.shader = null

    // 提示：居中白字、常规字重
    val hintText = if (cancelArmed) "松开 取消" else baseHint
    hintPaint.typeface = Typeface.DEFAULT
    hintPaint.textSize = sp(12f)
    hintPaint.color = if (cancelArmed) 0xFFFFE3DE.toInt() else 0xE6FFFFFF.toInt()
    val hFm = hintPaint.fontMetrics
    canvas.drawText(hintText, cx, h - dp(90f) - (hFm.ascent + hFm.descent) / 2f, hintPaint)

    val waveY = h - dp(54f)
    // 中心半透明圆点（在声波下面）
    fillPaint.color = 0xB3DEDED9.toInt()
    canvas.drawCircle(cx, waveY + dp(9.4f), dp(8.8f), fillPaint)

    // 51 根对称点阵声波
    val count = 51
    val half = 25
    val step = dp(4.7f)
    val barW = dp(2.5f)
    val minH = dp(2.6f)
    val maxH = dp(16f)
    val ampScale = (0.10f + 0.90f * level).coerceIn(0.10f, 1f)
    barPaint.color = 0xFFFFFFFF.toInt()
    for (i in 0 until count) {
      val m = min(i, count - 1 - i)
      val t = m.toFloat() / half.toFloat()
      val env = sin(t * (PI / 2).toFloat()).toFloat().pow(1.1f)
      val a = 0.5f + 0.5f * sin(phase * 2.3f + m * 0.62f)
      val b = 0.5f + 0.5f * sin(phase * 3.9f - m * 1.07f + 1.3f)
      val osc = (a * 0.62f + b * 0.38f).coerceIn(0f, 1f)
      val bh = minH + (maxH - minH) * env * (0.10f + 0.90f * osc) * ampScale
      val edge = when {
        i < 5 -> (i + 1) / 5.5f
        i >= count - 5 -> (count - i) / 5.5f
        else -> 1f
      }
      barPaint.alpha = (255 * edge.coerceIn(0.15f, 1f)).toInt()
      val x = cx + (i - half) * step
      rect.set(x - barW / 2f, waveY - bh / 2f, x + barW / 2f, waveY + bh / 2f)
      canvas.drawRoundRect(rect, barW / 2f, barW / 2f, barPaint)
    }
    barPaint.alpha = 255
  }
}