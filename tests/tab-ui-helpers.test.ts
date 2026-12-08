import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CONTRAST_COLOR_SEQUENCE,
  getFaviconCandidates,
  pickNextTabGroupColor,
  resolveOriginFaviconUrl,
} from '../lib/tab-ui-helpers';

describe('getFaviconCandidates', () => {
  it('tries direct origin /favicon.ico before Google fallback for legacy Google proxy favicons', () => {
    const candidates = getFaviconCandidates(
      'https://www.google.com/s2/favicons?domain=docs.rs&sz=32',
      'docs.rs',
      'https://docs.rs/tokio/latest'
    );
    assert.deepEqual(candidates, [
      'https://docs.rs/favicon.ico',
      'https://www.google.com/s2/favicons?domain=docs.rs&sz=64',
    ]);
  });

  it('keeps explicit site icon first, then falls back to /favicon.ico and Google s2 proxy', () => {
    const candidates = getFaviconCandidates(
      'https://cdn.example.com/old-icon.png',
      'example.com',
      'https://example.com/article'
    );
    assert.deepEqual(candidates, [
      'https://cdn.example.com/old-icon.png',
      'https://example.com/favicon.ico',
      'https://www.google.com/s2/favicons?domain=example.com&sz=64',
    ]);
  });

  it('handles empty favicon and deduplicates YouTube origin favicon', () => {
    assert.deepEqual(
      getFaviconCandidates('', 'news.ycombinator.com', 'https://news.ycombinator.com/newest'),
      [
        'https://news.ycombinator.com/favicon.ico',
        'https://www.google.com/s2/favicons?domain=news.ycombinator.com&sz=64',
      ]
    );

    assert.deepEqual(
      getFaviconCandidates(
        'https://www.youtube.com/favicon.ico',
        'youtube.com',
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
      ),
      [
        'https://www.youtube.com/favicon.ico',
        'https://www.google.com/s2/favicons?domain=youtube.com&sz=64',
      ]
    );
  });

  it('upgrades sz on a stored Google proxy when both domain and url are absent', () => {
    assert.deepEqual(
      getFaviconCandidates('https://www.google.com/s2/favicons?domain=foo.dev&sz=16', '', ''),
      ['https://www.google.com/s2/favicons?domain=foo.dev&sz=64']
    );
  });
});

describe('resolveOriginFaviconUrl', () => {
  it('upgrades clean http:// public hostnames to https:// and preserves https:// origins', () => {
    assert.equal(
      resolveOriginFaviconUrl('http://example.com/blog/post'),
      'https://example.com/favicon.ico'
    );
    assert.equal(
      resolveOriginFaviconUrl('https://sub.example.com/docs'),
      'https://sub.example.com/favicon.ico'
    );
    assert.equal(resolveOriginFaviconUrl(null, 'docs.python.org'), 'https://docs.python.org/favicon.ico');
  });

  it('blocks IPv4 literals, dotless/localhost hosts, and custom http ports', () => {
    assert.equal(resolveOriginFaviconUrl('http://127.0.0.1/status', '127.0.0.1'), '');
    assert.equal(resolveOriginFaviconUrl('http://192.168.1.50/admin', '192.168.1.50'), '');
    assert.equal(resolveOriginFaviconUrl('http://localhost:3000/app', 'localhost'), '');
    assert.equal(resolveOriginFaviconUrl('http://example.com:8080/app'), '');
    assert.equal(resolveOriginFaviconUrl(null, '10.0.0.1:8000'), '');
  });
});

describe('pickNextTabGroupColor', () => {
  it('cycles deterministically through CONTRAST_COLOR_SEQUENCE and wraps on overflow', () => {
    assert.equal(pickNextTabGroupColor(0), CONTRAST_COLOR_SEQUENCE[0]);
    assert.equal(pickNextTabGroupColor(1), CONTRAST_COLOR_SEQUENCE[1]);
    assert.notEqual(pickNextTabGroupColor(0), pickNextTabGroupColor(1));
    assert.equal(
      pickNextTabGroupColor(CONTRAST_COLOR_SEQUENCE.length),
      CONTRAST_COLOR_SEQUENCE[0]
    );
    assert.equal(pickNextTabGroupColor(-3), CONTRAST_COLOR_SEQUENCE[3]);
  });
});
