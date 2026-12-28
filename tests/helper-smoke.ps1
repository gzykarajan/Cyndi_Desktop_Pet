<#
  End-to-end smoke test for the Cyndi helper's window state, pipe commands,
  overlay return-to-base behavior and frame captures. Does not require DSH.

  Run with PowerShell 7:
    pwsh -File tests/helper-smoke.ps1
#>
param(
  [string]$PackageDir = (Split-Path -Parent $PSScriptRoot)
)

$ErrorActionPreference = 'Stop'
$pipeName = 'dsh-cyndi-desktop-pet-v1'
$artifacts = Join-Path $PackageDir 'tests\artifacts'
$errors = Join-Path $env:TEMP 'cyndi-helper-smoke.err.txt'
$output = Join-Path $env:TEMP 'cyndi-helper-smoke.out.txt'
New-Item -ItemType Directory -Force -Path $artifacts | Out-Null
Remove-Item -LiteralPath $errors, $output -ErrorAction SilentlyContinue

function Invoke-PetCommand([string]$Command, [int]$TimeoutMs = 2500) {
  $client = [System.IO.Pipes.NamedPipeClientStream]::new('.', $pipeName, [System.IO.Pipes.PipeDirection]::InOut)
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

function Wait-Status([string]$Pattern, [int]$TimeoutMs = 8000, [string]$What = $Pattern) {
  $deadline = [DateTime]::UtcNow.AddMilliseconds($TimeoutMs)
  $last = ''
  while ([DateTime]::UtcNow -lt $deadline) {
    try { $last = Invoke-PetCommand 'status' } catch { $last = "pipe-error: $($_.Exception.Message)" }
    if ($last -match $Pattern) { return $last }
    Start-Sleep -Milliseconds 90
  }
  throw "timed out waiting for $What; last status: $last"
}

$ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$start = Join-Path $PackageDir 'helper\start.ps1'
$petJson = Join-Path $PackageDir 'assets\pet.json'

$existing = ''
try { $existing = Invoke-PetCommand 'status' 300 } catch { }
if ($existing) {
  throw "a Cyndi helper is already running ($existing). Disable the DSH plugin or quit it from the tray before running helper-smoke."
}

$argList = @(
  '-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
  '-File', $start, '-PetJson', $petJson, '-ParentPid', [string]$PID
)
$proc = Start-Process -FilePath $ps -ArgumentList $argList -PassThru -WindowStyle Hidden -RedirectStandardError $errors -RedirectStandardOutput $output

try {
  $ready = $false
  $deadline = [DateTime]::UtcNow.AddSeconds(35)
  while ([DateTime]::UtcNow -lt $deadline) {
    if ($proc.HasExited) {
      $errText = if (Test-Path -LiteralPath $errors) { Get-Content -LiteralPath $errors -Raw -ErrorAction SilentlyContinue } else { '' }
      throw "helper exited early with $($proc.ExitCode): $errText"
    }
    try {
      if ((Invoke-PetCommand 'ping' 500) -eq 'pong') { $ready = $true; break }
    }
    catch { }
    Start-Sleep -Milliseconds 200
  }
  if (-not $ready) { throw "helper did not open $pipeName" }

  $status = Wait-Status 'visible=True base=idle overlay=False clip=idle' 9000 'initial idle after greeting'
  Write-Host "ok initial: $status"

  if ((Invoke-PetCommand 'bogus') -ne 'error unknown bogus') { throw 'unknown command should return an error' }
  if ((Invoke-PetCommand 'base nonsense') -ne 'error base') { throw 'invalid base should return an error' }
  Write-Host 'ok invalid commands are rejected without breaking the pipe'

  $null = Invoke-PetCommand 'base thinking'
  $status = Wait-Status 'base=thinking overlay=False clip=thinking' 3000 'thinking base'
  Write-Host "ok base thinking"

  foreach ($action in @('happy', 'cheer', 'shy', 'heart')) {
    $null = Invoke-PetCommand "action $action"
    $status = Wait-Status "overlay=True clip=$action" 1800 "overlay $action"
    $capture = Join-Path $artifacts "$action.png"
    $null = Invoke-PetCommand "capture $capture"
    $status = Wait-Status 'base=thinking overlay=False clip=thinking' 5000 "return from $action"
    Write-Host "ok overlay $action -> base thinking"
  }

  $null = Invoke-PetCommand 'done'
  $status = Wait-Status 'base=idle overlay=True clip=done' 1800 'done overlay'
  $null = Invoke-PetCommand "capture $(Join-Path $artifacts 'done.png')"
  $status = Wait-Status 'base=idle overlay=False clip=idle' 5000 'done return'
  Write-Host "ok done -> base idle"

  $null = Invoke-PetCommand 'action greeting'
  $status = Wait-Status 'base=idle overlay=True clip=greeting' 1800 'greeting overlay'
  $null = Invoke-PetCommand "capture $(Join-Path $artifacts 'greeting.png')"
  $status = Wait-Status 'base=idle overlay=False clip=idle' 5000 'greeting return'
  Write-Host "ok greeting -> base idle"

  $null = Invoke-PetCommand 'hide'
  $status = Wait-Status 'visible=False base=idle' 2000 'hide'
  $null = Invoke-PetCommand 'base thinking'
  $status = Wait-Status 'visible=False base=thinking' 2000 'hidden base state'
  $null = Invoke-PetCommand 'action happy'
  Start-Sleep -Milliseconds 250
  $status = Invoke-PetCommand 'status'
  if ($status -notmatch 'visible=False base=thinking overlay=False') {
    throw "an action while hidden should not play: $status"
  }
  $null = Invoke-PetCommand 'show'
  $status = Wait-Status 'visible=True base=thinking overlay=True clip=greeting' 2500 'summon greeting over thinking base'
  $status = Wait-Status 'visible=True base=thinking overlay=False clip=thinking' 5000 'return to thinking after summon greeting'
  $null = Invoke-PetCommand 'base idle'
  $status = Wait-Status 'visible=True base=idle overlay=False clip=idle' 2500 'back to idle'
  Write-Host "ok hidden, show and base restoration"

  $null = Invoke-PetCommand 'say smoke bubble'
  $status = Wait-Status 'bubble' 2000 'bubble text'
  Write-Host 'ok say shows a bubble'

  $null = Invoke-PetCommand 'base thinking'
  $status = Wait-Status 'visible=True base=thinking overlay=False clip=thinking' 2500 'thinking before base switch test'
  $null = Invoke-PetCommand 'action cheer'
  $status = Wait-Status 'overlay=True clip=cheer' 1800 'cheer overlay before base switch'
  $null = Invoke-PetCommand 'base idle'
  $status = Wait-Status 'base=idle overlay=True clip=cheer' 1000 'base switch while overlay is active'
  $status = Wait-Status 'base=idle overlay=False clip=idle' 5000 'return to the new base after overlay'
  Write-Host 'ok base change during overlay returns to the new base'

  $null = Invoke-PetCommand 'quit'
  if (-not $proc.WaitForExit(5000)) { throw 'helper did not exit after quit' }
  Write-Host 'ok graceful quit'

  Write-Host 'All helper smoke checks passed.'
}
catch {
  Write-Host "FAILED: $_"
  throw
}
finally {
  try { $null = Invoke-PetCommand 'quit' 500 } catch { }
  Start-Sleep -Milliseconds 500
  if ($proc -and -not $proc.HasExited) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue }
  Remove-Item -LiteralPath $errors, $output -ErrorAction SilentlyContinue
}
