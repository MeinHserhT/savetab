import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { useUndoStore } from '../store/link-store-undo';
import {
  VIEW_MODE_STORAGE_KEY,
  applyCloudPreferencesSilently,
  scheduleCloudPreferencesSync,
  setActivePreferencesSyncUid,
  usePreferencesStore,
} from '../store/usePreferencesStore';
import {
  VIDEO_META_STORAGE_KEY,
  mergeCachedVideoDuration,
  writeVideoMetaCacheBatch,
} from '../store/link-store-helpers';
import { useEnrichmentStore } from '../store/link-store-enrichment';
import { useLinkStore } from '../store/useLinkStore';
import { LinkItem, LinkStatus } from '../lib/types';

function createMockWindowStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  let setCalls = 0;
  const localStorage = {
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
      setCalls += 1;
      map.set(key, String(value));
    },
    removeItem(key: string) {
      map.delete(key);
    },
    clear() {
      map.clear();
    },
  };
  const listeners = new Map<string, Set<() => void>>();
  const mockWindow = {
    localStorage,
    addEventListener(type: string, cb: () => void) {
      const set = listeners.get(type) ?? new Set();
      set.add(cb);
      listeners.set(type, set);
    },
    removeEventListener(type: string, cb: () => void) {
      listeners.get(type)?.delete(cb);
    },
  };
  return {
    mockWindow,
    getSetCalls: () => setCalls,
    resetSetCalls: () => {
      setCalls = 0;
    },
    getRaw: (key: string) => map.get(key) ?? null,
  };
}

async function withMockWindow<T>(
  initial: Record<string, string>,
  fn: (ctx: ReturnType<typeof createMockWindowStorage>) => Promise<T> | T
): Promise<T> {
  const ctx = createMockWindowStorage(initial);
  const prevWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = ctx.mockWindow;
  try {
    return await fn(ctx);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
  }
}

function makeLink(overrides: Partial<LinkItem> & { id: string; url: string }): LinkItem {
  return {
    user_id: 'guest',
    folder_id: 'fld-1',
    domain: 'example.com',
    title: 'example.com',
    description: '',
    image_url: null,
    favicon: '',
    status: LinkStatus.UNREAD,
    order_index: 1024,
    reading_minutes: 0,
    tags: ['saved-tab'],
    scrape_status: 'degraded',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('useUndoStore historyEpoch isolation & rollback', () => {
  it('ignores stale async undo completion after clearHistory() so account switches stay clean', async () => {
    useUndoStore.getState().clearHistory();

    let resolveUndo!: (ok: boolean) => void;
    useUndoStore.getState().pushCommand({
      label: 'Old Account Delete',
      undo: () =>
        new Promise<boolean>((resolve) => {
          resolveUndo = resolve;
        }),
      redo: async () => true,
    });

    const pendingUndo = useUndoStore.getState().undo();
    assert.equal(useUndoStore.getState().isExecuting, true);

    // Account switch / clearLocalWorkspaceData runs while undo() is still awaiting cloud
    useUndoStore.getState().clearHistory();
    assert.equal(useUndoStore.getState().isExecuting, false);
    assert.equal(useUndoStore.getState().canUndo, false);
    assert.equal(useUndoStore.getState().canRedo, false);

    // Push a brand-new command in the new session before the stale undo resolves
    useUndoStore.getState().pushCommand({
      label: 'New Session Edit',
      undo: async () => true,
      redo: async () => true,
    });

    // Stale promise resolves true -> MUST NOT leak into redoStack or overwrite activeToast
    resolveUndo(true);
    const result = await pendingUndo;
    assert.equal(result, false);
    assert.equal(useUndoStore.getState().redoStack.length, 0);
    assert.equal(useUndoStore.getState().undoStack.length, 1);
    assert.equal(useUndoStore.getState().activeToast?.label, 'New Session Edit');

    useUndoStore.getState().clearHistory();
  });

  it('restores command onto undoStack when undo() returns false', async () => {
    useUndoStore.getState().clearHistory();

    useUndoStore.getState().pushCommand({
      label: 'Failing Cloud Undo',
      undo: async () => false,
      redo: async () => true,
    });

    const ok = await useUndoStore.getState().undo();
    assert.equal(ok, false);
    assert.equal(useUndoStore.getState().canUndo, true);
    assert.equal(useUndoStore.getState().canRedo, false);
    assert.equal(useUndoStore.getState().undoStack.length, 1);

    useUndoStore.getState().clearHistory();
  });
});

describe('usePreferencesStore hydration, no-op guard & dirtyPrefsKeys', () => {
  it('hydrates stored list viewMode, skips no-op writes, and prevents stale cloud prefs from clobbering dirty keys', async () => {
    await withMockWindow({ [VIEW_MODE_STORAGE_KEY]: 'list' }, (ctx) => {
      setActivePreferencesSyncUid(null);
      usePreferencesStore.setState({ viewMode: 'kanban' });

      usePreferencesStore.getState().initViewMode();
      assert.equal(usePreferencesStore.getState().viewMode, 'list');

      // Setting the same mode is a strict no-op (no extra localStorage.setItem)
      ctx.resetSetCalls();
      usePreferencesStore.getState().setViewMode('list');
      assert.equal(ctx.getSetCalls(), 0);

      // Sign in as uid-A and user clicks to switch viewMode before cloud snapshot arrives
      setActivePreferencesSyncUid('uid-A');
      usePreferencesStore.getState().setViewMode('kanban');
      assert.equal(usePreferencesStore.getState().viewMode, 'kanban');
      assert.equal(ctx.getSetCalls(), 1);

      // Stale cloud preferences arrive with viewMode: 'list' and theme: 'light'
      let appliedTheme: string | null = null;
      let appliedDensity: string | null = null;
      applyCloudPreferencesSilently(
        { viewMode: 'list', theme: 'light', cardDensity: 'compact' },
        {
          setTheme: (m) => {
            appliedTheme = m;
          },
          setCardDensity: (d) => {
            appliedDensity = d;
          },
        }
      );

      // Dirty viewMode MUST stay 'kanban', while clean theme/cardDensity ARE applied
      assert.equal(usePreferencesStore.getState().viewMode, 'kanban');
      assert.equal(appliedTheme, 'light');
      assert.equal(appliedDensity, 'compact');

      // Clear pending debounce timer and reset dirty state for uid-B
      scheduleCloudPreferencesSync({ theme: 'dark' });
      setActivePreferencesSyncUid(null);
      usePreferencesStore.setState({ viewMode: 'kanban' });
    });
  });
});

describe('writeVideoMetaCacheBatch', () => {
  it('persists multiple YouTube video metadata entries in a single localStorage write', async () => {
    await withMockWindow({}, (ctx) => {
      const links = [
        makeLink({
          id: 'yt-1',
          url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          domain: 'youtube.com',
          video_duration: '3:33',
          channel_name: 'Rick Astley',
        }),
        makeLink({
          id: 'yt-2',
          url: 'https://youtu.be/9bZkp7q19f0',
          domain: 'youtu.be',
          video_duration: '4:13',
          channel_name: 'officialpsy',
        }),
        makeLink({
          id: 'plain-3',
          url: 'https://example.com/article',
          domain: 'example.com',
        }),
      ];

      ctx.resetSetCalls();
      writeVideoMetaCacheBatch(links);
      assert.equal(ctx.getSetCalls(), 1);
      assert.notEqual(ctx.getRaw(VIDEO_META_STORAGE_KEY), null);

      const hydrated = mergeCachedVideoDuration(
        [
          makeLink({
            id: 'yt-1',
            url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            domain: 'youtube.com',
          }),
          makeLink({
            id: 'yt-2',
            url: 'https://youtu.be/9bZkp7q19f0',
            domain: 'youtu.be',
          }),
        ],
        []
      );
      assert.equal(hydrated[0].video_duration, '3:33');
      assert.equal(hydrated[0].channel_name, 'Rick Astley');
      assert.equal(hydrated[1].video_duration, '4:13');
      assert.equal(hydrated[1].channel_name, 'officialpsy');
    });
  });
});

describe('useEnrichmentStore URL-map matching, retry release & cancel race', () => {
  it('matches batch scrape results by URL (not index), retries after 500, and isolates canceled runs', async () => {
    await withMockWindow({}, async () => {
      const originalFetch = globalThis.fetch;
      const prevState = {
        links: useLinkStore.getState().links,
        authUser: useLinkStore.getState().authUser,
        isOnline: useLinkStore.getState().isOnline,
      };

      const linkA = makeLink({
        id: 'enr-a',
        url: 'https://alpha.example/post',
        domain: 'alpha.example',
        title: 'alpha.example',
      });
      const linkB = makeLink({
        id: 'enr-b',
        url: 'https://beta.example/post',
        domain: 'beta.example',
        title: 'beta.example',
      });

      try {
        useEnrichmentStore.getState().resetEnrichmentTracking();
        useLinkStore.setState({
          links: [linkA, linkB],
          authUser: null,
          isOnline: true,
        });

        // 1) First call fails transiently (500) -> attempt keys must be released for retry
        let attempt = 0;
        globalThis.fetch = (async () => {
          attempt += 1;
          if (attempt === 1) {
            return new Response('server error', { status: 500 });
          }
          // 2) Second call returns REVERSED order with only beta & alpha swapped
          return new Response(
            JSON.stringify({
              results: [
                {
                  url: 'https://beta.example/post',
                  metadata: {
                    url: 'https://beta.example/post',
                    domain: 'beta.example',
                    title: 'Beta Real Title',
                    description: 'Beta summary',
                    image_url: null,
                    favicon: 'https://beta.example/favicon.ico',
                    reading_minutes: 3,
                    scrape_status: 'ok',
                  },
                },
                {
                  url: 'https://alpha.example/post',
                  metadata: {
                    url: 'https://alpha.example/post',
                    domain: 'alpha.example',
                    title: 'Alpha Real Title',
                    description: 'Alpha summary',
                    image_url: null,
                    favicon: 'https://alpha.example/favicon.ico',
                    reading_minutes: 2,
                    scrape_status: 'ok',
                  },
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }) as typeof fetch;

        useEnrichmentStore.getState().enqueueLinksForEnrichment([linkA, linkB]);
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(attempt, 1);
        assert.equal(useEnrichmentStore.getState().progress, null);
        // Titles unchanged after 500
        assert.equal(useLinkStore.getState().links[0].title, 'alpha.example');

        // Re-enqueuing MUST retry (keys were released on transient 500) and match by URL!
        useEnrichmentStore.getState().enqueueLinksForEnrichment([linkA, linkB]);
        await new Promise((r) => setTimeout(r, 40));
        assert.equal(attempt, 2);
        const updatedLinks = useLinkStore.getState().links;
        assert.equal(updatedLinks.find((l) => l.id === 'enr-a')?.title, 'Alpha Real Title');
        assert.equal(updatedLinks.find((l) => l.id === 'enr-b')?.title, 'Beta Real Title');
        assert.equal(useEnrichmentStore.getState().progress, null);

        // 3) Cancel race: abort an in-flight batch and immediately start a fresh batch
        const linkC = makeLink({
          id: 'enr-c',
          url: 'https://gamma.example/post',
          domain: 'gamma.example',
          title: 'gamma.example',
        });
        useLinkStore.setState({ links: [linkC] });
        useEnrichmentStore.getState().resetEnrichmentTracking();

        let callNum = 0;
        let resolveStale!: (res: Response) => void;
        globalThis.fetch = (async () => {
          callNum += 1;
          if (callNum === 1) {
            return new Promise<Response>((resolve) => {
              resolveStale = resolve;
            });
          }
          return new Response(
            JSON.stringify({
              results: [
                {
                  url: 'https://gamma.example/post',
                  metadata: {
                    url: 'https://gamma.example/post',
                    domain: 'gamma.example',
                    title: 'Gamma Fresh Title',
                    description: '',
                    image_url: null,
                    favicon: 'https://gamma.example/favicon.ico',
                    reading_minutes: 1,
                    scrape_status: 'ok',
                  },
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }) as typeof fetch;

        useEnrichmentStore.getState().enqueueLinksForEnrichment([linkC]);
        assert.equal(callNum, 1);

        // Cancel in-flight batch, then start a new run
        useEnrichmentStore.getState().cancelEnrichment();
        useEnrichmentStore.getState().enqueueLinksForEnrichment([linkC]);
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(callNum, 2);
        assert.equal(useLinkStore.getState().links[0].title, 'Gamma Fresh Title');

        // Resolve the stale canceled fetch with bogus data -> MUST be ignored!
        resolveStale(
          new Response(
            JSON.stringify({
              results: [
                {
                  url: 'https://gamma.example/post',
                  metadata: {
                    url: 'https://gamma.example/post',
                    domain: 'gamma.example',
                    title: 'STALE OVERWRITE',
                    description: '',
                    image_url: null,
                    favicon: '',
                    reading_minutes: 99,
                    scrape_status: 'ok',
                  },
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        );
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(useLinkStore.getState().links[0].title, 'Gamma Fresh Title');
        assert.equal(useEnrichmentStore.getState().progress, null);
      } finally {
        useEnrichmentStore.getState().resetEnrichmentTracking();
        useLinkStore.setState(prevState);
        globalThis.fetch = originalFetch;
      }
    });
  });
});
