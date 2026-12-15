# 从主仓库（小程序）同步共享代码，并重新打上 App 侧补丁
# 用法： .\tools\sync-shared.ps1 -Source "C:\Users\Sword\Desktop\小程序\电表小程序2.0"
param([string]$Source = 'C:\Users\Sword\Desktop\小程序\电表小程序2.0')

$ErrorActionPreference = 'Stop'
$dst = Split-Path $PSScriptRoot -Parent

# App 专属模块（安全文件选择、节点导入、日志导出、运行时日志、引擎混入）不能被小程序同名文件覆盖。
# 微信云模块（打卡/上报/登录）不属于独立 App，也一并排除，避免同步后重新出现 wx.cloud。
Get-ChildItem (Join-Path $Source 'common') -Force |
    Where-Object { $_.Name -notin @('app-mixin.js', 'app-645-bundle.js', 'android-documents.js', 'node-import.js', 'log-export.js', 'runtime-log.js', 'auto-checkin.js', 'event-report.js', 'work-report.js') } |
    Copy-Item -Destination (Join-Path $dst 'common') -Recurse -Force
Remove-Item (Join-Path $dst 'common\auth-check.js') -Force -ErrorAction SilentlyContinue
Get-ChildItem (Join-Path $Source 'api') -Force | Where-Object { $_.Name -notin @('bluetooth-manager.js', 'bluetooth-scanner.js', 'user-service.js') } |
    Copy-Item -Destination (Join-Path $dst 'api') -Recurse -Force

# 反窃电页面在 App 端有专属改造（去入口返回键、wx.*→uni.*、鉴权混入换 app-mixin），
# 不随同步覆盖；本仓库只有这一个页面，因此不整目录复制小程序的 pages。
# 目标目录已存在时，Copy-Item 直接拷目录会多套一层（nav-back\nav-back），所以拷内容
$navDir = Join-Path $dst 'components\nav-back'
if (-not (Test-Path $navDir)) { New-Item -ItemType Directory -Path $navDir -Force | Out-Null }
Copy-Item "$Source\components\nav-back\*" $navDir -Recurse -Force
foreach ($f in @('ble-settings.vue','ble-status-chip.vue')) {
    Copy-Item "$Source\components\$f" (Join-Path $dst 'components') -Force
}
# logo.png 是 App 专属图标（1024），不能被小程序 200×200 的旧图覆盖
Get-ChildItem (Join-Path $Source 'static') -Force | Where-Object { $_.Name -ne 'logo.png' } |
    Copy-Item -Destination (Join-Path $dst 'static') -Recurse -Force
$iconsDir = Join-Path $dst 'uni_modules\uni-icons'
if (-not (Test-Path $iconsDir)) { New-Item -ItemType Directory -Path $iconsDir -Force | Out-Null }
Copy-Item "$Source\uni_modules\uni-icons\*" $iconsDir -Recurse -Force

Write-Output "同步完成。请 git diff 检查后提交。"
