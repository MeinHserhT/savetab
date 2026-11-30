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
function runDbScenario(dataDir: string, body: string): void {
  const script = `
    const mod = await import(${JSON.stringify(DB_MODULE_PATH)});
    const db = mod.default ?? mod;
    ${body}
  `;
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    TMPDIR: path.dirname(dataDir),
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
