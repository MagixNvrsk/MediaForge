'use strict';
const { spawn } = require('child_process');
const path = require('path');

const electron = require('electron');
const args = ['.'];
if (process.platform === 'linux') args.push('--no-sandbox');

const child = spawn(electron, args, {
  cwd: path.resolve(__dirname, '..'),
  env: {
    ...process.env,
    MEDIAFORGE_SMOKE_TEST: '1',
    ELECTRON_DISABLE_SECURITY_WARNINGS: 'true'
  },
  stdio: 'inherit',
  windowsHide: true
});

const timeout = setTimeout(() => {
  console.error('[smoke] Electron process exceeded 70 seconds');
  child.kill();
  process.exitCode = 1;
}, 70000);

child.on('error', error => {
  clearTimeout(timeout);
  console.error('[smoke] Could not launch Electron:', error);
  process.exitCode = 1;
});

child.on('exit', (code, signal) => {
  clearTimeout(timeout);
  if (code === 0) {
    console.log('[smoke] Electron startup and renderer initialization passed');
    return;
  }
  console.error(`[smoke] Electron exited with code ${code} (signal: ${signal || 'none'})`);
  process.exitCode = code || 1;
});
