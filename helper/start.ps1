<#
  Launches the Cyndi desktop pet helper.

    start.ps1 -PetJson <package>\assets\pet.json [-ParentPid <pid>] [-Diag <dir>]

  Normally spawned by the DSH cyndi-desktop-pet plugin on Host startup; it can also
  be run by hand to test the pet without DSH. The process stays alive until the
  tray icon's Quit item, a "quit" named-pipe command, or (with -ParentPid) the
  spawning Host exits.

  -Diag writes diag.txt plus a canvas.png dump of what the window composes and
  exits after a few seconds; use it when the pet does not appear.
#>
param(
  [Parameter(Mandatory = $true, Position = 0)][string]$PetJson,
  [string]$Diag = '',
  [int]$ParentPid = 0,
  [string]$PipeName = 'dsh-cyndi-desktop-pet-v1'
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$source = Join-Path $here 'PetApp.cs'
if (-not (Test-Path -LiteralPath $source)) { throw "PetApp.cs not found next to start.ps1: $source" }
if (-not (Test-Path -LiteralPath $PetJson)) { throw "pet.json not found: $PetJson" }

Add-Type -Path $source -ReferencedAssemblies System.Windows.Forms, System.Drawing, System.Web.Extensions, System.Core
if ($Diag) {
  [CyndiPet.PetApp]::Run($PetJson, $Diag, $ParentPid, $PipeName) | Out-Null
} else {
  [CyndiPet.PetApp]::Run($PetJson, $null, $ParentPid, $PipeName) | Out-Null
}
