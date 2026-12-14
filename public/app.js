import { STEPS, PAR, BODIES, PHASES, ROLES, CUSTOMER, IMPORT, def, canEdit, holder, nextHop, applyPlan, defaultPlan } from '/shared/model.js';
import { baseUs, eff, schedule, summary, zone, elapsed, canStart, gateState, isComplete, quietDays, isStuck, needsReminder, risks, autofill, workdays } from '/shared/calc.js';
import { mapTime } from '/map.js';
import { MILESTONES, MS_STATUS, COURTS, MIXES, VOL_CONF, MANAGER_ONLY_MS, msClosed, canSeePipeline, canEditLead, customers, totals, movements, weekly, daysAgo, perDay } from '/shared/pipeline.js';
import { MODE } from '/config.js';

// מצב קופיילוט: אין שרת. כל קריאה לנתונים עוברת אל BE (adapters/index.js), שמריץ את הלוגיקה בדפדפן.
const COPILOT = MODE === 'copilot';
let BE = null;
// גופים שלא בוחרים בהרשמה עצמית. רק מנהל האינטגרציה משייך אליהם.
const NO_SELF_REGISTER = ['הנהלה', 'מכירות'];

const S = { drawer: '', dtab: 'log', stepFilter: 'all', openPh: null, sysadmin: false, real: null, viewAs: JSON.parse(sessionStorage.getItem('it.viewas') || 'null'), side: localStorage.getItem('it.side') || 'full', contacts: [], feedback: null, nudge: [], planEdit: '', templates: [], tplEdit: '', library: [], allSteps: [], leads: [], showDropped: false, retro: null, dismissed: JSON.parse(localStorage.getItem('it.dismiss') || '[]'), user: null, projects: [], users: [], holidays: [], today: '', pid: localStorage.getItem('it.pid'), data: null, tab: sessionStorage.getItem('it.tab') || 'home', homeTab: localStorage.getItem('it.hometab') || 'tiles', mapView: localStorage.getItem('it.mapview') || 'time', mapDeps: false, mapBase: false, mapPar: false, pending: [], mine: localStorage.getItem('it.mine') === '1', logRef: '' };
const app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (d) => (d ? d.slice(8, 10) + '.' + d.slice(5, 7) + '.' + d.slice(0, 4) : '');
const days = (n) => (n === 1 ? 'יום עבודה אחד' : `${n} ימי עבודה`);
const plan = (s) => (s.max == null ? `${days(s.min)} לפחות` : s.min === s.max ? (s.min === 0 ? 'באותו יום' : days(s.min)) : s.min === 0 ? `באותו יום, ועד ${days(s.max)}` : `בין ${s.min} ל־${s.max} ימי עבודה`);

function toast(msg, err, undo) {
  const t = document.getElementById('toast');
  t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button id="toastundo">ביטול</button>' : ''}`; t.className = 'show' + (err ? ' err' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.className = ''), err ? 6000 : undo ? 7000 : 2800);
}
// Escape (ובנייד גם "חזרה") דרך CloseWatcher של הדפדפן, בלי להאזין ישירות למקלדת. מחזיר פונקציה שמבטלת את ההאזנה.
// בדפדפן שאין בו CloseWatcher סוגרים בלחיצה על הכפתור או מחוץ לחלון.
const onEsc = (fn) => { if (!('CloseWatcher' in window)) return () => {}; const w = new window.CloseWatcher(); w.onclose = fn; return () => w.destroy(); };
// פרויקט חדש מתוך מסך הבית: חלונית קטנה עם שם ותאריך, בלי לעבור לעמוד הניהול.
function newProjectDialog() {
  const d = document.createElement('div'); d.className = 'dlgwrap';
  d.innerHTML = `<form class="dlg" role="dialog" aria-modal="true" aria-label="פרויקט חדש"><b>פרויקט חדש</b><label>שם הלקוח או הפרויקט<input type="text" name="name" required maxlength="80"></label><label>תאריך פתיחה<input type="date" name="start" required value="${S.today}"></label><p>אם הפרויקט כבר רץ, אפשר לבחור תאריך עבר ולהשלים את השלבים ב"הזנה בדיעבד".</p><div class="row"><button class="btn primary">פתיחה</button><button type="button" class="btn" data-no>ביטול</button></div></form>`;
  const done = () => { d.remove(); offEsc(); };
  const offEsc = onEsc(() => done());
  d.addEventListener('click', (e) => { if (e.target.dataset.no !== undefined || e.target === d) done(); });
  d.addEventListener('submit', (e) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); done(); act(async () => { const r = await call('POST', '/projects', f); S.pid = r.id; localStorage.setItem('it.pid', r.id); S.tab = 'now'; S.drawer = ''; }, 'הפרויקט נפתח'); });
  document.body.appendChild(d); d.querySelector('input').focus();
}
// חלון אישור של המערכת, במקום החלון של הדפדפן.
function ask(title, text, okLabel = 'אישור') {
  return new Promise((res) => {
    const d = document.createElement('div'); d.className = 'dlgwrap';
    d.innerHTML = `<div class="dlg" role="alertdialog" aria-modal="true" aria-label="${esc(title)}"><b>${esc(title)}</b>${text ? `<p>${esc(text)}</p>` : ''}<div class="row"><button class="btn primary" data-ok>${esc(okLabel)}</button><button class="btn" data-no>ביטול</button></div></div>`;
    const done = (v) => { d.remove(); offEsc(); res(v); };
    const offEsc = onEsc(() => done(false));
    d.addEventListener('click', (e) => { if (e.target.dataset.ok !== undefined) done(true); else if (e.target.dataset.no !== undefined || e.target === d) done(false); });
    document.body.appendChild(d); d.querySelector('[data-ok]').focus();
  });
}
document.addEventListener('click', (e) => {
  if (e.target.id !== 'toastundo') return;
  document.getElementById('toast').className = '';
  call('POST', `/projects/${S.pid}/undo`, {}).then(() => { toast('הפעולה בוטלה'); return boot(); }).catch((err) => toast(err.message, true));
});
// "לפעול בתור": פעולות כתיבה של מנהל המערכת נשלחות בשם סוג המשתמש שנבחר, והשרת בודק אותן בהרשאות שלו.
const actAs = (method) => (S.viewAs && method !== 'GET' ? { 'X-Act-As': encodeURIComponent(JSON.stringify(S.viewAs)) } : {});
async function call(method, path, body) {
  if (COPILOT) return BE.call(method, path, body);
  const r = await fetch('/api' + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...actAs(method) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || 'שגיאה'), { status: r.status });
  return j;
}

async function boot() {
  try {
    const b = await call('GET', '/bootstrap');
    Object.assign(S, { adminEmail: b.adminEmail, contacts: b.contacts, feedback: b.feedback, templates: b.templates, library: b.library, allSteps: b.allSteps, user: b.user, projects: b.projects, leads: b.leads || [], pending: b.pending || [], users: b.users, holidays: b.holidays, today: b.today });
    applyPlan(b.plan); S.plan = b.plan || {};
    S.sysadmin = !!b.sysadmin; S.real = b.user; S.allReal = b.allSteps; S.usersReal = b.users; S.fbReal = b.feedback; S.leadsReal = b.leads || [];
    applyView();
    // פרויקט שלא קיים (נמחק, או קישור ישן): חוזרים למסך הבית במקום לפתוח פרויקט אחר.
    if (!S.projects.some((p) => p.id === S.pid)) { S.pid = S.projects[0]?.id || null; if (PROJECT_TABS.includes(S.tab)) { S.tab = 'home'; S.drawer = ''; } }
    if (S.pid) await loadProject(); else render();
    loadedAt = Date.now();
    tourAuto();
  } catch (e) {
    if (e.status === 403) {
      const me = await call('GET', '/me').catch(() => ({}));
      if (COPILOT) return accessScreen(me);
      app.innerHTML = `<div class="center"><h1>מעקב אינטגרציה</h1>${me.waiting ? `<p>הכתובת ${esc(me.email || '')} נרשמה, והיא ממתינה לאישור של מנהל המערכת.</p><p>אחרי האישור אפשר יהיה להיכנס. אין צורך להירשם שוב.</p>` : `<p>הכתובת ${esc(me.email || '')} עוד לא רשומה במערכת.</p><p>פנה למנהל האינטגרציה כדי שיוסיף אותך.</p>`}</div>`;
    } else app.innerHTML = `<div class="center"><p>לא הצלחתי לטעון את המערכת. ${esc(e.message)}</p><button class="btn" id="reload">ניסיון נוסף</button></div>`;
  }
}

// מצב קופיילוט: מי שלא רשום בוחר גוף ושולח בקשה, ומי שממתין רואה שהבקשה אצל מנהל האינטגרציה.
function accessScreen(me) {
  const opts = BODIES.filter((b) => !NO_SELF_REGISTER.includes(b)).map((b) => `<option>${esc(b)}</option>`).join('');
  app.innerHTML = `<div class="center"><h1>מעקב אינטגרציה</h1>${me.waiting
    ? `<p>הבקשה של ${esc(me.email || '')} נשלחה, והיא ממתינה לאישור של מנהל האינטגרציה.</p><p>אחרי האישור אפשר יהיה להיכנס. אין צורך להירשם שוב.</p><button class="btn" id="recheck">בדיקה מחדש</button>`
    : `<p>הכתובת ${esc(me.email || '')} עוד לא רשומה במערכת.</p><p>לאיזה גוף אתם שייכים? הבקשה תגיע למנהל האינטגרציה, ואחרי האישור שלו אפשר יהיה להיכנס.</p>
      <form class="inline" id="register"><label>הגוף שלי<select name="body" required><option value="">בחירה</option>${opts}</select></label><button class="btn primary">שליחת בקשה</button></form>`}</div>`;
}
// בעל ההרשאות של מנהל המערכת: בקופיילוט זה מנהל האינטגרציה, ובאתר החי מנהל המערכת כשאינו פועל בתור אחר.
const isOwner = () => (COPILOT ? !!S.real?.owner : S.sysadmin && !S.viewAs);

// מנהל המערכת יכול להיכנס למערכת בתור כל סוג משתמש: לראות מה שהוא רואה, וגם לבצע פעולות בשמו.
function applyView() {
  if (!S.sysadmin || !S.viewAs) { S.viewAs = null; S.user = S.real; S.allSteps = S.allReal; S.users = S.usersReal; S.feedback = S.fbReal; S.leads = S.leadsReal; return; }
  S.user = { email: S.real.email, name: S.real.name, role: S.viewAs.role, body: S.viewAs.body, guide_done: 1 };
  S.allSteps = S.allReal; S.users = S.viewAs.role === 'manager' ? S.usersReal : []; S.feedback = null; S.nudge = []; S.leads = canSeePipeline(S.user) ? S.leadsReal : [];
}
function setView(v) {
  S.viewAs = v; if (v) sessionStorage.setItem('it.viewas', JSON.stringify(v)); else sessionStorage.removeItem('it.viewas');
  applyView(); S.retro = null; S.planEdit = ''; if (S.tab === 'retro') S.tab = 'now'; render();
}
function viewBar() {
  if (!S.sysadmin) return '';
  const v = S.viewAs, roleOpt = [['manager', 'מנהל אינטגרציה'], ['member', 'חבר צוות'], ['viewer', 'הנהלה, צפייה בלבד']];
  return `<div class="viewbar ${v ? 'on' : ''}">${ICON.eye}<span><b>מנהל מערכת</b>${v ? ' · פועל עכשיו בתור:' : ' · להיכנס בתור:'}</span>
    <label>תפקיד <select id="varole">${v ? '' : '<option value="">בחירה</option>'}${roleOpt.map(([k, l]) => `<option value="${k}" ${v?.role === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label>גוף <select id="vabody">${BODIES.map((b) => `<option ${(v?.body || 'צוות היבוא') === b ? 'selected' : ''}>${b}</option>`).join('')}</select></label>
    ${v ? `<span class="vanote">${v.role === 'viewer' ? 'תפקיד צפייה: אין פעולות' : `פעולות נשמרות ונרשמות ביומן בשם ${esc(v.body)}`}</span><span style="flex:1"></span><button class="btn small" id="vaoff">חזרה למנהל מערכת</button>` : ''}</div>`;
}
const svg = (d) => `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICON = {
  now: svg('<circle cx="12" cy="12" r="9"/><path d="M8.5 12.5l2.5 2.5 4.5-5"/>'), map: svg('<path d="M4 6h9M8 12h12M4 18h7"/>'),
  all: svg('<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>'), log: svg('<path d="M6 4h10a2 2 0 0 1 2 2v14H8a2 2 0 0 1-2-2z"/><path d="M10 9h5M10 13h5"/>'),
  mgmt: svg('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'), docs: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
  admin: svg('<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/>'),
  eye: svg('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  home: svg('<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>'), back: svg('<path d="M9 6l6 6-6 6"/>'), time: svg('<path d="M4 6h9M8 12h12M4 18h7"/>'), cols: svg('<rect x="4" y="4" width="4" height="16" rx="1"/><rect x="10" y="4" width="4" height="11" rx="1"/><rect x="16" y="4" width="4" height="14" rx="1"/>'),
  help: svg('<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 1-1 1.7M12 17h.01"/>'), fold: svg('<path d="M9 6l6 6-6 6"/>'),
  refresh: svg('<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/>'),
};
const SHORT = { home: 'פרויקטים', now: 'עכשיו', map: 'מפה', all: 'שלבים', log: 'יומן', mgmt: 'הנהלה', docs: 'מסמכים', admin: 'ניהול' };
const PROJECT_TABS = ['now', 'map', 'all', 'log', 'retro'];
// רוחב פנוי לציר הזמן של מפת הנתיב: רוחב העמוד פחות עמודת שמות הגופים והריפוד של הכרטיס.
const mapWidth = () => Math.max(320, (document.querySelector('.page main')?.clientWidth || innerWidth - (S.side === 'rail' ? 90 : 270)) - 128 - 82);
let rsz; window.addEventListener('resize', () => { clearTimeout(rsz); rsz = setTimeout(() => { if (S.tab === 'map' && S.mapView === 'time' && S.data) render(); }, 150); });
// ---- כתובת לכל מסך: "אחורה" בדפדפן עובד, ואפשר לשלוח קישור לפרויקט או לשלב מסוים ----
const hashOf = () => { const t = S.tab === 'retro' ? 'all' : S.tab; return PROJECT_TABS.includes(t) && S.pid ? `#/p/${S.pid}/${t}${S.drawer ? '/' + S.drawer : ''}` : `#/${t === 'home' ? '' : t}`; };
function readHash() {
  const m = location.hash.match(/^#\/p\/([\w-]+)\/(\w+)(?:\/(\w+))?$/);
  if (m) return { pid: m[1], tab: m[2], drawer: m[3] || '' };
  return location.hash ? { tab: location.hash.replace(/^#\/?/, '') || 'home', drawer: '' } : null;
}
let urlReady = false;
function syncUrl() {
  const h = hashOf();
  if (location.hash !== h) { if (urlReady && location.hash) history.pushState(null, '', h); else history.replaceState(null, '', h); }
  urlReady = true;
}
{ const h0 = readHash(); if (h0) { if (h0.pid) S.pid = h0.pid; S.tab = h0.tab; S.drawer = h0.drawer; } }
window.addEventListener('popstate', () => {
  const h = readHash() || { tab: 'home', drawer: '' };
  S.tab = h.tab; S.drawer = h.drawer || ''; S.retro = null; sessionStorage.setItem('it.tab', S.tab);
  // הטעינה הראשונה עוד רצה: רק שומרים לאן ללכת, והיא תפתח את המסך הנכון כשתסתיים.
  if (!S.user) { if (h.pid) S.pid = h.pid; return; }
  if (h.pid && h.pid !== S.pid) {
    // קישור לפרויקט שלא קיים: מסך הבית, לא פרויקט אחר.
    if (!S.projects.some((x) => x.id === h.pid)) { S.tab = 'home'; S.drawer = ''; return render(); }
    S.pid = h.pid; localStorage.setItem('it.pid', S.pid); S.data = null; S.nudge = []; S.planEdit = ''; return loadProject();
  }
  render();
});

async function loadProject(quiet) {
  try {
    const d = await call('GET', '/projects/' + S.pid);
    const changed = JSON.stringify(d) !== JSON.stringify(S.data);
    S.data = d; S.holidays = d.holidays; S.today = d.today;
    if (changed || !quiet) render();
  } catch (e) { if (!quiet) toast(e.message, true); }
}

// רענון שקט של מסך הבית: פרויקטים, מצב השלבים וקבצים שממתינים.
async function refreshAll() {
  try {
    const b = await call('GET', '/bootstrap'), sig = JSON.stringify([b.projects, b.allSteps, b.pending, b.today, b.leads]);
    if (sig === refreshAll.sig) return;
    refreshAll.sig = sig; S.projects = b.projects; S.allReal = S.allSteps = b.allSteps; S.pending = b.pending || []; S.today = b.today; S.leadsReal = b.leads || []; S.leads = canSeePipeline(S.user) ? S.leadsReal : [];
    if (S.tab === 'home' && T.i < 0) render();
  } catch { /* רענון שקט: מתעלמים משגיאה רגעית */ }
}

const st = () => S.data?.steps || {};
const E = (s, steps = st()) => eff(s, steps[s.id]); // השלב עם התכנון המותאם לפרויקט
// אצל מי הכדור לפי המסלול הקבוע של השלב. שער: אצל מי שמאשר אותו.
const ballOf = (s, steps = st()) => (s.side === 'gate' ? s.body : holder(s, steps[s.id]) || s.body) || 'מנהל האינטגרציה';
const ballName = (b) => (b === CUSTOMER ? 'ממתין ללקוח' : b);
// הלקוח אינו שחקן במערכת: שלב שממתין לו אינו משימה של אף אחד, אלא במעקב של מנהל האינטגרציה.
const custWait = (s, steps = st()) => s.side !== 'gate' && steps[s.id]?.status === 'doing' && holder(s, steps[s.id]) === CUSTOMER;
const tracksCust = () => S.user.role === 'manager' || S.user.body === IMPORT;
const isMine = (s, steps = st()) => s.side === 'gate' ? s.body === S.user.body || (s.body === null && S.user.role === 'manager') : !custWait(s, steps) && ballOf(s, steps) === S.user.body;
// לחצני הפעולה של שלב לפי המסלול: פתיחה, העברה לתחנה הבאה, או סגירה בתחנה האחרונה.
function routeActions(s, cur, big = '') {
  const status = cur.status || 'todo', r = s.route || [s.body], h = holder(s, cur), nh = nextHop(s, cur);
  if (S.user.role !== 'manager' && h !== S.user.body) return `<div class="meta">הכדור אצל ${esc(ballName(h))}. כשיגיע אליכם תקבלו כאן את הפעולה.</div>`;
  const still = isStuck(s, cur, S.holidays, S.today) ? '<button class="btn" data-act="still">עדיין בתהליך</button>' : '';
  if (status === 'todo') return `<button class="btn primary ${big}" data-act="start">${r[1] === CUSTOMER ? 'שלחנו ללקוח' : r[1] ? `התחלנו, הכדור עובר אל ${esc(r[1])}` : 'התחלנו לעבוד על זה'}</button>${dateBtn('התחיל בתאריך אחר', 'start')}`;
  // באמצע המסלול: העברה היום או בתאריך עבר. מנהל האינטגרציה יכול גם לסגור את כל השלב בדיעבד, בלי לעבור תחנה תחנה.
  if (nh) return `<button class="btn primary ${big}" data-act="pass">סיימנו את החלק שלנו, מעבירים אל ${esc(nh)}</button>${still}${dateBtn('הועבר בתאריך אחר', 'pass')}${S.user.role === 'manager' ? dateBtn('כל השלב הסתיים בתאריך אחר', 'finish') : ''}`;
  return `<button class="btn primary ${big}" data-act="finish">${h === CUSTOMER ? 'הלקוח החזיר תשובה' : r.length > 1 ? 'סגרתי' : 'סיימנו את השלב'}</button>${still}${dateBtn('הסתיים בתאריך אחר', 'finish')}`;
}

const canMgmt = () => canSeePipeline(S.user);
function mineCount() {
  if (!S.data || S.user.role === 'viewer' || st().g3?.approved_at) return 0;
  const all = S.data.files || [];
  const files = all.filter((f) => f.return_body && !all.some((x) => x.reply_to === f.id) && (S.user.role === 'manager' || f.return_body === S.user.body)).length;
  return STEPS.filter((s) => isMine(s) && (s.side === 'gate' ? gateState(s, st()) === 'ready' : st()[s.id]?.status === 'doing' || canStart(s, st()))).length + files;
}
// ---- תצוגה ----
function render() {
  const p = S.data?.project, mgr = S.user.role === 'manager';
  const ptabs = [['now', 'מה עושים עכשיו'], ['map', 'מפת הנתיב'], ['all', 'כל השלבים'], ['log', 'יומן']];
  const htabs = [['home', 'הפרויקטים'], ['docs', 'מסמכים'], ...(mgr ? [['admin', 'ניהול']] : [])];
  const titles = Object.fromEntries([...ptabs, ...htabs]); titles.retro = 'הזנה בדיעבד';
  if (!titles[S.tab] || (PROJECT_TABS.includes(S.tab) && !p)) S.tab = 'home';
  // שתי רמות: "כל הפרויקטים" (מסך הבית, מסמכים, ניהול) ו"בתוך פרויקט", שבה התפריט מציג רק את הפרויקט.
  const inProject = PROJECT_TABS.includes(S.tab);
  const nWait = waitingAll().filter((w) => !w.cust).length, nMine = inProject ? mineCount() : 0;
  const link = ([k, l]) => { const n = k === 'now' ? nMine : k === 'home' ? nWait : k === 'admin' && isOwner() ? S.users.filter((u) => u.pending).length : 0; return `<button class="navlink" data-tab="${k}" aria-current="${S.tab === k || (k === 'all' && S.tab === 'retro') ? 'page' : 'false'}" title="${l}">${ICON[k]}<span class="lbl">${l}</span><span class="short">${SHORT[k]}</span>${n ? `<span class="tabbadge">${n}</span>` : ''}</button>`; };
  const who = S.viewAs ? `בתור ${ROLES[S.user.role]}` : esc(S.user.name || S.user.email);
  const menu = inProject
    ? `<button class="navlink backlink" data-tab="home" title="חזרה לכל הפרויקטים">${ICON.back}<span class="lbl">כל הפרויקטים</span><span class="short">פרויקטים</span></button>
       <div class="projbox" title="${esc(p.name)}"><span>נמצאים בפרויקט</span><b>${esc(p.name)}</b></div>${ptabs.map(link).join('')}`
    : `<div class="navgroup">כל הפרויקטים</div>${htabs.slice(0, 2).map(link).join('')}${mgr ? `<div class="navgroup">מערכת</div>${link(htabs[2])}` : ''}`;
  const seg = S.tab === 'map' ? `<div class="segctl" role="group" aria-label="תצוגת המפה" data-v="${S.mapView}"><button data-mapview="time" aria-pressed="${S.mapView === 'time'}">${ICON.time}ציר זמן</button><button data-mapview="phase" aria-pressed="${S.mapView === 'phase'}">${ICON.cols}לפי שלבים</button></div>` : '';
  // לחיצה על הלוגו: מי שמורשה לניהול מגיע לעמוד הניהול, כל השאר למסך הבית.
  const logoBtn = `<button class="logobtn" data-tab="${mgr ? 'admin' : 'home'}" title="${mgr ? 'ניהול' : 'כל הפרויקטים'}" aria-label="${mgr ? 'מעבר לעמוד הניהול' : 'מעבר למסך הבית'}"><img class="logo" src="logo.png" alt="דואר ישראל"></button>`;
  app.innerHTML = `<div class="shell ${S.side === 'rail' ? 'rail' : ''}">
  <nav class="side" aria-label="תפריט ראשי">
    <div class="brand">${logoBtn}<b class="lbl">מעקב אינטגרציה</b></div>
    ${menu}
    <span class="grow"></span>
    ${COPILOT ? `<button class="navlink" id="refresh" title="רענון הנתונים">${ICON.refresh}<span class="lbl">רענון</span></button>` : ''}
    <button class="navlink" id="openguide" title="מדריך">${ICON.help}<span class="lbl">מדריך</span></button>
    <button class="navlink" id="sidefold" title="${S.side === 'rail' ? 'הרחבת התפריט' : 'כיווץ התפריט'}" aria-expanded="${S.side !== 'rail'}"><span class="foldic">${ICON.fold}</span><span class="lbl">כיווץ התפריט</span></button>
    <div class="me" title="${who} · ${esc(S.user.body)}"><span class="avatar">${esc((S.user.name || S.user.body || '?').trim()[0])}</span><span class="lbl"><b>${who}</b><span>${S.sysadmin && !S.viewAs ? 'כל ההרשאות, בלי שיוך לצוות' : esc(S.user.body)}${S.viewAs || S.sysadmin ? '' : ' · ' + ROLES[S.user.role]}</span></span></div>
  </nav>
  <div class="page">
    <header class="mtop">${logoBtn}<b class="mproj">${inProject ? esc(p.name) : 'מעקב אינטגרציה'}</b>${COPILOT ? `<button class="iconbtn" id="refresh2" aria-label="רענון הנתונים">${ICON.refresh}</button>` : ''}<button class="iconbtn" id="openguide2" aria-label="מדריך">${ICON.help}</button></header>
    ${viewBar()}
    <main class="${S.tab === 'map' || S.tab === 'home' ? 'wide' : ''}">
    <div class="pagehead"><h1>${titles[S.tab] || ''}</h1>${inProject ? `<span>${esc(p.name)}</span>` : S.tab === 'home' && S.projects.length ? '<span>בחרו פרויקט כדי להיכנס אליו. בפנים רואים רק את מה ששייך לו.</span>' : ''}${seg}${S.tab === 'home' && mgr ? '<button class="btn primary headbtn" id="quicknew">פרויקט חדש</button>' : ''}</div>
    ${inProject ? statusBar(p) : ''}
    ${inProject ? nudgeBar() : ''}
    ${inProject && S.data?.undo ? `<div class="undo row"><span>הפעולה האחרונה שלך: ${esc(S.data.undo)}</span><button class="btn small" id="undo">ביטול הפעולה</button></div>` : ''}
    ${S.tab === 'home' ? viewHome() : S.tab === 'docs' ? viewDocs() : S.tab === 'admin' ? viewAdmin() : S.tab === 'now' ? viewNow() : S.tab === 'map' ? viewMap() : S.tab === 'all' ? viewAll() : S.tab === 'log' ? viewLog() : viewRetro()}
    </main>
  </div>${inProject ? drawer() : ''}</div>`;
  if (!document.getElementById('fb')) {
    const d = document.createElement('div'); d.id = 'fb';
    d.innerHTML = '<div id="fbbox" hidden><b>משהו לא ברור או לא עובד?</b><textarea id="fbtext" rows="4" maxlength="2000" placeholder="כמה מילים מספיקות"></textarea><button class="btn small primary" id="fbsend">שליחה</button></div><button id="fbopen" class="btn small">משוב</button>';
    app.appendChild(d);
  }
  document.title = (nWait ? `(${nWait}) ` : '') + 'מעקב אינטגרציה';
  syncUrl();
  tourPos();
  syncEsc();
}

// ---- מסך הבית: מה מחכה למשתמש בכל הפרויקטים, וקובייה לכל פרויקט ----
const stepsOf = (pid) => Object.fromEntries(S.allSteps.filter((x) => x.project_id === pid).map((x) => [x.step_id, x]));
function waitingAll() {
  if (!S.user || S.user.role === 'viewer') return [];
  const out = [];
  for (const p of S.projects) {
    const steps = stepsOf(p.id);
    if (steps.g3?.approved_at) continue;
    for (const s of STEPS) {
      const cur = steps[s.id] || {};
      const cw = custWait(s, steps) && tracksCust();
      if (!cw && (!isMine(s, steps) || !(s.side === 'gate' ? gateState(s, steps) === 'ready' : cur.status === 'doing' || canStart(s, steps)))) continue;
      const u = urgency(s, steps, p.start);
      out.push({ p, s, cust: cw, level: u.level, text: (u.text || `בתהליך, ${days(elapsed(cur, S.holidays, S.today))}`).replace('מחכה להתחלה כבר', 'מחכה לך כבר') });
    }
    for (const f of S.pending.filter((x) => x.project_id === p.id && (S.user.role === 'manager' || x.return_body === S.user.body))) {
      const w = Math.max(0, workdays(f.at.slice(0, 10), S.today, S.holidays) - 1);
      out.push({ p, f, level: w >= 2 ? 2 : w >= 1 ? 1 : 0, text: w ? `מחכה למילוי כבר ${days(w)}` : 'צורף היום' });
    }
  }
  return out.sort((a, b) => b.level - a.level);
}
const seg5 = (ph, label) => `<span class="seg5" role="img" aria-label="${label}">${ph.map((x) => `<i class="${x.state}"></i>`).join('')}</span>`;
const GO = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg>';
function viewHome() {
  const mgr = S.user.role === 'manager', viewer = S.user.role === 'viewer';
  const tabs = canMgmt() ? `<div class="htabs" role="tablist"><button role="tab" data-hometab="tiles" aria-selected="${S.homeTab !== 'mgmt'}">קוביות הפרויקטים</button><button role="tab" data-hometab="mgmt" aria-selected="${S.homeTab === 'mgmt'}">דשבורד הנהלה</button></div>` : '';
  if (canMgmt() && S.homeTab === 'mgmt') return tabs + viewMgmt();
  if (!S.projects.length) return `${tabs}<p class="empty">אין עדיין פרויקטים.${mgr ? ' פותחים פרויקט בלחיצה על "פרויקט חדש".' : ''}</p>`;
  const waitAll = waitingAll(), wait = waitAll.filter((w) => !w.cust), custList = waitAll.filter((w) => w.cust), hot = wait.some((w) => w.level === 2);
  const row = (w) => `<li><button class="wrow" data-open="${w.p.id}"><span class="grow"><b>${w.f ? 'קובץ למילוי: ' + esc(w.f.name) : esc(w.s.name)}</b><span class="when">${esc(w.p.name)} · ${w.f ? `צורף על ידי ${esc(w.f.by || '')}` : w.s.side === 'gate' ? 'שער' : `שלב ${stepNo(w.s)} מתוך ${REAL.length}`}</span></span><span class="urg l${w.level}">${w.level === 2 ? '<span class="dot"></span>דחוף · ' : ''}${w.text}</span><span class="btn primary">לטיפול</span></button></li>`;
  const custRow = (w) => `<li><button class="wrow" data-open="${w.p.id}"><span class="grow"><b>${esc(w.s.name)}</b><span class="when">${esc(w.p.name)} · שלב ${stepNo(w.s)} מתוך ${REAL.length}</span></span><span class="urg l0">ממתין ללקוח ${days(elapsed(stepsOf(w.p.id)[w.s.id], S.holidays, S.today) || 1)}</span><span class="btn">לעדכון</span></button></li>`;
  const waitBox = viewer ? '' : `<section class="minebox waitbox ${hot ? 'hot' : wait.length ? 'warm' : ''}" aria-label="מחכה לך"><div class="minehead"><span class="count">${wait.length}</span><div><b>${wait.length ? 'מחכה לך' : 'אין כרגע משימות שמחכות לך'}</b><div class="when">משימות של ${esc(S.user.body)}, מכל הפרויקטים</div></div></div>${wait.length ? `<ul class="wlist">${wait.map(row).join('')}</ul>` : ''}</section>${custList.length ? `<section class="minebox custbox" aria-label="ממתין ללקוח"><div class="minehead"><span class="count">${custList.length}</span><div><b>ממתין ללקוח</b><div class="when">הכדור לא אצלכם. כשהלקוח מחזיר תשובה, מעדכנים כאן</div></div></div><ul class="wlist">${custList.map(custRow).join('')}</ul></section>` : ''}`;
  // שורת מצב לכל קובייה: בזמן או באיחור מול התכנון, ואצל מי הכדור.
  const info = Object.fromEntries(S.projects.map((p) => {
    const steps = stepsOf(p.id), sum = summary(p, steps, S.holidays, S.today), planClose = schedule(p, {}, S.holidays, 'opt', p.start).g3.end;
    const delay = sum.closeEarly > planClose ? workdays(planClose, sum.closeEarly, S.holidays) - 1 : 0;
    const gate = STEPS.find((x) => x.side === 'gate' && gateState(x, steps) === 'ready');
    let balls = [...new Set([...STEPS.filter((x) => x.side !== 'gate' && steps[x.id]?.status === 'doing').map((x) => ballName(ballOf(x, steps))), ...(gate ? [gate.body || 'מנהל האינטגרציה'] : [])])];
    if (!balls.length) balls = [...new Set(STEPS.filter((x) => canStart(x, steps)).map((x) => ballOf(x, steps)))];
    const cw = STEPS.find((x) => custWait(x, steps));
    return [p.id, { delay, balls, cw, cwDays: cw ? elapsed(steps[cw.id], S.holidays, S.today) || 1 : 0 }];
  }));
  const tile = (p) => {
    const steps = stepsOf(p.id), ph = phaseInfo(steps), cur = ph.find((x) => x.state === 'cur'), mine = wait.filter((w) => w.p.id === p.id), { delay, balls, cw, cwDays } = info[p.id];
    if (!cur) return `<button class="ptile closed" data-open="${p.id}"><div class="pthead"><b>${esc(p.name)}</b></div>${seg5(ph, 'כל השלבים הושלמו')}<div class="ptfoot"><span class="when">האינטגרציה נסגרה</span><span class="go">צפייה${GO}</span></div></button>`;
    return `<button class="ptile ${cw ? 'custw' : ''}" data-open="${p.id}">${cw ? `<div class="custflag">${I2.clock}<span><b>ממתין ללקוח ${days(cwDays)}</b><span>${esc(cw.name)}</span></span></div>` : ''}<div class="pthead"><b>${esc(p.name)}</b>${mine.length ? `<span class="badge ${mine.some((w) => w.level === 2) ? 'hot' : 'buf'}">${mine.length === 1 ? 'משימה אחת מחכה לך' : `${mine.length} מחכות לך`}</span>` : ''}</div>
      <div class="ptcur"><span class="when">השלב הנוכחי</span><b>${cur.name}</b></div>${seg5(ph, `שלב ${cur.i + 1} מתוך ${ph.length}`)}
      <div class="ptstat ${delay ? 'late' : 'fine'}"><b>${delay ? `${days(delay)} באיחור` : 'בזמן'}</b><span class="when">${balls.filter((x) => x !== 'ממתין ללקוח').length ? 'הכדור אצל ' + esc(balls.filter((x) => x !== 'ממתין ללקוח').slice(0, 2).join(', ')) + (balls.length > 2 ? ` ועוד ${balls.length - 2}` : '') : ''}</span></div>
      <div class="ptfoot"><span class="when">שלב ${cur.i + 1} מתוך ${ph.length}</span><span class="go">כניסה${GO}</span></div></button>`;
  };
  const isClosed = (p) => !!stepsOf(p.id).g3?.approved_at, nMine = (p) => wait.filter((w) => w.p.id === p.id).length, active = S.projects.filter((p) => !isClosed(p)).sort((a, b) => info[b.id].delay - info[a.id].delay || nMine(b) - nMine(a)), closed = S.projects.filter(isClosed);
  return `${tabs}${waitBox}
    ${active.length ? `<h2 class="others">פרויקטים פעילים</h2><div class="ptiles">${active.map(tile).join('')}</div>` : ''}
    ${closed.length ? `<h2 class="others">נסגרו</h2><div class="ptiles">${closed.map(tile).join('')}</div>` : ''}`;
}

// ---- מדריך למשתמש חדש: עובר על המערכת שלב אחרי שלב. מוצג בכל כניסה עד שלוחצים "דלג על המדריך". ----
const T = { i: -1, shown: false };
function tourSteps() {
  const r = S.user.role, body = esc(S.user.body);
  const now = r === 'viewer' ? 'כאן רואים מה פתוח עכשיו בפרויקט ואצל מי. בתפקיד צפייה אין לחצני עדכון.'
    : r === 'manager' ? 'כאן מתחילים. מופיעים רק השלבים שאפשר לפעול בהם עכשיו, של כל הגופים. לוחצים "התחלנו לעבוד על זה" כשהעבודה מתחילה ו"סיימנו את השלב" כשהיא נגמרת. את שלבי הלקוח מעדכנים כאן בשמו.'
    : `כאן מתחילים. מופיעים רק השלבים שאפשר לפעול בהם עכשיו. בשלב של ${body} לוחצים "התחלנו לעבוד על זה" כשמתחילים, ו"סיימנו את השלב" כשמסיימים. זה כל מה שצריך כדי שכולם יידעו איפה הדברים עומדים.`;
  return [
    { title: 'ברוכים הבאים למעקב האינטגרציה', text: `המערכת מראה איפה כל אינטגרציה של לקוח עומדת, מה כבר נעשה, מה הצעד הבא ואצל מי הוא. נכנסת בתור ${ROLES[r]}, מטעם ${body}. המדריך לוקח כדקה.` },
    { tab: 'home', sel: '.ptiles', title: 'הפרויקטים', text: 'מסך הבית. קובייה לכל פרויקט, עם השלב שבו הוא נמצא. מעל הקוביות מופיע מה שמחכה לך בכל הפרויקטים. לחיצה על קובייה נכנסת לפרויקט, ומשם רואים רק את מה ששייך לו.' },
    { tab: 'now', sel: '.sumcard', title: 'תמונת המצב', text: 'חמשת השלבים הגדולים של האינטגרציה, מפתיחה עד סגירה: מה הושלם ואיפה אנחנו עכשיו. מתחתם: אצל מי הכדור, מתי צפויה הסגירה, ואיפה אנחנו מול התכנון.' },
    { tab: 'now', sel: '.side', title: 'התפריט', text: 'בתוך פרויקט התפריט מציג רק את העמודים שלו. "כל הפרויקטים" למעלה מחזיר למסך הבית. אפשר לכווץ את התפריט לפס צר בלחיצה על "כיווץ התפריט".' },
    { tab: 'now', sel: '[data-tab=now]', title: 'מה עושים עכשיו', text: now },
    { tab: 'now', sel: '[data-tab=now]', title: 'הכדור', text: '"הכדור" הוא מי שצריך לעשות את הצעד הבא. כברירת מחדל הוא אצל הגוף שאחראי על השלב. אם ממתינים למישהו אחר, מעבירים אליו את הכדור מתוך פרטי השלב, וההעברה נרשמת ביומן.' },
    { tab: 'map', sel: '[data-tab=map]', title: 'מפת הנתיב', text: 'כל הפרויקט בתמונה אחת, בשתי תצוגות שעוברים ביניהן למעלה. "ציר זמן": מסלול לכל גוף על לוח השנה, עם קו שמסמן את היום. "לפי שלבים": חמשת השלבים הגדולים זה לצד זה, ובכל אחד התחנות לפי הסדר. מעוין הוא שער: נקודת אישור שבלעדיה לא ממשיכים הלאה.' },
    { tab: 'all', sel: '[data-tab=all]', title: 'כל השלבים', text: 'כל השלבים, מקובצים לפי חמשת השלבים הגדולים. לחיצה על שלב פותחת את הפרטים שלו: פעילות, קבצים ופעולות. למעלה אפשר לסנן, למשל רק את השלבים של הגוף שלך.' },
    { tab: 'log', sel: '[data-tab=log]', title: 'יומן', text: 'כל פעולה נרשמת כאן לבד, עם שם ותאריך. אפשר גם להוסיף הערה חופשית לכל שלב, למשל למה משהו מתעכב.' },
    ...(canMgmt() ? [{ tab: 'home', sel: '.htabs', title: 'תצוגת הנהלה', text: 'במסך הבית, הלשונית "תצוגת הנהלה" מציגה שורה לכל פרויקט: באיזה שלב הוא, אצל מי הכדור, מתי הוא צפוי להיסגר מול התכנון, ומה דורש תשומת לב.' }] : []),
    { tab: 'docs', sel: '[data-tab=docs]', title: 'מסמכים', text: 'נהלים, מסמכי API ותבניות שמשותפים לכל הפרויקטים.' },
    ...(r === 'manager' ? [{ tab: 'admin', sel: '[data-tab=admin]', title: 'ניהול', text: 'פתיחת פרויקט חדש, הוספת משתמשים ושליחת הזמנות, וימי חג. העמוד הזה מופיע רק למנהל האינטגרציה.' }] : []),
    { tab: 'home', title: 'זהו, אפשר להתחיל', text: 'המדריך יופיע שוב בכניסה הבאה, עד שתלחצו "דלג על המדריך". אחרי זה אפשר לפתוח אותו בכל רגע בלחצן "מדריך" למעלה.' },
  ];
}
function tourShow(i) {
  const steps = tourSteps();
  T.i = Math.max(0, Math.min(i, steps.length - 1)); syncEsc();
  const st0 = steps[T.i];
  if (st0.tab && S.tab !== st0.tab) { S.tab = st0.tab; render(); }
  let el = document.getElementById('tour');
  if (!el) { el = document.createElement('div'); el.id = 'tour'; document.body.appendChild(el); }
  const last = T.i === steps.length - 1;
  el.innerHTML = `<div class="tour-hole"></div><div class="tour-card" role="dialog" aria-modal="true" aria-label="מדריך למערכת">
    <div class="tour-n">${T.i + 1} מתוך ${steps.length}</div><h3>${st0.title}</h3><p>${st0.text}</p>
    <div class="row"><button class="btn primary" data-tour="${last ? 'close' : 'next'}">${last ? 'סיום' : 'הבא'}</button>${T.i ? '<button class="btn" data-tour="prev">הקודם</button>' : ''}<span style="flex:1"></span><button class="btn small" data-tour="skip">דלג על המדריך</button></div></div>`;
  tourPos();
  el.querySelector('.btn.primary').focus();
}
function tourPos() {
  const el = document.getElementById('tour');
  if (!el || T.i < 0) return;
  const sel = tourSteps()[T.i].sel, target = sel && document.querySelector(sel), hole = el.querySelector('.tour-hole'), card = el.querySelector('.tour-card');
  if (!target) { hole.style.cssText = 'left:50%;top:50%;width:0;height:0'; card.style.cssText = 'left:50%;top:50%;transform:translate(-50%,-50%)'; return; }
  target.scrollIntoView({ block: 'nearest' });
  const r = target.getBoundingClientRect(), pad = 6;
  hole.style.cssText = `left:${r.left - pad}px;top:${r.top - pad}px;width:${r.width + pad * 2}px;height:${r.height + pad * 2}px`;
  const w = Math.min(420, innerWidth - 24), left = Math.max(12, Math.min(innerWidth - w - 12, r.left + r.width / 2 - w / 2));
  const below = r.bottom + 14, top = below + 230 > innerHeight ? Math.max(12, r.top - 244) : below;
  card.style.cssText = `left:${left}px;top:${top}px;width:${w}px`;
}
function tourClose() { document.getElementById('tour')?.remove(); T.i = -1; syncEsc(); }
document.addEventListener('click', (e) => {
  const a = e.target.dataset?.tour;
  if (!a) return;
  if (a === 'next') return tourShow(T.i + 1);
  if (a === 'prev') return tourShow(T.i - 1);
  if (a === 'skip') { call('POST', '/me/guide', { done: true }).then(() => { S.user.guide_done = 1; toast('המדריך לא יוצג שוב. אפשר לפתוח אותו בלחצן "מדריך"'); }).catch((err) => toast(err.message, true)); }
  tourClose();
});
// Escape סוגר את המדריך, ואם הוא סגור את המגירה. ההאזנה קיימת רק כשיש מה לסגור, כדי לא לבלוע "חזרה" בנייד.
let escOff = null;
function syncEsc() {
  const need = T.i >= 0 || !!S.drawer;
  if (need && !escOff) escOff = onEsc(() => { escOff = null; if (T.i >= 0) tourClose(); else if (S.drawer) { S.drawer = ''; render(); } });
  else if (!need && escOff) { escOff(); escOff = null; }
}
addEventListener('resize', tourPos);
function tourAuto() {
  if (T.shown || S.viewAs || S.user.guide_done) return;
  T.shown = true; tourShow(0);
}


const REAL = STEPS.filter((s) => s.side !== 'gate');
const stepNo = (s) => REAL.indexOf(s) + 1;
const d2 = (d) => (d ? `${Number(d.slice(8))}.${Number(d.slice(5, 7))}` : '');
const CHECK = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const I2 = {
  clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'), note: svg('<path d="M4 5h16v11H9l-5 4z"/>'), clip: svg('<path d="M8 12.5l5.5-5.5a2.5 2.5 0 0 1 3.5 3.5L10 17.500a4 4 0 0 1-5.500-5.500L11 5.500"/>'),
  ball: svg('<path d="M5 12h14M13 6l6 6-6 6"/>'), x: svg('<path d="M6 6l12 12M18 6L6 18"/>'), down: svg('<path d="M6 9l6 6 6-6"/>'), file: svg('<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5"/>'), more: svg('<path d="M5 12h.01M12 12h.01M19 12h.01"/>'),
};
// מצב חמשת שלבי־העל: הושלם, נוכחי (הראשון שלא הושלם), או עוד לא התחיל.
function phaseInfo(steps = st()) {
  const out = PHASES.map((name, i) => {
    const list = STEPS.filter((x) => x.phase === i), real = list.filter((x) => x.side !== 'gate'), gate = list.find((x) => x.side === 'gate');
    const done = real.filter((x) => steps[x.id]?.status === 'done').length;
    return { i, name, n: real.length, done, gate, state: done === real.length && (!gate || steps[gate.id]?.approved_at) ? 'done' : 'todo' };
  });
  const first = out.find((x) => x.state !== 'done'); if (first) first.state = 'cur';
  return out;
}
function statusBar(p) {
  const sum = summary(p, st(), S.holidays, S.today), ph = phaseInfo();
  const doing = STEPS.filter((s) => st()[s.id]?.status === 'doing');
  const readyGate = STEPS.find((s) => s.side === 'gate' && gateState(s, st()) === 'ready');
  let balls = [...new Set([...doing.map((s) => ballName(ballOf(s))), ...(readyGate ? [readyGate.body || 'מנהל האינטגרציה'] : [])])];
  if (!balls.length) balls = [...new Set(STEPS.filter((x) => canStart(x, st())).map((x) => ballOf(x)))];
  const planClose = schedule(p, {}, S.holidays, 'opt', p.start).g3.end, closeNow = sum.closed ? st().g3.approved_at : sum.closeEarly;
  const delay = closeNow > planClose ? workdays(planClose, closeNow, S.holidays) - 1 : 0;
  const close = sum.closed ? fmt(closeNow) : sum.closeEarly === sum.closeLate ? fmt(sum.closeEarly) : `${d2(sum.closeEarly)} עד ${d2(sum.closeLate)}`;
  const fact = (k, v, cls = '') => `<div class="${cls}"><span>${k}</span><b>${v}</b></div>`;
  return `<section class="sumcard" aria-label="מצב הפרויקט">
    <div class="stepper">${ph.map((x) => `<div class="stp ${x.state}"><div class="stphead"><span class="stpdot">${x.state === 'done' ? CHECK : x.i + 1}</span><span class="stpline"></span></div><b>${x.name}</b><span>${x.state === 'todo' ? 'עוד לא התחיל' : `${x.done} מתוך ${x.n}`}</span></div>`).join('')}</div>
    <div class="sumfacts">${fact('הכדור אצל', sum.closed ? 'אין, נסגר' : esc(balls.join(', ') || 'ממתין להתחלה'))}${fact(sum.closed ? 'נסגר בתאריך' : 'צפי סגירה', close)}${fact('מול התכנון', delay ? `${days(delay)} מאוחר יותר` : 'בזמן', delay ? 'late' : 'fine')}${fact('מרווח בצד שלנו', `נוצלו ${Math.min(sum.used, sum.span)} מתוך ${sum.span} ימים`, sum.pct >= 100 ? 'late' : '')}</div>
  </section>`;
}

const log = () => S.data?.log || [];
const kb = (n) => (n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + 'KB' : (n / 1048576).toFixed(1) + 'MB');
// קבצים מצורפים לשלב. כולם מורידים. מנהל האינטגרציה מצרף ומסיר, והגוף שהתבקש מחזיר קובץ מלא.
const canReturn = (f) => S.user.role === 'manager' || (S.user.role === 'member' && S.user.body === f.return_body);
const delBtn = (f) => (S.user.role === 'manager' ? ` <button class="x" data-delfile="${f.id}" data-name="${esc(f.name)}" aria-label="הסרת הקובץ ${esc(f.name)}">×</button>` : '');
const upBtn = (label, sid, extra = '') => `<label class="btn small attach">${label}<input type="file" hidden data-upload="${sid}" ${extra}></label>`;
const fillTarget = (sid) => { const d = def(sid); return d && d.side === 'us' ? d.body : 'צוות היבוא'; };
const stamp = (f) => `${esc(f.by || '')}, ${fmt(f.at.slice(0, 10))}`;
// תצוגה מלאה בכרטיס השלב: שני אזורים נפרדים. קבצים למילוי והחזרה (עם מצב ומי עדכן לאחרונה), ומסמכים מצורפים.
function fileBlock(sid) {
  const all = (S.data?.files || []).filter((f) => f.step_id === sid), mgr = S.user.role === 'manager';
  const fill = all.filter((f) => f.return_body), docs = all.filter((f) => !f.return_body && !f.reply_to);
  if (!all.length && !mgr) return '';
  const fillRow = (f) => {
    const replies = all.filter((x) => x.reply_to === f.id), last = replies[replies.length - 1];
    return `<div class="frow ${last ? 'done' : 'wait'}">
      <div class="fstate">${last ? 'הוחזר מלא' : 'ממתין למילוי'}</div>
      <div class="fmain">${last
        ? `<div><b>הגרסה העדכנית:</b> <a href="/api/files/${last.id}">${esc(last.name)}</a> <span class="when">${kb(last.size)}</span>${delBtn(last)}</div><div class="when">עודכן לאחרונה על ידי ${stamp(last)}${replies.length > 1 ? ` · ${replies.length} גרסאות הוחזרו` : ''}</div><div class="when">הקובץ המקורי: <a href="/api/files/${f.id}">${esc(f.name)}</a>, צורף על ידי ${stamp(f)}${delBtn(f)}</div>`
        : `<div><a href="/api/files/${f.id}">${esc(f.name)}</a> <span class="when">${kb(f.size)}</span>${delBtn(f)}</div><div class="when">צורף על ידי ${stamp(f)} · עוד לא הוחזר · ממתין ל${esc(f.return_body)}</div>`}</div>
      <div>${canReturn(f) ? upBtn(last ? 'החזרת גרסה מעודכנת' : 'החזרת הקובץ המלא', sid, `data-reply="${f.id}"`).replace('btn small', last ? 'btn small' : 'btn primary') : ''}</div></div>`;
  };
  return `<div class="fblock" data-files="${sid}">
    ${fill.length || mgr ? `<div class="fsec"><div class="fhead"><b>קבצים למילוי והחזרה</b><span class="when">קובץ שמישהו צריך למלא ולהעלות בחזרה</span>${mgr ? upBtn('צירוף קובץ למילוי', sid, `data-return="${esc(fillTarget(sid))}"`) : ''}</div>${fill.map(fillRow).join('') || '<div class="when">אין קבצים למילוי בשלב הזה.</div>'}</div>` : ''}
    ${docs.length || mgr ? `<div class="fsec"><div class="fhead"><b>מסמכים מצורפים</b><span class="when">לעיון בלבד, בלי החזרה</span>${mgr ? upBtn('צירוף מסמך', sid) : ''}</div>${docs.map((f) => `<div class="frow plain"><div class="fmain"><a href="/api/files/${f.id}">${esc(f.name)}</a> <span class="when">${kb(f.size)} · צורף על ידי ${stamp(f)}</span>${delBtn(f)}</div></div>`).join('') || '<div class="when">אין מסמכים מצורפים.</div>'}</div>` : ''}
  </div>`;
}
// קבצים שממתינים להשלמה מהגוף של המשתמש (מנהל רואה את כולם).
function pendingFiles() {
  const all = S.data?.files || [];
  const list = all.filter((f) => f.return_body && !all.some((x) => x.reply_to === f.id) && (S.user.role === 'manager' || f.return_body === S.user.body));
  if (!list.length) return '';
  return `<h2>קבצים שממתינים להשלמה · ${list.length}</h2>${list.map((f) => `<div class="card buf"><h3>${esc(f.name)}</h3><div class="meta">${esc(def(f.step_id)?.name || 'כללי')} · ממתין להשלמה מ${esc(f.return_body)} · צורף ב־${fmt(f.at.slice(0, 10))} על ידי ${esc(f.by || '')}</div><div class="row"><a class="btn" href="/api/files/${f.id}">הורדת הקובץ</a>${canReturn(f) ? upBtn('החזרת קובץ מלא', f.step_id, `data-reply="${f.id}"`).replace('btn small', 'btn primary') : ''}</div></div>`).join('')}`;
}
function viewDocs() {
  const mgr = S.user.role === 'manager';
  return `<h2>מסמכים כלליים</h2><p class="empty" style="padding:0 0 .5rem">נהלים, מסמכי API ותבניות שמשותפים לכל הפרויקטים.</p>
    ${mgr ? `<div class="row" style="margin-bottom:.75rem">${upBtn('העלאת מסמכים', 'library', 'data-lib="1" multiple').replace('btn small', 'btn primary')}</div>` : ''}
    ${S.library.length ? `<div class="tablewrap"><table><thead><tr><th>מסמך</th><th>גודל</th><th>הועלה על ידי</th><th>תאריך</th><th></th></tr></thead><tbody>${S.library.map((f) => `<tr><td><a class="doc" href="/api/files/${f.id}">${esc(f.name)}</a></td><td>${kb(f.size)}</td><td>${esc(f.by || '')}</td><td>${fmt(f.at.slice(0, 10))}</td><td>${mgr ? `<button class="btn small" data-delfile="${f.id}" data-name="${esc(f.name)}">הסרה</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">עוד לא הועלו מסמכים.</p>'}`;
}
// פתיחת מייל מוכן. בחלונות קישור ארוך נחתך, ולכן נוסח ארוך מועתק ללוח והמייל נפתח עם הנושא בלבד.
function openMail(to, subject, text) {
  const limit = /Mac|iPhone|iPad/.test(navigator.platform) ? 12000 : 1500;
  const head = `mailto:${to.map(encodeURIComponent).join(',')}?subject=${encodeURIComponent(subject)}`;
  if (encodeURIComponent(text).length > limit) {
    navigator.clipboard.writeText(text).then(() => toast('הנוסח ארוך, ולכן הועתק. במייל שנפתח: הדבקה בגוף ההודעה'), () => toast('לא הצלחתי להעתיק את הנוסח', true));
    location.href = head;
  } else location.href = `${head}&body=${encodeURIComponent(text)}`;
}
const me1 = () => (S.user.name || '').trim().split(' ')[0];
const bodyMails = (b) => S.contacts.filter((c) => c.body === b && c.email !== S.user.email).map((c) => c.email);
// הודעה לגוף שמשהו מחכה אצלו.
function nudgeMail(n) {
  const p = S.data.project.name;
  return { subject: `מעקב אינטגרציה, ${p}: ${n.what}`,
    body: ['היי,', '', `באינטגרציה של ${p}: ${n.what}.`, `זה מחכה עכשיו לטיפול של ${n.body}.`, '', `קישור ישיר: ${location.origin}/#/p/${S.pid}/now`, '', 'תודה,' + (me1() ? '\n' + me1() : '')].join('\n') };
}
// מה מחכה כרגע אצל גופים אחרים. משמש להשוואה לפני ואחרי פעולה.
function waitingElsewhere() {
  if (!S.data) return [];
  const all = S.data.files || [], out = [];
  for (const s of STEPS) {
    const cur = st()[s.id] || {};
    if (s.side === 'gate') { if (gateState(s, st()) === 'ready' && s.body) out.push({ key: 'g' + s.id, body: s.body, what: `"${s.name}" מוכן לאישור` }); continue; }
    if (custWait(s)) continue;
    if (cur.status === 'doing') out.push({ key: 'd' + s.id + ballOf(s), body: ballOf(s), what: nextHop(s, cur) || (s.route || []).length < 2 ? `הכדור בשלב "${s.name}" אצלכם` : `השלב "${s.name}" חזר אליכם ונשאר לסגור אותו` });
    else if (canStart(s, st())) out.push({ key: 's' + s.id, body: ballOf(s), what: `אפשר להתחיל את השלב "${s.name}"` });
  }
  for (const f of all) if (f.return_body && !all.some((x) => x.reply_to === f.id)) out.push({ key: 'f' + f.id, body: f.return_body, what: `הקובץ "${f.name}" ממתין למילוי` });
  return out.filter((x) => x.body !== S.user.body);
}
function nudgeBar() {
  if (!S.nudge.length) return '';
  return `<div class="nudge"><b>עבר לטיפול של גוף אחר. לעדכן אותם?</b>${S.nudge.map((n, i) => `<div class="row"><span>${esc(n.body)}: ${esc(n.what)}</span>${bodyMails(n.body).length ? `<button class="btn small primary" data-nudge="${i}">הודעה ל${esc(n.body)} במייל</button>` : `<span class="when">אין עדיין משתמשים רשומים ב${esc(n.body)}</span>`}</div>`).join('')}<button class="btn small" id="nudgeclose">סגירה</button></div>`;
}

// ---- הזמנת משתמש במייל ----
function inviteText(u) {
  const first = (u.name || '').trim().split(' ')[0];
  const ask = u.role === 'viewer' ? ['מה יש שם בשבילך: מבט אחד על כל האינטגרציות, באיזה שלב כל אחת, מה מעכב ומתי היא צפויה להיסגר.']
    : u.role === 'manager' ? ['מה אני מבקש ממך: לעדכן את השלבים תוך כדי העבודה, ולעזור לגופים האחרים להיכנס לעניינים.']
    : [`מה אני מבקש ממך: כשמגיע שלב של ${u.body}, להיכנס ולסמן שהתחלתם, ולסמן שוב כשסיימתם. זה לוקח פחות מדקה.`];
  return { subject: 'הזמנה למערכת מעקב האינטגרציה',
    body: [`היי${first ? ' ' + first : ''},`, '',
      `אנחנו מתחילים לעבוד עם מערכת חדשה למעקב אחרי אינטגרציות של לקוחות, והוספתי אותך אליה מטעם ${u.body}.`, '',
      'הרעיון פשוט: במקום לרדוף אחד אחרי השני במיילים, כל גוף מסמן במערכת מתי התחיל ומתי סיים את החלק שלו, וכולם רואים איפה האינטגרציה עומדת ואצל מי היא מחכה.', '',
      ...ask, '',
      'איך נכנסים:', `1. פותחים את הקישור: ${location.origin}`, `2. מקלידים את המייל שלך: ${u.email}`, '3. מקבלים קוד למייל, מקלידים אותו ונכנסים. אין סיסמה, והכניסה נשמרת לחודש.', '',
      'בכניסה הראשונה יש מדריך קצר שעובר על המערכת.', 'זו גרסת ניסיון. אם משהו לא ברור או לא עובד, יש לחצן משוב קטן בתחתית המסך, וכל הערה עוזרת.', '',
      'תודה,' + (me1() ? '\n' + me1() : '')].join('\n') };
}
function custLine(s, cur, el) {
  if (s.side !== 'cust' || cur.status !== 'doing' || !(s.remind || []).some((n) => el >= n)) return '';
  const q = quietDays(s.id, cur, log(), S.holidays, S.today);
  return q >= 2 ? `<div class="alert">יום ${el} אצל הלקוח, ${days(q)} בלי עדכון.</div>` : '';
}
function reminderText(s, cur, el) {
  return `היי, תזכורת לגבי האינטגרציה של ${S.data.project.name}. השלב "${s.name}" פתוח כבר ${days(el)}, והתכנון היה ${plan(s)}. אשמח לעדכון מה המצב ומתי צפוי להסתיים. תודה`;
}
function remindRow(s, cur) {
  if (!needsReminder(s, cur, log(), S.holidays, S.today)) return '';
  return `<div class="row remind"><span>${days(quietDays(s.id, cur, log(), S.holidays, S.today))} בלי עדכון.</span><button class="btn small" data-act="remind">העתקת נוסח תזכורת</button><button class="btn small" data-act="reminded">שלחתי, לרשום ביומן</button></div>`;
}
function riskBlock() {
  const list = risks(S.data.project, st(), S.holidays, S.today, log()).filter((r) => !S.dismissed.includes(S.pid + ':' + r.id)).slice(0, 3);
  if (!list.length) return '';
  return `<h2>כדאי לשים לב</h2>${list.map((r) => `<div class="risk l${r.level}"><span>${esc(r.text)}</span><button class="btn small" data-dismiss="${esc(r.id)}">ראיתי</button></div>`).join('')}`;
}

// דחיפות: כמה זמן המשימה מחכה אצל הגוף. 0 רגיל, 1 לשים לב, 2 דחוף.
function urgency(s, steps = st(), start = S.data.project.start) {
  const cur = steps[s.id] || {}, status = cur.status || 'todo';
  if (s.side === 'gate') {
    const since = s.deps.map((d) => steps[d]?.end).filter(Boolean).sort().pop();
    const w = since ? Math.max(0, workdays(since, S.today, S.holidays) - 1) : 0;
    return { level: w >= 2 ? 2 : w >= 1 ? 1 : 0, text: w ? `ממתין לאישור כבר ${days(w)}` : 'מוכן לאישור מהיום' };
  }
  if (status === 'doing') {
    const el = elapsed(cur, S.holidays, S.today), z = zone(E(s, steps), el);
    return { level: z === 'over' ? 2 : z === 'buf' ? 1 : 0, text: z === 'over' ? `חורג מהמקסימום: פתוח ${days(el)}` : z === 'buf' ? `עבר את התכנון: פתוח ${days(el)}` : '' };
  }
  const since = s.deps.map((d) => steps[d]?.end || steps[d]?.approved_at).filter(Boolean).sort().pop() || start;
  const w = Math.max(0, workdays(since, S.today, S.holidays) - 1);
  return { level: w >= 2 ? 2 : w >= 1 ? 1 : 0, text: w ? `מחכה להתחלה כבר ${days(w)}` : 'נפתח היום' };
}
// ---- תבנית מייל מוכנה לשלב ----
const tplOf = (sid) => S.templates.find((t) => t.step_id === sid);
const tplFill = (t) => t.replaceAll('{פרויקט}', S.data?.project.name || '').replaceAll('{לקוח}', S.data?.project.name || '');
function mailBtn(s) {
  const t = tplOf(s.id);
  if (!t || S.user.role === 'viewer') return '';
  return `<details class="mailtpl"><summary>מייל מוכן לשלב הזה</summary>
    <div class="mailprev"><div><b>נושא:</b> ${esc(tplFill(t.subject))}</div><pre dir="auto">${esc(tplFill(t.body))}</pre></div>
    <div class="row"><button class="btn primary" data-mail="mailto" data-sid="${s.id}">פתיחת המייל</button><button class="btn" data-mail="copy" data-sid="${s.id}">העתקת נוסח</button></div></details>`;
}

// מה נפתח אחרי שהשלב מסתיים, כדי שהמשתמש יבין את מקומו בתהליך.
function nextAfter(s) {
  const direct = STEPS.filter((x) => x.deps.includes(s.id));
  if (s.side === 'gate') return direct.length ? `אחרי האישור נפתח: ${direct.map((x) => `"${x.name}" (${x.body})`).join(', ')}.` : 'אחרי האישור האינטגרציה נסגרת.';
  if (!direct.length) return '';
  const g = direct.find((x) => x.side === 'gate');
  if (g) { const after = STEPS.filter((x) => x.deps.includes(g.id)).map((x) => `"${x.name}"`); return `מה קורה אחרי שתסיימו: כשכל השלבים שלפני "${g.name}" יושלמו, ${g.body || 'מנהל האינטגרציה'} מאשר את השער${after.length ? `, ואז נפתח ${after.join(', ')}` : ', והאינטגרציה נסגרת'}.`; }
  return `מה קורה אחרי שתסיימו: נפתח ${direct.map((x) => `"${x.name}" (${x.body})`).join(', ')}.`;
}
const dateBtn = (label, act) => `<label class="btn datebtn">${label} <input type="date" max="${S.today}" data-date="${act}" aria-label="${label}"></label>`;
// כרטיס משימה: פס דחיפות, פעולה ראשית אחת, והשאר בפרטי השלב.
function taskCard(s) {
  const cur = st()[s.id] || {}, gate = s.side === 'gate', status = cur.status || 'todo', u = urgency(s);
  const stuck = !gate && isStuck(s, cur, S.holidays, S.today), el = elapsed(cur, S.holidays, S.today), edit = canEdit(S.user, s, cur);
  const lvl = stuck ? 2 : u.level;
  const notes = log().filter((l) => l.ref === s.id), nNotes = notes.length, lastNote = notes.find((l) => l.kind === 'note' || l.kind === 'reminder');
  const back = !gate && status === 'doing' && (s.route || []).length > 2 && !nextHop(s, cur) && !custWait(s);
  const banner = back && !stuck ? `חזר אליך מ${esc(s.body)}. נשאר לסגור` : gate ? u.text : custWait(s) ? `ממתין ללקוח ${days(el || 1)}` : stuck ? `חורג מהמקסימום: פתוח ${days(el)}. מה המצב?` : status === 'doing' ? (u.text || `בתהליך, ${days(el)}`) : u.text.replace('מחכה להתחלה כבר', 'מחכה לך כבר');
  const all = S.data.files || [], nFiles = all.filter((f) => f.step_id === s.id).length;
  const fill = all.filter((f) => f.step_id === s.id && f.return_body && !all.some((x) => x.reply_to === f.id) && canReturn(f));
  const actions = !edit ? `<div class="meta">רק ${esc(gate ? s.body || 'מנהל האינטגרציה' : custWait(s) ? 'מנהל האינטגרציה' : ballName(ballOf(s)))} מעדכן כאן.</div>`
    : gate ? `<button class="btn primary big" data-act="approve">אישור השער</button>${dateBtn('אושר בתאריך אחר', 'approve')}`
    : routeActions(s, cur, 'big');
  const pills = gate ? `<span class="pill">מאשר: ${esc(s.body || 'מנהל האינטגרציה')}</span>` : `<span class="pill">תכנון: ${plan(E(s))}</span>${status === 'doing' ? `<span class="pill">התחיל ב־${fmt(cur.start)}</span>` : ''}${status === 'doing' && (s.route || []).length > 1 ? `<span class="pill">${custWait(s) ? 'ממתין ללקוח' : 'הכדור אצל ' + esc(ballOf(s))}</span>` : ''}${cur.exp ? `<span class="pill">צפוי להתארך ל־${days(cur.exp)}</span>` : ''}`;
  return `<section class="task l${lvl}" data-step="${s.id}">
    <div class="taskbar">${I2.clock}<span>${banner}</span></div>
    <div class="taskbody">
      <div><div class="kicker">${gate ? 'שער' : `שלב ${stepNo(s)} מתוך ${REAL.length}`} · ${PHASES[s.phase]}${s.side === 'cust' ? ' · זמן המתנה ללקוח, מעדכן מנהל האינטגרציה' : ''}</div><h3>${esc(s.name)}</h3></div>
      <div class="pills">${pills}</div>
      ${gate ? '' : custLine(s, cur, el)}${edit && !gate ? remindRow(s, cur) : ''}${gate ? '' : mailBtn(s)}
      <div class="row">${actions}</div>
      ${fill.map((f) => `<div class="fillstrip">${I2.file}<div class="grow"><b>קובץ שמחכה למילוי:</b> ${esc(f.name)}<div class="when">צורף על ידי ${stamp(f)}</div></div><a class="btn" href="/api/files/${f.id}">הורדה</a>${upBtn('העלאת הקובץ המלא', s.id, `data-reply="${f.id}"`).replace('btn small', 'btn')}</div>`).join('')}
      ${S.user.role === 'viewer' ? '' : `<div class="lognote"><form class="inlf"><input type="text" data-note placeholder="${custWait(s) ? 'עדכון ליומן: פנייה ללקוח, מה הוא ענה' : 'עדכון ליומן: מה קרה בשלב הזה?'}" aria-label="עדכון ליומן לשלב ${esc(s.name)}"></form><button class="btn" data-act="note">הוספה ליומן</button></div>`}
      ${lastNote ? `<div class="lastlog"><b>עדכון אחרון:</b> ${esc(lastNote.t)} <span class="when">${fmt(lastNote.d)} · ${esc(lastNote.by || '')}</span></div>` : ''}
      <div class="taskicons"><button data-open-step="${s.id}" data-dtab="log">${I2.note}כל הפעילות${nNotes ? ` (${nNotes})` : ''}</button><button data-open-step="${s.id}" data-dtab="files">${I2.clip}קבצים${nFiles ? ` (${nFiles})` : ''}</button><button data-open-step="${s.id}" data-dtab="log">${I2.more}עוד פעולות</button></div>
      ${nextAfter(s) ? `<div class="after">${esc(nextAfter(s))}</div>` : ''}
    </div></section>`;
}
// תגית מצב אחידה לשלב, לכל המסכים.
function stepPill(s, steps = st()) {
  const cur = steps[s.id] || {};
  if (s.side === 'gate') { const g = gateState(s, steps); return g === 'passed' ? ['אושר', 'ok'] : g === 'ready' ? ['ממתין לאישור', 'buf'] : ['שער', 'todo']; }
  if (cur.status === 'done') return ['הושלם', 'ok'];
  if (cur.status === 'doing') { const el = elapsed(cur, S.holidays, S.today), z = zone(eff(s, cur), el), d = el ? `, יום ${el}` : ''; return z === 'over' ? [`חורג${d}`, 'over'] : z === 'buf' ? [`במרווח${d}`, 'buf'] : custWait(s, steps) ? [`ממתין ללקוח${d}`, 'cust'] : [`בתהליך${d}`, 'cust']; }
  if (STEPS.includes(s) && canStart(s, steps)) return isMine(s) && S.user.role !== 'viewer' ? ['מחכה לך', 'over'] : ['אפשר להתחיל', 'buf'];
  return ['לא התחיל', 'todo'];
}
function otherRow(s) {
  const [t, c] = stepPill(s), who = ballName(ballOf(s));
  return `<li><button class="orow" data-open-step="${s.id}"><span class="avatar">${esc(who[0])}</span><span class="grow"><b>${esc(s.name)}</b><span class="when">${esc(who)}</span></span><span class="badge ${c}">${t}</span></button></li>`;
}
function viewNow() {
  const gates = STEPS.filter((s) => s.side === 'gate' && gateState(s, st()) === 'ready');
  const stuck = STEPS.filter((s) => s.side !== 'gate' && isStuck(s, st()[s.id], S.holidays, S.today));
  const doing = STEPS.filter((s) => st()[s.id]?.status === 'doing' && !stuck.includes(s));
  const next = STEPS.filter((s) => canStart(s, st()));
  const open = [...stuck, ...gates, ...doing, ...next], closed = !!st().g3?.approved_at, viewer = S.user.role === 'viewer';
  const mine = viewer ? [] : open.filter((s) => isMine(s)), custw = viewer || !tracksCust() ? [] : open.filter((s) => custWait(s)), rest = open.filter((s) => !mine.includes(s) && !custw.includes(s));
  const urgent = mine.filter((s) => stuck.includes(s) || urgency(s).level === 2).length, pend = viewer ? '' : pendingFiles(), n = mineCount();
  let empty = '';
  if (!viewer && !mine.length && !pend) {
    const nxt = STEPS.find((s) => s.body === S.user.body && !isComplete(s.id, st()));
    const when = nxt ? summary(S.data.project, st(), S.holidays, S.today).opt[nxt.id][nxt.side === 'gate' ? 'end' : 'start'] : null;
    empty = `<div class="emptystate"><span class="okic">${CHECK}</span><b>אין כרגע משימות שמחכות ל${esc(S.user.body)}</b><span>${nxt ? `השלב הבא שלכם: "${esc(nxt.name)}", צפוי בסביבות ${fmt(when)}.` : `כל השלבים של ${esc(S.user.body)} בפרויקט הזה הושלמו.`}</span></div>`;
  }
  // יומן הפרויקט: שדה כתיבה בולט ושני העדכונים הכלליים האחרונים, מיד אחרי המשימות.
  const gen = log().filter((l) => l.ref === 'projlog' && (l.kind === 'note' || !l.kind));
  const jbox = viewer ? '' : `<section class="jcard" aria-label="יומן הפרויקט"><div class="jhead"><b>יומן הפרויקט</b><span class="when">עדכון כללי שכולם רואים: שיחה עם הלקוח, החלטה, עיכוב, משהו שכדאי שיידעו</span></div>
    <div class="row"><form class="inlf"><input type="text" class="grow" id="qnote" placeholder="מה חדש בפרויקט?" aria-label="עדכון כללי ליומן הפרויקט"></form><button class="btn primary" id="qsave">הוספה ליומן</button></div>
    ${gen.length ? `<ul class="timeline mini">${gen.slice(0, 2).map((l) => `<li><i></i><div><div>${esc(l.t)}</div><div class="when">${fmt(l.d)} · ${esc(l.by || '')}</div></div></li>`).join('')}</ul>` : '<div class="when">עוד אין עדכונים כלליים. העדכון הראשון שלך יופיע כאן.</div>'}
    <button class="linkbtn" data-tab="log">לכל היומן${log().length ? ` (${log().length})` : ''}</button></section>`;
  const journal0 = closed ? '' : jbox, journal = closed || !rest.length ? jbox : '';
  const hint = !viewer && !closed && localStorage.getItem('it.hint.ball') !== '1' ? `<div class="hint"><div><b>מה זה "הכדור"?</b><div class="when">מי שצריך לעשות את הצעד הבא. לכל שלב יש מסלול קבוע: כשמסמנים שסיימתם את החלק שלכם, הכדור עובר לבד לגוף הבא, וזה נרשם ביומן.</div></div><button class="btn small" data-hint="ball">הבנתי</button></div>` : '';
  return `${closed ? '<div class="emptystate"><span class="okic">' + CHECK + '</span><b>האינטגרציה נסגרה</b><span>כל השלבים הושלמו ושער 3 אושר.</span></div>' : `${riskBlock()}${hint}
    ${viewer ? '' : `<section class="minebox ${urgent ? 'hot' : n ? 'warm' : ''}" aria-label="המשימות שלך"><div class="minehead"><span class="count">${n}</span><div><b>${n ? (n === 1 ? 'משימה אחת מחכה אצלך' : 'משימות מחכות אצלך') : 'אין משימות שמחכות אצלך'}</b><div class="when">${esc(S.user.body)}${urgent ? ` · דחופות: ${urgent}` : ''}</div></div></div>${pend}${mine.map(taskCard).join('')}${empty}</section>${custw.length ? `<h2 class="others">ממתין ללקוח, במעקב שלך</h2>${custw.map(taskCard).join('')}` : ''}`}
    ${rest.length ? `${journal0}<h2 class="others">${viewer ? 'פתוח עכשיו בפרויקט' : 'אצל גופים אחרים'}</h2><ul class="olist">${rest.map(otherRow).join('')}</ul>` : viewer ? '<div class="emptystate"><b>אין כרגע פעולות פתוחות</b></div>' : ''}`}
    ${journal}`;
}

// ---- פרטי שלב בלוח צד: מצב, פעולות, פעילות, קבצים ומייל מוכן במקום אחד ----
function drawer() {
  if (!S.drawer || !S.data || !def(S.drawer)) return '';
  const s = def(S.drawer), cur = st()[s.id] || {}, gate = s.side === 'gate', par = PAR.includes(s), status = cur.status || 'todo';
  const edit = canEdit(S.user, s, cur), el = elapsed(cur, S.holidays, S.today), e = gate || par ? s : E(s), [pt, pc] = stepPill(s);
  const kicker = gate ? `שער · ${PHASES[s.phase]}` : par ? `משימה מקבילה, לא חוסמת את הנתיב · ${esc(s.body)}` : `שלב ${stepNo(s)} מתוך ${REAL.length} · ${PHASES[s.phase]} · ${esc(s.body)}`;
  let planbox = '';
  if (!gate && !par) {
    const sched = summary(S.data.project, st(), S.holidays, S.today).opt[s.id], mx = e.max ?? Math.max(e.min, el || 0, 1), tot = Math.max(mx, el || 0, 1);
    const okW = Math.min(el || 0, Math.max(e.min, 1)), bufW = Math.max(0, Math.min(el || 0, mx) - Math.max(e.min, 1)), overW = Math.max(0, (el || 0) - mx);
    planbox = `<div class="planbox"><div class="row spread when"><span>${cur.start ? `התחיל ב־${fmt(cur.start)}${cur.end ? `, הסתיים ב־${fmt(cur.end)}` : ''}` : `צפוי להתחיל ב־${fmt(sched.start)}`}</span><span>תכנון: ${plan(e)}</span></div>
      ${el ? `<div class="planbar"><i class="ok" style="flex:${okW}"></i><i class="buf" style="flex:${bufW}"></i><i class="over" style="flex:${overW}"></i><i style="flex:${Math.max(0, tot - (el || 0))}"></i></div><div>${status === 'done' ? `נמשך ${days(el)}.` : `פתוח ${days(el)}.`} ${overW ? 'עבר את המקסימום.' : bufW ? 'עבר את המינימום, עדיין בתוך המרווח.' : 'בתוך הזמן המתוכנן.'}${status === 'doing' ? ` הכדור אצל <b>${esc(ballOf(s))}</b>.` : ''}</div>` : `<div>${canStart(s, st()) ? 'אפשר להתחיל עכשיו.' : `ממתין לשלבים שלפניו: ${s.deps.filter((d) => !isComplete(d, st())).map((d) => `"${esc(def(d).name)}"`).join(', ')}.`}</div>`}</div>`;
  }
  let actions = '';
  if (edit) {
    if (gate) actions = cur.approved_at ? `<button class="btn" data-act="unapprove">ביטול אישור השער</button>` : gateState(s, st()) === 'ready' ? `<button class="btn primary" data-act="approve">אישור השער</button>${dateBtn('אושר בתאריך אחר', 'approve')}` : '';
    else if (par) actions = status === 'todo' ? '<button class="btn primary" data-act="start">התחלנו</button>' : status === 'doing' ? '<button class="btn primary" data-act="finish">סיימנו</button><button class="btn" data-act="reset">החזרה ל"לא התחיל"</button>' : '<button class="btn" data-act="reset">פתיחה מחדש</button>';
    else actions = (status === 'doing' || (status === 'todo' && canStart(s, st())) ? routeActions(s, cur) : '')
      + (status !== 'done' && S.user.role === 'manager' ? `<div class="dfield"><label>העברה ידנית של הכדור, מחוץ למסלול <select data-ball>${[...BODIES, CUSTOMER].map((b) => `<option ${b === ballOf(s) ? 'selected' : ''}>${b}</option>`).join('')}</select></label><button class="btn small" data-act="ball">העברה</button></div>` : '')
      + (status === 'doing' ? `<div class="dfield"><label>השלב יתארך, סך הכול ימי עבודה <input type="number" min="1" max="120" value="${cur.exp || ''}" data-exp></label><button class="btn small" data-act="exp">עדכון</button></div>` : '')
      + (status !== 'todo' ? '<button class="btn small" data-act="reset">החזרה ל"לא התחיל"</button>' : '');
  }
  const entries = log().filter((l) => l.ref === s.id), nFiles = (S.data.files || []).filter((f) => f.step_id === s.id).length, tpl = !gate && tplOf(s.id) && S.user.role !== 'viewer';
  const tab = S.dtab === 'mail' && !tpl ? 'log' : S.dtab;
  const dot = { status: 'ok', gate: 'ok', file: 'buf', ball: 'cust', undo: 'over', plan: 'buf' };
  const body = tab === 'files' ? (fileBlock(s.id) || '<div class="when">אין קבצים בשלב הזה.</div>')
    : tab === 'mail' ? mailBtn(s).replace('<details class="mailtpl">', '<details class="mailtpl" open>')
    : `${S.user.role === 'viewer' ? '' : `<div class="row"><form class="inlf"><input type="text" class="grow" placeholder="${s.side === 'cust' && status === 'doing' ? 'תיעוד פנייה ללקוח' : 'מה חדש בשלב הזה?'}" aria-label="הערה חדשה" data-note></form><button class="btn" data-act="note">שמירה</button></div>`}
      ${entries.length ? `<ul class="timeline">${entries.map((l) => `<li><i class="${dot[l.kind] || ''}"></i><div><div>${esc(l.t)}</div><div class="when">${fmt(l.d)} · ${esc(l.by || '')}</div></div></li>`).join('')}</ul>` : '<div class="when">עוד אין פעילות בשלב הזה.</div>'}`;
  return `<div class="drawerwrap"><div class="backdrop" data-drawerclose></div>
    <aside class="drawer" data-step="${s.id}" role="dialog" aria-modal="true" aria-label="פרטי השלב ${esc(s.name)}">
      <div class="dhead"><div class="grow"><div class="kicker">${kicker}</div><h2>${esc(s.name)}</h2><span class="badge ${pc}">${pt}</span>${s.tag ? ` <span class="badge ${s.required ? 'req' : 'flex'}">${s.tag}</span>` : ''}</div><button class="btn small" id="copylink" title="קישור ישיר לשלב הזה, לשליחה במייל או בהודעה">העתקת קישור</button><button class="iconbtn" data-drawerclose aria-label="סגירה">${I2.x}</button></div>
      ${planbox}
      ${actions ? `<div class="dactions">${actions}</div>` : edit ? '' : `<div class="when">רק ${esc(s.side === 'cust' ? 'מנהל האינטגרציה' : s.body || 'מנהל האינטגרציה')} מעדכן את השלב הזה.</div>`}
      <div class="dtabs" role="tablist"><button role="tab" data-dtabset="log" aria-selected="${tab === 'log'}">פעילות${entries.length ? ` (${entries.length})` : ''}</button><button role="tab" data-dtabset="files" aria-selected="${tab === 'files'}">קבצים${nFiles ? ` (${nFiles})` : ''}</button>${tpl ? `<button role="tab" data-dtabset="mail" aria-selected="${tab === 'mail'}">מייל מוכן</button>` : ''}</div>
      <div class="dbody">${body}</div>
    </aside></div>`;
}

function planForm() {
  const s = def(S.planEdit), cur = st()[s.id] || {}, e = E(s);
  return `<form class="planform" id="planform"><b>שינוי התכנון: ${esc(s.name)}</b><span class="when">${esc(s.body)} · בייסליין: ${plan(s)}</span>
    <div class="row"><label>מינימום, ימי עבודה<input type="number" name="min" min="0" max="90" required value="${e.min}"></label><label>מקסימום, ימי עבודה<input type="number" name="max" min="0" max="90" value="${e.max ?? ''}" ${s.max == null ? 'placeholder="ללא"' : 'required'}></label>
    ${(cur.status || 'todo') === 'todo' ? `<label>לא להתחיל לפני<input type="date" name="start" min="${S.data.project.start}" value="${cur.plan_start || ''}"></label>` : ''}</div>
    <div class="row"><button class="btn primary">שמירה</button>${cur.plan_min != null || cur.plan_max != null || cur.plan_start ? '<button type="button" class="btn" id="planreset">החזרה לבייסליין</button>' : ''}<button type="button" class="btn" data-planedit="">ביטול</button></div>
    <span class="when">השינוי חל רק על הפרויקט הזה. כל השלבים שאחריו זזים בהתאם, והכפתור "תכנון מקורי" במפה ממשיך להראות את התכנון המקורי.</span></form>`;
}
// תצוגת "לפי שלבים": חמשת שלבי־העל כעמודות, ובכל אחת התחנות לפי הסדר. שלבים עם אותן תלויות מקובצים כ"במקביל".
function viewPhases() {
  const R = summary(S.data.project, st(), S.holidays, S.today).opt, ph = phaseInfo();
  const who = (s) => (s.side === 'cust' ? `${s.body}, המתנה ללקוח` : s.body || 'מנהל האינטגרציה');
  const dot = (s) => { const c = st()[s.id] || {}; if (s.side === 'gate') return 'g' + (c.approved_at ? ' d' : gateState(s, st()) === 'ready' ? ' w' : ''); return (c.status === 'done' ? 'd' : c.status === 'doing' ? 'c' : canStart(s, st()) ? 'w' : '') + (s.side === 'cust' ? ' k' : ''); };
  const sub = (s) => { const c = st()[s.id] || {}; return s.side === 'gate' ? (c.approved_at ? `אושר ב־${d2(c.approved_at)}` : gateState(s, st()) === 'ready' ? 'ממתין לאישור' : 'נקודת אישור') : c.status === 'done' ? `הושלם ב־${d2(c.end)}` : (c.status || 'todo') === 'todo' && !canStart(s, st()) ? plan(E(s)) : stepPill(s)[0]; };
  const cols = ph.map((x) => {
    const list = STEPS.filter((s) => s.phase === x.i), from = list.map((s) => R[s.id].start).sort()[0], to = list.map((s) => R[s.id].end).sort().pop();
    const groups = [];
    for (const s of list) { const k = s.side === 'gate' ? 'g' + s.id : s.deps.join(','), g = groups[groups.length - 1]; if (g && g.k === k) g.items.push(s); else groups.push({ k, items: [s] }); }
    const stations = groups.map((g) => {
      if (g.items.length === 1) { const s = g.items[0]; return `<li><button class="stn" data-open-step="${s.id}"><i class="sdot ${dot(s)}"></i><span class="grow"><b>${esc(s.name)}</b><span class="when">${esc(who(s))} · ${sub(s)}</span></span></button></li>`; }
      const same = g.items.every((s) => s.short === g.items[0].short), all = (f) => g.items.every(f), any = (f) => g.items.some(f), stat = (s) => st()[s.id]?.status;
      const gd = all((s) => stat(s) === 'done') ? 'd' : any((s) => stat(s) === 'doing') ? 'c' : any((s) => canStart(s, st())) ? 'w' : '';
      return `<li class="stn grp"><i class="sdot ${gd}"></i><div class="pargrp"><em>${g.items.length} במקביל${same ? ': ' + esc(g.items[0].short) : ''}</em>${g.items.map((s) => `<button class="prow" data-open-step="${s.id}"><i class="sdot sm ${dot(s)}"></i><span class="grow"><span>${esc(same ? who(s) : s.short)}</span><small>${same ? sub(s) : esc(who(s))}</small></span></button>`).join('')}</div></li>`;
    }).join('');
    return `<section class="phcol ${x.state}" aria-label="${x.name}"><div class="phhd"><span class="phnum">${x.state === 'done' ? CHECK : x.i + 1}</span><div><b>${x.name}</b><span class="when">${x.state === 'todo' ? 'צפי: ' : ''}${from === to ? d2(from) : `${d2(from)} עד ${d2(to)}`}${x.state === 'done' ? ' · הושלם' : x.state === 'cur' ? ' · כאן נמצאים' : ''}</span></div></div><ul class="stns">${stations}</ul></section>`;
  }).join('');
  const pd = (p) => { const c = st()[p.id]?.status; return c === 'done' ? 'd' : c === 'doing' ? 'c' : ''; };
  const leg = [['d', 'הושלם'], ['c', 'פתוח עכשיו'], ['w', 'מחכה להתחלה'], ['', 'מתוכנן'], ['k', 'המתנה ללקוח'], ['g', 'שער']];
  return `<div class="phcols">${cols}</div>
    <section class="parstrip" aria-label="משימות מקבילות"><b>משימות מקבילות</b>${PAR.map((p) => `<button class="parchip" data-open-step="${p.id}"><i class="sdot sm ${pd(p)}"></i>${esc(p.name)} · ${esc(p.body)}</button>`).join('')}</section>
    <div class="row legend2">${leg.map(([c, l]) => `<span><i class="sdot sm ${c}"></i>${l}</span>`).join('')}</div>`;
}
function viewMap() {
  const mgr = S.user.role === 'manager';
  if (S.mapView === 'phase') return `<div id="mapbody" class="mapbody">${viewPhases()}</div>`;
  const leg = [['dn', 'הושלם'], ['cu', 'פתוח עכשיו'], ['fu', 'מתוכנן'], ['k fu', 'המתנה ללקוח'], ['sb', 'במרווח'], ['so', 'חורג מהמקסימום']];
  return `<div id="mapbody" class="mapbody"><div class="panel"><div class="row legend2">${leg.map(([c, l]) => `<span><i class="lsw ${c}"></i>${l}</span>`).join('')}<span><i class="lsw gate"></i>שער</span><span style="flex:1"></span><button class="chipbtn" data-maptog="mapDeps" aria-pressed="${S.mapDeps}">קווי תלות</button><button class="chipbtn" data-maptog="mapBase" aria-pressed="${S.mapBase}">תכנון מקורי</button></div>
    <div class="mapwrap">${mapTime(S.data.project, st(), S.holidays, S.today, { deps: S.mapDeps, base: S.mapBase, par: S.mapPar, phases: phaseInfo(), width: mapWidth() })}</div>
    ${S.planEdit ? planForm() : `<div class="mapdetail" id="mapdetail">לחיצה על שלב במפה מציגה את הפרטים שלו.${mgr ? ' בשלב שעוד לא הושלם אפשר גם לשנות את הזמנים ואת המרווח.' : ''}</div>`}</div></div>`;
}
function mapDetail(id) {
  const s = def(id), cur = st()[id] || {}, lab = { todo: 'לא התחיל', doing: 'בתהליך', done: 'הושלם' };
  if (s.side === 'gate') return `<b>${esc(s.name)}</b> · מאשר: ${esc(s.body || 'מנהל האינטגרציה')} · ${cur.approved_at ? 'אושר ב־' + fmt(cur.approved_at) : 'עוד לא אושר'}`;
  const el = elapsed(cur, S.holidays, S.today);
  return `<b>${esc(s.name)}</b> · ${esc(s.body)} · ${lab[cur.status || 'todo']}${el != null ? ' · ' + days(el) : ''}${s.min != null ? ' · תכנון: ' + plan(E(s)) + (cur.plan_start ? ', לא לפני ' + fmt(cur.plan_start) : '') : ''}${cur.start ? ' · ' + fmt(cur.start) + (cur.end ? ' עד ' + fmt(cur.end) : '') : ''}`;
}

function viewAll() {
  const sum = summary(S.data.project, st(), S.holidays, S.today), ph = phaseInfo(), all = S.data.files || [];
  const openNow = (s) => (s.side === 'gate' ? gateState(s, st()) === 'ready' : st()[s.id]?.status === 'doing' || (STEPS.includes(s) && canStart(s, st())));
  const pass = { all: () => true, mine: (s) => s.body === S.user.body || ballOf(s) === S.user.body, open: openNow, done: (s) => (STEPS.includes(s) ? isComplete(s.id, st()) : st()[s.id]?.status === 'done') }[S.stepFilter] || (() => true);
  if (!S.openPh) S.openPh = new Set([(ph.find((x) => x.state === 'cur') || ph[0]).i]);
  const chip = (k, l) => `<button class="chipbtn" data-filter="${k}" aria-pressed="${S.stepFilter === k}">${l}</button>`;
  const row = (s) => {
    const cur = st()[s.id] || {}, [t, c] = stepPill(s), el = elapsed(cur, S.holidays, S.today), nF = all.filter((f) => f.step_id === s.id).length, gate = s.side === 'gate';
    const when = gate ? (cur.approved_at ? `אושר ב־${d2(cur.approved_at)}` : `צפוי ב־${d2(sum.opt[s.id].end)}`) : cur.status === 'done' ? `${cur.start ? d2(cur.start) + ' עד ' : ''}${d2(cur.end)}${el ? ' · ' + days(el) : ''}` : cur.status === 'doing' ? `מ־${d2(cur.start)}` : STEPS.includes(s) ? `צפוי ב־${d2(sum.opt[s.id].start)} · ${plan(E(s))}` : '';
    const edited = cur.plan_min != null || cur.plan_max != null || cur.plan_start;
    return `<li><button class="srow ${gate ? 'gate' : ''}" data-open-step="${s.id}"><span class="sname"><b>${esc(s.name)}</b><span class="when">${esc(s.body || 'מנהל האינטגרציה')}${s.tag ? ' · ' + s.tag : ''}${edited ? ' · התכנון שונה' : ''}</span></span><span class="spill"><span class="badge ${c}">${t}</span></span><span class="swhen when">${when}</span><span class="sfiles when">${nF ? I2.clip + nF : ''}</span><span class="chev">${I2.down}</span></button></li>`;
  };
  const block = (key, title, sub, state, list) => {
    const rows = list.filter(pass), open = S.stepFilter === 'all' ? S.openPh.has(key) : rows.length > 0;
    if (S.stepFilter !== 'all' && !rows.length) return '';
    return `<section class="phase ${state}"><button class="phead" data-phase="${key}" aria-expanded="${open}"><i></i><b>${title}</b><span class="when">${sub}</span><span class="grow"></span><span class="chev">${I2.down}</span></button>${open ? `<ul>${rows.map(row).join('')}</ul>` : ''}</section>`;
  };
  const gen = all.filter((f) => f.step_id === 'projlog');
  const blocks = ph.map((x) => block(x.i, x.name, x.state === 'done' ? `${x.done} מתוך ${x.n} הושלמו` : x.state === 'cur' ? `${x.done} מתוך ${x.n} · כאן הפרויקט עכשיו` : `${x.n} שלבים · צפוי מ־${d2(STEPS.filter((s) => s.phase === x.i).map((s) => sum.opt[s.id].start).sort()[0])}`, x.state, STEPS.filter((s) => s.phase === x.i))).join('')
    + block(9, 'משימות מקבילות', `${PAR.filter((p) => st()[p.id]?.status === 'done').length} מתוך ${PAR.length} · לא חוסמות את הנתיב`, 'par', PAR);
  return `<div class="toolbar">${chip('all', 'הכול')}${chip('mine', 'של ' + esc(S.user.body))}${chip('open', 'פתוחים עכשיו')}${chip('done', 'הושלמו')}<span class="grow"></span>${S.user.role !== 'viewer' ? '<button class="btn" id="openretro">הזנה בדיעבד</button>' : ''}<button class="btn" id="copystatus">העתקת דוח סטטוס</button></div>
    ${blocks || '<div class="emptystate"><b>אין שלבים שמתאימים לסינון הזה</b></div>'}
    <div class="panel genfiles" data-files="projlog"><div class="fhead"><b>קבצים כלליים של הפרויקט</b><span class="when">מסמכים ששייכים לפרויקט כולו ולא לשלב מסוים, למשל חוזה או סיכום פגישה</span>${S.user.role === 'manager' ? upBtn('העלאת קובץ כללי', 'projlog').replace('btn small', 'btn primary') : ''}</div>
    ${gen.map((f) => `<div class="frow plain"><div class="fmain"><a href="/api/files/${f.id}">${esc(f.name)}</a> <span class="when">${kb(f.size)} · הועלה על ידי ${stamp(f)}</span>${delBtn(f)}</div></div>`).join('') || '<div class="when">עוד לא הועלו קבצים כלליים.</div>'}</div>`;
}

function viewLog() {
  const name = (ref) => (ref === 'projlog' ? 'כללי' : def(ref)?.name || ref);
  const rows = S.data.log.filter((l) => !S.logRef || l.ref === S.logRef);
  const refs = [...new Set(S.data.log.map((l) => l.ref))];
  return `<div class="row" style="margin-bottom:.5rem">סינון: <select id="logref"><option value="">כל הרשומות</option>${refs.map((r) => `<option value="${r}" ${r === S.logRef ? 'selected' : ''}>${esc(name(r))}</option>`).join('')}</select></div>
    <div class="log">${rows.length ? `<ul>${rows.map((l) => `<li><div class="when">${fmt(l.d)} · ${esc(name(l.ref))} · ${esc(l.by || '')}</div><div>${esc(l.t)}</div></li>`).join('')}</ul>` : '<p class="empty">אין רשומות.</p>'}</div>`;
}

// ---- הזנה בדיעבד ----
function retroRows() {
  if (!S.retro) {
    S.retro = {};
    for (const s of [...STEPS, ...PAR]) {
      const c = st()[s.id] || {};
      S.retro[s.id] = s.side === 'gate' ? { approved: !!c.approved_at, approved_at: c.approved_at || '' } : { status: c.status || 'todo', start: c.start || '', end: c.end || '' };
    }
  }
  return S.retro;
}
function retroChanges() {
  const out = [];
  for (const s of [...STEPS, ...PAR]) {
    const r = retroRows()[s.id], c = st()[s.id] || {};
    if (s.side === 'gate') { if ((r.approved ? r.approved_at : '') !== (c.approved_at || '')) out.push({ id: s.id, approved_at: r.approved ? r.approved_at : null }); }
    else if (r.status !== (c.status || 'todo') || r.start !== (c.start || '') || r.end !== (c.end || '')) out.push({ id: s.id, status: r.status, start: r.start || null, end: r.status === 'done' ? r.end || null : null });
  }
  return out;
}
function retroError(s, r) {
  if (s.side === 'gate') return r.approved && !r.approved_at ? 'צריך תאריך אישור' : '';
  if (r.status === 'doing' && !r.start) return 'צריך תאריך התחלה';
  if (r.start && r.end && r.end < r.start) return 'הסיום לפני ההתחלה';
  return '';
}
function viewRetro() {
  const rows = retroRows();
  const line = (s) => {
    const r = rows[s.id], ok = canEdit(S.user, s, st()[s.id]), dis = ok ? '' : 'disabled';
    const err = retroError(s, r);
    if (s.side === 'gate') return `<tr data-r="${s.id}"><td><b>${esc(s.name)}</b></td><td><label class="row"><input type="checkbox" data-f="approved" ${r.approved ? 'checked' : ''} ${dis}> אושר</label></td><td colspan="2"><input type="date" max="${S.today}" data-f="approved_at" value="${r.approved_at}" ${dis} ${r.approved ? '' : 'hidden'}></td><td class="err">${err}</td></tr>`;
    return `<tr data-r="${s.id}"><td>${esc(s.name)}<div class="when">${esc(s.body)}</div></td>
      <td><select data-f="status" ${dis}>${[['todo', 'לא התחיל'], ['doing', 'בתהליך'], ['done', 'הושלם']].map(([k, l]) => `<option value="${k}" ${r.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
      <td><input type="date" max="${S.today}" data-f="start" value="${r.start}" ${dis} ${r.status === 'todo' ? 'hidden' : ''}></td>
      <td><input type="date" max="${S.today}" data-f="end" value="${r.end}" ${dis} ${r.status === 'done' ? '' : 'hidden'}></td><td class="err">${err}</td></tr>`;
  };
  const n = retroChanges().length;
  const errs = [...STEPS, ...PAR].map((s) => [s, retroError(s, rows[s.id])]).filter((x) => x[1]), bad = errs.length > 0;
  return `<h2>הזנה בדיעבד: ${esc(S.data.project.name)}</h2>
    <p class="empty" style="padding:0 0 .5rem">מסמנים לכל שלב איפה הוא עומד ומתי. שלב שהושלם אפשר להשאיר בלי תאריכים אם לא זוכרים. תאריך מוקדם מפתיחת הפרויקט יקדים אותה אוטומטית.</p>
    <div class="row" style="margin-bottom:.75rem"><button class="btn primary" id="retrosave" ${n && !bad ? '' : 'disabled'}>שמירת ${n} שינויים</button><button class="btn" id="retrofill">השלמת תאריכים חסרים לפי התכנון</button><button class="btn" id="retrocancel">ביטול</button></div>
    ${bad ? `<div class="retroerr"><b>אי אפשר לשמור עדיין.</b> ${errs.length === 1 ? 'צריך לתקן שורה אחת' : `צריך לתקן ${errs.length} שורות`}:<ul>${errs.map(([x, e]) => `<li><button class="linkbtn" data-jump="${x.id}">${esc(x.name)}</button>: ${e}</li>`).join('')}</ul></div>` : ''}
    <div class="tablewrap"><table><thead><tr><th>שלב</th><th>מצב</th><th>התחיל</th><th>הסתיים</th><th></th></tr></thead><tbody>
    ${PHASES.map((ph, i) => `<tr class="phase"><td colspan="5">${ph}</td></tr>` + STEPS.filter((x) => x.phase === i).map(line).join('')).join('')}
    <tr class="phase"><td colspan="5">משימות מקבילות</td></tr>${PAR.map(line).join('')}</tbody></table></div>`;
}

// ---- דשבורד הנהלה: מחזור החיים המלא של כל לקוח, מהליד ועד תחילת הפעילות ----
const nf = (n) => Number(n || 0).toLocaleString('he-IL');
const money = (n) => '₪' + nf(n);
const volRange = (a, b) => (b > a ? `${nf(a)} עד ${nf(b)}` : nf(b));
const pipelineRows = () => customers(S.leads, S.projects, stepsOf, S.holidays, S.today);
const courtBadge = (c) => (c ? `<span class="badge ${{ post: 'over', customer: 'buf', third: 'cust' }[c]}">${COURTS[c]}</span>` : '');
const confBadge = (r) => (r.conf === 'confirmed' || !r.dayMax ? '' : `<span class="badge buf">${VOL_CONF[r.conf]}</span>`);
const dm = (d) => `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}`;
// שורה אחת ב"מה זז": שלב שהושלם, שער שאושר (מעבר משלב לשלב), או אבן דרך שעודכנה.
function moveLine(e) {
  const what = e.kind === 'gate' ? (e.closed ? 'האינטגרציה נסגרה' : `עבר משלב ${PHASES[e.from]} לשלב ${PHASES[e.to]}`)
    : e.kind === 'step' ? `הושלם: ${esc(e.step)} <span class="when">(${PHASES[e.from]})</span>`
      : `${MILESTONES[e.ms]}: ${MS_STATUS[e.status]}`;
  return `<li><span class="mvd">${dm(e.d)}</span><span class="grow"><b>${esc(e.name)}</b><span>${what}</span></span>${e.kind === 'gate' ? '<span class="badge ok">מעבר שלב</span>' : ''}</li>`;
}
const MS_CLS = { todo: 'todo', doing: 'doing', wait_cust: 'wcust', wait_us: 'wus', wait_third: 'wthird', done: 'done', na: 'todo' };
function msCell(r, i) {
  const s = r.ms[i], g = r.integ;
  if (i === 2 && g && !g.closed) {
    return `<span class="mscell ${r.late ? 'late' : s === 'wait_cust' ? 'wcust' : 'doing'}"><b>${g.cur ? `${PHASES[g.cur.phase]}: ${esc(g.cur.short)}` : 'בתהליך'}</b><span>הכדור אצל ${esc(g.balls.map(ballName).join(', ') || 'מנהל האינטגרציה')}</span><span>${r.late ? `${days(r.delay)} באיחור` : 'בזמן'}</span></span>`;
  }
  const d = r.lead?.ms[i] || {};
  const tip = [d.owner && 'ממתין אצל: ' + d.owner, d.blocker && 'חסם: ' + d.blocker, d.action && 'פעולה נדרשת: ' + d.action].filter(Boolean).join('\n');
  return `<span class="mscell ${MS_CLS[s]}" ${tip ? `title="${esc(tip)}"` : ''}><b>${MS_STATUS[s]}</b>${d.due && !msClosed(s) ? `<span>יעד ${fmt(d.due)}</span>` : ''}</span>`;
}
function custRow(r) {
  const l = r.lead;
  const growing = r.dayNow !== null && r.dayNow < r.dayMax;
  const vol = r.dayMax ? `<b>${growing ? `${nf(r.dayNow)} היום, יעד ` : ''}${volRange(r.dayMin, r.dayMax)}</b><span class="when">חבילות ליום${l.vol_horizon ? ' · ' + esc(l.vol_horizon) : ''}${l.mix ? ' · ' + esc(l.mix) : ''}</span>${confBadge(r)}` : `<span class="when">${l?.vol_text ? esc(l.vol_text) : 'נפח לא הוזן'}</span>`;
  const name = r.project ? `<button class="cname" data-open="${r.project.id}" title="כניסה לפרויקט">${esc(r.name)}</button>` : `<button class="cname" data-lead="${r.key}">${esc(r.name)}</button>`;
  return `<div class="crow ${r.dropped ? 'dropped' : ''}" role="row">
    <span>${name}${r.dropped ? '<span class="badge todo">ירד מהפרק</span>' : ''}</span>
    <span>${vol}${r.revenue ? `<span class="when">${money(r.revenue)} לשנה</span>` : ''}</span>
    ${[0, 1, 2, 3].map((i) => msCell(r, i)).join('')}
    <span>${r.live ? '<span class="badge ok">פעיל</span>' : courtBadge(r.court)}${l?.waiting_on && !r.live ? `<span class="when">ממתין אצל: ${esc(l.waiting_on)}</span>` : ''}${l?.next_step ? `<span>${esc(l.next_step)}</span>` : ''}${!r.live && l?.go_live ? `<span class="when">יעד לעלייה לאוויר: ${fmt(l.go_live)}</span>` : ''}</span>
    <span><button class="btn small" data-lead="${r.key}">${canEditLead(S.user) ? (l ? 'עדכון' : 'הוספת נתונים') : 'פרטים'}</button></span></div>`;
}
function viewMgmt() {
  const all = pipelineRows(), t = totals(all), can = canEditLead(S.user), mgr = S.user.role === 'manager';
  const rows = all.filter((r) => !r.dropped || S.showDropped).sort((a, b) => a.dropped - b.dropped || a.live - b.live || b.delay - a.delay || a.stage - b.stage || b.volMax - a.volMax || a.name.localeCompare(b.name, 'he'));
  const maxN = Math.max(1, ...t.funnel.map((f) => f.n), t.live.n);
  const frow = (f, cls = '') => `<div class="fnlrow"><span>${f.name}</span><div class="fnlbar"><i class="${cls}" style="width:${Math.max(f.n ? 6 : 0, (f.n / maxN) * 100)}%"></i><b>${f.n}</b></div><span class="when">${f.dayMax ? volRange(f.dayMin, f.dayMax) + ' חבילות ליום' : f.n ? 'נפח לא הוזן' : ''}${f.revenue ? ' · ' + money(f.revenue) : ''}</span></div>`;
  const dayKpi = (b, label, cls = '') => `<div class="${cls}"><b>${b.max ? volRange(b.min, b.max) : '0'}</b><span>${label}</span></div>`;
  const moves = movements(all, stepsOf, daysAgo(S.today, 7 * 8)), recent = moves.filter((e) => e.d >= daysAgo(S.today, 14)), wk = weekly(moves, S.today, 8);
  const wkMax = Math.max(1, ...wk.map((w) => w.steps + w.ms));
  const anyMoney = all.some((r) => !r.dropped && r.revenue);
  const waiting = all.filter((r) => !r.dropped && !r.live && (anyMoney ? r.revenue : r.volMax)).sort((a, b) => b.revenue - a.revenue || b.volMax - a.volMax).slice(0, 8);
  return `<div class="msum kpis">
      <div><b>${t.pipeline.n}</b><span>לקוחות בצנרת</span></div>
      ${dayKpi(t.day.active, `חבילות ליום, פעיל היום · ${t.live.n} לקוחות`, 'ok')}
      ${dayKpi(t.day.expected, 'חבילות ליום, צפוי: נמסר מהלקוח ועוד לא פעיל')}
      ${dayKpi(t.day.unconfirmed, 'חבילות ליום, לא מאושר: צפי עתידי או ממתין לתשובה', t.day.unconfirmed.max ? 'warn' : '')}
      ${t.top.total ? `<div title="${esc(t.top.names.join(', '))}"><b>${t.top.share}%</b><span>מהנפח אצל ${t.top.names.length} הגדולים: ${esc(t.top.names.join(', '))}</span></div>` : ''}
      ${anyMoney ? `<div><b>${money(t.pipeline.revenue)}</b><span>הכנסה שנתית צפויה בצנרת</span></div>` : ''}
      <div class="${t.courts.post ? 'over' : ''}"><b>${t.courts.post}</b><span>ממתינים אצלנו</span></div>
      <div><b>${t.courts.customer}</b><span>ממתינים ללקוח</span></div>
      <div><b>${t.courts.third}</b><span>אצל צד שלישי</span></div>
      <div class="${t.late.n ? 'over' : ''}"><b>${t.late.n}</b><span>אינטגרציות באיחור</span></div>
    </div>
    <div class="dash2">
      <section class="dcard" aria-label="משפך"><h2>איפה כל לקוח עומד</h2><p class="when">כל לקוח נספר באבן הדרך הראשונה שעוד לא הושלמה אצלו.</p>
        ${t.funnel.map((f) => frow(f)).join('')}${frow({ name: 'פעילים', ...t.live }, 'ok')}</section>
      <section class="dcard" aria-label="${anyMoney ? 'כסף' : 'נפח'} שמחכה"><h2>${anyMoney ? 'כסף' : 'נפח'} שמחכה</h2><p class="when">${anyMoney ? 'הכנסה שנתית צפויה' : 'נפח יומי פוטנציאלי'} של לקוחות שעוד לא עלו לאוויר, מהגדול לקטן.</p>
        ${waiting.length ? `<ul class="wmoney">${waiting.map((r) => `<li><span class="grow"><b>${esc(r.name)}</b><span class="when">${MILESTONES[r.stage]}: ${MS_STATUS[r.ms[r.stage]]}${r.late ? ` · ${days(r.delay)} באיחור` : ''}</span></span>${confBadge(r)}${courtBadge(r.court)}<b class="amt">${anyMoney ? money(r.revenue) : volRange(r.dayMin, r.dayMax)}</b></li>`).join('')}</ul>` : '<p class="empty">אין לקוחות בצנרת עם נפח או הכנסה שהוזנו.</p>'}</section>
    </div>
    <div class="dash2">
      <section class="dcard" aria-label="מה זז"><h2>מה זז</h2><p class="when">שלבים שהושלמו, מעברים בין שלבים ואבני דרך שעודכנו. למעלה שמונת השבועות האחרונים, למטה 14 הימים האחרונים.</p>
        <div class="wk" role="img" aria-label="תזוזות בכל שבוע">${wk.map((w) => `<div title="שבוע ${dm(w.start)}: ${w.steps} שלבים ושערים, ${w.ms} אבני דרך"><b>${w.steps + w.ms || ''}</b><i style="height:${((w.steps + w.ms) / wkMax) * 100}%"></i><span>${dm(w.start)}</span></div>`).join('')}</div>
        ${recent.length ? `<ul class="wmoney moves">${recent.slice(0, 12).map(moveLine).join('')}</ul>${recent.length > 12 ? `<p class="when">ועוד ${recent.length - 12} תזוזות ב-14 הימים האחרונים.</p>` : ''}` : '<p class="empty">לא נרשמה תזוזה ב-14 הימים האחרונים.</p>'}</section>
      <section class="dcard" aria-label="אצל מי מחכים"><h2>אצל מי מחכים</h2><p class="when">לקוחות שעוד לא עלו לאוויר, לפי הגורם שהם מחכים אצלו עכשיו.</p>
        ${t.parties.length ? `<ul class="wmoney">${t.parties.slice(0, 8).map((p) => `<li title="${esc(p.customers.join(', '))}"><span class="grow"><b>${esc(ballName(p.name))}</b><span class="when">${esc(p.customers.slice(0, 4).join(', '))}${p.customers.length > 4 ? ` ועוד ${p.customers.length - 4}` : ''}</span></span><span class="when">${p.dayMax ? nf(p.dayMax) + ' ליום' : ''}</span><b class="amt">${p.n}</b></li>`).join('')}</ul>${t.parties.length > 8 ? `<p class="when">ועוד ${t.parties.length - 8} גורמים, עם ${t.parties.slice(8).reduce((x, p) => x + p.n, 0)} לקוחות.</p>` : ''}` : '<p class="empty">אין לקוחות שמחכים.</p>'}</section>
    </div>
    <div class="row tblhead"><h2>כל הלקוחות</h2><span class="grow"></span>${can ? '<button class="btn primary" id="newlead">לקוח חדש</button>' : ''}</div>
    <div class="mtablewrap"><div class="ctable" role="table" aria-label="כל הלקוחות">
      <div class="crow chd" role="row"><span>לקוח</span><span>נפח פוטנציאלי</span>${MILESTONES.map((m) => `<span>${m}</span>`).join('')}<span>ממתין אצל / אבן הדרך הבאה</span><span></span></div>
      ${rows.map(custRow).join('') || '<p class="empty" style="padding:1rem 1.2rem">אין עדיין לקוחות.</p>'}</div></div>
    <p class="hintline tools">${t.dropped ? `<button class="btn small" id="toggledropped">${S.showDropped ? 'הסתרת' : 'הצגת'} ${t.dropped === 1 ? 'לקוח אחד שירד' : `${t.dropped} לקוחות שירדו`} מהפרק</button>` : ''}${mgr ? '<span class="grow"></span><button class="btn small" id="importleads">ייבוא לקוחות מקובץ</button><button class="btn small" id="exportall">ייצוא כל הנתונים</button>' : ''}</p>`;
}
// ייבוא לקוחות מקובץ JSON שהוכן מקובץ המעקב, וייצוא כל נתוני המערכת לקובץ אחד.
function importLeads() {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json';
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    let data; try { data = JSON.parse(await f.text()); } catch { return toast('הקובץ אינו קובץ ייבוא תקין', true); }
    let c; await act(async () => { c = await call('POST', '/leads/import', { customers: data.customers }); }, '');
    if (c) toast(`הייבוא הושלם: ${c.created} לקוחות חדשים, ${c.linked} חוברו לפרויקטים קיימים, ${c.updated} עודכנו`);
  };
  inp.click();
}
async function exportAll() {
  try {
    const data = await call('GET', '/export');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    a.download = `integration-tracker-export-${S.today}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  } catch (e) { toast(e.message, true); }
}
// לקוח חדש, עדכון לקוח, או נתונים מסחריים של פרויקט קיים. מי שלא מורשה לעדכן רואה את הפרטים בלי אפשרות שמירה.
function leadDialog(r) {
  const l = r?.lead || { ms: [{ status: 'doing' }, { status: 'todo' }, { status: 'todo' }, { status: 'todo' }] }, p = r?.project || null;
  const mgr = S.user.role === 'manager', can = canEditLead(S.user);
  if (!l.id && p) l.ms[0].status = 'done';
  const v = (k) => esc(l[k] ?? '');
  const sel = (name, opts, cur, blank) => `<select name="${name}">${blank ? `<option value="">${blank}</option>` : ''}${opts.map(([k, lab]) => `<option value="${k}" ${cur === k ? 'selected' : ''}>${lab}</option>`).join('')}</select>`;
  const num = (name, label) => `<label>${label}<input type="number" name="${name}" min="0" step="1" inputmode="numeric" value="${v(name)}"></label>`;
  const dnum = (name, label, monthly) => `<label>${label}<input type="number" name="${name}" min="0" step="1" inputmode="numeric" value="${Number.isFinite(monthly) ? perDay(monthly) : ''}"></label>`;
  // הנפח נשמר לחודש. ערך יומי שלא שונה שומר על המספר החודשי המקורי, כדי ש-10,000 לחודש לא יהפוך ל-9,990.
  const monthly = (day, old) => (day === '' || day === undefined ? '' : Number.isFinite(old) && Number(day) === perDay(old) ? old : Math.round(Number(day) * 30));
  const auto = (i) => i === 2 && !!p; // אינטגרציה של פרויקט במערכת מתמלאת לבד
  const locked = (i) => !mgr && MANAGER_ONLY_MS.includes(i);
  const msBlock = (i) => {
    const m = l.ms[i] || {}, mv = (k) => esc(m[k] ?? '');
    if (auto(i)) return `<div class="msblock"><div class="mshead"><b>${MILESTONES[i]}</b><span class="when">מתעדכן אוטומטית מהפרויקט במערכת: ${MS_STATUS[r.ms[2]]}</span></div></div>`;
    const more = m.owner || m.blocker || m.action || m.notes || (i === 3 && l.live_at);
    return `<fieldset class="msblock" ${locked(i) ? 'disabled' : ''}><div class="mshead"><b>${MILESTONES[i]}</b>${sel(`ms${i}_status`, Object.entries(MS_STATUS), m.status || 'todo')}<label class="inl">יעד<input type="date" name="ms${i}_due" value="${mv('due')}"></label></div>
      <details ${more ? 'open' : ''}><summary>פירוט${locked(i) ? ' (מעדכן מנהל האינטגרציה)' : ''}${m.updated ? ` · עדכון אחרון ${fmt(m.updated)}` : ''}</summary>
        <label>ממתין אצל / אחראי<input type="text" name="ms${i}_owner" maxlength="120" value="${mv('owner')}"></label>
        <label>למה ממתין / חסם<textarea name="ms${i}_blocker" rows="2" maxlength="500" dir="auto">${mv('blocker')}</textarea></label>
        <label>פעולה נדרשת להמשך<textarea name="ms${i}_action" rows="2" maxlength="500" dir="auto">${mv('action')}</textarea></label>
        <label>הערות<textarea name="ms${i}_notes" rows="2" maxlength="1000" dir="auto">${mv('notes')}</textarea></label>
        ${i === 3 && mgr ? `<label>תאריך תחילת הפעילות בפועל<input type="date" name="live_at" max="${S.today}" value="${v('live_at')}"></label>` : ''}
      </details></fieldset>`;
  };
  const d = document.createElement('div'); d.className = 'dlgwrap';
  d.innerHTML = `<form class="dlg wide" role="dialog" aria-modal="true" aria-label="נתוני לקוח"><b>${p ? 'נתוני לקוח: ' + esc(p.name) : l.id ? esc(l.name) : 'לקוח חדש'}</b>
    <fieldset ${can ? '' : 'disabled'}>
    ${p ? '' : `<label>שם הלקוח<input type="text" name="name" required maxlength="80" value="${v('name')}"></label>`}
    <label>נפח פוטנציאלי, כפי שנמסר<input type="text" name="vol_text" maxlength="300" dir="auto" value="${v('vol_text')}"></label>
    <div class="g3">${num('vol_now', 'חבילות ליום, היום')}${dnum('day_min', 'יעד ליום, מינימום', l.volm_min)}${dnum('day_max', 'יעד ליום, מקסימום', l.volm_max)}</div>
    <div class="g2"><label>כמה ההערכה מבוססת${sel('vol_conf', Object.entries(VOL_CONF), l.vol_conf || 'confirmed')}</label><label>מתי צפוי היעד<input type="text" name="vol_horizon" maxlength="120" placeholder="למשל: תוך חצי שנה" value="${v('vol_horizon')}"></label></div>
    <p class="when">הנפח מוזן בחבילות ליום. נפח שנמסר לחודש מחלקים ב-30. "היום" נשאר ריק כשהלקוח לא מסר נפח נוכחי.</p>
    <div class="g2"><label>תמהיל שירות${sel('mix', MIXES.map((x) => [x, x]), l.mix, 'לא נקבע')}</label>${num('revenue', 'הכנסה שנתית צפויה, בשקלים')}</div>
    <div class="g2"><label>ממתין אצל מי?<input type="text" name="waiting_on" maxlength="200" value="${v('waiting_on')}"></label><label>תאריך יעד לעלייה לאוויר<input type="date" name="go_live" value="${v('go_live')}"></label></div>
    <label>אבן הדרך הבאה<input type="text" name="next_step" maxlength="300" value="${v('next_step')}"></label>
    <label>מה נדרש / סיבת העיכוב<textarea name="need" rows="2" maxlength="2000" dir="auto">${v('need')}</textarea></label>
    <label>הערות הנהלה<textarea name="mgmt_notes" rows="2" maxlength="3000" dir="auto">${v('mgmt_notes')}</textarea></label>
    <b class="sub">ארבע אבני הדרך</b>
    ${[0, 1, 2, 3].map(msBlock).join('')}
    ${l.id && !p ? `<label class="chk"><input type="checkbox" name="dropped" ${l.state === 'dropped' ? 'checked' : ''}> הלקוח ירד מהפרק</label>` : ''}
    </fieldset>
    ${mgr && l.id && !p ? `<div class="convert"><label>פתיחת פרויקט אינטגרציה במערכת, מתאריך<input type="date" name="start" value="${S.today}"></label><button type="button" class="btn" data-convert>הפך לאינטגרציה</button></div>` : ''}
    <div class="row">${can ? '<button class="btn primary">שמירה</button>' : ''}<button type="button" class="btn" data-no>${can ? 'ביטול' : 'סגירה'}</button><span class="grow"></span>${mgr && l.id && !p ? '<button type="button" class="btn small" data-dellead>מחיקת הלקוח</button>' : ''}</div></form>`;
  const done = () => { d.remove(); offEsc(); };
  const offEsc = onEsc(() => done());
  const form = d.querySelector('form');
  const payload = () => {
    const f = Object.fromEntries(new FormData(form)), out = { ms: [] };
    out.volm_min = monthly(f.day_min, l.volm_min); out.volm_max = monthly(f.day_max, l.volm_max);
    for (const k of ['name', 'vol_text', 'vol_now', 'vol_conf', 'vol_horizon', 'mix', 'revenue', 'waiting_on', 'go_live', 'next_step', 'need', 'mgmt_notes', 'live_at']) out[k] = f[k] ?? '';
    for (let i = 0; i < 4; i++) out.ms.push(auto(i) || locked(i) ? l.ms[i] || { status: 'todo' } : Object.fromEntries(['status', 'due', 'owner', 'blocker', 'action', 'notes'].map((k) => [k, f[`ms${i}_${k}`] ?? ''])));
    out.state = f.dropped ? 'dropped' : 'lead'; if (p) out.project_id = p.id;
    return out;
  };
  d.addEventListener('click', (e) => {
    if (e.target.dataset.no !== undefined || e.target === d) return done();
    if (e.target.dataset.convert !== undefined) {
      if (!form.reportValidity()) return;
      const start = form.elements.start.value, body = payload();
      done();
      return act(async () => { await call('PUT', '/leads/' + l.id, body); const x = await call('POST', `/leads/${l.id}/convert`, { start }); S.pid = x.id; localStorage.setItem('it.pid', x.id); S.tab = 'now'; S.drawer = ''; S.data = null; }, 'הפרויקט נפתח, והאינטגרציה מנוהלת מעכשיו במערכת');
    }
    if (e.target.dataset.dellead !== undefined) { done(); return ask(`למחוק את הלקוח "${l.name}"?`, 'כל הנתונים שלו יימחקו. אם הוא רק לא הבשיל, עדיף לסמן "ירד מהפרק".', 'מחיקה').then((ok) => ok && act(() => call('DELETE', '/leads/' + l.id), 'הלקוח נמחק')); }
  });
  d.addEventListener('submit', (e) => { e.preventDefault(); const body = payload(), go = () => (l.id ? call('PUT', '/leads/' + l.id, body) : call('POST', '/leads', body)); done(); act(go, 'נשמר'); });
  document.body.appendChild(d); (d.querySelector('input:not([disabled])') || d.querySelector('[data-no]')).focus();
}
function statusText() {
  const p = S.data.project, sum = summary(p, st(), S.holidays, S.today);
  const lab = { doing: 'בתהליך', done: 'הושלם' };
  const lines = STEPS.filter((s) => s.side === 'gate' ? st()[s.id]?.approved_at : (st()[s.id]?.status || 'todo') !== 'todo').map((s) => {
    const c = st()[s.id];
    return s.side === 'gate' ? `${s.name}: אושר ב־${fmt(c.approved_at)}` : `${s.name} (${s.body}): ${lab[c.status]}${c.start ? ', ' + fmt(c.start) : ''}${c.end ? ' עד ' + fmt(c.end) : ''}`;
  });
  const rk = risks(p, st(), S.holidays, S.today, log(), sum).slice(0, 3).map((r) => '- ' + r.text);
  return [`דוח סטטוס: ${p.name}, ${fmt(S.today)}`, `נפתח ב־${fmt(p.start)}. ${sum.closed ? 'נסגר ב־' + fmt(st().g3.approved_at) : `צפי סגירה: ${fmt(sum.closeEarly)} עד ${fmt(sum.closeLate)}`}.`, `מרווח בצד שלנו: ${sum.bufferLabel}, נוצלו ${Math.min(sum.used, sum.span)} מתוך ${sum.span} ימים.`, '', 'שלבים:', ...lines, ...(rk.length ? ['', 'לשים לב:', ...rk] : [])].join('\n');
}
async function copy(text, msg) {
  try { await navigator.clipboard.writeText(text); toast(msg); } catch { prompt('העתק מכאן:', text); }
}

// התכנון המקורי של כל שלב, לכל הפרויקטים. מנהל המערכת בלבד.
function planAdmin() {
  const b = baseUs(), nChanged = Object.keys(S.plan || {}).length;
  const row = (s) => { const d = defaultPlan(s.id), chg = s.min !== d.min || s.max !== d.max;
    return `<tr class="${chg ? 'chg' : ''}"><td>${esc(s.name)}<div class="when">${esc(s.body)}${s.side === 'cust' ? ', המתנה ללקוח' : ''}</div></td>
      <td><input type="number" name="min_${s.id}" min="0" max="120" required value="${s.min}" aria-label="מינימום, ${esc(s.name)}"></td>
      <td><input type="number" name="max_${s.id}" min="0" max="240" ${d.max == null ? 'placeholder="ללא"' : 'required'} value="${s.max ?? ''}" aria-label="מקסימום, ${esc(s.name)}"></td>
      <td class="when">${plan(d)}${chg ? ' <span class="badge buf">שונה</span>' : ''}</td></tr>`; };
  return `<h2>תכנון מקורי של השלבים</h2>
    <p class="empty" style="padding:0 0 .5rem">כמה ימי עבודה מתוכננים לכל שלב: מינימום (ירוק), ומקסימום שמעבר לו השלב נחשב חורג. השינוי חל על כל הפרויקטים, גם הקיימים: הצפי, הצבעים ו"מול התכנון" מחושבים מחדש. שינוי לפרויקט אחד בלבד נעשה במפת הנתיב שלו.</p>
    <form id="baseplan"><div class="row" style="margin-bottom:.6rem"><span class="pill">בצד שלנו לפי התכנון הזה: ${b[0]} עד ${b[1]} ימי עבודה</span><span class="grow"></span><button class="btn primary">שמירת התכנון</button><button type="button" class="btn" id="baseplanreset" ${nChanged ? '' : 'disabled'}>החזרה לברירת המחדל</button></div>
    <div class="tablewrap"><table class="plantable"><thead><tr><th>שלב</th><th>מינימום</th><th>מקסימום</th><th>ברירת המחדל</th></tr></thead><tbody>
    ${PHASES.map((ph, i) => `<tr class="phase"><td colspan="4">${ph}</td></tr>` + STEPS.filter((x) => x.phase === i && x.side !== 'gate').map(row).join('')).join('')}</tbody></table></div></form>`;
}
function viewAdmin() {
  // רק מנהל המערכת מוסיף, משנה ומסיר משתמשים ישירות. מנהל אינטגרציה מגיש בקשה להוספה, והיא מחכה לאישור.
  const owner = isOwner(), waitingUsers = S.users.filter((u) => u.pending);
  return `<h2>פרויקט חדש</h2>
    <form class="inline" id="newproj"><label>שם הלקוח או הפרויקט<input type="text" name="name" required maxlength="80"></label><label>תאריך פתיחה<input type="date" name="start" required value="${S.today}"></label><button class="btn primary">פתיחה</button></form>
    <h2>משתמשים</h2>
    <p class="empty" style="padding:0">כניסה למערכת מותרת לכתובות בדומיין postil.com, ורק מי שרשום כאן רואה נתונים.</p>
    <form class="inline" id="newuser"><label>מייל<input type="email" name="email" required dir="ltr"></label><label>שם<input type="text" name="name"></label>
      <label>גוף<select name="body">${BODIES.map((b) => `<option>${b}</option>`).join('')}</select></label>
      <label>תפקיד<select name="role">${Object.entries(ROLES).filter(([k]) => (owner && !COPILOT) || k !== 'manager').map(([k, v]) => `<option value="${k}" ${k === 'member' ? 'selected' : ''}>${v}</option>`).join('')}</select></label><button class="btn">${owner ? 'הוספה או עדכון' : 'שליחה לאישור מנהל המערכת'}</button></form>
    ${owner ? '' : `<p class="empty" style="padding:0 0 .5rem">משתמש חדש נכנס למערכת רק אחרי שמנהל המערכת מאשר אותו. שינוי או הסרה של משתמש קיים, והגדרת מנהל אינטגרציה, נעשים רק על ידו${S.adminEmail ? `: <a href="mailto:${esc(S.adminEmail)}?subject=${encodeURIComponent('מעקב אינטגרציה: בקשה בנושא משתמשים')}">פנייה במייל</a>` : ''}.</p>`}
    ${owner && waitingUsers.length ? `<div class="retroerr"><b>${waitingUsers.length === 1 ? 'בקשה אחת להוספת משתמש ממתינה לאישור שלך' : `${waitingUsers.length} בקשות להוספת משתמש ממתינות לאישור שלך`}</b></div>` : ''}
    <div class="tablewrap"><table><thead><tr><th>מייל</th><th>שם</th><th>גוף</th><th>תפקיד</th><th></th></tr></thead><tbody>
    ${S.users.map((u) => `<tr><td dir="ltr" style="text-align:right">${esc(u.email)}</td><td>${esc(u.name || '')}</td><td>${esc(u.body)}</td><td>${ROLES[u.role]}${u.pending ? ` <span class="badge buf">ממתין לאישור</span><div class="when">ביקש: ${esc(u.requested_by || '')}</div>` : ''}</td><td>${u.email === S.real.email ? '' : u.pending
      ? (owner ? `<button class="btn small primary" data-approveuser="${esc(u.email)}">אישור</button> <button class="btn small" data-deluser="${esc(u.email)}" data-pending="1">דחייה</button>` : `<button class="btn small" data-deluser="${esc(u.email)}" data-pending="1">ביטול הבקשה</button>`)
      : `<a class="btn small" data-invite="${esc(u.email)}" href="#">שליחת הזמנה במייל</a> <button class="btn small" data-copyinvite="${esc(u.email)}">העתקת נוסח</button>${owner ? ` <button class="btn small" data-deluser="${esc(u.email)}">הסרה</button>` : ''}`}</td></tr>`).join('')}</tbody></table></div>
    ${owner ? planAdmin() : ''}
    ${S.feedback ? `<h2>משוב מהמשתמשים · ${S.feedback.filter((x) => !x.done).length} פתוחים</h2>
    ${S.feedback.length ? `<div class="tablewrap"><table><thead><tr><th>תאריך</th><th>ממי</th><th>איפה</th><th>המשוב</th><th></th></tr></thead><tbody>${S.feedback.map((x) => `<tr class="${x.done ? 'fbdone' : ''}"><td>${fmt(x.at.slice(0, 10))}</td><td>${esc(x.name || x.email)}<div class="when">${esc(x.body || '')}</div></td><td>${esc(x.tab || '')}</td><td>${esc(x.text)}</td><td><button class="btn small" data-fbdone="${x.id}" data-v="${x.done ? 0 : 1}">${x.done ? 'פתיחה מחדש' : 'טופל'}</button> <button class="btn small" data-fbdel="${x.id}">מחיקה</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="empty" style="padding:0">עוד לא התקבל משוב.</p>'}` : ''}
    <h2>תבניות מייל לשלבים</h2>
    <p class="empty" style="padding:0">נוסח מייל מוכן שמופיע בכרטיס השלב, ונפתח בלחיצה כמייל חדש. אפשר לכתוב {פרויקט} בכל מקום שבו צריך להופיע שם הפרויקט.</p>
    ${S.templates.length ? `<div class="tablewrap"><table><thead><tr><th>שלב</th><th>נושא</th><th></th></tr></thead><tbody>${S.templates.map((t) => `<tr><td>${esc(def(t.step_id)?.name || t.step_id)}</td><td>${esc(t.subject)}</td><td><button class="btn small" data-tpledit="${t.step_id}">עריכה</button> <button class="btn small" data-tpldel="${t.step_id}">מחיקה</button></td></tr>`).join('')}</tbody></table></div>` : ''}
    ${(() => { const cur = S.templates.find((t) => t.step_id === S.tplEdit) || { subject: '', body: '' }; return `<form class="tplform" id="tplform">
      <label>שלב<select name="step">${[...STEPS, ...PAR].map((x) => `<option value="${x.id}" ${x.id === S.tplEdit ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
      <label>נושא המייל<input type="text" name="subject" required maxlength="200" value="${esc(cur.subject)}"></label>
      <label>נוסח המייל<textarea name="body" rows="8" required maxlength="20000" dir="auto">${esc(cur.body)}</textarea></label>
      <div class="row"><button class="btn primary">${S.tplEdit ? 'שמירת השינויים' : 'שמירת תבנית'}</button>${S.tplEdit ? '<button type="button" class="btn" data-tpledit="">ביטול עריכה</button>' : ''}</div></form>`; })()}
    <h2>ימי חג (משותף לכל הפרויקטים)</h2>
    <form class="inline" id="newhol"><label>תאריך<input type="date" name="d" required></label><button class="btn">הוספה</button></form>
    <div class="row">${S.holidays.map((d) => `<span class="chip">${fmt(d)} <button class="btn small" data-delhol="${d}" aria-label="הסרת ${fmt(d)}">הסרה</button></span>`).join('') || '<span class="empty">לא הוגדרו חגים.</span>'}</div>
    ${S.data ? `<h2>מחיקת הפרויקט הנוכחי</h2><button class="btn" id="delproj">מחיקת "${esc(S.data.project.name)}"</button>` : ''}`;
}

// ---- פעולות ----
async function act(fn, okMsg, undoable) {
  const before = new Set(waitingElsewhere().map((x) => x.key)), pid = S.pid;
  try {
    await fn(); if (okMsg) toast(okMsg, false, undoable); await boot();
    if (S.pid === pid && S.user.role !== 'viewer') { const fresh = waitingElsewhere().filter((x) => !before.has(x.key)); if (fresh.length) { S.nudge = fresh; render(); } }
  } catch (e) { toast(e.message, true); }
}
const stepPost = (sid, body, msg) => act(() => call('POST', `/projects/${S.pid}/steps/${sid}`, body), msg || 'נשמר', true);

app.addEventListener('click', (e) => {
  const t = e.target;
  // "בתאריך אחר": פותחים את לוח השנה בלחיצה על כל הכפתור, לא רק על האייקון הקטן שבתוכו.
  const db = t.closest('.datebtn');
  if (db) { const inp = db.querySelector('input[type=date]'); try { inp.showPicker(); e.preventDefault(); } catch { inp.focus(); } return; }
  if (t.id === 'baseplanreset') return ask('להחזיר את כל השלבים לברירת המחדל?', 'ההתאמות שעשית בתכנון המקורי יימחקו. התאמות של פרויקט בודד במפת הנתיב לא מושפעות.', 'החזרה לברירת המחדל').then((ok) => ok && act(() => call('PUT', '/plan', { items: {} }), 'התכנון חזר לברירת המחדל'));
  if (t.id === 'copylink') return navigator.clipboard.writeText(location.href).then(() => toast('הקישור הועתק'), () => toast('לא הצלחתי להעתיק. אפשר להעתיק משורת הכתובת', true));
  if (t.id === 'quicknew') return newProjectDialog();
  if (t.id === 'reload') return location.reload();
  if (t.id === 'recheck') { BE?.refresh(); return boot(); }
  if (t.closest('#refresh') || t.closest('#refresh2')) return refreshNow();
  if (t.id === 'newlead') return leadDialog(null);
  if (t.id === 'importleads') return importLeads();
  if (t.id === 'exportall') return exportAll();
  if (t.id === 'toggledropped') { S.showDropped = !S.showDropped; return render(); }
  if (t.dataset.lead) { const r = pipelineRows().find((x) => x.key === t.dataset.lead); return r ? leadDialog(r) : null; }
  if (t.dataset.jump) { const row = document.querySelector(`tr[data-r="${t.dataset.jump}"]`); row?.scrollIntoView({ block: 'center', behavior: 'smooth' }); row?.querySelector('input:not([hidden]), select')?.focus({ preventScroll: true }); return; }
  if (t.closest('[data-drawerclose]')) { S.drawer = ''; return render(); }
  if (t.dataset.dtabset) { S.dtab = t.dataset.dtabset; return render(); }
  if (t.dataset.filter) { S.stepFilter = t.dataset.filter; return render(); }
  if (t.dataset.hint) { localStorage.setItem('it.hint.' + t.dataset.hint, '1'); return render(); }
  const phb = t.closest('[data-phase]');
  if (phb) { const k = Number(phb.dataset.phase); if (S.openPh.has(k)) S.openPh.delete(k); else S.openPh.add(k); return render(); }
  const os = t.closest('[data-open-step]');
  if (os) { e.preventDefault(); S.drawer = os.dataset.openStep; S.dtab = os.dataset.dtab || 'log'; render(); document.querySelector('.drawer [data-drawerclose]')?.focus(); return; }
  const nav = t.closest('[data-tab]');
  if (nav) { S.drawer = ''; S.tab = nav.dataset.tab; sessionStorage.setItem('it.tab', S.tab); if (S.tab === 'home') refreshAll(); render(); document.querySelector('.page')?.scrollTo?.(0, 0); return; }
  if (t.closest('#sidefold')) { S.side = S.side === 'rail' ? 'full' : 'rail'; localStorage.setItem('it.side', S.side); return render(); }
  if (t.id === 'vaoff') return setView(null);
  if (t.closest('#openguide') || t.closest('#openguide2')) return tourShow(0);
  if (t.dataset.mail) {
    const tp = tplOf(t.dataset.sid), subject = tplFill(tp.subject), text = tplFill(tp.body);
    if (t.dataset.mail === 'copy') return copy(text, 'הנוסח הועתק');
    return openMail([], subject, text);
  }
  if (t.dataset.tpledit !== undefined) { S.tplEdit = t.dataset.tpledit; return render(); }
  if (t.dataset.tpldel) return ask('למחוק את תבנית המייל של השלב הזה?', '', 'מחיקה').then((ok) => ok && act(() => call('DELETE', '/templates/' + t.dataset.tpldel), 'התבנית נמחקה'));
  if (t.dataset.invite || t.dataset.copyinvite) {
    e.preventDefault();
    const u = S.users.find((x) => x.email === (t.dataset.invite || t.dataset.copyinvite)), m = inviteText(u);
    if (t.dataset.copyinvite) return copy(m.body, 'נוסח ההזמנה הועתק');
    return openMail([u.email], m.subject, m.body);
  }
  if (t.dataset.delfile) { const id = t.dataset.delfile; return ask(`להסיר את הקובץ "${t.dataset.name}"?`, 'הקובץ יימחק מהמערכת. אם הוחזרו גרסאות במענה לו, גם הן יימחקו.', 'הסרה').then((ok) => ok && act(() => call('DELETE', '/files/' + id), 'הקובץ הוסר')); }
  const mp = t.closest('[data-map]');
  if (mp) {
    const d = def(mp.dataset.map), c = st()[d.id] || {};
    const can = S.user.role === 'manager' && d.side !== 'gate' && STEPS.includes(d) && c.status !== 'done';
    if (S.planEdit) { S.planEdit = ''; render(); }
    document.getElementById('mapdetail').innerHTML = mapDetail(d.id) + (can ? ` <button class="btn small" data-planedit="${d.id}">שינוי התכנון</button>` : '') + ` <button class="btn small" data-open-step="${d.id}">פרטים מלאים</button>`;
    return;
  }
  const box = t.closest('[data-step]');
  const a = t.dataset.act;
  if (box && a) {
    const sid = box.dataset.step;
    if (a === 'note') { const v = box.querySelector('[data-note]').value.trim(); return v ? act(() => call('POST', `/projects/${S.pid}/log`, { ref: sid, t: v }), 'נרשם ביומן') : null; }
    if (a === 'pass') return stepPost(sid, { action: 'pass' }, 'הכדור עבר לתחנה הבאה');
    if (a === 'ball') return stepPost(sid, { action: 'ball', to: box.querySelector('[data-ball]').value }, 'הכדור הועבר');
    if (a === 'exp') return stepPost(sid, { action: 'exp', days: box.querySelector('[data-exp]').value });
    if (a === 'remind' || a === 'reminded') {
      const sd = def(sid), cur = st()[sid], el = elapsed(cur, S.holidays, S.today);
      if (a === 'remind') return copy(reminderText(sd, cur, el), 'נוסח התזכורת הועתק');
      return act(() => call('POST', `/projects/${S.pid}/log`, { ref: sid, t: 'נשלחה תזכורת', kind: 'reminder' }), 'נרשם ביומן');
    }
    if (a === 'reset' || a === 'unapprove') return ask(a === 'reset' ? `להחזיר את "${def(sid).name}" ל"לא התחיל"?` : `לבטל את האישור של "${def(sid).name}"?`, a === 'reset' ? 'התאריכים של השלב יימחקו. אפשר לבטל את זה אחר כך דרך "ביטול הפעולה".' : 'השלבים שאחרי השער יינעלו שוב עד לאישור מחדש.', a === 'reset' ? 'כן, להחזיר' : 'כן, לבטל').then((ok) => ok && stepPost(sid, { action: a }));
    const said = { start: 'השלב התחיל', finish: 'השלב הסתיים', approve: 'השער אושר', still: 'נרשם: עדיין בתהליך' }[a];
    return stepPost(sid, { action: a }, said ? `${said}: ${def(sid).name}` : undefined);
  }
  if (t.dataset.dismiss) { S.dismissed.push(S.pid + ':' + t.dataset.dismiss); localStorage.setItem('it.dismiss', JSON.stringify(S.dismissed.slice(-200))); return render(); }
  const op = t.closest('[data-open]');
  if (op) { e.preventDefault(); S.pid = op.dataset.open; localStorage.setItem('it.pid', S.pid); S.tab = 'now'; sessionStorage.setItem('it.tab', 'now'); S.data = null; S.retro = null; S.nudge = []; S.planEdit = ''; S.drawer = ''; S.openPh = null; return loadProject().then(() => scrollTo(0, 0)); }
  if (t.dataset.hometab) { S.homeTab = t.dataset.hometab; localStorage.setItem('it.hometab', S.homeTab); return render(); }
  const mv = t.closest('[data-mapview]');
  if (mv) {
    // מעבר בין תצוגות המפה בלי לבנות את כל העמוד מחדש, כדי שהמעבר יהיה חלק.
    S.mapView = mv.dataset.mapview; localStorage.setItem('it.mapview', S.mapView); S.planEdit = '';
    const ctl = mv.parentElement; ctl.dataset.v = S.mapView; ctl.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b === mv));
    document.getElementById('mapbody').outerHTML = viewMap(); return;
  }
  if (t.dataset.maptog) { S[t.dataset.maptog] = !S[t.dataset.maptog]; return render(); }
  if (t.closest('[data-mappar]')) { S.mapPar = !S.mapPar; return render(); }
  if (t.dataset.nudge) { const n = S.nudge[Number(t.dataset.nudge)], m = nudgeMail(n); return openMail(bodyMails(n.body), m.subject, m.body); }
  if (t.id === 'nudgeclose') { S.nudge = []; return render(); }
  if (t.id === 'fbopen') { document.getElementById('fbbox').hidden = !document.getElementById('fbbox').hidden; if (!document.getElementById('fbbox').hidden) document.getElementById('fbtext').focus(); return; }
  if (t.id === 'fbsend') { const v = document.getElementById('fbtext').value.trim(); if (!v) return; return call('POST', '/feedback', { text: v, tab: S.tab }).then(() => { toast('תודה, המשוב נשלח'); document.getElementById('fbtext').value = ''; document.getElementById('fbbox').hidden = true; }).catch((err) => toast(err.message, true)); }
  if (t.dataset.fbdone) return act(() => call('POST', '/feedback/' + t.dataset.fbdone, { done: t.dataset.v === '1' }));
  if (t.dataset.fbdel) { const id = t.dataset.fbdel; return ask('למחוק את המשוב הזה?', '', 'מחיקה').then((ok) => ok && act(() => call('DELETE', '/feedback/' + id), 'נמחק')); }
  if (t.dataset.planedit !== undefined) { S.planEdit = t.dataset.planedit; return render(); }
  if (t.id === 'planreset') return act(async () => { await call('POST', `/projects/${S.pid}/steps/${S.planEdit}`, { action: 'plan', min: null, max: null, start: null }); S.planEdit = ''; }, 'התכנון הוחזר לבייסליין');
  if (t.id === 'openguide') return tourShow(0);
  if (t.id === 'undo') return act(() => call('POST', `/projects/${S.pid}/undo`, {}), 'הפעולה בוטלה');
  if (t.id === 'openretro') { S.retro = null; S.tab = 'retro'; return render(); }
  if (t.id === 'retrocancel') { S.retro = null; S.tab = 'all'; return render(); }
  if (t.id === 'retrofill') { S.retro = { ...S.retro, ...Object.fromEntries(Object.entries(autofill(S.data.project, S.retro, S.holidays)).map(([k, v]) => [k, { ...S.retro[k], ...v }])) }; for (const x of PAR) { const r = S.retro[x.id]; if (r && r.status !== 'todo') { if (!r.start) r.start = S.data.project.start; if (r.status === 'done' && !r.end) r.end = r.start; } } for (const k in S.retro) for (const f of ['start', 'end', 'approved_at']) if (S.retro[k][f] > S.today) S.retro[k][f] = S.today; return render(); }
  if (t.id === 'retrosave') return act(async () => { await call('POST', `/projects/${S.pid}/retro`, { items: retroChanges() }); S.retro = null; S.tab = 'all'; }, 'נשמר');
  if (t.id === 'copystatus') return copy(statusText(), 'דוח הסטטוס הועתק');
  if (t.id === 'qsave') { const v = document.getElementById('qnote').value.trim(); return v ? act(() => call('POST', `/projects/${S.pid}/log`, { ref: 'projlog', t: v }), 'נרשם ביומן') : null; }
  if (t.dataset.approveuser) return act(() => call('POST', '/users/approve', { email: t.dataset.approveuser }), 'המשתמש אושר ויכול להיכנס');
  if (t.dataset.deluser) { const em = t.dataset.deluser; return ask(t.dataset.pending ? `לבטל את הבקשה להוסיף את ${em}?` : `להסיר את ${em}?`, t.dataset.pending ? '' : 'המשתמש לא יוכל יותר לראות נתונים במערכת. הפעולות שכבר רשם נשארות ביומן.', t.dataset.pending ? 'ביטול הבקשה' : 'הסרה').then((ok) => ok && act(() => call('DELETE', '/users/' + encodeURIComponent(em)), 'הוסר')); }
  if (t.dataset.delhol) return act(() => call('PUT', '/holidays', { holidays: S.holidays.filter((d) => d !== t.dataset.delhol) }), 'עודכן');
  if (t.id === 'delproj') return ask(`למחוק את הפרויקט "${S.data.project.name}"?`, 'כל הנתונים שלו יימחקו: שלבים, יומן וקבצים. אי אפשר לשחזר.', 'מחיקת הפרויקט').then((ok) => ok && act(async () => { await call('DELETE', '/projects/' + S.pid); S.pid = null; S.data = null; S.drawer = ''; }, 'הפרויקט נמחק'));
});

app.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.upload) {
    const list = [...t.files];
    if (!list.length) return;
    const big = list.find((f) => f.size > 10 * 1024 * 1024);
    if (big) return toast(`"${big.name}" גדול מדי. הגודל המרבי הוא 10MB`, true);
    toast(list.length > 1 ? `מעלה ${list.length} קבצים...` : 'מעלה את הקובץ...');
    return act(async () => {
      for (const f of list) {
        const h = { 'X-File-Name': encodeURIComponent(f.name), 'content-type': 'application/octet-stream', ...actAs('POST') };
        if (t.dataset.reply) h['X-Reply-To'] = t.dataset.reply;
        if (t.dataset.return) h['X-Return-Body'] = encodeURIComponent(t.dataset.return);
        const url = `/api/projects/${t.dataset.lib ? '_library' : S.pid}/steps/${t.dataset.upload}/files`;
        const r = COPILOT ? await BE.upload(url, h, f) : await fetch(url, { method: 'POST', headers: h, body: f });
        if (!r.ok) throw new Error(`${f.name}: ` + ((await r.json().catch(() => ({}))).error || 'ההעלאה נכשלה'));
      }
    }, t.dataset.reply ? 'הקובץ הוחזר' : list.length > 1 ? `${list.length} קבצים הועלו` : 'הקובץ צורף');
  }
  if (t.id === 'varole' || t.id === 'vabody') { const role = document.getElementById('varole').value; return role ? setView({ role, body: role === 'viewer' ? 'הנהלה' : document.getElementById('vabody').value }) : null; }
  if (t.id === 'proj' || t.id === 'proj2') { S.pid = t.value; localStorage.setItem('it.pid', S.pid); S.data = null; S.retro = null; S.nudge = []; S.planEdit = ''; S.drawer = ''; S.openPh = null; if (S.tab === 'retro') S.tab = 'all'; return loadProject(); }
  const rr = t.closest('[data-r]');
  if (rr && t.dataset.f) { const r = S.retro[rr.dataset.r]; r[t.dataset.f] = t.type === 'checkbox' ? t.checked : t.value; if (t.dataset.f === 'approved' && t.checked && !r.approved_at) r.approved_at = S.today; return render(); }
  if (t.id === 'mine') { S.mine = t.checked; localStorage.setItem('it.mine', S.mine ? '1' : '0'); return render(); }
  if (t.id === 'logref') { S.logRef = t.value; return render(); }
  if (t.dataset.date && t.value) return stepPost(t.closest('[data-step]').dataset.step, { action: t.dataset.date, date: t.value });
});

app.addEventListener('submit', (e) => {
  e.preventDefault();
  // Enter בשדה של עדכון ליומן: טופס עם שדה יחיד, והשליחה שלו לוחצת על כפתור השמירה שלצידו.
  if (e.target.classList.contains('inlf')) return (e.target.querySelector('#qnote') ? document.getElementById('qsave') : e.target.parentElement.querySelector('[data-act=note]')).click();
  const f = Object.fromEntries(new FormData(e.target));
  if (e.target.id === 'newproj') return act(async () => { const r = await call('POST', '/projects', f); S.pid = r.id; localStorage.setItem('it.pid', r.id); S.tab = 'now'; }, 'הפרויקט נפתח');
  if (e.target.id === 'baseplan') {
    const items = Object.fromEntries(STEPS.filter((s) => s.side !== 'gate').map((s) => [s.id, { min: Number(f['min_' + s.id]), max: f['max_' + s.id] === '' ? null : Number(f['max_' + s.id]) }]));
    const bad = STEPS.find((s) => items[s.id] && items[s.id].max !== null && items[s.id].max < items[s.id].min);
    if (bad) return toast(`"${bad.name}": המקסימום קטן מהמינימום`, true);
    return act(() => call('PUT', '/plan', { items }), 'התכנון נשמר וחל על כל הפרויקטים');
  }
  if (e.target.id === 'newuser') return act(async () => { const r = await call('POST', '/users', f); toast(r.pending ? 'הבקשה נשלחה. המשתמש ייכנס אחרי אישור מנהל המערכת' : 'המשתמש נשמר'); });
  if (e.target.id === 'planform') return act(async () => { await call('POST', `/projects/${S.pid}/steps/${S.planEdit}`, { action: 'plan', min: f.min, max: f.max, start: f.start || null }); S.planEdit = ''; }, 'התכנון עודכן');
  if (e.target.id === 'tplform') {
    return act(async () => { await call('PUT', '/templates/' + f.step, { subject: f.subject, body: f.body }); S.tplEdit = ''; }, 'התבנית נשמרה');
  }
  if (e.target.id === 'register') return call('POST', '/me/register', f).then(() => boot()).catch((err) => toast(err.message, true));
  if (e.target.id === 'newhol') return act(() => call('PUT', '/holidays', { holidays: [...S.holidays, f.d] }), 'עודכן');
});

// רענון שקט כל חצי דקה, רק כשלא מקלידים.
// מצב קופיילוט: כל קריאה לנתונים עולה כסף, ולכן אין רענון קבוע. רענון כשחוזרים לחלון אחרי שתי דקות לפחות, ובלחצן "רענון".
const quietNow = () => { const a = document.activeElement; return !(a && /INPUT|SELECT|TEXTAREA/.test(a.tagName)) && !document.querySelector('details[open]') && S.tab !== 'retro' && T.i < 0; };
let loadedAt = 0;
if (!COPILOT) setInterval(() => {
  if ((S.pid || S.tab === 'home') && document.visibilityState === 'visible' && quietNow()) { if (S.tab === 'home') refreshAll(); else loadProject(true); }
}, 30000);
else {
  const back = () => {
    if (!S.user || document.visibilityState !== 'visible' || Date.now() - loadedAt < 120000 || !quietNow()) return;
    loadedAt = Date.now(); BE.refresh();
    refreshAll().then(() => (S.pid && PROJECT_TABS.includes(S.tab) ? loadProject(true) : null));
  };
  addEventListener('focus', back);
  document.addEventListener('visibilitychange', back);
  // הורדת קובץ: אין כתובת /api/files בשרת, ולכן הקישורים נתפסים כאן והקובץ נבנה בדפדפן.
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href^="/api/files/"]');
    if (!a) return;
    e.preventDefault(); e.stopPropagation();
    BE.download(a.getAttribute('href').split('/').pop()).catch((err) => toast(err.message, true));
  }, true);
}
// רענון ידני: כל הנתונים נקראים מחדש, כל טבלה פעם אחת.
function refreshNow() { BE?.refresh(); return boot().then(() => toast('הנתונים עודכנו')); }

async function start() {
  if (COPILOT) {
    try { BE = await (await import('/adapters/index.js')).createBackend(app); } catch (e) {
      console.error(e);
      app.innerHTML = `<div class="center"><p>לא הצלחתי לטעון את המערכת. ${esc(e.message)}</p><button class="btn" id="reload">ניסיון נוסף</button></div>`;
      return;
    }
  }
  boot();
}
start();
