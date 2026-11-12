// מעקב אינטגרציה: Worker אחד שמגיש את הממשק ואת ה-API. נתונים ב-D1, כניסה דרך Cloudflare Access.
import { STEPS, PAR, BODIES, ROLES, CUSTOMER, def, isPar, canEdit } from '../public/shared/model.js';
import { todayIL, isComplete, canStart, gateState } from '../public/shared/calc.js';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (email TEXT PRIMARY KEY, name TEXT, body TEXT NOT NULL, role TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, start TEXT NOT NULL, created_by TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS steps (project_id TEXT NOT NULL, step_id TEXT NOT NULL, status TEXT, start TEXT, end TEXT, ball TEXT, exp INTEGER, approved_at TEXT, approved_by TEXT, updated_by TEXT, updated_at TEXT, PRIMARY KEY (project_id, step_id))`,
  `CREATE TABLE IF NOT EXISTS log (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, ref TEXT NOT NULL, d TEXT NOT NULL, t TEXT NOT NULL, kind TEXT, by TEXT, at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS log_project ON log (project_id, id)`,
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
];

let schemaReady = false;
async function ensureSchema(db) {
  if (schemaReady) return;
  await db.batch(SCHEMA.map((q) => db.prepare(q)));
  // הוספת עמודות לגרסאות קודמות של המסד. שגיאת "עמודה קיימת" צפויה ומותרת.
  try { await db.prepare('ALTER TABLE steps ADD COLUMN still_at TEXT').run(); } catch (e) { if (!/duplicate column/i.test(String(e))) throw e; }
  schemaReady = true;
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const fail = (status, msg) => json({ error: msg }, status);
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s));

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

async function currentUser(request, env) {
  const email = await accessEmail(request, env);
  if (!email) return { email: null, user: null };
  let user = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
  // המנהל הראשון נוצר אוטומטית בכניסה הראשונה שלו.
  if (!user && env.ADMIN_EMAIL && email === env.ADMIN_EMAIL.toLowerCase()) {
    user = { email, name: null, body: 'צוות היבוא', role: 'manager', created_at: new Date().toISOString() };
    await env.DB.prepare('INSERT INTO users (email, name, body, role, created_at) VALUES (?,?,?,?,?)')
      .bind(user.email, user.name, user.body, user.role, user.created_at).run();
  }
  return { email, user };
}

// ---- עזרי נתונים ----
async function loadSteps(db, pid) {
  const { results } = await db.prepare('SELECT * FROM steps WHERE project_id = ?').bind(pid).all();
  return Object.fromEntries(results.map((r) => [r.step_id, r]));
}
async function holidays(db) {
  const row = await db.prepare(`SELECT value FROM settings WHERE key = 'holidays'`).first();
  return row ? JSON.parse(row.value) : [];
}
const who = (u) => u.name || u.email;
const logStmt = (db, pid, ref, t, kind, user, d) =>
  db.prepare('INSERT INTO log (project_id, ref, d, t, kind, by, at) VALUES (?,?,?,?,?,?,?)')
    .bind(pid, ref, d || todayIL(), t, kind || null, who(user), new Date().toISOString());

function saveStep(db, pid, sid, cur, patch, user) {
  const n = { status: null, start: null, end: null, ball: null, exp: null, approved_at: null, approved_by: null, still_at: null, ...cur, ...patch };
  return db.prepare(
    `INSERT INTO steps (project_id, step_id, status, start, end, ball, exp, approved_at, approved_by, still_at, updated_by, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT (project_id, step_id) DO UPDATE SET status=excluded.status, start=excluded.start, end=excluded.end, ball=excluded.ball,
       exp=excluded.exp, approved_at=excluded.approved_at, approved_by=excluded.approved_by, still_at=excluded.still_at, updated_by=excluded.updated_by, updated_at=excluded.updated_at`
  ).bind(pid, sid, n.status, n.start, n.end, n.ball, n.exp, n.approved_at, n.approved_by, n.still_at, who(user), new Date().toISOString());
}

// ---- פעולות על שלב ----
async function stepAction(env, user, pid, sid, body) {
  const d = def(sid);
  if (!d) return fail(404, 'שלב לא קיים');
  const project = await env.DB.prepare('SELECT * FROM projects WHERE id = ?').bind(pid).first();
  if (!project) return fail(404, 'פרויקט לא קיים');
  const st = await loadSteps(env.DB, pid);
  const cur = st[sid] || {};
  if (!canEdit(user, d, cur)) return fail(403, 'אין לך הרשאה לעדכן את השלב הזה');
  const today = todayIL();
  const date = body.date ?? today;
  if (!isDate(date) || date > today) return fail(400, 'תאריך לא תקין. אי אפשר לרשום תאריך עתידי');
  const stmts = [];
  const note = (t, kind) => stmts.push(logStmt(env.DB, pid, sid, t, kind, user));
  const par = isPar(sid);

  switch (body.action) {
    case 'start':
      if (d.side === 'gate') return fail(400, 'שער מאשרים, לא מתחילים');
      if (!par && !canStart(d, st)) return fail(409, 'אי אפשר להתחיל: שלב קודם או שער עוד לא הושלמו');
      stmts.push(saveStep(env.DB, pid, sid, cur, { status: 'doing', start: date, end: null, still_at: null }, user));
      note(`השלב התחיל (${date})`, 'status');
      break;
    case 'finish':
      if (d.side === 'gate') return fail(400, 'שער מאשרים, לא מסיימים');
      if (!par && (cur.status || 'todo') === 'todo' && !canStart(d, st)) return fail(409, 'אי אפשר לסיים: שלב קודם או שער עוד לא הושלמו');
      if (cur.start && date < cur.start) return fail(400, 'הסיום לפני ההתחלה');
      stmts.push(saveStep(env.DB, pid, sid, cur, { status: 'done', start: cur.start || date, end: date, still_at: null }, user));
      note(`השלב הסתיים (${date})`, 'status');
      break;
    case 'reset': {
      const after = STEPS.filter((s) => s.deps.includes(sid)).some((s) =>
        s.side === 'gate' ? st[s.id]?.approved_at : (st[s.id]?.status || 'todo') !== 'todo');
      if (after) return fail(409, 'אי אפשר להחזיר: שלב או שער שתלויים בו כבר התקדמו');
      stmts.push(saveStep(env.DB, pid, sid, cur, { status: 'todo', start: null, end: null, exp: null, still_at: null }, user));
      note('השלב הוחזר ל"לא התחיל"', 'status');
      break;
    }
    case 'approve':
      if (d.side !== 'gate') return fail(400, 'רק שער אפשר לאשר');
      if (gateState(d, st) !== 'ready') return fail(409, 'השער עוד לא מוכן לאישור, או שכבר אושר');
      stmts.push(saveStep(env.DB, pid, sid, cur, { approved_at: date, approved_by: who(user) }, user));
      note(`השער אושר על ידי ${who(user)} (${date})`, 'gate');
      break;
    case 'unapprove': {
      if (d.side !== 'gate' || !cur.approved_at) return fail(400, 'השער לא מאושר');
      const after = STEPS.filter((s) => s.deps.includes(sid)).some((s) => (st[s.id]?.status || 'todo') !== 'todo' || st[s.id]?.approved_at);
      if (after) return fail(409, 'אי אפשר לבטל: שלב שאחרי השער כבר התחיל');
      stmts.push(saveStep(env.DB, pid, sid, cur, { approved_at: null, approved_by: null }, user));
      note('אישור השער בוטל', 'gate');
      break;
    }
    case 'ball': {
      const to = body.to;
      if (to !== CUSTOMER && !BODIES.includes(to)) return fail(400, 'גוף לא מוכר');
      const from = cur.ball || d.body || '';
      if (to === from) return json({ ok: true });
      stmts.push(saveStep(env.DB, pid, sid, cur, { ball: to }, user));
      note(`הכדור עבר אל ${to}` + (from ? ` (מ${from})` : ''), 'ball');
      break;
    }
    case 'exp': {
      const n = body.days === null || body.days === '' ? null : Number(body.days);
      if (n !== null && (!Number.isInteger(n) || n < 1 || n > 120)) return fail(400, 'מספר ימים לא תקין');
      stmts.push(saveStep(env.DB, pid, sid, cur, { exp: n }, user));
      note(n ? `השלב יתארך: ${n} ימי עבודה בסך הכול` : 'צפי ההתארכות הוסר', 'exp');
      break;
    }
    case 'still':
      if (cur.status !== 'doing') return fail(400, 'השלב לא בתהליך');
      stmts.push(saveStep(env.DB, pid, sid, cur, { still_at: today }, user));
      note('נבדק: השלב עדיין בתהליך', 'check');
      break;
    default:
      return fail(400, 'פעולה לא מוכרת');
  }
  await env.DB.batch(stmts);
  return json({ ok: true });
}

// ---- הזנה בדיעבד: עדכון של כמה שלבים יחד, עם בדיקת עקביות על התוצאה כולה ----
async function retro(env, user, pid, body) {
  const project = await env.DB.prepare('SELECT * FROM projects WHERE id = ?').bind(pid).first();
  if (!project) return fail(404, 'פרויקט לא קיים');
  const st = await loadSteps(env.DB, pid);
  const today = todayIL();
  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length || items.length > 40) return fail(400, 'אין שינויים לשמירה');
  const next = { ...st };
  const patches = [];
  let earliest = project.start;
  for (const it of items) {
    const d = def(it.id);
    if (!d) return fail(400, 'שלב לא קיים');
    const cur = st[it.id] || {};
    if (!canEdit(user, d, cur)) return fail(403, `אין לך הרשאה לעדכן את "${d.name}"`);
    const ok = (x) => x == null || x === '' || (isDate(x) && x <= today);
    let patch;
    if (d.side === 'gate') {
      if (!ok(it.approved_at)) return fail(400, `תאריך לא תקין ב"${d.name}"`);
      patch = it.approved_at ? { approved_at: it.approved_at, approved_by: cur.approved_by || who(user) } : { approved_at: null, approved_by: null };
    } else {
      if (!['todo', 'doing', 'done'].includes(it.status) || !ok(it.start) || !ok(it.end)) return fail(400, `נתון לא תקין ב"${d.name}"`);
      const start = it.start || null, end = it.end || null;
      if (it.status === 'doing' && !start) return fail(400, `"${d.name}": שלב בתהליך צריך תאריך התחלה`);
      if (start && end && end < start) return fail(400, `"${d.name}": הסיום לפני ההתחלה`);
      patch = it.status === 'todo' ? { status: 'todo', start: null, end: null, exp: null, still_at: null }
        : it.status === 'doing' ? { status: 'doing', start, end: null, still_at: null }
        : { status: 'done', start: start || end, end, still_at: null };
    }
    for (const x of [patch.start, patch.end, patch.approved_at]) if (x && x < earliest) earliest = x;
    next[it.id] = { ...cur, ...patch };
    patches.push([it.id, cur, patch]);
  }
  // עקביות: שלב שהתחיל או שער שאושר דורשים שכל מה שלפניהם הושלם.
  for (const s of STEPS) {
    const c = next[s.id] || {};
    const active = s.side === 'gate' ? !!c.approved_at : (c.status || 'todo') !== 'todo';
    if (active && !s.deps.every((dep) => isComplete(dep, next))) return fail(409, `"${s.name}" לא יכול להתקדם לפני שהשלבים שלפניו הושלמו`);
  }
  const stmts = patches.map(([id, cur, patch]) => saveStep(env.DB, pid, id, cur, patch, user));
  if (earliest < project.start) {
    stmts.push(env.DB.prepare('UPDATE projects SET start = ? WHERE id = ?').bind(earliest, pid));
    stmts.push(logStmt(env.DB, pid, 'projlog', `תאריך הפתיחה הוקדם ל־${earliest} בעקבות הזנה בדיעבד`, 'project', user));
  }
  stmts.push(logStmt(env.DB, pid, 'projlog', `הזנה בדיעבד: ${patches.length} שלבים עודכנו על ידי ${who(user)}`, 'retro', user));
  await env.DB.batch(stmts);
  return json({ ok: true, start: earliest });
}

// ---- ניתוב ----
async function api(request, env, url) {
  await ensureSchema(env.DB);
  const { email, user } = await currentUser(request, env);
  if (!email) return fail(401, 'נדרשת כניסה');
  const path = url.pathname.replace(/^\/api/, '');
  const m = request.method;
  // בקשות כתיבה מתקבלות רק מהאתר עצמו.
  const origin = request.headers.get('Origin');
  if (m !== 'GET' && origin && new URL(origin).host !== url.host) return fail(403, 'מקור לא מורשה');
  if (path === '/me' && m === 'GET') return json({ email, user });
  if (!user) return fail(403, 'הכתובת שלך לא רשומה במערכת. פנה למנהל האינטגרציה');
  const manager = user.role === 'manager';
  const body = m === 'GET' || m === 'DELETE' ? {} : await request.json().catch(() => ({}));
  let r;

  if (path === '/bootstrap' && m === 'GET') {
    const projects = (await env.DB.prepare('SELECT * FROM projects ORDER BY created_at DESC').all()).results;
    const allSteps = (await env.DB.prepare('SELECT * FROM steps').all()).results;
    const users = manager ? (await env.DB.prepare('SELECT * FROM users ORDER BY body, email').all()).results : [];
    return json({ user, projects, allSteps, users, holidays: await holidays(env.DB), today: todayIL() });
  }

  if (path === '/projects' && m === 'POST') {
    if (!manager) return fail(403, 'רק מנהל האינטגרציה פותח פרויקט');
    const name = String(body.name || '').trim();
    if (!name || name.length > 80 || !isDate(body.start)) return fail(400, 'חסר שם או תאריך פתיחה');
    const id = 'p' + crypto.randomUUID().slice(0, 8);
    await env.DB.batch([
      env.DB.prepare('INSERT INTO projects (id, name, start, created_by, created_at) VALUES (?,?,?,?,?)').bind(id, name, body.start, who(user), new Date().toISOString()),
      logStmt(env.DB, id, 'projlog', `הפרויקט נפתח על ידי ${who(user)}`, 'project', user),
    ]);
    return json({ id });
  }

  if ((r = path.match(/^\/projects\/([\w-]+)$/))) {
    const pid = r[1];
    if (m === 'GET') {
      const project = await env.DB.prepare('SELECT * FROM projects WHERE id = ?').bind(pid).first();
      if (!project) return fail(404, 'פרויקט לא קיים');
      const log = (await env.DB.prepare('SELECT * FROM log WHERE project_id = ? ORDER BY id DESC LIMIT 500').bind(pid).all()).results;
      return json({ project, steps: await loadSteps(env.DB, pid), log, holidays: await holidays(env.DB), today: todayIL() });
    }
    if (m === 'DELETE') {
      if (!manager) return fail(403, 'רק מנהל האינטגרציה מוחק פרויקט');
      await env.DB.batch(['projects WHERE id', 'steps WHERE project_id', 'log WHERE project_id'].map((w) => env.DB.prepare(`DELETE FROM ${w} = ?`).bind(pid)));
      return json({ ok: true });
    }
  }

  if ((r = path.match(/^\/projects\/([\w-]+)\/steps\/(\w+)$/)) && m === 'POST') return stepAction(env, user, r[1], r[2], body);

  if ((r = path.match(/^\/projects\/([\w-]+)\/log$/)) && m === 'POST') {
    if (user.role === 'viewer') return fail(403, 'אין הרשאת כתיבה');
    const t = String(body.t || '').trim();
    const ref = body.ref === 'projlog' || def(body.ref) ? body.ref : null;
    if (!t || t.length > 1000 || !ref) return fail(400, 'הערה ריקה או ארוכה מדי');
    const exists = await env.DB.prepare('SELECT 1 FROM projects WHERE id = ?').bind(r[1]).first();
    if (!exists) return fail(404, 'פרויקט לא קיים');
    await logStmt(env.DB, r[1], ref, t, body.kind === 'reminder' ? 'reminder' : 'note', user).run();
    return json({ ok: true });
  }

  if ((r = path.match(/^\/projects\/([\w-]+)\/retro$/)) && m === 'POST') return retro(env, user, r[1], body);

  if (path === '/holidays' && m === 'PUT') {
    if (!manager) return fail(403, 'רק מנהל האינטגרציה מעדכן חגים');
    const list = [...new Set((body.holidays || []).filter(isDate))].sort();
    await env.DB.prepare(`INSERT INTO settings (key, value) VALUES ('holidays', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`).bind(JSON.stringify(list)).run();
    return json({ holidays: list });
  }

  if (path === '/users' && m === 'POST') {
    if (!manager) return fail(403, 'רק מנהל האינטגרציה מנהל משתמשים');
    const e = String(body.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) || !BODIES.includes(body.body) || !ROLES[body.role]) return fail(400, 'מייל, גוף או תפקיד לא תקינים');
    if (e === user.email && body.role !== 'manager') return fail(400, 'אי אפשר להוריד לעצמך את הרשאת המנהל');
    await env.DB.prepare(`INSERT INTO users (email, name, body, role, created_at) VALUES (?,?,?,?,?)
      ON CONFLICT (email) DO UPDATE SET name = excluded.name, body = excluded.body, role = excluded.role`)
      .bind(e, String(body.name || '').trim() || null, body.body, body.role, new Date().toISOString()).run();
    return json({ ok: true });
  }
  if ((r = path.match(/^\/users\/(.+)$/)) && m === 'DELETE') {
    if (!manager) return fail(403, 'רק מנהל האינטגרציה מנהל משתמשים');
    const e = decodeURIComponent(r[1]).toLowerCase();
    if (e === user.email) return fail(400, 'אי אפשר להסיר את עצמך');
    await env.DB.prepare('DELETE FROM users WHERE email = ?').bind(e).run();
    return json({ ok: true });
  }

  return fail(404, 'לא נמצא');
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
