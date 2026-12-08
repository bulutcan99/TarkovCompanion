# Publishes a draft release that release.yml built, and updates the beta update feed.
#   powershell -ExecutionPolicy Bypass -File publish-release.ps1 v1.1.0
# A version with a "-" (v1.2.0-beta.1) is published as a pre-release: only apps with
# "Get beta versions" on see it. Anything else becomes GitHub's "latest" release (the stable feed).
# Either way its latest.json is copied to the "beta-channel" release, so beta apps get every version.
param([Parameter(Mandatory)][string]$Tag)
$ErrorActionPreference = 'Stop'
$repo = 'bulutcan99/TarkovCompanion'
$beta = $Tag.Contains('-')

$r = gh release view $Tag --repo $repo --json isDraft,assets | ConvertFrom-Json
if (-not $r.isDraft) { throw "$Tag is not a draft (already published?)" }
$names = $r.assets | ForEach-Object name
if ($names -notcontains 'latest.json') { throw "$Tag has no latest.json" }

if ($beta) { gh release edit $Tag --repo $repo --draft=false --prerelease }
else { gh release edit $Tag --repo $repo --draft=false --prerelease=false --latest }
if ($LASTEXITCODE -ne 0) { throw "publishing $Tag failed" }

# the beta feed: a fixed pre-release that only holds latest.json
$tmp = Join-Path ([IO.Path]::GetTempPath()) "tc-feed-$([guid]::NewGuid())"
New-Item -ItemType Directory $tmp | Out-Null
try {
  gh release download $Tag --repo $repo --pattern latest.json --dir $tmp
  gh release view beta-channel --repo $repo *> $null
  if ($LASTEXITCODE -ne 0) {
    gh release create beta-channel --repo $repo --prerelease --title 'Beta update feed' --notes 'Used by the app''s "Get beta versions" option. Not a download: see the releases above.' (Join-Path $tmp 'latest.json')
  } else {
    gh release upload beta-channel --repo $repo --clobber (Join-Path $tmp 'latest.json')
  }
  if ($LASTEXITCODE -ne 0) { throw 'updating the beta feed failed' }
} finally { Remove-Item -Recurse -Force $tmp }
Write-Host "Published $Tag ($(if ($beta) { 'pre-release, beta feed' } else { 'latest, stable and beta feeds' }))"
