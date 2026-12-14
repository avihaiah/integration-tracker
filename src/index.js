// מעקב אינטגרציה: Worker אחד שמגיש את הממשק ואת ה-API. נתונים ב-D1, כניסה דרך Cloudflare Access.
// כל הלוגיקה (הרשאות, כללים, תשובות) ב-public/core/api.js. כאן רק הכניסה, העברת קבצים בינאריים והחיבור ל-D1.
import { createApi } from '../public/core/api.js';
import { d1Store, d1Files } from './store-d1.js';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const fail = (status, msg) => json({ error: msg }, status);

// ---- כניסה: אימות האסימון ש-Cloudflare Access מצרף לכל בקשה ----
let jwks = null, jwksAt = 0;
const b64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function accessEmail(request, env) {
  if (env.DEV_EMAIL) return env.DEV_EMAIL; // פיתוח מקומי בלבד, לא מוגדר בייצור
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token || !env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return null;
  const [h, p, s] = token.split('.');
  if (!s) return null;
  const header = JSON.parse(new TextDecoder().decode(b64u(h)));
  const payload = JSON.parse(new TextDecoder().decode(b64u(p)));
  if (!jwks || Date.now() - jwksAt > 3600e3) {
    const r = await fetch(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`);
    if (!r.ok) return null;
    jwks = (await r.json()).keys; jwksAt = Date.now();
  }
  const jwk = jwks.find((k) => k.kid === header.kid);
  if (!jwk || header.alg !== 'RS256') return null;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64u(s), new TextEncoder().encode(`${h}.${p}`));
  const aud = [].concat(payload.aud || []);
  if (!ok || !aud.includes(env.ACCESS_AUD) || payload.exp * 1000 < Date.now()) return null;
  if (payload.iss !== `https://${env.ACCESS_TEAM_DOMAIN}`) return null;
  return (payload.email || '').toLowerCase() || null;
}

let schemaReady = false;
const UPLOAD = /^\/projects\/([\w-]+)\/steps\/(\w+)\/files$/;

async function api(request, env, url) {
  const store = d1Store(env.DB), files = d1Files(env.DB, store);
  if (!schemaReady) { await store.init(); schemaReady = true; }
  const core = createApi({ store, files, config: { mode: 'cloudflare', adminEmail: env.ADMIN_EMAIL } });
  const email = await accessEmail(request, env);
  const path = url.pathname.replace(/^\/api/, '');
  const m = request.method;
  // בקשות כתיבה מתקבלות רק מהאתר עצמו.
  const origin = request.headers.get('Origin');
  const foreign = m !== 'GET' && !!origin && new URL(origin).host !== url.host;
  let actAs = null;
  try { actAs = JSON.parse(decodeURIComponent(request.headers.get('X-Act-As') || 'null')); } catch { /* כותרת לא תקינה: ממשיכים כמנהל המערכת עצמו */ }
  // העלאת קובץ: גוף הבקשה הוא הקובץ עצמו, ושם הקובץ ופרטיו בכותרות.
  let body = {}, upload = null;
  if (m === 'POST' && UPLOAD.test(path)) {
    const h = (k) => request.headers.get(k);
    upload = { fileName: h('X-File-Name'), replyTo: h('X-Reply-To'), returnBody: h('X-Return-Body'), bytes: await request.arrayBuffer() };
  } else if (m !== 'GET' && m !== 'DELETE') body = await request.json().catch(() => ({}));
  const r = await core.handle({ email, method: m, path, body, actAs, foreign, upload });
  if (r.file) {
    return new Response(r.file.bytes, { headers: {
      'content-type': 'application/octet-stream', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store',
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(r.file.name)}`,
    } });
  }
  return json(r.body, r.status);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      try {
        return await api(request, env, url);
      } catch (e) {
        console.error(e);
        return fail(500, 'שגיאת שרת');
      }
    }
    return env.ASSETS.fetch(request);
  },
};
