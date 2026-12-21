import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  THEME_COLOR_ATTR,
  switchThemeInstant,
  syncThemeColorMeta,
} from '../lib/theme-dom';

interface MockMetaElement {
  tagName: 'META';
  attrs: Map<string, string>;
  removed: boolean;
  mutated: boolean;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  remove(): void;
}

function createMockMeta(initial: Record<string, string> = {}): MockMetaElement {
  const attrs = new Map<string, string>(Object.entries(initial));
  const node: MockMetaElement = {
    tagName: 'META',
    attrs,
    removed: false,
    mutated: false,
    getAttribute(name: string) {
      return attrs.get(name) ?? null;
    },
    setAttribute(name: string, value: string) {
      node.mutated = true;
      attrs.set(name, value);
    },
    removeAttribute(name: string) {
      node.mutated = true;
      attrs.delete(name);
    },
    remove() {
      node.removed = true;
      throw new Error('Unexpected .remove() call on a <meta> element');
    },
  };
  return node;
}

function createMockDocument(initialHeadChildren: MockMetaElement[] = []) {
  const headChildren: MockMetaElement[] = [...initialHeadChildren];
  const doc = {
    head: {
      children: headChildren,
      appendChild(node: MockMetaElement) {
        headChildren.push(node);
        return node;
      },
    },
    createElement(tag: string) {
      assert.equal(tag.toLowerCase(), 'meta');
      return createMockMeta();
    },
    querySelector(selector: string) {
      assert.equal(
        selector,
        `meta[name="theme-color"][${THEME_COLOR_ATTR}="true"]`
      );
      return (
        headChildren.find(
          (el) =>
            el.getAttribute('name') === 'theme-color' &&
            el.getAttribute(THEME_COLOR_ATTR) === 'true'
        ) ?? null
      );
    },
  };
  return { doc: doc as unknown as Document, headChildren };
}

describe('syncThemeColorMeta', () => {
  it('never removes or mutates pre-existing React-managed theme-color meta tags', () => {
    const reactLightMeta = createMockMeta({
      name: 'theme-color',
      media: '(prefers-color-scheme: light)',
      content: '#f7f4ee',
    });
    const reactDarkMeta = createMockMeta({
      name: 'theme-color',
      media: '(prefers-color-scheme: dark)',
      content: '#13110f',
    });

    const { doc, headChildren } = createMockDocument([
      reactLightMeta,
      reactDarkMeta,
    ]);

    syncThemeColorMeta(doc, '#13110f');

    assert.equal(reactLightMeta.removed, false);
    assert.equal(reactLightMeta.mutated, false);
    assert.equal(
      reactLightMeta.getAttribute('media'),
      '(prefers-color-scheme: light)'
    );
    assert.equal(reactLightMeta.getAttribute('content'), '#f7f4ee');

    assert.equal(reactDarkMeta.removed, false);
    assert.equal(reactDarkMeta.mutated, false);
    assert.equal(
      reactDarkMeta.getAttribute('media'),
      '(prefers-color-scheme: dark)'
    );
    assert.equal(reactDarkMeta.getAttribute('content'), '#13110f');

    const owned = headChildren.filter(
      (el) => el.getAttribute(THEME_COLOR_ATTR) === 'true'
    );
    assert.equal(owned.length, 1);
    assert.equal(owned[0].getAttribute('name'), 'theme-color');
    assert.equal(owned[0].getAttribute('content'), '#13110f');
    assert.equal(headChildren.length, 3);
  });

  it('updates the single owned meta tag in place when toggling dark <-> light without duplicating', () => {
    const { doc, headChildren } = createMockDocument();

    syncThemeColorMeta(doc, '#13110f');
    syncThemeColorMeta(doc, '#f7f4ee');
    syncThemeColorMeta(doc, '#13110f');

    const owned = headChildren.filter(
      (el) => el.getAttribute(THEME_COLOR_ATTR) === 'true'
    );
    assert.equal(owned.length, 1);
    assert.equal(headChildren.length, 1);
    assert.equal(owned[0].getAttribute('content'), '#13110f');
  });

  it('is a safe no-op when document.head is unavailable', () => {
    const mockDoc = {
      head: null,
      querySelector: () => null,
      createElement: () => {
        throw new Error('Should not create elements when head is missing');
      },
    } as unknown as Document;

    assert.doesNotThrow(() => syncThemeColorMeta(mockDoc, '#13110f'));
  });
});

describe('switchThemeInstant', () => {
  it('invokes apply directly when document is undefined', () => {
    let called = 0;
    switchThemeInstant(() => {
      called += 1;
    });
    assert.equal(called, 1);
  });

  it('sets data-theme-switching="instant", flushes body styles, and clears on requestAnimationFrame', () => {
    const dataset: Record<string, string | undefined> = {};
    const fakeBody = {};
    let computedStyleReads = 0;
    const scheduledRafs: FrameRequestCallback[] = [];

    const prevDocument = globalThis.document;
    const prevWindow = globalThis.window;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCancelRaf = globalThis.cancelAnimationFrame;

    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        documentElement: { dataset },
        body: fakeBody,
      },
    });
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        getComputedStyle(el: unknown) {
          assert.equal(el, fakeBody);
          computedStyleReads += 1;
          return { color: 'rgb(243, 237, 228)' };
        },
      },
    });
    Object.defineProperty(globalThis, 'requestAnimationFrame', {
      configurable: true,
      value: (cb: FrameRequestCallback) => {
        scheduledRafs.push(cb);
        return 42;
      },
    });
    Object.defineProperty(globalThis, 'cancelAnimationFrame', {
      configurable: true,
      value: () => {},
    });

    try {
      let stateDuringApply: string | undefined;
      switchThemeInstant(() => {
        stateDuringApply = dataset.themeSwitching;
      });

      assert.equal(stateDuringApply, 'instant');
      assert.equal(computedStyleReads, 1);
      assert.equal(dataset.themeSwitching, 'instant');
      assert.equal(scheduledRafs.length, 1);

      scheduledRafs[0](16);
      assert.equal(dataset.themeSwitching, undefined);
    } finally {
      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        value: prevDocument,
      });
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: prevWindow,
      });
      Object.defineProperty(globalThis, 'requestAnimationFrame', {
        configurable: true,
        value: prevRaf,
      });
      Object.defineProperty(globalThis, 'cancelAnimationFrame', {
        configurable: true,
        value: prevCancelRaf,
      });
    }
  });
});
