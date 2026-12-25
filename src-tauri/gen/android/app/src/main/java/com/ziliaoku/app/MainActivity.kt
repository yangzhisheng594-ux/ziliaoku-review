package com.ziliaoku.app

import android.os.Bundle
import android.os.Build
import com.ziliaoku.overlay.TranslatePrefs
import androidx.activity.enableEdgeToEdge
import androidx.activity.OnBackPressedCallback
import android.Manifest
import android.app.Activity
import android.app.AppOpsManager
import android.os.Process
import android.webkit.ConsoleMessage
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebSettings
import android.content.pm.PackageManager
import android.content.ClipboardManager
import android.content.ClipData
import android.content.Context
import android.widget.Toast
import android.os.SystemClock
import android.os.Looper
import android.content.Intent
import android.net.Uri
import android.webkit.JavascriptInterface
import android.provider.OpenableColumns
import android.provider.Settings
import android.util.Base64
import androidx.activity.result.contract.ActivityResultContracts
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override val handleBackNavigation = false
  private var lastBack = 0L
  private var webViewRef: WebView? = null
  private var dictation: DictationBridge? = null
  /**
   * 只允许应用自己的页面调用原生桥。
   * 外部网页被加载进同一个 WebView 时，url 会变成 http/https，这里直接拒绝。
   *
   * 注意：WebView.getUrl() 只能在主线程调用。@JavascriptInterface 方法跑在
   * JavaBridge 线程，直接读 url 会抛「A WebView method was called on thread
   * 'JavaBridge'」，所有桥方法都会静默失败（1.0.88 导入失效的根因）。
   * 这里把 url 读取投递回主线程，并给 1.2 秒上限，避免桥线程被卡死。
   */
  private fun isTrustedUrl(url: String?): Boolean = url != null && (
    url.startsWith("tauri://localhost") ||
      url.startsWith("http://tauri.localhost") ||
      url.startsWith("https://tauri.localhost") ||
      url.startsWith("http://localhost:1420") ||
      url.startsWith("http://127.0.0.1:1420") ||
      url.startsWith("http://localhost:4197") ||
      url.startsWith("http://127.0.0.1:4197")
  )

  private fun trustedCaller(): Boolean {
    val view = webViewRef ?: return false
    if (Looper.myLooper() == Looper.getMainLooper()) return isTrustedUrl(view.url)
    val latch = CountDownLatch(1)
    var trusted = false
    val posted = runCatching {
      view.post {
        trusted = runCatching { isTrustedUrl(view.url) }.getOrDefault(false)
        latch.countDown()
      }
    }.getOrDefault(false)
    if (!posted) return false
    return try {
      latch.await(1200, TimeUnit.MILLISECONDS) && trusted
    } catch (_: InterruptedException) {
      false
    }
  }

  private var pendingOpenPage: String? = null
  private var pendingOpenExtra: String? = null
  private var openPageFlushGeneration = 0
  private var pendingMicRequest: PermissionRequest? = null
  private var nativeAsr: NativeAsr? = null
  private var localAsr: LocalAsr? = null
  private var localOcr: LocalOcr? = null
  private var speakerDiarizer: SpeakerDiarizer? = null
  private val incoming = mutableMapOf<String, PendingImport>()
  private val exports = mutableMapOf<String, File>()
  data class PendingImport(val file: File, val mime: String, val hash: String)
  /**
   * 导入专用的 ActivityResult 通道。
   * WryActivity 的 launchActivityForResult 只有一个 activityListener 槽，
   * 被别的选择器覆盖后，用户选完文件回调就丢了。导入是主链路，必须独立。
   */
  private val importPicker = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
    if (result.resultCode == Activity.RESULT_OK) result.data?.let { acceptFiles(it) }
  }
  /** WebView 的 navigator.clipboard 在部分机型上静默失败，复制直接交给系统剪贴板。 */
  inner class ClipboardBridge {
    @JavascriptInterface fun copy(text: String): Boolean {
      if (!trustedCaller()) return false
      if (text.isEmpty()) return false
      return try {
        val manager = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        // 同步写，不再 runOnUiThread：异步时 JS 已经提示「已复制」，系统剪贴板可能还没写进去
        manager.setPrimaryClip(ClipData.newPlainText("资料哭文稿", text))
        true
      } catch (error: Exception) {
        false
      }
    }
    /** 只用于自检：确认写进去的字真能从系统剪贴板读回来。 */
    @JavascriptInterface fun read(): String {
      if (!trustedCaller()) return ""
      return try {
        val manager = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        manager.primaryClip?.getItemAt(0)?.text?.toString() ?: ""
      } catch (error: Exception) {
        ""
      }
    }
  }
  /** 夜间主题要让状态栏/导航栏图标变白，否则黑图标压在深色背景上看不见。 */
  inner class ThemeBridge {
    @JavascriptInterface fun setDark(dark: String): Boolean {
      if (!trustedCaller()) return false
      val isDark = dark == "1"
      runOnUiThread {
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        controller.isAppearanceLightStatusBars = !isDark
        controller.isAppearanceLightNavigationBars = !isDark
      }
      return true
    }
  }
  /** 通知写好后直接拉起系统分享面板，发微信/QQ 不经过网页。 */
  inner class ShareBridge {
    @JavascriptInterface fun text(text: String, title: String): String {
      if (!trustedCaller()) return "0"
      if (text.isEmpty()) return "0"
      runOnUiThread {
        try {
          val send = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, text)
            putExtra(Intent.EXTRA_SUBJECT, title)
          }
          startActivity(Intent.createChooser(send, "分享通知"))
        } catch (error: Exception) {
          Toast.makeText(this@MainActivity, "没有可用的分享应用", Toast.LENGTH_SHORT).show()
        }
      }
      return "1"
    }
  }
  /**
   * 站外链接（网盘、教学视频）交给系统浏览器。
   * 不能在 WebView 里直接跳：跳出去以后按返回键整个 App 就没了，用户会当成闪退。
   */
  inner class OpenLinkBridge {
    @JavascriptInterface fun open(url: String): Boolean {
      if (!trustedCaller()) return false
      val target = url.trim()
      // 网页链接只放 http(s)；微信/QQ 这类「去应用里找文件」必须放自定义 scheme，
      // 以前只认 http(s)，weixin:// 被直接 return false，按钮点了永远没反应。
      val custom = target == "weixin://" || target.startsWith("weixin://") ||
        target == "mqq://" || target.startsWith("mqq://")
      if (!target.startsWith("https://") && !target.startsWith("http://") && !custom) return false
      if (custom) {
        val pkg = if (target.startsWith("mqq")) "com.tencent.mobileqq" else "com.tencent.mm"
        val appName = if (target.startsWith("mqq")) "QQ" else "微信"
        val direct = Intent(Intent.ACTION_VIEW, android.net.Uri.parse(target)).apply {
          addCategory(Intent.CATEGORY_BROWSABLE)
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        // 先打开 App 主入口：weixin:// 这种自定义 scheme 在部分系统/微信版本会被判成无解析，
        // 直接按包名启动最稳；包名也不可见时才退回 scheme，两者都没有就返回 false 让前端给提示。
        val launch = runCatching { packageManager.getLaunchIntentForPackage(pkg) }.getOrNull()
          ?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (launch == null && runCatching { direct.resolveActivity(packageManager) }.getOrNull() == null) return false
        runOnUiThread {
          val opened = runCatching { startActivity(launch ?: direct) }.isSuccess ||
            (launch != null && runCatching { startActivity(direct) }.isSuccess)
          if (!opened) {
            Toast.makeText(this@MainActivity, "手机里没装$appName，或系统限制了跳转", Toast.LENGTH_SHORT).show()
          }
        }
        return true
      }
      runOnUiThread {
        try {
          startActivity(Intent(Intent.ACTION_VIEW, android.net.Uri.parse(target)))
        } catch (error: Exception) {
          Toast.makeText(this@MainActivity, if (custom) "微信打不开，去应用商店确认已安装" else "没有能打开这个链接的应用", Toast.LENGTH_SHORT).show()
        }
      }
      return true
    }
  }
  /**
   * 取件码快捷入口：按 QuickJump（MIT）同款公开 deeplink 跳对应 App。
   * 只做「按包名发 ACTION_VIEW」，不读短信/通知/剪贴板；顺序：自定义/内置 deep link → App 主入口 → 网页兜底。
   */
  inner class PickupBridge {
    private fun safeLink(raw: String): Boolean {
      val uri = runCatching { Uri.parse(raw) }.getOrNull() ?: return false
      val scheme = uri.scheme?.lowercase() ?: return false
      return scheme !in setOf("javascript", "file", "content", "intent", "about", "data", "vbscript", "android.resource")
    }

    @JavascriptInterface fun open(payload: String): String {
      if (!trustedCaller()) return "fail"
      val json = runCatching { JSONObject(payload) }.getOrNull() ?: return "fail"
      var outcome = "fail"
      val latch = CountDownLatch(1)
      runOnUiThread {
        outcome = runCatching { dispatch(json) }.getOrDefault("fail")
        latch.countDown()
      }
      return try {
        if (latch.await(2500, TimeUnit.MILLISECONDS)) outcome else "fail"
      } catch (_: InterruptedException) {
        "fail"
      }
    }

    private fun dispatch(json: JSONObject): String {
      val flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
      val chains = json.optJSONArray("chains")
      if (chains != null) {
        for (i in 0 until chains.length()) {
          val chain = chains.optJSONObject(i) ?: continue
          val pkg = chain.optString("pkg").trim()
          val uris = chain.optJSONArray("uris") ?: continue
          for (j in 0 until uris.length()) {
            val uri = uris.optString(j).trim()
            if (uri.isEmpty() || uri.length > 2048 || !safeLink(uri)) continue
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(uri)).apply {
              addCategory(Intent.CATEGORY_BROWSABLE)
              addFlags(flags)
              if (pkg.isNotEmpty()) setPackage(pkg)
            }
            if (runCatching { startActivity(intent) }.isSuccess) return "link"
          }
        }
      }
      val apps = json.optJSONArray("apps")
      if (apps != null) {
        for (i in 0 until apps.length()) {
          val pkg = apps.optString(i).trim()
          if (pkg.isEmpty()) continue
          val launch = runCatching { packageManager.getLaunchIntentForPackage(pkg) }.getOrNull() ?: continue
          launch.addFlags(flags)
          if (runCatching { startActivity(launch) }.isSuccess) return "app"
        }
      }
      val web = json.optString("web").trim()
      if (web.startsWith("https://") || web.startsWith("http://")) {
        val webIntent = Intent(Intent.ACTION_VIEW, Uri.parse(web)).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
        if (runCatching { startActivity(webIntent) }.isSuccess) return "web"
      }
      return "fail"
    }

    /** 返回 {"包名": true/false}；未声明的包在 Android 11+ 查不到，Manifest 里已补 queries。 */
    @JavascriptInterface fun status(pkgsJson: String): String {
      if (!trustedCaller()) return "{}"
      val list = runCatching { JSONArray(pkgsJson) }.getOrNull() ?: return "{}"
      val result = JSONObject()
      for (i in 0 until list.length()) {
        val pkg = list.optString(i).trim()
        if (pkg.isEmpty()) continue
        val installed = runCatching { packageManager.getPackageInfo(pkg, 0); true }.getOrDefault(false)
        result.put(pkg, installed)
      }
      return result.toString()
    }
  }
  /** 文件名统一收口：去路径分隔符 + 按 Unicode 码点截断（不能按 UTF-16 切在 emoji 代理对中间），保留扩展名。 */
  private fun safeFileName(raw: String): String {
    val cleaned = raw.replace(Regex("[/\\\\\u0000]"), "_").trim().ifEmpty { "资料" }
    val dot = cleaned.lastIndexOf('.')
    val base = if (dot > 0) cleaned.substring(0, dot) else cleaned
    val ext = if (dot > 0 && cleaned.length - dot <= 12) cleaned.substring(dot) else ""
    val cut = base.codePoints().toArray().take(160).joinToString("") { String(Character.toChars(it)) }
    return (cut.ifEmpty { "资料" } + ext).ifEmpty { "资料" }
  }

  inner class ImportBridge {
    @JavascriptInterface fun beginExport(name: String): String {
      if (!trustedCaller()) return ""
      val id = java.util.UUID.randomUUID().toString()
      val directory = File(cacheDir, "exports/$id").apply { mkdirs() }
      synchronized(exports) { exports[id] = File(directory, safeFileName(name)) }
      return id
    }
    @JavascriptInterface fun exportChunk(id: String, data: String) {
      if (!trustedCaller()) return
      synchronized(exports) { exports[id]?.appendBytes(Base64.decode(data, Base64.DEFAULT)) }
    }
    /** 导出中途失败/异常时清掉临时文件，避免缓存目录里留下半截导出文件。 */
    @JavascriptInterface fun cancelExport(id: String) {
      if (!trustedCaller()) return
      val file = synchronized(exports) { exports.remove(id) }
      file?.parentFile?.deleteRecursively()
    }
    @JavascriptInterface fun openExport(id: String) {
      if (!trustedCaller()) return
      val file = synchronized(exports) { exports.remove(id) } ?: return
      runOnUiThread {
        val uri = androidx.core.content.FileProvider.getUriForFile(this@MainActivity, "$packageName.fileprovider", file)
        val extension = file.extension.lowercase()
        // MimeTypeMap 对 Office 扩展名经常返回 null，落到 octet-stream 就没有应用认领，选择器里自然看不到 WPS
        val mime = when (extension) {
          "doc" -> "application/msword"
          "docx" -> "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          "xls" -> "application/vnd.ms-excel"
          "xlsx" -> "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          "ppt" -> "application/vnd.ms-powerpoint"
          "pptx" -> "application/vnd.openxmlformats-officedocument.presentationml.presentation"
          "pdf" -> "application/pdf"
          "txt" -> "text/plain"
          "csv" -> "text/csv"
          "ics" -> "text/calendar"
          else -> android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension) ?: "application/octet-stream"
        }
        val grant = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        val view = Intent(Intent.ACTION_VIEW).apply {
          setDataAndType(uri, mime)
          addFlags(grant)
          // 只加 flag 不够：授权必须挂在 clipData 上才跟着 Intent 一起传。
          // 缺这一句，WPS 收到 content:// 读不了，会弹「当前应用未给予WPS文件打开权限」。
          clipData = android.content.ClipData.newRawUri(file.name, uri)
          putExtra(Intent.EXTRA_STREAM, uri)
        }
        // 再显式授给 WPS：它跑在独立进程，部分 ROM 不认 Intent 上带的临时授权
        try { grantUriPermission("cn.wps.moffice_eng", uri, grant) } catch (_: Exception) { /* 没装 WPS */ }
        // 装了 WPS 就直接交给它（微信同款）；它不接这个类型再回退到系统选择器
        try {
          startActivity(Intent(view).setPackage("cn.wps.moffice_eng"))
          return@runOnUiThread
        } catch (_: Exception) { /* 没装 WPS 或 WPS 不认这个 mime */ }
        try { startActivity(Intent.createChooser(view, "用其他应用打开")) }
        catch (error: Exception) { Toast.makeText(this@MainActivity, "没有可打开此文件的应用，装个 WPS 就行", Toast.LENGTH_LONG).show() }
      }
    }
    @JavascriptInterface fun pending(): String {
      // 这个方法每 800ms 被前端轮询一次。WebView 重载 / Activity 重建的瞬间，
      // incoming 里的缓存文件可能已经被系统清掉，抛异常会被前端显示成一整条红色报错。
      // 桥里自己兜住：拿不到就返回空数组，前端当「没有待导入文件」。
      if (!trustedCaller()) return "[]"
      return try {
        synchronized(incoming) {
          val list = JSONArray()
          for ((id, value) in incoming) {
            try {
              list.put(JSONObject().put("id", id).put("name", value.file.name).put("size", value.file.length())
                .put("type", value.mime).put("path", value.file.absolutePath).put("hash", value.hash))
            } catch (error: Exception) {
              // 单个文件读不到就跳过，不影响其它待导入文件
            }
          }
          list.toString()
        }
      } catch (error: Exception) {
        "[]"
      }
    }
    @JavascriptInterface fun acknowledge(id: String) {
      if (!trustedCaller()) return
      synchronized(incoming) { incoming.remove(id)?.file?.delete() }
    }
    @JavascriptInterface fun discard(id: String) { acknowledge(id) }

    /** 读导入暂存区里的纯文本（.ics 课表用）。只允许读 cache/imports 下的文件，且限 2MB。 */
    @JavascriptInterface fun readText(path: String): String {
      if (!trustedCaller()) return ""
      return try {
        val file = File(path).canonicalFile
        val root = File(cacheDir, "imports").canonicalFile
        if (!file.path.startsWith(root.path + File.separator)) return ""
        if (!file.isFile || file.length() == 0L || file.length() > 2L * 1024 * 1024) return ""
        file.readText(Charsets.UTF_8)
      } catch (_: Exception) { "" }
    }
    @JavascriptInterface fun pick(kind: String?) {
      if (!trustedCaller()) return
      runOnUiThread {
      // 用 ACTION_GET_CONTENT 而不是 ACTION_OPEN_DOCUMENT：
      // 后者在国产 ROM 上会默认停在「图片」分类，看着就像只能选照片。
      // GET_CONTENT 打开的是「最近文件」混排列表，文档、PDF、照片都在一屏，能直接挑。
      //
      // type 必须是 */*，具体类型放在 EXTRA_MIME_TYPES 里；这样 DocumentsUI
      // 既能按 PDF/Word/PPT 等常用类型过滤，又不会把「最近」页锁死在图片。
      val types = mimeTypesFor(kind)
      val picker = Intent(Intent.ACTION_GET_CONTENT).apply {
        type = "*/*"
        addCategory(Intent.CATEGORY_OPENABLE)
        putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        types?.let { putExtra(Intent.EXTRA_MIME_TYPES, it) }
        // 让文件管理器显示「内部存储」入口，能自己翻目录
        putExtra("android.content.extra.SHOW_ADVANCED", true)
      }
      importPicker.launch(picker)
    } }

    /** 导入中心只传业务类型，MIME 细节留在原生层，前端不关心 Android 的类型表。 */
    private fun mimeTypesFor(kind: String?): Array<String>? = when (kind) {
      "pdf" -> arrayOf("application/pdf")
      "word" -> arrayOf(
        "application/msword",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/vnd.ms-works",
        "application/rtf",
        "application/vnd.oasis.opendocument.text",
      )
      "ppt" -> arrayOf(
        "application/vnd.ms-powerpoint",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "application/vnd.openxmlformats-officedocument.presentationml.slideshow",
        "application/vnd.oasis.opendocument.presentation",
      )
      "sheet" -> arrayOf(
        "application/vnd.ms-excel",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "text/csv",
        "application/vnd.oasis.opendocument.spreadsheet",
      )
      "image" -> arrayOf("image/*")
      "text" -> arrayOf("text/*", "application/json", "application/xml")
      else -> null
    }
  }
  inner class BuildBridge {
    /** 给前端做「安装包 vs 界面」自检：更新后如果还显示旧版本，能立刻看出是缓存还是装错包。 */
    @JavascriptInterface fun info(): String {
      if (!trustedCaller()) return "{}"
      val pkg = packageManager.getPackageInfo(packageName, 0)
      val code = if (android.os.Build.VERSION.SDK_INT >= 28) pkg.longVersionCode else @Suppress("DEPRECATION") pkg.versionCode.toLong()
      return JSONObject()
        .put("packageName", packageName)
        .put("versionName", pkg.versionName ?: "")
        .put("versionCode", code)
        .put("firstInstallTime", pkg.firstInstallTime)
        .put("lastUpdateTime", pkg.lastUpdateTime)
        .toString()
    }

    /** 覆盖安装后 WebView 可能还端着旧 index.html 的缓存，这里强制清一次并重载。 */
    @JavascriptInterface fun clearWebCache() {
      if (!trustedCaller()) return
      runOnUiThread {
        webViewRef?.clearCache(true)
        webViewRef?.settings?.cacheMode = WebSettings.LOAD_NO_CACHE
        webViewRef?.reload()
      }
    }
  }

  /**
   * 全盘文档：Android 11+ 想要「打开 app 就能看到手机里所有文档」，只有一条路——
   * 申请 MANAGE_EXTERNAL_STORAGE（所有文件访问权限），由用户自己在系统设置里开一次。
   * 开了就走这里直接扫盘列文件；不开就退回系统选择器，一次给一个文件。
   */
  inner class FilesBridge {
    private val docExtensions = setOf(
      "pdf", "doc", "docx", "docm", "dot", "dotx", "xls", "xlsx", "xlsm", "xlsb",
      "ppt", "pptx", "pptm", "pps", "ppsx", "wps", "et", "dps", "rtf",
      "odt", "ods", "odp", "pages", "numbers", "key",
      "txt", "md", "markdown", "csv", "tsv", "json", "xml", "html", "htm", "yaml", "yml", "ini", "log", "tex",
      "epub", "mobi", "azw", "azw3", "fb2", "caj", "ofd", "djvu", "chm", "xmind", "mmap",
      "png", "jpg", "jpeg", "jfif", "webp", "gif", "bmp", "heic", "heif", "avif", "tif", "tiff", "svg",
      "zip", "rar", "7z", "tar", "gz", "srt", "vtt", "ass", "ics", "ical",
    )

    @JavascriptInterface fun hasAccess(): Boolean =
      trustedCaller() && (android.os.Build.VERSION.SDK_INT < 30 || android.os.Environment.isExternalStorageManager())

    @JavascriptInterface fun requestAccess() {
      if (!trustedCaller()) return
      runOnUiThread {
      if (android.os.Build.VERSION.SDK_INT < 30) return@runOnUiThread
      try {
        startActivity(Intent(android.provider.Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, android.net.Uri.parse("package:$packageName")))
      } catch (_: Exception) {
        try { startActivity(Intent(android.provider.Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)) } catch (_: Exception) {}
      }
    } }

    private val imageExtensions = setOf(
      "png", "jpg", "jpeg", "jfif", "webp", "gif", "bmp", "heic", "heif", "avif", "tif", "tiff", "svg",
    )

    private fun mimeForFile(file: File, declared: String? = null): String {
      val byExtension = android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension.lowercase())
      return when {
        declared != null && declared != "application/octet-stream" -> declared
        byExtension != null -> byExtension
        else -> "application/octet-stream"
      }
    }

    /**
     * 单文件导入的唯一通道：acceptFiles（分享/选择器）和 importPaths（全盘文件）都走这里。
     * 每个文件独立 try/catch：坏文件只算自己失败，绝不中断整批（B077）。
     */
    private fun stageOne(source: File?, open: (() -> InputStream?)?, rawName: String, declared: String?): Boolean {
      return try {
        if (source != null && (!source.isFile || source.length() == 0L)) return false
        val id = java.util.UUID.randomUUID().toString()
        val directory = File(cacheDir, "imports/$id").apply { mkdirs() }
        val file = File(directory, safeFileName(rawName))
        val digest = java.security.MessageDigest.getInstance("SHA-256")
        val input = source?.inputStream() ?: open?.invoke() ?: run { directory.deleteRecursively(); return false }
        input.use { stream ->
          java.security.DigestInputStream(stream, digest).use { hashed ->
            file.outputStream().use { output -> hashed.copyTo(output) }
          }
        }
        if (!file.isFile || file.length() == 0L) { directory.deleteRecursively(); return false }
        val hash = digest.digest().joinToString("") { "%02x".format(it) }
        synchronized(incoming) { incoming[id] = PendingImport(file, mimeForFile(file, declared), hash) }
        true
      } catch (_: Exception) {
        false
      }
    }

    private fun notifyImportsChanged() {
      webViewRef?.post {
        webViewRef?.evaluateJavascript("window.__localImportsChanged && window.__localImportsChanged()", null)
      }
    }

    /** 扫描结果通过 window.__localDocs(json, denied) 回给前端；扫描在后台线程，不卡界面。 */
    @JavascriptInterface fun scan() {
      if (!trustedCaller()) return
      Thread {
      if (android.os.Build.VERSION.SDK_INT >= 30 && !android.os.Environment.isExternalStorageManager()) {
        reply("[]", true)
        return@Thread
      }
      val found = LinkedHashMap<String, File>()
      fun consider(file: File) {
        try {
          if (!file.isFile || file.length() <= 0) return
          val ext = file.extension.lowercase()
          if (ext !in docExtensions) return
          found[file.absolutePath] = file
        } catch (_: Exception) { /* 单个文件无权限/已删除：跳过继续 */ }
      }
      // 先问系统媒体库：按修改时间倒序。Android 11+ 的 DATA 列经常为 null，
      // 改用 DISPLAY_NAME + RELATIVE_PATH 拼回外置存储路径，不再因 DATA 为空把文件全跳过（B078）。
      try {
        val filesUri = android.provider.MediaStore.Files.getContentUri("external")
        val nameCol = android.provider.MediaStore.Files.FileColumns.DISPLAY_NAME
        val relCol = android.provider.MediaStore.Files.FileColumns.RELATIVE_PATH
        val order = "${android.provider.MediaStore.Files.FileColumns.DATE_MODIFIED} DESC"
        val root = android.os.Environment.getExternalStorageDirectory()
        contentResolver.query(filesUri, arrayOf(nameCol, relCol), null, null, order)?.use { cursor ->
          val nameIndex = cursor.getColumnIndex(nameCol)
          val relIndex = cursor.getColumnIndex(relCol)
          var rows = 0
          while (cursor.moveToNext() && rows < 20000) {
            rows++
            val name = if (nameIndex >= 0) cursor.getString(nameIndex) else null
            val relative = if (relIndex >= 0) cursor.getString(relIndex) else null
            if (!name.isNullOrBlank()) {
              val path = if (!relative.isNullOrBlank()) File(root, relative + name) else File(root, name)
              consider(path)
            }
          }
        }
      } catch (_: Exception) { /* 有的机型禁 MediaStore.Files，退回目录扫 */ }
      // 目录补扫不再看 found.size < 50 的脸色：媒体库只认得到带 MIME 索引的文件，
      // 微信/QQ 等目录经常漏（B079）。后台线程全量走一遍，命中够 4000 个文档就停。
      try {
        val root = android.os.Environment.getExternalStorageDirectory()
        val skipAtRoot = setOf("dcim", "pictures", "movies", "music", "podcasts", "ringtones", "alarms", "notifications", "recordings")
        fun walk(dir: File, depth: Int) {
          if (depth > 9 || found.size >= 4000) return
          val children = dir.listFiles() ?: return
          for (child in children) {
            if (found.size >= 4000) return
            val name = child.name
            if (name.startsWith(".")) continue
            if (child.isDirectory) {
              val lower = name.lowercase()
              if (depth == 0 && lower in skipAtRoot) continue
              if (lower == "data" || lower == "obb") continue
              walk(child, depth + 1)
            } else {
              consider(child)
            }
          }
        }
        try { walk(root, 0) } catch (_: Exception) { /* 个别目录没权限，跳过继续 */ }
      } catch (_: Exception) { }
      val all = found.values.sortedByDescending { it.lastModified() }
      // 文档优先：先给 800 个文档，图片最多补 200 个，别让截图把文档挤没
      val documents = all.filter { it.extension.lowercase() !in imageExtensions }
      val images = all.filter { it.extension.lowercase() in imageExtensions }
      val picked = documents.take(800) + images.take(200)
      val result = JSONArray()
      picked.forEach { file ->
        result.put(JSONObject()
          .put("name", file.name)
          .put("path", file.absolutePath)
          .put("size", file.length())
          .put("mtime", file.lastModified())
          .put("ext", file.extension.lowercase()))
      }
      reply(result.toString(), false)
    }.start() }

    private fun reply(json: String, denied: Boolean) {
      webViewRef?.post {
        webViewRef?.evaluateJavascript("window.__localDocs && window.__localDocs(${JSONObject.quote(json)}, $denied)", null)
      }
    }

    /** 把选中的原始路径复制进导入暂存区，之后走和分享导入同一条 pending 轮询。 */
    @JavascriptInterface fun importPaths(pathsJson: String) {
      if (!trustedCaller()) return
      Thread {
        var ok = 0
        var failed = 0
        try {
          val array = JSONArray(pathsJson)
          for (index in 0 until array.length()) {
            try {
              val source = File(array.getString(index))
              if (stageOne(source, null, source.name, null)) ok += 1 else failed += 1
            } catch (_: Exception) {
              failed += 1
            }
          }
        } catch (_: Exception) {
          failed += 1
        }
        notifyImportsChanged()
      }.start()
    }

  fun acceptFiles(data: Intent) {
    val uris = mutableListOf<Uri>()
    data.clipData?.let { clip -> for (index in 0 until clip.itemCount) uris.add(clip.getItemAt(index).uri) }
    data.data?.let { uris.add(it) }
    @Suppress("DEPRECATION")
    if (data.action == Intent.ACTION_SEND) data.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)?.let { uris.add(it) }
    @Suppress("DEPRECATION")
    if (data.action == Intent.ACTION_SEND_MULTIPLE) data.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)?.let { uris.addAll(it) }
    Thread {
      for (uri in uris.distinct()) {
        val scheme = uri.scheme ?: continue
        // QQ / 微信的「在更多应用打开」有的给 content://，有的给 file://；
        // 以前只认 content，file:// 直接被跳过，用户看到的就是「打开了但没导进来」。
        if (scheme != "content" && scheme != "file") continue
        try {
          val sourceFile = if (scheme == "file") uri.path?.let { File(Uri.decode(it)) } else null
          if (sourceFile != null && (!sourceFile.isFile || sourceFile.length() == 0L)) continue
          var name = sourceFile?.name ?: "资料"
          if (sourceFile == null) {
            contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor -> if (cursor.moveToFirst()) name = cursor.getString(0) }
          }
          val declared = if (sourceFile == null) contentResolver.getType(uri) else null
          val staged = stageOne(sourceFile, { contentResolver.openInputStream(uri) }, name, declared)
          if (!staged) runOnUiThread { Toast.makeText(this@MainActivity, "无法读取分享文件", Toast.LENGTH_LONG).show() }
        } catch (error: Exception) {
          runOnUiThread { Toast.makeText(this@MainActivity, "无法读取分享文件", Toast.LENGTH_LONG).show() }
        }
      }
      notifyImportsChanged()
    }.start()
  }
  }

  private fun acceptFiles(data: Intent) { FilesBridge().acceptFiles(data) }

  /**
   * 后台运行桥：录音要锁屏不断，得让用户把电池优化关掉、通知放行。
   * 只做「查状态 + 跳系统页」，不静默申请、不做任何写操作。
   */
  inner class PowerBridge {
    /** "1" = 已被系统排除在电池优化外（不会被掐），"0" = 还被管着 */
    @JavascriptInterface fun batteryIgnored(): String {
      val manager = getSystemService(POWER_SERVICE) as android.os.PowerManager
      return if (manager.isIgnoringBatteryOptimizations(packageName)) "1" else "0"
    }

    /** 弹系统原生的「允许后台运行」对话框；国产 ROM 若拦了，退回应用详情页 */
    @JavascriptInterface fun requestIgnoreBattery() {
      runOnUiThread {
        val direct = runCatching {
          startActivity(
            Intent(
              Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
              Uri.parse("package:$packageName")
            )
          )
        }.isSuccess
        if (!direct) {
          runCatching {
            startActivity(
              Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:$packageName")
              )
            )
          }.onFailure {
            Toast.makeText(this@MainActivity, "请到系统设置里把「资料哭」的电池优化关掉", Toast.LENGTH_LONG).show()
          }
        }
      }
    }

    /** 麦克风是否真的可用：系统隐私开关/单次授权会把 AppOps 置成忽略，不能只看 checkSelfPermission。 */
    private fun microphoneAllowed(): Boolean {
      if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return false
      return try {
        val appOps = getSystemService(Context.APP_OPS_SERVICE) as? AppOpsManager ?: return true
        val mode = if (Build.VERSION.SDK_INT >= 29) {
          appOps.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_RECORD_AUDIO, Process.myUid(), packageName)
        } else {
          @Suppress("DEPRECATION")
          appOps.checkOpNoThrow(AppOpsManager.OPSTR_RECORD_AUDIO, Process.myUid(), packageName)
        }
        mode == AppOpsManager.MODE_ALLOWED || mode == AppOpsManager.MODE_FOREGROUND
      } catch (_: Throwable) {
        true
      }
    }

    /** 麦克风是否已授权：没授权就直接弹引导，别去触发系统对话框（那一下就是用户看到的闪屏） */
    @JavascriptInterface fun recordPermission(): String = if (microphoneAllowed()) "1" else "0"

    /** 引导页里点「允许麦克风」：直接拉起系统授权框，省得用户自己去设置里翻 */
    @JavascriptInterface fun requestRecordPermission(): String {
      if (microphoneAllowed()) return "1"
      // JavascriptInterface 跑在 JavaBridge 线程，requestPermissions 必须回主线程调
      runOnUiThread { requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 4701) }
      return "0"
    }

    /** 麦克风被拒后：直接跳本应用的权限页，让用户自己把麦克风改成「使用时允许」 */
    @JavascriptInterface fun openAppSettings() {
      runOnUiThread {
        val direct = runCatching {
          startActivity(
            Intent(
              Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
              Uri.parse("package:$packageName")
            )
          )
        }.isSuccess
        if (!direct) {
          runCatching { startActivity(Intent(Settings.ACTION_SETTINGS)) }.onFailure {
            Toast.makeText(this@MainActivity, "请到系统设置里给「资料哭」开麦克风权限", Toast.LENGTH_LONG).show()
          }
        }
      }
    }

    /** 通知是否放行：录音状态靠常驻通知展示，被禁了用户会以为没在录 */
    @JavascriptInterface fun notificationsEnabled(): String {
      val allowed = if (Build.VERSION.SDK_INT >= 33) {
        checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
      } else true
      return if (allowed) "1" else "0"
    }

    @JavascriptInterface fun requestNotifications() {
      if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
        runOnUiThread { requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 4702) }
      }
    }

    /** 4.4.3：精确闹钟是否放行（Android 12+ 要在「闹钟和提醒」里单独给） */
    @JavascriptInterface fun exactAlarmAllowed(): String {
      return try {
        if (Build.VERSION.SDK_INT >= 31) {
          val am = getSystemService(Context.ALARM_SERVICE) as android.app.AlarmManager
          if (am.canScheduleExactAlarms()) "1" else "0"
        } else "1"
      } catch (_: Throwable) {
        "0"
      }
    }

    /** 4.4.3：跳系统「闹钟和提醒」特殊权限页（以前错跳成应用详情页） */
    @JavascriptInterface fun openExactAlarmSettings() {
      runOnUiThread {
        val direct = if (Build.VERSION.SDK_INT >= 31) runCatching {
          startActivity(
            Intent(
              Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
              Uri.parse("package:$packageName")
            )
          )
        }.isSuccess else false
        if (!direct) {
          runCatching {
            startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
          }.onFailure {
            Toast.makeText(this@MainActivity, "请到系统设置 → 应用 → 特殊应用权限 → 闹钟和提醒里允许资料哭", Toast.LENGTH_LONG).show()
          }
        }
      }
    }

    /** 4.4.3：通知使用权是否已授予（目前没有通知监听服务，只如实回报系统状态） */
    @JavascriptInterface fun notificationListenerEnabled(): String {
      return try {
        val flat = Settings.Secure.getString(contentResolver, "enabled_notification_listeners") ?: ""
        if (flat.split(":").any { it.startsWith("$packageName/") }) "1" else "0"
      } catch (_: Throwable) {
        "0"
      }
    }

    @JavascriptInterface fun openNotificationListenerSettings() {
      runOnUiThread {
        runCatching { startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) }.onFailure {
          Toast.makeText(this@MainActivity, "请到系统设置 → 通知使用权 里查看", Toast.LENGTH_LONG).show()
        }
      }
    }
  }

  /**
   * 悬浮字幕桥。前端只管调 update(json)，具体怎么画、画在哪由 SubtitleOverlayService 决定。
   * 这里刻意不做任何渲染，也不持有 View——录音过程中页面会被重建，桥跟着 Activity 走，窗口不能跟着走。
   */
  inner class SubtitleBridge {
    @JavascriptInterface fun supported(): String = "1"

    @JavascriptInterface fun canDraw(): String =
      if (SubtitleOverlayService.canDraw(this@MainActivity)) "1" else "0"

    /** 跳「显示在其他应用上层」的系统设置页。国产 ROM 的入口名字不一样，但 Intent 是标准的。 */
    @JavascriptInterface fun requestPermission() {
      runOnUiThread {
        runCatching {
          startActivity(
            Intent(
              Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
              Uri.parse("package:$packageName")
            )
          )
        }.onFailure {
          Toast.makeText(this@MainActivity, "请到系统设置里手动开启「显示在其他应用上层」", Toast.LENGTH_LONG).show()
        }
      }
    }

    /** payload = { state?: {recording, engineReady}, prev?: string, text?: string, done?: boolean } */
    @JavascriptInterface fun update(payload: String) {
      if (!SubtitleOverlayService.canDraw(this@MainActivity)) return
      SubtitleOverlayService.push(this@MainActivity, payload)
    }

    @JavascriptInterface fun close() {
      SubtitleOverlayService.hide(this@MainActivity)
    }
  }

  /** 悬浮字幕的自动翻译配置：存在 SharedPreferences，overlay 服务和设置页共用同一份。 */
  inner class TranslateBridge {
    @JavascriptInterface fun get(): String = TranslatePrefs.asJson(this@MainActivity)

    @JavascriptInterface fun set(json: String): Boolean {
      if (!trustedCaller()) return false
      TranslatePrefs.write(this@MainActivity, json)
      return true
    }
  }

  /**
   * WebView 默认不允许网页拿麦克风：不实现 onPermissionRequest 时 getUserMedia 一定抛
   * NotAllowedError，前端只能统一报「被其他应用占用」——用户看到的假故障就是这么来的。
   * 这里只放行麦克风/摄像头，文件选择统一走下面的 openAnyFileChooser。
   */
  /**
   * WebView 的 <input type="file"> 统一走这里：ACTION_GET_CONTENT + 所有文件，
   * 不再按 accept 过滤。国产 ROM 会按 accept 把「最近」筛成只剩 txt，
   * PDF、图片全看不见；打开所有文件的「最近文件」混排页，文档、PDF、照片都在一屏。
   */
  private fun openAnyFileChooser(callback: ValueCallback<Array<Uri>>?, multiple: Boolean) {
    if (callback == null) return
    val picker = Intent(Intent.ACTION_GET_CONTENT).apply {
      type = "*/*"
      addCategory(Intent.CATEGORY_OPENABLE)
      putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple)
      // 让文件管理器显示「内部存储」入口，能自己翻目录
      putExtra("android.content.extra.SHOW_ADVANCED", true)
    }
    launchActivityForResult(picker) { result ->
      val data = result?.data
      val uris = mutableListOf<Uri>()
      if (result?.resultCode == Activity.RESULT_OK && data != null) {
        data.clipData?.let { clip -> for (index in 0 until clip.itemCount) uris.add(clip.getItemAt(index).uri) }
        data.data?.let { uris.add(it) }
      }
      callback.onReceiveValue(if (uris.isEmpty()) null else uris.toTypedArray())
    }
  }

  private class MicPermissionClient(private val activity: MainActivity, private val delegate: WebChromeClient?) : WebChromeClient() {
    override fun onPermissionRequest(request: PermissionRequest) {
      val allowed = request.resources.filter {
        it == PermissionRequest.RESOURCE_AUDIO_CAPTURE || it == PermissionRequest.RESOURCE_VIDEO_CAPTURE
      }
      if (allowed.isEmpty()) { request.deny(); return }
      // 用户第一次点录音时，先把这次网页权限请求挂起，弹系统麦克风授权；
      // 用户同意后直接在 onRequestPermissionsResult 里 grant 这次请求。
      // 以前是先 deny 再弹系统框，网页已经收到拒绝，用户授权完还得再点一次开始。
      if (PermissionRequest.RESOURCE_AUDIO_CAPTURE in allowed &&
        activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
        activity.pendingMicRequest?.deny()
        activity.pendingMicRequest = request
        activity.ensureMicPermission()
        return
      }
      request.grant(allowed.toTypedArray())
    }
    override fun onShowFileChooser(webView: WebView?, callback: ValueCallback<Array<Uri>>?, params: FileChooserParams?): Boolean {
      activity.openAnyFileChooser(callback, params?.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
      return true
    }
    override fun onConsoleMessage(message: ConsoleMessage?): Boolean =
      if (delegate != null) delegate.onConsoleMessage(message) else super.onConsoleMessage(message)
  }

  private fun ensureMicPermission() {
    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
      requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 4211)
    }
  }

  /**
   * 4.4.24：Android 17（API 37）起访问局域网（同 Wi-Fi 连家里电脑的模型网关 192.168.1.101:7777）
   * 要运行时权限 ACCESS_LOCAL_NETWORK（NEARBY_DEVICES 组）。不给时连接会被系统默默拦到超时，
   * 表现就是「明明连着 Wi-Fi 还走公网隧道」。启动时没给就弹系统授权框。
   */
  private fun ensureLocalNetworkPermission() {
    if (Build.VERSION.SDK_INT < 37) return
    val perm = "android.permission.ACCESS_LOCAL_NETWORK"
    if (checkSelfPermission(perm) == PackageManager.PERMISSION_GRANTED) return
    requestPermissions(arrayOf(perm), 4703)
  }

  override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); setIntent(intent); acceptFiles(intent); openPageFromIntent(intent) }

  /**
   * 悬浮窗/桌面小组件带过来的页面跳转：必须等前端挂载好 window.__zlkOpenPage 并真正返回成功才清空 pending。
   * 旧 bug：900ms 后先把 pending 清空再 evaluate，冷启动前端没就绪时小组件点击直接丢失。
   */
  private fun openPageFromIntent(intent: Intent?) {
    val target = intent?.getStringExtra("zlkOpenPage") ?: return
    pendingOpenPage = target
    val docId = intent.getStringExtra("zlkDocId").orEmpty().trim()
    val pdfPage = intent.getIntExtra("zlkOpenPdfPage", 0)
    val autoRecord = intent.getBooleanExtra("zlkAutoRecord", false)
    pendingOpenExtra = if (docId.isNotEmpty() || pdfPage > 0 || autoRecord) {
      org.json.JSONObject().apply {
        if (docId.isNotEmpty()) put("docId", docId)
        if (pdfPage > 0) put("page", pdfPage)
        if (autoRecord) put("autoRecord", true)
      }.toString()
    } else null
    schedulePendingOpenPageFlush()
  }

  private fun schedulePendingOpenPageFlush() {
    val gen = ++openPageFlushGeneration
    for (delay in longArrayOf(250, 800, 1800, 3500, 6000, 10000)) {
      webViewRef?.postDelayed({
        if (gen == openPageFlushGeneration) flushPendingOpenPage()
      }, delay)
    }
  }

  private fun flushPendingOpenPage() {
    val page = pendingOpenPage ?: return
    val wv = webViewRef ?: return
    val extraLiteral = pendingOpenExtra ?: "null"
    val js = "(function(){try{if(typeof window.__zlkOpenPage!=='function')return '0';var ok=window.__zlkOpenPage(${org.json.JSONObject.quote(page)},$extraLiteral);return ok===false?'0':'1'}catch(e){return '0'}})()"
    wv.evaluateJavascript(js) { result ->
      if (result == "\"1\"" && pendingOpenPage == page) {
        pendingOpenPage = null
        pendingOpenExtra = null
        openPageFlushGeneration++
      }
    }
  }

    override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    webViewRef = webView
    // 冷启动由小组件/悬浮窗拉起时 WebView 刚建好，重试队列确认 __zlkOpenPage 就绪后再投递
    if (pendingOpenPage != null) schedulePendingOpenPageFlush()
    // 一加 / OPPO 的「小布识屏」（传送门）会抢长按：手指按住卡片 300ms 本该弹菜单、
    // 继续按住进拖拽，结果系统先一步把屏幕内容 OCR 出来盖住界面。
    // 把 WebView 自己的长按吃掉并关掉长按震动，能少一大半误触发；
    // 前端的两段长按走 pointer 事件 + 定时器，不依赖系统 longClick，不受影响。
    webView.isLongClickable = false
    webView.setOnLongClickListener { true }
    webView.isHapticFeedbackEnabled = false
    webView.settings.setSupportZoom(false)
    webView.settings.builtInZoomControls = false
    // 悬浮窗被用户✕关掉时，回传 WebView 让前端字幕开关同步复位
    SubtitleOverlayService.jsEvaluator = { js -> webView.post { webView.evaluateJavascript(js, null) } }
    // 覆盖安装后最怕 WebView 还端着旧 index.html；内嵌资源直接禁用缓存，启动即是最新包内容
    webView.settings.cacheMode = WebSettings.LOAD_NO_CACHE
    webView.settings.mediaPlaybackRequiresUserGesture = false
    webView.webChromeClient = MicPermissionClient(this, webView.webChromeClient)
    webView.clearCache(true)
    // 只要包被重新安装过就「清缓存 + 重载」一次。
    // 钥匙必须用 lastUpdateTime 而不是 versionName：同版本号重打包（开发期天天发生）
    // versionName 不变，旧逻辑就跳过 reload，首次加载抢在 LOAD_NO_CACHE 生效前读了旧缓存，
    // 于是新包永远显示旧前端 —— 2026-12-06 白屏事故就是这么来的。
    val installStamp = packageManager.getPackageInfo(packageName, 0).lastUpdateTime
    val prefs = getSharedPreferences("ziliaoku", MODE_PRIVATE)
    if (prefs.getLong("seenInstall", 0L) != installStamp) {
      prefs.edit().putLong("seenInstall", installStamp).apply()
      webView.postDelayed({
        webView.clearCache(true)
        webView.reload()
      }, 150)
    }
    webView.addJavascriptInterface(BuildBridge(), "BuildInfo")
    // 空壳：模型不再打进 APK，首次进录音页由 JS 调 LocalAsr.downloadModel 下载到 filesDir。
    // 桥永远挂上，isAvailable 只表示模型是否已就绪。
    val local = LocalAsr(this) { webViewRef }
    localAsr = local
    webView.addJavascriptInterface(local.Bridge(), "NativeAsr")
    // 4.4.4：App 内悬浮球输入框长按说话（系统语音识别短句听写）
    val dict = DictationBridge(this) { webViewRef }
    dictation = dict
    webView.addJavascriptInterface(dict.Bridge(), "ZlkDictation")
    // 离线中文 OCR：图片/扫描件 PDF 出卷用，ML Kit bundled 模型无需额外下载。
    val ocr = LocalOcr()
    localOcr = ocr
    webView.addJavascriptInterface(ocr.Bridge(), "ZlkOcr")
    // 说话人分离：录音结束后单独跑，不参与实时识别。模型不打进包，支持后续下载到 filesDir/diar；
    // 桥无条件挂载（否则模型未下载时前端调不到 downloadModel 桥）。
    val diarizer = SpeakerDiarizer(this) { webViewRef }
    speakerDiarizer = diarizer
    webView.addJavascriptInterface(diarizer.Bridge(), "NativeDiarization")
    // 桌面小组件桥（3.0）与 Agent 本地通知：所有调用过 trustedCaller()
    webView.addJavascriptInterface(com.ziliaoku.app.widget.WidgetBridge(this) { trustedCaller() }, "ZlkWidget")
    // 4.0 后台主动提醒桥（AlarmManager 周期唤醒，杀后台也能弹本地通知）
    webView.addJavascriptInterface(com.ziliaoku.app.proactive.ProactiveBridge(this) { trustedCaller() }, "ZlkProactive")
    // 系统栏高度交给前端做布局（CSS 变量 --safe-top），避免 WebView padding 与 fixed 元素互相打架
    val rootView = findViewById<android.view.View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(rootView) { _, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
      val topDp = (bars.top / resources.displayMetrics.density).toInt()
      val bottomDp = (bars.bottom / resources.displayMetrics.density).toInt()
      webView.post { webView.evaluateJavascript("window.__safeInsets && window.__safeInsets($topDp, $bottomDp)", null) }
      insets
    }
    ViewCompat.requestApplyInsets(rootView)
    webView.addJavascriptInterface(ImportBridge(), "LibraryImport")
    webView.addJavascriptInterface(ClipboardBridge(), "ZlkClipboard")
    webView.addJavascriptInterface(ThemeBridge(), "ZlkTheme")
    webView.addJavascriptInterface(ShareBridge(), "ZlkShare")
    // 网盘 / 教学视频：用系统浏览器打开，不在 App 内换页
    webView.addJavascriptInterface(OpenLinkBridge(), "ZlkOpenLink")
    // 取件码快捷入口：只按包名拉起对应快递 App，不读短信/通知/剪贴板
    webView.addJavascriptInterface(PickupBridge(), "ZlkPickup")
    // 诊断日志：闪退堆栈 + 系统异常退出记录，全部留在手机本地，用户自己看/导出
    Diagnostics.install(applicationContext)
    webView.addJavascriptInterface(Diagnostics(this).Bridge(), "ZlkDiagnostics")
    webView.addJavascriptInterface(NetBridge(webView), "ZlkNet")
    webView.addJavascriptInterface(FilesBridge(), "LocalFiles")
    // 应用内更新：下载 APK + 系统安装器；检查更新走 GitHub Release API
    webView.addJavascriptInterface(UpdateManager(this) { trustedCaller() }.Bridge(), "ZlkUpdate")
    // 悬浮字幕：WebView 里的 DOM 出不了自己的窗口，必须由原生服务往系统层画
    webView.addJavascriptInterface(SubtitleBridge(), "ZlkSubtitle")
    webView.addJavascriptInterface(TranslateBridge(), "ZlkTranslate")
    webView.addJavascriptInterface(AiBridge(this, webView) { trustedCaller() }, "ZlkAi")
    // 4.0 悬浮球 Agent：系统悬浮窗权限 / 启停 / 皮肤 / 状态 / 转回完整 Agent 的待办原话
    webView.addJavascriptInterface(com.ziliaoku.app.floating.FloatingBallBridge(this) { trustedCaller() }, "ZlkFloatBall")
    // 4.2 手机操控 P0：无障碍读屏 + 手势（window.ZlkPhone）
    webView.addJavascriptInterface(com.ziliaoku.app.phone.PhoneA11yBridge(this) { trustedCaller() }, "ZlkPhone")
    // 后台运行：录音锁屏不断，靠电池优化白名单 + 通知放行
    webView.addJavascriptInterface(PowerBridge(), "ZlkPower")
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        webView.evaluateJavascript("window.libraryBack ? window.libraryBack() : true") { handled ->
          if (handled == "true") { lastBack = 0L; return@evaluateJavascript }
          val now = SystemClock.elapsedRealtime()
          if (lastBack != 0L && now - lastBack < 1800) finish()
          else { lastBack = now; Toast.makeText(this@MainActivity, "再返回一次退出", Toast.LENGTH_SHORT).show() }
        }
      }
    })
  }
  override fun onCreate(savedInstanceState: Bundle?) {
    Diagnostics.install(applicationContext)
    enableEdgeToEdge()
    // 方向交给用户自己的系统设置：FULL_USER = 跟随系统自动旋转开关，
    // 用户锁竖屏就竖屏，用户开自动旋转就横竖都能看。App 不替用户做决定。
    // （原来钉 PORTRAIT，导致横屏阅读、双页对开这些功能在手机上根本用不了。）
    requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_FULL_USER
    // 打不开的白屏只能靠 DevTools 看；release 里不再开启远程调试，
    // 仅 debug 构建保留这条排障通道。
    android.webkit.WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
    bustWebViewCacheOnUpdate()
    super.onCreate(savedInstanceState)
    ensureLocalNetworkPermission()
    com.ziliaoku.app.floating.FloatingBallService.setAppForeground(true)
    acceptFiles(intent)
    openPageFromIntent(intent)
  }

  /**
   * 升级 / 重装后清掉 WebView 的 HTTP 缓存。
   * 2026-12-06 白屏事故根因之一：旧 index.html 命中缓存，新包里的新前端永远加载不出来，
   * 而前端那套「版本号不一致才清缓存」在同版本重打包时根本不会触发。
   * 这里用 lastUpdateTime 当钥匙：只要包被重新安装过就清一次，只删缓存目录，
   * 不碰 localStorage / IndexedDB / 数据库 / 资料文件。
   */
  private fun bustWebViewCacheOnUpdate() {
    runCatching {
      val prefs = getSharedPreferences("zlk-webview", MODE_PRIVATE)
      val stamp = packageManager.getPackageInfo(packageName, 0).lastUpdateTime
      if (prefs.getLong("lastUpdate", 0L) == stamp) return
      prefs.edit().putLong("lastUpdate", stamp).apply()
      cacheDir.deleteRecursively()
      val webViewDir = java.io.File(applicationInfo.dataDir, "app_webview")
      java.io.File(webViewDir, "Cache").deleteRecursively()
      java.io.File(webViewDir, "Code Cache").deleteRecursively()
      java.io.File(webViewDir, "GPUCache").deleteRecursively()
    }
  }

  /** 从别的应用切回来时 ROM 会重置方向请求；重新交还给用户的系统设置，不强制任何方向。 */
  override fun onResume() {
    super.onResume()
    com.ziliaoku.app.floating.FloatingBallService.setAppForeground(true)
    val floatPrefs = getSharedPreferences(com.ziliaoku.app.floating.FloatingBallService.PREFS, MODE_PRIVATE)
    if (floatPrefs.getBoolean("enabled", true) &&
      com.ziliaoku.app.floating.FloatingBallService.capsuleMode(floatPrefs) != "off" &&
      Settings.canDrawOverlays(this)
    ) {
      com.ziliaoku.app.floating.FloatingBallService.start(
        this,
        floatPrefs.getString("style", com.ziliaoku.app.floating.FloatingBallLogic.STYLE_MIKA)
          ?: com.ziliaoku.app.floating.FloatingBallLogic.STYLE_MIKA,
      )
    }
    if (requestedOrientation != android.content.pm.ActivityInfo.SCREEN_ORIENTATION_FULL_USER) {
      requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_FULL_USER
    }
    // 从系统电池白名单/通知设置页返回时也刷新前端权限徽标（不仅限于运行时权限弹窗回调）
    webViewRef?.postDelayed({
      webViewRef?.evaluateJavascript("window.__zlkPowerChanged && window.__zlkPowerChanged()", null)
    }, 500)
  }

  override fun onPause() {
    com.ziliaoku.app.floating.FloatingBallService.setAppForeground(false)
    super.onPause()
  }

  override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<String>, grantResults: IntArray) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    nativeAsr?.onPermissionResult(requestCode, grantResults)
    localAsr?.onPermissionResult(requestCode, grantResults)
    if (requestCode == 4701 || requestCode == 4702) {
      webViewRef?.post {
        webViewRef?.evaluateJavascript("window.__zlkPowerChanged && window.__zlkPowerChanged()", null)
      }
    }
    if (requestCode == 4211) {
      val request = pendingMicRequest
      pendingMicRequest = null
      if (request != null) {
        if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
        else request.deny()
      }
    }
  }

  /** MediaProjection 的授权结果从这里回到 LocalAsr（内录）。 */
  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    super.onActivityResult(requestCode, resultCode, data)
    localAsr?.onProjectionResult(requestCode, resultCode, data)
  }

  override fun onDestroy() {
    dictation?.release()
    dictation = null
    nativeAsr?.release()
    nativeAsr = null
    localAsr?.release()
    localAsr = null
    localOcr?.release()
    localOcr = null
    speakerDiarizer?.release()
    speakerDiarizer = null
    webViewRef = null
    super.onDestroy()
  }
}



