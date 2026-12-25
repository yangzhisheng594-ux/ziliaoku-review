use tauri::Manager;
#[cfg(target_os = "windows")]
use tauri_plugin_shell::process::CommandChild;

#[cfg(target_os = "windows")]
struct AsrChild(std::sync::Mutex<Option<CommandChild>>);
#[cfg(target_os = "windows")]
struct OcrChild(std::sync::Mutex<Option<CommandChild>>);

/// 两个本机引擎的端口：雨课堂连接器 / 本地语音引擎
#[cfg(target_os = "windows")]
const YUKETANG_PORT: u16 = 39742;
#[cfg(target_os = "windows")]
const ASR_PORT: u16 = 39743;
#[cfg(target_os = "windows")]
const OCR_PORT: u16 = 18766;

/// Windows 下两个 sidecar 的启动、清场与退出。
///
/// 背景：两个引擎都是 PyInstaller 单文件，运行时是「引导进程 + 真正干活的子进程」两层。
/// 以前只 kill 直接子进程：主程序正常退出时可能留下引导进程，主程序被强制结束/崩溃时两层都留下。
/// 残留的旧引擎一直占着端口，新版本引擎因端口冲突起不来，
/// 结果就是「代码修了，前端却一直在跟上一版的旧进程说话」。
#[cfg(target_os = "windows")]
mod sidecars {
    use std::ffi::c_void;
    use std::io::{Read, Write};
    use std::net::{TcpStream, ToSocketAddrs};
    use std::process::{Command, Stdio};
    use std::time::Duration;
    use tauri::Manager;
    use tauri_plugin_shell::process::CommandChild;

    /// CREATE_NO_WINDOW：图形程序里调命令行工具不要闪黑框
    const NO_WINDOW: u32 = 0x0800_0000;

    /// 本机回环上连一个没人监听的端口，Windows 要 2 秒多才回「拒绝」，所以只等 250ms：
    /// 有人监听时 1ms 内就连上，等不到就当没人。
    pub fn connect(port: u16) -> Option<TcpStream> {
        let address = format!("127.0.0.1:{port}").to_socket_addrs().ok()?.next()?;
        TcpStream::connect_timeout(&address, Duration::from_millis(250)).ok()
    }

    /// 向本机引擎发一个极小的 HTTP 请求，返回响应正文。连不上返回 None。
    fn http(port: u16, method: &str, path: &str) -> Option<String> {
        let mut stream = connect(port)?;
        stream.set_read_timeout(Some(Duration::from_millis(1500))).ok()?;
        stream.set_write_timeout(Some(Duration::from_millis(800))).ok()?;
        let request = format!(
            "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"
        );
        stream.write_all(request.as_bytes()).ok()?;
        let mut raw = Vec::new();
        stream.read_to_end(&mut raw).ok()?;
        let text = String::from_utf8_lossy(&raw).to_string();
        Some(match text.find("\r\n\r\n") {
            Some(index) => text[index + 4..].to_string(),
            None => text,
        })
    }

    /// 从一行 JSON 里取一个整数字段（引擎的状态接口都是扁平的小对象，不值得引入解析库）
    fn json_u32(text: &str, key: &str) -> Option<u32> {
        let start = text.find(&format!("\"{key}\""))? + key.len() + 2;
        let rest = text[start..].trim_start().strip_prefix(':')?.trim_start();
        rest.chars().take_while(char::is_ascii_digit).collect::<String>().parse().ok()
    }

    fn process_alive(pid: u32) -> bool {
        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn OpenProcess(access: u32, inherit: i32, pid: u32) -> *mut c_void;
            fn GetExitCodeProcess(handle: *mut c_void, code: *mut u32) -> i32;
            fn CloseHandle(handle: *mut c_void) -> i32;
        }
        const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
        const STILL_ACTIVE: u32 = 259;
        // SAFETY: 只查询这个进程的退出码，句柄用完即关
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if handle.is_null() {
                return false;
            }
            let mut code: u32 = 0;
            let ok = GetExitCodeProcess(handle, &mut code) != 0;
            CloseHandle(handle);
            ok && code == STILL_ACTIVE
        }
    }

    fn hidden(command: &mut Command) -> &mut Command {
        use std::os::windows::process::CommandExt;
        command
            .creation_flags(NO_WINDOW)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
    }

    /// 连同子进程一起结束（PyInstaller 的引导进程下面还有真正干活的那个）
    pub fn kill_tree(pid: u32) {
        let mut command = Command::new("taskkill");
        let _ = hidden(&mut command)
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .status();
    }

    fn kill_by_name(names: &[&str]) {
        for name in names {
            let mut command = Command::new("taskkill");
            let _ = hidden(&mut command).args(["/F", "/T", "/IM", name]).status();
        }
    }

    /// 启动新引擎之前先清场：端口上如果已经坐着一份引擎，只可能是上一次没退干净的。
    ///
    /// - 带实例号、而且它的主程序还活着：那是另一个正在运行的应用实例的引擎，不动它。
    /// - 带实例号但主程序已经没了：孤儿，按进程号连树结束。
    /// - 不带实例号：更早的版本（没有自退逻辑），按映像名结束。
    fn clear_stale(port: u16, status_path: &str, legacy_names: &[&str]) {
        let Some(body) = http(port, "GET", status_path) else {
            return;
        };
        if !body.contains("\"instance\"") {
            eprintln!("[sidecar] 端口 {port} 上有不带实例号的旧引擎，按映像名结束");
            kill_by_name(legacy_names);
        } else {
            let owner = json_u32(&body, "owner").unwrap_or(0);
            if owner != 0 && process_alive(owner) {
                eprintln!("[sidecar] 端口 {port} 上的引擎属于另一个还在运行的主程序（pid {owner}），保留");
                return;
            }
            if let Some(pid) = json_u32(&body, "pid") {
                eprintln!("[sidecar] 端口 {port} 上的引擎是残留实例（主程序已退出），结束 pid {pid}");
                kill_tree(pid);
            } else {
                kill_by_name(legacy_names);
            }
        }
        // 等端口真正放开，最多 2 秒；没放开也不拦，新引擎会自己报端口冲突
        let deadline = std::time::Instant::now() + Duration::from_secs(2);
        while connect(port).is_some() && std::time::Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(100));
        }
    }

    pub fn instance_id() -> String {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|value| value.subsec_nanos())
            .unwrap_or(0);
        format!("{}-{}", std::process::id(), nanos)
    }

    pub fn package_installed(app: &tauri::AppHandle, name: &str) -> bool {
        app.path()
            .app_local_data_dir()
            .ok()
            .map(|dir| dir.join("packages").join(format!("{name}.exe")))
            .is_some_and(|path| path.exists())
    }

    pub fn spawn(
        app: &tauri::AppHandle,
        name: &str,
        args: &[&str],
        port: u16,
        status_path: &str,
        legacy_names: &[&str],
        instance: &str,
    ) -> Result<CommandChild, tauri_plugin_shell::Error> {
        use tauri_plugin_shell::ShellExt;
        clear_stale(port, status_path, legacy_names);
        // 优先跑按需下载到 AppLocalData/packages 的引擎；没有才回退到安装包内置的 sidecar
        let downloaded = app
            .path()
            .app_local_data_dir()
            .ok()
            .map(|dir| dir.join("packages").join(format!("{name}.exe")))
            .filter(|path| path.exists());
        let mut command = match downloaded {
            Some(path) => app.shell().command(path.to_string_lossy().to_string()),
            None => app.shell().sidecar(name)?,
        };
        for arg in args {
            command = command.arg(arg.to_string());
        }
        let (mut events, child) = command
            .env("ZILIAOKU_PARENT_PID", std::process::id().to_string())
            .env("ZILIAOKU_INSTANCE", instance)
            .spawn()?;
        // 引擎的输出管道必须有人收，否则写满以后引擎会卡住
        tauri::async_runtime::spawn(async move {
            while events.recv().await.is_some() {}
        });
        Ok(child)
    }

    /// 结束引擎：先连树杀（引导进程 + 干活的子进程），再收掉我们手里那个句柄。
    pub fn stop(child: CommandChild) {
        kill_tree(child.pid());
        let _ = child.kill();
    }
}

#[cfg(target_os = "windows")]
struct ConnectorChild(std::sync::Mutex<Option<CommandChild>>);

/// Windows 桌面版：启动两个本机引擎（清场 → 拉起），失败不拖垮主应用。
/// 放在后台线程里做：清场要探测端口，不该让窗口等。
#[cfg(target_os = "windows")]
fn start_sidecars(app: tauri::AppHandle) {
    let instance = sidecars::instance_id();

    match sidecars::spawn(
        &app,
        "yuketang-connector",
        &["serve"],
        YUKETANG_PORT,
        "/status",
        &["yuketang-connector.exe", "yuketang-connector-x86_64-pc-windows-msvc.exe"],
        &instance,
    ) {
        Ok(child) => { app.manage(ConnectorChild(std::sync::Mutex::new(Some(child)))); }
        Err(error) => eprintln!("[yuketang-connector] 启动失败：{error}"),
    }

    // 本地语音引擎 sidecar：失败不影响主应用（前端会显示「引擎未就绪」）
    if sidecars::package_installed(&app, "asr-connector") {
        match sidecars::spawn(
            &app,
            "asr-connector",
            &[],
            ASR_PORT,
            "/health",
            &["asr-connector.exe", "asr-connector-x86_64-pc-windows-msvc.exe"],
            &instance,
        ) {
            Ok(child) => { app.manage(AsrChild(std::sync::Mutex::new(Some(child)))); }
            Err(error) => eprintln!("[asr-connector] 启动失败：{error}"),
        }
    }

    // OCR 包按需下载，只有装过才拉起来；端口固定 18766
    if sidecars::package_installed(&app, "ocr-connector") {
        match sidecars::spawn(
            &app,
            "ocr-connector",
            &[],
            OCR_PORT,
            "/health",
            &["ocr-connector.exe"],
            &instance,
        ) {
            Ok(child) => { app.manage(OcrChild(std::sync::Mutex::new(Some(child)))); }
            Err(error) => eprintln!("[ocr-connector] 启动失败：{error}"),
        }
    }
}

#[tauri::command]
fn rain_import_supported() -> bool {
  cfg!(target_os = "windows")
}

/// 引擎到底活着没有：探一次端口，别让前端把「平台支持」当成「能连上」。
#[cfg(target_os = "windows")]
#[tauri::command]
fn rain_connector_alive() -> bool {
  sidecars::connect(YUKETANG_PORT).is_some()
}

#[cfg(not(target_os = "windows"))]
#[tauri::command]
fn rain_connector_alive() -> bool {
  false
}

/// 引擎死了就地重拉一份，不要求用户重启整个应用。放后台线程，理由同 rain_asr_restart。
#[cfg(target_os = "windows")]
#[tauri::command]
async fn rain_connector_restart(app: tauri::AppHandle) -> Result<bool, String> {
  tauri::async_runtime::spawn_blocking(move || {
    // 启动时引擎没拉起来（缺二进制/端口占用）就不会 manage 这个状态；
    // 以前直接用 app.state::<ConnectorChild>()，Tauri v2 在状态缺失时会 panic。
    if let Some(state) = app.try_state::<ConnectorChild>() {
      let mut slot = state.0.lock().map_err(|_| "引擎状态锁不可用".to_string())?;
      if let Some(child) = slot.take() {
        sidecars::stop(child);
      }
    }
    let instance = sidecars::instance_id();
    match sidecars::spawn(
      &app,
      "yuketang-connector",
      &["serve"],
      YUKETANG_PORT,
      "/status",
      &["yuketang-connector.exe", "yuketang-connector-x86_64-pc-windows-msvc.exe"],
      &instance,
    ) {
      Ok(child) => {
        if let Some(state) = app.try_state::<ConnectorChild>() {
          if let Ok(mut slot) = state.0.lock() {
            *slot = Some(child);
          }
        } else {
          app.manage(ConnectorChild(std::sync::Mutex::new(Some(child))));
        }
        Ok(true)
      }
      Err(error) => {
        eprintln!("[yuketang-connector] 重启失败：{error}");
        Ok(false)
      }
    }
  })
  .await
  .map_err(|error| error.to_string())?
}

#[cfg(not(target_os = "windows"))]
#[tauri::command]
fn rain_connector_restart(_app: tauri::AppHandle) -> Result<bool, String> {
  Ok(false)
}

/// 语音包下载完立即换新引擎，用户不用重开资料哭。
/// 清场要探端口（最多两秒多）还要 taskkill，放在主线程会让进度条卡在 99% 时整个界面冻住，所以丢到后台线程。
#[cfg(target_os = "windows")]
#[tauri::command]
async fn rain_asr_restart(app: tauri::AppHandle) -> Result<bool, String> {
  tauri::async_runtime::spawn_blocking(move || {
    if let Some(state) = app.try_state::<AsrChild>() {
      let mut slot = state.0.lock().map_err(|_| "语音引擎状态锁不可用".to_string())?;
      if let Some(child) = slot.take() {
        sidecars::stop(child);
      }
    }
    let instance = sidecars::instance_id();
    match sidecars::spawn(
      &app,
      "asr-connector",
      &[],
      ASR_PORT,
      "/health",
      &["asr-connector.exe", "asr-connector-x86_64-pc-windows-msvc.exe"],
      &instance,
    ) {
      Ok(child) => {
        if let Some(state) = app.try_state::<AsrChild>() {
          if let Ok(mut slot) = state.0.lock() {
            *slot = Some(child);
          }
        } else {
          app.manage(AsrChild(std::sync::Mutex::new(Some(child))));
        }
        Ok(true)
      }
      Err(error) => {
        eprintln!("[asr-connector] 重启失败：{error}");
        Ok(false)
      }
    }
  })
  .await
  .map_err(|error| error.to_string())?
}

#[cfg(not(target_os = "windows"))]
#[tauri::command]
fn rain_asr_restart(_app: tauri::AppHandle) -> Result<bool, String> {
  Ok(false)
}

/// OCR 包下载完立即拉起；端口 18766，前端图片转文字直接连。放后台线程，理由同 rain_asr_restart。
#[cfg(target_os = "windows")]
#[tauri::command]
async fn rain_ocr_restart(app: tauri::AppHandle) -> Result<bool, String> {
  tauri::async_runtime::spawn_blocking(move || {
    if let Some(state) = app.try_state::<OcrChild>() {
      let mut slot = state.0.lock().map_err(|_| "OCR 引擎状态锁不可用".to_string())?;
      if let Some(child) = slot.take() {
        sidecars::stop(child);
      }
    }
    let instance = sidecars::instance_id();
    match sidecars::spawn(
      &app,
      "ocr-connector",
      &[],
      OCR_PORT,
      "/health",
      &["ocr-connector.exe"],
      &instance,
    ) {
      Ok(child) => {
        if let Some(state) = app.try_state::<OcrChild>() {
          if let Ok(mut slot) = state.0.lock() {
            *slot = Some(child);
          }
        } else {
          app.manage(OcrChild(std::sync::Mutex::new(Some(child))));
        }
        Ok(true)
      }
      Err(error) => {
        eprintln!("[ocr-connector] 重启失败：{error}");
        Ok(false)
      }
    }
  })
  .await
  .map_err(|error| error.to_string())?
}

#[cfg(not(target_os = "windows"))]
#[tauri::command]
fn rain_ocr_restart(_app: tauri::AppHandle) -> Result<bool, String> {
  Ok(false)
}

/// 当前在跑的那个下载：同一时间只允许一个包下载，否则两个 curl 会往同一个 .part 里写。
#[cfg(target_os = "windows")]
struct DownloadJob { pid: u32, cancelled: bool }

#[cfg(target_os = "windows")]
static DOWNLOAD_JOB: std::sync::OnceLock<std::sync::Mutex<Option<DownloadJob>>> = std::sync::OnceLock::new();

#[cfg(target_os = "windows")]
fn download_job() -> &'static std::sync::Mutex<Option<DownloadJob>> {
  DOWNLOAD_JOB.get_or_init(|| std::sync::Mutex::new(None))
}

#[cfg(target_os = "windows")]
struct DownloadGuard;

#[cfg(target_os = "windows")]
impl Drop for DownloadGuard {
  fn drop(&mut self) {
    *download_job().lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = None;
  }
}

/// 用户点了取消：结束 curl。已下载的 .part 保留，下次点下载接着传。
#[cfg(target_os = "windows")]
#[tauri::command]
fn rain_cancel_download() -> bool {
  let mut slot = download_job().lock().unwrap_or_else(|poisoned| poisoned.into_inner());
  match slot.as_mut() {
    Some(job) => {
      job.cancelled = true;
      sidecars::kill_tree(job.pid);
      true
    }
    None => false,
  }
}

#[cfg(not(target_os = "windows"))]
#[tauri::command]
fn rain_cancel_download() -> bool { false }

/// 桌面端按需包下载：走系统 curl，绕开 WebView 的 CORS。
/// GitHub release 资产不返回 Access-Control-Allow-Origin，前端 fetch 必失败；
/// curl 从系统层下载，支持多源、断点续传，前端轮询 `.part` 大小显示进度。
#[cfg(target_os = "windows")]
#[tauri::command]
async fn rain_download_package(app: tauri::AppHandle, key: String, urls: Vec<String>, size: u64) -> Result<bool, String> {
  #[cfg(target_os = "windows")]
  {
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};
    const NO_WINDOW: u32 = 0x0800_0000;
    let name = match key.as_str() {
      "asr" => "asr-connector.exe",
      "ocr" => "ocr-connector.exe",
      _ => return Err("未知包".to_string()),
    };
    {
      let mut slot = download_job().lock().unwrap_or_else(|poisoned| poisoned.into_inner());
      if slot.is_some() { return Err("已有下载正在进行".to_string()); }
      *slot = Some(DownloadJob { pid: 0, cancelled: false });
    }
    let _guard = DownloadGuard;
    let dir = app.path().app_local_data_dir().map_err(|error| error.to_string())?.join("packages");
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let target = dir.join(name);
    let part = dir.join(format!("{name}.part"));
    let part_size = std::fs::metadata(&part).map(|meta| meta.len()).unwrap_or(0);
    if size > 0 && part_size == size {
      std::fs::rename(&part, &target).map_err(|error| error.to_string())?;
      return Ok(true);
    }
    if part_size > size { let _ = std::fs::remove_file(&part); }
    let mut last_error = String::new();
    for url in urls {
      // 清单里可能同时有 https 源和自建 http 源，都允许；其它协议一律不跑
      if !(url.starts_with("https://") || url.starts_with("http://")) {
        last_error = format!("不支持的下载地址：{url}");
        continue;
      }
      let before = std::fs::metadata(&part).map(|meta| meta.len()).unwrap_or(0);
      let mut command = Command::new("curl.exe");
      command
        .args(["-L", "--fail", "--retry", "2", "--retry-delay", "2", "--connect-timeout", "20", "--speed-limit", "1024", "--speed-time", "30", "-C", "-", "-o"])
        .arg(part.to_string_lossy().to_string())
        .arg(&url)
        .creation_flags(NO_WINDOW)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
      let mut child = command.spawn().map_err(|error| format!("启动下载失败：{error}"))?;
      {
        let mut slot = download_job().lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(job) = slot.as_mut() { job.pid = child.id(); }
      }
      let status = tauri::async_runtime::spawn_blocking(move || child.wait())
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())?;
      let cancelled = download_job().lock().unwrap_or_else(|poisoned| poisoned.into_inner()).as_ref().is_some_and(|job| job.cancelled);
      if cancelled { return Err("已取消下载".to_string()); }
      let downloaded = std::fs::metadata(&part).map(|meta| meta.len()).unwrap_or(0);
      if status.success() {
        if size == 0 || downloaded == size {
          std::fs::rename(&part, &target).map_err(|error| format!("落位失败：{error}"))?;
          return Ok(true);
        }
        last_error = format!("文件不完整（{downloaded}/{size} 字节）");
        continue;
      }
      last_error = format!("下载中断（curl {}，已下 {downloaded} 字节）", status.code().unwrap_or(-1));
      // 带着旧 .part 续传却一个字节都没前进：这个源多半不支持断点，删掉 .part 让下一个源从头来
      if before > 0 && downloaded <= before { let _ = std::fs::remove_file(&part); }
    }
    if last_error.is_empty() { last_error = "所有下载源都失败了".to_string(); }
    Err(last_error)
  }
  #[cfg(not(target_os = "windows"))]
  {
    let _ = (app, key, urls, size);
    Err("只有 Windows 需要按需包".to_string())
  }
}

#[cfg(not(target_os = "windows"))]
#[tauri::command]
async fn rain_download_package(_app: tauri::AppHandle, _key: String, _urls: Vec<String>, _size: u64) -> Result<bool, String> {
  Err("只有 Windows 需要按需包".to_string())
}

/// 悬浮字幕窗口：录音所有平台共用同一套前端界面，桌面上用一个独立的无边框置顶窗口承载。
///
/// 几个容易踩的点：
/// - 只 show 不重设置顶，会被其他置顶窗口（PPT 放映、播放器）盖住；
/// - 隐藏而不是 close，重建 WebView 要几百毫秒，录音中途重建会丢一段字幕；
/// - 首次显示时自己定位到主屏顶部居中，否则默认坐标可能落在屏幕外。
///
/// 只在桌面存在：安卓的 set_always_on_top / primary_monitor 都没有对应实现，
/// 手机端由原生 SubtitleOverlayService 走 WindowManager，不经过这里。
#[cfg(desktop)]
#[tauri::command]
fn subtitle_window(app: tauri::AppHandle, show: bool) -> Result<bool, String> {
  let window = app
    .get_webview_window("subtitle")
    .ok_or_else(|| "悬浮字幕窗口不存在".to_string())?;
  if show {
    window.set_always_on_top(true).map_err(|error| error.to_string())?;
    if !window.is_visible().unwrap_or(false) {
      // 只在第一次显示时归位，之后用户拖到哪就是哪
      if let Ok(Some(monitor)) = window.primary_monitor() {
        let size = monitor.size();
        let scale = monitor.scale_factor();
        let width = 760.0_f64;
        let x = (size.width as f64 / scale - width) / 2.0;
        let y = 72.0;
        let _ = window.set_position(tauri::LogicalPosition::new(x.max(0.0), y));
      }
    }
    window.show().map_err(|error| error.to_string())?;
  } else {
    window.hide().map_err(|error| error.to_string())?;
  }
  Ok(show)
}

#[cfg(not(desktop))]
#[tauri::command]
fn subtitle_window(_app: tauri::AppHandle, _show: bool) -> Result<bool, String> {
  Ok(false)
}

/// 悬浮字幕窗口是否已经显示：前端刷新时用它恢复开关状态。
#[cfg(desktop)]
#[tauri::command]
fn subtitle_visible(app: tauri::AppHandle) -> bool {
  app.get_webview_window("subtitle")
    .and_then(|window| window.is_visible().ok())
    .unwrap_or(false)
}

#[cfg(not(desktop))]
#[tauri::command]
fn subtitle_visible(_app: tauri::AppHandle) -> bool {
  false
}

/// 4.0 悬浮球 Agent：Mika 式独立双窗口。
/// 48×48 球窗只负责拖动（内画 40dp 白球 + 30dp 书页 logo）；322×520 对话卡是另一个透明置顶窗口，可拖左上角自由缩放。
/// 展开时不再拉伸透明 WebView，避免 Windows 缩放后顶部被重绘裁掉。
#[cfg(desktop)]
fn floatpanel_position_next_to_ball(ball: &tauri::WebviewWindow, panel: &tauri::WebviewWindow) -> Result<(), String> {
  use tauri::PhysicalPosition;
  let pos = ball.outer_position().map_err(|error| error.to_string())?;
  let ball_size = ball.outer_size().map_err(|error| error.to_string())?;
  let panel_size = panel.outer_size().map_err(|error| error.to_string())?;
  let mut x = pos.x + ball_size.width as i32 - panel_size.width as i32;
  let mut y = pos.y + ball_size.height as i32 - panel_size.height as i32;
  let monitor = ball.current_monitor().ok().flatten().or_else(|| ball.primary_monitor().ok().flatten());
  if let Some(monitor) = monitor {
    let mpos = monitor.position();
    let msize = monitor.size();
    let min_x = mpos.x + 4;
    let min_y = mpos.y + 4;
    let max_x = (mpos.x + msize.width as i32 - panel_size.width as i32 - 4).max(min_x);
    let max_y = (mpos.y + msize.height as i32 - panel_size.height as i32 - 4).max(min_y);
    x = x.min(max_x).max(min_x);
    y = y.min(max_y).max(min_y);
  }
  panel
    .set_position(PhysicalPosition::new(x, y))
    .map_err(|error| error.to_string())?;
  Ok(())
}

#[cfg(desktop)]
#[tauri::command]
fn floatball_window(app: tauri::AppHandle, show: bool) -> Result<bool, String> {
  use tauri::PhysicalPosition;
  let window = app
    .get_webview_window("floatball")
    .ok_or_else(|| "悬浮球窗口不存在".to_string())?;
  let panel = app.get_webview_window("floatpanel");
  if show {
    let _ = window.set_decorations(false);
    if let Some(panel) = panel { let _ = panel.hide(); }
    window.set_always_on_top(true).map_err(|error| error.to_string())?;
    if !window.is_visible().unwrap_or(false) {
      // 只在第一次显示时放到主屏右下角（避开任务栏），之后用户拖到哪就停在哪
      if let Ok(Some(monitor)) = window.primary_monitor() {
        let size = monitor.size();
        let scale = monitor.scale_factor();
        let mpos = monitor.position();
        let x = mpos.x as f64 + (size.width as f64 - (48.0 + 24.0) * scale).max(0.0);
        let y = mpos.y as f64 + (size.height as f64 - (48.0 + 76.0) * scale).max(0.0);
        let _ = window.set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32));
      }
    }
    window.show().map_err(|error| error.to_string())?;
  } else {
    if let Some(panel) = panel { let _ = panel.hide(); }
    window.hide().map_err(|error| error.to_string())?;
  }
  Ok(show)
}

#[cfg(desktop)]
#[tauri::command]
fn floatball_resize_panel(app: tauri::AppHandle, width: f64, height: f64) -> Result<bool, String> {
  use tauri::{LogicalSize, PhysicalPosition};
  let panel = app
    .get_webview_window("floatpanel")
    .ok_or_else(|| "悬浮球对话窗口不存在".to_string())?;
  let w = width.clamp(280.0, 640.0);
  let h = height.clamp(320.0, 820.0);
  let old_pos = panel.outer_position().map_err(|error| error.to_string())?;
  let old_size = panel.outer_size().map_err(|error| error.to_string())?;
  panel
    .set_size(LogicalSize::new(w, h))
    .map_err(|error| error.to_string())?;
  let new_size = panel.outer_size().map_err(|error| error.to_string())?;
  let mut x = old_pos.x + old_size.width as i32 - new_size.width as i32;
  let mut y = old_pos.y + old_size.height as i32 - new_size.height as i32;
  let monitor = panel.current_monitor().ok().flatten().or_else(|| panel.primary_monitor().ok().flatten());
  if let Some(monitor) = monitor {
    let mpos = monitor.position();
    let msize = monitor.size();
    let min_x = mpos.x + 4;
    let min_y = mpos.y + 4;
    let max_x = (mpos.x + msize.width as i32 - new_size.width as i32 - 4).max(min_x);
    let max_y = (mpos.y + msize.height as i32 - new_size.height as i32 - 4).max(min_y);
    x = x.min(max_x).max(min_x);
    y = y.min(max_y).max(min_y);
  }
  panel
    .set_position(PhysicalPosition::new(x, y))
    .map_err(|error| error.to_string())?;
  Ok(true)
}

#[cfg(not(desktop))]
#[tauri::command]
fn floatball_resize_panel(_app: tauri::AppHandle, _width: f64, _height: f64) -> Result<bool, String> {
  Ok(false)
}

#[cfg(desktop)]
#[tauri::command]
fn floatball_expand(app: tauri::AppHandle, expanded: bool) -> Result<bool, String> {
  let ball = app
    .get_webview_window("floatball")
    .ok_or_else(|| "悬浮球窗口不存在".to_string())?;
  let panel = app
    .get_webview_window("floatpanel")
    .ok_or_else(|| "悬浮球对话窗口不存在".to_string())?;
  if expanded {
    floatpanel_position_next_to_ball(&ball, &panel)?;
    panel.set_always_on_top(true).map_err(|error| error.to_string())?;
    panel.show().map_err(|error| error.to_string())?;
    let _ = panel.set_focus();
    ball.hide().map_err(|error| error.to_string())?;
  } else {
    if let (Ok(pos), Ok(size), Ok(ball_size)) = (panel.outer_position(), panel.outer_size(), ball.outer_size()) {
      let _ = ball.set_position(tauri::PhysicalPosition::new(
        pos.x + size.width as i32 - ball_size.width as i32,
        pos.y + size.height as i32 - ball_size.height as i32,
      ));
    }
    panel.hide().map_err(|error| error.to_string())?;
    let _ = ball.set_decorations(false);
    ball.show().map_err(|error| error.to_string())?;
  }
  Ok(expanded)
}

#[cfg(desktop)]
fn floatball_move_by(window: &tauri::WebviewWindow, dx: f64, dy: f64) -> Result<(), String> {
  use tauri::PhysicalPosition;
  let pos = window.outer_position().map_err(|error| error.to_string())?;
  let scale = window.scale_factor().unwrap_or(1.0);
  let size = window.outer_size().unwrap_or(tauri::PhysicalSize::new(48, 48));
  let mut x = pos.x as f64 + dx * scale;
  let mut y = pos.y as f64 + dy * scale;
  let monitor = window.current_monitor().ok().flatten().or_else(|| window.primary_monitor().ok().flatten());
  if let Some(monitor) = monitor {
    let mpos = monitor.position();
    let msize = monitor.size();
    let min_x = mpos.x as f64;
    let min_y = mpos.y as f64;
    let max_x = (mpos.x as f64 + msize.width as f64 - size.width as f64).max(min_x);
    let max_y = (mpos.y as f64 + msize.height as f64 - size.height as f64).max(min_y);
    x = x.min(max_x).max(min_x);
    y = y.min(max_y).max(min_y);
  }
  window
    .set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32))
    .map_err(|error| error.to_string())?;
  Ok(())
}

#[cfg(desktop)]
#[tauri::command]
fn floatball_drag_by(app: tauri::AppHandle, dx: f64, dy: f64, panel: Option<bool>) -> Result<bool, String> {
  let panel_mode = panel.unwrap_or(false);
  let label = if panel_mode { "floatpanel" } else { "floatball" };
  let window = app
    .get_webview_window(label)
    .ok_or_else(|| "悬浮球窗口不存在".to_string())?;
  floatball_move_by(&window, dx, dy)?;
  // 对话卡拖动时，隐藏的球一起移动；收起后球仍在卡片右下角。
  if panel_mode {
    if let Some(ball) = app.get_webview_window("floatball") {
      let _ = floatball_move_by(&ball, dx, dy);
    }
  }
  Ok(true)
}

#[cfg(desktop)]
#[tauri::command]
fn floatball_start_drag(window: tauri::WebviewWindow) -> Result<bool, String> {
  window.start_dragging().map_err(|error| error.to_string())?;
  Ok(true)
}

#[cfg(desktop)]
#[tauri::command]
fn floatball_focus_main(app: tauri::AppHandle) -> Result<bool, String> {
  if let Some(ball) = app.get_webview_window("floatball") {
    let _ = ball.hide();
  }
  if let Some(panel) = app.get_webview_window("floatpanel") {
    let _ = panel.hide();
  }
  let main = app
    .get_webview_window("main")
    .ok_or_else(|| "主窗口不存在".to_string())?;
  let _ = main.show();
  let _ = main.unminimize();
  let _ = main.set_focus();
  let _ = main.eval("window.__zlkOpenPage && window.__zlkOpenPage('agent')");
  Ok(true)
}

#[cfg(not(desktop))]
#[tauri::command]
fn floatball_window(_app: tauri::AppHandle, _show: bool) -> Result<bool, String> {
  Ok(false)
}

#[cfg(not(desktop))]
#[tauri::command]
fn floatball_expand(_app: tauri::AppHandle, _expanded: bool) -> Result<bool, String> {
  Ok(false)
}

#[cfg(not(desktop))]
#[tauri::command]
fn floatball_drag_by(_app: tauri::AppHandle, _dx: f64, _dy: f64) -> Result<bool, String> {
  Ok(false)
}

#[cfg(not(desktop))]
#[tauri::command]
fn floatball_start_drag(_window: tauri::WebviewWindow) -> Result<bool, String> {
  Ok(false)
}

#[cfg(not(desktop))]
#[tauri::command]
fn floatball_focus_main(_app: tauri::AppHandle) -> Result<bool, String> {
  Ok(false)
}

/// 把已复制到应用缓存的文件流式移入资料库目录，全程不经过 JS。
/// 拷贝放后台线程：几百 MB 的 PDF 在主线程 copy 会让整个窗口假死。
#[tauri::command]
async fn import_cached_file(app: tauri::AppHandle, id: String, source_path: String) -> Result<String, String> {
  if id.is_empty() || id.len() > 80 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
    return Err("资料编号不合法".to_string())
  }
  if source_path.trim().is_empty() {
    return Err("找不到要导入的文件，请重新选择".to_string())
  }
  let source = std::path::PathBuf::from(&source_path);
  let meta = std::fs::metadata(&source).map_err(|_| "找不到要导入的文件，请重新选择".to_string())?;
  if !meta.is_file() {
    return Err("选中的不是文件，请重新选择".to_string())
  }
  if meta.len() == 0 {
    return Err("文件是空的，换一个文件再试".to_string())
  }
  if meta.len() > 1_000_000_000 {
    return Err("文件超过 1GB，换个小一点的再试".to_string())
  }
  let directory = app.path().app_local_data_dir().map_err(|_| "找不到应用数据目录".to_string())?.join("documents");
  // 先写临时文件再改名：拷到一半失败不会留下一个打不开的 .bin
  let target = directory.join(format!("{id}.bin"));
  let temp = directory.join(format!("{id}.bin.part"));
  let outcome = tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
    std::fs::create_dir_all(&directory).map_err(|_| "创建资料库目录失败，检查存储权限".to_string())?;
    std::fs::copy(&source, &temp).map_err(|e| format!("写入资料库失败：{e}"))?;
    std::fs::rename(&temp, &target).map_err(|e| {
      let _ = std::fs::remove_file(&temp);
      format!("写入资料库失败：{e}")
    })
  })
  .await
  .map_err(|_| "导入任务异常中断，请重试".to_string())?;
  outcome?;
  Ok(format!("documents/{id}.bin"))
}

#[tauri::command]
fn pending_crash(app: tauri::AppHandle) -> Option<String> {
  let path = app.path().app_local_data_dir().ok()?.join("crash").join("pending-rust-crash.json");
  std::fs::read_to_string(path).ok().filter(|text| !text.trim().is_empty())
}

#[tauri::command]
fn clear_pending_crash(app: tauri::AppHandle) -> bool {
  let Some(path) = app.path().app_local_data_dir().ok().map(|dir| dir.join("crash").join("pending-rust-crash.json")) else {
    return false;
  };
  std::fs::remove_file(path).is_ok()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_shell::init())
    .plugin(tauri_plugin_fs::init())
    .plugin(tauri_plugin_dialog::init())
    .plugin(
      tauri_plugin_sql::Builder::default()
        .add_migrations(
          "sqlite:ziliaoku.db",
          vec![
            tauri_plugin_sql::Migration {
              version: 1,
              description: "create_documents",
              sql: "CREATE TABLE documents (id TEXT PRIMARY KEY, name TEXT NOT NULL, extension TEXT NOT NULL, size INTEGER NOT NULL, hash TEXT NOT NULL UNIQUE, imported_at INTEGER NOT NULL, last_read_at INTEGER, progress REAL NOT NULL DEFAULT 0, course TEXT NOT NULL DEFAULT '', blob_path TEXT NOT NULL, deleted_at INTEGER);",
              kind: tauri_plugin_sql::MigrationKind::Up,
            },
            tauri_plugin_sql::Migration { version: 2, description: "create_shelves", sql: "CREATE TABLE shelves (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL);", kind: tauri_plugin_sql::MigrationKind::Up },
            tauri_plugin_sql::Migration { version: 3, description: "create_shelf_documents", sql: "CREATE TABLE shelf_documents (shelf_id TEXT NOT NULL REFERENCES shelves(id) ON DELETE CASCADE, document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE, sort_order INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (shelf_id, document_id));", kind: tauri_plugin_sql::MigrationKind::Up },
            tauri_plugin_sql::Migration { version: 4, description: "create_courses", sql: "CREATE TABLE courses (id TEXT PRIMARY KEY, name TEXT NOT NULL, teacher TEXT, semester TEXT, school TEXT, source TEXT);", kind: tauri_plugin_sql::MigrationKind::Up },
            tauri_plugin_sql::Migration { version: 5, description: "create_notes", sql: "CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', document_id TEXT REFERENCES documents(id) ON DELETE SET NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);", kind: tauri_plugin_sql::MigrationKind::Up },
            tauri_plugin_sql::Migration { version: 6, description: "create_annotations", sql: "CREATE TABLE annotations (id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE, page INTEGER NOT NULL DEFAULT 0, type TEXT NOT NULL, text_anchor TEXT, content TEXT NOT NULL DEFAULT '', color TEXT, created_at INTEGER NOT NULL);", kind: tauri_plugin_sql::MigrationKind::Up },
            tauri_plugin_sql::Migration { version: 7, description: "create_reading_progress", sql: "CREATE TABLE reading_progress (document_id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE, current_page INTEGER NOT NULL DEFAULT 0, percent REAL NOT NULL DEFAULT 0, read_at INTEGER NOT NULL);", kind: tauri_plugin_sql::MigrationKind::Up },
            tauri_plugin_sql::Migration { version: 8, description: "create_mindmaps", sql: "CREATE TABLE mindmaps (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);", kind: tauri_plugin_sql::MigrationKind::Up },
            tauri_plugin_sql::Migration { version: 9, description: "create_mindmap_nodes", sql: "CREATE TABLE mindmap_nodes (id TEXT PRIMARY KEY, mindmap_id TEXT NOT NULL REFERENCES mindmaps(id) ON DELETE CASCADE, parent_id TEXT REFERENCES mindmap_nodes(id) ON DELETE CASCADE, content TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0, document_id TEXT REFERENCES documents(id) ON DELETE SET NULL, page INTEGER, note TEXT);", kind: tauri_plugin_sql::MigrationKind::Up },
            tauri_plugin_sql::Migration { version: 10, description: "create_download_tasks", sql: "CREATE TABLE download_tasks (id TEXT PRIMARY KEY, course_id TEXT REFERENCES courses(id) ON DELETE SET NULL, classroom_id TEXT, file_name TEXT NOT NULL, status TEXT NOT NULL, progress REAL NOT NULL DEFAULT 0, error TEXT, created_at INTEGER NOT NULL);", kind: tauri_plugin_sql::MigrationKind::Up },
            tauri_plugin_sql::Migration { version: 11, description: "add_document_cover_path", sql: "ALTER TABLE documents ADD COLUMN cover_path TEXT;", kind: tauri_plugin_sql::MigrationKind::Up },
            tauri_plugin_sql::Migration { version: 12, description: "add_document_star_and_pin", sql: "ALTER TABLE documents ADD COLUMN starred_at INTEGER; ALTER TABLE documents ADD COLUMN pinned_at INTEGER;", kind: tauri_plugin_sql::MigrationKind::Up },
            // 我的复习：资料侧的复习标记。只加列不建新表——一条资料只有一个状态，单独开表反而多一次 join。
            // 三态用字符串存（read / again / reread），空值表示还没标过。
            tauri_plugin_sql::Migration { version: 13, description: "add_document_review_status", sql: "ALTER TABLE documents ADD COLUMN review_status TEXT; ALTER TABLE documents ADD COLUMN reviewed_at INTEGER;", kind: tauri_plugin_sql::MigrationKind::Up },
            // 1.5 页锚笔记：页码/EPUB 章节/相对坐标/CFI 和文件哈希存一个 JSON，旧笔记读出来是 null。
            tauri_plugin_sql::Migration { version: 14, description: "add_note_anchor_json", sql: "ALTER TABLE notes ADD COLUMN anchor_json TEXT;", kind: tauri_plugin_sql::MigrationKind::Up },
          ],
        )
        .build(),
    )
    .invoke_handler(tauri::generate_handler![rain_import_supported, rain_connector_alive, rain_connector_restart, rain_asr_restart, rain_ocr_restart, rain_download_package, rain_cancel_download, import_cached_file, subtitle_window, subtitle_visible, floatball_window, floatball_expand, floatball_resize_panel, floatball_drag_by, floatball_start_drag, floatball_focus_main, pending_crash, clear_pending_crash])
    // 悬浮字幕是一个常驻的隐藏窗口，它会让「最后一个窗口关闭才退出」永远等不到。
    // 主窗口一关就是用户要走，直接整体退出，sidecar 由下面的 RunEvent::Exit 收尾。
    .on_window_event(|window, event| {
      if window.label() == "main" {
        if let tauri::WindowEvent::CloseRequested { .. } = event {
          window.app_handle().exit(0);
        }
      }
    })
    .setup(|app| {
      // 崩溃报警：Rust 侧 panic 先把一条技术信息落到数据目录，下次启动由前端取走上报。
      // release 是 panic=abort，hook 仍会在进程终止前运行；写失败绝不能影响原来的 panic 流程。
      if let Ok(dir) = app.path().app_local_data_dir().map(|path| path.join("crash")) {
        let _ = std::fs::create_dir_all(&dir);
        let previous = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
          let location = info.location().map(|loc| format!("{}:{}:{}", loc.file(), loc.line(), loc.column())).unwrap_or_default();
          let message = if let Some(text) = info.payload().downcast_ref::<&str>() {
            (*text).to_string()
          } else if let Some(text) = info.payload().downcast_ref::<String>() {
            text.clone()
          } else {
            "panic".to_string()
          };
          let millis = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_millis())
            .unwrap_or(0);
          let payload = serde_json::json!({
            "kind": "native-rust",
            "time": millis,
            "version": env!("CARGO_PKG_VERSION"),
            "device": format!("{} {}", std::env::consts::OS, std::env::consts::ARCH),
            "os": std::env::consts::OS,
            "message": format!("Rust panic: {message}"),
            "stack": format!("{message}\n{location}"),
          });
          let _ = std::fs::write(dir.join("pending-rust-crash.json"), payload.to_string());
          previous(info);
        }));
      }
      #[cfg(target_os = "windows")]
      {
        let handle = app.handle().clone();
        std::thread::Builder::new()
          .name("sidecars".into())
          .spawn(move || start_sidecars(handle))?;
      }
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .build(tauri::generate_context!())
    .expect("failed to build Tauri application")
    .run(|app_handle: &tauri::AppHandle, event: tauri::RunEvent| {
      #[cfg(target_os = "windows")]
      if matches!(event, tauri::RunEvent::Exit) {
        // 主程序退出：两个引擎连树结束。引擎自己也有看护（主程序没了就自退），这里是正常退出路径。
        if let Some(child) = app_handle.try_state::<ConnectorChild>() {
          if let Ok(mut process) = child.0.lock() {
            if let Some(process) = process.take() {
              sidecars::stop(process);
            }
          }
        }
        // 本地语音引擎随主应用退出
        if let Some(asr) = app_handle.try_state::<AsrChild>() {
          if let Ok(mut process) = asr.0.lock() {
            if let Some(process) = process.take() {
              sidecars::stop(process);
            }
          }
        }
        // OCR 包如果装过，也一起收掉
        if let Some(ocr) = app_handle.try_state::<OcrChild>() {
          if let Ok(mut process) = ocr.0.lock() {
            if let Some(process) = process.take() {
              sidecars::stop(process);
            }
          }
        }
      }
    });
}
