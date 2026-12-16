$ErrorActionPreference='Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'WebView2 setup is restricted to disposable hosted Windows CI' }
function Has-WebView2 {
 foreach ($hive in @('CurrentUser','LocalMachine')) {
  foreach ($view in @('Registry32','Registry64')) {
   $base=[Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]$hive,[Microsoft.Win32.RegistryView]$view)
   try {
    $key=$base.OpenSubKey('Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}')
    if ($null -ne $key) { try { if ($key.GetValue('pv')) { return $true } } finally { $key.Dispose() } }
   } finally { $base.Dispose() }
  }
 }
 return $false
}
if (-not (Has-WebView2)) {
 $installer=Join-Path $env:RUNNER_TEMP 'MicrosoftEdgeWebview2Setup.exe'
 Invoke-WebRequest 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $installer
 $signature=Get-AuthenticodeSignature -LiteralPath $installer
 if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') { throw 'WebView2 bootstrapper is not authentically Microsoft-signed' }
 $process=Start-Process -FilePath $installer -ArgumentList @('/silent','/install') -PassThru -Wait
 if ($process.ExitCode -notin @(0,3010) -or -not (Has-WebView2)) { throw 'WebView2 runtime prerequisite setup failed' }
}
Write-Output 'WebView2 prerequisite present on the disposable runner.'
