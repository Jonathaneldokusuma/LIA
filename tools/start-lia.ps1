$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$webLog = Join-Path $root 'lia-web.log'

Set-Location -LiteralPath $root

$webProcesses = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
    $_.CommandLine -and $_.CommandLine -match 'server\.js' -and $_.CommandLine -match [regex]::Escape($root)
}
foreach ($process in $webProcesses) {
    Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
}

$helperScript = Join-Path $root 'games\arknights\start-service.ps1'
Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$helperScript`""

Start-Process powershell.exe -WindowStyle Hidden -WorkingDirectory $root -ArgumentList "-NoProfile -Command `"node server.js *> '$webLog'`""

Start-Sleep -Seconds 2
Start-Process 'http://127.0.0.1:4173'
Write-Host 'Lia started at http://127.0.0.1:4173'
Write-Host 'The Arknights helper may show a Windows admin prompt. Accept it when asked.'
