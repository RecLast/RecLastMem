#!/usr/bin/env node
/**
 * Builds the Windows single-executable distribution.
 *
 * Output: release/RecLastMem/
 *   RecLastMem.exe          windowless launcher (C#)
 *   RecLastMem.Service.exe  Node SEA binary with the server bundled
 *   RecLastMem.Tray.exe     branded tray icon (C#)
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
const exeName = 'RecLastMem.Service.exe';
const iconPath = path.join(repoRoot, 'app', 'server', 'assets', 'tray.ico');
const sentinel = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));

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

step('Preparing bundled uv');
execFileSync(process.execPath, [path.join(repoRoot, 'scripts', 'fetch-uv.mjs')], {
  cwd: repoRoot,
  stdio: 'inherit',
});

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

// rcedit runs before postject: editing resources after the SEA blob is
// injected can corrupt it.
step('Embedding the icon and version information');
try {
  const { rcedit } = await import('rcedit');
  await rcedit(exePath, {
    icon: iconPath,
    'version-string': {
      CompanyName: 'UmitEski Studio',
      FileDescription: 'RecLastMem Service',
      ProductName: 'RecLastMem',
      LegalCopyright: 'AGPL-3.0-only',
    },
    'file-version': pkg.version,
    'product-version': pkg.version,
  });
} catch (error) {
  console.error(`rcedit failed: ${error.message}`);
  process.exit(1);
}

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
fs.mkdirSync(path.join(releaseDir, 'tools'), { recursive: true });
fs.copyFileSync(
  path.join(repoRoot, 'vendor', 'uv.exe'),
  path.join(releaseDir, 'tools', 'uv.exe'),
);

step('Building the desktop helpers');
execFileSync(
  'powershell.exe',
  [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    path.join(repoRoot, 'scripts', 'build-desktop.ps1'),
    '-ReleaseDir',
    releaseDir,
  ],
  { cwd: repoRoot, stdio: 'inherit' },
);

const sizeMb = (fs.statSync(exePath).size / (1024 * 1024)).toFixed(1);
step(`Done: release/RecLastMem (${exeName}, ${sizeMb} MB)`);
console.log('Run RecLastMem.exe for a windowless start. RecLastMem.Service.exe keeps the console for debugging.');
