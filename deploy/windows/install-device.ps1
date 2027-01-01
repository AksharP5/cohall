param(
  [Parameter(Mandatory = $true)][string]$NodeExecutable,
  [Parameter(Mandatory = $true)][string]$Entrypoint,
  [Parameter(Mandatory = $true)][string]$ConfigurationPath,
  [string]$PnpmHome,
  [string]$PnpmExecutable,
  [string]$PnpmStoreDir,
  [string]$PnpmGlobalDir,
  [string]$PnpmGlobalBinDir
)

$ErrorActionPreference = "Stop"

function Quote-Literal([string]$Value) {
  return "'" + ($Value -replace "(['\u2018-\u201B])", '$1$1') + "'"
}

$pnpmEnvironment = if ($PnpmHome) {
  "`$env:PNPM_HOME = $(Quote-Literal $PnpmHome)`r`n`$env:PATH = $(Quote-Literal ((Join-Path $PnpmHome 'bin') + ';' + $PnpmHome)) + ';' + `$env:PATH`r`n"
} else { "" }

if ($PnpmExecutable) {
  $pnpmEnvironment += "`$env:COHALL_PNPM_EXECUTABLE = $(Quote-Literal $PnpmExecutable)`r`n"
}

if ($PnpmStoreDir) {
  $pnpmEnvironment += "`$env:COHALL_PNPM_STORE_DIR = $(Quote-Literal $PnpmStoreDir)`r`n"
}
if ($PnpmGlobalDir) {
  $pnpmEnvironment += "`$env:COHALL_PNPM_GLOBAL_DIR = $(Quote-Literal $PnpmGlobalDir)`r`n"
}
if ($PnpmGlobalBinDir) {
  $pnpmEnvironment += "`$env:COHALL_PNPM_GLOBAL_BIN_DIR = $(Quote-Literal $PnpmGlobalBinDir)`r`n`$env:PATH = $(Quote-Literal $PnpmGlobalBinDir) + ';' + `$env:PATH`r`n"
}

# Task Scheduler retries a task that fails to start, but not a worker that crashes later.
$bootstrap = @"
`$ErrorActionPreference = 'Stop'
`$env:COHALL_CONFIG = $(Quote-Literal $ConfigurationPath)
${pnpmEnvironment}`$env:PATH = $(Quote-Literal (Split-Path -Parent $NodeExecutable)) + ';' + `$env:PATH
while (`$true) {
  & $(Quote-Literal $NodeExecutable) $(Quote-Literal $Entrypoint) device
  if (`$LASTEXITCODE -eq 0) { exit 0 }
  Start-Sleep -Seconds 3
}
"@
$encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($bootstrap))
$powerShell = [Diagnostics.Process]::GetCurrentProcess().MainModule.FileName
# Windows Terminal only minimizes a window that PowerShell hides, and closing it stops the worker.
$action = New-ScheduledTaskAction -Execute (Join-Path ([Environment]::SystemDirectory) 'conhost.exe') -Argument "--headless `"$powerShell`" -NoLogo -NoProfile -NonInteractive -EncodedCommand $encoded"
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
# The default, 7, is below normal. A busy computer can then starve the worker and its agents.
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit (New-TimeSpan -Days 3650) `
  -Priority 4 `
  -RestartCount 999 `
  -RestartInterval (New-TimeSpan -Minutes 1) `
  -MultipleInstances IgnoreNew

Register-ScheduledTask `
  -TaskName "Cohall Device" `
  -Description "Connect this device to the configured Cohall relay" `
  -Action $action `
  -Trigger $trigger `
  -Settings $settings `
  -Force | Out-Null

Write-Output "Cohall Device scheduled task installed."
