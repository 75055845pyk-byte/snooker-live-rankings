<#
  斯诺克实时排名 · 刷新数据并重新构建
  1) 在 pipeline/ 运行 uv run python -m snooker_tracker.build（在线抓取 snooker.org → £0 对账 → 校验通过才替换 data/）
  2) 校验通过后运行 npm run build，把新数据同步进 dist/
  任何一步失败：保留上一次成功快照，并弹窗提示。完成后在应用窗口刷新（F5）即可看到新数据。
#>
[CmdletBinding()]
param(
  [switch]$Console
)

$ErrorActionPreference = 'Stop'
$ScriptDir = $PSScriptRoot
$Root = (Resolve-Path (Join-Path $ScriptDir '..\..')).Path
$LauncherDir = Join-Path $Root 'tmp\launcher'
$LogFile = Join-Path $LauncherDir 'refresh.log'
New-Item -ItemType Directory -Force -Path $LauncherDir | Out-Null

function Show-MsgBox([string]$Text, [string]$Title, [string]$Icon = 'Information') {
  try {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show($Text, $Title, [System.Windows.Forms.MessageBoxButtons]::OK, $Icon) | Out-Null
  } catch {
    try { Write-Output $Text } catch { }
  }
}

function Resolve-Tool {
  param([string[]]$Candidates, [string[]]$Commands)
  foreach ($c in $Candidates) { if ($c -and (Test-Path -LiteralPath $c)) { return $c } }
  foreach ($n in $Commands) {
    $cmd = Get-Command $n -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd -and $cmd.Source) { return $cmd.Source }
  }
  return $null
}

function Notify([string]$msg, [string]$icon) {
  if ($Console) {
    Write-Output $msg
  } else {
    Show-MsgBox $msg '斯诺克实时排名 · 刷新数据' $icon
  }
}

function Append-Log([string]$text) {
  try { Add-Content -LiteralPath $LogFile -Value $text -Encoding UTF8 } catch { }
}

try {
  $uv = Resolve-Tool @("$env:USERPROFILE\.local\bin\uv.exe", "$env:ProgramFiles\uv\uv.exe") @('uv.exe', 'uv')
  $npm = Resolve-Tool @('C:\Program Files\nodejs\npm.cmd') @('npm.cmd', 'npm')
  if (-not $uv) { Notify '未找到 uv，无法运行数据管线。请先安装 uv 并在 pipeline 目录执行 uv sync。' 'Error'; exit 1 }
  if (-not $npm) { Notify '未找到 npm，无法重新构建前端。' 'Error'; exit 1 }

  Set-Content -LiteralPath $LogFile -Value ("=== refresh " + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + " ===") -Encoding UTF8
  $env:PYTHONUTF8 = '1'

  # --- 1) data pipeline (live fetch + reconciliation + build) ---
  $pipeOut = ''
  $rc1 = 1
  Push-Location (Join-Path $Root 'pipeline')
  try {
    $pipeOut = (& $uv run python -m snooker_tracker.build 2>&1 | Out-String)
    $rc1 = $LASTEXITCODE
  } finally { Pop-Location }
  Append-Log '[pipeline]'
  Append-Log $pipeOut

  if ($rc1 -ne 0) {
    $tail = ($pipeOut -split "`r?`n" | Where-Object { $_ -ne '' } | Select-Object -Last 8) -join "`n"
    Notify ("数据刷新未通过校验（退出码 " + $rc1 + "），已保留上一次成功快照，未改动 data/。`n`n" + $tail + "`n`n完整日志：" + $LogFile) 'Warning'
    exit 1
  }

  # --- 2) rebuild frontend (sync new data into dist/) ---
  $buildOut = ''
  $rc2 = 1
  Push-Location $Root
  try {
    $buildOut = (& $npm run build 2>&1 | Out-String)
    $rc2 = $LASTEXITCODE
  } finally { Pop-Location }
  Append-Log '[npm run build]'
  Append-Log $buildOut

  if ($rc2 -ne 0) {
    $tail = ($buildOut -split "`r?`n" | Where-Object { $_ -ne '' } | Select-Object -Last 8) -join "`n"
    Notify ("数据已更新到 data/，但 npm run build 失败（退出码 " + $rc2 + "）。`n`n" + $tail + "`n`n日志：" + $LogFile) 'Error'
    exit 1
  }

  $snap = ''
  try {
    $meta = Get-Content -LiteralPath (Join-Path $Root 'data\meta.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $snap = "`n快照：" + $meta.snapshot.generatedAtUtc + "（北京时间 " + $meta.snapshot.generatedAtBeijing + "）"
  } catch { }
  Notify ("数据已刷新并重新构建到 dist/。" + $snap + "`n若应用窗口正开着，按 F5 / Ctrl+R 刷新即可看到最新快照。") 'Information'
  exit 0
} catch {
  Notify ("刷新失败：" + $_.Exception.Message) 'Error'
  exit 1
}
