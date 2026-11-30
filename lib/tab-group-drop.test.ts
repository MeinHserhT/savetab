import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTabGroupFromTextOrHtml } from './tab-group-drop';

const GMAIL_A = 'https://mail.google.com/mail/u/0/#inbox/FMfcgzQXJabc';
const GMAIL_B = 'https://mail.google.com/mail/u/0/#inbox/FMfcgzQXJxyz';

test('drop/paste keeps distinct Gmail messages that differ only by fragment', () => {
  const parsed = parseTabGroupFromTextOrHtml(`${GMAIL_A}\n${GMAIL_B}`);
  assert.deepEqual(
    parsed.tabs.map((tab) => tab.url),
    [GMAIL_A, GMAIL_B]
  );
});

test('drop collapses one tab delivered via uri-list, text/plain, URL and text/html', () => {
  const parsed = parseTabGroupFromTextOrHtml(
    GMAIL_A,
    `<a href="${GMAIL_A}">Inbox</a>`,
    undefined,
    GMAIL_A,
    GMAIL_A
  );
  assert.equal(parsed.tabs.length, 1);
  assert.equal(parsed.tabs[0].url, GMAIL_A);
  assert.equal(parsed.tabs[0].title, 'Inbox');
});

test('drop collapses tracker-only URL variants of the same tab', () => {
  const parsed = parseTabGroupFromTextOrHtml(
    'https://example.com/post',
    undefined,
    undefined,
    'https://example.com/post?utm_source=newsletter&fbclid=abc'
  );
  assert.equal(parsed.tabs.length, 1);
});
