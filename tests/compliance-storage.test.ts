import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_BACKGROUND_CONFIG,
  WORKSPACE_BACKGROUND_STORAGE_KEY,
} from '../lib/background-presets';
import { parseStoredBackgroundConfig } from '../lib/background-storage';
import {
  GUEST_WORKSPACE_IDB_SYNC_KEY,
  GUEST_WORKSPACE_KEY,
  KeyValueStorage,
  SEEDED_GUEST_IDS_KEY_PREFIX,
  WORKSPACE_CACHE_KEY_PREFIX,
  clearLocalTabFlowStorageKeys,
} from '../lib/workspace-storage';

function createMemoryStorage(initial: Record<string, string> = {}): KeyValueStorage & {
  dump: () => Record<string, string>;
} {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
    removeItem(key: string) {
      map.delete(key);
    },
    dump() {
      return Object.fromEntries(map.entries());
    },
  };
}

describe('parseStoredBackgroundConfig legacy preset migration', () => {
  it('defaults to solid canvas color when storage is empty', () => {
    assert.deepEqual(parseStoredBackgroundConfig(null), DEFAULT_BACKGROUND_CONFIG);
    assert.equal(DEFAULT_BACKGROUND_CONFIG.kind, 'none');
  });

  it('migrates legacy anime preset configs cleanly to kind="none" while preserving sliders', () => {
    const legacy = JSON.stringify({
      kind: 'preset',
      presetId: 'white-dragon',
      dimOpacity: 60,
      blurPx: 4,
      groupTransparency: 30,
      fit: 'contain',
    });

    const parsed = parseStoredBackgroundConfig(legacy);
    assert.equal(parsed.kind, 'none');
    assert.equal(parsed.customUrl, null);
    assert.equal(parsed.customFileName, null);
    assert.equal(parsed.dimOpacity, 60);
    assert.equal(parsed.blurPx, 4);
    assert.equal(parsed.groupTransparency, 30);
    assert.equal(parsed.fit, 'contain');
  });

  it('retains valid custom HTTPS URLs and custom uploads', () => {
    const customUrl = parseStoredBackgroundConfig(
      JSON.stringify({
        kind: 'custom-url',
        customUrl: 'https://cdn.example.com/bg.webp',
        mediaType: 'image',
        dimOpacity: 25,
      })
    );
    assert.equal(customUrl.kind, 'custom-url');
    assert.equal(customUrl.customUrl, 'https://cdn.example.com/bg.webp');

    const customUpload = parseStoredBackgroundConfig(
      JSON.stringify({
        kind: 'custom-upload',
        customFileName: 'desk.mp4',
        mediaType: 'video',
      })
    );
    assert.equal(customUpload.kind, 'custom-upload');
    assert.equal(customUpload.customFileName, 'desk.mp4');
    assert.equal(customUpload.mediaType, 'video');
  });
});

describe('clearLocalTabFlowStorageKeys', () => {
  it('removes all TabFlow workspace/cache/background keys while preserving theme, language, and unrelated keys', () => {
    const storage = createMemoryStorage({
      tabflow_theme_mode: 'light',
      tabflow_language: 'en',
      other_app_key: 'keep-me',
      [GUEST_WORKSPACE_KEY]: '{"folders":[],"links":[]}',
      [`${GUEST_WORKSPACE_KEY}.corrupt-123`]: 'bad',
      [GUEST_WORKSPACE_IDB_SYNC_KEY]: 'rev-1',
      [`${WORKSPACE_CACHE_KEY_PREFIX}uid123`]: '{"folders":[],"links":[]}',
      [`${SEEDED_GUEST_IDS_KEY_PREFIX}uid123`]: '["lnk-1"]',
      [WORKSPACE_BACKGROUND_STORAGE_KEY]: '{"kind":"none"}',
      tabflow_bg_motion_paused_v1: '1',
      tabflow_video_meta_v1: '{}',
      tabflow_card_density: 'compact',
      tabflow_auto_translate_cjk: 'false',
      tabflow_sidebar_collapsed_tree_v1: '{}',
      tabflow_auth_session_hint_v1: '1',
      tabflow_legacy_migrated_uid123: '1',
    });

    const removedCount = clearLocalTabFlowStorageKeys(storage);
    assert.equal(removedCount, 13);
    assert.deepEqual(storage.dump(), {
      tabflow_theme_mode: 'light',
      tabflow_language: 'en',
      other_app_key: 'keep-me',
    });
  });
});
