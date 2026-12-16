param([Parameter(Mandatory=$true)][string]$Candidate)
$ErrorActionPreference='Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Disposable hosted Windows only' }
foreach ($product in @('AGMusic','Vesper','CueformLegacy','Cueform')) {
 foreach ($view in @('Registry32','Registry64')) {
  $base=[Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::CurrentUser,[Microsoft.Win32.RegistryView]$view)
  try { $k=$base.OpenSubKey("Software\Microsoft\Windows\CurrentVersion\Uninstall\$product"); if($null-ne$k){$k.Dispose();throw 'Existing installation detected; refusing.'} } finally{$base.Dispose()}
 }
}
foreach($name in @('com.agmusic.app','com.cueform')) {foreach($root in @($env:APPDATA,$env:LOCALAPPDATA)){if(Test-Path (Join-Path $root $name)){throw 'Existing app data detected; refusing.'}}}
$root=Join-Path $env:RUNNER_TEMP 'cueform-real-settings-runtime'
New-Item -ItemType Directory -Path $root | Out-Null
$old=Join-Path $root 'Vesper-0.1.71.exe'
Invoke-WebRequest 'https://github.com/PABLO-EXT0/Cueform/releases/download/v0.1.71/Vesper_0.1.71_x64-setup.exe' -OutFile $old
if((Get-FileHash $old).Hash.ToLowerInvariant()-ne'a6ac730d12011c17c6514ba2ecb1dc5e0c9fbea63e7fffb787fe26e662c313f8'){throw 'Historic fixture mismatch'}
$install=Join-Path $root 'player'
$p=Start-Process $old -ArgumentList @('/S',"/D=$install") -Wait -PassThru
if($p.ExitCode-ne0){throw 'Historic install failed'}
$env:CUEFORM_RUNTIME_ROOT=$root
$env:CUEFORM_CANDIDATE=(Resolve-Path $Candidate).Path
$env:CUEFORM_OLD_EXE=Join-Path $install 'agmusic.exe'
python (Join-Path $PSScriptRoot 'test-settings-runtime.py')
if($LASTEXITCODE-ne0){throw 'Real Settings updater runtime test failed'}
