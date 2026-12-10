import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const testDistDir = path.join(repoRoot, '.test-dist');
const tscBin = path.join(repoRoot, 'node_modules', 'typescript', 'bin', 'tsc');

function cleanTestDist() {
  fs.rmSync(testDistDir, { recursive: true, force: true });
}

function collectTestFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTestFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.test.js')) {
      files.push(fullPath);
    }
  }
  return files.sort();
}

function main() {
  try {
    cleanTestDist();

    const compileResult = spawnSync(process.execPath, [tscBin, '-p', 'tsconfig.test.json'], {
      cwd: repoRoot,
      stdio: 'inherit',
    });
    if (compileResult.error) {
      throw compileResult.error;
    }
    if (compileResult.status !== 0) {
      process.exitCode = compileResult.status ?? 1;
      return;
    }

    const testFiles = collectTestFiles(path.join(testDistDir, 'tests'));
    if (testFiles.length === 0) {
      console.error('No compiled test files found under .test-dist/tests.');
      process.exitCode = 1;
      return;
    }

    const testResult = spawnSync(process.execPath, ['--test', ...testFiles], {
      cwd: repoRoot,
      stdio: 'inherit',
    });
    if (testResult.error) {
      throw testResult.error;
    }
    if (testResult.status !== 0) {
      process.exitCode = testResult.status ?? 1;
    }
  } finally {
    cleanTestDist();
  }
}

main();
