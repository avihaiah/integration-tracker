// הלוגיקה של המערכת: הרשאות, בדיקות, כללי העבודה, הודעות השגיאה, צורת התשובות ושורות היומן.
// בלי Cloudflare, בלי Node ובלי דפדפן: אותו קובץ רץ ב-Worker, בדפדפן (מצב קופיילוט) ובבדיקות.
// הנתונים עוברים רק דרך ממשק האחסון (core/store.js) וממשק הקבצים. אין כאן SQL.
//
// createApi({ store, files, clock, config }) מחזיר handle({ email, name, method, path, body, actAs, foreign, upload })
// שמחזיר { status, body } או, בהורדת קובץ, { status, file: { name, bytes } }.
//   path: בלי הקידומת /api, למשל '/bootstrap'. body: גוף הבקשה כאובייקט ({} ב-GET וב-DELETE).
//   actAs: "לפעול בתור" של מנהל המערכת ({ role, body } או null). במצב קופיילוט אין מנהל מערכת, ומתעלמים ממנו.
//   foreign: הבקשה הגיעה ממקור אחר (כותרת Origin של אתר אחר). בדפדפן תמיד false.
//   upload: בהעלאת קובץ: { fileName, replyTo, returnBody, bytes }. שלושת הראשונים כמו בכותרות X-File-Name, X-Reply-To, X-Return-Body (מקודדים).
// config: { mode: 'cloudflare' | 'copilot', adminEmail (מנהל המערכת, Cloudflare), managerEmail (מנהל האינטגרציה היחיד, קופיילוט) }.
// שגיאה לא צפויה נזרקת החוצה, והעוטף מחזיר 500 'שגיאת שרת'.
import { STEPS, BODIES, ROLES, CUSTOMER, IMPORT, SYSADMIN, def, isPar, canEdit, holder, nextHop, applyPlan, validPlan, defaultPlan } from '../shared/model.js';
import { todayIL, isComplete, canStart, gateState } from '../shared/calc.js';
import { MIXES, VOL_CONF, MS_STATUS, MS_FIELDS, MANAGER_ONLY_MS, canSeePipeline, canEditLead, normalizeLead } from '../shared/pipeline.js';
import { isForbidden } from './store.js';

export const LIB = '_library'; // ספריית המסמכים הכללית, לא שייכת לפרויקט
export const FILE_MAX = 10 * 1024 * 1024;
export const FILE_EXT = ['xlsx', 'xls', 'xlsm', 'csv', 'pdf', 'docx', 'doc', 'pptx', 'txt', 'png', 'jpg', 'jpeg', 'msg', 'eml', 'zip', 'json', 'xml'];
// הטבלאות שיוצאות בקובץ הייצוא. תוכן הקבצים המצורפים והיסטוריית הביטולים לא נכללים.
export const EXPORT_TABLES = ['projects', 'steps', 'log', 'leads', 'users', 'settings', 'templates', 'files', 'feedback'];
// בהרשמה עצמית (קופיילוט) לא בוחרים את הגופים האלה. רק מנהל האינטגרציה משייך אליהם.
export const NO_SELF_REGISTER = ['הנהלה', 'מכירות'];

export const systemClock = {
  now: () => new Date().toISOString(),
  today: () => todayIL(),
  uuid: () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16))),
};

const il = (d) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s));
const who = (u) => u.name || u.email;
const pick = (r, cols) => Object.fromEntries(cols.map((c) => [c, r[c] ?? null]));
// השוואה כמו ב-SQLite (BINARY): ריק לפני הכול. sort של JavaScript יציב, כמו הסדר שהמסד החזיר.
const cmp = (a, b) => (a === b ? 0 : a == null ? -1 : b == null ? 1 : a < b ? -1 : 1);
const by = (...keys) => (x, y) => { for (const k of keys) { const [c, desc] = k.startsWith('-') ? [k.slice(1), true] : [k, false]; const r = cmp(x[c], y[c]); if (r) return desc ? -r : r; } return 0; };

const LEAD_COLS = ['name', 'state', 'vol_text', 'volm_min', 'volm_max', 'vol_now', 'vol_conf', 'vol_horizon', 'mix', 'revenue', 'go_live', 'next_step', 'waiting_on', 'need', 'mgmt_notes', 'live_at', 'ms', 'vol_min', 'vol_max', 'notes'];
const STEP_COLS = ['status', 'start', 'end', 'ball', 'exp', 'approved_at', 'approved_by', 'still_at', 'plan_min', 'plan_max', 'plan_start'];

export function createApi({ store, files, clock = systemClock, config = {} }) {
  const copilot = config.mode === 'copilot';
  const ADMIN = !copilot && config.adminEmail ? config.adminEmail.toLowerCase() : null;
  const MANAGER = copilot && config.managerEmail ? config.managerEmail.toLowerCase() : null;
  const ok = (body, status = 200) => ({ status, body });
  const fail = (status, msg) => ok({ error: copilot ? msg.replace(/מנהל המערכת/g, 'מנהל האינטגרציה') : msg }, status);

  // ---- המשתמש הנוכחי ----
  async function currentUser(email, name, actAs) {
    if (!email) return { email: null, user: null };
    let user = await store.get('users', email);
    if (copilot) {
      // מנהל האינטגרציה היחיד נוצר בכניסה הראשונה שלו, מהכתובת שהוגדרה. אין מנהל מערכת ואין "לפעול בתור".
      const mgr = !!MANAGER && email === MANAGER;
      if (mgr && !user) {
        user = { email, name: name || null, body: IMPORT, role: 'manager', created_at: clock.now(), pending: 0 };
        // שתי טעינות במקביל בכניסה הראשונה (שתי לשוניות, או ב-SharePoint שאין בו נעילה): מי שהפסיד במרוץ ממשיך עם השורה שכבר נוצרה.
        try { await store.insert('users', user); } catch (e) { if (e.code !== 'exists') throw e; }
        user = await store.get('users', email);
      } else if (mgr && (user.body !== IMPORT || user.role !== 'manager' || user.pending)) {
        await store.update('users', email, { body: IMPORT, role: 'manager', pending: 0 });
        user = { ...user, body: IMPORT, role: 'manager', pending: 0 };
      }
      if (user && user.pending && !mgr) return { email, user: null, waiting: true };
      // מנהל האינטגרציה מקבל את מה שהיה של מנהל המערכת: אישור משתמשים, תכנון מקורי, משוב.
      if (user) user.owner = user.role === 'manager';
      return { email, user };
    }
    // המנהל הראשון נוצר אוטומטית בכניסה הראשונה שלו.
    if (!user && ADMIN && email === ADMIN) {
      user = { email, name: null, body: SYSADMIN, role: 'manager', created_at: clock.now() };
      await store.insert('users', { ...user });
    }
    // מנהל המערכת אינו שייך לאף צוות: תמיד בהרשאת מנהל, והגוף שלו הוא "מנהל מערכת".
    const owner = !!user && !!ADMIN && email === ADMIN;
    // משתמש שמנהל אינטגרציה ביקש להוסיף, ומנהל המערכת עוד לא אישר: עדיין לא נכנס.
    if (user && user.pending && !owner) return { email, user: null, waiting: true };
    if (user) user.owner = owner;
    if (owner && (user.body !== SYSADMIN || user.role !== 'manager')) {
      await store.update('users', email, { body: SYSADMIN, role: 'manager' });
      user = { ...user, body: SYSADMIN, role: 'manager' };
    }
    // "לפעול בתור": מנהל המערכת יכול לבצע פעולות בשם כל סוג משתמש, למשל כשגוף לא מעדכן את החלק שלו.
    // הפעולה נבדקת בהרשאות של אותו סוג משתמש, ונרשמת ביומן כ"<מנהל המערכת> בשם <הגוף>".
    if (owner && actAs && ROLES[actAs.role] && BODIES.includes(actAs.body)) user = { ...user, role: actAs.role, body: actAs.body, name: `${user.name || user.email} בשם ${actAs.body}`, acting: true, owner: false };
    return { email, user };
  }

  // ---- עזרי נתונים ----
  // השלבים של פרויקט, לפי מזהה השלב (כך המסד החזיר אותם, דרך האינדקס על project_id, step_id).
  async function loadSteps(pid) {
    const rows = (await store.list('steps', { project_id: pid })).sort(by('step_id'));
    return Object.fromEntries(rows.map((r) => [r.step_id, r]));
  }
  async function setting(key) {
    const row = await store.get('settings', key);
    return row ? JSON.parse(row.value) : null;
  }
  const holidays = async () => (await setting('holidays')) || [];
  const logOp = (pid, ref, t, kind, user, d) => ({ op: 'insert', table: 'log', row: { project_id: pid, ref, d: d || clock.today(), t, kind: kind || null, by: who(user), at: clock.now() } });
  const histOp = (pid, sid, cur, user, at, grp, label) => ({ op: 'insert', table: 'history', row: { project_id: pid, step_id: sid, grp, prev: cur && cur.step_id ? JSON.stringify(cur) : null, after_at: at, label, email: user.email } });
  function stepOp(pid, sid, cur, patch, user, at = clock.now()) {
    const n = { status: null, start: null, end: null, ball: null, exp: null, approved_at: null, approved_by: null, still_at: null, plan_min: null, plan_max: null, plan_start: null, ...cur, ...patch };
    return { op: 'put', table: 'steps', row: { project_id: pid, step_id: sid, ...pick(n, STEP_COLS), updated_by: who(user), updated_at: at } };
  }
  // סדר הכתיבות: קודם הנתונים עצמם (שלב, תאריך פתיחה), אחר כך היסטוריית הביטול, ובסוף שורות היומן.
  // באחסון בלי טרנזקציות (SharePoint), הפסקה באמצע משאירה לכל היותר שינוי בלי שורת יומן, ולא שורת יומן בלי שינוי.
  // שורות היומן נשארות בסדר המקורי ביניהן, כי המזהה שלהן קובע את סדר ההצגה.
  const ordered = (ops) => [...ops.filter((o) => o.table !== 'history' && o.table !== 'log'), ...ops.filter((o) => o.table === 'history'), ...ops.filter((o) => o.table === 'log')];

  // ---- פעולות על שלב ----
  async function stepAction(user, pid, sid, body) {
    const d = def(sid);
    if (!d) return fail(404, 'שלב לא קיים');
    const project = await store.get('projects', pid);
    if (!project) return fail(404, 'פרויקט לא קיים');
    const st = await loadSteps(pid);
    const cur = st[sid] || {};
    if (!canEdit(user, d, cur)) return fail(403, 'אין לך הרשאה לעדכן את השלב הזה');
    const today = clock.today();
    const date = body.date ?? today;
    if (!isDate(date) || date > today) return fail(400, 'תאריך לא תקין. אי אפשר לרשום תאריך עתידי');
    const ops = [];
    const at = clock.now();
    let label = '';
    const note = (t, kind, dd) => { label = t; ops.push(logOp(pid, sid, t, kind, user, dd)); };
    const par = isPar(sid);

    switch (body.action) {
      case 'start':
        if (d.side === 'gate') return fail(400, 'שער מאשרים, לא מתחילים');
        if (!par && !canStart(d, st)) return fail(409, 'אי אפשר להתחיל: שלב קודם או שער עוד לא הושלמו');
        // הכדור עובר מיד לתחנה השנייה במסלול הקבוע של השלב (אם יש), למשל מצוות היבוא אל שליחים או אל המתנה ללקוח.
        ops.push(stepOp(pid, sid, cur, { status: 'doing', start: date, end: null, still_at: null, ball: (d.route || [])[1] || null }, user, at));
        note(`השלב התחיל (${il(date)})` + ((d.route || [])[1] ? `, הכדור עבר אל ${d.route[1] === CUSTOMER ? 'המתנה ללקוח' : d.route[1]}` : ''), 'status');
        break;
      case 'pass': {
        // העברת הכדור לתחנה הבאה במסלול הקבוע. רק מי שמחזיק בכדור, או מנהל האינטגרציה.
        if (cur.status !== 'doing') return fail(400, 'השלב לא בתהליך');
        const from = holder(d, cur), to = nextHop(d, cur);
        if (!to) return fail(400, 'זו התחנה האחרונה במסלול. נשאר לסגור את השלב');
        if (user.role !== 'manager' && from !== user.body) return fail(403, `הכדור אצל ${from}, לא אצלך`);
        if (cur.start && date < cur.start) return fail(400, 'ההעברה לפני תחילת השלב');
        ops.push(stepOp(pid, sid, cur, { ball: to }, user, at));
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
        ops.push(stepOp(pid, sid, cur, { status: 'done', start: cur.start || date, end: date, still_at: null, ball: null }, user, at));
        note(`השלב הסתיים (${il(date)})`, 'status');
        break;
      case 'reset': {
        const after = STEPS.filter((s) => s.deps.includes(sid)).some((s) =>
          s.side === 'gate' ? st[s.id]?.approved_at : (st[s.id]?.status || 'todo') !== 'todo');
        if (after) return fail(409, 'אי אפשר להחזיר: שלב או שער שתלויים בו כבר התקדמו');
        ops.push(stepOp(pid, sid, cur, { status: 'todo', start: null, end: null, exp: null, still_at: null, ball: null }, user, at));
        note('השלב הוחזר ל"לא התחיל"', 'status');
        break;
      }
      case 'approve':
        if (d.side !== 'gate') return fail(400, 'רק שער אפשר לאשר');
        if (gateState(d, st) !== 'ready') return fail(409, 'השער עוד לא מוכן לאישור, או שכבר אושר');
        ops.push(stepOp(pid, sid, cur, { approved_at: date, approved_by: who(user) }, user, at));
        note(`השער אושר על ידי ${who(user)} (${il(date)})`, 'gate');
        break;
      case 'unapprove': {
        if (d.side !== 'gate' || !cur.approved_at) return fail(400, 'השער לא מאושר');
        const after = STEPS.filter((s) => s.deps.includes(sid)).some((s) => (st[s.id]?.status || 'todo') !== 'todo' || st[s.id]?.approved_at);
        if (after) return fail(409, 'אי אפשר לבטל: שלב שאחרי השער כבר התחיל');
        ops.push(stepOp(pid, sid, cur, { approved_at: null, approved_by: null }, user, at));
        note('אישור השער בוטל', 'gate');
        break;
      }
      case 'ball': {
        const to = body.to;
        if (to !== CUSTOMER && !BODIES.includes(to)) return fail(400, 'גוף לא מוכר');
        const from = holder(d, cur) || d.body || '';
        if (to === from) return ok({ ok: true });
        ops.push(stepOp(pid, sid, cur, { ball: to }, user, at));
        note(`הכדור עבר אל ${to}` + (from ? ` (מ${from})` : ''), 'ball');
        break;
      }
      case 'exp': {
        const n = body.days === null || body.days === '' ? null : Number(body.days);
        if (n !== null && (!Number.isInteger(n) || n < 1 || n > 120)) return fail(400, 'מספר ימים לא תקין');
        ops.push(stepOp(pid, sid, cur, { exp: n }, user, at));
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
        ops.push(stepOp(pid, sid, cur, { plan_min: mn, plan_max: mx, plan_start: ps }, user, at));
        note(mn === null && mx === null && !ps ? 'התכנון הוחזר לבייסליין' : `התכנון שונה: ${effMin} עד ${effMax ?? 'ללא מקסימום'} ימי עבודה${ps ? ', לא לפני ' + il(ps) : ''}`, 'plan');
        break;
      }
      case 'still':
        if (cur.status !== 'doing') return fail(400, 'השלב לא בתהליך');
        ops.push(stepOp(pid, sid, cur, { still_at: today }, user, at));
        note('נבדק: השלב עדיין בתהליך', 'check');
        break;
      default:
        return fail(400, 'פעולה לא מוכרת');
    }
    ops.push(histOp(pid, sid, cur, user, at, clock.uuid(), `${d.name}: ${label}`));
    // תאריך בדיעבד שמוקדם מפתיחת הפרויקט: מנהל האינטגרציה מקדים בכך את הפתיחה, כמו בהזנה בדיעבד.
    if (['start', 'finish', 'approve'].includes(body.action) && date < project.start) {
      if (user.role !== 'manager') return fail(400, `התאריך מוקדם מפתיחת הפרויקט (${il(project.start)})`);
      ops.push({ op: 'update', table: 'projects', key: pid, patch: { start: date } });
      ops.push(logOp(pid, 'projlog', `תאריך הפתיחה הוקדם ל־${il(date)} בעקבות עדכון בדיעבד`, 'project', user));
    }
    await store.batch(ordered(ops));
    return ok({ ok: true });
  }

  // ---- קבצים מצורפים ----
  // שלושה סוגי העלאה: קובץ רגיל (מנהל), קובץ למילוי (מנהל, עם גוף שצריך להחזיר), והחזרת קובץ מלא (הגוף שהתבקש, או מנהל).
  async function uploadFile(up, user, pid, sid) {
    const lib = pid === LIB;
    const d = def(sid);
    if (lib ? sid !== 'library' : !d && sid !== 'projlog') return fail(404, 'שלב לא קיים');
    if (!lib && !(await store.get('projects', pid))) return fail(404, 'פרויקט לא קיים');
    const replyTo = Number(up.replyTo) || null;
    let returnBody = null;
    try { returnBody = decodeURIComponent(up.returnBody || '') || null; } catch { /* כותרת לא תקינה: נשארים בלי גוף חוזר */ }
    let orig = null;
    if (replyTo) {
      orig = await store.get('files', replyTo);
      if (orig && (orig.project_id !== pid || orig.step_id !== sid)) orig = null;
      if (!orig || !orig.return_body) return fail(400, 'הקובץ המקורי לא נמצא או לא ממתין להשלמה');
      if (user.role !== 'manager' && !(user.role === 'member' && user.body === orig.return_body)) return fail(403, `רק ${orig.return_body} או מנהל האינטגרציה מחזירים את הקובץ הזה`);
      returnBody = null;
    } else {
      if (user.role !== 'manager') return fail(403, 'רק מנהל האינטגרציה מצרף קבצים');
      if (returnBody && (lib || !BODIES.includes(returnBody))) return fail(400, 'גוף לא מוכר');
    }
    let name = '';
    try { name = decodeURIComponent(up.fileName || '').trim(); } catch { /* שם לא תקין: נשאר ריק ונדחה בהמשך */ }
    name = [...name].map((ch) => (ch < ' ' || '\\/"<>|:*?'.includes(ch) ? '_' : ch)).join('').slice(0, 150);
    const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
    if (!name || !FILE_EXT.includes(ext)) return fail(400, 'סוג הקובץ לא נתמך. אפשר לצרף: ' + FILE_EXT.join(', '));
    const bytes = up.bytes || new Uint8Array(0);
    if (!bytes.byteLength) return fail(400, 'הקובץ ריק');
    if (bytes.byteLength > FILE_MAX) return fail(413, 'הקובץ גדול מדי. הגודל המרבי הוא 10MB');
    // סדר הכתיבות: הקובץ (שורה ותוכן כיחידה אחת), ורק אחריו שורת היומן.
    const id = await files.create({ project_id: pid, step_id: sid, name, size: bytes.byteLength, by: who(user), at: clock.now(), return_body: returnBody, reply_to: replyTo }, bytes);
    if (!lib) {
      const t = replyTo ? `הוחזר קובץ מלא: ${name} (במענה ל"${orig.name}")` : returnBody ? `צורף קובץ למילוי: ${name}. ממתין להשלמה מ${returnBody}` : `צורף קובץ: ${name}`;
      await store.insert('log', logOp(pid, sid, t, 'file', user).row);
    }
    return ok({ id, name });
  }

  async function downloadFile(id) {
    const f = await store.get('files', id);
    if (!f) return fail(404, 'הקובץ לא נמצא');
    const bytes = (await files.read(id)) || new Uint8Array(0);
    return { status: 200, file: { name: f.name, size: f.size, bytes } };
  }

  // ---- הזנה בדיעבד: עדכון של כמה שלבים יחד, עם בדיקת עקביות על התוצאה כולה ----
  async function retro(user, pid, body) {
    const project = await store.get('projects', pid);
    if (!project) return fail(404, 'פרויקט לא קיים');
    const st = await loadSteps(pid);
    const today = clock.today();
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
      const good = (x) => x == null || x === '' || (isDate(x) && x <= today);
      let patch;
      if (d.side === 'gate') {
        if (!good(it.approved_at)) return fail(400, `תאריך לא תקין ב"${d.name}"`);
        patch = it.approved_at ? { approved_at: it.approved_at, approved_by: cur.approved_by || who(user) } : { approved_at: null, approved_by: null };
      } else {
        if (!['todo', 'doing', 'done'].includes(it.status) || !good(it.start) || !good(it.end)) return fail(400, `נתון לא תקין ב"${d.name}"`);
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
    const at = clock.now(), grp = clock.uuid();
    const ops = patches.flatMap(([id, cur, patch]) => [stepOp(pid, id, cur, patch, user, at), histOp(pid, id, cur, user, at, grp, `הזנה בדיעבד (${patches.length} שלבים)`)]);
    if (earliest < project.start) {
      ops.push({ op: 'update', table: 'projects', key: pid, patch: { start: earliest } });
      ops.push(logOp(pid, 'projlog', `תאריך הפתיחה הוקדם ל־${il(earliest)} בעקבות הזנה בדיעבד`, 'project', user));
    }
    ops.push(logOp(pid, 'projlog', `הזנה בדיעבד: ${patches.length} שלבים עודכנו על ידי ${who(user)}`, 'retro', user));
    await store.batch(ordered(ops));
    return ok({ ok: true, start: earliest });
  }

  // ---- ביטול הפעולה האחרונה של המשתמש עצמו ----
  async function lastAction(user, pid) {
    const rows = await store.list('history', { project_id: pid, email: user.email, undone: 0 });
    return rows.sort(by('-id'))[0] || null;
  }
  async function undo(user, pid) {
    const h = await lastAction(user, pid);
    if (!h) return fail(409, 'אין פעולה לביטול');
    const rows = (await store.list('history', { grp: h.grp })).sort(by('id'));
    const st = await loadSteps(pid);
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
    // סדר הכתיבות: קודם מסמנים שהפעולה בוטלה, אחר כך משחזרים את השלבים, ובסוף היומן.
    // הפסקה אחרי הסימון משאירה את השלב כמו שהוא (אפשר לתקן ידנית). בסדר ההפוך, ביטול חלקי היה נשאר תקוע לתמיד בראש הרשימה.
    const ops = rows.map((r) => ({ op: 'update', table: 'history', key: r.id, patch: { undone: 1 } }));
    for (const r of rows) {
      if (r.prev) { const prev = JSON.parse(r.prev); ops.push(stepOp(pid, r.step_id, {}, prev, user, prev.updated_at)); }
      else ops.push({ op: 'remove', table: 'steps', match: { project_id: pid, step_id: r.step_id } });
    }
    ops.push(logOp(pid, rows.length === 1 ? h.step_id : 'projlog', `בוטלה פעולה: ${h.label}`, 'undo', user));
    await store.batch(ops);
    return ok({ ok: true });
  }

  // ---- ליד ונתונים מסחריים ----
  // בדיקת השדות של לקוח. מחזיר { error } או { v } עם הערכים לשמירה.
  // אבני הדרך אינטגרציה ותחילת פעילות: מנהל האינטגרציה בלבד. "עדכון אחרון" של אבן דרך מתמלא כשמשהו בה השתנה.
  function leadFields(body, user, cur) {
    const str = (x, max) => String(x ?? '').trim().slice(0, max);
    const num = (x, max) => { if (x === null || x === undefined || x === '') return null; const k = Number(x); return Number.isInteger(k) && k >= 0 && k <= max ? k : NaN; };
    const mgr = user.role === 'manager', today = clock.today(), old = cur ? normalizeLead(cur).ms : null;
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
      vol_now: num(body.vol_now, 1e8), vol_conf: VOL_CONF[body.vol_conf] ? body.vol_conf : null, vol_horizon: str(body.vol_horizon, 120) || null,
      mix: MIXES.includes(body.mix) ? body.mix : null, go_live: body.go_live || null,
      next_step: str(body.next_step, 300) || null, waiting_on: str(body.waiting_on, 200) || null, need: str(body.need, 2000) || null, mgmt_notes: str(body.mgmt_notes, 3000) || null,
      live_at: mgr ? body.live_at || null : cur?.live_at || null, ms: JSON.stringify(ms),
      vol_min: null, vol_max: null, notes: null, // שדות הגרסה הראשונה מתרוקנים בשמירה, הערכים עברו לשדות החדשים
    };
    if (!v.name) return { error: 'חסר שם לקוח' };
    if ([v.volm_min, v.volm_max, v.vol_now, v.revenue].some((x) => Number.isNaN(x))) return { error: `${v.name}: נפח והכנסה הם מספרים שלמים, בלי פסיקים` };
    if (v.volm_min !== null && v.volm_max !== null && v.volm_max < v.volm_min) return { error: `${v.name}: הנפח המקסימלי קטן מהמינימלי` };
    if (badDate || (v.go_live && !isDate(v.go_live)) || (v.live_at && !isDate(v.live_at))) return { error: `${v.name}: תאריך לא תקין` };
    return { v };
  }
  const leadInsert = (id, pid, v, byWho, now) => ({ op: 'insert', table: 'leads', row: { id, project_id: pid, ...pick(v, LEAD_COLS), created_by: byWho, created_at: now, updated_by: byWho, updated_at: now } });
  const leadUpdate = (id, v, byWho, now) => ({ op: 'update', table: 'leads', key: id, patch: { ...pick(v, LEAD_COLS), updated_by: byWho, updated_at: now } });
  const newId = (p) => p + clock.uuid().slice(0, 8);

  // ---- ניתוב ----
  async function handle({ email = null, name = null, method = 'GET', path = '/', body = {}, actAs = null, foreign = false, upload = null } = {}) {
    const plan = (await setting('plan')) || {};
    applyPlan(plan); // התכנון המקורי שמנהל המערכת שינה, לפני כל חישוב
    const { user, waiting } = await currentUser(email, name, copilot ? null : actAs);
    if (!email) return fail(401, 'נדרשת כניסה');
    const m = method;
    // בקשות כתיבה מתקבלות רק מהאתר עצמו.
    if (m !== 'GET' && foreign) return fail(403, 'מקור לא מורשה');
    if (path === '/me' && m === 'GET') return ok({ email, user, waiting: !!waiting });
    // הרשמה עצמית (קופיילוט): משתמש שאינו רשום בוחר גוף, ונוצרת בקשה שממתינה לאישור מנהל האינטגרציה.
    if (copilot && path === '/me/register' && m === 'POST') {
      if (user || waiting) return fail(409, 'הכתובת שלך כבר רשומה במערכת');
      const b = body?.body;
      if (!BODIES.includes(b) || NO_SELF_REGISTER.includes(b)) return fail(400, 'גוף לא מוכר');
      await store.insert('users', { email, name: String(name || '').trim() || null, body: b, role: 'member', created_at: clock.now(), pending: 1, requested_by: 'הרשמה עצמית' });
      return ok({ ok: true, pending: true });
    }
    if (!user) return fail(403, waiting ? 'הכתובת שלך ממתינה לאישור של מנהל המערכת' : 'הכתובת שלך לא רשומה במערכת. פנה למנהל האינטגרציה');
    const manager = user.role === 'manager';
    let r;
    // קבצים: גוף הבקשה הוא הקובץ עצמו.
    if ((r = path.match(/^\/projects\/([\w-]+)\/steps\/(\w+)\/files$/)) && m === 'POST') return uploadFile(upload || {}, user, r[1], r[2]);
    if ((r = path.match(/^\/files\/(\d+)$/))) {
      if (m === 'GET') return downloadFile(Number(r[1]));
      if (m === 'DELETE') {
        if (!manager) return fail(403, 'רק מנהל האינטגרציה מוחק קבצים');
        const f = await store.get('files', Number(r[1]));
        if (!f) return fail(404, 'הקובץ לא נמצא');
        // הסרת קובץ מסירה גם את הקבצים שהוחזרו במענה לו. סדר הכתיבות: התשובות, הקובץ עצמו, ובסוף היומן.
        for (const x of await store.list('files', { reply_to: f.id })) await files.remove(x.id);
        await files.remove(f.id);
        if (f.project_id !== LIB) await store.insert('log', logOp(f.project_id, f.step_id, `הוסר קובץ: ${f.name}`, 'file', user).row);
        return ok({ ok: true });
      }
    }

    // המשתמש לחץ "דלג על המדריך": לא מציגים לו אותו שוב אוטומטית.
    if (path === '/me/guide' && m === 'POST') {
      await store.update('users', user.email, { guide_done: body.done ? 1 : 0 });
      return ok({ ok: true });
    }

    if (path === '/bootstrap' && m === 'GET') {
      const projects = (await store.list('projects')).sort(by('-created_at'));
      // מבט ההנהלה: רק למנהל האינטגרציה, לתפקיד צפייה ולמי שמסווג כהנהלה.
      const mgmt = manager || user.role === 'viewer' || user.body === 'הנהלה';
      // מסך הבית מציג לכל משתמש את השלב הנוכחי של כל פרויקט ואת מה שמחכה לו, ולכן מצב השלבים נשלח לכולם (כל משתמש רשום רואה את כל הפרויקטים).
      const allSteps = await store.list('steps');
      const allFiles = (await store.list('files')).sort(by('id'));
      const replied = new Set(allFiles.map((x) => x.reply_to).filter((x) => x != null));
      const pending = allFiles.filter((f) => f.return_body != null && f.project_id !== LIB && !replied.has(f.id)).map((f) => pick(f, ['id', 'project_id', 'step_id', 'name', 'by', 'at', 'return_body']));
      const allUsers = await store.list('users');
      const users = manager ? [...allUsers].sort(by('body', 'email')) : [];
      const contacts = allUsers.filter((u) => !u.pending).sort(by('body')).map((u) => pick(u, ['email', 'name', 'body']));
      const owner = copilot ? !!user.owner : !!ADMIN && user.email === ADMIN;
      const feedback = owner ? (await store.list('feedback')).sort(by('done', '-id')).slice(0, 200) : null;
      const library = allFiles.filter((f) => f.project_id === LIB).sort(by('name')).map((f) => pick(f, ['id', 'name', 'size', 'by', 'at']));
      const templates = (await store.list('templates')).map((t) => ({ ...t, file_ids: JSON.parse(t.file_ids) }));
      // הצנרת המסחרית (נפח וכסף) נשלחת רק להנהלה, למכירות ולמנהל האינטגרציה.
      // ב-SharePoint רשימת הלידים חסומה למי שאינו מורשה. קריאה שנדחתה היא רשימה ריקה, לא תקלה בטעינת המערכת.
      let leads = [];
      if (canSeePipeline(user)) {
        try { leads = (await store.list('leads')).sort(by('created_at')); } catch (e) { if (!isForbidden(e)) throw e; }
      }
      return ok({ user, projects, leads, allSteps, pending, mgmt, users, library, templates, contacts, feedback, adminEmail: manager && !copilot ? config.adminEmail || null : null, plan, sysadmin: copilot ? false : owner, holidays: await holidays(), today: clock.today() });
    }

    if (path === '/projects' && m === 'POST') {
      if (!manager) return fail(403, 'רק מנהל האינטגרציה פותח פרויקט');
      const nm = String(body.name || '').trim();
      if (!nm || nm.length > 80 || !isDate(body.start)) return fail(400, 'חסר שם או תאריך פתיחה');
      const id = newId('p');
      await store.batch([
        { op: 'insert', table: 'projects', row: { id, name: nm, start: body.start, created_by: who(user), created_at: clock.now() } },
        logOp(id, 'projlog', `הפרויקט נפתח על ידי ${who(user)}`, 'project', user),
      ]);
      return ok({ id });
    }

    if ((r = path.match(/^\/projects\/([\w-]+)$/))) {
      const pid = r[1];
      if (m === 'GET') {
        const project = await store.get('projects', pid);
        if (!project) return fail(404, 'פרויקט לא קיים');
        const log = (await store.list('log', { project_id: pid })).sort(by('-id')).slice(0, 500);
        const pfiles = (await store.list('files', { project_id: pid })).sort(by('id')).map((f) => pick(f, ['id', 'step_id', 'name', 'size', 'by', 'at', 'return_body', 'reply_to']));
        const last = user.role === 'viewer' ? null : await lastAction(user, pid);
        return ok({ project, files: pfiles, undo: last ? last.label : null, steps: await loadSteps(pid), log, holidays: await holidays(), today: clock.today() });
      }
      if (m === 'DELETE') {
        if (!manager) return fail(403, 'רק מנהל האינטגרציה מוחק פרויקט');
        // סדר הכתיבות: קודם הלקוח חוזר להיות ליד (הנתונים המסחריים שלו נשארים), אחר כך הקבצים, ההיסטוריה, היומן והשלבים,
        // ושורת הפרויקט אחרונה. הפסקה באמצע משאירה את הפרויקט גלוי, ואפשר פשוט למחוק שוב.
        const linked = (await store.list('leads', { project_id: pid })).map((l) => ({ op: 'update', table: 'leads', key: l.id, patch: { project_id: null } }));
        if (linked.length) await store.batch(linked);
        for (const f of await store.list('files', { project_id: pid })) await files.remove(f.id);
        await store.batch(['history', 'log', 'steps'].map((t) => ({ op: 'remove', table: t, match: { project_id: pid } })).concat({ op: 'remove', table: 'projects', match: pid }));
        return ok({ ok: true });
      }
    }

    if ((r = path.match(/^\/projects\/([\w-]+)\/steps\/(\w+)$/)) && m === 'POST') return stepAction(user, r[1], r[2], body);

    // ייצוא כל נתוני המערכת לקובץ אחד, למשל לקראת מעבר לסביבה אחרת. מנהל האינטגרציה בלבד.
    if (path === '/export' && m === 'GET') {
      if (!manager) return fail(403, 'רק מנהל האינטגרציה מייצא נתונים');
      const out = { exported_at: clock.now(), tables: {} };
      for (const t of EXPORT_TABLES) out.tables[t] = await store.list(t);
      return ok(out);
    }
    // ייבוא לקוחות מקובץ. לקוח ששמו כבר קיים מתעדכן, פרויקט קיים באותו שם מקבל את הנתונים, והשאר נוצרים כלקוחות חדשים.
    if (path === '/leads/import' && m === 'POST') {
      if (!manager) return fail(403, 'רק מנהל האינטגרציה מייבא לקוחות');
      const list = Array.isArray(body.customers) ? body.customers : null;
      if (!list || !list.length || list.length > 500) return fail(400, 'הקובץ לא מכיל רשימת לקוחות תקינה');
      const key = (x) => String(x || '').trim().toLowerCase();
      const leads = await store.list('leads'), projs = (await store.list('projects')).map((p) => pick(p, ['id', 'name']));
      const byName = new Map(leads.map((l) => [key(l.name), l])), linked = new Set(leads.map((l) => l.project_id).filter(Boolean));
      const now = clock.now(), ops = [], count = { created: 0, updated: 0, linked: 0 }, seen = new Set();
      for (const c of list) {
        const k = key(c?.name);
        if (!k || seen.has(k)) return fail(400, k ? `הלקוח "${c.name}" מופיע פעמיים בקובץ` : 'לקוח בלי שם בקובץ');
        seen.add(k);
        const cur = byName.get(k) || null, f = leadFields(c, user, cur);
        if (f.error) return fail(400, f.error);
        if (cur) { if (cur.project_id) f.v.state = 'lead'; ops.push(leadUpdate(cur.id, f.v, who(user), now)); count.updated++; continue; }
        const p = projs.find((x) => key(x.name) === k && !linked.has(x.id));
        if (p) { f.v.name = p.name; f.v.state = 'lead'; count.linked++; } else count.created++;
        ops.push(leadInsert(newId('l'), p ? p.id : null, f.v, who(user), now));
      }
      await store.batch(ops);
      return ok(count);
    }
    // ליד חדש, או נתונים מסחריים לפרויקט קיים (project_id). מזין: מנהל המכירות או מנהל האינטגרציה.
    if (path === '/leads' && m === 'POST') {
      if (!canEditLead(user)) return fail(403, 'רק מכירות או מנהל האינטגרציה מזינים ליד');
      let pid = null;
      if (body.project_id) {
        const p = await store.get('projects', String(body.project_id));
        if (!p) return fail(404, 'פרויקט לא קיים');
        if ((await store.list('leads', { project_id: String(body.project_id) })).length) return fail(409, 'לפרויקט הזה כבר יש נתונים מסחריים');
        pid = String(body.project_id); body.name = p.name;
      }
      const f = leadFields(body, user, null);
      if (f.error) return fail(400, f.error);
      const id = newId('l');
      await store.batch([leadInsert(id, pid, f.v, who(user), clock.now())]);
      return ok({ id });
    }
    if ((r = path.match(/^\/leads\/(\w+)$/))) {
      let lead;
      // רשימת הלידים חסומה (SharePoint): מי שלא רשאי לקרוא אותה גם לא רשאי לשנות בה.
      try { lead = await store.get('leads', r[1]); } catch (e) {
        if (!isForbidden(e)) throw e;
        if (m === 'PUT') return fail(403, 'רק מכירות או מנהל האינטגרציה מעדכנים ליד');
        if (m === 'DELETE') return fail(403, 'רק מנהל האינטגרציה מוחק ליד');
        lead = null;
      }
      if (!lead) return fail(404, 'הליד לא נמצא');
      if (m === 'PUT') {
        if (!canEditLead(user)) return fail(403, 'רק מכירות או מנהל האינטגרציה מעדכנים ליד');
        const f = leadFields(body, user, lead);
        if (f.error) return fail(400, f.error);
        if (lead.project_id) f.v.state = 'lead'; // לקוח שכבר באינטגרציה אינו "ירד מהפרק"
        await store.batch([leadUpdate(lead.id, f.v, who(user), clock.now())]);
        return ok({ ok: true });
      }
      if (m === 'DELETE') {
        if (!manager) return fail(403, 'רק מנהל האינטגרציה מוחק ליד');
        await store.remove('leads', lead.id);
        return ok({ ok: true });
      }
    }
    // "הפך לאינטגרציה": נפתח פרויקט על שם הליד, והשעון של האינטגרציה מתחיל מתאריך הפתיחה. מנהל האינטגרציה בלבד.
    if ((r = path.match(/^\/leads\/(\w+)\/convert$/)) && m === 'POST') {
      if (!manager) return fail(403, 'רק מנהל האינטגרציה פותח אינטגרציה');
      const lead = await store.get('leads', r[1]);
      if (!lead) return fail(404, 'הליד לא נמצא');
      if (lead.project_id) return fail(409, 'הליד כבר הפך לאינטגרציה');
      if (!isDate(body.start)) return fail(400, 'חסר תאריך פתיחה');
      const id = newId('p'), now = clock.now();
      // סדר הכתיבות: הפרויקט לפני הקישור של הליד אליו, כדי שליד לא יצביע אף פעם על פרויקט שלא קיים.
      await store.batch([
        { op: 'insert', table: 'projects', row: { id, name: lead.name, start: body.start, created_by: who(user), created_at: now } },
        { op: 'update', table: 'leads', key: lead.id, patch: { project_id: id, state: 'lead', updated_by: who(user), updated_at: now } },
        logOp(id, 'projlog', `הליד הפך לאינטגרציה. הפרויקט נפתח על ידי ${who(user)}`, 'project', user),
      ]);
      return ok({ id });
    }

    if ((r = path.match(/^\/projects\/([\w-]+)\/log$/)) && m === 'POST') {
      if (user.role === 'viewer') return fail(403, 'אין הרשאת כתיבה');
      const t = String(body.t || '').trim();
      const ref = body.ref === 'projlog' || def(body.ref) ? body.ref : null;
      if (!t || t.length > 1000 || !ref) return fail(400, 'הערה ריקה או ארוכה מדי');
      if (!(await store.get('projects', r[1]))) return fail(404, 'פרויקט לא קיים');
      await store.insert('log', logOp(r[1], ref, t, body.kind === 'reminder' ? 'reminder' : 'note', user).row);
      return ok({ ok: true });
    }

    if ((r = path.match(/^\/projects\/([\w-]+)\/retro$/)) && m === 'POST') return retro(user, r[1], body);
    if ((r = path.match(/^\/projects\/([\w-]+)\/undo$/)) && m === 'POST') {
      if (user.role === 'viewer') return fail(403, 'אין הרשאת כתיבה');
      return undo(user, r[1]);
    }

    if ((r = path.match(/^\/templates\/(\w+)$/))) {
      if (!manager) return fail(403, 'רק מנהל האינטגרציה עורך תבניות מייל');
      if (!def(r[1])) return fail(404, 'שלב לא קיים');
      if (m === 'DELETE') { await store.remove('templates', r[1]); return ok({ ok: true }); }
      if (m === 'PUT') {
        const subject = String(body.subject || '').trim(), text = String(body.body || '').trim();
        const ids = []; // תבנית מייל היא טקסט בלבד. צירוף קבצים הוסר לבקשת אביחי (12.11.2026).
        if (!subject || subject.length > 200 || !text || text.length > 20000) return fail(400, 'חסר נושא או נוסח, או שהם ארוכים מדי');
        await store.put('templates', { step_id: r[1], subject, body: text, file_ids: JSON.stringify(ids), by: who(user), at: clock.now() });
        return ok({ ok: true });
      }
    }

    // משוב על המערכת: כל משתמש שולח, רק בעל המערכת רואה (בקופיילוט: מנהל האינטגרציה).
    if (path === '/feedback' && m === 'POST') {
      const t = String(body.text || '').trim();
      if (!t || t.length > 2000) return fail(400, 'משוב ריק או ארוך מדי');
      await store.insert('feedback', { email: user.email, name: user.name, body: user.body, tab: String(body.tab || '').slice(0, 20), text: t, at: clock.now() });
      return ok({ ok: true });
    }
    if ((r = path.match(/^\/feedback\/(\d+)$/))) {
      if (copilot ? !user.owner : !ADMIN || user.email !== ADMIN) return fail(403, 'אין הרשאה');
      if (m === 'POST') await store.update('feedback', Number(r[1]), { done: body.done ? 1 : 0 });
      if (m === 'DELETE') await store.remove('feedback', Number(r[1]));
      return ok({ ok: true });
    }

    // התכנון המקורי של השלבים, לכל הפרויקטים. מנהל המערכת בלבד (בקופיילוט: מנהל האינטגרציה). שומרים רק מה ששונה מברירת המחדל.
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
      await store.put('settings', { key: 'plan', value: JSON.stringify(out) });
      return ok({ plan: out });
    }

    if (path === '/holidays' && m === 'PUT') {
      if (!manager) return fail(403, 'רק מנהל האינטגרציה מעדכן חגים');
      const list = [...new Set((body.holidays || []).filter(isDate))].sort();
      await store.put('settings', { key: 'holidays', value: JSON.stringify(list) });
      return ok({ holidays: list });
    }

    if (path === '/users' && m === 'POST') {
      if (!manager) return fail(403, 'רק מנהל האינטגרציה מנהל משתמשים');
      const e = String(body.email || '').trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) || !BODIES.includes(body.body) || !ROLES[body.role]) return fail(400, 'מייל, גוף או תפקיד לא תקינים');
      if (e === user.email) return fail(400, 'את המשתמש שלך אי אפשר לשנות מכאן');
      const nm = String(body.name || '').trim() || null, now = clock.now();
      const existing = await store.get('users', e);
      // רק מנהל המערכת מוסיף ומשנה משתמשים ישירות, ורק הוא מגדיר מנהלי אינטגרציה.
      if (user.owner) {
        // בקופיילוט יש מנהל אינטגרציה אחד בלבד, זה שהוגדר בהגדרות.
        if (copilot && body.role === 'manager') return fail(403, 'במערכת יש מנהל אינטגרציה אחד בלבד');
        if (existing) await store.update('users', e, { name: nm, body: body.body, role: body.role, pending: 0 });
        else await store.insert('users', { email: e, name: nm, body: body.body, role: body.role, created_at: now, pending: 0 });
        return ok({ ok: true });
      }
      // מנהל אינטגרציה: רק בקשה להוספת חבר צוות או צופה. המשתמש לא נכנס עד שמנהל המערכת מאשר.
      if (body.role === 'manager') return fail(403, 'מנהלי אינטגרציה מוגדרים רק על ידי מנהל המערכת. שלחו אליו בקשה במייל');
      if (existing && !existing.pending) return fail(409, 'המשתמש כבר רשום. שינוי בגוף או בתפקיד שלו נעשה רק על ידי מנהל המערכת');
      if (existing) await store.update('users', e, { name: nm, body: body.body, role: body.role, requested_by: who(user) });
      else await store.insert('users', { email: e, name: nm, body: body.body, role: body.role, created_at: now, pending: 1, requested_by: who(user) });
      return ok({ ok: true, pending: true });
    }
    if (path === '/users/approve' && m === 'POST') {
      if (!user.owner) return fail(403, 'רק מנהל המערכת מאשר משתמשים');
      await store.update('users', String(body.email || '').toLowerCase(), { pending: 0 });
      return ok({ ok: true });
    }
    if ((r = path.match(/^\/users\/(.+)$/)) && m === 'DELETE') {
      if (!manager) return fail(403, 'רק מנהל האינטגרציה מנהל משתמשים');
      const e = decodeURIComponent(r[1]).toLowerCase();
      if (e === user.email) return fail(400, 'אי אפשר להסיר את עצמך');
      // מנהל אינטגרציה יכול רק לבטל בקשה שעוד לא אושרה. הסרת משתמש פעיל: מנהל המערכת בלבד.
      if (!user.owner) {
        const row = await store.get('users', e);
        if (row && !row.pending) return fail(403, 'הסרת משתמש פעיל נעשית רק על ידי מנהל המערכת');
      }
      await store.remove('users', e);
      return ok({ ok: true });
    }

    return fail(404, 'לא נמצא');
  }

  return { handle };
}
