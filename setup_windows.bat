<# : Batch section - runs the PowerShell section below (this file is both)
@echo off
setlocal
title OrionView
set "ORION_MODE=%~1" 
set "ORION_SELF=%~f0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "Invoke-Expression ([IO.File]::ReadAllText($env:ORION_SELF))"
set "RC=%ERRORLEVEL%"
if "%RC%"=="0" exit /b 0
if "%ORION_MODE%"=="icon" exit /b %RC%
echo.
pause
exit /b %RC%
rem An update replaces this file while Windows may still be reading it, and it goes on at the same
rem position. So the lines above "set RC" must always keep exactly the same length.
#>

# OrionView - one-click setup and launch for Windows.
#
# Nothing needs to be installed first, and administrator rights are not needed.
# If this computer has no suitable Node.js, a private copy is downloaded into
# the "runtime" folder next to this file. An OrionView icon is added to the desktop and Start menu.
# The app then runs in the background, so this window closes by itself.
#
# The icon runs this file too, as:  setup_windows.bat icon

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'  # Invoke-WebRequest is very slow with the progress bar
try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
} catch {}

$NodeVersion = '24.19.0'
$NodeHashes = @{
    'win-x64'   = '57f71ab3652e797d84acddc79c81cc9ff1c6ddb2a1974cdb83f00fee9bff4c73'
    'win-arm64' = '8502f4a50b458d4cc38ed8f2001556c2cd239d464920f74017926ccb1e1c157f'
}
$AppDir = Split-Path -Parent $env:ORION_SELF
$RuntimeDir = Join-Path $AppDir 'runtime'
$TempDir = Join-Path $AppDir 'runtime.tmp'

function Step($msg) { Write-Host "[...] $msg" }
function Ok($msg)   { Write-Host "[OK]  $msg" -ForegroundColor Green }
function Show-Problem {
    # Started from the icon, this window is minimized, so nobody would see the problem
    if ($env:ORION_MODE -ne 'icon') { return }
    Add-Type -AssemblyName System.Windows.Forms
    $text = "OrionView could not start.`n`nOpen setup_windows.bat in this folder to see why:`n$AppDir"
    [void][Windows.Forms.MessageBox]::Show($text, 'OrionView', 'OK', 'Error')
}
function Fail($msg) { Write-Host "[X]   $msg" -ForegroundColor Red; Show-Problem; exit 1 }

function Test-Node($exe) {
    try {
        $major = & $exe -p 'parseInt(process.versions.node)' 2>$null
        return ($LASTEXITCODE -eq 0 -and [int]$major -ge 22)
    } catch { return $false }
}

function Find-Node {
    # Returns the path of a working Node.js 22+, or $null
    $bundled = Join-Path $RuntimeDir 'node.exe'
    if ((Test-Path -LiteralPath $bundled) -and (Test-Node $bundled)) { return $bundled }
    $cmd = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd -and (Test-Node $cmd.Source)) { return $cmd.Source }
    return $null
}

function Remove-Folder($path) {
    if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Recurse -Force }
}

function Install-Node {
    $arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
    $target = switch ($arch) { 'AMD64' { 'win-x64' } 'ARM64' { 'win-arm64' } default { $null } }
    if (-not $target) { Fail 'This app needs a 64-bit version of Windows.' }

    $name = "node-v$NodeVersion-$target"
    $zip = Join-Path $TempDir "$name.zip"
    Remove-Folder $TempDir
    New-Item -ItemType Directory -Path $TempDir | Out-Null

    Step 'Downloading what the app needs (first run only, about 35 MB)...'
    Invoke-WebRequest -Uri "https://nodejs.org/dist/v$NodeVersion/$name.zip" -OutFile $zip -UseBasicParsing

    $stream = [IO.File]::OpenRead($zip)
    try { $hash = [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($stream)) -replace '-', '' }
    finally { $stream.Dispose() }
    if ($hash -ne $NodeHashes[$target]) { throw 'the download is damaged.' }

    Step 'Unpacking (this may take a minute)...'
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($zip, $TempDir)
    Remove-Folder $RuntimeDir
    Move-Item -LiteralPath (Join-Path $TempDir $name) -Destination $RuntimeDir
    Remove-Folder $TempDir
}

Write-Host '============================================'
Write-Host '  OrionView'
Write-Host '============================================'

try {
    # Running from inside a zip preview: the other app files are not there
    if (-not (Test-Path -LiteralPath (Join-Path $AppDir 'run.js'))) {
        Fail 'The app files are missing. If this came as a zip file, right-click it, choose "Extract All", then run this from the extracted folder.'
    }
    $Node = Find-Node
    if (-not $Node) {
        Install-Node
        $Node = Find-Node
        if (-not $Node) { Fail 'Node.js could not start on this computer. Windows 10 or newer is needed.' }
    }
    Ok "Node.js $(& $Node --version)"
} catch {
    Fail "Setup failed: $($_.Exception.Message) Check the internet connection and run this again."
}

Set-Location -LiteralPath $AppDir
& $Node (Join-Path $AppDir 'run.js') $env:ORION_MODE
$code = $LASTEXITCODE
if ($code -ne 0) { Show-Problem }
exit $code
