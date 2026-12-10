---
description: Security and validation rules for TabFlow Next.js API route handlers under app/api/.
---

# `app/api/` Route Handler Rules

Every route handler under `app/api/` is publicly reachable without authentication. Enforce these invariants on all existing and new routes:

1. **Rate-limit before parsing the request body**: Run `createTokenBucket` + `clientIpFromHeaders(request.headers)` (`lib/rate-limit.ts`) at the top of every non-trivial handler and return `tooManyRequests()` before calling `readJsonBody`, so abusive traffic never incurs JSON parsing or outbound network work.
2. **Bounded JSON body parsing (`readJsonBody`)**: Always parse JSON payloads through `readJsonBody(request)` in `lib/api-route.ts` (enforces `application/json` 415, declared + streamed 64 KB `MAX_JSON_BODY_BYTES` 413, plain-object 400). Never call raw `request.json()` directly. Return sanitized errors via `apiError(status, message, cause)` so stack traces and upstream internals stay server-side.
3. **Origin & `Sec-Fetch-Site` protection**: Guard browser-called POST/mutation/expensive routes against cross-site abuse by validating same-origin `Origin` and rejecting `Sec-Fetch-Site: cross-site` requests (in addition to `application/json` content-type enforcement). Never add wildcard CORS (`Access-Control-Allow-Origin: *`) to scraping or translation routes.
4. **Outbound SSRF protection (`safeFetch`)**: Every outbound HTTP request (HTML scraping, oEmbed, translation, metadata probes) MUST use `safeFetch` in `lib/safe-fetch.ts` (DNS resolution, private/loopback/link-local/metadata IP blocking, IP-pinned sockets against DNS rebinding, bounded redirects, single deadline timeout, byte cap, and `allowedContentTypes`). Never call raw `fetch()` against user-supplied or external URLs.
5. **UTF-8 byte & field caps**: Enforce `MAX_LINK_*` caps from `lib/types.ts` (counting UTF-8 bytes wherever values flow into Firestore, since Firestore `string.size()` / `.toUtf8().size()` caps apply in bytes) and batch caps (`MAX_TRANSLATE_BATCH_SIZE`). Reject invalid/oversized inputs with `400` rather than silently truncating fields callers compare against stored titles/URLs.
6. **Keyless / no Gemini API key**: Do not add `@google/genai`, `GEMINI_API_KEY`, or mandatory external paid API secrets. Upstream failures must degrade gracefully (`scrape_status: 'degraded'` or passthrough title) without crashing the route.
