# Builds the signed installer and latest.json for in-app updates.
#   powershell -ExecutionPolicy Bypass -File scripts\package_update.ps1
# Needs the updater private key (default: %USERPROFILE%\.tauri\lens-updater.key, no password).
# Its public key is plugins.updater.pubkey in src-tauri\tauri.conf.json; never commit the private key.
# Output in src-tauri\target\release\bundle\nsis\:
#   Lens_<version>_x64-setup.exe, Lens_<version>_x64-setup.exe.sig, latest.json
# Upload all three to the GitHub release tagged v<version>; the app reads
# releases/latest/download/latest.json, so the release must be marked latest.
param(
  [string]$KeyPath = (Join-Path $env:USERPROFILE '.tauri\lens-updater.key'),
  [string]$Notes = '',
  [switch]$SkipBuild
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$conf = Get-Content -Raw -Encoding UTF8 (Join-Path $root 'src-tauri\tauri.conf.json') | ConvertFrom-Json
$version = $conf.version
$repo = 'jacknnnbauer/lens'

if (-not $SkipBuild) {
  if (-not (Test-Path $KeyPath)) { throw "Missing updater key $KeyPath" }
  $env:TAURI_SIGNING_PRIVATE_KEY = (Get-Content -Raw $KeyPath).Trim()
  Push-Location $root
  try {
    & pnpm.cmd tauri build --config (Join-Path $root 'src-tauri\tauri.updater.conf.json')
    if ($LASTEXITCODE -ne 0) { throw "tauri build failed ($LASTEXITCODE)" }
  } finally {
    Pop-Location
    Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY -ErrorAction SilentlyContinue
  }
}

$nsis = Join-Path $root 'src-tauri\target\release\bundle\nsis'
$setup = "Lens_${version}_x64-setup.exe"
$sigFile = Join-Path $nsis "$setup.sig"
if (-not (Test-Path $sigFile)) { throw "Missing $sigFile - build with the updater key first" }

$latest = [ordered]@{
  version   = $version
  notes     = $Notes
  pub_date  = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  platforms = [ordered]@{
    'windows-x86_64' = [ordered]@{
      signature = (Get-Content -Raw $sigFile).Trim()
      url       = "https://github.com/$repo/releases/download/v$version/$setup"
    }
  }
}
$out = Join-Path $nsis 'latest.json'
# UTF-8 without BOM: the updater's JSON parser rejects a BOM
[IO.File]::WriteAllText($out, ($latest | ConvertTo-Json -Depth 5), (New-Object Text.UTF8Encoding $false))
Write-Output $out
