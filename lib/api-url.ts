/**
 * Browser API origin. Empty = same-origin `/api/...` via Next rewrites
 * (`QA_API_PROXY_TARGET` in next.config.ts). Prefer the proxy so prod/local
 * never depend on CORS for case PATCH/DELETE and other resource writes.
 *
 * Set NEXT_PUBLIC_QA_API_URL only for explicit cross-origin debugging.
 */
export const apiBase = (process.env.NEXT_PUBLIC_QA_API_URL?.trim() || "").replace(/\/$/, "")
