# Builds the Microsoft Store package (MSIX) for upload to Partner Center.
#   powershell -ExecutionPolicy Bypass -File scripts\package_store.ps1
# Identity values come from src-tauri\windows\store\identity.json (Partner Center > Product identity).
# The Store signs the package itself, so the .msix is left unsigned; it needs no updater key.
# The app detects it is running from a package and turns off its own updater (src-tauri\src\store.rs).
# Output: src-tauri\target\release\bundle\msix\Lens_<version>.0_x64.msix
#
# Local test (Developer Mode on): -Register registers the unpacked layout for the current user
# instead of packing; remove it afterwards with Get-AppxPackage <name> | Remove-AppxPackage.
param(
  [switch]$SkipBuild,
  # Extra tauri config merged into the build (e.g. a test identifier); optional
  [string]$Config = '',
  # Where lens.exe is built; defaults to src-tauri\target\release
  [string]$ExeDir = '',
  [string]$Identity = '',
  [switch]$Register
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$tauri = Join-Path $root 'src-tauri'
$store = Join-Path $tauri 'windows\store'
if (-not $Identity) { $Identity = Join-Path $store 'identity.json' }
if (-not $ExeDir) { $ExeDir = Join-Path $tauri 'target\release' }

$conf = Get-Content -Raw -Encoding UTF8 (Join-Path $tauri 'tauri.conf.json') | ConvertFrom-Json
# The Store wants four parts with the last one 0
$version = "$($conf.version).0"
$id = Get-Content -Raw -Encoding UTF8 $Identity | ConvertFrom-Json

$sdk = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\bin' -Directory |
  Where-Object { Test-Path (Join-Path $_.FullName 'x64\makeappx.exe') } |
  Sort-Object Name -Descending | Select-Object -First 1
if (-not $sdk) { throw 'Windows SDK (makeappx.exe) not found' }
$makeappx = Join-Path $sdk.FullName 'x64\makeappx.exe'
$makepri = Join-Path $sdk.FullName 'x64\makepri.exe'

if (-not $SkipBuild) {
  Push-Location $root
  try {
    $buildArgs = @('tauri', 'build', '--no-bundle')
    if ($Config) { $buildArgs += @('--config', $Config) }
    & pnpm.cmd @buildArgs
    if ($LASTEXITCODE -ne 0) { throw "tauri build failed ($LASTEXITCODE)" }
  } finally { Pop-Location }
}
$exe = Join-Path $ExeDir 'lens.exe'
if (-not (Test-Path $exe)) { throw "Missing $exe" }

$bundle = Join-Path $tauri 'target\release\bundle\msix'
$layout = Join-Path $bundle 'layout'
if (Test-Path $layout) { Remove-Item -Recurse -Force $layout }
New-Item -ItemType Directory -Force $layout | Out-Null
Copy-Item $exe $layout
Copy-Item -Recurse (Join-Path $store 'Assets') (Join-Path $layout 'Assets')

function Escape-Xml([string]$s) { [Security.SecurityElement]::Escape($s) }
$manifest = Get-Content -Raw -Encoding UTF8 (Join-Path $store 'AppxManifest.xml')
$manifest = $manifest.Replace('{{NAME}}', (Escape-Xml $id.name)).
  Replace('{{PUBLISHER}}', (Escape-Xml $id.publisher)).
  Replace('{{PUBLISHER_DISPLAY_NAME}}', (Escape-Xml $id.publisherDisplayName)).
  Replace('{{DISPLAY_NAME}}', (Escape-Xml $id.displayName)).
  Replace('{{VERSION}}', $version)
$utf8 = New-Object Text.UTF8Encoding $false
[IO.File]::WriteAllText((Join-Path $layout 'AppxManifest.xml'), $manifest, $utf8)

# resources.pri lets Windows pick the scale / targetsize variants of the images
$priconfig = Join-Path $bundle 'priconfig.xml'
& $makepri createconfig /cf $priconfig /dq zh-CN_en-US /pv 10.0.0 /o | Out-Null
if ($LASTEXITCODE -ne 0) { throw "makepri createconfig failed ($LASTEXITCODE)" }
& $makepri new /pr $layout /cf $priconfig /mn (Join-Path $layout 'AppxManifest.xml') /of (Join-Path $layout 'resources.pri') /o | Out-Null
if ($LASTEXITCODE -ne 0) { throw "makepri new failed ($LASTEXITCODE)" }

if ($Register) {
  Add-AppxPackage -Register (Join-Path $layout 'AppxManifest.xml')
  Write-Output "Registered $($id.name) $version from $layout"
  return
}

$msix = Join-Path $bundle "Lens_${version}_x64.msix"
& $makeappx pack /o /d $layout /p $msix | Out-Null
if ($LASTEXITCODE -ne 0) { throw "makeappx pack failed ($LASTEXITCODE)" }
Write-Output $msix
