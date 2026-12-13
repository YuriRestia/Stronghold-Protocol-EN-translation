// server/admin/paths.js — the admin dashboard's URLs (GitHub #249), on their own so the static file server
// (server/http/static.js) can refuse them without loading server/admin/index.js's whole module graph.

/** The page. */
export const ADMIN_URL = '/admin/';
/** The API. */
export const ADMIN_API = '/admin/api/';

/**
 * Whether a raw request path is the admin dashboard's, in any spelling a static file server would map to
 * public/admin/ (another case, doubled slashes, percent-encoding, a letter that folds to one of "admin") — mirrors
 * server/studio/paths.js isStudioPath. The dashboard's own page, when it is on, answers every exact spelling itself
 * (and refuses the rest); this keeps public/admin/ from ever being served as a plain static file too, whether the
 * dashboard is on or off (SP_ADMIN_TOKENS unset / SP_ADMIN=off) — off must 404, not quietly serve the page's HTML/JS.
 * @param {string} rawPath
 */
export function isAdminPath(rawPath) {
  let p;
  try { p = decodeURIComponent(String(rawPath)); } catch { return false; }
  p = p.replace(/\\/g, '/').replace(/\/{2,}/g, '/').normalize('NFKC').toUpperCase().toLowerCase();
  return p === '/admin' || p.startsWith('/admin/');
}
