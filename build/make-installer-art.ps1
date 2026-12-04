# Kurulum sihirbazı görselleri (NSIS 24-bit BMP): sol kenar şeridi 164x314, üst başlık 150x57.
# Uygulama ikonundan üretilir; ikon değişirse yeniden çalıştır.
Add-Type -AssemblyName System.Drawing
$dir = $PSScriptRoot
$icon = [System.Drawing.Image]::FromFile((Resolve-Path (Join-Path $dir '..\src\assets\icon.png')))

function New-Art($w, $h, $file, [scriptblock]$draw) {
  $bmp = New-Object System.Drawing.Bitmap $w, $h, ([System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'; $g.InterpolationMode = 'HighQualityBicubic'; $g.TextRenderingHint = 'AntiAliasGridFit'
  & $draw $g
  $g.Dispose()
  $bmp.Save((Join-Path $dir $file), [System.Drawing.Imaging.ImageFormat]::Bmp)
  $bmp.Dispose()
}

$bgTop = [System.Drawing.Color]::FromArgb(24, 27, 31)
$bgBot = [System.Drawing.Color]::FromArgb(40, 44, 34)
$gold = [System.Drawing.Color]::FromArgb(230, 190, 90)
$muted = [System.Drawing.Color]::FromArgb(160, 165, 170)

$sidebar = {
  param($g)
  $rect = New-Object System.Drawing.Rectangle 0, 0, 164, 314
  $br = New-Object System.Drawing.Drawing2D.LinearGradientBrush $rect, $bgTop, $bgBot, 90
  $g.FillRectangle($br, $rect)
  $g.FillRectangle((New-Object System.Drawing.SolidBrush $gold), 0, 0, 4, 314)
  $g.DrawImage($icon, 34, 40, 96, 96)
  $sf = New-Object System.Drawing.StringFormat; $sf.Alignment = 'Center'
  $g.DrawString('Tarkov', (New-Object System.Drawing.Font 'Segoe UI Semibold', 15), (New-Object System.Drawing.SolidBrush $gold), (New-Object System.Drawing.RectangleF 0, 156, 164, 30), $sf)
  $g.DrawString('Companion', (New-Object System.Drawing.Font 'Segoe UI', 13), [System.Drawing.Brushes]::White, (New-Object System.Drawing.RectangleF 0, 184, 164, 28), $sf)
  $g.DrawString("free - open source`nread-only, never`ntouches the game", (New-Object System.Drawing.Font 'Segoe UI', 8), (New-Object System.Drawing.SolidBrush $muted), (New-Object System.Drawing.RectangleF 6, 240, 152, 60), $sf)
}
New-Art 164 314 'installerSidebar.bmp' $sidebar
New-Art 164 314 'uninstallerSidebar.bmp' $sidebar

New-Art 150 57 'installerHeader.bmp' {
  param($g)
  $g.Clear([System.Drawing.Color]::White)
  $g.DrawImage($icon, 100, 6, 44, 44)
}
$icon.Dispose()
Get-ChildItem $dir -Filter *.bmp | Select-Object Name, Length
