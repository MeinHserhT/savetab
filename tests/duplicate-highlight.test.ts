import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDuplicateHighlightMap,
  DUPLICATE_HIGHLIGHT_PALETTE_SIZE,
  getDuplicateLinkIds,
  hashUrlKeyToPaletteIndex,
} from '../lib/duplicate-highlight';
import { Folder, LinkItem, LinkStatus } from '../lib/types';

function makeFolder(id: string, name: string): Folder {
  return {
    id,
    user_id: 'u1',
    name,
    parent_id: null,
    order_index: 0,
    color: 'blue',
  };
}

function makeLink(
  id: string,
  url: string,
  folder_id: string | null
): LinkItem {
  return {
    id,
    user_id: 'u1',
    folder_id,
    url,
    domain: 'example.com',
    title: `Title ${id}`,
    description: '',
    image_url: null,
    favicon: '',
    status: LinkStatus.UNREAD,
    order_index: 0,
    reading_minutes: 3,
    tags: [],
    scrape_status: 'ok',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  };
}

describe('duplicate-highlight paired color computation', () => {
  it('hashes normalized URL keys deterministically into 0..9 palette slots', () => {
    const idxA = hashUrlKeyToPaletteIndex('https://react.dev/learn');
    const idxB = hashUrlKeyToPaletteIndex('https://react.dev/learn');
    assert.equal(idxA, idxB);
    assert.ok(idxA >= 0 && idxA < DUPLICATE_HIGHLIGHT_PALETTE_SIZE);
  });

  it('returns an empty map when every URL is unique', () => {
    const folders = [makeFolder('f1', 'Work'), makeFolder('f2', 'Read Later')];
    const links = [
      makeLink('l1', 'https://react.dev/learn', 'f1'),
      makeLink('l2', 'https://nextjs.org/docs', 'f2'),
    ];
    assert.equal(computeDuplicateHighlightMap(links, folders).size, 0);
    assert.equal(getDuplicateLinkIds(links).size, 0);
  });

  it('pairs identical and mirror/tracking-variant URLs across folders with shared palette colors and peer refs', () => {
    const folders = [
      makeFolder('f1', 'Research'),
      makeFolder('f2', 'Bookmarks'),
      makeFolder('f3', 'Archive'),
    ];
    const links = [
      // Mirror pair (twitter.com vs x.com + tracking params + #fragment)
      makeLink('l1', 'https://twitter.com/vercel/status/123?utm_source=x#top', 'f1'),
      makeLink('l2', 'https://x.com/vercel/status/123/', 'f2'),
      // Three-way duplicate including an ungrouped copy + old.reddit mirror
      makeLink('l3', 'https://old.reddit.com/r/typescript/comments/abc/title/', 'f1'),
      makeLink('l4', 'https://www.reddit.com/r/typescript/comments/abc/title?utm_medium=web', 'f3'),
      makeLink('l5', 'https://reddit.com/r/typescript/comments/abc/title#comments', null),
      // Unique link
      makeLink('l6', 'https://developer.mozilla.org/en-US/', 'f1'),
    ];

    const map = computeDuplicateHighlightMap(links, folders, 'Ungrouped');
    assert.equal(map.size, 5);
    assert.equal(map.has('l6'), false);

    const info1 = map.get('l1')!;
    const info2 = map.get('l2')!;
    assert.equal(info1.colorIndex, info2.colorIndex);
    assert.equal(info1.cssVar, `var(--tf-dup-${info1.colorIndex})`);
    assert.equal(info1.softCssVar, `var(--tf-dup-soft-${info1.colorIndex})`);
    assert.equal(info1.totalCopies, 2);
    assert.deepEqual(info1.peers, [
      { linkId: 'l2', folderId: 'f2', folderName: 'Bookmarks' },
    ]);
    assert.deepEqual(info2.peers, [
      { linkId: 'l1', folderId: 'f1', folderName: 'Research' },
    ]);

    const info3 = map.get('l3')!;
    const info5 = map.get('l5')!;
    assert.equal(info3.totalCopies, 3);
    assert.equal(info3.colorIndex, info5.colorIndex);
    assert.deepEqual(
      info3.peers.map((p) => `${p.linkId}:${p.folderName}`),
      ['l4:Archive', 'l5:Ungrouped']
    );

    const dupIds = getDuplicateLinkIds(links);
    assert.deepEqual(
      Array.from(dupIds).sort(),
      ['l1', 'l2', 'l3', 'l4', 'l5']
    );
  });
});
