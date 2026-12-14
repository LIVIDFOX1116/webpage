# Timeline desktop widget: today at a glance in a small window of its own,
# at the top-right of your screen. Run:  powershell -File scripts\desktop-widget.ps1
#   -OnTop     keep it above other windows
#   -Width/-Height to resize (default 340 x 460)
# It uses Chrome (or Edge) in app mode, so it shares that browser's Timeline
# sign-in. The Timeline server must be running (npm start).
param([switch]$OnTop, [int]$Width = 340, [int]$Height = 460, [string]$Url = "http://localhost:4100/widget.html")

$browsers = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
)
$exe = $browsers | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $exe) { Write-Error "Chrome or Edge wasn't found."; exit 1 }

Add-Type -AssemblyName System.Windows.Forms
$area = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$x = $area.Right - $Width - 24
$y = $area.Top + 24
Start-Process $exe -ArgumentList "--app=$Url", "--window-size=$Width,$Height", "--window-position=$x,$y"

if ($OnTop) {
  Add-Type -Namespace TL -Name Win -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
'@
  $name = [System.IO.Path]::GetFileNameWithoutExtension($exe)
  for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 250
    $w = Get-Process $name -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -eq "Timeline widget" } | Select-Object -First 1
    if ($w) { [TL.Win]::SetWindowPos($w.MainWindowHandle, [IntPtr](-1), 0, 0, 0, 0, 0x0003) | Out-Null; break }
  }
}
