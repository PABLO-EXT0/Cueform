param(
  [Parameter(Mandatory=$true)][ValidateSet('clean','AGMusic','Vesper','dual')][string]$Scenario,
  [Parameter(Mandatory=$true)][string]$Adapter,
  [Parameter(Mandatory=$true)][string]$ExpectedVersion,
  [Parameter(Mandatory=$true)][switch]$AllowDisposableRunner
)
# One scenario per fresh GitHub-hosted Windows VM. Never run on a user's computer.
# The test never cleans up by uninstalling a player; the VM is discarded afterwards.
$ErrorActionPreference = 'Stop'
if (-not $AllowDisposableRunner -or $env:GITHUB_ACTIONS -ne 'true' -or
    $env:RUNNER_OS -ne 'Windows' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
  throw 'This test requires an explicitly authorized disposable GitHub-hosted Windows VM.'
}
$root = 'Software\Microsoft\Windows\CurrentVersion\Uninstall'
foreach ($hive in @('CurrentUser','LocalMachine')) {
  foreach ($view in @('Registry32','Registry64')) {
    $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]$hive,[Microsoft.Win32.RegistryView]$view)
    try {
      foreach ($name in @('AGMusic','Vesper','CueformLegacy','Cueform')) {
        $key=$base.OpenSubKey("$root\$name")
        if ($null -ne $key) { $key.Dispose(); throw 'Runner is not clean; refusing to modify any existing player.' }
      }
    } finally { $base.Dispose() }
  }
}
$dataRoots = @((Join-Path $env:APPDATA 'com.agmusic.app'),(Join-Path $env:LOCALAPPDATA 'com.agmusic.app'),
               (Join-Path $env:APPDATA 'com.cueform'),(Join-Path $env:LOCALAPPDATA 'com.cueform'))
foreach ($path in $dataRoots) { if (Test-Path -LiteralPath $path) { throw 'Runner contains player data; refusing.' } }
$testRoot=Join-Path $env:RUNNER_TEMP ('cueform-native-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $testRoot | Out-Null
$fixtures = @{
 AGMusic = @{ Tag='v0.1.18'; Asset='AGMusic_0.1.18_x64-setup.exe'; SHA='cd0579bba7391692251b47c3b537454e5ede14092428141531d5cc7f2a78bb85' }
 Vesper = @{ Tag='v0.1.71'; Asset='Vesper_0.1.71_x64-setup.exe'; SHA='a6ac730d12011c17c6514ba2ecb1dc5e0c9fbea63e7fffb787fe26e662c313f8' }
}
$families = switch ($Scenario) { 'clean' { @() } 'dual' { @('AGMusic','Vesper') } default { @($Scenario) } }
$installed=@{}
foreach ($family in $families) {
 $f=$fixtures[$family];$download=Join-Path $testRoot $f.Asset
 Invoke-WebRequest -Uri "https://github.com/PABLO-EXT0/Cueform/releases/download/$($f.Tag)/$($f.Asset)" -OutFile $download
 if ((Get-FileHash -Algorithm SHA256 $download).Hash.ToLowerInvariant() -ne $f.SHA) { throw 'Historic installer hash mismatch' }
 $destination=Join-Path $testRoot ($family+' custom path')
 $process=Start-Process -FilePath $download -ArgumentList @('/S',"/D=$destination") -Wait -PassThru
 if ($process.ExitCode -ne 0 -or -not (Test-Path -LiteralPath (Join-Path $destination 'agmusic.exe'))) { throw 'Historic install failed' }
 $installed[$family]=$destination
}
# Synthetic fixtures only. No credentials and no real media are read or logged.
foreach ($path in $dataRoots) {
 New-Item -ItemType Directory -Path $path | Out-Null
 [IO.File]::WriteAllText((Join-Path $path 'library-preservation-sentinel.txt'),'Cueform synthetic library and settings sentinel')
}
$env:CUEFORM_TEST_DATABASE=Join-Path $dataRoots[0] 'agmusic.db'
@'
import os,sqlite3
c=sqlite3.connect(os.environ['CUEFORM_TEST_DATABASE'])
c.executescript("CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at INTEGER NOT NULL); INSERT INTO settings VALUES('fixture_theme','gold',1); CREATE TABLE fixture_playlist(id TEXT PRIMARY KEY,title TEXT); INSERT INTO fixture_playlist VALUES('fixture','Preserve this playlist');")
c.commit();c.close()
'@ | python -
if ($LASTEXITCODE -ne 0) { throw 'Failed to seed synthetic settings/library database' }
[IO.File]::WriteAllBytes((Join-Path $dataRoots[0] 'synthetic-audio.bin'),[byte[]](1,2,3,4,5,6))
# Protect a functioning normal Cueform installation at a separate custom path.
$cueform=Join-Path $testRoot 'normal Cueform'
New-Item -ItemType Directory -Path $cueform | Out-Null
[IO.File]::WriteAllText((Join-Path $cueform 'cueform.exe'),'Protected synthetic Cueform installation')
$key=[Microsoft.Win32.Registry]::CurrentUser.CreateSubKey("$root\Cueform")
try { $key.SetValue('InstallLocation','"'+$cueform+'"') } finally { $key.Dispose() }
function Snapshot-Files($paths) {
 $result=@{}
 foreach ($path in $paths) { Get-ChildItem -LiteralPath $path -File -Recurse | ForEach-Object { $result[$_.FullName]=(Get-FileHash -Algorithm SHA256 $_.FullName).Hash } }
 return $result
}
$preserved=Snapshot-Files ($dataRoots+@($cueform))
$dualSnapshot=if ($Scenario -eq 'dual') { Snapshot-Files @($installed.Values) } else { @{} }
function Snapshot-Registrations {
 $rows=@()
 foreach ($view in @('Registry32','Registry64')) {
   $base=[Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::CurrentUser,[Microsoft.Win32.RegistryView]$view)
   try {
     foreach ($name in @('AGMusic','Vesper','CueformLegacy','Cueform')) {
       $key=$base.OpenSubKey("$root\$name")
       if ($null -eq $key) { continue }
       try {
         foreach ($value in ($key.GetValueNames() | Sort-Object)) {
           $rows+= "$view|$name|$value|$($key.GetValue($value))"
         }
       } finally { $key.Dispose() }
     }
   } finally { $base.Dispose() }
 }
 return ($rows -join "`n")
}
$registrationSnapshot=Snapshot-Registrations
$oldHashes=@{}
foreach ($family in $families) { $oldHashes[$family]=(Get-FileHash (Join-Path $installed[$family] 'agmusic.exe')).Hash }
# Observe native uninstaller process starts rather than replacing genuine fixtures.
Register-CimIndicationEvent -Query "SELECT * FROM Win32_ProcessStartTrace WHERE ProcessName='uninstall.exe'" -SourceIdentifier CueformNoUninstaller | Out-Null
try {
 $arguments=@('/S')
 if ($Scenario -ne 'clean') { $arguments=@('/P','/UPDATE') }
 # /R forwarding is covered by template/build checks; avoid starting the app
 # during byte-preservation tests, which intentionally do not test DB migrations.
 $process=Start-Process -FilePath (Resolve-Path $Adapter) -ArgumentList $arguments -Wait -PassThru
 Start-Sleep -Milliseconds 300
 if (@(Get-Event -SourceIdentifier CueformNoUninstaller -ErrorAction SilentlyContinue).Count -ne 0) { throw 'An uninstaller was invoked' }
 if ($Scenario -eq 'dual') {
   if ($process.ExitCode -ne 73) { throw 'Ambiguous dual registration did not fail closed' }
   if ((Snapshot-Registrations) -ne $registrationSnapshot) { throw 'Ambiguous case changed registration state' }
   $afterDual=Snapshot-Files @($installed.Values)
   if ($afterDual.Count -ne $dualSnapshot.Count) { throw 'Ambiguous case added or removed installation files' }
   foreach ($path in $dualSnapshot.Keys) {
     if (-not (Test-Path -LiteralPath $path) -or (Get-FileHash $path).Hash -ne $dualSnapshot[$path]) { throw 'Ambiguous case changed installation files' }
   }
   foreach ($family in $families) {
     if ((Get-FileHash (Join-Path $installed[$family] 'agmusic.exe')).Hash -ne $oldHashes[$family]) { throw 'Ambiguous case replaced a player' }
   }
 } else {
   if ($process.ExitCode -ne 0) { throw "Adapter failed with exit code $($process.ExitCode)" }
   $product=if ($Scenario -eq 'clean') { 'CueformLegacy' } else { $Scenario }
   $key=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey("$root\$product")
   if ($null -eq $key) { throw 'Expected original registration missing' }
   try {
     if ($key.GetValue('DisplayName') -ne 'Cueform' -or $key.GetValue('DisplayVersion') -ne $ExpectedVersion) { throw 'Registration not branded/versioned as Cueform' }
     $target=([string]$key.GetValue('InstallLocation')).Trim('"')
   } finally { $key.Dispose() }
   if ($Scenario -ne 'clean' -and $target -ne $installed[$Scenario]) { throw 'Update moved the installation' }
   if (-not (Test-Path -LiteralPath (Join-Path $target 'agmusic.exe'))) { throw 'Updated executable missing' }
   $reference=Join-Path $PSScriptRoot '../../src-tauri/icons/icon.ico'
   python (Join-Path $PSScriptRoot 'verify-pe-icons.py') --reference $reference --pe $Adapter --pe (Join-Path $target 'agmusic.exe') --pe (Join-Path $target 'uninstall.exe')
   if ($LASTEXITCODE -ne 0) { throw 'Installer/application/uninstaller artwork verification failed' }
   if ($Scenario -ne 'clean' -and (Get-FileHash (Join-Path $target "agmusic-previous-$ExpectedVersion.exe")).Hash -ne $oldHashes[$Scenario]) { throw 'Original executable backup was not preserved' }
 }
 foreach ($path in $preserved.Keys) {
   if (-not (Test-Path -LiteralPath $path) -or (Get-FileHash -Algorithm SHA256 $path).Hash -ne $preserved[$path]) { throw 'A library/settings/protected-Cueform fixture changed' }
 }
 $report=[ordered]@{ scenario=$Scenario; artifactSHA256=(Get-FileHash -Algorithm SHA256 $Adapter).Hash.ToLowerInvariant(); version=$ExpectedVersion; historicalFixtures=@($families); preservedDataFiles=$preserved.Count; uninstallerEvents=0; status='passed'; sourceCommit=$env:GITHUB_SHA }
 [IO.File]::WriteAllText((Join-Path $env:RUNNER_TEMP 'cueform-native-test-result.json'),($report | ConvertTo-Json -Depth 4),[Text.UTF8Encoding]::new($false))
 Write-Output "${Scenario}: native installer scope, files, settings/library preservation and no-uninstaller checks passed."
} finally { Unregister-Event -SourceIdentifier CueformNoUninstaller -ErrorAction SilentlyContinue }
