# TabFlow Operations & Rollback Runbook

## 1. Pre-Deploy Verification Gate

Before any production release or PR merge to `main`, verify all checks pass locally or in CI:

```bash
npm ci
npm audit --audit-level=high
npm audit signatures
node .agents/skills/tabflow-firestore-schema/scripts/check-schema-parity.mjs
npm run predeploy:check
```

Smoke-test the standalone build locally before promoting:

```bash
npm run start:standalone
# In another shell:
curl -fsS http://127.0.0.1:3000/api/health
curl -fsSI http://127.0.0.1:3000/ | grep -i content-security-policy
curl -fsS http://127.0.0.1:3000/.well-known/security.txt
```

## 2. Application Rollback

### Vercel (Primary Hosting)

1. Open **Vercel Dashboard → `savetab` → Deployments**.
2. Locate the last known healthy Production deployment (verified against `/api/health` and real-user error logs).
3. Click **⋯ → Instant Rollback** (takes effect in seconds without rebuilding).
4. If the regression is in `main`, revert the offending commit cleanly (`git revert <sha>`) and push via PR so future deploys do not re-introduce the bug.

### Container / Standalone Hosting (Docker / Cloud Run / Render / Fly.io)

1. Re-point traffic to the previous immutable container image digest (do not rely on `:latest`).
2. Confirm `/api/health` returns `200` with `{"ok":true,"status":"healthy"}` and `Cache-Control: no-store`.
3. Note: If rolling back across a Service Worker cache version change (`public/sw.js`), browsers pick up the reverted `/sw.js` on the next navigation because `/sw.js` is served with `Cache-Control: no-cache, no-store, must-revalidate`.

## 3. Firestore Security Rules Rollback (`cotuong-d864b`)

> **Critical invariant:** Firebase project `cotuong-d864b` is shared with server-only Fridge-Keeper collections accessed via Admin SDK. Never remove or weaken the catch-all `match /{document=**} { allow read, write: if false; }` rule in `firestore.rules`.

App deployments (Vercel / Docker) do **not** deploy `firestore.rules`. If a rules release causes unexpected `permission-denied` errors for signed-in TabFlow users:

1. **Fastest path (Firebase Console):** Open **Firebase Console → Firestore Database → Rules → Rules history**, select the previous known-good release, and click **Restore**.
2. **CLI path (from a verified commit):**
   ```bash
   git checkout <last-good-commit> -- firestore.rules
   npm run lint
   node .agents/skills/tabflow-firestore-schema/scripts/check-schema-parity.mjs
   firebase deploy --only firestore:rules --project cotuong-d864b
   ```
3. Verify Guest sessions continue working offline/locally and signed-in users can read/write `/users/{uid}/folders` and `/users/{uid}/links`.

## 4. Serverless Rate Limiting & Abuse Mitigation

TabFlow API routes (`/api/scrape`, `/api/translate`) enforce:

1. `Origin` and `Sec-Fetch-Site` validation (`lib/api-route.ts`), rejecting cross-site and same-site requests with `403`.
2. Per-instance in-memory token bucket (`lib/rate-limit.ts`) for immediate zero-secret hot-path throttling.
3. Optional shared serverless rate limiting via Upstash Redis REST (`UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` in `.env.example`). When unset or unreachable, routes degrade gracefully to the local bucket.
4. Recommended edge defense on Vercel: enable **Vercel WAF Rate Limiting** rules on `/api/scrape` and `/api/translate` so abusive traffic is shed before invoking Serverless Functions.

## 5. Observability & Incident Triage Signals

Server-side API and translation routes emit single-line JSON logs (without secrets, raw user URLs, or PII) correlated by `requestId` (`X-Request-Id` response header):

| Event | Level | Meaning & Action |
|---|---|---|
| `api_origin_rejected` | `warn` | Cross-site/invalid origin `403` on `/api/scrape` or `/api/translate`. Investigate spikes for scraping abuse or misconfigured `NEXT_PUBLIC_SITE_URL` / `TRUST_PROXY`. |
| `api_rate_limited` | `warn` | `429` burst throttle triggered. If sustained across multiple serverless instances, enable Upstash Redis env vars or tighten Vercel WAF rules. |
| `rate_limit_store_fallback` | `warn` | Configured Upstash Redis store timed out or returned non-2xx; route fell back to local token bucket. Verify Upstash status and token validity. |
| `api_error` | `error` | Unhandled `5xx` error in an API route. Filter logs by `requestId` and check upstream dependency health. |
| `cjk_translate_upstream_error` | `warn` | Upstream CJK translation failed; TabFlow degraded gracefully by returning the original title. |
