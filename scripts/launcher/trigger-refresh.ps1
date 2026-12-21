<#
  斯诺克实时排名 · 一键触发线上刷新（GitHub Actions update-data.yml）
  - 通过本机已登录的 GitHub CLI（gh）调用 `gh workflow run update-data.yml`，脚本内不包含、不读取任何 token
  - 缺省根据当前仓库的 gh remote 推断 owner/repo，也可用 -Repo 指定
  - 用法：
      powershell -NoProfile -ExecutionPolicy Bypass -File scripts\launcher\trigger-refresh.ps1
      powershell -NoProfile -ExecutionPolicy Bypass -File scripts\launcher\trigger-refresh.ps1 -ForceDeploy -NoNotify
      powershell -NoProfile -ExecutionPolicy Bypass -File scripts\launcher\trigger-refresh.ps1 -Repo owner/name -Watch
#>
[CmdletBinding()]
param(
  [switch]$ForceDeploy,
  [switch]$NoNotify,
  [switch]$Watch,
  [switch]$Console,
  [string]$Repo = ""
)

$ErrorActionPreference = 'Stop'
$ScriptDir = $PSScriptRoot
$Root = (Resolve-Path (Join-Path $ScriptDir '..\..')).Path

function Show-MsgBox([string]$Text, [string]$Title, [string]$Icon = 'Information') {
  try {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show($Text, $Title, [System.Windows.Forms.MessageBoxButtons]::OK, $Icon) | Out-Null
  } catch {
    try { Write-Output $Text } catch { }
  }
}

function Notify([string]$msg, [string]$icon) {
  if ($Console) { Write-Output $msg } else { Show-MsgBox $msg '斯诺克实时排名 · 触发线上刷新' $icon }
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

try {
  $gh = Resolve-Tool @(
    "$env:ProgramFiles\GitHub CLI\gh.exe",
    "${env:ProgramFiles(x86)}\GitHub CLI\gh.exe",
    "$env:LOCALAPPDATA\GitHubCLI\bin\gh.exe"
  ) @('gh.exe', 'gh')
  if (-not $gh) {
    Notify ("未找到 GitHub CLI（gh）。`n请先安装 https://cli.github.com/ 并执行 gh auth login；`n或直接在 GitHub 仓库的 Actions 页面手动运行 update-data.yml（也可用 README 里的 repository_dispatch curl 示例）。") 'Warning'
    exit 1
  }

  $authOut = (& $gh auth status 2>&1 | Out-String)
  if ($LASTEXITCODE -ne 0) {
    Notify ("gh 尚未登录。请先在终端执行：gh auth login`n`n" + $authOut.Trim()) 'Warning'
    exit 1
  }

  if (-not $Repo) {
    Push-Location $Root
    try { $Repo = (& $gh repo view --json nameWithOwner -q '.nameWithOwner' 2>$null | Out-String).Trim() } finally { Pop-Location }
  }
  if (-not $Repo -or ($Repo -notmatch '^[^/\s]+/[^/\s]+$')) {
    Notify '未能确定 GitHub 仓库（owner/name）。请把仓库推送到 GitHub 后重试，或使用：trigger-refresh.ps1 -Repo owner/name' 'Warning'
    exit 1
  }

  $wfArgs = @('workflow', 'run', 'update-data.yml', '--repo', $Repo)
  if ($ForceDeploy) { $wfArgs += @('-f', 'force_deploy=true') }
  if ($NoNotify) { $wfArgs += @('-f', 'notify=false') }

  $out = (& $gh @wfArgs 2>&1 | Out-String)
  if ($LASTEXITCODE -ne 0) {
    Notify ("触发失败（gh workflow run 退出码 " + $LASTEXITCODE + "）：`n" + $out.Trim()) 'Error'
    exit 1
  }

  $url = "https://github.com/" + $Repo + "/actions/workflows/update-data.yml"
  if ($Watch) {
    & $gh run watch --repo $Repo --workflow update-data.yml --exit-status *> $null
    $watchRc = $LASTEXITCODE
    Notify ("已触发并等待完成（退出码 " + $watchRc + "）。`n运行记录：" + $url) $(if ($watchRc -eq 0) { 'Information' } else { 'Warning' })
    exit $watchRc
  }

  Notify ("已触发 update-data.yml（" + $Repo + "）。`n约 1–3 分钟后完成；若配置了 NOTIFY_WEBHOOK_URL，结果会推送到你的 webhook（失败时也会告警）。`n查看运行记录：" + $url) 'Information'
  exit 0
} catch {
  Notify ("触发失败：" + $_.Exception.Message) 'Error'
  exit 1
}
