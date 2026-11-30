import { NextResponse } from 'next/server';

/** Request bodies above this are rejected with 413 before they are parsed. */
export const MAX_JSON_BODY_BYTES = 64 * 1024;

export type JsonBodyResult =
  | { body: Record<string, any>; error?: undefined }
  | { body?: undefined; error: NextResponse };

/**
 * Bounded JSON object body: 415 unless `Content-Type: application/json` (a JSON POST also
 * forces a CORS preflight, so cross-site forms cannot reach the routes), 413 above `maxBytes`
 * (declared Content-Length or the streamed size, since chunked bodies have no length), 400 for
 * invalid JSON / non-object payloads (arrays, primitives).
 * Values stay loosely typed: each route handler narrows the fields it reads.
 */
export async function readJsonBody(
  request: Request,
  maxBytes = MAX_JSON_BODY_BYTES
): Promise<JsonBodyResult> {
  const mediaType = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (mediaType !== 'application/json') {
    return { error: apiError(415, 'Expected application/json.') };
  }
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { error: apiError(413, 'Request body too large.') };
  }

  try {
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (request.body) {
      const reader = request.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel().catch(() => {});
          return { error: apiError(413, 'Request body too large.') };
        }
        chunks.push(value);
      }
    }
    const body: unknown = JSON.parse(new TextDecoder().decode(Buffer.concat(chunks)));
    return body && typeof body === 'object' && !Array.isArray(body)
      ? { body: body as Record<string, any> }
      : { error: apiError(400, 'Invalid JSON body.') };
  } catch {
    return { error: apiError(400, 'Invalid JSON body.') };
  }
}

/** Generic client error; the real cause is only logged server-side. */
export function apiError(status: number, message: string, cause?: unknown): NextResponse {
  if (cause !== undefined) console.error(`[api] ${message}`, cause);
  return NextResponse.json({ error: message }, { status });
}
