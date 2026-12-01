param(
    [string]$GamePath,
    [switch]$IsolatedSave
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

function Assert-GameClosed {
    if (Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($exeName)) -ErrorAction SilentlyContinue) {
        throw 'Close SEIKEN-MANIFESTIA before installing the patch.'
    }
}

function Get-ArchiveHash([string]$path) {
    $sha = [Security.Cryptography.SHA256]::Create()
    $file = [IO.File]::OpenRead($path)
    try {
        return [BitConverter]::ToString($sha.ComputeHash($file)).Replace('-', '')
    } finally {
        $file.Dispose()
        $sha.Dispose()
    }
}

$mutex = New-Object System.Threading.Mutex($false, 'Local\SeikenZhPatchInstaller')
$locked = $false
$work = $null
try {
    if (!$GamePath) { $GamePath = Find-Game }
    if (!$GamePath) { $GamePath = (Read-Host 'Enter the Steam game installation folder').Trim('"') }
    $GamePath = (Resolve-Path -LiteralPath $GamePath).Path
    $gameExe = Join-Path $GamePath $exeName
    if (!(Test-Path -LiteralPath $gameExe -PathType Leaf)) { throw 'SEIKEN-MANIFESTIA.exe was not found.' }
    $resources = (Resolve-Path -LiteralPath (Join-Path $GamePath 'resources')).ProviderPath
    $archive = Join-Path $resources 'app.asar'
    if (!(Test-Path -LiteralPath $archive -PathType Leaf)) { throw 'The Steam game archive was not found.' }
    try { $locked = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $locked = $true }
    if (!$locked) { throw 'Another Chinese patch installer is already running.' }
    Assert-GameClosed

    $work = Join-Path $resources ('seiken-zh-install-' + [guid]::NewGuid())
    New-Item -ItemType Directory -Path $work | Out-Null
    $resultPath = Join-Path $work 'result.json'
    $workerArgs = @((Join-Path $PSScriptRoot 'patch.js'), $GamePath, $work, $resultPath) | ForEach-Object { '"{0}"' -f $_.TrimEnd('\') }
    $oldNodeMode = $env:ELECTRON_RUN_AS_NODE
    try {
        $env:ELECTRON_RUN_AS_NODE = '1'
        Write-Host 'Preparing the Chinese patch for Steam...'
        $worker = Start-Process -FilePath $gameExe -ArgumentList $workerArgs -WorkingDirectory $GamePath -WindowStyle Hidden -Wait -PassThru
    } finally {
        $env:ELECTRON_RUN_AS_NODE = $oldNodeMode
    }
    if (!(Test-Path -LiteralPath $resultPath -PathType Leaf)) { throw "The patch worker stopped with code $($worker.ExitCode)." }
    $result = Get-Content -LiteralPath $resultPath -Encoding UTF8 -Raw | ConvertFrom-Json
    if ($result.error) { throw $result.error }
    if ($worker.ExitCode -ne 0) { throw "The patch worker stopped with code $($worker.ExitCode)." }
    if ($result.changed) {
        if ((Get-ArchiveHash $archive) -ne $result.currentHash) {
            throw 'The Steam game archive changed during installation. Run the installer again.'
        }
        Assert-GameClosed
        [IO.File]::Replace((Join-Path $work 'app.asar'), $archive, [NullString]::Value, $true)
        if ((Get-ArchiveHash $archive) -ne $result.installedHash) {
            throw 'The installed game archive does not match the completed patch.'
        }
        Write-Host "Chinese patch installed: $GamePath"
    } else {
        Write-Host 'The current Chinese patch is already installed.'
    }
    Write-Host "Artwork: $($result.artworkMode)"
    if ($IsolatedSave) {
        Assert-GameClosed
        $oldProfile = $env:SEIKEN_ZH_ISOLATED_SAVE
        try {
            $env:SEIKEN_ZH_ISOLATED_SAVE = Join-Path $env:LOCALAPPDATA 'SeikenZhPatch\isolated-save'
            Start-Process -FilePath $gameExe -WorkingDirectory $GamePath
        } finally {
            $env:SEIKEN_ZH_ISOLATED_SAVE = $oldProfile
        }
    }
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
} finally {
    try {
        if ($work -and (Test-Path -LiteralPath $work)) {
            $resolved = (Resolve-Path -LiteralPath $work).ProviderPath
            if ($resolved -ne $work -or (Split-Path -Parent $resolved) -ne $resources -or
                ((Get-Item -LiteralPath $resolved).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
                throw "Unexpected installer staging directory: $resolved"
            }
            Remove-Item -LiteralPath $resolved -Recurse -Force
        }
    } finally {
        if ($locked) { $mutex.ReleaseMutex() }
        $mutex.Dispose()
    }
}
