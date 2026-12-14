// חישובי ימי עבודה, צפי, אזורי צבע ומרווח. משותף לשרת, לדפדפן ולבדיקות.
// הכללים לפי סיכום סשן A, סעיף 5.7. תאריכים כמחרוזות YYYY-MM-DD.
import { STEPS, CUST_STEPS, CLOSE_GATE, planVersion } from './model.js';

const DAY = 86400000;
const toMs = (d) => Date.parse(d + 'T00:00:00Z');
const toStr = (ms) => new Date(ms).toISOString().slice(0, 10);

export function todayIL(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(now);
}

// יום בשבוע (0 ראשון עד 6 שבת) של תאריך YYYY-MM-DD, בחשבון על מספר הימים מאז 1.1.1970 (יום חמישי). בלי תלות באזור זמן.
export const dayOfWeek = (d) => (((Math.floor(toMs(d) / 86400000) % 7) + 11) % 7);

// ראשון עד חמישי, בלי חגים.
export function isWorkday(d, holidays = []) {
  const dow = dayOfWeek(d);
  return dow <= 4 && !holidays.includes(d);
}

export function nextWorkday(d, holidays, inclusive = false) {
  let ms = toMs(d) + (inclusive ? 0 : DAY);
  while (!isWorkday(toStr(ms), holidays)) ms += DAY;
  return toStr(ms);
}

// מספר ימי העבודה בין שני תאריכים, כולל שניהם. יום ההתחלה נספר כיום 1.
export function workdays(start, end, holidays = []) {
  if (!start || !end || end < start) return 0;
  let n = 0;
  for (let ms = toMs(start); ms <= toMs(end); ms += DAY) if (isWorkday(toStr(ms), holidays)) n++;
  return n;
}

// תאריך הסיום של שלב שמתחיל ב-start ונמשך len ימי עבודה (len>=1).
export function endAfter(start, len, holidays) {
  let d = nextWorkday(start, holidays, true);
  for (let i = 1; i < len; i++) d = nextWorkday(d, holidays);
  return d;
}

// תכנון מותאם לפרויקט: מנהל האינטגרציה יכול לשנות מינימום ומקסימום של שלב, ולקבוע "לא לפני".
export function eff(stepDef, cur) {
  if (!cur || (cur.plan_min == null && cur.plan_max == null)) return stepDef;
  const min = cur.plan_min ?? stepDef.min;
  return { ...stepDef, min, max: cur.plan_max ?? (stepDef.max == null ? null : Math.max(stepDef.max, min)) };
}

const maxDate = (...ds) => ds.filter(Boolean).sort().pop() || null;

// מצב שער: 'passed' אם אושר, 'ready' אם כל התלויות הושלמו, אחרת 'waiting'.
export function gateState(stepDef, st) {
  if (st[stepDef.id]?.approved_at) return 'passed';
  return stepDef.deps.every((d) => isComplete(d, st)) ? 'ready' : 'waiting';
}

export function isComplete(id, st) {
  const d = STEPS.find((s) => s.id === id);
  if (d.side === 'gate') return !!st[id]?.approved_at;
  return st[id]?.status === 'done';
}

// שלב שאפשר להתחיל: לא התחיל, וכל מה שלפניו הושלם (שערים: אושרו).
export function canStart(stepDef, st) {
  if (stepDef.side === 'gate') return false;
  return (st[stepDef.id]?.status || 'todo') === 'todo' && stepDef.deps.every((d) => isComplete(d, st));
}

// לוח זמנים חזוי. mode: 'opt' לפי מינימום, 'pes' לפי מקסימום (בלי מקסימום: לפי מינימום).
// מחזיר לכל שלב {start, end, len}. "צפי ימים" (exp) שהוזן גובר על שני המצבים.
export function schedule(project, st, holidays, mode, today) {
  const out = {};
  for (const s0 of STEPS) {
    const cur = st[s0.id] || {};
    const s = eff(s0, cur);
    const depEnd = maxDate(...s.deps.map((d) => out[d].end)) || null;
    if (s.side === 'gate') {
      const end = cur.approved_at || maxDate(depEnd, today);
      out[s.id] = { start: end, end, len: 0 };
      continue;
    }
    const plan = cur.exp ?? (mode === 'pes' ? (s.max ?? s.min) : s.min);
    const status = cur.status || 'todo';
    if (status === 'done') {
      let end = cur.end, start = cur.start;
      if (!end) {
        // הושלם בלי תאריכים: לפי המינימום, מיד אחרי התלויות.
        start = depEnd ? nextWorkday(depEnd, holidays) : nextWorkday(project.start, holidays, true);
        end = s.min > 0 ? endAfter(start, s.min, holidays) : (depEnd || start);
      }
      out[s.id] = { start: start || end, end, len: start ? workdays(start, end, holidays) : s.min };
    } else if (status === 'doing' && cur.start) {
      const elapsed = workdays(cur.start, today, holidays);
      const len = Math.max(plan, elapsed, 1);
      out[s.id] = { start: cur.start, end: endAfter(cur.start, len, holidays), len };
    } else {
      // לא התחיל: מוקדם ככל האפשר, אבל לא לפני היום.
      const base = depEnd ? nextWorkday(depEnd, holidays) : nextWorkday(project.start, holidays, true);
      if (plan === 0) {
        const end = maxDate(depEnd || project.start, today, cur.plan_start);
        out[s.id] = { start: end, end, len: 0 };
      } else {
        const start = nextWorkday(maxDate(base, today, cur.plan_start), holidays, true);
        out[s.id] = { start, end: endAfter(start, plan, holidays), len: plan };
      }
    }
  }
  return out;
}

// הבייסליין של הצד שלנו: ימי העבודה של פרויקט ריק, במינימום ובמקסימום, בלי זמן הלקוח.
// מחושב מהתכנון הנוכחי, ולכן מתעדכן כשמנהל המערכת משנה את ימי התכנון של שלב.
let baseCache = null, baseVer = -1;
export function baseUs() {
  if (baseCache && baseVer === planVersion) return baseCache;
  const p = { start: '2026-11-15' }; // יום ראשון, בלי חגים
  baseCache = ['opt', 'pes'].map((mode) => {
    const s = schedule(p, {}, [], mode, p.start);
    return workdays(p.start, s[CLOSE_GATE].end) - CUST_STEPS.reduce((n, id) => n + s[id].len, 0);
  });
  baseVer = planVersion;
  return baseCache;
}

// אזור צבע: ok בתוך המינימום, buf בתוך המרווח, over מעבר למקסימום.
export function zone(stepDef, days) {
  if (days <= Math.max(stepDef.min, 1)) return 'ok';
  if (stepDef.max == null || days <= stepDef.max) return 'buf';
  return 'over';
}

// ימים שעברו בשלב: בתהליך עד היום, הושלם לפי התאריכים.
export function elapsed(cur, holidays, today) {
  if (!cur?.start) return null;
  if (cur.status === 'doing') return workdays(cur.start, today, holidays);
  if (cur.status === 'done' && cur.end) return workdays(cur.start, cur.end, holidays);
  return null;
}

// תמונת מצב של פרויקט: צפי סגירה כטווח, ימי הצד שלנו, ניצול המרווח.
export function summary(project, st, holidays, today = todayIL()) {
  const opt = schedule(project, st, holidays, 'opt', today);
  const pes = schedule(project, st, holidays, 'pes', today);
  const closed = !!st[CLOSE_GATE]?.approved_at;
  const total = workdays(project.start, opt[CLOSE_GATE].end, holidays);
  const cust = CUST_STEPS.reduce((n, id) => n + opt[id].len, 0);
  const ours = Math.max(0, total - cust);
  const base = baseUs();
  const span = Math.max(1, base[1] - base[0]);
  const used = Math.max(0, ours - base[0]);
  const pct = Math.round((used / span) * 100);
  const bufferLabel = pct < 50 ? 'במסלול' : pct < 100 ? 'מנצלים את המרווח' : 'מעבר לבייסליין';
  return {
    opt, pes, closed,
    closeEarly: opt[CLOSE_GATE].end, closeLate: pes[CLOSE_GATE].end,
    ours, cust, used, span, pct, bufferLabel,
  };
}

// ---- שלב 2: ימי שקט, שלב תקוע, סיכונים, מצב פרויקט ----
import { PAR } from './model.js';

// ימי עבודה שעברו מאז האירוע האחרון בשלב: עדכון השלב או רשומת יומן (לא כולל כדור ושער).
export function quietDays(id, cur, log, holidays, today) {
  const notes = (log || []).filter((l) => l.ref === id && l.kind !== 'ball' && l.kind !== 'gate').map((l) => l.d);
  const last = [cur?.updated_at?.slice(0, 10), ...notes].filter(Boolean).sort().pop();
  if (!last || last > today) return 0;
  return Math.max(0, workdays(last, today, holidays) - 1);
}

// שלב תקוע: בתהליך, עבר את המקסימום, ולא סומן "עדיין בתהליך" ביומיים האחרונים.
export function isStuck(stepDef, cur, holidays, today) {
  stepDef = eff(stepDef, cur);
  if (cur?.status !== 'doing' || stepDef.max == null) return false;
  if (workdays(cur.start, today, holidays) <= Math.max(stepDef.max, 1)) return false;
  return !(cur.still_at && workdays(cur.still_at, today, holidays) - 1 < 2);
}

// תזכורת: השלב בתהליך, עבר את המינימום, ויש לפחות 2 ימי שקט.
export function needsReminder(stepDef, cur, log, holidays, today) {
  stepDef = eff(stepDef, cur);
  if (cur?.status !== 'doing') return false;
  return workdays(cur.start, today, holidays) > stepDef.min && quietDays(stepDef.id, cur, log, holidays, today) >= 2;
}

export function risks(project, st, holidays, today, log, sum) {
  sum = sum || summary(project, st, holidays, today);
  const out = [];
  const doing = STEPS.filter((s) => s.side !== 'gate' && st[s.id]?.status === 'doing');
  for (const s0 of doing) {
    const s = eff(s0, st[s0.id]);
    const el = workdays(st[s.id].start, today, holidays);
    const lim = s.max == null ? null : Math.max(s.max, 1);
    if (lim != null && el > lim) out.push({ id: 'over:' + s.id, level: 3, text: `"${s.name}" עבר את המקסימום: פתוח ${el} ימי עבודה, המקסימום ${lim}` });
    else if (lim != null && el === lim && lim > Math.max(s.min, 1)) out.push({ id: 'near:' + s.id, level: 2, text: `"${s.name}" מגיע היום למקסימום (${lim} ימי עבודה)` });
    if (s.side === 'cust') {
      const q = quietDays(s.id, st[s.id], log, holidays, today);
      if (q >= 3) out.push({ id: 'silent:' + s.id, level: 2, text: `"${s.name}": יום ${el} אצל הלקוח, ${q} ימי עבודה בלי עדכון` });
    }
  }
  if (!sum.closed) {
    const us = STEPS.filter((s) => s.side === 'us');
    const total = us.reduce((n, s) => n + s.min, 0);
    const got = us.reduce((n, s) => {
      const c = st[s.id];
      if (c?.status === 'done') return n + s.min;
      if (c?.status === 'doing') return n + Math.min(workdays(c.start, today, holidays), s.min);
      return n;
    }, 0);
    const progress = Math.round((got / total) * 100);
    if (sum.pct >= 100) out.push({ id: 'burn:full', level: 3, text: 'המרווח בצד שלנו נוצל כולו' });
    else if (sum.pct >= 30 && sum.pct - progress > 20) out.push({ id: 'burn', level: 2, text: `המרווח מנוצל מהר מההתקדמות: נוצלו ${sum.pct}% מהמרווח, והושלמו ${progress}% מהעבודה` });
    for (const g of STEPS.filter((s) => s.side === 'gate' && gateState(s, st) === 'ready')) {
      const last = g.deps.map((d) => st[d]?.end).filter(Boolean).sort().pop();
      if (last && workdays(last, today, holidays) - 1 >= 1) out.push({ id: 'gate:' + g.id, level: 2, text: `"${g.name}" מוכן וממתין לאישור` });
    }
    const g3ready = gateState(STEPS.find((s) => s.id === CLOSE_GATE), st) === 'ready';
    const left = workdays(today, sum.closeEarly, holidays);
    for (const p of PAR.filter((x) => x.required && st[x.id]?.status !== 'done')) {
      if (g3ready || left <= 5) out.push({ id: 'req:' + p.id, level: g3ready || left <= 2 ? 3 : 2, text: `משימת חובה פתוחה: "${p.name}". נותרו ${left} ימי עבודה עד הסגירה המוקדמת` });
    }
    const load = {};
    for (const s of doing.filter((x) => x.side === 'us')) load[st[s.id].ball || s.body] = (load[st[s.id].ball || s.body] || 0) + 1;
    for (const [b, n] of Object.entries(load)) if (n >= 3) out.push({ id: 'load:' + b, level: 1, text: `עומס: ${n} שלבים בתהליך אצל ${b}` });
    const lim14 = new Date(Date.parse(today) + 14 * 86400000).toISOString().slice(0, 10);
    const hol = holidays.filter((h) => h > today && h <= sum.closeLate && h <= lim14).sort()[0];
    if (hol) out.push({ id: 'hol:' + hol, level: 1, text: `חג בתאריך ${hol.slice(8, 10)}.${hol.slice(5, 7)} לפני הסגירה הצפויה` });
  }
  return out.sort((a, b) => b.level - a.level);
}

// מצב פרויקט למבט ההנהלה.
export function projectStatus(sum, riskList) {
  if (sum.closed) return 'נסגר';
  const top = riskList[0]?.level || 0;
  if (sum.pct >= 100 || top >= 3) return 'בסיכון';
  if (sum.pct >= 50 || top >= 2) return 'לשים לב';
  return 'במסלול';
}

// השלמת תאריכים חסרים להזנה בדיעבד: התחלה ביום העבודה שאחרי הסיום של התלויות, משך לפי המינימום.
export function autofill(project, rows, holidays) {
  const out = {};
  for (const s of STEPS) {
    const r = { ...(rows[s.id] || {}) };
    const depEnd = s.deps.map((d) => out[d]?.end || out[d]?.approved_at).filter(Boolean).sort().pop();
    if (s.side === 'gate') {
      if (r.approved && !r.approved_at && depEnd) r.approved_at = depEnd;
    } else if (r.status === 'done' || r.status === 'doing') {
      if (!r.start) r.start = depEnd ? (s.min === 0 ? depEnd : nextWorkday(depEnd, holidays)) : nextWorkday(project.start, holidays, true);
      if (r.status === 'done' && !r.end) r.end = s.min > 0 ? endAfter(r.start, s.min, holidays) : r.start;
    }
    out[s.id] = r;
  }
  return out;
}
