# 安卓构建依赖库自检 / 自动下载
# 背景：sherpa-onnx.aar 与 libonnxruntime-arm64.so 共 74MB，曾直接提交进 git，
#       导致仓库膨胀。现改为「构建时按需拉取」，源放在 zlk-assets 的 release（免费、无限流量）。
#
# 用法：pwsh -File scripts/fetch-android-libs.ps1
#       pwsh -File scripts/fetch-android-libs.ps1 -Force   # 强制重下

param(
  [switch]$Force
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$libsDir  = Join-Path $repoRoot 'src-tauri\gen\android\app\libs'

if (-not (Test-Path $libsDir)) {
  New-Item -ItemType Directory -Force -Path $libsDir | Out-Null
}

# 每一项：文件名 / 字节数 / SHA256 / release 直链
$deps = @(
  @{
    name   = 'sherpa-onnx.aar'
    bytes  = 52411426
    sha256 = '4c766e2e74c9d33d595338c21fe3b305c73ba45d47e96a235675c33142a2ec50'
    url    = 'https://github.com/yangzhisheng594-ux/zlk-assets/releases/download/pkgs/sherpa-onnx.aar'
  },
  @{
    name   = 'libonnxruntime-arm64.so'
    bytes  = 22249560
    sha256 = '33847ad43bffe204699fd4a27f7f3603452a8cdaf2f9a44983a0bc31ffcf2da1'
    url    = 'https://github.com/yangzhisheng594-ux/zlk-assets/releases/download/pkgs/libonnxruntime-arm64.so'
  }
)

# 直连优先；被墙时换这两家镜像（与 1.0.100 方案里的源池同一套）
$mirrors = @('', 'https://ghfast.top/', 'https://gh-proxy.com/')

function Test-Ok($path, $dep) {
  if (-not (Test-Path $path)) { return $false }
  $len = (Get-Item $path).Length
  if ($len -ne $dep.bytes) { return $false }
  $hash = (Get-FileHash $path -Algorithm SHA256).Hash.ToLower()
  return $hash -eq $dep.sha256
}

$need = @()
foreach ($d in $deps) {
  $target = Join-Path $libsDir $d.name
  if (-not $Force -and (Test-Ok $target $d)) {
    Write-Output ("   OK   {0}  {1:N1} MB，已存在且哈希匹配" -f $d.name, ($d.bytes / 1MB))
  } else {
    $need += $d
  }
}

if ($need.Count -eq 0) { Write-Output '   依赖库齐全，跳过下载'; exit 0 }

foreach ($d in $need) {
  $target = Join-Path $libsDir $d.name
  $part   = "$target.part"
  Remove-Item $part -Force -ErrorAction SilentlyContinue
  Remove-Item $target -Force -ErrorAction SilentlyContinue

  $done = $false
  foreach ($m in $mirrors) {
    $url = $m + $d.url
    Write-Output ("   下载 {0}  {1:N1} MB  <- {2}" -f $d.name, ($d.bytes / 1MB), $(if ($m) { $m } else { '直连' }))
    try {
      & curl.exe -L --fail --retry 2 --retry-delay 2 -C - -o $part $url 2>&1 | Out-Null
      if ($LASTEXITCODE -eq 0 -and (Test-Path $part) -and (Test-Ok $part $d)) { $done = $true; break }
      $got = if (Test-Path $part) { (Get-Item $part).Length } else { 0 }
      Write-Output ("      失败（退出码 {0}，已得 {1:N1} MB）" -f $LASTEXITCODE, ($got / 1MB))
    } catch {
      Write-Output ("      失败：{0}" -f $_.Exception.Message)
    }
    Remove-Item $part -Force -ErrorAction SilentlyContinue
  }

  if (-not $done) {
    throw "下载 $($d.name) 失败（三个源都试过）。请手动下载后放到：$libsDir"
  }

  Move-Item $part $target -Force
  Write-Output ("   完成 {0}  哈希校验通过" -f $d.name)
}

Write-Output '   安卓依赖库自检完成'
