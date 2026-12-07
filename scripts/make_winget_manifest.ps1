# 生成 winget 清单（提交到 microsoft/winget-pkgs 用）。
#   powershell -ExecutionPolicy Bypass -File scripts\make_winget_manifest.ps1
# 先用 package_update.ps1 打好安装包；本脚本读 tauri.conf.json 的版本号，算安装包 SHA256，
# 输出到 src-tauri\target\release\bundle\nsis\winget\<版本>\ 下 4 个 YAML。
# 上传到 GitHub Release 的必须就是这个安装包（重新打包后哈希会变，要重新生成）。
# 提交：在 winget-pkgs 的 fork 里放到 manifests/j/jacknnnbauer/Lens/<版本>/，再开 PR。
param(
  [string]$Moniker = 'cijing',
  [string]$Installer = ''
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$conf = Get-Content -Raw -Encoding UTF8 (Join-Path $root 'src-tauri\tauri.conf.json') | ConvertFrom-Json
$version = $conf.version
$repo = 'jacknnnbauer/lens'
$id = 'jacknnnbauer.Lens'
$schema = '1.9.0'

$setup = "Lens_${version}_x64-setup.exe"
if (-not $Installer) { $Installer = Join-Path $root "src-tauri\target\release\bundle\nsis\$setup" }
if (-not (Test-Path $Installer)) { throw "找不到安装包 $Installer，先运行 package_update.ps1" }
$sha = (Get-FileHash -Algorithm SHA256 $Installer).Hash.ToUpper()
$date = (Get-Item $Installer).LastWriteTime.ToString('yyyy-MM-dd')

$out = Join-Path $root "src-tauri\target\release\bundle\nsis\winget\$version"
New-Item -ItemType Directory -Force $out | Out-Null

$head = { param($type) "# yaml-language-server: `$schema=https://aka.ms/winget-manifest.$type.$schema.schema.json`n" }

$files = [ordered]@{}

$files["$id.yaml"] = (& $head 'version') + @"

PackageIdentifier: $id
PackageVersion: $version
DefaultLocale: en-US
ManifestType: version
ManifestVersion: $schema
"@

# 安装包：Tauri 的 NSIS，装在当前用户目录，/S 静默。
# 「应用和功能」里的发布者是 lens（安装包靠它找旧版，不能改），这里照实填
$files["$id.installer.yaml"] = (& $head 'installer') + @"

PackageIdentifier: $id
PackageVersion: $version
InstallerType: nullsoft
Scope: user
InstallModes:
- interactive
- silent
- silentWithProgress
UpgradeBehavior: install
ReleaseDate: $date
AppsAndFeaturesEntries:
- DisplayName: Lens
  Publisher: lens
  ProductCode: Lens
Installers:
- Architecture: x64
  InstallerUrl: https://github.com/$repo/releases/download/v$version/$setup
  InstallerSha256: $sha
ManifestType: installer
ManifestVersion: $schema
"@

$files["$id.locale.en-US.yaml"] = (& $head 'defaultLocale') + @"

PackageIdentifier: $id
PackageVersion: $version
PackageLocale: en-US
Publisher: jacknnnbauer
PublisherUrl: https://github.com/jacknnnbauer
PublisherSupportUrl: https://github.com/$repo/issues
Author: jacknnnbauer
PackageName: Lens
PackageUrl: https://jacknnnbauer.github.io/lens/
License: MIT
LicenseUrl: https://github.com/$repo/blob/main/LICENSE
Copyright: Copyright (c) 2026 jacknnnbauer
ShortDescription: A local-first, keyboard-first dictionary app for Windows.
Description: Look up words across your own MDict / StarDict dictionaries, capture words with their sentences from any app, read English books with new words marked, and send them to Anki. No dictionaries are bundled.
Moniker: $Moniker
Tags:
- dictionary
- mdict
- mdx
- stardict
- epub
- vocabulary
- english
- anki
ReleaseNotesUrl: https://github.com/$repo/releases/tag/v$version
ManifestType: defaultLocale
ManifestVersion: $schema
"@

$files["$id.locale.zh-CN.yaml"] = (& $head 'locale') + @"

PackageIdentifier: $id
PackageVersion: $version
PackageLocale: zh-CN
Publisher: jacknnnbauer
PackageName: 词镜 Lens
ShortDescription: 本地优先、键盘优先的 Windows 查词软件。
Description: 十几部 MDict / StarDict 词典一起查，在任何程序里划词取句，查过的词带着原句进生词本；读英文原著时标好生词，可导出到 Anki。不附带任何词典。
Tags:
- 词典
- 查词
- 英语
- 生词本
- 阅读
ReleaseNotesUrl: https://github.com/$repo/releases/tag/v$version
ManifestType: locale
ManifestVersion: $schema
"@

# winget-pkgs 要求 UTF-8 无 BOM、LF 换行
$utf8 = New-Object Text.UTF8Encoding $false
foreach ($name in $files.Keys) {
  [IO.File]::WriteAllText((Join-Path $out $name), ($files[$name] -replace "`r`n", "`n").TrimEnd() + "`n", $utf8)
}
Write-Output $out
