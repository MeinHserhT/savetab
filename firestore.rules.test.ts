/**
 * Executable Firestore security rules test suite for TabFlow.
 * Run with: npm run test:rules
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-tabflow-rules';
const RULES = readFileSync(new URL('./firestore.rules', import.meta.url), 'utf8');

let testEnv: RulesTestEnvironment;

function parseEmulatorHost(): { host: string; port: number } {
  const raw = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  const [host, portStr] = raw.split(':');
  return { host: host || '127.0.0.1', port: Number(portStr) || 8080 };
}

function validProfile(uid: string) {
  return {
    uid,
    displayName: 'Alice',
    photoURL: 'https://lh3.googleusercontent.com/a/photo',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function validFolder(uid: string, id = 'fld-1') {
  return {
    id,
    user_id: uid,
    name: 'Research',
    color: 'blue',
    collapsed: false,
    order_index: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function validLink(uid: string, id = 'lnk-1', folderId = 'fld-1') {
  return {
    id,
    user_id: uid,
    folder_id: folderId,
    url: 'https://example.com/article',
    domain: 'example.com',
    title: 'Example Article',
    description: 'Summary text',
    image_url: 'https://example.com/og.png',
    favicon: '/favicon.ico',
    status: 'UNREAD',
    order_index: 0,
    reading_minutes: 5,
    scrape_status: 'ok',
    channel_name: 'Example Channel',
    video_duration: '12:34',
    tags: ['docs', 'research'],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

before(async () => {
  const { host, port } = parseEmulatorHost();
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { host, port, rules: RULES },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

after(async () => {
  await testEnv.cleanup();
});

test('unauthenticated requests are denied everywhere', async () => {
  const db = testEnv.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(db, 'users', 'alice')));
  await assertFails(setDoc(doc(db, 'users', 'alice'), validProfile('alice')));
  await assertFails(setDoc(doc(db, 'users', 'alice', 'folders', 'fld-1'), validFolder('alice')));
  await assertFails(setDoc(doc(db, 'users', 'alice', 'links', 'lnk-1'), validLink('alice')));
});

test('user profile allows owner create/update with strict keys and blocks delete/spoof/immutable change', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const aliceRef = doc(aliceDb, 'users', 'alice');

  await assertSucceeds(setDoc(aliceRef, validProfile('alice')));
  await assertSucceeds(getDoc(aliceRef));
  await assertSucceeds(
    updateDoc(aliceRef, { displayName: 'Alice Updated', updatedAt: serverTimestamp() })
  );

  // Cross-tenant read/write denied
  await assertFails(getDoc(doc(bobDb, 'users', 'alice')));
  await assertFails(
    updateDoc(doc(bobDb, 'users', 'alice'), { displayName: 'Hack', updatedAt: serverTimestamp() })
  );

  // Delete denied
  await assertFails(deleteDoc(aliceRef));

  // Shadow key rejected
  await assertFails(
    setDoc(doc(bobDb, 'users', 'bob'), { ...validProfile('bob'), isAdmin: true })
  );

  // Client-forged timestamp rejected
  await assertFails(
    updateDoc(aliceRef, {
      displayName: 'Forged Time',
      updatedAt: Timestamp.fromMillis(1700000000000),
    })
  );

  // Non-http photoURL rejected
  await assertFails(
    updateDoc(aliceRef, { photoURL: 'javascript:alert(1)', updatedAt: serverTimestamp() })
  );

  // Immutable createdAt cannot be changed on update
  await assertFails(
    updateDoc(aliceRef, { createdAt: serverTimestamp(), updatedAt: serverTimestamp() })
  );
});

test('folders enforce owner isolation, key allowlist, immutability, and server time', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const folderRef = doc(aliceDb, 'users', 'alice', 'folders', 'fld-1');

  await assertSucceeds(setDoc(folderRef, validFolder('alice', 'fld-1')));
  await assertSucceeds(
    updateDoc(folderRef, { name: 'Renamed', color: 'emerald', order_index: 2, updatedAt: serverTimestamp() })
  );

  // Cross-tenant denied
  await assertFails(getDoc(doc(bobDb, 'users', 'alice', 'folders', 'fld-1')));
  await assertFails(setDoc(doc(bobDb, 'users', 'alice', 'folders', 'fld-2'), validFolder('bob', 'fld-2')));

  // Shadow field injection denied
  await assertFails(
    setDoc(doc(aliceDb, 'users', 'alice', 'folders', 'fld-shadow'), {
      ...validFolder('alice', 'fld-shadow'),
      isAdmin: true,
    })
  );

  // Invalid color denied
  await assertFails(
    updateDoc(folderRef, { color: 'neon-pink', updatedAt: serverTimestamp() })
  );

  // Immutable id / createdAt denied
  await assertFails(updateDoc(folderRef, { id: 'fld-other', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(folderRef, { createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));

  await assertSucceeds(deleteDoc(folderRef));
});

test('links accept all app fields including channel_name, video_duration, tags and enforce invariants', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const linkRef = doc(aliceDb, 'users', 'alice', 'links', 'lnk-1');

  await assertSucceeds(setDoc(linkRef, validLink('alice', 'lnk-1', 'fld-1')));
  await assertSucceeds(
    updateDoc(linkRef, {
      folder_id: 'fld-2',
      order_index: 3,
      channel_name: 'Updated Channel',
      video_duration: '45:00',
      updatedAt: serverTimestamp(),
    })
  );

  // Cross-tenant denied
  await assertFails(getDoc(doc(bobDb, 'users', 'alice', 'links', 'lnk-1')));

  // Non-http URL on create denied
  await assertFails(
    setDoc(doc(aliceDb, 'users', 'alice', 'links', 'lnk-js'), {
      ...validLink('alice', 'lnk-js'),
      url: 'javascript:alert(1)',
    })
  );

  // Non-http image_url denied
  await assertFails(
    setDoc(doc(aliceDb, 'users', 'alice', 'links', 'lnk-img'), {
      ...validLink('alice', 'lnk-img'),
      image_url: 'javascript:alert(1)',
    })
  );

  // Shadow field denied
  await assertFails(
    setDoc(doc(aliceDb, 'users', 'alice', 'links', 'lnk-extra'), {
      ...validLink('alice', 'lnk-extra'),
      extraField: 'nope',
    })
  );

  // Immutable url cannot be modified on update
  await assertFails(
    updateDoc(linkRef, { url: 'https://evil.example/', updatedAt: serverTimestamp() })
  );

  // Immutable user_id cannot be modified on update
  await assertFails(
    updateDoc(linkRef, { user_id: 'bob', updatedAt: serverTimestamp() })
  );

  // Immutable createdAt cannot be modified on update when valid timestamp already exists
  await assertFails(
    updateDoc(linkRef, { createdAt: serverTimestamp(), updatedAt: serverTimestamp() })
  );

  // Tags over 20 items denied
  await assertFails(
    setDoc(doc(aliceDb, 'users', 'alice', 'links', 'lnk-tags'), {
      ...validLink('alice', 'lnk-tags'),
      tags: Array.from({ length: 21 }, (_, i) => `t${i}`),
    })
  );

  // Client-forged updatedAt denied
  await assertFails(
    updateDoc(linkRef, {
      order_index: 4,
      updatedAt: Timestamp.fromMillis(1700000000000),
    })
  );

  await assertSucceeds(deleteDoc(linkRef));
});

test('batched guest->cloud seed with >20 links succeeds (no per-link exists() limit hit)', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const batch = writeBatch(aliceDb);
  batch.set(doc(aliceDb, 'users', 'alice', 'folders', 'fld-1'), validFolder('alice', 'fld-1'));
  for (let i = 0; i < 25; i++) {
    batch.set(
      doc(aliceDb, 'users', 'alice', 'links', `lnk-${i}`),
      validLink('alice', `lnk-${i}`, 'fld-1')
    );
  }
  await assertSucceeds(batch.commit());
});

test('reorder repair fallback can repair a legacy link missing a timestamp createdAt', async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'users', 'alice', 'links', 'lnk-legacy'), {
      id: 'lnk-legacy',
      user_id: 'alice',
      folder_id: 'fld-1',
      url: 'https://example.com/old',
      domain: 'example.com',
      title: 'Old Tab',
      status: 'UNREAD',
      order_index: 0,
      createdAt: 'not-a-timestamp',
      updatedAt: Timestamp.fromMillis(1700000000000),
    });
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const ref = doc(aliceDb, 'users', 'alice', 'links', 'lnk-legacy');
  const repairFields = { ...validLink('alice', 'lnk-legacy', 'fld-2') };
  const { url: _u, user_id: _uid, ...mergeFields } = repairFields;
  void _u;
  void _uid;

  await assertSucceeds(setDoc(ref, mergeFields, { merge: true }));
});

test('legacy root /folders and /links are read+delete only by owner (create/update denied)', async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const adminDb = ctx.firestore();
    await setDoc(doc(adminDb, 'folders', 'fld-old'), {
      id: 'fld-old',
      user_id: 'alice',
      name: 'Legacy',
      color: 'blue',
      collapsed: false,
      order_index: 0,
    });
    await setDoc(doc(adminDb, 'links', 'lnk-old'), {
      id: 'lnk-old',
      user_id: 'alice',
      folder_id: 'fld-old',
      url: 'https://example.com/legacy',
      domain: 'example.com',
      title: 'Legacy Tab',
      status: 'UNREAD',
      order_index: 0,
    });
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();

  // Owner can list & delete legacy root docs (for migration)
  const foldersSnap = await assertSucceeds(
    getDocs(query(collection(aliceDb, 'folders'), where('user_id', '==', 'alice')))
  );
  assert.equal(foldersSnap.size, 1);
  const linksSnap = await assertSucceeds(
    getDocs(query(collection(aliceDb, 'links'), where('user_id', '==', 'alice')))
  );
  assert.equal(linksSnap.size, 1);

  // Other users cannot read or delete Alice's legacy root docs
  await assertFails(getDoc(doc(bobDb, 'folders', 'fld-old')));
  await assertFails(deleteDoc(doc(bobDb, 'links', 'lnk-old')));

  // Nobody can create or update legacy root docs
  await assertFails(setDoc(doc(aliceDb, 'folders', 'fld-new'), validFolder('alice', 'fld-new')));
  await assertFails(updateDoc(doc(aliceDb, 'folders', 'fld-old'), { name: 'Edit' }));
  await assertFails(setDoc(doc(aliceDb, 'links', 'lnk-new'), validLink('alice', 'lnk-new')));
  await assertFails(updateDoc(doc(aliceDb, 'links', 'lnk-old'), { title: 'Edit' }));

  // Owner can delete after migration
  await assertSucceeds(deleteDoc(doc(aliceDb, 'links', 'lnk-old')));
  await assertSucceeds(deleteDoc(doc(aliceDb, 'folders', 'fld-old')));
});
