# Read-only inventory for compatibility testing. Never executes registry commands,
# reads databases/tokens, launches installers, or modifies an installation.
$ErrorActionPreference = 'Stop'
$rows = @()
foreach ($hive in @('CurrentUser', 'LocalMachine')) {
  foreach ($view in @('Registry64', 'Registry32')) {
    $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey(
      [Microsoft.Win32.RegistryHive]::$hive, [Microsoft.Win32.RegistryView]::$view)
    try {
      foreach ($product in @('AGMusic', 'Vesper', 'CueformLegacy', 'Cueform')) {
        $keyPath = "Software\Microsoft\Windows\CurrentVersion\Uninstall\$product"
        $key = $base.OpenSubKey($keyPath, $false)
        if ($null -eq $key) { continue }
        try {
          $location = [string]$key.GetValue('InstallLocation', '')
          $location = $location.Trim('"')
          $binary = [string]$key.GetValue('MainBinaryName', '')
          if (-not $binary) { $binary = if ($product -eq 'Cueform') { 'cueform.exe' } else { 'agmusic.exe' } }
          $rows += [ordered]@{
            hive = $hive; view = $view; product = $product; key = $keyPath
            installLocation = $location
            uninstallString = [string]$key.GetValue('UninstallString', '')
            mainBinaryName = $binary
            version = [string]$key.GetValue('DisplayVersion', '')
            binaryExists = [bool]($location -and (Test-Path -LiteralPath (Join-Path $location $binary) -PathType Leaf))
          }
        } finally { $key.Dispose() }
      }
    } finally { $base.Dispose() }
  }
}
# Do not include account state, environment dumps, database contents or keyring data.
[ordered]@{ registrations = @($rows) } | ConvertTo-Json -Depth 5
