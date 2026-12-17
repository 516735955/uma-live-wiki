package top.umamusumelivewiki.tracen

import android.content.Context
import android.graphics.*
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.content.res.ColorStateList
import android.view.Gravity
import android.view.View
import android.widget.*
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

/** No network, web font or WebView is needed to recover the game. */
internal class ReconnectView(context: Context, retry: () -> Unit) : LinearLayout(context) {
    private val density = resources.displayMetrics.density
    private fun dp(size: Int) = (size * density + .5f).toInt()
    private val mint = 0xff80f2d6.toInt()
    private val ink = 0xff07182c.toInt()
    private val brush = Paint(Paint.ANTI_ALIAS_FLAG)
    private val mark = requireNotNull(context.getDrawable(R.drawable.mark))
    private val emblem = View(context)
    private val copy = LinearLayout(context)
    private lateinit var retryButton: Button

    init {
        setWillNotDraw(false)
        gravity = Gravity.CENTER
        isClickable = true
        val minPad = dp(16)
        ViewCompat.setOnApplyWindowInsetsListener(this) { view, insets ->
            val cut = insets.getInsets(WindowInsetsCompat.Type.displayCutout())
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.setPadding(
                maxOf(minPad, cut.left, bars.left),
                maxOf(minPad, cut.top, bars.top),
                maxOf(minPad, cut.right, bars.right),
                maxOf(minPad, cut.bottom, bars.bottom)
            )
            insets
        }
        addView(emblem)
        copy.orientation = VERTICAL
        copy.gravity = Gravity.CENTER
        addView(copy, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT))
        fun label(value: String, size: Float, tint: Int) = TextView(context).apply {
            text = value
            textSize = size
            setTextColor(tint)
            gravity = Gravity.CENTER
            typeface = Typeface.DEFAULT_BOLD
            includeFontPadding = false
        }
        copy.addView(label("特雷森游戏大厅", 16f, mint).apply { letterSpacing = .12f })
        copy.addView(label("暂时无法连接", 27f, Color.WHITE).apply { setPadding(0,dp(8),0,dp(26)) })
        val surface = GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT,
            intArrayOf(mint, 0xff78d8f5.toInt())).apply { cornerRadius = dp(17).toFloat() }
        retryButton = Button(context).apply {
            text = "重新连接"
            textSize = 18f
            setTextColor(ink)
            typeface = Typeface.DEFAULT_BOLD
            background = RippleDrawable(ColorStateList.valueOf(0x38ffffff), surface, null)
            setOnClickListener { isEnabled = false; retry() }
        }
        copy.addView(retryButton, LayoutParams(dp(218),dp(54)))
    }

    override fun onMeasure(w: Int, h: Int) {
        val availW = (MeasureSpec.getSize(w) - paddingLeft - paddingRight).coerceAtLeast(dp(200))
        val availH = (MeasureSpec.getSize(h) - paddingTop - paddingBottom).coerceAtLeast(dp(200))
        val horizontal = availW > availH
        orientation = if (horizontal) HORIZONTAL else VERTICAL
        val side = minOf(dp(170), availH / if (horizontal) 2 else 3, availW / 2)
        (emblem.layoutParams as LayoutParams).apply {
            width = side
            height = side
            rightMargin = if (horizontal) dp(36) else 0
            bottomMargin = if (horizontal) 0 else dp(24)
        }
        (retryButton.layoutParams as LayoutParams).width = minOf(dp(218), availW - dp(24))
        super.onMeasure(w, h)
    }

    override fun onDraw(canvas: Canvas) {
        val x = (emblem.left + emblem.right) / 2f
        val y = (emblem.top + emblem.bottom) / 2f
        val r = emblem.width * .5f
        if (r <= 0) return
        brush.style = Paint.Style.FILL
        brush.shader = RadialGradient(x, y, r*4.5f, 0xff15445a.toInt(), ink, Shader.TileMode.CLAMP)
        canvas.drawPaint(brush)
        brush.shader = null
        canvas.save()
        canvas.translate(x, y)
        canvas.scale(r/100, r/100)
        brush.style = Paint.Style.STROKE
        brush.strokeWidth = 1.3f
        brush.color = 0x337cdded
        canvas.rotate(-15f)
        for (i in 0..3) canvas.drawOval(-600f, -89f-i*14, 600f, 89f+i*14, brush)
        canvas.rotate(15f)
        canvas.drawCircle(0f, 0f, 93f, brush)
        brush.color = 0x6680f2d6
        brush.strokeWidth = 3f
        brush.pathEffect = DashPathEffect(floatArrayOf(2f, 9f), 0f)
        canvas.drawCircle(0f, 0f, 84f, brush)
        brush.pathEffect = null
        brush.style = Paint.Style.FILL
        brush.color = ink
        canvas.drawCircle(0f, 0f, 74f, brush)
        mark.setBounds(-91,-91,91,91)
        mark.draw(canvas)
        canvas.translate(56f,51f)
        canvas.drawCircle(0f,0f,29f,brush)
        brush.color = 0xffffda8d.toInt()
        canvas.drawCircle(0f,0f,25f,brush)
        brush.color = ink
        brush.strokeWidth = 4f
        brush.strokeCap = Paint.Cap.ROUND
        canvas.drawLine(0f,-12f,0f,2f,brush)
        canvas.drawCircle(0f,10f,2.6f,brush)
        canvas.restore()
    }
}
