// Puts OrionView where people look for programs, so it starts without a terminal:
//   Windows: an icon on the desktop and in the Start menu
//   Linux:   an entry in the applications menu
// Made again each time the setup file runs, so it is right after the app folder was moved.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const APP_DIR = __dirname;
const ICONS = path.join(APP_DIR, 'public', 'assets');

// Values go in through the environment, so no folder name can be read as a command
const WINDOWS_SCRIPT = `
$ErrorActionPreference = 'Stop'
$shell = New-Object -ComObject WScript.Shell
foreach ($place in 'Desktop', 'Programs') {
  $folder = [Environment]::GetFolderPath($place)
  if (-not $folder) { continue }
  $link = $shell.CreateShortcut((Join-Path $folder 'OrionView.lnk'))
  $link.TargetPath = $env:ORION_TARGET
  $link.Arguments = 'icon'
  $link.WorkingDirectory = $env:ORION_APP
  $link.IconLocation = $env:ORION_ICON
  $link.Description = 'Bible verses, songs and PowerPoint for church'
  $link.WindowStyle = 7
  $link.Save()
}`; // 7: minimized, because the setup window has nothing to show here

function addOnWindows() {
  const env = { ...process.env, ORION_APP: APP_DIR, ORION_TARGET: path.join(APP_DIR, 'setup_windows.bat'), ORION_ICON: path.join(ICONS, 'icon.ico') };
  return new Promise((resolve, reject) => {
    execFile('powershell', ['-NoProfile', '-Command', WINDOWS_SCRIPT], { env, windowsHide: true, timeout: 30000 }, (err) => (err ? reject(err) : resolve()));
  });
}

// Desktop files have two layers of escaping: one for every text, one more inside a quoted argument
const text = (s) => s.replace(/\\/g, '\\\\');
const argument = (s) => text(`"${s.replace(/["`$\\]/g, '\\$&')}"`).replace(/%/g, '%%');

function addOnLinux() {
  const dir = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'applications');
  // The menu may not know the terminal's PATH, so the setup file is told where Node.js is
  const command = ['bash', argument(path.join(APP_DIR, 'setup_linux.sh')), 'icon', argument(process.execPath)].join(' ');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'orionview.desktop'), [
    '[Desktop Entry]',
    'Type=Application',
    'Name=OrionView',
    'Comment=Bible verses, songs and PowerPoint for church',
    `Exec=${command}`,
    `Icon=${text(path.join(ICONS, 'icon.png'))}`,
    'Terminal=false',
    'Categories=Office;Presentation;',
    '',
  ].join('\n'));
}

// Returns where the icon is, or null on systems that get none
async function addShortcut() {
  if (process.platform === 'win32') {
    await addOnWindows();
    return 'on the desktop';
  }
  if (process.platform === 'linux') {
    addOnLinux();
    return 'in the applications menu';
  }
  return null;
}

module.exports = { addShortcut };
