package top.umamusumelivewiki.tracen

import android.app.AlertDialog
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

private const val PERIODIC = 1031
private const val ONCE = 1032

internal class AppUpdater private constructor(private val app: Context) {
    companion object {
        private var instance: AppUpdater? = null
        fun get(context: Context) = instance ?: AppUpdater(context.applicationContext).also { instance = it }
    }

    private val prefs = app.getSharedPreferences("updates", Context.MODE_PRIVATE)
    private val installer = app.packageManager.packageInstaller
    private val scheduler = app.getSystemService(JobScheduler::class.java)
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private val files = UpdateFile(app)
    private var host: GameActivity? = null
    private var pendingPermission = ""
    private var phase = "idle"
    private var percent = 0
    private var busy = false
    private var announced = false
    private var automaticTask: AtomicBoolean? = null
    private var sessionId = -1
    private var manualSession = false
    private var currentCode = 0
    val installing get() = sessionId >= 0
    private val enabled get() = prefs.getBoolean("auto", false)
    private val ready get() = prefs.getInt("ready", 0) > BuildConfig.VERSION_CODE
    private fun allowed() = runCatching { app.packageManager.canRequestPackageInstalls() }.getOrDefault(false)

    init {
        if (!ready) worker.execute { files.clean(null) }
        if (enabled) schedule(PERIODIC)
    }

    fun attach(activity: GameActivity) { host = activity }
    fun detach(activity: GameActivity) {
        if (host === activity) host = null
    }

    fun publish() {
        host?.updateState(JSONObject().put("automatic", enabled)
            .put("phase", if (phase == "idle" && ready) "ready" else phase)
            .put("percent", percent).put("version", BuildConfig.VERSION_NAME).toString())
    }

    private fun schedule(id: Int) {
        runCatching {
            if (scheduler.getPendingJob(id) != null) return
            val task = JobInfo.Builder(id, ComponentName(app, UpdateJob::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_UNMETERED)
                .setRequiresBatteryNotLow(true)
            if (id == PERIODIC) task.setPeriodic(12 * 60 * 60 * 1000L)
            else task.setMinimumLatency(10000)
            scheduler.schedule(task.build())
        }
    }

    fun background() {
        if (!enabled || installing || busy) return
        val pending = ready && Build.VERSION.SDK_INT >= 31 && allowed() &&
            prefs.getInt("confirm", 0) != prefs.getInt("ready", 0)
        if (pending || (announced && !ready)) schedule(ONCE)
    }

    private fun enable() {
        if (phase == "permission") phase = "idle"
        prefs.edit().putBoolean("auto", true).apply()
        schedule(PERIODIC)
        schedule(ONCE)
        publish()
    }

    fun action(activity: GameActivity, command: String) {
        if (installing || pendingPermission.isNotEmpty()) return
        when (command) {
            "available" -> announced = true
            "disable" -> {
                prefs.edit().putBoolean("auto", false).apply()
                automaticTask?.set(true)
                scheduler.cancel(ONCE)
                scheduler.cancel(PERIODIC)
                publish()
            }
            "enable" -> if (!enabled) {
                val message = if (Build.VERSION.SDK_INT >= 31)
                    "仅在非计费网络下载。离开大厅后尝试安装，系统需要确认时会保留安装入口。"
                else "仅在非计费网络下载，安装时由你确认。"
                AlertDialog.Builder(activity).setTitle("开启自动更新？").setMessage(message)
                    .setNegativeButton("取消", null)
                    .setPositiveButton("开启") { _, _ ->
                        if (!activity.canPrompt()) return@setPositiveButton
                        if (Build.VERSION.SDK_INT < 31 || allowed()) enable()
                        else askPermission(activity, "enable")
                    }.show()
            }
            "install" -> if (!busy) {
                if (allowed()) start(manual = true)
                else askPermission(activity, "install")
            }
            "check" -> if (!busy) start(manual = true, checkOnly = true)
        }
    }

    private fun askPermission(activity: GameActivity, command: String) {
        pendingPermission = command
        try {
            activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + app.packageName)))
        } catch (_: RuntimeException) {
            pendingPermission = ""
            phase = "permission"
            publish()
        }
    }

    fun resume(activity: GameActivity) {
        val command = pendingPermission
        pendingPermission = ""
        if (command.isNotEmpty() && !allowed()) phase = if (command == "install") "permission" else "idle"
        else if (command == "enable") enable()
        else if (command == "install") action(activity, command)
        publish()
    }

    // Background work is restricted to an opted-in, idle client. A paused game is still a game.
    private fun backgroundSafe() = enabled && host?.canInstallInBackground() != false
    fun scheduled(cancelled: AtomicBoolean, done: (Boolean) -> Unit): Boolean {
        if (!backgroundSafe() || busy || installing) return false
        start(manual = false, cancelled = cancelled, done = done)
        return true
    }

    private fun start(manual: Boolean, checkOnly: Boolean = false,
                      cancelled: AtomicBoolean = AtomicBoolean(), done: (Boolean) -> Unit = {}) {
        busy = true
        if (!manual) automaticTask = cancelled
        phase = "checking"
        percent = 0
        publish()
        fun finish(status: String, retry: Boolean = false) {
            busy = false
            automaticTask = null
            phase = status
            publish()
            done(retry)
        }
        worker.execute {
            try {
                val release = files.latest()
                if (release == null) {
                    files.clean(null)
                    main.post {
                        prefs.edit().remove("ready").remove("confirm").apply()
                        finish(if (manual) "current" else "idle")
                    }
                    return@execute
                }
                if (checkOnly) {
                    main.post {
                        announced = true
                        finish(if (prefs.getInt("ready", 0) == release.code) "ready" else "available")
                    }
                    return@execute
                }
                val apk = files.obtain(release, cancelled::get) { progress ->
                    main.post {
                        phase = "downloading"
                        percent = progress
                        publish()
                    }
                }
                main.post {
                    prefs.edit().putInt("ready", release.code).apply()
                    val canInstall = if (manual) host?.canPrompt() == true else
                        Build.VERSION.SDK_INT >= 31 && backgroundSafe() && prefs.getInt("confirm", 0) != release.code
                    if (cancelled.get() || !canInstall || !allowed()) {
                        finish("ready")
                        return@post
                    }
                    stage(apk, release, manual, cancelled) { status -> finish(status) }
                }
            } catch (_: Exception) {
                main.post { finish(if (manual) "failed" else "idle", !manual && !cancelled.get()) }
            }
        }
    }

    private fun stage(apk: File, release: Release, manual: Boolean, cancelled: AtomicBoolean,
                      finish: (String) -> Unit) {
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        params.setAppPackageName(app.packageName)
        params.setSize(release.size)
        if (Build.VERSION.SDK_INT >= 31) {
            params.setRequireUserAction(if (manual) PackageInstaller.SessionParams.USER_ACTION_REQUIRED
                else PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        }
        worker.execute {
            var id = -1
            try {
                id = installer.createSession(params)
                installer.openSession(id).use { session ->
                    session.openWrite("base.apk", 0, release.size).use { output ->
                        apk.inputStream().use { it.copyTo(output) }
                        session.fsync(output)
                    }
                }
                main.post {
                    if (cancelled.get() || !allowed() ||
                        (if (manual) host?.canPrompt() != true else !backgroundSafe())) {
                        abandon(id)
                        finish("ready")
                        return@post
                    }
                    currentCode = release.code
                    manualSession = manual
                    sessionId = id
                    try {
                        // PackageInstaller fills in the result. Only the explicit private receiver accepts it.
                        val flags = PendingIntent.FLAG_UPDATE_CURRENT or
                            (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
                        val result = PendingIntent.getBroadcast(app, id, Intent(app, InstallResult::class.java), flags)
                        installer.openSession(id).use { it.commit(result.intentSender) }
                        finish("installing")
                        main.postDelayed({ if (sessionId == id) defer(id) }, 5 * 60 * 1000L)
                    } catch (_: Exception) {
                        defer(id)
                        finish(if (manual) "failed" else "ready")
                    }
                }
            } catch (_: Exception) {
                if (id >= 0) abandon(id)
                main.post { finish(if (manual) "failed" else "ready") }
            }
        }
    }

    private fun abandon(id: Int) { runCatching { installer.abandonSession(id) } }

    private fun defer(id: Int) {
        sessionId = -1
        prefs.edit().putInt("confirm", currentCode).apply()
        abandon(id)
        phase = "ready"
        publish()
    }

    @Suppress("DEPRECATION")
    fun result(intent: Intent) {
        val id = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1)
        if (id < 0) return
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        if (id != sessionId) {
            if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) abandon(id)
            return
        }
        when (status) {
            PackageInstaller.STATUS_SUCCESS -> {
                sessionId = -1
                phase = "current"
                prefs.edit().remove("ready").remove("confirm").apply()
                worker.execute { files.clean(null) }
                publish()
            }
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                val activity = host
                val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
                if (manualSession && confirm != null && activity?.canPrompt() == true) {
                    try {
                        activity.startActivity(confirm)
                        return
                    } catch (_: RuntimeException) { /* Keep the verified download for the next attempt. */ }
                }
                defer(id)
            }
            else -> {
                defer(id)
                if (manualSession && status != PackageInstaller.STATUS_FAILURE_ABORTED) {
                    phase = "failed"
                    publish()
                }
            }
        }
    }
}

class InstallResult : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) = AppUpdater.get(context).result(intent)
}

class UpdateJob : JobService() {
    private val tasks = mutableMapOf<Int, AtomicBoolean>()
    override fun onStartJob(params: JobParameters): Boolean {
        val cancelled = AtomicBoolean()
        val started = AppUpdater.get(this).scheduled(cancelled) { retry ->
            if (tasks.remove(params.jobId, cancelled)) jobFinished(params, retry)
        }
        if (started) tasks[params.jobId] = cancelled
        return started
    }

    override fun onStopJob(params: JobParameters): Boolean {
        tasks.remove(params.jobId)?.set(true)
        return params.stopReasonCompat()
    }

    private fun JobParameters.stopReasonCompat() =
        Build.VERSION.SDK_INT < 31 || stopReason != JobParameters.STOP_REASON_CANCELLED_BY_APP
}
