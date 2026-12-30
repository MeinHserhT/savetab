import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Folder, LinkItem, LinkStatus, MAX_LINK_TAGS } from '../lib/types';
import {
  buildDuplicateClusters,
  buildWaybackUrl,
  classifyHttpHealthStatus,
  collectWorkspaceTagStats,
  findSimilarTagPairs,
  isLinkBroken,
  pickRecommendedSurvivor,
  planDuplicateClusterMerge,
  planWorkspaceTagDelete,
  planWorkspaceTagRename,
  selectHealthScanTargets,
} from '../lib/workspace-hygiene';
import { probeUrlHealth } from '../lib/link-health-server';
import type { SafeFetchDeps, TransportRequest, TransportResponse } from '../lib/safe-fetch';

function makeLink(overrides: Partial<LinkItem> & { id: string }): LinkItem {
  return {
    user_id: 'usr-test',
    folder_id: 'fld-1',
    url: 'https://example.com/article',
    domain: 'example.com',
    title: 'Example Article',
    description: 'Useful summary',
    image_url: 'https://example.com/og.png',
    favicon: 'https://example.com/favicon.ico',
    status: LinkStatus.UNREAD,
    order_index: 1024,
    reading_minutes: 4,
    tags: [],
    scrape_status: 'ok',
    http_status: 200,
    pinned: false,
    created_at: '2026-01-10T00:00:00.000Z',
    updated_at: '2026-01-10T00:00:00.000Z',
    ...overrides,
  };
}

function makeFolder(overrides: Partial<Folder> & { id: string; name: string }): Folder {
  return {
    user_id: 'usr-test',
    parent_id: null,
    order_index: 1024,
    color: 'blue',
    collapsed: false,
    ...overrides,
  };
}

function makeMockResponse(
  status: number,
  headersMap: Record<string, string> = {},
  bodyText = ''
): { response: TransportResponse; bodyReadCount: () => number } {
  let reads = 0;
  const lower = new Map<string, string>(
    Object.entries(headersMap).map(([k, v]) => [k.toLowerCase(), v])
  );
  const encoded = new TextEncoder().encode(bodyText);
  const response: TransportResponse = {
    status,
    headers: {
      get(name: string) {
        return lower.get(name.toLowerCase()) ?? null;
      },
    },
    body: {
      async *[Symbol.asyncIterator]() {
        reads += 1;
        if (encoded.byteLength > 0) {
          yield encoded;
        }
      },
    },
    cancel() {},
  };
  return { response, bodyReadCount: () => reads };
}

describe('workspace hygiene — duplicate clustering and merging', () => {
  it('picks pinned > reading > unread > archived > richer metadata as recommended survivor', () => {
    const archived = makeLink({
      id: 'l-arch',
      status: LinkStatus.ARCHIVED,
      tags: ['a', 'b'],
    });
    const unread = makeLink({
      id: 'l-unread',
      status: LinkStatus.UNREAD,
      tags: ['a'],
    });
    const reading = makeLink({
      id: 'l-reading',
      status: LinkStatus.READING,
    });
    const pinned = makeLink({
      id: 'l-pinned',
      status: LinkStatus.ARCHIVED,
      pinned: true,
    });

    assert.equal(pickRecommendedSurvivor([archived, unread, reading]), 'l-reading');
    assert.equal(
      pickRecommendedSurvivor([archived, unread, reading, pinned]),
      'l-pinned'
    );
  });

  it('builds duplicate clusters with folder breadcrumbs and merges tags/pin/status onto survivor', () => {
    const folders = [
      makeFolder({ id: 'f-root', name: 'Work' }),
      makeFolder({ id: 'f-child', name: 'Docs', parent_id: 'f-root' }),
      makeFolder({ id: 'f-other', name: 'Reading' }),
    ];

    const copyA = makeLink({
      id: 'lnk-a',
      folder_id: 'f-child',
      url: 'https://docs.example.com/guide?utm_source=twitter',
      tags: ['React', 'saved-tab'],
      status: LinkStatus.ARCHIVED,
      pinned: false,
    });
    const copyB = makeLink({
      id: 'lnk-b',
      folder_id: 'f-other',
      url: 'https://www.docs.example.com/guide/',
      tags: ['react', 'TypeScript', 'Guide'],
      status: LinkStatus.READING,
      pinned: true,
    });
    const unique = makeLink({
      id: 'lnk-u',
      folder_id: 'f-root',
      url: 'https://unique.example.com/page',
    });

    const clusters = buildDuplicateClusters([copyA, copyB, unique], folders);
    assert.equal(clusters.length, 1);
    assert.equal(clusters[0].copies.length, 2);
    assert.equal(clusters[0].recommendedKeepId, 'lnk-b');
    assert.equal(clusters[0].copies[0].folderPath, 'Work / Docs');

    // User chooses to keep copyA instead: tags, pinned, and active status merge cleanly onto copyA
    const plan = planDuplicateClusterMerge([copyA, copyB], 'lnk-a', {
      mergeTags: true,
      preservePinned: true,
      preserveActiveStatus: true,
    });
    assert.ok(plan);
    assert.equal(plan.keepLinkId, 'lnk-a');
    assert.deepEqual(plan.deleteLinkIds, ['lnk-b']);
    assert.deepEqual(plan.keepPatch.tags, ['React', 'TypeScript', 'Guide']);
    assert.equal(plan.keepPatch.pinned, true);
    assert.equal(plan.keepPatch.status, LinkStatus.READING);
    assert.equal(plan.mergedTagsCount, 2);
  });

  it('caps merged tags at MAX_LINK_TAGS without duplicating case-insensitively', () => {
    const tagsA = Array.from({ length: 15 }, (_, i) => `tag-${i}`);
    const tagsB = Array.from({ length: 15 }, (_, i) => `tag-${i + 10}`);
    const copyA = makeLink({ id: 'a', tags: tagsA });
    const copyB = makeLink({ id: 'b', tags: tagsB });

    const plan = planDuplicateClusterMerge([copyA, copyB], 'a');
    assert.ok(plan);
    assert.equal(plan.keepPatch.tags?.length, MAX_LINK_TAGS);
  });
});

describe('workspace hygiene — tag stats, similar tag detection, rename, merge, delete', () => {
  it('collects active/archived tag stats and detects similar tag pairs', () => {
    const links = [
      makeLink({
        id: '1',
        domain: 'react.dev',
        status: LinkStatus.UNREAD,
        tags: ['React-JS', 'tools', 'saved-tab'],
      }),
      makeLink({
        id: '2',
        domain: 'github.com',
        status: LinkStatus.ARCHIVED,
        tags: ['react-js', 'tool'],
      }),
      makeLink({
        id: '3',
        domain: 'nextjs.org',
        status: LinkStatus.UNREAD,
        tags: ['reactjs', 'tools'],
      }),
    ];

    const stats = collectWorkspaceTagStats(links);
    const reactStat = stats.find((s) => s.normalized === 'react-js');
    assert.ok(reactStat);
    assert.equal(reactStat.totalCount, 2);
    assert.equal(reactStat.activeCount, 1);
    assert.equal(reactStat.archivedCount, 1);
    assert.ok(!stats.some((s) => s.normalized === 'saved-tab'));

    const pairs = findSimilarTagPairs(stats);
    assert.ok(
      pairs.some(
        (p) =>
          p.sourceTag.toLowerCase() === 'reactjs' &&
          p.targetTag.toLowerCase() === 'react-js'
      )
    );
    assert.ok(
      pairs.some(
        (p) => p.sourceTag === 'tool' && p.targetTag === 'tools'
      )
    );
  });

  it('plans rename, merge into existing tag, and delete across active + archived links', () => {
    const links = [
      makeLink({ id: '1', tags: ['js', 'frontend'] }),
      makeLink({ id: '2', tags: ['JS', 'JavaScript'], status: LinkStatus.ARCHIVED }),
      makeLink({ id: '3', tags: ['JavaScript', 'node'] }),
    ];

    const mergePlan = planWorkspaceTagRename(links, 'js', 'JavaScript');
    assert.ok(mergePlan);
    assert.equal(mergePlan.merged, true);
    assert.equal(mergePlan.entries.length, 2);
    assert.deepEqual(mergePlan.entries[0].afterTags, ['JavaScript', 'frontend']);
    // Link #2 already had JavaScript so JS merges without creating duplicate tag
    assert.deepEqual(mergePlan.entries[1].afterTags, ['JavaScript']);

    const renamePlan = planWorkspaceTagRename(links, 'frontend', 'Tài liệu tiếng Việt dài hợp lệ');
    assert.ok(renamePlan);
    assert.equal(renamePlan.merged, false);
    assert.equal(renamePlan.entries.length, 1);

    const deletePlan = planWorkspaceTagDelete(links, 'javascript');
    assert.ok(deletePlan);
    assert.equal(deletePlan.entries.length, 2);
    assert.deepEqual(deletePlan.entries[0].afterTags, ['JS']);
    assert.deepEqual(deletePlan.entries[1].afterTags, ['node']);

    assert.equal(planWorkspaceTagRename(links, 'js', 'saved-tab'), null);
    assert.equal(planWorkspaceTagDelete(links, 'saved-tab'), null);
  });
});

describe('workspace hygiene — health classification, scan targeting, and HEAD->GET probe', () => {
  it('separates 401/403/429 restricted responses from confirmed broken links', () => {
    assert.equal(
      classifyHttpHealthStatus(404, 'https://example.com/missing').kind,
      'broken'
    );
    assert.equal(
      classifyHttpHealthStatus(410, 'https://example.com/gone').kind,
      'broken'
    );
    assert.equal(
      classifyHttpHealthStatus(403, 'https://cloudflare.example.com').kind,
      'restricted'
    );
    assert.equal(
      classifyHttpHealthStatus(401, 'https://private.example.com').kind,
      'restricted'
    );
    assert.equal(
      classifyHttpHealthStatus(429, 'https://ratelimited.example.com').kind,
      'restricted'
    );

    assert.equal(
      isLinkBroken({ scrape_status: 'degraded', http_status: 404 }),
      true
    );
    assert.equal(
      isLinkBroken({ scrape_status: 'degraded', http_status: 403 }),
      false
    );
    assert.equal(
      isLinkBroken({ scrape_status: 'degraded', http_status: 429 }),
      false
    );
    assert.equal(
      isLinkBroken({ scrape_status: 'ok', http_status: 200 }),
      false
    );
  });

  it('detects meaningful redirects while ignoring trivial www/trailing-slash differences', () => {
    const trivial = classifyHttpHealthStatus(
      200,
      'https://example.com/docs',
      'https://www.example.com/docs/'
    );
    assert.equal(trivial.kind, 'ok');
    assert.equal(trivial.finalUrl, null);

    const moved = classifyHttpHealthStatus(
      200,
      'https://old.example.com/post',
      'https://new.example.com/articles/post?utm_source=old'
    );
    assert.equal(moved.kind, 'redirected');
    assert.equal(moved.finalUrl, 'https://new.example.com/articles/post');
  });

  it('deduplicates URLs across duplicate tabs when selecting scan targets and builds safe Wayback URLs', () => {
    const links = [
      makeLink({ id: 'a', folder_id: 'f1', url: 'https://same.example.com/1' }),
      makeLink({ id: 'b', folder_id: 'f2', url: 'https://same.example.com/1' }),
      makeLink({
        id: 'c',
        folder_id: 'f1',
        url: 'https://dead.example.com/404',
        scrape_status: 'degraded',
        http_status: 404,
      }),
      makeLink({
        id: 'd',
        folder_id: 'f1',
        url: 'https://arch.example.com/old',
        status: LinkStatus.ARCHIVED,
      }),
    ];

    const activeBatch = selectHealthScanTargets(links, 'active');
    assert.equal(activeBatch.totalLinks, 3);
    assert.equal(activeBatch.uniqueUrls.length, 2);
    assert.deepEqual(
      activeBatch.linkIdsByUrl.get('https://same.example.com/1'),
      ['a', 'b']
    );

    const brokenBatch = selectHealthScanTargets(links, 'broken-only');
    assert.deepEqual(brokenBatch.uniqueUrls, ['https://dead.example.com/404']);

    assert.equal(
      buildWaybackUrl('https://dead.example.com/404'),
      'https://web.archive.org/web/*/https%3A%2F%2Fdead.example.com%2F404'
    );
    assert.equal(buildWaybackUrl('javascript:alert(1)'), '');
  });

  it('probes via HEAD without reading body and falls back to 1-byte GET on 405', async () => {
    const calls: Array<{ method: string; url: string }> = [];
    let headBodyReads = 0;

    const okDeps: SafeFetchDeps = {
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      transport: async (req: TransportRequest) => {
        calls.push({ method: req.method, url: req.url.toString() });
        const mock = makeMockResponse(200, { 'content-type': 'text/html' }, '<html>ok</html>');
        headBodyReads = mock.bodyReadCount();
        return mock.response;
      },
    };

    const okProbe = await probeUrlHealth(new URL('https://example.com/ok'), okDeps);
    assert.equal(okProbe.kind, 'ok');
    assert.equal(okProbe.httpStatus, 200);
    assert.deepEqual(calls, [{ method: 'HEAD', url: 'https://example.com/ok' }]);
    assert.equal(headBodyReads, 0);

    // HEAD returns 405 -> falls back to GET and succeeds
    const fallbackCalls: string[] = [];
    const fallbackDeps: SafeFetchDeps = {
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      transport: async (req: TransportRequest) => {
        fallbackCalls.push(req.method);
        if (req.method === 'HEAD') {
          return makeMockResponse(405).response;
        }
        return makeMockResponse(200, { 'content-type': 'application/pdf' }, '%PDF-1.7').response;
      },
    };

    const fallbackProbe = await probeUrlHealth(
      new URL('https://example.com/doc.pdf'),
      fallbackDeps
    );
    assert.deepEqual(fallbackCalls, ['HEAD', 'GET']);
    assert.equal(fallbackProbe.kind, 'ok');
    assert.equal(fallbackProbe.httpStatus, 200);

    // HEAD redirects to private IP -> blocked by SSRF guard
    const ssrfDeps: SafeFetchDeps = {
      lookup: async (hostname: string) =>
        hostname === 'public.example.com'
          ? [{ address: '93.184.216.34', family: 4 }]
          : [{ address: '127.0.0.1', family: 4 }],
      transport: async () =>
        makeMockResponse(302, { location: 'http://internal.local/secret' }).response,
    };

    const ssrfProbe = await probeUrlHealth(
      new URL('https://public.example.com/redirect'),
      ssrfDeps
    );
    assert.equal(ssrfProbe.kind, 'unreachable');
    assert.equal(ssrfProbe.errorCode, 'blocked');
  });
});
