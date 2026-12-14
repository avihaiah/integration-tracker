// מעקב אינטגרציה: Worker אחד שמגיש את הממשק ואת ה-API. נתונים ב-D1, כניסה דרך Cloudflare Access.
import { STEPS, PAR, BODIES, ROLES, CUSTOMER, SYSADMIN, def, isPar, canEdit, holder, nextHop, applyPlan, validPlan, defaultPlan } from '../public/shared/model.js';
import { todayIL, isComplete, canStart, gateState } from '../public/shared/calc.js';
import { MIXES, MS_STATUS, MS_FIELDS, MANAGER_ONLY_MS, canSeePipeline, canEditLead, normalizeLead } from '../public/shared/pipeline.js';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (email TEXT PRIMARY KEY, name TEXT, body TEXT NOT NULL, role TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, start TEXT NOT NULL, created_by TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS steps (project_id TEXT NOT NULL, step_id TEXT NOT NULL, status TEXT, start TEXT, end TEXT, ball TEXT, exp INTEGER, approved_at TEXT, approved_by TEXT, updated_by TEXT, updated_at TEXT, PRIMARY KEY (project_id, step_id))`,
  `CREATE TABLE IF NOT EXISTS log (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, ref TEXT NOT NULL, d TEXT NOT NULL, t TEXT NOT NULL, kind TEXT, by TEXT, at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS log_project ON log (project_id, id)`,
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  // קבצים מצורפים לשלבים. התוכן מפוצל לחלקים, כי שורה ב-D1 מוגבלת ל-2MB.
  `CREATE TABLE IF NOT EXISTS files (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, step_id TEXT NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL, by TEXT, at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS file_chunks (file_id INTEGER NOT NULL, seq INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (file_id, seq))`,
  `CREATE INDEX IF NOT EXISTS files_project ON files (project_id)`,
  // היסטוריה לביטול פעולה: המצב של השלב לפני כל שינוי. grp מקבץ שינויים שנעשו יחד (הזנה בדיעבד).
  `CREATE TABLE IF NOT EXISTS history (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, step_id TEXT NOT NULL, grp TEXT NOT NULL, prev TEXT, after_at TEXT NOT NULL, label TEXT, email TEXT NOT NULL, undone INTEGER DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS history_user ON history (project_id, email, id)`,
  // תבנית מייל מוכנה לשלב: נושא, נוסח, וקבצים מספריית המסמכים.
  `CREATE TABLE IF NOT EXISTS feedback (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT, name TEXT, body TEXT, tab TEXT, text TEXT NOT NULL, at TEXT NOT NULL, done INTEGER DEFAULT 0)`,
  // ליד ונתונים מסחריים של לקוח. project_id ריק: ליד שעוד לא הפך לאינטגרציה. state: 'lead' או 'dropped' (ירד מהפרק).
  `CREATE TABLE IF NOT EXISTS leads (id TEXT PRIMARY KEY, name TEXT NOT NULL, project_id TEXT, state TEXT NOT NULL, vol_now INTEGER, vol_min INTEGER, vol_max INTEGER, mix TEXT, revenue INTEGER, go_live TEXT, court TEXT, next_step TEXT, notes TEXT, commercial TEXT, contract TEXT, live_at TEXT, created_by TEXT, created_at TEXT NOT NULL, updated_by TEXT, updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS templates (step_id TEXT PRIMARY KEY, subject TEXT NOT NULL, body TEXT NOT NULL, file_ids TEXT NOT NULL, by TEXT, at TEXT NOT NULL)`,
];

let schemaReady = false;
async function ensureSchema(db) {
  if (schemaReady) return;
  await db.batch(SCHEMA.map((q) => db.prepare(q)));
  // הוספת עמודות לגרסאות קודמות של המסד. שגיאת "עמודה קיימת" צפויה ומותרת.
  for (const q of ['ALTER TABLE steps ADD COLUMN still_at TEXT', ...['ms TEXT', 'vol_text TEXT', 'volm_min INTEGER', 'volm_max INTEGER', 'waiting_on TEXT', 'need TEXT', 'mgmt_notes TEXT'].map((c) => 'ALTER TABLE leads ADD COLUMN ' + c), 'ALTER TABLE files ADD COLUMN return_body TEXT', 'ALTER TABLE files ADD COLUMN reply_to INTEGER', 'ALTER TABLE users ADD COLUMN guide_done INTEGER', 'ALTER TABLE steps ADD COLUMN plan_min INTEGER', 'ALTER TABLE steps ADD COLUMN plan_max INTEGER', 'ALTER TABLE steps ADD COLUMN plan_start TEXT', 'ALTER TABLE users ADD COLUMN pending INTEGER', 'ALTER TABLE users ADD COLUMN requested_by TEXT']) {
    try { await db.prepare(q).run(); } catch (e) { if (!/duplicate column/i.test(String(e))) throw e; }
  }
  schemaReady = true;
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const fail = (status, msg) => json({ error: msg }, status);
const il = (d) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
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
    user = { email, name: null, body: SYSADMIN, role: 'manager', created_at: new Date().toISOString() };
    await env.DB.prepare('INSERT INTO users (email, name, body, role, created_at) VALUES (?,?,?,?,?)')
      .bind(user.email, user.name, user.body, user.role, user.created_at).run();
  }
  // מנהל המערכת אינו שייך לאף צוות: תמיד בהרשאת מנהל, והגוף שלו הוא "מנהל מערכת".
  const owner = !!user && !!env.ADMIN_EMAIL && email === env.ADMIN_EMAIL.toLowerCase();
  // משתמש שמנהל אינטגרציה ביקש להוסיף, ומנהל המערכת עוד לא אישר: עדיין לא נכנס.
  if (user && user.pending && !owner) return { email, user: null, waiting: true };
  if (user) user.owner = owner;
  if (owner && (user.body !== SYSADMIN || user.role !== 'manager')) {
    await env.DB.prepare('UPDATE users SET body = ?, role = ? WHERE email = ?').bind(SYSADMIN, 'manager', email).run();
    user = { ...user, body: SYSADMIN, role: 'manager' };
  }
  // "לפעול בתור": מנהל המערכת יכול לבצע פעולות בשם כל סוג משתמש, למשל כשגוף לא מעדכן את החלק שלו.
  // הפעולה נבדקת בהרשאות של אותו סוג משתמש, ונרשמת ביומן כ"<מנהל המערכת> בשם <הגוף>".
  if (owner) {
    try {
      const as = JSON.parse(decodeURIComponent(request.headers.get('X-Act-As') || 'null'));
      if (as && ROLES[as.role] && BODIES.includes(as.body)) user = { ...user, role: as.role, body: as.body, name: `${user.name || user.email} בשם ${as.body}`, acting: true, owner: false }; // בתור משתמש אחר: בדיוק ההרשאות שלו, בלי זכויות מנהל המערכת
    } catch { /* כותרת לא תקינה: ממשיכים כמנהל המערכת עצמו */ }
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

const histStmt = (db, pid, sid, cur, user, at, grp, label) =>
  db.prepare('INSERT INTO history (project_id, step_id, grp, prev, after_at, label, email) VALUES (?,?,?,?,?,?,?)')
    .bind(pid, sid, grp, cur && cur.step_id ? JSON.stringify(cur) : null, at, label, user.email);

function saveStep(db, pid, sid, cur, patch, user, at = new Date().toISOString()) {
  const n = { status: null, start: null, end: null, ball: null, exp: null, approved_at: null, approved_by: null, still_at: null, plan_min: null, plan_max: null, plan_start: null, ...cur, ...patch };
  return db.prepare(
    `INSERT INTO steps (project_id, step_id, status, start, end, ball, exp, approved_at, approved_by, still_at, plan_min, plan_max, plan_start, updated_by, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT (project_id, step_id) DO UPDATE SET status=excluded.status, start=excluded.start, end=excluded.end, ball=excluded.ball,
       exp=excluded.exp, approved_at=excluded.approved_at, approved_by=excluded.approved_by, still_at=excluded.still_at, plan_min=excluded.plan_min, plan_max=excluded.plan_max, plan_start=excluded.plan_start, updated_by=excluded.updated_by, updated_at=excluded.updated_at`
  ).bind(pid, sid, n.status, n.start, n.end, n.ball, n.exp, n.approved_at, n.approved_by, n.still_at, n.plan_min, n.plan_max, n.plan_start, who(user), at);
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
  const at = new Date().toISOString();
  let label = '';
  const note = (t, kind, d) => { label = t; stmts.push(logStmt(env.DB, pid, sid, t, kind, user, d)); };
  const par = isPar(sid);

  switch (body.action) {
    case 'start':
      if (d.side === 'gate') return fail(400, 'שער מאשרים, לא מתחילים');
      if (!par && !canStart(d, st)) return fail(409, 'אי אפשר להתחיל: שלב קודם או שער עוד לא הושלמו');
      // הכדור עובר מיד לתחנה השנייה במסלול הקבוע של השלב (אם יש), למשל מצוות היבוא אל שליחים או אל המתנה ללקוח.
      stmts.push(saveStep(env.DB, pid, sid, cur, { status: 'doing', start: date, end: null, still_at: null, ball: (d.route || [])[1] || null }, user, at));
      note(`השלב התחיל (${il(date)})` + ((d.route || [])[1] ? `, הכדור עבר אל ${d.route[1] === CUSTOMER ? 'המתנה ללקוח' : d.route[1]}` : ''), 'status');
      break;
    case 'pass': {
      // העברת הכדור לתחנה הבאה במסלול הקבוע. רק מי שמחזיק בכדור, או מנהל האינטגרציה.
      if (cur.status !== 'doing') return fail(400, 'השלב לא בתהליך');
      const from = holder(d, cur), to = nextHop(d, cur);
      if (!to) return fail(400, 'זו התחנה האחרונה במסלול. נשאר לסגור את השלב');
      if (user.role !== 'manager' && from !== user.body) return fail(403, `הכדור אצל ${from}, לא אצלך`);
      if (cur.start && date < cur.start) return fail(400, 'ההעברה לפני תחילת השלב');
      stmts.push(saveStep(env.DB, pid, sid, cur, { ball: to }, user, at));
      // העברה בדיעבד: הרישום ביומן מקבל את התאריך שבו הכדור עבר בפועל.
      note(`${from} סיימו את החלק שלהם, הכדור עבר אל ${to}` + (date !== today ? ` (${il(date)})` : ''), 'ball', date);
      break;
    }
    case 'finish':
      if (d.side === 'gate') return fail(400, 'שער מאשרים, לא מסיימים');
      if (!par && (cur.status || 'todo') === 'todo' && !canStart(d, st)) return fail(409, 'אי אפשר לסיים: שלב קודם או שער עוד לא הושלמו');
      if (cur.start && date < cur.start) return fail(400, 'הסיום לפני ההתחלה');
      // חבר צוות סוגר שלב רק כשהכדור אצלו ובתחנה האחרונה במסלול. מנהל האינטגרציה רשאי תמיד.
      if (user.role !== 'manager' && cur.status === 'doing' && (holder(d, cur) !== user.body || nextHop(d, cur))) return fail(409, nextHop(d, cur) ? `השלב עוד לא הגיע לתחנה האחרונה במסלול. הכדור אצל ${holder(d, cur)}` : `הכדור אצל ${holder(d, cur)}, לא אצלך`);
      stmts.push(saveStep(env.DB, pid, sid, cur, { status: 'done', start: cur.start || date, end: date, still_at: null, ball: null }, user, at));
      note(`השלב הסתיים (${il(date)})`, 'status');
      break;
    case 'reset': {
      const after = STEPS.filter((s) => s.deps.includes(sid)).some((s) =>
        s.side === 'gate' ? st[s.id]?.approved_at : (st[s.id]?.status || 'todo') !== 'todo');
      if (after) return fail(409, 'אי אפשר להחזיר: שלב או שער שתלויים בו כבר התקדמו');
      stmts.push(saveStep(env.DB, pid, sid, cur, { status: 'todo', start: null, end: null, exp: null, still_at: null, ball: null }, user, at));
      note('השלב הוחזר ל"לא התחיל"', 'status');
      break;
    }
    case 'approve':
      if (d.side !== 'gate') return fail(400, 'רק שער אפשר לאשר');
      if (gateState(d, st) !== 'ready') return fail(409, 'השער עוד לא מוכן לאישור, או שכבר אושר');
      stmts.push(saveStep(env.DB, pid, sid, cur, { approved_at: date, approved_by: who(user) }, user, at));
      note(`השער אושר על ידי ${who(user)} (${il(date)})`, 'gate');
      break;
    case 'unapprove': {
      if (d.side !== 'gate' || !cur.approved_at) return fail(400, 'השער לא מאושר');
      const after = STEPS.filter((s) => s.deps.includes(sid)).some((s) => (st[s.id]?.status || 'todo') !== 'todo' || st[s.id]?.approved_at);
      if (after) return fail(409, 'אי אפשר לבטל: שלב שאחרי השער כבר התחיל');
      stmts.push(saveStep(env.DB, pid, sid, cur, { approved_at: null, approved_by: null }, user, at));
      note('אישור השער בוטל', 'gate');
      break;
    }
    case 'ball': {
      const to = body.to;
      if (to !== CUSTOMER && !BODIES.includes(to)) return fail(400, 'גוף לא מוכר');
      const from = holder(d, cur) || d.body || '';
      if (to === from) return json({ ok: true });
      stmts.push(saveStep(env.DB, pid, sid, cur, { ball: to }, user, at));
      note(`הכדור עבר אל ${to}` + (from ? ` (מ${from})` : ''), 'ball');
      break;
    }
    case 'exp': {
      const n = body.days === null || body.days === '' ? null : Number(body.days);
      if (n !== null && (!Number.isInteger(n) || n < 1 || n > 120)) return fail(400, 'מספר ימים לא תקין');
      stmts.push(saveStep(env.DB, pid, sid, cur, { exp: n }, user, at));
      note(n ? `השלב יתארך: ${n} ימי עבודה בסך הכול` : 'צפי ההתארכות הוסר', 'exp');
      break;
    }
    case 'plan': {
      // שינוי ידני של התכנון לשלב עתידי: מינימום, מקסימום ו"לא לפני". מנהל האינטגרציה בלבד.
      if (user.role !== 'manager') return fail(403, 'רק מנהל האינטגרציה משנה את התכנון');
      if (d.side === 'gate' || par) return fail(400, 'אפשר לשנות תכנון רק לשלבים בנתיב');
      if (cur.status === 'done') return fail(409, 'השלב כבר הושלם');
      const num = (x) => (x === null || x === '' || x === undefined ? null : Number(x));
      const mn = num(body.min), mx = num(body.max), ps = body.start || null;
      for (const x of [mn, mx]) if (x !== null && (!Number.isInteger(x) || x < 0 || x > 90)) return fail(400, 'מספר ימים לא תקין');
      const effMin = mn ?? d.min, effMax = mx ?? d.max;
      if (effMax !== null && effMax < effMin) return fail(400, 'המקסימום קטן מהמינימום');
      if (ps && (!isDate(ps) || ps < project.start)) return fail(400, 'תאריך לא תקין');
      if (ps && cur.status === 'doing') return fail(409, 'השלב כבר התחיל, אי אפשר לדחות את ההתחלה');
      stmts.push(saveStep(env.DB, pid, sid, cur, { plan_min: mn, plan_max: mx, plan_start: ps }, user, at));
      note(mn === null && mx === null && !ps ? 'התכנון הוחזר לבייסליין' : `התכנון שונה: ${effMin} עד ${effMax ?? 'ללא מקסימום'} ימי עבודה${ps ? ', לא לפני ' + il(ps) : ''}`, 'plan');
      break;
    }
    case 'still':
      if (cur.status !== 'doing') return fail(400, 'השלב לא בתהליך');
      stmts.push(saveStep(env.DB, pid, sid, cur, { still_at: today }, user, at));
      note('נבדק: השלב עדיין בתהליך', 'check');
      break;
    default:
      return fail(400, 'פעולה לא מוכרת');
  }
  stmts.push(histStmt(env.DB, pid, sid, cur, user, at, crypto.randomUUID(), `${d.name}: ${label}`));
  // תאריך בדיעבד שמוקדם מפתיחת הפרויקט: מנהל האינטגרציה מקדים בכך את הפתיחה, כמו בהזנה בדיעבד.
  if (['start', 'finish', 'approve'].includes(body.action) && date < project.start) {
    if (user.role !== 'manager') return fail(400, `התאריך מוקדם מפתיחת הפרויקט (${il(project.start)})`);
    stmts.push(env.DB.prepare('UPDATE projects SET start = ? WHERE id = ?').bind(date, pid));
    stmts.push(logStmt(env.DB, pid, 'projlog', `תאריך הפתיחה הוקדם ל־${il(date)} בעקבות עדכון בדיעבד`, 'project', user));
  }
  await env.DB.batch(stmts);
  return json({ ok: true });
}

// ---- קבצים מצורפים ----
const FILE_MAX = 10 * 1024 * 1024, CHUNK = 1024 * 1024;
const FILE_EXT = ['xlsx', 'xls', 'xlsm', 'csv', 'pdf', 'docx', 'doc', 'pptx', 'txt', 'png', 'jpg', 'jpeg', 'msg', 'eml', 'zip', 'json', 'xml'];

const LIB = '_library'; // ספריית המסמכים הכללית, לא שייכת לפרויקט

// שלושה סוגי העלאה: קובץ רגיל (מנהל), קובץ למילוי (מנהל, עם גוף שצריך להחזיר), והחזרת קובץ מלא (הגוף שהתבקש, או מנהל).
async function uploadFile(request, env, user, pid, sid) {
  const lib = pid === LIB;
  const d = def(sid);
  if (lib ? sid !== 'library' : !d && sid !== 'projlog') return fail(404, 'שלב לא קיים');
  if (!lib && !(await env.DB.prepare('SELECT 1 FROM projects WHERE id = ?').bind(pid).first())) return fail(404, 'פרויקט לא קיים');
  const replyTo = Number(request.headers.get('X-Reply-To')) || null;
  let returnBody = null;
  try { returnBody = decodeURIComponent(request.headers.get('X-Return-Body') || '') || null; } catch {}
  let orig = null;
  if (replyTo) {
    orig = await env.DB.prepare('SELECT * FROM files WHERE id = ? AND project_id = ? AND step_id = ?').bind(replyTo, pid, sid).first();
    if (!orig || !orig.return_body) return fail(400, 'הקובץ המקורי לא נמצא או לא ממתין להשלמה');
    if (user.role !== 'manager' && !(user.role === 'member' && user.body === orig.return_body)) return fail(403, `רק ${orig.return_body} או מנהל האינטגרציה מחזירים את הקובץ הזה`);
    returnBody = null;
  } else {
    if (user.role !== 'manager') return fail(403, 'רק מנהל האינטגרציה מצרף קבצים');
    if (returnBody && (lib || !BODIES.includes(returnBody))) return fail(400, 'גוף לא מוכר');
  }
  let name = '';
  try { name = decodeURIComponent(request.headers.get('X-File-Name') || '').trim(); } catch {}
  name = name.replace(/[\\/\u0000-\u001f"<>|:*?]/g, '_').slice(0, 150);
  const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
  if (!name || !FILE_EXT.includes(ext)) return fail(400, 'סוג הקובץ לא נתמך. אפשר לצרף: ' + FILE_EXT.join(', '));
  const buf = await request.arrayBuffer();
  if (!buf.byteLength) return fail(400, 'הקובץ ריק');
  if (buf.byteLength > FILE_MAX) return fail(413, 'הקובץ גדול מדי. הגודל המרבי הוא 10MB');
  const ins = await env.DB.prepare('INSERT INTO files (project_id, step_id, name, size, by, at, return_body, reply_to) VALUES (?,?,?,?,?,?,?,?)')
    .bind(pid, sid, name, buf.byteLength, who(user), new Date().toISOString(), returnBody, replyTo).run();
  const id = ins.meta.last_row_id;
  try {
    for (let i = 0, seq = 0; i < buf.byteLength; i += CHUNK, seq++) {
      await env.DB.prepare('INSERT INTO file_chunks (file_id, seq, data) VALUES (?,?,?)').bind(id, seq, buf.slice(i, i + CHUNK)).run();
    }
  } catch (e) {
    await env.DB.batch([env.DB.prepare('DELETE FROM file_chunks WHERE file_id = ?').bind(id), env.DB.prepare('DELETE FROM files WHERE id = ?').bind(id)]);
    throw e;
  }
  if (!lib) {
    const t = replyTo ? `הוחזר קובץ מלא: ${name} (במענה ל"${orig.name}")` : returnBody ? `צורף קובץ למילוי: ${name}. ממתין להשלמה מ${returnBody}` : `צורף קובץ: ${name}`;
    await logStmt(env.DB, pid, sid, t, 'file', user).run();
  }
  return json({ id, name });
}

async function downloadFile(env, id) {
  const f = await env.DB.prepare('SELECT * FROM files WHERE id = ?').bind(id).first();
  if (!f) return fail(404, 'הקובץ לא נמצא');
  const { results } = await env.DB.prepare('SELECT data FROM file_chunks WHERE file_id = ? ORDER BY seq').bind(id).all();
  const out = new Uint8Array(f.size);
  let off = 0;
  for (const r of results) { const part = new Uint8Array(r.data); out.set(part, off); off += part.length; }
  return new Response(out, { headers: {
    'content-type': 'application/octet-stream', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store',
    'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`,
  } });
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
      patch = it.status === 'todo' ? { status: 'todo', start: null, end: null, exp: null, still_at: null, ball: null }
        : it.status === 'doing' ? { status: 'doing', start, end: null, still_at: null, ball: cur.status === 'doing' ? cur.ball ?? null : (d.route || [])[1] || null }
        : { status: 'done', start: start || end, end, still_at: null, ball: null };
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
  const at = new Date().toISOString(), grp = crypto.randomUUID();
  const stmts = patches.flatMap(([id, cur, patch]) => [saveStep(env.DB, pid, id, cur, patch, user, at), histStmt(env.DB, pid, id, cur, user, at, grp, `הזנה בדיעבד (${patches.length} שלבים)`)]);
  if (earliest < project.start) {
    stmts.push(env.DB.prepare('UPDATE projects SET start = ? WHERE id = ?').bind(earliest, pid));
    stmts.push(logStmt(env.DB, pid, 'projlog', `תאריך הפתיחה הוקדם ל־${il(earliest)} בעקבות הזנה בדיעבד`, 'project', user));
  }
  stmts.push(logStmt(env.DB, pid, 'projlog', `הזנה בדיעבד: ${patches.length} שלבים עודכנו על ידי ${who(user)}`, 'retro', user));
  await env.DB.batch(stmts);
  return json({ ok: true, start: earliest });
}

// ---- ביטול הפעולה האחרונה של המשתמש עצמו ----
async function lastAction(env, user, pid) {
  const h = await env.DB.prepare('SELECT * FROM history WHERE project_id = ? AND email = ? AND undone = 0 ORDER BY id DESC LIMIT 1').bind(pid, user.email).first();
  return h || null;
}
async function undo(env, user, pid) {
  const h = await lastAction(env, user, pid);
  if (!h) return fail(409, 'אין פעולה לביטול');
  const rows = (await env.DB.prepare('SELECT * FROM history WHERE grp = ?').bind(h.grp).all()).results;
  const st = await loadSteps(env.DB, pid);
  const next = { ...st };
  for (const r of rows) {
    // מבטלים רק אם אף אחד לא שינה את השלב מאז.
    if ((st[r.step_id]?.updated_at || null) !== r.after_at) return fail(409, `אי אפשר לבטל: "${def(r.step_id).name}" עודכן שוב מאז`);
    if (r.prev) next[r.step_id] = JSON.parse(r.prev); else delete next[r.step_id];
  }
  for (const s of STEPS) {
    const c = next[s.id] || {};
    const active = s.side === 'gate' ? !!c.approved_at : (c.status || 'todo') !== 'todo';
    if (active && !s.deps.every((dep) => isComplete(dep, next))) return fail(409, `אי אפשר לבטל: "${s.name}" כבר התקדם על בסיס הפעולה הזאת`);
  }
  const stmts = rows.map((r) => (r.prev
    ? saveStep(env.DB, pid, r.step_id, {}, JSON.parse(r.prev), user, JSON.parse(r.prev).updated_at)
    : env.DB.prepare('DELETE FROM steps WHERE project_id = ? AND step_id = ?').bind(pid, r.step_id)));
  stmts.push(env.DB.prepare('UPDATE history SET undone = 1 WHERE grp = ?').bind(h.grp));
  stmts.push(logStmt(env.DB, pid, rows.length === 1 ? h.step_id : 'projlog', `בוטלה פעולה: ${h.label}`, 'undo', user));
  await env.DB.batch(stmts);
  return json({ ok: true });
}

// ---- ליד ונתונים מסחריים ----
// בדיקת השדות של לקוח. מחזיר { error } או { v } עם הערכים לשמירה.
// אבני הדרך אינטגרציה ותחילת פעילות: מנהל האינטגרציה בלבד. "עדכון אחרון" של אבן דרך מתמלא כשמשהו בה השתנה.
function leadFields(body, user, cur) {
  const str = (x, max) => String(x ?? '').trim().slice(0, max);
  const num = (x, max) => { if (x === null || x === undefined || x === '') return null; const k = Number(x); return Number.isInteger(k) && k >= 0 && k <= max ? k : NaN; };
  const mgr = user.role === 'manager', today = todayIL(), old = cur ? normalizeLead(cur).ms : null;
  const inMs = Array.isArray(body.ms) ? body.ms : [];
  let badDate = false;
  const ms = [0, 1, 2, 3].map((i) => {
    const o = old?.[i] || { status: 'todo' };
    if (!mgr && MANAGER_ONLY_MS.includes(i)) return o;
    const b = inMs[i] || {};
    const m = { status: MS_STATUS[b.status] ? b.status : cur ? o.status : i === 0 ? 'doing' : 'todo', due: b.due || null, owner: str(b.owner, 120) || null, blocker: str(b.blocker, 500) || null, action: str(b.action, 500) || null, notes: str(b.notes, 1000) || null };
    if (m.due && !isDate(m.due)) badDate = true;
    const same = MS_FIELDS.every((k) => k === 'updated' || (m[k] ?? null) === (o[k] ?? null));
    m.updated = same ? o.updated || null : today;
    return m;
  });
  const v = {
    name: str(body.name ?? cur?.name, 80), state: body.state === 'dropped' ? 'dropped' : 'lead',
    vol_text: str(body.vol_text, 300) || null, volm_min: num(body.volm_min, 1e9), volm_max: num(body.volm_max, 1e9), revenue: num(body.revenue, 1e11),
    mix: MIXES.includes(body.mix) ? body.mix : null, go_live: body.go_live || null,
    next_step: str(body.next_step, 300) || null, waiting_on: str(body.waiting_on, 200) || null, need: str(body.need, 2000) || null, mgmt_notes: str(body.mgmt_notes, 3000) || null,
    live_at: mgr ? body.live_at || null : cur?.live_at || null, ms: JSON.stringify(ms),
    vol_min: null, vol_max: null, notes: null, // שדות הגרסה הראשונה מתרוקנים בשמירה, הערכים עברו לשדות החדשים
  };
  if (!v.name) return { error: 'חסר שם לקוח' };
  if ([v.volm_min, v.volm_max, v.revenue].some((x) => Number.isNaN(x))) return { error: `${v.name}: נפח והכנסה הם מספרים שלמים, בלי פסיקים` };
  if (v.volm_min !== null && v.volm_max !== null && v.volm_max < v.volm_min) return { error: `${v.name}: הנפח המקסימלי קטן מהמינימלי` };
  if (badDate || (v.go_live && !isDate(v.go_live)) || (v.live_at && !isDate(v.live_at))) return { error: `${v.name}: תאריך לא תקין` };
  return { v };
}
const LEAD_COLS = ['name', 'state', 'vol_text', 'volm_min', 'volm_max', 'mix', 'revenue', 'go_live', 'next_step', 'waiting_on', 'need', 'mgmt_notes', 'live_at', 'ms', 'vol_min', 'vol_max', 'notes'];
const leadInsert = (db, id, pid, v, by, now) => db.prepare(`INSERT INTO leads (id, project_id, ${LEAD_COLS.join(', ')}, created_by, created_at, updated_by, updated_at) VALUES (?,?,${LEAD_COLS.map(() => '?').join(',')},?,?,?,?)`).bind(id, pid, ...LEAD_COLS.map((c) => v[c]), by, now, by, now);
const leadUpdate = (db, id, v, by, now) => db.prepare(`UPDATE leads SET ${LEAD_COLS.map((c) => c + ' = ?').join(', ')}, updated_by = ?, updated_at = ? WHERE id = ?`).bind(...LEAD_COLS.map((c) => v[c]), by, now, id);
// הטבלאות שיוצאות בקובץ הייצוא. תוכן הקבצים המצורפים (file_chunks) והיסטוריית הביטולים לא נכללים.
const EXPORT_TABLES = ['projects', 'steps', 'log', 'leads', 'users', 'settings', 'templates', 'files', 'feedback'];

// ---- ניתוב ----
async function api(request, env, url) {
  await ensureSchema(env.DB);
  const planRow = await env.DB.prepare(`SELECT value FROM settings WHERE key = 'plan'`).first();
  const plan = planRow ? JSON.parse(planRow.value) : {};
  applyPlan(plan); // התכנון המקורי שמנהל המערכת שינה, לפני כל חישוב
  const { email, user, waiting } = await currentUser(request, env);
  if (!email) return fail(401, 'נדרשת כניסה');
  const path = url.pathname.replace(/^\/api/, '');
  const m = request.method;
  // בקשות כתיבה מתקבלות רק מהאתר עצמו.
  const origin = request.headers.get('Origin');
  if (m !== 'GET' && origin && new URL(origin).host !== url.host) return fail(403, 'מקור לא מורשה');
  if (path === '/me' && m === 'GET') return json({ email, user, waiting: !!waiting });
  if (!user) return fail(403, waiting ? 'הכתובת שלך ממתינה לאישור של מנהל המערכת' : 'הכתובת שלך לא רשומה במערכת. פנה למנהל האינטגרציה');
  const manager = user.role === 'manager';
  let r;
  // קבצים: גוף הבקשה הוא הקובץ עצמו, ולכן מטופל לפני קריאת JSON.
  if ((r = path.match(/^\/projects\/([\w-]+)\/steps\/(\w+)\/files$/)) && m === 'POST') return uploadFile(request, env, user, r[1], r[2]);
  if ((r = path.match(/^\/files\/(\d+)$/))) {
    if (m === 'GET') return downloadFile(env, Number(r[1]));
    if (m === 'DELETE') {
      if (!manager) return fail(403, 'רק מנהל האינטגרציה מוחק קבצים');
      const f = await env.DB.prepare('SELECT * FROM files WHERE id = ?').bind(Number(r[1])).first();
      if (!f) return fail(404, 'הקובץ לא נמצא');
      // הסרת קובץ מסירה גם את הקבצים שהוחזרו במענה לו.
      await env.DB.batch([
        env.DB.prepare('DELETE FROM file_chunks WHERE file_id = ? OR file_id IN (SELECT id FROM files WHERE reply_to = ?)').bind(f.id, f.id),
        env.DB.prepare('DELETE FROM files WHERE id = ? OR reply_to = ?').bind(f.id, f.id),
        ...(f.project_id === LIB ? [] : [logStmt(env.DB, f.project_id, f.step_id, `הוסר קובץ: ${f.name}`, 'file', user)]),
      ]);
      return json({ ok: true });
    }
  }
  const body = m === 'GET' || m === 'DELETE' ? {} : await request.json().catch(() => ({}));

  // המשתמש לחץ "דלג על המדריך": לא מציגים לו אותו שוב אוטומטית.
  if (path === '/me/guide' && m === 'POST') {
    await env.DB.prepare('UPDATE users SET guide_done = ? WHERE email = ?').bind(body.done ? 1 : 0, user.email).run();
    return json({ ok: true });
  }

  if (path === '/bootstrap' && m === 'GET') {
    const projects = (await env.DB.prepare('SELECT * FROM projects ORDER BY created_at DESC').all()).results;
    // מבט ההנהלה: רק למנהל האינטגרציה, לתפקיד צפייה ולמי שמסווג כהנהלה.
    const mgmt = manager || user.role === 'viewer' || user.body === 'הנהלה';
    // מסך הבית מציג לכל משתמש את השלב הנוכחי של כל פרויקט ואת מה שמחכה לו, ולכן מצב השלבים נשלח לכולם (כל משתמש רשום רואה את כל הפרויקטים).
    const allSteps = (await env.DB.prepare('SELECT * FROM steps').all()).results;
    const pending = (await env.DB.prepare('SELECT id, project_id, step_id, name, by, at, return_body FROM files f WHERE return_body IS NOT NULL AND project_id != ? AND NOT EXISTS (SELECT 1 FROM files x WHERE x.reply_to = f.id) ORDER BY id').bind(LIB).all()).results;
    const users = manager ? (await env.DB.prepare('SELECT * FROM users ORDER BY body, email').all()).results : [];
    const contacts = (await env.DB.prepare('SELECT email, name, body FROM users WHERE pending IS NULL OR pending = 0 ORDER BY body').all()).results;
    const owner = !!env.ADMIN_EMAIL && user.email === env.ADMIN_EMAIL.toLowerCase();
    const feedback = owner ? (await env.DB.prepare('SELECT * FROM feedback ORDER BY done, id DESC LIMIT 200').all()).results : null;
    const library = (await env.DB.prepare('SELECT id, name, size, by, at FROM files WHERE project_id = ? ORDER BY name').bind(LIB).all()).results;
    const templates = (await env.DB.prepare('SELECT * FROM templates').all()).results.map((t) => ({ ...t, file_ids: JSON.parse(t.file_ids) }));
    // הצנרת המסחרית (נפח וכסף) נשלחת רק להנהלה, למכירות ולמנהל האינטגרציה.
    const leads = canSeePipeline(user) ? (await env.DB.prepare('SELECT * FROM leads ORDER BY created_at').all()).results : [];
    return json({ user, projects, leads, allSteps, pending, mgmt, users, library, templates, contacts, feedback, adminEmail: manager ? env.ADMIN_EMAIL || null : null, plan, sysadmin: owner, holidays: await holidays(env.DB), today: todayIL() });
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
      const files = (await env.DB.prepare('SELECT id, step_id, name, size, by, at, return_body, reply_to FROM files WHERE project_id = ? ORDER BY id').bind(pid).all()).results;
      const last = user.role === 'viewer' ? null : await lastAction(env, user, pid);
      return json({ project, files, undo: last ? last.label : null, steps: await loadSteps(env.DB, pid), log, holidays: await holidays(env.DB), today: todayIL() });
    }
    if (m === 'DELETE') {
      if (!manager) return fail(403, 'רק מנהל האינטגרציה מוחק פרויקט');
      await env.DB.batch([
        env.DB.prepare('DELETE FROM file_chunks WHERE file_id IN (SELECT id FROM files WHERE project_id = ?)').bind(pid),
        ...['history WHERE project_id', 'files WHERE project_id', 'projects WHERE id', 'steps WHERE project_id', 'log WHERE project_id'].map((w) => env.DB.prepare(`DELETE FROM ${w} = ?`).bind(pid)),
        // הנתונים המסחריים של הלקוח נשארים, והוא חוזר להיות ליד.
        env.DB.prepare('UPDATE leads SET project_id = NULL WHERE project_id = ?').bind(pid),
      ]);
      return json({ ok: true });
    }
  }

  if ((r = path.match(/^\/projects\/([\w-]+)\/steps\/(\w+)$/)) && m === 'POST') return stepAction(env, user, r[1], r[2], body);

  // ייצוא כל נתוני המערכת לקובץ אחד, למשל לקראת מעבר לסביבה אחרת. מנהל האינטגרציה בלבד.
  if (path === '/export' && m === 'GET') {
    if (!manager) return fail(403, 'רק מנהל האינטגרציה מייצא נתונים');
    const out = { exported_at: new Date().toISOString(), tables: {} };
    for (const t of EXPORT_TABLES) out.tables[t] = (await env.DB.prepare(`SELECT * FROM ${t}`).all()).results;
    return json(out);
  }
  // ייבוא לקוחות מקובץ. לקוח ששמו כבר קיים מתעדכן, פרויקט קיים באותו שם מקבל את הנתונים, והשאר נוצרים כלקוחות חדשים.
  if (path === '/leads/import' && m === 'POST') {
    if (!manager) return fail(403, 'רק מנהל האינטגרציה מייבא לקוחות');
    const list = Array.isArray(body.customers) ? body.customers : null;
    if (!list || !list.length || list.length > 500) return fail(400, 'הקובץ לא מכיל רשימת לקוחות תקינה');
    const key = (x) => String(x || '').trim().toLowerCase();
    const leads = (await env.DB.prepare('SELECT * FROM leads').all()).results, projs = (await env.DB.prepare('SELECT id, name FROM projects').all()).results;
    const byName = new Map(leads.map((l) => [key(l.name), l])), linked = new Set(leads.map((l) => l.project_id).filter(Boolean));
    const now = new Date().toISOString(), stmts = [], count = { created: 0, updated: 0, linked: 0 }, seen = new Set();
    for (const c of list) {
      const k = key(c?.name);
      if (!k || seen.has(k)) return fail(400, k ? `הלקוח "${c.name}" מופיע פעמיים בקובץ` : 'לקוח בלי שם בקובץ');
      seen.add(k);
      const cur = byName.get(k) || null, f = leadFields(c, user, cur);
      if (f.error) return fail(400, f.error);
      if (cur) { if (cur.project_id) f.v.state = 'lead'; stmts.push(leadUpdate(env.DB, cur.id, f.v, who(user), now)); count.updated++; continue; }
      const p = projs.find((x) => key(x.name) === k && !linked.has(x.id));
      if (p) { f.v.name = p.name; f.v.state = 'lead'; count.linked++; } else count.created++;
      stmts.push(leadInsert(env.DB, 'l' + crypto.randomUUID().slice(0, 8), p ? p.id : null, f.v, who(user), now));
    }
    await env.DB.batch(stmts);
    return json(count);
  }
  // ליד חדש, או נתונים מסחריים לפרויקט קיים (project_id). מזין: מנהל המכירות או מנהל האינטגרציה.
  if (path === '/leads' && m === 'POST') {
    if (!canEditLead(user)) return fail(403, 'רק מכירות או מנהל האינטגרציה מזינים ליד');
    let pid = null;
    if (body.project_id) {
      const p = await env.DB.prepare('SELECT name FROM projects WHERE id = ?').bind(String(body.project_id)).first();
      if (!p) return fail(404, 'פרויקט לא קיים');
      if (await env.DB.prepare('SELECT 1 FROM leads WHERE project_id = ?').bind(String(body.project_id)).first()) return fail(409, 'לפרויקט הזה כבר יש נתונים מסחריים');
      pid = String(body.project_id); body.name = p.name;
    }
    const f = leadFields(body, user, null);
    if (f.error) return fail(400, f.error);
    const id = 'l' + crypto.randomUUID().slice(0, 8);
    await leadInsert(env.DB, id, pid, f.v, who(user), new Date().toISOString()).run();
    return json({ id });
  }
  if ((r = path.match(/^\/leads\/(\w+)$/))) {
    const lead = await env.DB.prepare('SELECT * FROM leads WHERE id = ?').bind(r[1]).first();
    if (!lead) return fail(404, 'הליד לא נמצא');
    if (m === 'PUT') {
      if (!canEditLead(user)) return fail(403, 'רק מכירות או מנהל האינטגרציה מעדכנים ליד');
      const f = leadFields(body, user, lead);
      if (f.error) return fail(400, f.error);
      if (lead.project_id) f.v.state = 'lead'; // לקוח שכבר באינטגרציה אינו "ירד מהפרק"
      await leadUpdate(env.DB, lead.id, f.v, who(user), new Date().toISOString()).run();
      return json({ ok: true });
    }
    if (m === 'DELETE') {
      if (!manager) return fail(403, 'רק מנהל האינטגרציה מוחק ליד');
      await env.DB.prepare('DELETE FROM leads WHERE id = ?').bind(lead.id).run();
      return json({ ok: true });
    }
  }
  // "הפך לאינטגרציה": נפתח פרויקט על שם הליד, והשעון של האינטגרציה מתחיל מתאריך הפתיחה. מנהל האינטגרציה בלבד.
  if ((r = path.match(/^\/leads\/(\w+)\/convert$/)) && m === 'POST') {
    if (!manager) return fail(403, 'רק מנהל האינטגרציה פותח אינטגרציה');
    const lead = await env.DB.prepare('SELECT * FROM leads WHERE id = ?').bind(r[1]).first();
    if (!lead) return fail(404, 'הליד לא נמצא');
    if (lead.project_id) return fail(409, 'הליד כבר הפך לאינטגרציה');
    if (!isDate(body.start)) return fail(400, 'חסר תאריך פתיחה');
    const id = 'p' + crypto.randomUUID().slice(0, 8), now = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare('INSERT INTO projects (id, name, start, created_by, created_at) VALUES (?,?,?,?,?)').bind(id, lead.name, body.start, who(user), now),
      env.DB.prepare(`UPDATE leads SET project_id = ?, state = 'lead', updated_by = ?, updated_at = ? WHERE id = ?`).bind(id, who(user), now, lead.id),
      logStmt(env.DB, id, 'projlog', `הליד הפך לאינטגרציה. הפרויקט נפתח על ידי ${who(user)}`, 'project', user),
    ]);
    return json({ id });
  }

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
  if ((r = path.match(/^\/projects\/([\w-]+)\/undo$/)) && m === 'POST') {
    if (user.role === 'viewer') return fail(403, 'אין הרשאת כתיבה');
    return undo(env, user, r[1]);
  }

  if ((r = path.match(/^\/templates\/(\w+)$/))) {
    if (!manager) return fail(403, 'רק מנהל האינטגרציה עורך תבניות מייל');
    if (!def(r[1])) return fail(404, 'שלב לא קיים');
    if (m === 'DELETE') { await env.DB.prepare('DELETE FROM templates WHERE step_id = ?').bind(r[1]).run(); return json({ ok: true }); }
    if (m === 'PUT') {
      const subject = String(body.subject || '').trim(), text = String(body.body || '').trim();
      const ids = []; // תבנית מייל היא טקסט בלבד. צירוף קבצים הוסר לבקשת אביחי (12.11.2026).
      if (!subject || subject.length > 200 || !text || text.length > 20000) return fail(400, 'חסר נושא או נוסח, או שהם ארוכים מדי');
      await env.DB.prepare(`INSERT INTO templates (step_id, subject, body, file_ids, by, at) VALUES (?,?,?,?,?,?)
        ON CONFLICT (step_id) DO UPDATE SET subject = excluded.subject, body = excluded.body, file_ids = excluded.file_ids, by = excluded.by, at = excluded.at`)
        .bind(r[1], subject, text, JSON.stringify(ids), who(user), new Date().toISOString()).run();
      return json({ ok: true });
    }
  }

  // משוב על המערכת: כל משתמש שולח, רק בעל המערכת רואה.
  if (path === '/feedback' && m === 'POST') {
    const t = String(body.text || '').trim();
    if (!t || t.length > 2000) return fail(400, 'משוב ריק או ארוך מדי');
    await env.DB.prepare('INSERT INTO feedback (email, name, body, tab, text, at) VALUES (?,?,?,?,?,?)').bind(user.email, user.name, user.body, String(body.tab || '').slice(0, 20), t, new Date().toISOString()).run();
    return json({ ok: true });
  }
  if ((r = path.match(/^\/feedback\/(\d+)$/))) {
    if (!env.ADMIN_EMAIL || user.email !== env.ADMIN_EMAIL.toLowerCase()) return fail(403, 'אין הרשאה');
    if (m === 'POST') await env.DB.prepare('UPDATE feedback SET done = ? WHERE id = ?').bind(body.done ? 1 : 0, Number(r[1])).run();
    if (m === 'DELETE') await env.DB.prepare('DELETE FROM feedback WHERE id = ?').bind(Number(r[1])).run();
    return json({ ok: true });
  }

  // התכנון המקורי של השלבים, לכל הפרויקטים. מנהל המערכת בלבד. שומרים רק מה ששונה מברירת המחדל.
  if (path === '/plan' && m === 'PUT') {
    if (!user.owner) return fail(403, 'רק מנהל המערכת משנה את התכנון המקורי');
    const out = {};
    for (const [id, v] of Object.entries(body.items || {})) {
      const d = defaultPlan(id);
      if (!d) return fail(400, 'שלב לא מוכר');
      const x = { min: v?.min, max: v?.max ?? null };
      if (!validPlan(x)) return fail(400, `תכנון לא תקין ב"${def(id).name}": המקסימום לא יכול להיות קטן מהמינימום`);
      if (x.min !== d.min || x.max !== d.max) out[id] = x;
    }
    await env.DB.prepare(`INSERT INTO settings (key, value) VALUES ('plan', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`).bind(JSON.stringify(out)).run();
    return json({ plan: out });
  }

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
    if (e === user.email) return fail(400, 'את המשתמש שלך אי אפשר לשנות מכאן');
    const name = String(body.name || '').trim() || null, now = new Date().toISOString();
    // רק מנהל המערכת מוסיף ומשנה משתמשים ישירות, ורק הוא מגדיר מנהלי אינטגרציה.
    if (user.owner) {
      await env.DB.prepare(`INSERT INTO users (email, name, body, role, created_at, pending) VALUES (?,?,?,?,?,0)
        ON CONFLICT (email) DO UPDATE SET name = excluded.name, body = excluded.body, role = excluded.role, pending = 0`)
        .bind(e, name, body.body, body.role, now).run();
      return json({ ok: true });
    }
    // מנהל אינטגרציה: רק בקשה להוספת חבר צוות או צופה. המשתמש לא נכנס עד שמנהל המערכת מאשר.
    if (body.role === 'manager') return fail(403, 'מנהלי אינטגרציה מוגדרים רק על ידי מנהל המערכת. שלחו אליו בקשה במייל');
    const existing = await env.DB.prepare('SELECT pending FROM users WHERE email = ?').bind(e).first();
    if (existing && !existing.pending) return fail(409, 'המשתמש כבר רשום. שינוי בגוף או בתפקיד שלו נעשה רק על ידי מנהל המערכת');
    await env.DB.prepare(`INSERT INTO users (email, name, body, role, created_at, pending, requested_by) VALUES (?,?,?,?,?,1,?)
      ON CONFLICT (email) DO UPDATE SET name = excluded.name, body = excluded.body, role = excluded.role, requested_by = excluded.requested_by`)
      .bind(e, name, body.body, body.role, now, who(user)).run();
    return json({ ok: true, pending: true });
  }
  if (path === '/users/approve' && m === 'POST') {
    if (!user.owner) return fail(403, 'רק מנהל המערכת מאשר משתמשים');
    await env.DB.prepare('UPDATE users SET pending = 0 WHERE email = ?').bind(String(body.email || '').toLowerCase()).run();
    return json({ ok: true });
  }
  if ((r = path.match(/^\/users\/(.+)$/)) && m === 'DELETE') {
    if (!manager) return fail(403, 'רק מנהל האינטגרציה מנהל משתמשים');
    const e = decodeURIComponent(r[1]).toLowerCase();
    if (e === user.email) return fail(400, 'אי אפשר להסיר את עצמך');
    // מנהל אינטגרציה יכול רק לבטל בקשה שעוד לא אושרה. הסרת משתמש פעיל: מנהל המערכת בלבד.
    if (!user.owner) {
      const row = await env.DB.prepare('SELECT pending FROM users WHERE email = ?').bind(e).first();
      if (row && !row.pending) return fail(403, 'הסרת משתמש פעיל נעשית רק על ידי מנהל המערכת');
    }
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
