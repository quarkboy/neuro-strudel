import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const candidates = process.platform === 'win32'
  ? [
      resolve(rootDir, 'services/neurosynth/.venv/Scripts/python.exe'),
      'python',
      'py',
    ]
  : [
      resolve(rootDir, 'services/neurosynth/.venv/bin/python'),
      'python3',
      'python',
    ];

const pythonBin = candidates.find((c) => !c.includes('/') && !c.includes('\\') || existsSync(c)) || 'python';
const child = spawn(pythonBin, process.argv.slice(2), {
  cwd: rootDir,
  stdio: 'inherit',
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
