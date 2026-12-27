<#
  Convert the two supplied sound files into PCM WAV so System.Media.SoundPlayer
  can play them without any extra Windows or .NET component.
#>
param(
  [string]$Ffmpeg = 'ffmpeg',
  [string]$PackageDir = ''
)

$ErrorActionPreference = 'Stop'
if (-not $PackageDir) { $PackageDir = Split-Path -Parent $PSScriptRoot }
$sourceDir = Join-Path $PackageDir 'sound'
$outDir = Join-Path $PackageDir 'assets\sounds'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$greeting = Join-Path $sourceDir 'CyndiGreeting.mp3'
$finish = Join-Path $sourceDir 'CyndiFinish.wav'
if (-not (Test-Path -LiteralPath $greeting)) { throw "missing $greeting" }
if (-not (Test-Path -LiteralPath $finish)) { throw "missing $finish" }

& $Ffmpeg -y -hide_banner -loglevel error -i $greeting -ac 1 -ar 44100 -c:a pcm_s16le (Join-Path $outDir 'greeting.wav')
if ($LASTEXITCODE -ne 0) { throw 'failed to convert greeting sound' }
& $Ffmpeg -y -hide_banner -loglevel error -i $finish -ac 1 -ar 44100 -c:a pcm_s16le (Join-Path $outDir 'done.wav')
if ($LASTEXITCODE -ne 0) { throw 'failed to convert finish sound' }

Get-ChildItem -LiteralPath $outDir -Filter '*.wav' | Select-Object Name, Length | Format-Table -AutoSize
