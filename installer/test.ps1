# Installs OrionView-Setup.exe the way a user would, uses the app, installs it again while the app is
# open, and removes it. For GitHub's computers: it deletes the OrionView of the current user.
#
#   installer/test.ps1 out/OrionView-Setup.exe

param([Parameter(Mandatory)] [string]$Setup)
$ErrorActionPreference = 'Stop'

$Url = 'http://localhost:3000'
$App = Join-Path $env:LOCALAPPDATA 'Programs\OrionView'
$Desktop = Join-Path ([Environment]::GetFolderPath('Desktop')) 'OrionView.lnk'
$StartMenu = Join-Path ([Environment]::GetFolderPath('Programs')) 'OrionView.lnk'
$Silent = '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART'

function Check($What, $Ok) {
    if (-not $Ok) {
        Get-Content (Join-Path $App 'orionview.log') -ErrorAction SilentlyContinue
        Write-Host "::error::Not right: $What"
        throw "Not right: $What"
    }
    Write-Host "[OK]  $What"
}
function Test-Running {
    try { (Invoke-WebRequest "$Url/control.html" -TimeoutSec 3).Content -match '<title>OrionView Control Panel</title>' } catch { $false }
}
function Install {
    $process = Start-Process $Setup -ArgumentList $Silent -Wait -PassThru
    Check 'the installer finished' ($process.ExitCode -eq 0)
}
function Open-WithIcon {
    Start-Process $Desktop
    foreach ($i in 1..60) { if (Test-Running) { break }; Start-Sleep 1 }
    Check 'the desktop icon starts the app' (Test-Running)
}
function Add-File($Path) {
    $file = Join-Path $App $Path
    New-Item -ItemType Directory -Force (Split-Path $file) | Out-Null
    Set-Content $file 'test'
}
function Test-File($Path) { Test-Path (Join-Path $App $Path) }

if (Test-Path $App) { throw "$App is already there. This test would delete it." }
$Setup = (Resolve-Path $Setup).Path

Install
Check 'there is an icon on the desktop and in the Start menu' ((Test-Path $Desktop) -and (Test-Path $StartMenu))
# The same command as the Finish button of the installer
$start = Start-Process (Join-Path $App 'runtime\node.exe') -ArgumentList 'run.js', 'start' -WorkingDirectory $App -WindowStyle Hidden -Wait:$false -PassThru
Check 'the Finish button starts the app' ($start.WaitForExit(120000) -and (Test-Running))
Invoke-RestMethod -Method Post "$Url/api/quit" | Out-Null
Start-Sleep 3
Open-WithIcon
$node = Get-Process node | Where-Object Path -like "$App\*"
Check 'it uses its own Node.js' $node
Check 'it has no visible window' (-not ($node | Where-Object MainWindowHandle -ne 0))
Check 'the Bible opens' ((Invoke-RestMethod "$Url/api/bible?book=Yohana&chapter=3&verse=16").swahili_text)
Check 'the songs open' ((Invoke-RestMethod "$Url/api/songs?lang=sw").Count -gt 100)
Check 'it can update itself' ((Invoke-RestMethod -Method Post "$Url/api/update/check").supported)

Add-File 'public\uploads\mine.png'
Add-File 'presentations\mine\file.txt'
Add-File 'node_modules\old.txt'
Install
Check 'installing again closes the app' (-not (Test-Running))
Check 'installing again keeps the user''s files' ((Test-File 'public\uploads\mine.png') -and (Test-File 'presentations\mine\file.txt'))
Check 'installing again removes old packages' (-not (Test-File 'node_modules\old.txt'))
Open-WithIcon

Add-File 'added-by-an-update.js'
Start-Process (Join-Path $App 'unins000.exe') -ArgumentList $Silent -Wait
foreach ($i in 1..30) { if (-not (Test-File 'added-by-an-update.js')) { break }; Start-Sleep 1 }
Check 'removing it closes the app' (-not (Test-Running))
Check 'removing it removes the icons' (-not (Test-Path $Desktop) -and -not (Test-Path $StartMenu))
$left = Get-ChildItem $App -Recurse -File | ForEach-Object { $_.FullName.Substring($App.Length + 1) } | Sort-Object
Write-Host "Left: $($left -join ', ')"
Check 'removing it keeps only the user''s files' (($left | Where-Object { $_ -notmatch '^(public\\uploads|presentations)\\|^settings\.json$' }).Count -eq 0 -and (Test-File 'public\uploads\mine.png'))
