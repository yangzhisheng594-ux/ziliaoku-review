# Local daemon wrapper for Ziliaoku 2.0 cloud server. Logs to D:\zlk-server-data\logs.
$ErrorActionPreference = 'Continue'
$repoDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$envFile = Join-Path $repoDir '.env'
$startFile = Join-Path $repoDir 'start.mjs'
$logDir = 'D:\zlk-server-data\logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

while ($true) {
  $stamp = Get-Date -Format 'yyyyMMdd'
  $outLog = Join-Path $logDir ("server-" + $stamp + ".log")
  try {
    & node "--env-file=$envFile" $startFile 2>&1 | Out-File -Append -Encoding utf8 $outLog
  } catch {
    $msg = "$(Get-Date -Format s) wrapper error: $($_.Exception.Message)"
    Add-Content -Path $outLog -Value $msg -Encoding UTF8
  }
  Start-Sleep -Seconds 5
}
