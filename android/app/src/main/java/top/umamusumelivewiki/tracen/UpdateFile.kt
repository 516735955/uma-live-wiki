package top.umamusumelivewiki.tracen

import android.content.Context
import android.content.pm.PackageManager
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.io.InterruptedIOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

internal data class Release(val code: Int, val version: String, val size: Long, val digest: String)

// Only the compiled site can advertise a build. Web content cannot supply a URL or an APK.
internal class UpdateFile(private val app: Context) {
    private val origin = app.getString(R.string.origin)
    private val folder = File(app.noBackupFilesDir, "updates")
    private fun request(path: String) = (URL(origin + path).openConnection() as HttpURLConnection).apply {
        instanceFollowRedirects = false
        useCaches = false
        connectTimeout = 10000
        readTimeout = 15000
        setRequestProperty("Accept-Encoding", "identity")
    }

    fun latest(): Release? {
        val connection = request("/src/battle/client/android.json")
        try {
            check(connection.responseCode == 200)
            val data = connection.inputStream.bufferedReader().use { reader ->
                val text = StringBuilder()
                while (true) {
                    val c = reader.read()
                    if (c == -1) break
                    check(text.length < 2048)
                    text.append(c.toChar())
                }
                JSONObject(text.toString())
            }
            val code = data.getInt("code")
            if (code <= BuildConfig.VERSION_CODE) return null
            val version = data.getString("version")
            val size = data.getLong("bytes")
            val digest = data.getString("sha256")
            require(version.matches(Regex("[0-9]{1,5}([.][0-9]{1,5}){2}")))
            require(size in 1..64L * 1024 * 1024 && digest.matches(Regex("[0-9a-f]{64}")))
            return Release(code, version, size, digest)
        } finally {
            connection.disconnect()
        }
    }

    private fun file(release: Release) = File(folder, release.digest + ".apk")
    fun clean(keep: Release?) {
        folder.listFiles()?.forEach { if (keep == null || it != file(keep)) it.delete() }
    }

    fun obtain(release: Release, cancelled: () -> Boolean, progress: (Int) -> Unit): File {
        folder.mkdirs()
        clean(release)
        val apk = file(release)
        if (apk.length() > release.size) apk.delete()
        // Keep only the unfinished bytes on network failure. An invalid complete file must never be resumed.
        if (apk.length() < release.size) download(apk, release, cancelled, progress)
        if (cancelled()) throw InterruptedIOException()
        check(apk.length() == release.size)
        try {
            verify(apk, release)
        } catch (e: Exception) {
            apk.delete()
            throw e
        }
        return apk
    }

    private fun download(apk: File, release: Release, cancelled: () -> Boolean, progress: (Int) -> Unit) {
        val offset = apk.length()
        val connection = request("/downloads/Tracen-" + release.version + ".apk")
        try {
            if (offset > 0) connection.setRequestProperty("Range", "bytes=$offset-")
            val append = when (connection.responseCode) {
                200 -> false
                206 -> {
                    val range = "bytes $offset-" + (release.size - 1) + "/" + release.size
                    if (connection.getHeaderField("Content-Range") != range) {
                        apk.delete()
                        throw IOException("Invalid update range")
                    }
                    true
                }
                else -> throw IOException("Update unavailable")
            }
            var count = if (append) offset else 0L
            check(folder.usableSpace > (release.size - count) + release.size * 2)
            var last = -1
            connection.inputStream.use { input ->
                java.io.FileOutputStream(apk, append).use { output ->
                    val buffer = ByteArray(65536)
                    while (true) {
                        if (cancelled()) throw InterruptedIOException()
                        val n = input.read(buffer)
                        if (n == -1) break
                        count += n
                        if (count > release.size) throw IOException("Invalid size")
                        output.write(buffer, 0, n)
                        val percent = (count * 100 / release.size).toInt()
                        if (last != percent) {
                            last = percent
                            progress(percent)
                        }
                    }
                    output.fd.sync()
                }
            }
        } finally {
            connection.disconnect()
        }
    }

    @Suppress("DEPRECATION")
    private fun verify(apk: File, release: Release) {
        val hash = MessageDigest.getInstance("SHA-256")
        apk.inputStream().use { input ->
            val buffer = ByteArray(65536)
            while (true) {
                val n = input.read(buffer)
                if (n == -1) break
                hash.update(buffer, 0, n)
            }
        }
        val expected = release.digest.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
        check(MessageDigest.isEqual(hash.digest(), expected))
        val pm = app.packageManager
        val flags = PackageManager.GET_SIGNING_CERTIFICATES
        val candidate = checkNotNull(pm.getPackageArchiveInfo(apk.absolutePath, flags))
        val current = pm.getPackageInfo(app.packageName, flags)
        check(candidate.packageName == current.packageName && candidate.versionName == release.version)
        check(candidate.longVersionCode == release.code.toLong() && candidate.longVersionCode > current.longVersionCode)
        val installed = checkNotNull(current.signingInfo).apkContentsSigners.toSet()
        check(installed.isNotEmpty() && installed == checkNotNull(candidate.signingInfo).apkContentsSigners.toSet())
    }
}
