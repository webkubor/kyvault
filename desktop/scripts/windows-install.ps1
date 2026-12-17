param([Parameter(Mandatory)][string]$Installer)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows') { throw 'Use an isolated hosted runner' }
$env:KYVAULT_NO_TELEMETRY = '1'
$dir = Join-Path $env:RUNNER_TEMP 'KyTest'
$setupProcess = Start-Process (Resolve-Path $Installer).Path -ArgumentList "/S /D=$dir" -Wait -PassThru
if ($setupProcess.ExitCode -ne 0) { throw "Install failed $($setupProcess.ExitCode)" }
Get-ChildItem $dir
$exe = Get-ChildItem $dir -Filter *.exe | Where-Object Name -notmatch 'uninstall' | Select-Object -First 1
if (!$exe) { throw 'Missing installed executable' }
$app = Start-Process $exe.FullName -PassThru
try {
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep 1
    $app.Refresh()
    if ($app.HasExited) { throw "Early exit $($app.ExitCode)" }
    $web = Get-CimInstance Win32_Process -Filter "ParentProcessId=$($app.Id) AND Name='msedgewebview2.exe'"
    if ($web -and $app.MainWindowHandle -ne 0 -and $app.Responding) { break }
  }
  if ($i -eq 30) { throw 'No responsive window with WebView2' }
  Start-Sleep 4
  $app.Refresh()
  if ($app.HasExited -or !$app.Responding) { throw 'Startup failed' }
  Write-Host "Responsive window $($app.MainWindowTitle), WebView2 PID $($web.ProcessId)"
} finally {
  if (!$app.HasExited) { Stop-Process -Id $app.Id -Force; $app.WaitForExit() }
}
$uninstall = Start-Process "$dir\uninstall.exe" -ArgumentList '/S' -PassThru -Wait
if ($uninstall.ExitCode -ne 0 -or (Test-Path $exe.FullName)) { throw 'Uninstall failed' }
Write-Host 'Uninstall verified'
