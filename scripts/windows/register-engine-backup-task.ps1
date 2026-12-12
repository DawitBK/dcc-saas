<#
 Registers the nightly engine copy (backup-engine-host.ps1) as a Windows scheduled task on the ENGINE HOST (premortem PM-03).
 Run once, in an Administrator PowerShell, on the host:
   powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\register-engine-backup-task.ps1 -Destination \\server\share\engine-backup
 The task runs at 02:30 every night AND 10 minutes after every start, with "run as soon as possible after a missed start", so a laptop that was
 asleep or off at 02:30 makes the copy up when it is next on. It runs as the user who registers it (the share's credentials are that user's), hidden,
 at normal priority (Priority 4: the default priority starves on this class of machine, and a hidden window needs conhost --headless).
 -Remove unregisters it. Nothing else is changed.
#>
param(
  [Parameter(Mandatory = $true)][string]$Destination,
  [string]$TaskName = 'DCC-Engine-Host-Backup',
  [switch]$Remove
)
$ErrorActionPreference = 'Stop'

if ($Remove) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "PASS  $TaskName removed"
  exit 0
}

$script = Join-Path $PSScriptRoot 'backup-engine-host.ps1'
if (-not (Test-Path -LiteralPath $script)) { Write-Host "FAIL  $script not found"; exit 1 }

$arguments = "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$script`" -Destination `"$Destination`""
$action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument $arguments
$triggers = @(
  (New-ScheduledTaskTrigger -Daily -At '02:30'),
  (New-ScheduledTaskTrigger -AtLogOn)
)
# 10 minutes after logon, so Docker inside WSL is up before the copy starts.
$triggers[1].Delay = 'PT10M'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -Priority 4 -ExecutionTimeLimit (New-TimeSpan -Hours 2)
$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $triggers -Settings $settings -Principal $principal -Force | Out-Null
Write-Host "PASS  $TaskName registered: 02:30 daily and 10 minutes after logon, copying to $Destination"
Write-Host 'INFO  Test it once now: Start-ScheduledTask -TaskName ' $TaskName ', then look for the engine-<date> folder.'
exit 0
