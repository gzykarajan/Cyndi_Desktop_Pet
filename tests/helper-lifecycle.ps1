<#
  Lifecycle checks for the Cyndi helper: single-instance behavior, parent
  watchdog, and diagnostic capture. Does not require DSH.

  Run with PowerShell 7:
    pwsh -File tests/helper-lifecycle.ps1
#>
param(
  [string]$PackageDir = (Split-Path -Parent $PSScriptRoot)
)

$ErrorActionPreference = 'Stop'
$pipeName = 'dsh-cyndi-desktop-pet-v1'
$ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$start = Join-Path $PackageDir 'helper\start.ps1'
$petJson = Join-Path $PackageDir 'assets\pet.json'

function Invoke-PetCommand([string]$Command, [int]$TimeoutMs = 2500, [string]$Name = $pipeName) {
  $client = [System.IO.Pipes.NamedPipeClientStream]::new('.', $Name, [System.IO.Pipes.PipeDirection]::InOut)
  try {
    $client.Connect($TimeoutMs)
    $writer = [System.IO.StreamWriter]::new($client, [System.Text.UTF8Encoding]::new($false), 1024, $true)
    $writer.WriteLine($Command)
    $writer.Flush()
    $reader = [System.IO.StreamReader]::new($client, [System.Text.UTF8Encoding]::new($false), $false, 1024, $true)
    return $reader.ReadLine()
  }
  finally {
    $client.Dispose()
  }
}

function Wait-PipeReady([int]$TimeoutMs = 35000, [string]$Name = $pipeName) {
  $deadline = [DateTime]::UtcNow.AddMilliseconds($TimeoutMs)
  while ([DateTime]::UtcNow -lt $deadline) {
    try {
      if ((Invoke-PetCommand 'ping' 500 $Name) -eq 'pong') { return }
    }
    catch { }
    Start-Sleep -Milliseconds 150
  }
  throw "helper did not open $Name"
}

function Wait-PipeGone([int]$TimeoutMs = 8000, [string]$Name = $pipeName) {
  $deadline = [DateTime]::UtcNow.AddMilliseconds($TimeoutMs)
  while ([DateTime]::UtcNow -lt $deadline) {
    try {
      $null = Invoke-PetCommand 'status' 250 $Name
    }
    catch {
      return
    }
    Start-Sleep -Milliseconds 100
  }
  throw 'helper was still accepting commands'
}

function Start-Helper([int]$ParentPidArg, [string]$Tag, [string]$PipeNameArg = '') {
  $out = Join-Path $env:TEMP "cyndi-lifecycle-$Tag.out.txt"
  $err = Join-Path $env:TEMP "cyndi-lifecycle-$Tag.err.txt"
  Remove-Item -LiteralPath $out, $err -ErrorAction SilentlyContinue
  $argList = @(
    '-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
    '-File', $start, '-PetJson', $petJson, '-ParentPid', [string]$ParentPidArg
  )
  if ($PipeNameArg) { $argList += @('-PipeName', $PipeNameArg) }
  return Start-Process -FilePath $ps -ArgumentList $argList -PassThru -WindowStyle Hidden -RedirectStandardError $err -RedirectStandardOutput $out
}

function Remove-Process([System.Diagnostics.Process]$Process) {
  if ($Process -and -not $Process.HasExited) {
    Stop-Process -Id $Process.Id -Force -ErrorAction SilentlyContinue
  }
}

$existing = ''
try { $existing = Invoke-PetCommand 'status' 300 } catch { }
if ($existing) {
  throw "a Cyndi helper is already running ($existing). Quit it before running helper-lifecycle."
}

$dummy = $null
$first = $null
$second = $null
$isoA = $null
$isoB = $null
$diagProc = $null
$diagDir = Join-Path $env:TEMP ("cyndi-diag-" + [guid]::NewGuid().ToString('N'))
$diagOut = Join-Path $env:TEMP 'cyndi-lifecycle-diag.out.txt'
$diagErr = Join-Path $env:TEMP 'cyndi-lifecycle-diag.err.txt'

try {
  $dummy = Start-Process -FilePath $ps -ArgumentList @('-NoProfile', '-Command', 'Start-Sleep -Seconds 120') -PassThru -WindowStyle Hidden
  $first = Start-Helper -ParentPidArg $dummy.Id -Tag 'first'
  Wait-PipeReady
  $status = Invoke-PetCommand 'status'
  Write-Host "ok first helper started: $status"

  $second = Start-Helper -ParentPidArg $PID -Tag 'second'
  if (-not $second.WaitForExit(15000)) { throw 'second helper did not exit as already-running' }
  if ($second.ExitCode -ne 0) { throw "second helper exited with $($second.ExitCode) instead of already-running" }
  $status = Invoke-PetCommand 'status'
  if ($status -notmatch 'visible=True') { throw "existing helper should stay alive: $status" }
  Write-Host 'ok single-instance guard keeps the first helper alive'

  Stop-Process -Id $dummy.Id -Force -ErrorAction SilentlyContinue
  $dummy = $null
  if (-not $first.WaitForExit(12000)) { throw 'helper did not exit after its parent process ended' }
  Wait-PipeGone 3000
  Write-Host 'ok parent watchdog stops the helper'

  $isoNameA = 'dsh-cyndi-desktop-pet-v1-iso-a'
  $isoNameB = 'dsh-cyndi-desktop-pet-v1-iso-b'
  $isoA = Start-Helper -ParentPidArg $PID -Tag 'iso-a' -PipeNameArg $isoNameA
  $isoB = Start-Helper -ParentPidArg $PID -Tag 'iso-b' -PipeNameArg $isoNameB
  Wait-PipeReady -Name $isoNameA
  Wait-PipeReady -Name $isoNameB
  $statusA = Invoke-PetCommand 'status' 2500 $isoNameA
  $statusB = Invoke-PetCommand 'status' 2500 $isoNameB
  if ($statusA -notmatch 'visible=True' -or $statusB -notmatch 'visible=True') {
    throw "isolated helpers should both be visible: A=$statusA B=$statusB"
  }
  $null = Invoke-PetCommand 'quit' 500 $isoNameA
  if (-not $isoA.WaitForExit(5000)) { throw 'isolated helper A did not quit' }
  Wait-PipeGone -TimeoutMs 3000 -Name $isoNameA
  $statusB = Invoke-PetCommand 'status' 2500 $isoNameB
  if ($statusB -notmatch 'visible=True') { throw "isolated helper B should remain alive: $statusB" }
  $null = Invoke-PetCommand 'quit' 500 $isoNameB
  if (-not $isoB.WaitForExit(5000)) { throw 'isolated helper B did not quit' }
  Wait-PipeGone -TimeoutMs 3000 -Name $isoNameB
  Write-Host 'ok different pipe names isolate independent helper instances'

  Remove-Item -LiteralPath $diagOut, $diagErr -ErrorAction SilentlyContinue
  $diagArgs = @(
    '-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
    '-File', $start, '-PetJson', $petJson, '-Diag', $diagDir
  )
  $diagProc = Start-Process -FilePath $ps -ArgumentList $diagArgs -PassThru -WindowStyle Hidden -RedirectStandardError $diagErr -RedirectStandardOutput $diagOut
  if (-not $diagProc.WaitForExit(30000)) { throw 'diagnostic helper did not exit' }
  if ($diagProc.ExitCode -ne 0) {
    $errText = if (Test-Path -LiteralPath $diagErr) { Get-Content -LiteralPath $diagErr -Raw -ErrorAction SilentlyContinue } else { '' }
    throw "diagnostic helper failed with $($diagProc.ExitCode): $errText"
  }
  $diagText = Get-Content -LiteralPath (Join-Path $diagDir 'diag.txt') -Raw
  if ($diagText -notmatch 'window=visible=True' -or $diagText -notmatch 'dump=canvas\.png') {
    throw "unexpected diagnostic output: $diagText"
  }
  $canvas = Get-Item -LiteralPath (Join-Path $diagDir 'canvas.png')
  if ($canvas.Length -le 1000) { throw 'diagnostic canvas is empty' }
  Write-Host "ok diagnostics wrote diag.txt and canvas.png ($($canvas.Length) bytes)"

  Write-Host 'All helper lifecycle checks passed.'
}
catch {
  Write-Host "FAILED: $_"
  throw
}
finally {
  try { $null = Invoke-PetCommand 'quit' 500 } catch { }
  foreach ($isoName in 'dsh-cyndi-desktop-pet-v1-iso-a', 'dsh-cyndi-desktop-pet-v1-iso-b') {
    try { $null = Invoke-PetCommand 'quit' 300 $isoName } catch { }
  }
  Start-Sleep -Milliseconds 300
  Remove-Process $first
  Remove-Process $second
  Remove-Process $isoA
  Remove-Process $isoB
  Remove-Process $diagProc
  Remove-Process $dummy
  Remove-Item -LiteralPath $diagDir -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $diagOut, $diagErr -ErrorAction SilentlyContinue
  foreach ($tag in 'first', 'second', 'iso-a', 'iso-b') {
    Remove-Item -LiteralPath (Join-Path $env:TEMP "cyndi-lifecycle-$tag.out.txt"), (Join-Path $env:TEMP "cyndi-lifecycle-$tag.err.txt") -ErrorAction SilentlyContinue
  }
}
