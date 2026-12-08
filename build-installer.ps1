# Builds the Windows installer (Tauri, Rust) and the auto-update files into dist\:
#   TarkovCompanion-Setup-<version>.exe      installer
#   TarkovCompanion-Setup-<version>.exe.sig  updater signature (minisign)
#   latest.json                              what installed apps read to find the new version
# The version comes from src-tauri\tauri.conf.json. The signing key is read from
# %USERPROFILE%\.tauri\tarkov-companion.key (never commit it; back it up: without it
# installed apps cannot accept new versions).
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$conf = Get-Content (Join-Path $root 'src-tauri\tauri.conf.json') -Raw | ConvertFrom-Json
$ver = $conf.version
$env:Path += ";$env:USERPROFILE\.cargo\bin"
# CI passes the key in TAURI_SIGNING_PRIVATE_KEY (a repository secret); locally it comes from the key file
if (-not $env:TAURI_SIGNING_PRIVATE_KEY) {
  $keyFile = Join-Path $env:USERPROFILE '.tauri\tarkov-companion.key'
  if (-not (Test-Path $keyFile)) { throw "Signing key not found: $keyFile" }
  $env:TAURI_SIGNING_PRIVATE_KEY = Get-Content $keyFile -Raw
}
if (-not $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD) { $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = '' }

Push-Location $root
try {
  npx tauri build
  if ($LASTEXITCODE -ne 0) { throw "tauri build failed ($LASTEXITCODE)" }
} finally { Pop-Location }

$bundle = Join-Path $root 'target\release\bundle\nsis'
$exe = Get-ChildItem $bundle -Filter "*_${ver}_x64-setup.exe" | Select-Object -First 1
if (-not $exe) { throw "Installer not found in $bundle" }
$dist = Join-Path $root 'dist'
New-Item -ItemType Directory -Force $dist | Out-Null
# no spaces in the release file name (GitHub would rename it)
$name = "TarkovCompanion-Setup-$ver.exe"
Copy-Item $exe.FullName (Join-Path $dist $name) -Force
Copy-Item "$($exe.FullName).sig" (Join-Path $dist "$name.sig") -Force

# update notes: this version's section of CHANGELOG.md (the updater can show them)
$cl = Get-Content (Join-Path $root 'CHANGELOG.md') -Encoding UTF8
$at = [array]::FindIndex($cl, [Predicate[string]] { param($l) $l -like "## $ver *" -or $l -eq "## $ver" })
$notes = if ($at -ge 0) { ($cl[($at + 1)..($cl.Count - 1)] | ForEach-Object -Begin { $stop = $false } -Process { if ($_ -like '## *') { $stop = $true }; if (-not $stop -and $_.Trim()) { $_ } }) -join "`n" } else { "Tarkov Companion v$ver" }
$repo = 'bulutcan99/TarkovCompanion'
$latest = [ordered]@{
  version   = $ver
  notes     = $notes
  pub_date  = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  platforms = [ordered]@{
    'windows-x86_64' = [ordered]@{
      signature = (Get-Content "$($exe.FullName).sig" -Raw).Trim()
      url       = "https://github.com/$repo/releases/download/v$ver/$name"
    }
  }
}
$json = $latest | ConvertTo-Json -Depth 5
[IO.File]::WriteAllText((Join-Path $dist 'latest.json'), $json, (New-Object Text.UTF8Encoding $false))

Get-ChildItem $dist -Include "$name", "$name.sig", 'latest.json' -Recurse | Select-Object Name, @{ n = 'MB'; e = { [math]::Round($_.Length / 1MB, 2) } }
Write-Host "Release: tag v$ver on GitHub, upload the three files above."
