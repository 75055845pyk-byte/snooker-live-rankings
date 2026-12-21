<#
  斯诺克实时排名 · 停止本地静态服务
  只结束由 start.ps1 / serve.py 记录并核验过的进程（命令行必须包含本项目的 serve.py），
  绝不误杀其他 Python 进程。
#>
[CmdletBinding()]
param(
  [int]$Port = 4173,
  [switch]$Quiet
)

$ErrorActionPreference = 'Stop'
$ScriptDir = $PSScriptRoot
$Root = (Resolve-Path (Join-Path $ScriptDir '..\..')).Path
$PidFile = Join-Path $Root 'tmp\launcher\server.pid'

function Say([string]$m) { if (-not $Quiet) { Write-Output $m } }

$targets = @()

# 1) PID recorded by serve.py / start.ps1 (verified by command line)
if (Test-Path -LiteralPath $PidFile) {
  $pidText = (Get-Content -LiteralPath $PidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
  if ($pidText -and ($pidText.Trim() -match '^\d+$')) {
    $recorded = [int]$pidText.Trim()
    $p = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $recorded) -ErrorAction SilentlyContinue
    if ($p -and $p.CommandLine -and ($p.CommandLine -match 'serve\.py') -and ($p.CommandLine -match 'launcher')) {
      $targets += $p
    } else {
      Say ("记录的 PID " + $recorded + " 已不存在或不是本项目的服务进程（不会动它）。")
    }
  }
}

# 2) fallback: locate our own serve.py for this project root + port (handles lost/stale pid file)
if ($targets.Count -eq 0) {
  $procs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^pythonw?\.exe$' -or $_.Name -eq 'uv.exe' }
  foreach ($p in $procs) {
    $cl = [string]$p.CommandLine
    if ($cl -and ($cl -match 'serve\.py') -and ($cl -match ([regex]::Escape($ScriptDir))) -and ($cl -match ("--port\s+" + $Port))) {
      $targets += $p
    }
  }
}

if ($targets.Count -eq 0) {
  Say '没有发现由启动器拉起的本地服务在运行。'
  if (Test-Path -LiteralPath $PidFile) { Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue }
  exit 0
}

foreach ($t in $targets) {
  try {
    & taskkill.exe /PID $t.ProcessId /T /F 2>$null | Out-Null
    Say ("已停止本地服务 PID " + $t.ProcessId + "（" + $t.Name + "）。")
  } catch {
    Say ("停止 PID " + $t.ProcessId + " 失败：" + $_.Exception.Message)
  }
}
if (Test-Path -LiteralPath $PidFile) { Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue }
exit 0
