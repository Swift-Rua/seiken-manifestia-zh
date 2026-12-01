param(
    [string]$OutputPath = (Join-Path $env:USERPROFILE 'Downloads\SEIKEN-MANIFESTIA-zh-CN-Setup.exe')
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression

$project = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).ProviderPath
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$compiler = Join-Path $framework 'csc.exe'
if (!(Test-Path -LiteralPath $compiler -PathType Leaf)) { throw 'The .NET Framework C# compiler was not found.' }
$OutputPath = [IO.Path]::GetFullPath($OutputPath)
if ([IO.Path]::GetExtension($OutputPath) -ne '.exe') { throw 'Use an .exe path for the installer.' }

$tempRoot = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).ProviderPath
$work = Join-Path $tempRoot ('SeikenZhSetupBuild-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $work | Out-Null
try {
    $payload = Join-Path $work 'payload.zip'
    $paths = @('tools/launcher/launch.ps1', 'tools/launcher/patch.js', 'tools/launcher/renderer.js', 'tools/launcher/draw-glyphs.ps1')
    $paths += Get-ChildItem -LiteralPath (Join-Path $project 'localization') -Filter '*.json' -File |
        ForEach-Object { 'localization/' + $_.Name }
    $paths += Get-ChildItem -LiteralPath (Join-Path $project 'localization\generated-art') -Filter '*.png' -File |
        ForEach-Object { 'localization/generated-art/' + $_.Name }

    $stream = [IO.File]::Open($payload, [IO.FileMode]::CreateNew)
    try {
        $zip = New-Object IO.Compression.ZipArchive($stream, [IO.Compression.ZipArchiveMode]::Create, $true)
        try {
            foreach ($file in $paths) {
                $entry = $zip.CreateEntry($file, [IO.Compression.CompressionLevel]::Optimal)
                $content = [IO.File]::ReadAllBytes((Join-Path $project $file))
                $output = $entry.Open()
                try { $output.Write($content, 0, $content.Length) } finally { $output.Dispose() }
            }
        } finally { $zip.Dispose() }
    } finally { $stream.Dispose() }

    $outputExe = Join-Path $work 'setup.exe'
    $compression = Join-Path $framework 'System.IO.Compression.dll'
    & $compiler /nologo /target:exe /optimize+ /codepage:65001 "/reference:$compression" `
        "/resource:$payload,SeikenZh.Payload" "/out:$outputExe" (Join-Path $PSScriptRoot 'Installer.cs')
    if ($LASTEXITCODE -ne 0) { throw 'Could not compile the Windows installer.' }
    Copy-Item -LiteralPath $outputExe -Destination $OutputPath -Force
    Get-Item -LiteralPath $OutputPath
} finally {
    $resolved = (Resolve-Path -LiteralPath $work).ProviderPath
    if ($resolved -ne $work -or (Split-Path -Parent $resolved) -ne $tempRoot.TrimEnd('\') -or
        ((Get-Item -LiteralPath $resolved).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Unexpected installer build directory: $resolved"
    }
    Remove-Item -LiteralPath $resolved -Recurse -Force
}
