import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DB_MODULE_PATH = path.join(__dirname, 'db.ts');

/**
 * `lib/db.ts` resolves its file paths at import time and keeps a module-level
 * store, so each scenario runs in a fresh Node process with an isolated data dir.
 */
function runDbScenario(
  dataDir: string,
  body: string,
  tmpDir: string = path.dirname(dataDir)
): void {
  const script = `
    const mod = await import(${JSON.stringify(DB_MODULE_PATH)});
    const db = mod.default ?? mod;
    ${body}
  `;
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    TMPDIR: tmpDir,
    TABFLOW_DATA_DIR: dataDir,
  };
  delete env.VERCEL;
  delete env.AWS_LAMBDA_FUNCTION_NAME;
  delete env.NETLIFY;
  delete env.CF_PAGES;
  const result = spawnSync(
    process.execPath,
    ['--import', 'tsx', '--input-type=module', '-e', script],
    { cwd: path.join(__dirname, '..'), env, encoding: 'utf-8' }
  );
  assert.equal(result.status, 0, `scenario failed:\n${result.stderr}`);
}

function makeDataDir(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tabflow-db-test-'));
  const dataDir = path.join(root, 'tabflow-data');
  fs.mkdirSync(dataDir, { recursive: true });
  return dataDir;
}

function makeLink(id: string, url: string, orderIndex: number) {
  return {
    id,
    user_id: 'u1',
    folder_id: 'fld-1',
    url,
    domain: 'example.com',
    title: `Title ${id}`,
    description: '',
    image_url: null,
    favicon: '',
    status: 'unread',
    order_index: orderIndex,
    reading_minutes: 1,
    tags: [],
    scrape_status: 'ok',
    created_at: `2026-10-20T00:00:0${orderIndex}.000Z`,
    updated_at: `2026-10-20T00:00:0${orderIndex}.000Z`,
  };
}

const FOLDER = {
  id: 'fld-1',
  user_id: 'u1',
  name: 'Inbox',
  parent_id: null,
  order_index: 0,
  color: 'blue',
  collapsed: false,
};

test('quarantines a corrupt DB file instead of overwriting it with an empty store', () => {
  const dataDir = makeDataDir();
  const dbFile = path.join(dataDir, 'tabflow-db.json');
  const corruptBytes = '{"links":[{"id":"precious"';
  fs.writeFileSync(dbFile, corruptBytes, 'utf-8');

  runDbScenario(dataDir, `db.getDatabaseSnapshot('u1');`);

  const quarantined = fs
    .readdirSync(dataDir)
    .filter((name) => name.startsWith('tabflow-db.json.corrupt-'));
  assert.equal(quarantined.length, 1);
  assert.equal(
    fs.readFileSync(path.join(dataDir, quarantined[0]), 'utf-8'),
    corruptBytes
  );
  // A fresh file may exist (the new user was persisted), but it is valid JSON.
  if (fs.existsSync(dbFile)) {
    const fresh = JSON.parse(fs.readFileSync(dbFile, 'utf-8'));
    assert.ok(Array.isArray(fresh.links));
  }
});

test('quarantines valid JSON with the wrong shape', () => {
  const dataDir = makeDataDir();
  const dbFile = path.join(dataDir, 'tabflow-db.json');
  const wrongShape = JSON.stringify({ tabs: ['not-the-schema'] });
  fs.writeFileSync(dbFile, wrongShape, 'utf-8');

  runDbScenario(dataDir, `db.getDatabaseSnapshot('u1');`);

  const quarantined = fs
    .readdirSync(dataDir)
    .filter((name) => name.startsWith('tabflow-db.json.corrupt-'));
  assert.equal(quarantined.length, 1);
  assert.equal(
    fs.readFileSync(path.join(dataDir, quarantined[0]), 'utf-8'),
    wrongShape
  );
});

test('writes atomically: file stays valid JSON and leaves no tmp files', () => {
  const dataDir = makeDataDir();
  const dbFile = path.join(dataDir, 'tabflow-db.json');
  fs.writeFileSync(
    dbFile,
    JSON.stringify({ users: [], folders: [], links: [] }),
    'utf-8'
  );

  runDbScenario(
    dataDir,
    `
    const folder = db.insertFolder('Reading', null, undefined, 'u1');
    db.insertLink({
      user_id: 'u1',
      folder_id: folder.id,
      url: 'https://example.com/article',
      domain: 'example.com',
      title: 'Article',
      description: '',
      image_url: null,
      favicon: '',
      reading_minutes: 1,
      tags: [],
      scrape_status: 'ok',
    });
  `
  );

  const stored = JSON.parse(fs.readFileSync(dbFile, 'utf-8'));
  assert.equal(stored.folders.length, 1);
  assert.equal(stored.links.length, 1);
  assert.equal(stored.links[0].url, 'https://example.com/article');
  assert.deepEqual(
    fs.readdirSync(dataDir).filter((name) => name.endsWith('.tmp')),
    []
  );
});

test('GET snapshot never deletes stored duplicate tabs', () => {
  const dataDir = makeDataDir();
  const dbFile = path.join(dataDir, 'tabflow-db.json');
  const seeded = {
    users: [
      { id: 'u1', email: 'u1@x', name: 'U1', created_at: '2026-10-01T00:00:00.000Z' },
    ],
    folders: [FOLDER],
    links: [
      makeLink('a', 'https://example.com/same?utm_source=x', 0),
      makeLink('b', 'https://example.com/same', 1),
    ],
  };
  fs.writeFileSync(dbFile, JSON.stringify(seeded), 'utf-8');

  runDbScenario(
    dataDir,
    `
    const snapshot = db.getDatabaseSnapshot('u1');
    if (snapshot.links.length !== 2) throw new Error('snapshot hid links: ' + snapshot.links.length);
  `
  );

  const stored = JSON.parse(fs.readFileSync(dbFile, 'utf-8'));
  assert.deepEqual(
    stored.links.map((l: { id: string }) => l.id).sort(),
    ['a', 'b']
  );
});

// Real-world layout: `$TMPDIR/tabflow-data` is a different file from the data dir.
function makeSeparateTmpDir(): { tmpDir: string; tmpDbFile: string } {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tabflow-db-tmp-'));
  return { tmpDir, tmpDbFile: path.join(tmpDir, 'tabflow-data', 'tabflow-db.json') };
}

const SEEDED_TWO_LINKS = {
  users: [{ id: 'u1', email: 'u1@x', name: 'U1', created_at: '2026-10-01T00:00:00.000Z' }],
  folders: [FOLDER],
  links: [makeLink('a', 'https://example.com/a', 0), makeLink('b', 'https://example.com/b', 1)],
};

test('a corrupt TMP file is quarantined and loading falls back to the data-dir file', () => {
  const dataDir = makeDataDir();
  const dbFile = path.join(dataDir, 'tabflow-db.json');
  fs.writeFileSync(dbFile, JSON.stringify(SEEDED_TWO_LINKS), 'utf-8');
  const { tmpDir, tmpDbFile } = makeSeparateTmpDir();
  fs.mkdirSync(path.dirname(tmpDbFile), { recursive: true });
  fs.writeFileSync(tmpDbFile, '{bad json', 'utf-8');

  runDbScenario(
    dataDir,
    `
    const snapshot = db.getDatabaseSnapshot('u1');
    if (snapshot.links.length !== 2) throw new Error('expected 2 links, got ' + snapshot.links.length);
  `,
    tmpDir
  );

  assert.equal(fs.existsSync(tmpDbFile), false);
  assert.equal(
    fs.readdirSync(path.dirname(tmpDbFile)).filter((n) => n.includes('.corrupt-')).length,
    1
  );
  assert.equal(JSON.parse(fs.readFileSync(dbFile, 'utf-8')).links.length, 2);
});

test('a transient read error never creates a TMP file that hides the real data', () => {
  const dataDir = makeDataDir();
  const dbFile = path.join(dataDir, 'tabflow-db.json');
  const original = JSON.stringify(SEEDED_TWO_LINKS);
  fs.writeFileSync(dbFile, original, 'utf-8');
  const { tmpDir, tmpDbFile } = makeSeparateTmpDir();

  runDbScenario(
    dataDir,
    `
    const fs = (await import('fs')).default;
    const realRead = fs.readFileSync;
    let failNext = true;
    fs.readFileSync = function (file, ...rest) {
      if (failNext && file === ${JSON.stringify(dbFile)}) {
        failNext = false;
        throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
      }
      return realRead.call(this, file, ...rest);
    };
    // Guest GET for a new user while the file is unreadable: works, writes nothing.
    const during = db.getDatabaseSnapshot('guest-new');
    if (during.links.length !== 0) throw new Error('unexpected links');
    // Next request: the read succeeds again and the real data is served.
    const after = db.getDatabaseSnapshot('u1');
    if (after.links.length !== 2) throw new Error('expected 2 links, got ' + after.links.length);
  `,
    tmpDir
  );

  assert.equal(fs.existsSync(tmpDbFile), false);
  assert.equal(JSON.parse(fs.readFileSync(dbFile, 'utf-8')).links.length, 2);
});

test('mutations fail instead of writing while the DB file is unreadable', () => {
  const dataDir = makeDataDir();
  const dbFile = path.join(dataDir, 'tabflow-db.json');
  const original = JSON.stringify(SEEDED_TWO_LINKS);
  fs.writeFileSync(dbFile, original, 'utf-8');
  const { tmpDir, tmpDbFile } = makeSeparateTmpDir();

  runDbScenario(
    dataDir,
    `
    const fs = (await import('fs')).default;
    const realRead = fs.readFileSync;
    fs.readFileSync = function (file, ...rest) {
      if (file === ${JSON.stringify(dbFile)}) {
        throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
      }
      return realRead.call(this, file, ...rest);
    };
    let threw = false;
    try {
      db.insertFolder('Reading', null, undefined, 'u1');
    } catch {
      threw = true;
    }
    if (!threw) throw new Error('insertFolder should refuse to write');
  `,
    tmpDir
  );

  assert.equal(fs.existsSync(tmpDbFile), false);
  assert.equal(fs.readFileSync(dbFile, 'utf-8'), original);
});

test('quarantine never overwrites an earlier quarantine file from the same millisecond', () => {
  const dataDir = makeDataDir();
  const dbFile = path.join(dataDir, 'tabflow-db.json');
  fs.writeFileSync(dbFile, '{new', 'utf-8');

  runDbScenario(
    dataDir,
    `
    const fs = (await import('fs')).default;
    Date.now = () => 42;
    fs.writeFileSync(${JSON.stringify(dbFile)} + '.corrupt-42-' + process.pid, '{old', 'utf-8');
    db.getDatabaseSnapshot('u1');
  `
  );

  const contents = fs
    .readdirSync(dataDir)
    .filter((name) => name.startsWith('tabflow-db.json.corrupt-42-'))
    .map((name) => fs.readFileSync(path.join(dataDir, name), 'utf-8'))
    .sort();
  assert.deepEqual(contents, ['{new', '{old']);
});

test('a failed write never leaves a truncated DB file', () => {
  const dataDir = makeDataDir();
  const dbFile = path.join(dataDir, 'tabflow-db.json');
  const original = JSON.stringify(SEEDED_TWO_LINKS);
  fs.writeFileSync(dbFile, original, 'utf-8');
  const { tmpDir } = makeSeparateTmpDir();

  runDbScenario(
    dataDir,
    `
    const fs = (await import('fs')).default;
    const realWrite = fs.writeFileSync;
    // Disk full mid-write: half the bytes land, then the write throws.
    fs.writeFileSync = function (file, data, ...rest) {
      realWrite.call(this, file, String(data).slice(0, 10), ...rest);
      throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
    };
    db.insertFolder('Reading', null, undefined, 'u1');
  `,
    tmpDir
  );

  assert.equal(fs.readFileSync(dbFile, 'utf-8'), original);
});

test('a primary that cannot be written falls back to TMP, which the next process loads', () => {
  const dataDir = makeDataDir();
  const dbFile = path.join(dataDir, 'tabflow-db.json');
  const original = JSON.stringify(SEEDED_TWO_LINKS);
  fs.writeFileSync(dbFile, original, 'utf-8');
  const { tmpDir, tmpDbFile } = makeSeparateTmpDir();

  runDbScenario(
    dataDir,
    `
    const fs = (await import('fs')).default;
    const realRename = fs.renameSync;
    const realWrite = fs.writeFileSync;
    const readOnly = () => Object.assign(new Error('EROFS: read-only file system'), { code: 'EROFS' });
    fs.renameSync = function (from, to) {
      if (to === ${JSON.stringify(dbFile)}) throw readOnly();
      return realRename.call(this, from, to);
    };
    fs.writeFileSync = function (file, ...rest) {
      if (String(file).startsWith(${JSON.stringify(dbFile)})) throw readOnly();
      return realWrite.call(this, file, ...rest);
    };
    db.insertFolder('Reading', null, undefined, 'u1');
  `,
    tmpDir
  );
  assert.equal(fs.readFileSync(dbFile, 'utf-8'), original);

  runDbScenario(
    dataDir,
    `
    const snapshot = db.getDatabaseSnapshot('u1');
    if (snapshot.folders.length !== 2) throw new Error('expected 2 folders, got ' + snapshot.folders.length);
    if (snapshot.links.length !== 2) throw new Error('expected 2 links, got ' + snapshot.links.length);
  `,
    tmpDir
  );
  assert.equal(JSON.parse(fs.readFileSync(tmpDbFile, 'utf-8')).folders.length, 2);
});

test('corrupt files that cannot be quarantined are all protected, TMP included', () => {
  const dataDir = makeDataDir();
  const dbFile = path.join(dataDir, 'tabflow-db.json');
  fs.writeFileSync(dbFile, '{data-corrupt', 'utf-8');
  const { tmpDir, tmpDbFile } = makeSeparateTmpDir();
  fs.mkdirSync(path.dirname(tmpDbFile), { recursive: true });
  fs.writeFileSync(tmpDbFile, '{tmp-corrupt-with-links', 'utf-8');

  runDbScenario(
    dataDir,
    `
    const fs = (await import('fs')).default;
    const realRename = fs.renameSync;
    fs.renameSync = function (from, to) {
      if (String(to).includes('.corrupt-')) {
        throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
      }
      return realRename.call(this, from, to);
    };
    db.getDatabaseSnapshot('u1');
    try {
      db.insertFolder('Reading', null, undefined, 'u1');
    } catch {
      // refusing to write is fine; overwriting a protected file is not
    }
  `,
    tmpDir
  );

  assert.equal(fs.readFileSync(dbFile, 'utf-8'), '{data-corrupt');
  assert.equal(fs.readFileSync(tmpDbFile, 'utf-8'), '{tmp-corrupt-with-links');
});

test('a symlinked DB file keeps its link and the persistent target is updated', () => {
  const dataDir = makeDataDir();
  const dbFile = path.join(dataDir, 'tabflow-db.json');
  const diskDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tabflow-db-disk-'));
  const diskFile = path.join(diskDir, 'db.json');
  fs.writeFileSync(diskFile, JSON.stringify(SEEDED_TWO_LINKS), 'utf-8');
  fs.symlinkSync(diskFile, dbFile);
  const { tmpDir, tmpDbFile } = makeSeparateTmpDir();

  runDbScenario(dataDir, `db.insertFolder('Reading', null, undefined, 'u1');`, tmpDir);

  assert.ok(fs.lstatSync(dbFile).isSymbolicLink());
  assert.equal(JSON.parse(fs.readFileSync(diskFile, 'utf-8')).folders.length, 2);
  assert.deepEqual(fs.readdirSync(diskDir), ['db.json']);
  assert.equal(fs.existsSync(tmpDbFile), false);
});

test('a rename blocked with EBUSY (single-file bind mount) writes the primary in place, not TMP', () => {
  const dataDir = makeDataDir();
  const dbFile = path.join(dataDir, 'tabflow-db.json');
  fs.writeFileSync(dbFile, JSON.stringify(SEEDED_TWO_LINKS), 'utf-8');
  const { tmpDir, tmpDbFile } = makeSeparateTmpDir();

  runDbScenario(
    dataDir,
    `
    const fs = (await import('fs')).default;
    const realRename = fs.renameSync;
    fs.renameSync = function (from, to) {
      if (to === ${JSON.stringify(dbFile)}) {
        throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
      }
      return realRename.call(this, from, to);
    };
    db.insertFolder('Reading', null, undefined, 'u1');
  `,
    tmpDir
  );

  assert.equal(JSON.parse(fs.readFileSync(dbFile, 'utf-8')).folders.length, 2);
  assert.deepEqual(fs.readdirSync(dataDir), ['tabflow-db.json']);
  assert.equal(fs.existsSync(tmpDbFile), false);
});

test(
  'a writable DB file in a read-only dir (EACCES on tmp create) is written in place, not TMP',
  { skip: process.getuid?.() === 0 ? 'root ignores directory permissions' : false },
  () => {
    const dataDir = makeDataDir();
    const dbFile = path.join(dataDir, 'tabflow-db.json');
    fs.writeFileSync(dbFile, JSON.stringify(SEEDED_TWO_LINKS), 'utf-8');
    fs.chmodSync(dbFile, 0o666);
    fs.chmodSync(dataDir, 0o555);
    const { tmpDir, tmpDbFile } = makeSeparateTmpDir();

    try {
      runDbScenario(dataDir, `db.insertFolder('Reading', null, undefined, 'u1');`, tmpDir);
    } finally {
      fs.chmodSync(dataDir, 0o755);
    }

    assert.equal(JSON.parse(fs.readFileSync(dbFile, 'utf-8')).folders.length, 2);
    assert.deepEqual(fs.readdirSync(dataDir), ['tabflow-db.json']);
    assert.equal(fs.existsSync(tmpDbFile), false);
  }
);

test('the in-place write fallback never overwrites a protected corrupt file', () => {
  const dataDir = makeDataDir();
  const dbFile = path.join(dataDir, 'tabflow-db.json');
  fs.writeFileSync(dbFile, '{data-corrupt', 'utf-8');
  const { tmpDir } = makeSeparateTmpDir();

  runDbScenario(
    dataDir,
    `
    const fs = (await import('fs')).default;
    // Every rename is blocked: quarantine fails AND the atomic write would fall back in place.
    fs.renameSync = function () {
      throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
    };
    db.getDatabaseSnapshot('u1');
    try {
      db.insertFolder('Reading', null, undefined, 'u1');
    } catch {
      // refusing to write is fine; overwriting a protected file is not
    }
  `,
    tmpDir
  );

  assert.equal(fs.readFileSync(dbFile, 'utf-8'), '{data-corrupt');
});
