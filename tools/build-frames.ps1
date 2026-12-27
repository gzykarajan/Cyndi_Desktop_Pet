<#
  Bake the eight transparent WebM clips into PNG frame sequences that the
  Cyndi helper can draw with GDI+.

  Build-time requirements (not runtime): PowerShell 7 and FFmpeg.
  Usage:
    pwsh -File tools/build-frames.ps1
    pwsh -File tools/build-frames.ps1 -Ffmpeg C:\path\to\ffmpeg.exe
#>
param(
  [string]$Ffmpeg = 'ffmpeg',
  [string]$SourceDir = '',
  [string]$PackageDir = '',
  [int]$CropX = 158,
  [int]$CropY = 0,
  [int]$CropW = 306,
  [int]$CropH = 748,
  [int]$ArtW = 132,
  [int]$ArtH = 320,
  [int]$PadLeft = 14
)

$ErrorActionPreference = 'Stop'
if (-not $PackageDir) { $PackageDir = Split-Path -Parent $PSScriptRoot }
if (-not $SourceDir) { $SourceDir = Join-Path $PackageDir 'gif' }

$toolsDir = Join-Path $PackageDir 'tools'
$assetsDir = Join-Path $PackageDir 'assets'
$framesDir = Join-Path $assetsDir 'frames'
$clips = [System.IO.File]::ReadAllText((Join-Path $toolsDir 'clips.json'), [System.Text.Encoding]::UTF8) | ConvertFrom-Json
$template = [System.IO.File]::ReadAllText((Join-Path $toolsDir 'pet.template.json'), [System.Text.Encoding]::UTF8) | ConvertFrom-Json

$outW = [int]$template.canvas.width
$outH = [int]$template.canvas.height
if ($ArtW + 2 * $PadLeft -ne $outW) { throw "canvas width $outW does not match ArtW $ArtW + 2*PadLeft $PadLeft" }
if ($ArtH -ne $outH) { throw "canvas height $outH does not match ArtH $ArtH" }
if (-not (Get-Command $Ffmpeg -ErrorAction SilentlyContinue) -and -not (Test-Path -LiteralPath $Ffmpeg)) {
  throw "ffmpeg not found: $Ffmpeg"
}

New-Item -ItemType Directory -Force -Path $assetsDir | Out-Null
if (Test-Path -LiteralPath $framesDir) { Remove-Item -LiteralPath $framesDir -Recurse -Force }
New-Item -ItemType Directory -Force -Path $framesDir | Out-Null

$clipList = @()
$groupMap = [ordered]@{}
$totalFrames = 0
$totalBytes = 0L

foreach ($clip in $clips) {
  $src = Join-Path $SourceDir $clip.src
  if (-not (Test-Path -LiteralPath $src)) { throw "missing source clip: $($clip.src)" }
  $outDir = Join-Path $framesDir $clip.id
  New-Item -ItemType Directory -Force -Path $outDir | Out-Null

  $vf = "crop=${CropW}:${CropH}:${CropX}:${CropY},scale=${ArtW}:${ArtH}:flags=lanczos,fps=$($clip.fps),pad=${outW}:${outH}:${PadLeft}:0:color=0x00000000"
  $ffArgs = @(
    '-y', '-hide_banner', '-loglevel', 'error',
    '-c:v', 'libvpx-vp9', '-i', $src,
    '-vf', $vf,
    '-pix_fmt', 'rgba', '-an', '-sn', '-dn',
    '-compression_level', '9', (Join-Path $outDir '%04d.png')
  )
  & $Ffmpeg @ffArgs
  if ($LASTEXITCODE -ne 0) { throw "ffmpeg failed for $($clip.id)" }

  $frames = @(Get-ChildItem -LiteralPath $outDir -Filter '*.png' | Sort-Object Name)
  if ($frames.Count -eq 0) { throw "no frames generated for $($clip.id)" }
  $bytes = ($frames | Measure-Object Length -Sum).Sum
  $totalFrames += $frames.Count
  $totalBytes += $bytes
  Write-Host ("ok    {0,-10} {1,3} frames  {2,7:N0} KB  <- {3}" -f $clip.id, $frames.Count, ($bytes / 1KB), $clip.label)

  $clipList += [ordered]@{
    id = $clip.id
    label = $clip.label
    dir = "frames/$($clip.id)"
    fps = [int]$clip.fps
    loop = [bool]$clip.loop
    hold = $false
    frames = $frames.Count
    group = $clip.group
  }
  if (-not $groupMap.Contains($clip.group)) { $groupMap[$clip.group] = @() }
  $groupMap[$clip.group] += $clip.id
}

$groupMap['click'] = @('shy')
$groupMap['greeting'] = @('greeting')
$groupMap['done'] = @('done')
$groupMap['actions'] = @($clips | Where-Object { $_.group -eq 'action' } | ForEach-Object { $_.id })

$pet = [ordered]@{}
foreach ($p in $template.PSObject.Properties) { $pet[$p.Name] = $p.Value }
$pet['clips'] = $clipList
$pet['groups'] = $groupMap

$json = $pet | ConvertTo-Json -Depth 12
[System.IO.File]::WriteAllText((Join-Path $assetsDir 'pet.json'), $json, (New-Object System.Text.UTF8Encoding($false)))

Write-Host ''
Write-Host ("clips: {0}   frames: {1}   size: {2:N1} MB" -f $clipList.Count, $totalFrames, ($totalBytes / 1MB))
Write-Host ("wrote {0}" -f (Join-Path $assetsDir 'pet.json'))
