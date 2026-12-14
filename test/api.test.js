// תרחישים מלאים דרך handle של הלוגיקה, על אחסון בזיכרון. בלי רשת.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApi } from '../public/core/api.js';
import { memoryStore, memoryFiles } from '../public/core/memory-store.js';
import { cachedStore, storeError } from '../public/core/store.js';
import { BODIES } from '../public/shared/model.js';

const TODAY = '2026-12-14';
const OWNER = 'owner@post.test', MGR = 'mgr@post.test';
// שעון קבוע: היום תמיד TODAY, וכל קריאה לשעה מתקדמת באלפית שנייה, כדי שהסדר יהיה חד משמעי.
function fixedClock() {
  let t = Date.parse(TODAY + 'T08:00:00.000Z'), n = 0;
  return { now: () => new Date(t++).toISOString(), today: () => TODAY, uuid: () => `${(++n).toString(16).padStart(8, '0')}-0000-4000-8000-000000000000` };
}
function setup({ mode = 'cloudflare', store = memoryStore() } = {}) {
  const files = memoryFiles(store);
  const api = createApi({ store, files, clock: fixedClock(), config: mode === 'copilot' ? { mode, managerEmail: MGR } : { mode, adminEmail: OWNER } });
  const as = (email, extra = {}) => ({
    get: (path) => api.handle({ email, method: 'GET', path, ...extra }),
    post: (path, body = {}) => api.handle({ email, method: 'POST', path, body, ...extra }),
    put: (path, body = {}) => api.handle({ email, method: 'PUT', path, body, ...extra }),
    del: (path) => api.handle({ email, method: 'DELETE', path, ...extra }),
    upload: (pid, sid, name, bytes, more = {}) => api.handle({ email, method: 'POST', path: `/projects/${pid}/steps/${sid}/files`, upload: { fileName: encodeURIComponent(name), bytes: new Uint8Array(bytes), ...more }, ...extra }),
  });
  return { api, store, files, as };
}
const ok = (r) => { assert.ok(r.status < 300, `ציפיתי להצלחה וקיבלתי ${r.status}: ${JSON.stringify(r.body)}`); return r.body; };
const err = (r, status, msg) => { assert.equal(r.status, status, JSON.stringify(r.body)); if (msg) assert.equal(r.body.error, msg); };

// מערכת עם מנהל מערכת, מנהלת אינטגרציה, וחברי צוות מכמה גופים.
async function world() {
  const w = setup();
  const owner = w.as(OWNER);
  ok(await owner.get('/me'));
  const add = async (email, body, role = 'member', name = null) => ok(await owner.post('/users', { email, body, role, name }));
  await add(MGR, 'צוות היבוא', 'manager', 'מנהלת');
  await add('import@post.test', 'צוות היבוא', 'member', 'יבוא');
  await add('couriers@post.test', 'שליחים', 'member', 'שליחים');
  await add('online@post.test', 'סחר מקוון', 'member', 'סחר');
  await add('tevel@post.test', 'תבל', 'member', 'תבל');
  await add('sales@post.test', 'מכירות', 'member', 'מכירות');
  await add('boss@post.test', 'הנהלה', 'viewer', 'הנהלה');
  const mgr = w.as(MGR);
  const pid = ok(await mgr.post('/projects', { name: 'פרויקט בדיקה', start: '2026-10-01' })).id;
  return { ...w, owner, mgr, pid, imp: w.as('import@post.test'), cour: w.as('couriers@post.test'), online: w.as('online@post.test'), tevel: w.as('tevel@post.test'), sales: w.as('sales@post.test'), boss: w.as('boss@post.test') };
}
const steps = async (u, pid) => ok(await u.get('/projects/' + pid)).steps;

test('משתמש ראשון: מנהל המערכת נוצר בכניסה הראשונה, וכל השאר לא נכנסים', async () => {
  const { as, store } = setup();
  err(await as(null).get('/bootstrap'), 401, 'נדרשת כניסה');
  const me = ok(await as(OWNER).get('/me'));
  assert.deepEqual(Object.keys(me.user), ['email', 'name', 'body', 'role', 'created_at', 'owner']);
  assert.equal(me.user.body, 'מנהל מערכת');
  const b = ok(await as(OWNER).get('/bootstrap'));
  assert.deepEqual(Object.keys(b), ['user', 'projects', 'leads', 'allSteps', 'pending', 'mgmt', 'users', 'library', 'templates', 'contacts', 'feedback', 'adminEmail', 'plan', 'sysadmin', 'holidays', 'today']);
  assert.equal(b.sysadmin, true); assert.equal(b.today, TODAY); assert.equal(b.adminEmail, OWNER); assert.deepEqual(b.feedback, []);
  assert.equal((await store.list('users')).length, 1);
  err(await as('x@post.test').get('/bootstrap'), 403, 'הכתובת שלך לא רשומה במערכת. פנה למנהל האינטגרציה');
  assert.deepEqual(ok(await as('x@post.test').get('/me')), { email: 'x@post.test', user: null, waiting: false });
  err(await as(OWNER, { foreign: true }).post('/projects', { name: 'x', start: '2026-10-01' }), 403, 'מקור לא מורשה');
});

test('פתיחת פרויקט, ומסלול הכדור: התחלה, העברה וסגירה', async () => {
  const { mgr, cour, imp, pid, tevel } = await world();
  err(await cour.post('/projects', { name: 'x', start: '2026-10-01' }), 403, 'רק מנהל האינטגרציה פותח פרויקט');
  err(await mgr.post('/projects', { name: ' ', start: '2026-10-01' }), 400, 'חסר שם או תאריך פתיחה');
  const p = ok(await mgr.get('/projects/' + pid));
  assert.equal(p.log[0].t, 'הפרויקט נפתח על ידי מנהלת');
  // חוזה שליחים: צוות היבוא, שליחים, צוות היבוא.
  ok(await imp.post(`/projects/${pid}/steps/a2`, { action: 'start', date: '2026-10-01' }));
  let s = await steps(mgr, pid);
  assert.equal(s.a2.status, 'doing'); assert.equal(s.a2.ball, 'שליחים');
  err(await tevel.post(`/projects/${pid}/steps/a2`, { action: 'pass' }), 403, 'אין לך הרשאה לעדכן את השלב הזה');
  err(await imp.post(`/projects/${pid}/steps/a2`, { action: 'pass' }), 403, 'הכדור אצל שליחים, לא אצלך');
  // חבר צוות סוגר רק בתחנה האחרונה.
  err(await cour.post(`/projects/${pid}/steps/a2`, { action: 'finish' }), 409, 'השלב עוד לא הגיע לתחנה האחרונה במסלול. הכדור אצל שליחים');
  ok(await cour.post(`/projects/${pid}/steps/a2`, { action: 'pass', date: '2026-10-04' }));
  s = await steps(mgr, pid);
  assert.equal(s.a2.ball, 'צוות היבוא');
  err(await cour.post(`/projects/${pid}/steps/a2`, { action: 'finish' }), 409, 'הכדור אצל צוות היבוא, לא אצלך');
  err(await imp.post(`/projects/${pid}/steps/a2`, { action: 'pass' }), 400, 'זו התחנה האחרונה במסלול. נשאר לסגור את השלב');
  err(await imp.post(`/projects/${pid}/steps/a2`, { action: 'finish', date: '2026-09-01' }), 400, 'הסיום לפני ההתחלה');
  ok(await imp.post(`/projects/${pid}/steps/a2`, { action: 'finish', date: '2026-10-05' }));
  s = await steps(mgr, pid);
  assert.deepEqual([s.a2.status, s.a2.start, s.a2.end, s.a2.ball], ['done', '2026-10-01', '2026-10-05', null]);
  const log = ok(await mgr.get('/projects/' + pid)).log.map((l) => l.t);
  assert.deepEqual(log.slice(0, 3), ['השלב הסתיים (05.10.2026)', 'שליחים סיימו את החלק שלהם, הכדור עבר אל צוות היבוא (04.10.2026)', 'השלב התחיל (01.10.2026), הכדור עבר אל שליחים']);
  // מנהל האינטגרציה רשאי לסגור תמיד, גם באמצע המסלול.
  ok(await mgr.post(`/projects/${pid}/steps/a3`, { action: 'start', date: '2026-10-01' }));
  ok(await mgr.post(`/projects/${pid}/steps/a3`, { action: 'finish', date: '2026-10-02' }));
  assert.equal((await steps(mgr, pid)).a3.status, 'done');
  err(await mgr.post(`/projects/${pid}/steps/a1`, { action: 'start', date: '2099-01-01' }), 400, 'תאריך לא תקין. אי אפשר לרשום תאריך עתידי');
  err(await mgr.post(`/projects/${pid}/steps/b1`, { action: 'start' }), 409, 'אי אפשר להתחיל: שלב קודם או שער עוד לא הושלמו');
  err(await mgr.post(`/projects/${pid}/steps/zz`, { action: 'start' }), 404, 'שלב לא קיים');
  err(await mgr.post(`/projects/pnone/steps/a1`, { action: 'start' }), 404, 'פרויקט לא קיים');
  err(await mgr.post(`/projects/${pid}/steps/a1`, { action: 'fly' }), 400, 'פעולה לא מוכרת');
});

test('שערים נפתחים רק כשהשלבים שלפניהם הושלמו', async () => {
  const { mgr, online, cour, pid } = await world();
  for (const s of ['a1', 'a2', 'a3', 'b1']) ok(await mgr.post(`/projects/${pid}/steps/${s}`, { action: 'finish', date: '2026-10-02' }));
  err(await online.post(`/projects/${pid}/steps/g1`, { action: 'approve' }), 409, 'השער עוד לא מוכן לאישור, או שכבר אושר');
  for (const s of ['b2', 'b3', 'b4', 'b5']) ok(await mgr.post(`/projects/${pid}/steps/${s}`, { action: 'finish', date: '2026-10-03' }));
  err(await online.post(`/projects/${pid}/steps/g1`, { action: 'approve' }), 409);
  ok(await mgr.post(`/projects/${pid}/steps/b6`, { action: 'finish', date: '2026-10-03' }));
  err(await cour.post(`/projects/${pid}/steps/g1`, { action: 'approve' }), 403, 'אין לך הרשאה לעדכן את השלב הזה');
  err(await online.post(`/projects/${pid}/steps/g1`, { action: 'start' }), 400, 'שער מאשרים, לא מתחילים');
  ok(await online.post(`/projects/${pid}/steps/g1`, { action: 'approve', date: '2026-10-04' }));
  const s = await steps(mgr, pid);
  assert.deepEqual([s.g1.approved_at, s.g1.approved_by], ['2026-10-04', 'סחר']);
  err(await online.post(`/projects/${pid}/steps/g1`, { action: 'approve' }), 409);
  ok(await mgr.post(`/projects/${pid}/steps/c0`, { action: 'start', date: '2026-10-05' }));
  err(await mgr.post(`/projects/${pid}/steps/g1`, { action: 'unapprove' }), 409, 'אי אפשר לבטל: שלב שאחרי השער כבר התחיל');
  err(await mgr.post(`/projects/${pid}/steps/b1`, { action: 'reset' }), 409, 'אי אפשר להחזיר: שלב או שער שתלויים בו כבר התקדמו');
});

test('שלב שממתין ללקוח: הכדור אצל הלקוח, ורק מנהל האינטגרציה מעדכן', async () => {
  const { mgr, imp, pid } = await world();
  ok(await mgr.post(`/projects/${pid}/retro`, { items: ['a1', 'a2', 'a3', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6'].map((id) => ({ id, status: 'done', start: '2026-10-01', end: '2026-10-02' })).concat({ id: 'g1', approved_at: '2026-10-02' }) }));
  ok(await imp.post(`/projects/${pid}/steps/c0`, { action: 'start', date: '2026-10-05' }));
  const s = await steps(mgr, pid);
  assert.equal(s.c0.ball, 'לקוח');
  assert.equal(ok(await mgr.get('/projects/' + pid)).log[0].t, 'השלב התחיל (05.10.2026), הכדור עבר אל המתנה ללקוח');
  err(await imp.post(`/projects/${pid}/steps/c0`, { action: 'finish' }), 403, 'אין לך הרשאה לעדכן את השלב הזה');
  ok(await mgr.post(`/projects/${pid}/steps/c0`, { action: 'still' }));
  err(await mgr.post(`/projects/${pid}/steps/c0`, { action: 'exp', days: 0 }), 400, 'מספר ימים לא תקין');
  ok(await mgr.post(`/projects/${pid}/steps/c0`, { action: 'exp', days: 8 }));
  ok(await mgr.post(`/projects/${pid}/steps/c0`, { action: 'finish', date: '2026-10-08' }));
  const after = await steps(mgr, pid);
  assert.deepEqual([after.c0.status, after.c0.exp, after.c0.still_at], ['done', 8, null]);
});

test('ביטול: מחזיר את המצב הקודם, רק את הפעולה של המשתמש עצמו, ולא אחרי שינוי של אחר', async () => {
  const { mgr, imp, cour, boss, pid } = await world();
  err(await mgr.post(`/projects/${pid}/undo`), 409, 'אין פעולה לביטול');
  ok(await imp.post(`/projects/${pid}/steps/a2`, { action: 'start', date: '2026-10-01' }));
  assert.equal(ok(await imp.get('/projects/' + pid)).undo, 'חוזה שליחים: השלב התחיל (01.10.2026), הכדור עבר אל שליחים');
  assert.equal(ok(await mgr.get('/projects/' + pid)).undo, null);
  assert.equal(ok(await boss.get('/projects/' + pid)).undo, null);
  ok(await imp.post(`/projects/${pid}/undo`));
  assert.equal((await steps(mgr, pid)).a2, undefined);
  assert.equal(ok(await mgr.get('/projects/' + pid)).log[0].t, 'בוטלה פעולה: חוזה שליחים: השלב התחיל (01.10.2026), הכדור עבר אל שליחים');
  // שינוי של משתמש אחר אחרי הפעולה: הביטול נחסם.
  ok(await imp.post(`/projects/${pid}/steps/a2`, { action: 'start', date: '2026-10-01' }));
  ok(await cour.post(`/projects/${pid}/steps/a2`, { action: 'pass', date: '2026-10-02' }));
  err(await imp.post(`/projects/${pid}/undo`), 409, 'אי אפשר לבטל: "חוזה שליחים" עודכן שוב מאז');
  // ביטול של שלב קיים מחזיר את הערכים הקודמים בדיוק.
  ok(await cour.post(`/projects/${pid}/undo`));
  const s = await steps(mgr, pid);
  assert.deepEqual([s.a2.status, s.a2.ball, s.a2.start], ['doing', 'שליחים', '2026-10-01']);
  err(await boss.post(`/projects/${pid}/undo`), 403, 'אין הרשאת כתיבה');
});

test('הזנה בדיעבד: כמה שלבים יחד, בדיקת עקביות, הקדמת הפתיחה וביטול כקבוצה', async () => {
  const { mgr, cour, pid } = await world();
  err(await mgr.post(`/projects/${pid}/retro`, { items: [] }), 400, 'אין שינויים לשמירה');
  err(await mgr.post(`/projects/${pid}/retro`, { items: [{ id: 'b1', status: 'done', end: '2026-10-02' }] }), 409, '"הקמה והגדרת לקוח" לא יכול להתקדם לפני שהשלבים שלפניו הושלמו');
  err(await mgr.post(`/projects/${pid}/retro`, { items: [{ id: 'a1', status: 'doing' }] }), 400, '"מייל ראשוני ללקוח: מסמכי API והנחיות": שלב בתהליך צריך תאריך התחלה');
  err(await cour.post(`/projects/${pid}/retro`, { items: [{ id: 'a1', status: 'done', end: '2026-10-02' }] }), 403, 'אין לך הרשאה לעדכן את "מייל ראשוני ללקוח: מסמכי API והנחיות"');
  const r = ok(await mgr.post(`/projects/${pid}/retro`, { items: [{ id: 'a1', status: 'done', start: '2026-09-20', end: '2026-09-21' }, { id: 'a2', status: 'done', end: '2026-10-02' }, { id: 'a3', status: 'done', end: '2026-10-02' }, { id: 'b1', status: 'doing', start: '2026-10-03' }] }));
  assert.deepEqual(r, { ok: true, start: '2026-09-20' });
  const p = ok(await mgr.get('/projects/' + pid));
  assert.equal(p.project.start, '2026-09-20');
  assert.deepEqual(p.log.slice(0, 2).map((l) => l.t), ['הזנה בדיעבד: 4 שלבים עודכנו על ידי מנהלת', 'תאריך הפתיחה הוקדם ל־20.09.2026 בעקבות הזנה בדיעבד']);
  assert.equal(p.steps.a2.start, '2026-10-02'); assert.equal(p.steps.b1.ball, 'סחר מקוון');
  assert.equal(p.undo, 'הזנה בדיעבד (4 שלבים)');
  ok(await mgr.post(`/projects/${pid}/undo`));
  assert.deepEqual(await steps(mgr, pid), {});
});

test('משתמשים: הוספה, בקשה ממתינה, אישור ומחיקה, ומי רשאי', async () => {
  const { owner, mgr, cour, as } = await world();
  err(await cour.post('/users', { email: 'n@post.test', body: 'שליחים', role: 'member' }), 403, 'רק מנהל האינטגרציה מנהל משתמשים');
  assert.deepEqual(ok(await mgr.post('/users', { email: 'N@post.test', body: 'שליחים', role: 'member' })), { ok: true, pending: true });
  err(await mgr.post('/users', { email: 'm2@post.test', body: 'צוות היבוא', role: 'manager' }), 403, 'מנהלי אינטגרציה מוגדרים רק על ידי מנהל המערכת. שלחו אליו בקשה במייל');
  err(await mgr.post('/users', { email: 'couriers@post.test', body: 'תבל', role: 'member' }), 409);
  assert.deepEqual(ok(await as('n@post.test').get('/me')), { email: 'n@post.test', user: null, waiting: true });
  err(await as('n@post.test').get('/bootstrap'), 403, 'הכתובת שלך ממתינה לאישור של מנהל המערכת');
  const u = ok(await owner.get('/bootstrap')).users.find((x) => x.email === 'n@post.test');
  assert.deepEqual([u.pending, u.requested_by], [1, 'מנהלת']);
  assert.ok(!ok(await owner.get('/bootstrap')).contacts.some((c) => c.email === 'n@post.test'));
  err(await mgr.post('/users/approve', { email: 'n@post.test' }), 403, 'רק מנהל המערכת מאשר משתמשים');
  ok(await owner.post('/users/approve', { email: 'n@post.test' }));
  assert.equal(ok(await as('n@post.test').get('/bootstrap')).user.body, 'שליחים');
  err(await mgr.del('/users/' + encodeURIComponent('n@post.test')), 403, 'הסרת משתמש פעיל נעשית רק על ידי מנהל המערכת');
  err(await mgr.del('/users/' + encodeURIComponent(MGR)), 400, 'אי אפשר להסיר את עצמך');
  ok(await owner.del('/users/' + encodeURIComponent('n@post.test')));
  err(await as('n@post.test').get('/bootstrap'), 403);
  // מנהלת האינטגרציה יכולה לבטל בקשה שעוד לא אושרה.
  ok(await mgr.post('/users', { email: 'p@post.test', body: 'תבל', role: 'viewer' }));
  ok(await mgr.del('/users/' + encodeURIComponent('p@post.test')));
  // רק בעלים רואה את רשימת המשתמשים המלאה.
  assert.deepEqual(ok(await cour.get('/bootstrap')).users, []);
  const users = ok(await mgr.get('/bootstrap')).users.map((x) => x.body);
  assert.deepEqual(users, [...users].sort());
});

test('לקוחות: יצירה, עדכון, הפיכה לאינטגרציה, ייבוא, ומחיקת פרויקט שמחזירה את הלקוח לליד', async () => {
  const { mgr, sales, cour, boss, pid } = await world();
  err(await cour.post('/leads', { name: 'x' }), 403, 'רק מכירות או מנהל האינטגרציה מזינים ליד');
  err(await sales.post('/leads', { name: 'x', volm_min: '1,000' }), 400, 'x: נפח והכנסה הם מספרים שלמים, בלי פסיקים');
  const ms = [{ status: 'done' }, { status: 'wait_cust', owner: 'הלקוח' }, { status: 'done' }, { status: 'done' }];
  const lid = ok(await sales.post('/leads', { name: 'לקוח חדש', volm_min: 100, volm_max: 300, revenue: 5000, vol_now: 2, vol_conf: 'future', vol_horizon: 'תוך חצי שנה', ms, live_at: '2026-10-01' })).id;
  let l = ok(await mgr.get('/bootstrap')).leads.find((x) => x.id === lid);
  assert.deepEqual([l.vol_now, l.vol_conf, l.vol_horizon], [2, 'future', 'תוך חצי שנה']);
  err(await sales.post('/leads', { name: 'y', vol_now: 'הרבה' }), 400, 'y: נפח והכנסה הם מספרים שלמים, בלי פסיקים');
  let m = JSON.parse(l.ms);
  // מכירות לא משנים את אבני הדרך 3 ו-4 (אינטגרציה ותחילת פעילות), ולא את תאריך תחילת הפעילות.
  assert.deepEqual(m.map((x) => x.status), ['done', 'wait_cust', 'todo', 'todo']);
  assert.equal(l.live_at, null); assert.equal(m[1].owner, 'הלקוח'); assert.equal(m[1].updated, TODAY);
  ok(await sales.put('/leads/' + lid, { name: 'לקוח חדש', ms: [{ status: 'done' }, { status: 'done' }, { status: 'done' }, { status: 'done' }] }));
  m = JSON.parse(ok(await mgr.get('/bootstrap')).leads.find((x) => x.id === lid).ms);
  assert.deepEqual(m.map((x) => x.status), ['done', 'done', 'todo', 'todo']);
  ok(await mgr.put('/leads/' + lid, { name: 'לקוח חדש', ms: [{ status: 'done' }, { status: 'done' }, { status: 'doing' }, { status: 'todo' }] }));
  m = JSON.parse(ok(await mgr.get('/bootstrap')).leads.find((x) => x.id === lid).ms);
  assert.deepEqual(m.map((x) => x.status), ['done', 'done', 'doing', 'todo']);
  // נתונים מסחריים לפרויקט קיים: פעם אחת בלבד.
  ok(await sales.post('/leads', { project_id: pid, revenue: 9 }));
  err(await sales.post('/leads', { project_id: pid }), 409, 'לפרויקט הזה כבר יש נתונים מסחריים');
  // הפיכה לאינטגרציה.
  err(await sales.post(`/leads/${lid}/convert`, { start: '2026-12-01' }), 403, 'רק מנהל האינטגרציה פותח אינטגרציה');
  err(await mgr.post(`/leads/${lid}/convert`, {}), 400, 'חסר תאריך פתיחה');
  const p2 = ok(await mgr.post(`/leads/${lid}/convert`, { start: '2026-12-01' })).id;
  err(await mgr.post(`/leads/${lid}/convert`, { start: '2026-12-01' }), 409, 'הליד כבר הפך לאינטגרציה');
  let b = ok(await mgr.get('/bootstrap'));
  assert.equal(b.leads.find((x) => x.id === lid).project_id, p2);
  assert.equal(b.projects.find((x) => x.id === p2).name, 'לקוח חדש');
  assert.equal(ok(await mgr.get('/projects/' + p2)).log[0].t, 'הליד הפך לאינטגרציה. הפרויקט נפתח על ידי מנהלת');
  // ייבוא: חדש, עדכון לפי שם, חיבור לפרויקט קיים באותו שם, ושם כפול נדחה.
  const p3 = ok(await mgr.post('/projects', { name: 'Linked Test', start: '2026-11-01' })).id;
  err(await mgr.post('/leads/import', { customers: [{ name: 'א' }, { name: ' א ' }] }), 400, 'הלקוח " א " מופיע פעמיים בקובץ');
  err(await sales.post('/leads/import', { customers: [{ name: 'א' }] }), 403, 'רק מנהל האינטגרציה מייבא לקוחות');
  assert.deepEqual(ok(await mgr.post('/leads/import', { customers: [{ name: 'יבוא חדש', volm_max: 50 }, { name: 'לקוח חדש', revenue: 77 }, { name: 'linked test', mix: 'PUDO' }] })), { created: 1, updated: 1, linked: 1 });
  b = ok(await mgr.get('/bootstrap'));
  assert.equal(b.leads.find((x) => x.id === lid).revenue, 77);
  const linked = b.leads.find((x) => x.project_id === p3);
  assert.equal(linked.name, 'Linked Test');
  // מחיקת פרויקט: הלקוח נשאר וחוזר להיות ליד.
  ok(await mgr.del('/projects/' + p3));
  b = ok(await mgr.get('/bootstrap'));
  assert.equal(b.leads.find((x) => x.id === linked.id).project_id, null);
  assert.ok(!b.projects.some((x) => x.id === p3));
  assert.deepEqual(await (async () => (await mgr.get('/projects/' + p3)).status)(), 404);
  err(await sales.del('/leads/' + lid), 403, 'רק מנהל האינטגרציה מוחק ליד');
  ok(await mgr.del('/leads/' + lid));
  err(await mgr.put('/leads/' + lid, {}), 404, 'הליד לא נמצא');
  assert.ok(ok(await boss.get('/bootstrap')).leads.length > 0);
});

test('משתמש בלי הרשאה לצנרת מקבל leads ריק, גם כשהאחסון דוחה את הקריאה', async () => {
  const store = memoryStore();
  const { as } = setup({ store });
  const owner = as(OWNER);
  ok(await owner.get('/me'));
  ok(await owner.post('/users', { email: 'c@post.test', body: 'שליחים', role: 'member' }));
  ok(await owner.post('/users', { email: 'v@post.test', body: 'תבל', role: 'viewer' }));
  ok(await owner.post('/leads', { name: 'סודי', revenue: 1000000 }));
  assert.deepEqual(ok(await as('c@post.test').get('/bootstrap')).leads, []);
  assert.equal(ok(await as('v@post.test').get('/bootstrap')).leads.length, 1);
  // אותם נתונים, אבל האחסון דוחה קריאה של leads (כמו רשימה חסומה ב-SharePoint).
  const blocked = memoryStore({ data: store.dump(), deny: (t) => t === 'leads' });
  const x = setup({ store: blocked });
  assert.deepEqual(ok(await x.as('c@post.test').get('/bootstrap')).leads, []);
  assert.deepEqual(ok(await x.as('v@post.test').get('/bootstrap')).leads, []);
  err(await x.as('c@post.test').put('/leads/lany', { name: 'x' }), 403, 'רק מכירות או מנהל האינטגרציה מעדכנים ליד');
  // תקלה אחרת באחסון אינה נבלעת.
  const broken = memoryStore({ data: store.dump(), deny: () => false });
  const orig = broken.list;
  broken.list = (t, w) => (t === 'leads' ? Promise.reject(new Error('תקלה')) : orig(t, w));
  await assert.rejects(setup({ store: broken }).as('v@post.test').get('/bootstrap'));
});

test('ייצוא: כל הטבלאות, רק למנהל האינטגרציה', async () => {
  const { mgr, cour, pid } = await world();
  ok(await mgr.post(`/projects/${pid}/steps/a1`, { action: 'start', date: '2026-10-01' }));
  err(await cour.get('/export'), 403, 'רק מנהל האינטגרציה מייצא נתונים');
  const e = ok(await mgr.get('/export'));
  assert.deepEqual(Object.keys(e.tables), ['projects', 'steps', 'log', 'leads', 'users', 'settings', 'templates', 'files', 'feedback']);
  assert.equal(e.tables.steps[0].step_id, 'a1');
  assert.equal(e.tables.log.length, 2);
});

test('קבצים: צירוף, קובץ למילוי והחזרה, הורדה ומחיקה', async () => {
  const { mgr, cour, tevel, pid } = await world();
  err(await cour.upload(pid, 'a2', 'a.txt', [1]), 403, 'רק מנהל האינטגרציה מצרף קבצים');
  err(await mgr.upload(pid, 'a2', 'a.exe', [1]), 400);
  err(await mgr.upload(pid, 'a2', 'a.txt', []), 400, 'הקובץ ריק');
  const f1 = ok(await mgr.upload(pid, 'a2', 'טופס.xlsx', [1, 2, 3], { returnBody: encodeURIComponent('שליחים') }));
  assert.equal(f1.name, 'טופס.xlsx');
  err(await tevel.upload(pid, 'a2', 'm.xlsx', [1], { replyTo: String(f1.id) }), 403, 'רק שליחים או מנהל האינטגרציה מחזירים את הקובץ הזה');
  ok(await cour.upload(pid, 'a2', 'מלא.xlsx', [4, 5], { replyTo: String(f1.id) }));
  const p = ok(await mgr.get('/projects/' + pid));
  assert.deepEqual(p.files.map((f) => [f.name, f.return_body, f.reply_to]), [['טופס.xlsx', 'שליחים', null], ['מלא.xlsx', null, f1.id]]);
  assert.equal(p.log[0].t, 'הוחזר קובץ מלא: מלא.xlsx (במענה ל"טופס.xlsx")');
  const d = await cour.get('/files/' + f1.id);
  assert.equal(d.file.name, 'טופס.xlsx'); assert.deepEqual([...d.file.bytes], [1, 2, 3]);
  ok(await mgr.upload('_library', 'library', 'נוהל.pdf', [7]));
  const b = ok(await cour.get('/bootstrap'));
  assert.deepEqual(b.pending, []);
  assert.deepEqual(b.library.map((f) => f.name), ['נוהל.pdf']);
  err(await cour.del('/files/' + f1.id), 403, 'רק מנהל האינטגרציה מוחק קבצים');
  ok(await mgr.del('/files/' + f1.id));
  assert.deepEqual(ok(await mgr.get('/projects/' + pid)).files, []);
  err(await mgr.get('/files/' + f1.id), 404, 'הקובץ לא נמצא');
});

test('משוב, תבניות מייל, תכנון מקורי וחגים', async () => {
  const { owner, mgr, cour, pid } = await world();
  err(await cour.post('/feedback', { text: '' }), 400, 'משוב ריק או ארוך מדי');
  ok(await cour.post('/feedback', { text: 'לא ברור', tab: 'home' }));
  assert.equal(ok(await mgr.get('/bootstrap')).feedback, null);
  const fb = ok(await owner.get('/bootstrap')).feedback;
  assert.deepEqual([fb[0].text, fb[0].body, fb[0].done], ['לא ברור', 'שליחים', 0]);
  err(await mgr.post('/feedback/' + fb[0].id, { done: true }), 403, 'אין הרשאה');
  ok(await owner.post('/feedback/' + fb[0].id, { done: true }));
  assert.equal(ok(await owner.get('/bootstrap')).feedback[0].done, 1);
  ok(await owner.del('/feedback/' + fb[0].id));
  assert.deepEqual(ok(await owner.get('/bootstrap')).feedback, []);
  // תבניות
  err(await cour.put('/templates/a1', { subject: 'a', body: 'b' }), 403, 'רק מנהל האינטגרציה עורך תבניות מייל');
  err(await mgr.put('/templates/a1', { subject: '', body: 'b' }), 400, 'חסר נושא או נוסח, או שהם ארוכים מדי');
  ok(await mgr.put('/templates/a1', { subject: 'שלום', body: 'לכבוד {פרויקט}' }));
  ok(await mgr.put('/templates/a1', { subject: 'שלום 2', body: 'נוסח' }));
  let t = ok(await cour.get('/bootstrap')).templates;
  assert.deepEqual(t.map((x) => [x.step_id, x.subject, x.file_ids]), [['a1', 'שלום 2', []]]);
  ok(await mgr.del('/templates/a1'));
  assert.deepEqual(ok(await cour.get('/bootstrap')).templates, []);
  // תכנון מקורי: מנהל המערכת בלבד, ונשמר רק מה ששונה.
  err(await mgr.put('/plan', { items: { a1: { min: 2, max: 3 } } }), 403, 'רק מנהל המערכת משנה את התכנון המקורי');
  err(await owner.put('/plan', { items: { a1: { min: 3, max: 2 } } }), 400);
  assert.deepEqual(ok(await owner.put('/plan', { items: { a1: { min: 2, max: 3 }, a2: { min: 2, max: 2 } } })), { plan: { a1: { min: 2, max: 3 } } });
  assert.deepEqual(ok(await cour.get('/bootstrap')).plan, { a1: { min: 2, max: 3 } });
  ok(await owner.put('/plan', { items: {} }));
  // תכנון לפרויקט אחד: מנהל האינטגרציה.
  err(await cour.post(`/projects/${pid}/steps/c3`, { action: 'plan', min: 2 }), 403);
  err(await mgr.post(`/projects/${pid}/steps/c3`, { action: 'plan', min: 3, max: 1 }), 400, 'המקסימום קטן מהמינימום');
  ok(await mgr.post(`/projects/${pid}/steps/c3`, { action: 'plan', min: 2, max: 4, start: '2026-11-20' }));
  assert.equal(ok(await mgr.get('/projects/' + pid)).log[0].t, 'התכנון שונה: 2 עד 4 ימי עבודה, לא לפני 20.11.2026');
  // חגים
  err(await cour.put('/holidays', { holidays: [] }), 403, 'רק מנהל האינטגרציה מעדכן חגים');
  assert.deepEqual(ok(await mgr.put('/holidays', { holidays: ['2026-10-05', 'x', '2026-09-23', '2026-10-05'] })), { holidays: ['2026-09-23', '2026-10-05'] });
  assert.deepEqual(ok(await mgr.get('/projects/' + pid)).holidays, ['2026-09-23', '2026-10-05']);
});

test('מנהל המערכת פועל בשם גוף: בהרשאות של הגוף, ונרשם ביומן בשמו', async () => {
  const { as, pid, mgr } = await world();
  const asCour = as(OWNER, { actAs: { role: 'member', body: 'שליחים' } });
  err(await asCour.post(`/projects/${pid}/steps/a1`, { action: 'start' }), 403);
  ok(await mgr.post(`/projects/${pid}/steps/a2`, { action: 'start', date: '2026-10-01' }));
  ok(await asCour.post(`/projects/${pid}/steps/a2`, { action: 'pass' }));
  assert.equal(ok(await mgr.get('/projects/' + pid)).log[0].by, 'owner@post.test בשם שליחים');
  // חבר צוות לא יכול "לפעול בתור".
  err(await as('couriers@post.test', { actAs: { role: 'manager', body: 'צוות היבוא' } }).post('/projects', { name: 'x', start: '2026-10-01' }), 403);
});

test('סדר הכתיבות: הפסקה באמצע משאירה את שינוי השלב בלי שורת יומן, ולא להפך', async () => {
  const store = memoryStore();
  const { as } = setup({ store });
  ok(await as(OWNER).get('/me'));
  const pid = ok(await as(OWNER).post('/projects', { name: 'x', start: '2026-10-01' })).id;
  // אחסון בלי טרנזקציות שנופל בכתיבה השנייה של כל קבוצה.
  const seq = memoryStore({ data: store.dump() });
  seq.batch = async (ops) => { const out = []; for (const [i, o] of ops.entries()) { if (i === 1) throw storeError('io', 'נפל'); out.push(await (o.op === 'remove' ? seq.remove(o.table, o.match) : o.op === 'update' ? seq.update(o.table, o.key, o.patch) : seq[o.op](o.table, o.row))); } return out; };
  await assert.rejects(setup({ store: seq }).as(OWNER).post(`/projects/${pid}/steps/a1`, { action: 'start', date: '2026-10-01' }));
  assert.equal((await seq.get('steps', { project_id: pid, step_id: 'a1' })).status, 'doing');
  assert.equal((await seq.list('log', { ref: 'a1' })).length, 0);
});

test('מטמון בדפדפן: רענון (טעינה ראשית ופרויקט) קורא כל טבלה פעם אחת לכל היותר', async () => {
  const { store, pid, mgr } = await world();
  ok(await mgr.post(`/projects/${pid}/steps/a1`, { action: 'start', date: '2026-10-01' }));
  const reads = {};
  const counting = { ...store, list: (t, w) => { reads[t] = (reads[t] || 0) + 1; return store.list(t, w); }, get: (t, k) => { reads[t] = (reads[t] || 0) + 1; return store.get(t, k); } };
  const cached = cachedStore(counting);
  const api = createApi({ store: cached, files: memoryFiles(cached), clock: fixedClock(), config: { mode: 'cloudflare', adminEmail: OWNER } });
  ok(await api.handle({ email: MGR, path: '/bootstrap' }));
  ok(await api.handle({ email: MGR, path: '/projects/' + pid }));
  assert.ok(Object.values(reads).every((n) => n === 1), JSON.stringify(reads));
  assert.ok(reads.steps && reads.users && reads.settings && reads.log && reads.history);
  cached.reset();
  ok(await api.handle({ email: MGR, path: '/bootstrap' }));
  assert.equal(reads.projects, 2);
});

// ---- מצב קופיילוט ----
test('קופיילוט: מנהל האינטגרציה נוצר מהכתובת שהוגדרה, ואין מנהל מערכת', async () => {
  const { as, store } = setup({ mode: 'copilot' });
  const me = ok(await as(MGR, { name: 'מנהל' }).get('/me'));
  assert.deepEqual([me.user.body, me.user.role, me.user.owner, me.user.name], ['צוות היבוא', 'manager', true, 'מנהל']);
  const b = ok(await as(MGR).get('/bootstrap'));
  assert.equal(b.sysadmin, false); assert.equal(b.adminEmail, null); assert.deepEqual(b.feedback, []);
  // "לפעול בתור" לא קיים.
  const pid = ok(await as(MGR, { actAs: { role: 'member', body: 'שליחים' } }).post('/projects', { name: 'x', start: '2026-10-01' })).id;
  assert.equal(ok(await as(MGR).get('/projects/' + pid)).log[0].by, 'מנהל');
  // מי שהיה מנהל מערכת בנתונים המיובאים הוא משתמש רגיל כאן.
  assert.equal((await store.list('users')).length, 1);
  err(await as(OWNER).get('/bootstrap'), 403, 'הכתובת שלך לא רשומה במערכת. פנה למנהל האינטגרציה');
});

test('קופיילוט: הרשמה עצמית, אישור או דחייה על ידי מנהל האינטגרציה', async () => {
  const { as } = setup({ mode: 'copilot' });
  const mgr = as(MGR, { name: 'מנהל' });
  ok(await mgr.get('/me'));
  const dana = as('dana@post.test', { name: 'דנה כהן' });
  assert.deepEqual(ok(await dana.get('/me')), { email: 'dana@post.test', user: null, waiting: false });
  err(await dana.post('/me/register', { body: 'הנהלה' }), 400, 'גוף לא מוכר');
  err(await dana.post('/me/register', { body: 'מכירות' }), 400, 'גוף לא מוכר');
  err(await dana.post('/me/register', { body: 'לא קיים' }), 400, 'גוף לא מוכר');
  assert.deepEqual(ok(await dana.post('/me/register', { body: 'שליחים' })), { ok: true, pending: true });
  err(await dana.post('/me/register', { body: 'תבל' }), 409, 'הכתובת שלך כבר רשומה במערכת');
  assert.deepEqual(ok(await dana.get('/me')), { email: 'dana@post.test', user: null, waiting: true });
  err(await dana.get('/bootstrap'), 403, 'הכתובת שלך ממתינה לאישור של מנהל האינטגרציה');
  const u = ok(await mgr.get('/bootstrap')).users.find((x) => x.email === 'dana@post.test');
  assert.deepEqual([u.name, u.body, u.role, u.pending, u.requested_by], ['דנה כהן', 'שליחים', 'member', 1, 'הרשמה עצמית']);
  ok(await mgr.post('/users/approve', { email: 'dana@post.test' }));
  assert.equal(ok(await dana.get('/bootstrap')).user.body, 'שליחים');
  err(await dana.post('/me/register', { body: 'שליחים' }), 409);
  // חבר צוות אינו מאשר, ואינו משנה תכנון מקורי.
  err(await dana.post('/users/approve', { email: 'x' }), 403, 'רק מנהל האינטגרציה מאשר משתמשים');
  err(await dana.put('/plan', { items: {} }), 403, 'רק מנהל האינטגרציה משנה את התכנון המקורי');
  // דחייה: הבקשה נמחקת, ואפשר להירשם מחדש.
  const yossi = as('yossi@post.test', { name: 'יוסי' });
  ok(await yossi.post('/me/register', { body: 'תבל' }));
  ok(await mgr.del('/users/' + encodeURIComponent('yossi@post.test')));
  assert.deepEqual(ok(await yossi.get('/me')).waiting, false);
  // רק מנהל האינטגרציה משייך להנהלה ולמכירות, ואין מנהל אינטגרציה שני.
  ok(await mgr.post('/users', { email: 'yossi@post.test', name: 'יוסי', body: 'מכירות', role: 'member' }));
  assert.equal(ok(await yossi.get('/bootstrap')).user.body, 'מכירות');
  err(await mgr.post('/users', { email: 'z@post.test', body: 'צוות היבוא', role: 'manager' }), 403, 'במערכת יש מנהל אינטגרציה אחד בלבד');
  // מנהל האינטגרציה מקבל את מה שהיה של מנהל המערכת: תכנון מקורי, משוב והסרת משתמש פעיל.
  assert.deepEqual(ok(await mgr.put('/plan', { items: { a1: { min: 2, max: 2 } } })), { plan: { a1: { min: 2, max: 2 } } });
  ok(await dana.post('/feedback', { text: 'משוב' }));
  const fb = ok(await mgr.get('/bootstrap')).feedback;
  assert.equal(fb.length, 1);
  ok(await mgr.post('/feedback/' + fb[0].id, { done: true }));
  ok(await mgr.del('/users/' + encodeURIComponent('dana@post.test')));
  void BODIES;
});

test('קופיילוט: הודעות שמזכירות את מנהל המערכת מדברות על מנהל האינטגרציה', async () => {
  const { as } = setup({ mode: 'copilot' });
  ok(await as(MGR).get('/me'));
  ok(await as(MGR).post('/users', { email: 'c@post.test', body: 'שליחים', role: 'member' }));
  err(await as('c@post.test').post('/users/approve', { email: 'c@post.test' }), 403, 'רק מנהל האינטגרציה מאשר משתמשים');
  err(await as('c@post.test').put('/plan', { items: {} }), 403, 'רק מנהל האינטגרציה משנה את התכנון המקורי');
});

test('קופיילוט: שתי כניסות ראשונות במקביל של מנהל האינטגרציה לא נכשלות על "המפתח כבר קיים"', async () => {
  const store = memoryStore(); await store.init();
  // חנות שבה שתי הקריאות רואות שאין משתמש, ורק אז שתיהן מנסות להכניס אותו: כמו שתי לשוניות מול SharePoint.
  let waiting = [];
  const slow = { ...store, get: async (t, k) => { const r = await store.get(t, k); if (t === 'users' && !r) await new Promise((res) => waiting.push(res)); return r; } };
  const api = createApi({ store: slow, files: memoryFiles(store), clock: { now: () => '2026-12-14T10:00:00.000Z', today: () => '2026-12-14' }, config: { mode: 'copilot', managerEmail: 'boss@post.test' } });
  const a = api.handle({ email: 'boss@post.test', method: 'GET', path: '/bootstrap' }), b = api.handle({ email: 'boss@post.test', method: 'GET', path: '/bootstrap' });
  await new Promise((r) => setTimeout(r, 20)); waiting.forEach((r) => r()); waiting = { push: (r) => r() };
  const [ra, rb] = await Promise.all([a, b]);
  assert.equal(ra.status, 200); assert.equal(rb.status, 200);
  assert.equal((await store.list('users')).length, 1);
});
