<#
  创建 Windows 桌面快捷方式（动态读取真实桌面路径）
    - 默认（本地模式）：斯诺克实时排名.lnk → wscript.exe "scripts\launcher\start.vbs"
      （无黑框启动本地静态服务 + Chrome/Edge --app 独立窗口；不创建开机自启，不改动其他项目）
    - 线上模式：-OnlineUrl https://<owner>.github.io/<repo>/
      快捷方式直接指向 Chrome/Edge 的 --app=<线上 URL>，不再需要本地静态服务（GitHub Pages 部署后使用）
    - 可选：-WithRefresh 同时创建 刷新斯诺克数据.lnk（仅本地模式，调用 refresh.vbs）
    - 可选：-Desktop "D:\Other" 指定其他输出目录（默认 [Environment]::GetFolderPath('Desktop')）
#>
[CmdletBinding()]
param(
  [switch]$WithRefresh,
  [string]$Desktop,
  [string]$OnlineUrl = ""
)

$ErrorActionPreference = 'Stop'
$ScriptDir = $PSScriptRoot
$Root = (Resolve-Path (Join-Path $ScriptDir '..\..')).Path
if (-not $Desktop) { $Desktop = [Environment]::GetFolderPath('Desktop') }
if (-not (Test-Path -LiteralPath $Desktop)) { throw "桌面目录不存在：$Desktop" }

$icon = Join-Path $Root 'assets\snooker-tracker.ico'
if (-not (Test-Path -LiteralPath $icon)) { throw "缺少图标文件：$icon（可先执行 uv run --project pipeline python scripts/generate_icons.py）" }

function Resolve-Exe {
  param([string[]]$Candidates, [string[]]$Commands)
  foreach ($c in $Candidates) { if ($c -and (Test-Path -LiteralPath $c)) { return $c } }
  foreach ($n in $Commands) {
    $cmd = Get-Command $n -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd -and $cmd.Source) { return $cmd.Source }
  }
  return $null
}

$shell = New-Object -ComObject WScript.Shell

if ($OnlineUrl) {
  # ---------- 线上模式：浏览器 --app=<Pages URL> 独立窗口，无本地服务 ----------
  if ($OnlineUrl -notmatch '^https?://') { throw "OnlineUrl 必须以 http:// 或 https:// 开头：$OnlineUrl" }
  $browser = Resolve-Exe @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
    "$env:LOCALAPPDATA\Microsoft\Edge\Application\msedge.exe"
  ) @('chrome.exe', 'msedge.exe')
  if (-not $browser) { throw '未找到 Chrome 或 Edge，无法创建 --app 线上快捷方式。' }
  $profRoot = Join-Path $env:LOCALAPPDATA 'SnookerTracker'
  if ((Split-Path -Leaf $browser) -match 'msedge') { $profDir = Join-Path $profRoot 'edge-app-profile' } else { $profDir = Join-Path $profRoot 'chrome-app-profile' }
  New-Item -ItemType Directory -Force -Path $profDir | Out-Null

  $path = Join-Path $Desktop '斯诺克实时排名.lnk'
  $lnk = $shell.CreateShortcut($path)
  $lnk.TargetPath = $browser
  $lnk.Arguments = '--app=' + $OnlineUrl + ' --user-data-dir="' + $profDir + '" --no-first-run --no-default-browser-check'
  $lnk.WorkingDirectory = $Root
  $lnk.IconLocation = $icon + ',0'
  $lnk.Description = '斯诺克实时排名 · 待扣积分追踪（线上独立窗口）'
  $lnk.WindowStyle = 1
  $lnk.Save()
  Write-Output ("已创建（线上模式）: " + $path + "  →  " + $OnlineUrl)
  exit 0
}

# ---------- 本地模式：wscript 静默启动 ----------
$wscript = Join-Path $env:SystemRoot 'System32\wscript.exe'

function New-DesktopShortcut([string]$Name, [string]$Vbs, [string]$Desc) {
  $vbsPath = Join-Path $ScriptDir $Vbs
  if (-not (Test-Path -LiteralPath $vbsPath)) { throw "缺少脚本：$vbsPath" }
  $path = Join-Path $Desktop $Name
  $lnk = $shell.CreateShortcut($path)
  $lnk.TargetPath = $wscript
  $lnk.Arguments = '"' + $vbsPath + '"'
  $lnk.WorkingDirectory = $Root
  $lnk.IconLocation = $icon + ',0'
  $lnk.Description = $Desc
  $lnk.WindowStyle = 1
  $lnk.Save()
  return $path
}

$main = New-DesktopShortcut '斯诺克实时排名.lnk' 'start.vbs' '斯诺克实时排名 · 待扣积分追踪（WST 风格，独立窗口）'
Write-Output ("已创建: " + $main)
if ($WithRefresh) {
  $r = New-DesktopShortcut '刷新斯诺克数据.lnk' 'refresh.vbs' '刷新 snooker.org 数据并重新构建（斯诺克实时排名）'
  Write-Output ("已创建: " + $r)
}
exit 0
