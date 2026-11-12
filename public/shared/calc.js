// חישובי ימי עבודה, צפי, אזורי צבע ומרווח. משותף לשרת, לדפדפן ולבדיקות.
// הכללים לפי סיכום סשן A, סעיף 5.7. תאריכים כמחרוזות YYYY-MM-DD.
import { STEPS, CUST_STEPS, CLOSE_GATE, BASE_US } from './model.js';

const DAY = 86400000;
const toMs = (d) => Date.parse(d + 'T00:00:00Z');
const toStr = (ms) => new Date(ms).toISOString().slice(0, 10);

export function todayIL(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(now);
}

// ראשון עד חמישי, בלי חגים.
export function isWorkday(d, holidays = []) {
  const dow = new Date(toMs(d)).getUTCDay();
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
  for (const s of STEPS) {
    const cur = st[s.id] || {};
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
        const end = maxDate(depEnd || project.start, today);
        out[s.id] = { start: end, end, len: 0 };
      } else {
        const start = nextWorkday(maxDate(base, today), holidays, true);
        out[s.id] = { start, end: endAfter(start, plan, holidays), len: plan };
      }
    }
  }
  return out;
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
  const span = BASE_US[1] - BASE_US[0];
  const used = Math.max(0, ours - BASE_US[0]);
  const pct = Math.round((used / span) * 100);
  const bufferLabel = pct < 50 ? 'במסלול' : pct < 100 ? 'מנצלים את המרווח' : 'מעבר לבייסליין';
  return {
    opt, pes, closed,
    closeEarly: opt[CLOSE_GATE].end, closeLate: pes[CLOSE_GATE].end,
    ours, cust, used, span, pct, bufferLabel,
  };
}
