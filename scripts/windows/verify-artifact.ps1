param(
 [Parameter(Mandatory=$true)][string]$Directory,
 [Parameter(Mandatory=$true)][string]$Version,
 [string]$ExpectedSourceCommit=$env:GITHUB_SHA,
 [switch]$WriteRecord
)
$ErrorActionPreference='Stop'
$directoryPath=(Resolve-Path $Directory).Path
$executables=@(Get-ChildItem -LiteralPath $directoryPath -Filter '*-setup.exe' -File)
if ($executables.Count -ne 1) { throw 'Expected exactly one final updater EXE' }
$exe=$executables[0]
$sig=$exe.FullName+'.sig'
if (-not (Test-Path -LiteralPath $sig)) { throw 'Final updater signature missing' }
$fixtureDir=Join-Path $env:RUNNER_TEMP ('legacy-public-configs-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $fixtureDir | Out-Null
foreach ($tag in @('v0.1.18','v0.1.71')) {
 $path=Join-Path $fixtureDir ($tag+'.json')
 $json=git show "${tag}:src-tauri/tauri.conf.json"
 if ($LASTEXITCODE -ne 0) { throw 'Historical public configuration unavailable' }
 [IO.File]::WriteAllText($path,($json -join "`n"),[Text.UTF8Encoding]::new($false))
 $lock=git show "${tag}:Cargo.lock"
 if ($LASTEXITCODE -ne 0 -or ($lock -join "`n") -notmatch 'name = "minisign-verify"\r?\nversion = "0.3.0"' -or
     ($lock -join "`n") -notmatch 'name = "tauri-plugin-updater"\r?\nversion = "2.14.1"') { throw 'Historical verifier dependency changed; re-audit before continuing' }
 cargo run --locked --quiet --manifest-path (Join-Path $PSScriptRoot 'legacy-verifier/Cargo.toml') -- $exe.FullName $sig $path $Version
 if ($LASTEXITCODE -ne 0) { throw "Final artifact rejected by $tag verification contract" }
}
python (Join-Path $PSScriptRoot 'verify-pe-icons.py') --reference (Join-Path $PSScriptRoot '../../src-tauri/icons/icon.ico') --pe $exe.FullName
if ($LASTEXITCODE -ne 0) { throw 'Final installer artwork differs from approved Cueform artwork' }
$hash=(Get-FileHash -Algorithm SHA256 $exe.FullName).Hash.ToLowerInvariant()
$recordPath=Join-Path $directoryPath 'artifact-record.json'
if ($WriteRecord) {
 $record=[ordered]@{ version=$Version; file=$exe.Name; sha256=$hash; signature=[IO.File]::ReadAllText($sig).Trim(); platform='windows-x86_64'; applicationId='com.agmusic.app'; format='raw-nsis-exe'; sourceCommit=$env:GITHUB_SHA }
 [IO.File]::WriteAllText($recordPath,($record | ConvertTo-Json),[Text.UTF8Encoding]::new($false))
 $manifest=[ordered]@{ version=$Version; notes='Local compatibility CI fixture only; never publish this loopback manifest'; platforms=@{ 'windows-x86_64'=@{ url=('http://127.0.0.1:8765/'+$exe.Name); signature=$record.signature } } }
 [IO.File]::WriteAllText((Join-Path $directoryPath 'latest.test.json'),($manifest | ConvertTo-Json -Depth 5),[Text.UTF8Encoding]::new($false))
} else {
 $record=Get-Content -LiteralPath $recordPath -Raw | ConvertFrom-Json
 if ($record.file -ne $exe.Name -or $record.version -ne $Version -or $record.sha256 -ne $hash -or
     $record.signature -ne [IO.File]::ReadAllText($sig).Trim() -or $record.sourceCommit -ne $ExpectedSourceCommit) { throw 'Downloaded artifact differs from the build verification record' }
}
Write-Output "Verified exact final raw EXE, historical public keys, signed version, negative signature checks, hash and approved installer icons: $($exe.Name)"
