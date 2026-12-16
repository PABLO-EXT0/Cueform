param([Parameter(Mandatory=$true)][string]$Directory)
$ErrorActionPreference='Stop'
$directoryPath=(Resolve-Path $Directory).Path
$record=Get-Content -LiteralPath (Join-Path $directoryPath 'artifact-record.json') -Raw | ConvertFrom-Json
if ([IO.Path]::GetFileName($record.file) -ne $record.file) { throw 'Unsafe artifact filename' }
# Serve only already verified public artifact bytes on loopback. No signing keys.
$server=Start-Process python -ArgumentList @('-m','http.server','8765','--bind','127.0.0.1','--directory',('"'+$directoryPath+'"')) -PassThru -WindowStyle Hidden
try {
 $manifest=$null
 for ($attempt=0;$attempt -lt 20;$attempt++) {
   try { $manifest=Invoke-RestMethod 'http://127.0.0.1:8765/latest.test.json'; break } catch { Start-Sleep -Milliseconds 200 }
 }
 if ($null -eq $manifest) { throw 'Loopback updater fixture did not start' }
 $entry=$manifest.platforms.'windows-x86_64'
 if ($manifest.version -ne $record.version -or $entry.signature -ne $record.signature -or
     $entry.url -ne ('http://127.0.0.1:8765/'+$record.file)) { throw 'Manifest does not select the verified Windows adapter' }
 $download=Join-Path $env:RUNNER_TEMP $record.file
 Invoke-WebRequest -Uri $entry.url -OutFile $download
 if ((Get-FileHash -Algorithm SHA256 $download).Hash.ToLowerInvariant() -ne $record.sha256) { throw 'Updater HTTP payload differs from the verified final installer' }
 # Replace the artifact copy with the exact HTTP-fetched bytes consumed next by
 # the native matrix. Same bytes/hash/signature; never a repacked or substitute EXE.
 Copy-Item -LiteralPath $download -Destination (Join-Path $directoryPath $record.file) -Force
 Write-Output 'Legacy manifest platform selection and exact raw-EXE HTTP roundtrip passed.'
} finally { Stop-Process -Id $server.Id -ErrorAction SilentlyContinue }
