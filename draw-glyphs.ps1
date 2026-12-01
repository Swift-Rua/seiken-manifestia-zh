param([Parameter(Mandatory)][string]$Manifest)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$spec = Get-Content -LiteralPath $Manifest -Encoding UTF8 -Raw | ConvertFrom-Json
$family = New-Object System.Drawing.FontFamily('Microsoft YaHei UI')
$font = New-Object System.Drawing.Font($family, $spec.size, [Drawing.FontStyle]::Regular, [Drawing.GraphicsUnit]::Pixel)
$source = [Drawing.Image]::FromFile($spec.source)
$bitmap = New-Object System.Drawing.Bitmap($spec.width, $spec.height, [Drawing.Imaging.PixelFormat]::Format32bppArgb)
$graphics = [Drawing.Graphics]::FromImage($bitmap)
$format = New-Object System.Drawing.StringFormat
try {
    $graphics.DrawImageUnscaled($source, 0, 0)
    $graphics.TextRenderingHint = [Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $format.Alignment = [Drawing.StringAlignment]::Center
    $format.LineAlignment = [Drawing.StringAlignment]::Center
    $format.FormatFlags = [Drawing.StringFormatFlags]::NoWrap -bor [Drawing.StringFormatFlags]::NoClip
    foreach ($glyph in $spec.glyphs) {
        $cell = New-Object System.Drawing.RectangleF($glyph.x, $glyph.y, $spec.cellWidth, $spec.cellHeight)
        $graphics.DrawString([string][char]$glyph.id, $font, [Drawing.Brushes]::White, $cell, $format)
    }
    $bitmap.Save($spec.output, [Drawing.Imaging.ImageFormat]::Png)
} finally {
    $format.Dispose()
    $graphics.Dispose()
    $bitmap.Dispose()
    $source.Dispose()
    $font.Dispose()
    $family.Dispose()
}
