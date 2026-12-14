// בדיקת שקילות: אותו תרחיש מול שרת רץ, ותמליל דטרמיניסטי של כל התשובות.
// מריצים מול הקוד הישן ומול הקוד החדש, ומשווים את שני התמלילים (diff). הם צריכים להיות זהים.
//
// שימוש:
//   node test/parity.mjs --spawn <תיקיית הפרויקט> [--port 8800] > out.txt
//       מפעיל בעצמו חמישה תהליכי `wrangler dev` מהתיקייה, אחד לכל משתמש (DEV_EMAIL שונה), על מסד D1 מקומי ריק
//       בתיקייה זמנית משותפת, מריץ את התרחיש ועוצר אותם. מנהל המערכת: owner@parity.test.
//   node test/parity.mjs owner=<url> mgr=<url> mem=<url> sales=<url> viewer=<url> > out.txt
//       מול שרתים שכבר רצים. כל אחד צריך DEV_EMAIL של המשתמש שלו (EMAILS למטה), ADMIN_EMAIL=owner@parity.test ומסד משותף וריק.
//
// נרמול: חותמות זמן, מזהי פרויקטים ולידים (לפי סדר ההופעה) והתאריך של היום מוחלפים בסימנים קבועים.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const EMAILS = { owner: 'owner@parity.test', mgr: 'mgr@parity.test', mem: 'mem@parity.test', sales: 'sales@parity.test', viewer: 'viewer@parity.test' };
const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- הפעלת השרתים ----
const procs = [];
async function spawnAll(dir, port0) {
  const bin = join(dirname(fileURLToPath(import.meta.url)), '..', 'node_modules', '.bin', 'wrangler');
  const db = mkdtempSync(join(tmpdir(), 'parity-db-'));
  const urls = {};
  let i = 0;
  for (const [who, email] of Object.entries(EMAILS)) {
    const port = port0 + i, insp = port0 + 100 + i; i++;
    const p = spawn(bin, ['dev', '--ip', '127.0.0.1', '--port', String(port), '--inspector-port', String(insp), '--persist-to', db, '--var', 'DEV_EMAIL:' + email, '--var', 'ADMIN_EMAIL:' + EMAILS.owner, '--show-interactive-dev-session=false'], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' } });
    procs.push(p);
    let out = '';
    p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d));
    for (let t = 0; t < 120 && !/Ready on/.test(out); t++) await sleep(500);
    if (!/Ready on/.test(out)) throw new Error(`wrangler ${who} לא עלה:\n${out}`);
    urls[who] = `http://127.0.0.1:${port}`;
    // השרת הראשון יוצר את המסד. מחכים שיסיים לפני שהבאים נפתחים עליו.
    if (who === 'owner') await fetch(urls.owner + '/api/me').catch(() => {});
  }
  return { urls, cleanup: () => { for (const p of procs) p.kill('SIGTERM'); try { rmSync(db, { recursive: true, force: true }); } catch {} } };
}

// ---- נרמול ----
const todayIL = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date());
const todayHe = `${todayIL.slice(8, 10)}.${todayIL.slice(5, 7)}.${todayIL.slice(0, 4)}`;
const ids = new Map();
const idOf = (raw, pfx) => { if (!ids.has(raw)) ids.set(raw, `${pfx}#${[...ids.keys()].filter((k) => k[0] === raw[0]).length + 1}`); return ids.get(raw); };
const norm = (s) => s
  .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g, '<TS>')
  .replace(/\bp[0-9a-f]{8}\b/g, (x) => idOf(x, 'P'))
  .replace(/\bl[0-9a-f]{8}\b/g, (x) => idOf(x, 'L'))
  .replaceAll(todayIL, '<TODAY>').replaceAll(todayHe, '<TODAY>');
const real = (s) => { for (const [k, v] of ids) s = s.replaceAll(v, k); return s; };

// ---- בקשות ----
let U;
const lines = [];
async function req(who, method, path, body, headers = {}) {
  await sleep(4); // שתי כתיבות לא באותה אלפית שנייה: סדר לפי זמן יצירה צריך להיות חד משמעי
  const p = real(path);
  const h = { ...headers };
  let payload;
  if (body instanceof Uint8Array) payload = body;
  else if (body !== undefined) { h['content-type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(U[who] + '/api' + p, { method, headers: h, body: payload });
  const ct = r.headers.get('content-type') || '';
  let out;
  if (ct.includes('json')) { const t = await r.text(); try { out = JSON.stringify(JSON.parse(t)); } catch { out = t; } }
  else { const b = new Uint8Array(await r.arrayBuffer()); out = `[binary ${ct} | ${r.headers.get('content-disposition')} | ${Buffer.from(b).toString('hex')}]`; }
  lines.push(norm(`### ${who} ${method} ${path}${body !== undefined && !(body instanceof Uint8Array) ? ' ' + JSON.stringify(body) : ''}`), norm(`${r.status} ${out}`));
  try { return { status: r.status, body: JSON.parse(out) }; } catch { return { status: r.status, body: out }; }
}
const enc = (s) => encodeURIComponent(s);
const upload = (who, pid, sid, name, bytes, extra = {}) => req(who, 'POST', `/projects/${pid}/steps/${sid}/files`, new Uint8Array(bytes), { 'X-File-Name': enc(name), 'content-type': 'application/octet-stream', ...extra });
const step = (who, pid, sid, body, h) => req(who, 'POST', `/projects/${pid}/steps/${sid}`, body, h);
const pidOf = (r) => norm(r.body.id);

async function scenario() {
  // כניסה וזהות
  await req('viewer', 'GET', '/me');
  await req('viewer', 'GET', '/bootstrap');
  await req('owner', 'GET', '/me');
  await req('owner', 'GET', '/me');
  await req('owner', 'GET', '/bootstrap');
  // משתמשים
  await req('owner', 'POST', '/users', { email: EMAILS.mgr, name: 'מנהלת שנייה', body: 'צוות היבוא', role: 'manager' });
  await req('owner', 'POST', '/users', { email: EMAILS.sales, name: 'איש מכירות', body: 'מכירות', role: 'member' });
  await req('owner', 'POST', '/users', { email: 'bad', body: 'שליחים', role: 'member' });
  await req('owner', 'POST', '/users', { email: EMAILS.owner, body: 'שליחים', role: 'member' });
  await req('mgr', 'POST', '/users', { email: EMAILS.mem, name: 'חבר שליחים', body: 'שליחים', role: 'member' });
  await req('mgr', 'POST', '/users', { email: 'x2@parity.test', name: 'מנהל נוסף', body: 'צוות היבוא', role: 'manager' });
  await req('mgr', 'POST', '/users', { email: EMAILS.sales, body: 'מכירות', role: 'viewer' });
  await req('mem', 'GET', '/me');
  await req('mem', 'GET', '/bootstrap');
  await req('mgr', 'POST', '/users/approve', { email: EMAILS.mem });
  await req('mgr', 'DELETE', '/users/' + enc(EMAILS.sales));
  await req('owner', 'GET', '/bootstrap');
  await req('owner', 'POST', '/users/approve', { email: EMAILS.mem });
  await req('mem', 'GET', '/me');
  await req('owner', 'POST', '/users', { email: EMAILS.viewer, name: 'צופה', body: 'הנהלה', role: 'viewer' });
  await req('owner', 'POST', '/users', { email: 'z1@parity.test', name: 'שליח שני', body: 'שליחים', role: 'member' });
  await req('owner', 'POST', '/users', { email: 'z2@parity.test', name: 'שליח שלישי', body: 'שליחים', role: 'member' });
  await req('owner', 'POST', '/users', { email: 'a0@parity.test', name: 'כספים', body: 'כספים', role: 'member' });
  await req('mgr', 'POST', '/users', { email: 'z3@parity.test', name: 'ממתין', body: 'שליחים', role: 'member' });
  await req('mgr', 'DELETE', '/users/' + enc('z3@parity.test'));
  await req('mgr', 'GET', '/bootstrap');
  await req('mem', 'POST', '/me/guide', { done: true });
  await req('mem', 'GET', '/me');

  // פרויקט ומסלול הכדור
  await req('mem', 'POST', '/projects', { name: 'אסור', start: '2026-10-01' });
  await req('mgr', 'POST', '/projects', { name: '', start: '2026-10-01' });
  const p1 = pidOf(await req('mgr', 'POST', '/projects', { name: 'פרויקט א', start: '2026-10-01' }));
  await req('mgr', 'POST', '/projects', { name: 'נמחק', start: '2026-10-01', }, { Origin: 'https://evil.example' });
  await step('mgr', p1, 'a2', { action: 'start', date: '2026-10-01' });
  await step('mem', p1, 'a2', { action: 'finish' });
  await step('mem', p1, 'a2', { action: 'pass', date: '2026-10-04' });
  await step('mem', p1, 'a2', { action: 'pass' });
  await step('mem', p1, 'a2', { action: 'finish' });
  await step('mgr', p1, 'a2', { action: 'finish', date: '2026-10-05' });
  await step('mem', p1, 'a1', { action: 'start' });
  await step('mgr', p1, 'a1', { action: 'start', date: '2099-01-01' });
  await step('mgr', p1, 'a1', { action: 'start', date: 'nope' });
  await step('mgr', p1, 'b1', { action: 'start' });
  await step('mgr', p1, 'a1', { action: 'start', date: '2026-10-02' });
  await step('mgr', p1, 'a1', { action: 'finish', date: '2026-10-01' });
  await step('mgr', p1, 'a1', { action: 'finish', date: '2026-10-02' });
  await step('mgr', p1, 'a3', { action: 'finish', date: '2026-10-06' });
  await step('mgr', p1, 'g1', { action: 'approve' });
  await step('mgr', p1, 'g1', { action: 'start' });
  await step('mgr', p1, 'b1', { action: 'approve' });
  await step('mgr', p1, 'b1', { action: 'start', date: '2026-10-07' });
  await step('mgr', p1, 'b1', { action: 'pass' });
  await step('mgr', p1, 'b1', { action: 'finish', date: '2026-10-09' });
  await step('mem', p1, 'b4', { action: 'start', date: '2026-10-11' });
  await step('mem', p1, 'b4', { action: 'finish', date: '2026-10-12' });
  for (const s of ['b2', 'b3', 'b5', 'b6']) await step('mgr', p1, s, { action: 'finish', date: '2026-10-13' });
  await step('mem', p1, 'g1', { action: 'approve' });
  await step('mgr', p1, 'g1', { action: 'approve', date: '2026-10-14' });
  await step('mgr', p1, 'g1', { action: 'approve' });
  await step('mgr', p1, 'c0', { action: 'start', date: '2026-10-15' });
  await step('mem', p1, 'c0', { action: 'still' });
  await step('mgr', p1, 'c0', { action: 'still' });
  await step('mgr', p1, 'c0', { action: 'exp', days: 200 });
  await step('mgr', p1, 'c0', { action: 'exp', days: 6 });
  await step('mgr', p1, 'c0', { action: 'exp', days: '' });
  await step('mgr', p1, 'c0', { action: 'ball', to: 'גוף מומצא' });
  await step('mgr', p1, 'c0', { action: 'ball', to: 'לקוח' });
  await step('mgr', p1, 'c0', { action: 'ball', to: 'שליחים' });
  await step('mem', p1, 'c0', { action: 'finish' });
  await step('mgr', p1, 'c0', { action: 'ball', to: 'לקוח' });
  await step('mgr', p1, 'g1', { action: 'unapprove' });
  await step('mgr', p1, 'a1', { action: 'reset' });
  await step('mgr', p1, 'c3', { action: 'plan', min: 3, max: 1 });
  await step('mgr', p1, 'c3', { action: 'plan', min: 2, max: 4, start: '2026-11-20' });
  await step('mem', p1, 'c3', { action: 'plan', min: 2, max: 4 });
  await step('mgr', p1, 'g2', { action: 'plan', min: 2 });
  await step('mgr', p1, 'c3', { action: 'plan', min: null, max: null, start: null });
  await step('mgr', p1, 'zz', { action: 'start' });
  await step('mgr', p1, 'c0', { action: 'fly' });
  await step('mgr', 'pnothere', 'a1', { action: 'start' });
  await step('mgr', p1, 'p1', { action: 'start', date: '2026-09-20' });
  await step('mem', p1, 'p2', { action: 'start', date: '2026-09-01' });
  await step('mgr', p1, 'p2', { action: 'finish', date: '2026-09-10' });
  // פעולה בשם גוף אחר (מנהל המערכת)
  await step('owner', p1, 'p3', { action: 'start', date: '2026-10-20' }, { 'X-Act-As': enc(JSON.stringify({ role: 'member', body: 'כספים' })) });
  await step('owner', p1, 'p4', { action: 'start' }, { 'X-Act-As': enc(JSON.stringify({ role: 'member', body: 'שליחים' })) });
  await step('owner', p1, 'p4', { action: 'start' }, { 'X-Act-As': 'garbage%' });
  await req('owner', 'GET', `/projects/${p1}`, undefined, { 'X-Act-As': enc(JSON.stringify({ role: 'viewer', body: 'הנהלה' })) });
  await req('owner', 'GET', '/bootstrap', undefined, { 'X-Act-As': enc(JSON.stringify({ role: 'member', body: 'שליחים' })) });

  // ביטול
  await req('mgr', 'GET', `/projects/${p1}`);
  await req('mgr', 'POST', `/projects/${p1}/undo`, {});
  await req('mgr', 'POST', `/projects/${p1}/undo`, {});
  await req('mem', 'POST', `/projects/${p1}/undo`, {});
  await req('mem', 'POST', `/projects/${p1}/undo`, {});
  await req('viewer', 'POST', `/projects/${p1}/undo`, {});
  await step('mgr', p1, 'p5', { action: 'start' });
  await step('owner', p1, 'p5', { action: 'finish' });
  await req('mgr', 'POST', `/projects/${p1}/undo`, {});
  await req('mgr', 'GET', `/projects/${p1}`);

  // יומן
  await req('mem', 'POST', `/projects/${p1}/log`, { ref: 'a2', t: 'הערה מהשטח' });
  await req('mem', 'POST', `/projects/${p1}/log`, { ref: 'c0', t: 'נשלחה תזכורת', kind: 'reminder' });
  await req('mem', 'POST', `/projects/${p1}/log`, { ref: 'nope', t: 'x' });
  await req('mem', 'POST', `/projects/${p1}/log`, { ref: 'projlog', t: '   ' });
  await req('viewer', 'POST', `/projects/${p1}/log`, { ref: 'projlog', t: 'x' });
  await req('mgr', 'POST', `/projects/pmissing0/log`, { ref: 'projlog', t: 'x' });

  // הזנה בדיעבד
  const p2 = pidOf(await req('mgr', 'POST', '/projects', { name: 'פרויקט ב', start: '2026-11-01' }));
  await req('mgr', 'POST', `/projects/${p2}/retro`, { items: [] });
  await req('mgr', 'POST', `/projects/${p2}/retro`, { items: [{ id: 'b1', status: 'done', start: '2026-10-01', end: '2026-10-02' }] });
  await req('mgr', 'POST', `/projects/${p2}/retro`, { items: [{ id: 'a1', status: 'doing' }] });
  await req('mgr', 'POST', `/projects/${p2}/retro`, { items: [{ id: 'a1', status: 'done', start: '2026-10-05', end: '2026-10-01' }] });
  await req('mgr', 'POST', `/projects/${p2}/retro`, { items: [{ id: 'g1', approved_at: '2099-01-01' }] });
  await req('mem', 'POST', `/projects/${p2}/retro`, { items: [{ id: 'a1', status: 'done', start: '2026-10-01', end: '2026-10-01' }] });
  await req('mgr', 'POST', `/projects/${p2}/retro`, { items: [
    { id: 'a1', status: 'done', start: '2026-10-20', end: '2026-10-21' }, { id: 'a2', status: 'done', start: null, end: '2026-10-22' },
    { id: 'a3', status: 'done', start: '2026-10-19', end: '2026-10-23' }, { id: 'b1', status: 'doing', start: '2026-10-26' }, { id: 'p1', status: 'done', start: '2026-10-01', end: '2026-10-02' },
  ] });
  await req('mgr', 'GET', `/projects/${p2}`);
  await req('mgr', 'POST', `/projects/${p2}/undo`, {});
  await req('mgr', 'GET', `/projects/${p2}`);

  // קבצים
  await upload('mgr', p1, 'a2', 'חוזה.txt', [104, 105]);
  await upload('mgr', p1, 'a2', 'טופס.xlsx', [1, 2, 3], { 'X-Return-Body': enc('שליחים') });
  await upload('mgr', p1, 'a2', 'x.xlsx', [1], { 'X-Return-Body': enc('גוף מומצא') });
  await upload('mem', p1, 'a2', 'אסור.txt', [1]);
  await upload('mgr', p1, 'a2', 'script.exe', [1]);
  await upload('mgr', p1, 'a2', 'ריק.txt', []);
  await upload('mgr', p1, 'zz', 'a.txt', [1]);
  await upload('mgr', 'pnothere', 'a2', 'a.txt', [1]);
  await upload('mem', p1, 'a2', 'מלא.xlsx', [9, 9], { 'X-Reply-To': '2' });
  await upload('mem', p1, 'a2', 'שוב.xlsx', [9], { 'X-Reply-To': '1' });
  await upload('sales', p1, 'a2', 'm.xlsx', [9], { 'X-Reply-To': '2' });
  await upload('mgr', p1, 'projlog', 'כללי.pdf', [37, 80]);
  await upload('mgr', '_library', 'library', 'נוהל.docx', [80, 75]);
  await upload('mgr', '_library', 'library', 'א-נוהל.docx', [80]);
  await upload('mgr', '_library', 'a1', 'a.docx', [80]);
  await upload('mgr', '_library', 'library', 'x.docx', [80], { 'X-Return-Body': enc('שליחים') });
  await upload('mgr', p1, 'b1', 'b.csv', [1, 2], { 'X-Return-Body': enc('סחר מקוון') });
  await req('mem', 'GET', '/files/1');
  await req('mem', 'GET', '/files/3');
  await req('mem', 'GET', '/files/999');
  await req('mem', 'GET', '/bootstrap');
  await req('mgr', 'GET', `/projects/${p1}`);
  await req('mem', 'DELETE', '/files/2');
  await req('mgr', 'DELETE', '/files/999');
  await req('mgr', 'DELETE', '/files/2');
  await req('mgr', 'DELETE', '/files/5');
  await req('mgr', 'GET', '/files/3');
  await req('mgr', 'GET', '/bootstrap');

  // לקוחות
  const ms = [{ status: 'done', owner: 'א' }, { status: 'wait_cust', due: '2026-12-31', blocker: 'מחכים' }, { status: 'done' }, { status: 'done' }];
  await req('mem', 'POST', '/leads', { name: 'ליד' });
  await req('sales', 'POST', '/leads', { name: '' });
  await req('sales', 'POST', '/leads', { name: 'ליד', volm_min: '1,000' });
  await req('sales', 'POST', '/leads', { name: 'ליד', volm_min: 10, volm_max: 5 });
  await req('sales', 'POST', '/leads', { name: 'ליד', go_live: '2026-13-01' });
  const l1 = norm((await req('sales', 'POST', '/leads', { name: 'לקוח מכירות', vol_text: 'כמה אלפים', volm_min: 1000, volm_max: 3000, revenue: 50000, mix: 'PUDO', ms, live_at: '2026-10-01', next_step: 'פגישה' })).body.id);
  const l2 = norm((await req('mgr', 'POST', '/leads', { name: 'לקוח מנהל', ms, live_at: '2026-10-01', mix: 'לא קיים' })).body.id);
  await req('sales', 'PUT', `/leads/${l1}`, { name: 'לקוח מכירות', ms: [{ status: 'done', owner: 'א' }, { status: 'done' }, { status: 'done' }, { status: 'done' }], state: 'dropped' });
  await req('mem', 'PUT', `/leads/${l1}`, { name: 'x' });
  await req('mgr', 'PUT', `/leads/${l2}`, { name: 'לקוח מנהל', ms: [{ status: 'done' }, { status: 'done' }, { status: 'wait_third', action: 'לחכות' }, { status: 'todo' }] });
  await req('mgr', 'PUT', '/leads/lnothere1', { name: 'x' });
  await req('sales', 'POST', '/leads', { project_id: p1, revenue: 7 });
  await req('sales', 'POST', '/leads', { project_id: p1 });
  await req('sales', 'POST', '/leads', { project_id: 'pnothere' });
  await req('sales', 'GET', '/bootstrap');
  await req('viewer', 'GET', '/bootstrap');
  await req('mem', 'GET', '/bootstrap');
  await req('sales', 'POST', `/leads/${l2}/convert`, { start: '2026-12-01' });
  await req('mgr', 'POST', `/leads/${l2}/convert`, {});
  const p3 = pidOf(await req('mgr', 'POST', `/leads/${l2}/convert`, { start: '2026-12-01' }));
  await req('mgr', 'POST', `/leads/${l2}/convert`, { start: '2026-12-01' });
  await req('mgr', 'PUT', `/leads/${l2}`, { name: 'לקוח מנהל', state: 'dropped' });
  await req('mgr', 'POST', '/projects', { name: 'פרויקט ג', start: '2026-11-15' });
  await req('mgr', 'POST', '/leads/import', { customers: [] });
  await req('mgr', 'POST', '/leads/import', { customers: [{ name: 'כפול' }, { name: ' כפול ' }] });
  await req('mgr', 'POST', '/leads/import', { customers: [{ name: '' }] });
  await req('mgr', 'POST', '/leads/import', { customers: [{ name: 'טוב' }, { name: 'רע', revenue: -1 }] });
  await req('sales', 'POST', '/leads/import', { customers: [{ name: 'x' }] });
  await req('mgr', 'POST', '/leads/import', { customers: [
    { name: 'חדש 1', volm_max: 100 }, { name: 'לקוח מכירות', revenue: 9, ms: [{ status: 'doing' }] }, { name: 'פרויקט ג', mix: 'משולב' }, { name: 'חדש 2', state: 'dropped' }, { name: 'לקוח מנהל', state: 'dropped' },
  ] });
  await req('mgr', 'GET', '/bootstrap');
  await req('mgr', 'GET', '/leads/import');
  await req('mem', 'DELETE', `/projects/${p3}`);
  await req('mgr', 'DELETE', `/projects/${p3}`);
  await req('mgr', 'DELETE', `/leads/${l1}`);
  await req('sales', 'DELETE', `/leads/${l2}`);
  await req('mgr', 'GET', '/bootstrap');

  // תבניות, משוב, תכנון, חגים
  await req('mgr', 'PUT', '/templates/a1', { subject: 'נושא', body: 'שלום {פרויקט}' });
  await req('mgr', 'PUT', '/templates/a1', { subject: 'נושא 2', body: 'נוסח 2' });
  await req('mgr', 'PUT', '/templates/b1', { subject: '', body: 'x' });
  await req('mgr', 'PUT', '/templates/zz', { subject: 'a', body: 'b' });
  await req('mem', 'PUT', '/templates/a1', { subject: 'a', body: 'b' });
  await req('mgr', 'PUT', '/templates/a3', { subject: 'שלישי', body: 'x' });
  await req('mgr', 'DELETE', '/templates/a3');
  await req('mgr', 'GET', '/templates/a1');
  await req('mem', 'POST', '/feedback', { text: 'משהו לא עובד', tab: 'home-tab-very-long-name-here' });
  await req('mem', 'POST', '/feedback', { text: '' });
  await req('mgr', 'POST', '/feedback', { text: 'עוד משוב' });
  await req('mgr', 'POST', '/feedback/1', { done: true });
  await req('owner', 'POST', '/feedback/1', { done: true });
  await req('owner', 'GET', '/bootstrap');
  await req('owner', 'DELETE', '/feedback/2');
  await req('owner', 'PUT', '/feedback/1');
  await req('mgr', 'PUT', '/plan', { items: { a1: { min: 2, max: 3 } } });
  await req('owner', 'PUT', '/plan', { items: { a1: { min: 3, max: 2 } } });
  await req('owner', 'PUT', '/plan', { items: { zz: { min: 1, max: 1 } } });
  await req('owner', 'PUT', '/plan', { items: { a1: { min: 2, max: 3 }, a2: { min: 2, max: 2 }, e1: { min: 2, max: null } } });
  await req('mem', 'GET', `/projects/${p1}`);
  await req('owner', 'PUT', '/plan', { items: {} });
  await req('mem', 'PUT', '/holidays', { holidays: ['2026-10-05'] });
  await req('mgr', 'PUT', '/holidays', { holidays: ['2026-10-05', 'x', '2026-09-23', '2026-10-05'] });
  await req('mgr', 'GET', `/projects/${p1}`);

  // ייצוא, מחיקות, נתיבים לא קיימים
  await req('mem', 'GET', '/export');
  await req('mgr', 'GET', '/export');
  await req('mgr', 'DELETE', '/users/' + enc(EMAILS.mem));
  await req('mgr', 'DELETE', '/users/' + enc(EMAILS.mgr));
  await req('owner', 'DELETE', '/users/' + enc('Z1@parity.test'));
  await req('mgr', 'GET', '/nothing');
  await req('mgr', 'POST', '/projects/' + p1);
  await req('mgr', 'DELETE', '/projects/' + p2);
  for (const who of Object.keys(EMAILS)) await req(who, 'GET', '/bootstrap');
  for (const who of Object.keys(EMAILS)) await req(who, 'GET', `/projects/${p1}`);
}

const main = async () => {
  let cleanup = () => {};
  if (opt('--spawn')) ({ urls: U, cleanup } = await spawnAll(opt('--spawn'), Number(opt('--port') || 8800)));
  else U = Object.fromEntries(args.map((a) => a.split('=')));
  try { await scenario(); } finally { cleanup(); }
  process.stdout.write(lines.join('\n') + '\n');
};
main().catch((e) => { for (const p of procs) p.kill('SIGTERM'); console.error(e); process.exit(1); });
