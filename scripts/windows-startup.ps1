# Starts iqPOS automatically when you sign in to Windows (no terminal needed).
#
#   1. Build once (and after every update):   npm run build
#   2. Run this script once in PowerShell:     powershell -ExecutionPolicy Bypass -File scripts\windows-startup.ps1
#   3. Open the POS at  http://localhost:3001  (the API also serves the app in production)
#
# Remove it again with:  Unregister-ScheduledTask -TaskName "iqPOS" -Confirm:$false
# It runs `npm start` (NODE_ENV=production): one server on API_PORT that serves the app, the API and the
# daily database backups. Stop any `npm run dev` first, or the two will fight over the port.

$ErrorActionPreference = "Stop"
$project = Split-Path -Parent $PSScriptRoot
$npm = (Get-Command npm.cmd -ErrorAction Stop).Source

if (-not (Test-Path (Join-Path $project "dist\index.html"))) {
  Write-Host "No build found. Run 'npm run build' in $project first." -ForegroundColor Yellow
  exit 1
}

$action = New-ScheduledTaskAction -Execute $npm -Argument "start" -WorkingDirectory $project
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)

Register-ScheduledTask -TaskName "iqPOS" -Action $action -Trigger $trigger -Settings $settings -Description "iqPOS server (npm start in $project)" -Force | Out-Null
Write-Host "Done. The POS now starts when $env:USERNAME signs in. Start it now with: Start-ScheduledTask -TaskName 'iqPOS'" -ForegroundColor Green
