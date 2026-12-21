<#
  斯诺克实时排名 · 本地启动器（静默运行，由 start.vbs / 桌面快捷方式调用）
  1) 检查固定端口 127.0.0.1:4173 是否已在本机监听；已监听则复用，不会重复起服务
  2) 未监听时：如缺少 dist/index.html，先静默执行 npm run build；再用隐藏窗口启动 serve.py 托管 dist/
  3) 等待端口就绪后，用 Chrome / Edge 的 --app 独立窗口模式打开（找不到则回退默认浏览器）
  所有日志写入 tmp\launcher\，出错时弹出提示框。
#>
[CmdletBinding()]
param(
  [int]$Port = 4173,
  [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'

$ScriptDir = $PSScriptRoot
$Root = (Resolve-Path (Join-Path $ScriptDir '..\..')).Path
$Dist = Join-Path $Root 'dist'
$LauncherDir = Join-Path $Root 'tmp\launcher'
$PidFile = Join-Path $LauncherDir 'server.pid'
$LogOut = Join-Path $LauncherDir 'server.out.log'
$LogErr = Join-Path $LauncherDir 'server.err.log'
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

function Test-LocalPort([int]$P) {
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $iar = $client.BeginConnect('127.0.0.1', $P, $null, $null)
    if ($iar.AsyncWaitHandle.WaitOne(300, $false)) {
      $client.EndConnect($iar)
      return $true
    }
    return $false
  } catch {
    return $false
  } finally {
    $client.Close()
  }
}

try {
  $alreadyUp = Test-LocalPort $Port

  if (-not $alreadyUp) {
    # --- 1) make sure dist/ exists (silent one-time build) ---
    if (-not (Test-Path -LiteralPath (Join-Path $Dist 'index.html'))) {
      $npm = Resolve-Tool @('C:\Program Files\nodejs\npm.cmd') @('npm.cmd', 'npm')
      if (-not $npm) {
        Show-MsgBox '缺少 dist/ 构建产物，且未找到 npm。请先在项目根目录执行：npm install 与 npm run build。' '斯诺克实时排名' 'Error'
        exit 1
      }
      $buildLog = Join-Path $LauncherDir 'build.log'
      $buildErr = Join-Path $LauncherDir 'build.err.log'
      $bp = Start-Process -FilePath $npm -ArgumentList @('run', 'build') -WorkingDirectory $Root -WindowStyle Hidden -PassThru -RedirectStandardOutput $buildLog -RedirectStandardError $buildErr
      $bp.WaitForExit(240000) | Out-Null
      if (-not (Test-Path -LiteralPath (Join-Path $Dist 'index.html'))) {
        Show-MsgBox ("首次构建失败（npm run build）。`n请查看日志：" + $buildErr) '斯诺克实时排名' 'Error'
        exit 1
      }
    }

    # --- 2) start the static server hidden (venv python preferred, then uv) ---
    $serve = Join-Path $ScriptDir 'serve.py'
    $serveArgs = @('"' + $serve + '"', '--root', '"' + $Dist + '"', '--host', '127.0.0.1', '--port', "$Port", '--pid-file', '"' + $PidFile + '"')
    $venvPy = Join-Path $Root 'pipeline\.venv\Scripts\python.exe'
    $proc = $null
    if (Test-Path -LiteralPath $venvPy) {
      $proc = Start-Process -FilePath $venvPy -ArgumentList $serveArgs -WorkingDirectory $Root -WindowStyle Hidden -PassThru -RedirectStandardOutput $LogOut -RedirectStandardError $LogErr
    } else {
      $uv = Resolve-Tool @("$env:USERPROFILE\.local\bin\uv.exe") @('uv.exe', 'uv')
      if (-not $uv) {
        Show-MsgBox '未找到 Python 运行环境（pipeline\.venv 或 uv）。请先在 pipeline 目录执行：uv sync' '斯诺克实时排名' 'Error'
        exit 1
      }
      $uvArgs = @('run', '--project', '"' + (Join-Path $Root 'pipeline') + '"', 'python') + $serveArgs
      $proc = Start-Process -FilePath $uv -ArgumentList $uvArgs -WorkingDirectory $Root -WindowStyle Hidden -PassThru -RedirectStandardOutput $LogOut -RedirectStandardError $LogErr
    }

    # --- 3) wait until the port answers ---
    $ready = $false
    for ($i = 0; $i -lt 80; $i++) {
      Start-Sleep -Milliseconds 250
      if (Test-LocalPort $Port) { $ready = $true; break }
      if ($proc -and $proc.HasExited) { break }
    }
    if (-not $ready) {
      $tail = ''
      try { $tail = (Get-Content -LiteralPath $LogErr -ErrorAction SilentlyContinue | Select-Object -Last 5) -join "`n" } catch { }
      Show-MsgBox ("本地静态服务启动失败或超时。`n日志：" + $LogErr + "`n" + $tail) '斯诺克实时排名' 'Error'
      exit 1
    }
  }

  # --- 4) open as a standalone app window ---
  if (-not $NoBrowser) {
    $url = "http://127.0.0.1:$Port/"
    $browser = Resolve-Tool @(
      "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
      "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
      "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe",
      "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
      "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
      "$env:LOCALAPPDATA\Microsoft\Edge\Application\msedge.exe"
    ) @('chrome.exe', 'msedge.exe')
    if ($browser) {
      # Dedicated app profile: independent process/window, clean fresh page on every launch,
      # no interference with the user's main browser session.
      $profRoot = Join-Path $env:LOCALAPPDATA 'SnookerTracker'
      $isEdge = ((Split-Path -Leaf $browser) -match 'msedge')
      if ($isEdge) { $profDir = Join-Path $profRoot 'edge-app-profile' } else { $profDir = Join-Path $profRoot 'chrome-app-profile' }
      New-Item -ItemType Directory -Force -Path $profDir | Out-Null
      Start-Process -FilePath $browser -ArgumentList @("--app=$url", ('--user-data-dir="' + $profDir + '"'), '--no-first-run', '--no-default-browser-check')
    } else {
      Start-Process $url
    }
  }
  exit 0
} catch {
  Show-MsgBox ("启动失败：" + $_.Exception.Message) '斯诺克实时排名' 'Error'
  exit 1
}
