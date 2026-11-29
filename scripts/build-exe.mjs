#!/usr/bin/env node
/**
 * Builds the Windows single-executable distribution.
 *
 * Output: release/RecLastMem/
 *   RecLastMem.exe          Node SEA binary with the server bundled
 *   Start-RecLastMem.vbs    hidden launcher (no console window)
 *   Stop-RecLastMem.bat     stops the running instance and clears the lock
 *   base/                   memory template
 *   app/client/dist/        dashboard build
 *   app/server/assets/      icons
 *   app/server/tray.ps1     tray icon script
 *   config.example.json  package.json  README.md  LICENSE
 *
 * Requirements: Windows, Node 20+, npm dependencies installed.
 * Usage: npm run build && npm run build:exe
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const repoRoot = path.resolve(import.meta.dirname, '..');
const buildDir = path.join(repoRoot, '.build');
const releaseDir = path.join(repoRoot, 'release', 'RecLastMem');
const exeName = 'RecLastMem.exe';
const sentinel = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';

function step(message) {
  console.log(`\n> ${message}`);
}

function copyDir(source, target) {
  fs.mkdirSync(target, { recursive: true });
  fs.cpSync(source, target, { recursive: true });
}

step('Checking prerequisites');
for (const required of ['package.json', path.join('app', 'client', 'dist', 'index.html')]) {
  if (!fs.existsSync(path.join(repoRoot, required))) {
    console.error(`Missing ${required}. Run "npm run build" first.`);
    process.exit(1);
  }
}

fs.rmSync(buildDir, { recursive: true, force: true });
fs.mkdirSync(buildDir, { recursive: true });
fs.rmSync(releaseDir, { recursive: true, force: true });
fs.mkdirSync(releaseDir, { recursive: true });

step('Bundling the server with esbuild');
execFileSync(
  process.execPath,
  [
    path.join(repoRoot, 'node_modules', 'esbuild', 'bin', 'esbuild'),
    path.join(repoRoot, 'app', 'server', 'index.js'),
    '--bundle',
    '--platform=node',
    '--format=cjs',
    '--target=node20',
    '--outfile=.build/server.cjs',
    '--define:import.meta.dirname=__dirname',
    '--log-level=warning',
  ],
  { cwd: repoRoot, stdio: 'inherit' },
);

step('Generating the SEA blob');
const seaConfig = {
  main: path.join(buildDir, 'server.cjs'),
  output: path.join(buildDir, 'sea.blob'),
  disableExperimentalSEAWarning: true,
  useSnapshot: false,
  useCodeCache: false,
};
const seaConfigPath = path.join(buildDir, 'sea-config.json');
fs.writeFileSync(seaConfigPath, JSON.stringify(seaConfig, null, 2), 'utf8');
execFileSync(process.execPath, ['--experimental-sea-config', seaConfigPath], {
  cwd: repoRoot,
  stdio: 'inherit',
});

step('Creating the executable');
const exePath = path.join(releaseDir, exeName);
fs.copyFileSync(process.execPath, exePath);

step('Injecting the blob with postject');
execFileSync(
  process.execPath,
  [
    path.join(repoRoot, 'node_modules', 'postject', 'dist', 'cli.js'),
    exePath,
    'NODE_SEA_BLOB',
    path.join(buildDir, 'sea.blob'),
    '--sentinel-fuse',
    sentinel,
  ],
  { cwd: repoRoot, stdio: 'inherit' },
);

step('Copying runtime resources');
copyDir(path.join(repoRoot, 'base'), path.join(releaseDir, 'base'));
copyDir(path.join(repoRoot, 'app', 'client', 'dist'), path.join(releaseDir, 'app', 'client', 'dist'));
copyDir(
  path.join(repoRoot, 'app', 'server', 'assets'),
  path.join(releaseDir, 'app', 'server', 'assets'),
);
fs.copyFileSync(
  path.join(repoRoot, 'app', 'server', 'tray.ps1'),
  path.join(releaseDir, 'app', 'server', 'tray.ps1'),
);
for (const file of ['config.example.json', 'package.json', 'README.md', 'LICENSE']) {
  fs.copyFileSync(path.join(repoRoot, file), path.join(releaseDir, file));
}

step('Writing launchers');
fs.writeFileSync(
  path.join(releaseDir, 'Start-RecLastMem.vbs'),
  [
    "' Starts RecLastMem without a console window.",
    'Set shell = CreateObject("WScript.Shell")',
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    'folder = fso.GetParentFolderName(WScript.ScriptFullName)',
    'shell.CurrentDirectory = folder',
    'shell.Run """" & folder & "\\RecLastMem.exe""", 0, False',
    '',
  ].join('\r\n'),
  'utf8',
);

fs.writeFileSync(
  path.join(releaseDir, 'Stop-RecLastMem.bat'),
  [
    '@echo off',
    'setlocal',
    'set LOCK=%APPDATA%\\RecLastMem\\instance.lock',
    'if not exist "%LOCK%" (',
    '  echo RecLastMem is not running.',
    '  exit /b 0',
    ')',
    'set /p PID=<"%LOCK%"',
    'echo Stopping RecLastMem (pid %PID%)...',
    'taskkill /PID %PID% /F >nul 2>nul',
    'del /q "%LOCK%" >nul 2>nul',
    'echo Stopped.',
    '',
  ].join('\r\n'),
  'utf8',
);

const sizeMb = (fs.statSync(exePath).size / (1024 * 1024)).toFixed(1);
step(`Done: release/RecLastMem (${exeName}, ${sizeMb} MB)`);
console.log('Run Start-RecLastMem.vbs for a windowless start, or the .exe directly.');
