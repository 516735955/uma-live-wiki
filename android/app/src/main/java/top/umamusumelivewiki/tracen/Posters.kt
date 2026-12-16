package top.umamusumelivewiki.tracen

import android.content.ContentValues
import android.content.Intent
import android.provider.MediaStore
import android.util.Base64
import android.widget.Toast
import androidx.core.content.FileProvider
import java.io.File
import kotlin.concurrent.thread

internal fun GameActivity.notifyUser(message: String) =
    Toast.makeText(this, message, Toast.LENGTH_SHORT).show()

internal fun GameActivity.exportPoster(encoded: String, share: Boolean) {
    if (encoded.length > 8_000_000 || !encoded.startsWith("iVBORw0KGgo")) return
    thread {
        try {
            val png = Base64.decode(encoded, Base64.DEFAULT)
            val filename = "Tracen-${System.currentTimeMillis()}.png"
            if (share) {
                val folder = File(cacheDir, "posters").apply { mkdirs() }
                folder.listFiles()?.filter { it.lastModified() < System.currentTimeMillis() - 86400000 }?.forEach { it.delete() }
                val file = File(folder, filename).apply { writeBytes(png) }
                val uri = FileProvider.getUriForFile(this, "$packageName.posters", file)
                val intent = Intent(Intent.ACTION_SEND).setType("image/png")
                    .putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                runOnUiThread { if (!isDestroyed) startActivity(Intent.createChooser(intent, "分享")) }
            } else {
                val values = ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, filename)
                    put(MediaStore.MediaColumns.MIME_TYPE, "image/png")
                    put(MediaStore.MediaColumns.RELATIVE_PATH, "Pictures/Tracen")
                    put(MediaStore.MediaColumns.IS_PENDING, 1)
                }
                val uri = checkNotNull(contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values))
                try {
                    checkNotNull(contentResolver.openOutputStream(uri)).use { it.write(png) }
                    values.clear()
                    values.put(MediaStore.MediaColumns.IS_PENDING, 0)
                    check(contentResolver.update(uri, values, null, null) == 1)
                } catch (error: Exception) {
                    contentResolver.delete(uri, null, null)
                    throw error
                }
                runOnUiThread { notifyUser("已保存到相册") }
            }
        } catch (_: Exception) {
            runOnUiThread { notifyUser("图片导出失败，请重试") }
        }
    }
}
