import {
  Folder,
  LinkItem,
  MAX_LINK_TAGS,
  MAX_LINK_URL_LENGTH,
  MAX_TAG_LENGTH,
  TAB_GROUP_COLORS,
  TabGroupColor,
} from './types';
import {
  MAX_FOLDER_NAME_BYTES,
  sanitizeFolderNameInput,
  sanitizeLinkTitle,
  toHttpUrlOrEmpty,
  truncateUtf8,
} from './kanban-rules';

export const SHARE_HASH_MAX_LENGTH = 8000;
export const SHARE_IMPORT_STORAGE_KEY = 'tabflow_pending_share_import_v1';

const MAX_ENCODED_INPUT_LENGTH = 64_000;
const MAX_DECOMPRESSED_BYTES = 256 * 1024;
const MAX_SHARED_TABS = 500;
const VALID_COLOR_SET = new Set<string>(TAB_GROUP_COLORS);

export type ShareTabTuple =
  | [title: string, url: string]
  | [title: string, url: string, tags: string[]];

export interface ShareGroupPayload {
  v: 1;
  n: string;
  c?: TabGroupColor;
  t: ShareTabTuple[];
}

export type EncodeShareResult =
  | { ok: true; hash: string }
  | { ok: false; reason: 'empty' | 'too_large' };

function bytesToBase64Url(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes)
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array | null {
  if (!input || !/^[A-Za-z0-9_-]+$/.test(input)) return null;
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);
  try {
    if (typeof Buffer !== 'undefined') {
      const buf = Buffer.from(padded, 'base64');
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function compressDeflateRaw(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream !== 'function') return null;
  try {
    const stream = new CompressionStream('deflate-raw');
    const writer = stream.writable.getWriter();
    let writeFailed = false;
    const writePromise = writer
      .write(bytes as BufferSource)
      .then(() => writer.close())
      .catch(() => {
        writeFailed = true;
      });
    const reader = stream.readable.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
    await writePromise;
    if (writeFailed) return null;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  } catch {
    return null;
  }
}

async function decompressDeflateRaw(
  bytes: Uint8Array
): Promise<Uint8Array | null> {
  if (typeof DecompressionStream !== 'function') return null;
  try {
    const stream = new DecompressionStream('deflate-raw');
    const writer = stream.writable.getWriter();
    const writePromise = writer
      .write(bytes as BufferSource)
      .then(() => writer.close())
      .catch(() => {
        // Ignore writer error if reader cancels early on cap breach or malformed stream.
      });
    const reader = stream.readable.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > MAX_DECOMPRESSED_BYTES) {
          await reader.cancel();
          return null;
        }
        chunks.push(value);
      }
    }
    await writePromise;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  } catch {
    return null;
  }
}

function sanitizeSharedTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (result.length >= MAX_LINK_TAGS) break;
    if (typeof item !== 'string') continue;
    const clean = truncateUtf8(
      item.trim().replace(/^#+/, '').trim(),
      MAX_TAG_LENGTH
    ).trim();
    const key = clean.toLowerCase();
    if (!key || key === 'saved-tab' || seen.has(key)) continue;
    seen.add(key);
    result.push(clean);
  }
  return result;
}

function sanitizePayload(input: ShareGroupPayload): ShareGroupPayload {
  const safeName =
    sanitizeFolderNameInput(input.n || '', MAX_FOLDER_NAME_BYTES) ||
    'Shared Tab Group';
  const safeColor: TabGroupColor | undefined =
    typeof input.c === 'string' && VALID_COLOR_SET.has(input.c)
      ? (input.c as TabGroupColor)
      : undefined;
  const tabs: ShareTabTuple[] = [];
  for (const entry of input.t) {
    if (tabs.length >= MAX_SHARED_TABS) break;
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const rawTitle = typeof entry[0] === 'string' ? entry[0].trim() : '';
    const rawUrl = typeof entry[1] === 'string' ? entry[1].trim() : '';
    const safeUrl = toHttpUrlOrEmpty(rawUrl, MAX_LINK_URL_LENGTH);
    if (!safeUrl) continue;
    const title = sanitizeLinkTitle(rawTitle, '', 240);
    const tags = sanitizeSharedTags(entry[2]);
    if (tags.length > 0) {
      tabs.push([title, safeUrl, tags]);
    } else {
      tabs.push([title, safeUrl]);
    }
  }
  return {
    v: 1,
    n: safeName,
    ...(safeColor ? { c: safeColor } : {}),
    t: tabs,
  };
}

export function buildSharePayloadFromGroup(
  folder: Pick<Folder, 'name' | 'color'>,
  links: readonly LinkItem[]
): ShareGroupPayload {
  const tabs: ShareTabTuple[] = [];
  for (const link of links) {
    if (tabs.length >= MAX_SHARED_TABS) break;
    const safeUrl = toHttpUrlOrEmpty(link.url, MAX_LINK_URL_LENGTH);
    if (!safeUrl) continue;
    const title = sanitizeLinkTitle(link.title || '', link.domain || '', 240);
    const tags = sanitizeSharedTags(link.tags);
    if (tags.length > 0) {
      tabs.push([title, safeUrl, tags]);
    } else {
      tabs.push([title, safeUrl]);
    }
  }
  return sanitizePayload({
    v: 1,
    n: folder.name,
    c: folder.color,
    t: tabs,
  });
}

export async function encodeSharePayload(
  payload: ShareGroupPayload,
  options?: { maxLength?: number; forceUncompressed?: boolean }
): Promise<EncodeShareResult> {
  const maxLength = options?.maxLength ?? SHARE_HASH_MAX_LENGTH;
  const sanitized = sanitizePayload(payload);
  if (sanitized.t.length === 0) {
    return { ok: false, reason: 'empty' };
  }

  const json = JSON.stringify(sanitized);
  const utf8Bytes = new TextEncoder().encode(json);
  const uncompressedHash = `u:${bytesToBase64Url(utf8Bytes)}`;

  let bestHash = uncompressedHash;
  if (!options?.forceUncompressed) {
    const compressed = await compressDeflateRaw(utf8Bytes);
    if (compressed) {
      const compressedHash = `z:${bytesToBase64Url(compressed)}`;
      if (compressedHash.length < uncompressedHash.length) {
        bestHash = compressedHash;
      }
    }
  }

  if (bestHash.length > maxLength) {
    return { ok: false, reason: 'too_large' };
  }

  return { ok: true, hash: bestHash };
}

export async function decodeSharePayload(
  rawHash: string
): Promise<ShareGroupPayload | null> {
  if (typeof rawHash !== 'string') return null;
  const trimmed = rawHash.trim().replace(/^#/, '').trim();
  if (!trimmed || trimmed.length > MAX_ENCODED_INPUT_LENGTH) return null;

  let jsonBytes: Uint8Array | null = null;
  if (trimmed.startsWith('z:')) {
    const compressedBytes = base64UrlToBytes(trimmed.slice(2));
    if (!compressedBytes) return null;
    jsonBytes = await decompressDeflateRaw(compressedBytes);
  } else if (trimmed.startsWith('u:')) {
    jsonBytes = base64UrlToBytes(trimmed.slice(2));
    if (jsonBytes && jsonBytes.byteLength > MAX_DECOMPRESSED_BYTES) {
      return null;
    }
  } else {
    return null;
  }

  if (!jsonBytes) return null;

  let parsed: unknown;
  try {
    const jsonText = new TextDecoder('utf-8', { fatal: true }).decode(jsonBytes);
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object') return null;
  const candidate = parsed as Record<string, unknown>;
  if (candidate.v !== 1 || typeof candidate.n !== 'string' || !Array.isArray(candidate.t)) {
    return null;
  }

  const sanitized = sanitizePayload({
    v: 1,
    n: candidate.n,
    c:
      typeof candidate.c === 'string' && VALID_COLOR_SET.has(candidate.c)
        ? (candidate.c as TabGroupColor)
        : undefined,
    t: candidate.t as ShareTabTuple[],
  });

  if (sanitized.t.length === 0) return null;
  return sanitized;
}
