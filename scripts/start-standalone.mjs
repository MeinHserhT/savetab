import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

const root = process.cwd();
const standaloneDir = join(root, '.next', 'standalone');
const serverEntry = join(standaloneDir, 'server.js');

if (!existsSync(serverEntry)) {
  console.error(
    'Missing .next/standalone/server.js. Run `npm run build` before `npm run start:standalone`.'
  );
  process.exit(1);
}

const staticSrc = join(root, '.next', 'static');
const staticDest = join(standaloneDir, '.next', 'static');
if (existsSync(staticSrc)) {
  mkdirSync(join(standaloneDir, '.next'), { recursive: true });
  cpSync(staticSrc, staticDest, { recursive: true, force: true });
}

const publicSrc = join(root, 'public');
const publicDest = join(standaloneDir, 'public');
if (existsSync(publicSrc)) {
  cpSync(publicSrc, publicDest, { recursive: true, force: true });
}

const child = spawn(process.execPath, [serverEntry], {
  cwd: standaloneDir,
  stdio: 'inherit',
  env: process.env,
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (!child.killed) {
      child.kill(signal);
    }
  });
}

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
