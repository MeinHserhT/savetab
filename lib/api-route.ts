import { NextResponse } from 'next/server';

/**
 * Parsed JSON object body, or null for invalid JSON / non-object payloads (arrays, primitives).
 * Values stay loosely typed: each route handler narrows the fields it reads.
 */
export async function readJsonBody(request: Request): Promise<Record<string, any> | null> {
  try {
    const body: unknown = await request.json();
    return body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Generic client error; the real cause is only logged server-side. */
export function apiError(status: number, message: string, cause?: unknown): NextResponse {
  if (cause !== undefined) console.error(`[api] ${message}`, cause);
  return NextResponse.json({ error: message }, { status });
}
