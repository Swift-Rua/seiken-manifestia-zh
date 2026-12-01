param(
    [string]$GamePath,
    [switch]$IsolatedSave,
    [switch]$PrepareOnly,
    [string]$CachePath = (Join-Path $env:LOCALAPPDATA 'SeikenZhPatch')
)

$ErrorActionPreference = 'Stop'
$exeName = 'SEIKEN-MANIFESTIA.exe'

function Find-Game {
    $steam = Get-ItemProperty -LiteralPath 'HKCU:\Software\Valve\Steam' -ErrorAction SilentlyContinue
    $libraries = @($steam.SteamPath)
    if ($steam.SteamPath) {
        $libraryFile = Join-Path $steam.SteamPath 'steamapps\libraryfolders.vdf'
        if (Test-Path -LiteralPath $libraryFile) {
            $libraries += Select-String -LiteralPath $libraryFile -Pattern '^\s*"path"\s+"([^"]+)"' | ForEach-Object {
                $_.Matches[0].Groups[1].Value.Replace('\\', '\')
            }
        }
    }
    foreach ($library in $libraries) {
        if (!$library) { continue }
        $game = Join-Path $library 'steamapps\common\SEIKEN-MANIFESTIA'
        if (Test-Path -LiteralPath (Join-Path $game $exeName) -PathType Leaf) { return $game }
    }
}

try {
    if (!$GamePath) { $GamePath = Find-Game }
    if (!$GamePath) { $GamePath = (Read-Host 'Enter the Steam game installation folder').Trim('"') }
    $GamePath = (Resolve-Path -LiteralPath $GamePath).Path
    $CachePath = [IO.Path]::GetFullPath($CachePath)
    if ($CachePath.Equals($GamePath, 'OrdinalIgnoreCase') -or $CachePath.StartsWith($GamePath.TrimEnd('\') + '\', 'OrdinalIgnoreCase')) {
        throw 'The cache must be outside the Steam game installation folder.'
    }
    $originalExe = Join-Path $GamePath $exeName
    if (!(Test-Path -LiteralPath $originalExe -PathType Leaf)) { throw 'SEIKEN-MANIFESTIA.exe was not found.' }

    $resultPath = Join-Path ([IO.Path]::GetTempPath()) ('seiken-zh-' + [guid]::NewGuid() + '.json')
    $workerArgs = @((Join-Path $PSScriptRoot 'patch.js'), $GamePath, $CachePath, $resultPath) | ForEach-Object { '"{0}"' -f $_.TrimEnd('\') }
    $oldNodeMode = $env:ELECTRON_RUN_AS_NODE
    try {
        $env:ELECTRON_RUN_AS_NODE = '1'
        Write-Host 'Preparing the Chinese patch cache...'
        $worker = Start-Process -FilePath $originalExe -ArgumentList $workerArgs -WorkingDirectory $GamePath -WindowStyle Hidden -Wait -PassThru
    } finally {
        $env:ELECTRON_RUN_AS_NODE = $oldNodeMode
    }
    try {
        if (!(Test-Path -LiteralPath $resultPath -PathType Leaf)) { throw "The patch worker stopped with code $($worker.ExitCode)." }
        $result = Get-Content -LiteralPath $resultPath -Encoding UTF8 -Raw | ConvertFrom-Json
        if ($result.error) { throw $result.error }
        if ($worker.ExitCode -ne 0) { throw "The patch worker stopped with code $($worker.ExitCode)." }
    } finally {
        if (Test-Path -LiteralPath $resultPath) { Remove-Item -LiteralPath $resultPath }
    }

    Write-Host "Patched game: $($result.path)"
    Write-Host "Artwork: $($result.artworkMode)"
    if (!$PrepareOnly) {
        if (Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($exeName)) -ErrorAction SilentlyContinue) {
            throw 'Close SEIKEN-MANIFESTIA before opening the patched game.'
        }
        $oldProfile = $env:SEIKEN_ZH_ISOLATED_SAVE
        try {
            if ($IsolatedSave) { $env:SEIKEN_ZH_ISOLATED_SAVE = Join-Path $CachePath 'isolated-save' }
            Start-Process -FilePath (Join-Path $result.path $exeName) -WorkingDirectory $result.path
        } finally {
            $env:SEIKEN_ZH_ISOLATED_SAVE = $oldProfile
        }
    }
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
