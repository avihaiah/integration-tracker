// מחזור חיי לקוח: ארבע אבני דרך מעל שלבי האינטגרציה, מהליד ועד תחילת הפעילות.
// משותף לשרת, לדפדפן ולבדיקות.
import { STEPS, CUSTOMER, CLOSE_GATE, holder } from './model.js';
import { summary, schedule, workdays, gateState, canStart, isComplete } from './calc.js';

export const MILESTONES = ['הסכמה מסחרית', 'חוזה', 'אינטגרציה', 'תחילת פעילות'];
// שבעת הסטטוסים של קובץ מעקב הלקוחות.
export const MS_STATUS = { todo: 'טרם התחיל', doing: 'בתהליך', wait_cust: 'ממתין ללקוח', wait_us: 'ממתין אצלנו', wait_third: 'ממתין לצד שלישי', done: 'הושלם', na: 'לא רלוונטי' };
export const COURTS = { post: 'אצלנו', customer: 'אצל הלקוח', third: 'אצל צד שלישי' };
const COURT_OF = { wait_us: 'post', wait_cust: 'customer', wait_third: 'third' };
export const MS_FIELDS = ['status', 'due', 'owner', 'blocker', 'action', 'notes', 'updated'];
export const MIXES = ['PUDO', 'מסירה לבית', 'משולב'];
export const SALES = 'מכירות';
// המרה של נפח יומי לחודשי: כפול 30. הנחה, לא נתון.
export const DAYS_PER_MONTH = 30;

// מי רואה את הצנרת המסחרית (נפח וכסף), ומי מזין ליד.
export const canSeePipeline = (u) => !!u && (u.role === 'manager' || u.role === 'viewer' || u.body === 'הנהלה' || u.body === SALES);
export const canEditLead = (u) => !!u && u.role !== 'viewer' && (u.role === 'manager' || u.body === SALES);
// אבני הדרך שמנהל האינטגרציה בלבד מעדכן: אינטגרציה ותחילת פעילות.
export const MANAGER_ONLY_MS = [2, 3];

export const msClosed = (s) => s === 'done' || s === 'na';
const n = (x) => (Number.isFinite(x) ? x : null);

// רשומת לקוח אחידה. רשומות מהגרסה הראשונה (13.12.2026) שמרו שלושה סטטוסים ונפח יומי, והן מתורגמות כאן.
export function normalizeLead(l) {
  let ms = null;
  try { ms = typeof l.ms === 'string' ? JSON.parse(l.ms) : l.ms; } catch { ms = null; }
  if (!Array.isArray(ms) || ms.length !== 4) {
    ms = [{ status: l.commercial || 'doing' }, { status: l.contract || 'todo' }, { status: 'todo' }, { status: l.live_at ? 'done' : 'todo' }];
    const cur = ms.find((m) => !msClosed(m.status)), wait = { post: 'wait_us', customer: 'wait_cust', third: 'wait_third' }[l.court];
    if (cur && wait) cur.status = wait;
  }
  ms = ms.map((m) => ({ ...m, status: MS_STATUS[m?.status] ? m.status : 'todo' }));
  const mul = (x) => (n(x) === null ? null : x * DAYS_PER_MONTH);
  return { ...l, ms, volm_min: n(l.volm_min) ?? mul(l.vol_min), volm_max: n(l.volm_max) ?? mul(l.vol_max), mgmt_notes: l.mgmt_notes ?? l.notes ?? null };
}

// מצב האינטגרציה של פרויקט: השלב הנוכחי, אצל מי הכדור, וימי האיחור מול התכנון המקורי.
export function integration(project, steps, holidays, today) {
  const sum = summary(project, steps, holidays, today);
  const planClose = schedule(project, {}, holidays, 'opt', project.start)[CLOSE_GATE].end;
  const closeNow = sum.closed ? steps[CLOSE_GATE].approved_at : sum.closeEarly;
  const delay = closeNow > planClose ? workdays(planClose, closeNow, holidays) - 1 : 0;
  const doing = STEPS.filter((s) => s.side !== 'gate' && steps[s.id]?.status === 'doing');
  const gate = STEPS.find((s) => s.side === 'gate' && gateState(s, steps) === 'ready');
  const cur = doing[0] || gate || STEPS.find((s) => !isComplete(s.id, steps)) || null;
  let balls = [...new Set([...doing.map((s) => holder(s, steps[s.id]) || s.body), ...(gate ? [gate.body || 'מנהל האינטגרציה'] : [])])];
  if (!balls.length) balls = [...new Set(STEPS.filter((s) => canStart(s, steps)).map((s) => holder(s, steps[s.id]) || s.body))];
  const custOnly = balls.length > 0 && balls.every((b) => b === CUSTOMER);
  return { closed: sum.closed, delay, cur, balls, court: sum.closed ? '' : custOnly ? 'customer' : 'post', close: closeNow };
}

// שורה ללקוח. lead: הרשומה המסחרית (או null לפרויקט שעוד אין לו), project: הפרויקט במערכת (או null ללקוח שהאינטגרציה שלו לא מנוהלת בה).
// סטטוס האינטגרציה: מהפרויקט כשיש כזה, אחרת מה שהוזן ידנית.
export function customerRow(lead, project, steps, holidays, today) {
  const l = lead ? normalizeLead(lead) : null;
  const integ = project ? integration(project, steps, holidays, today) : null;
  const running = !!integ && !integ.closed;
  let contract = l ? l.ms[1].status : 'todo';
  if (project && steps.p2?.status === 'done') contract = 'done';
  else if (project && steps.p2?.status === 'doing' && contract === 'todo') contract = 'doing';
  const ms = [
    l ? l.ms[0].status : 'done',
    contract,
    !project ? l.ms[2].status : integ.closed ? 'done' : integ.court === 'customer' ? 'wait_cust' : 'doing',
    l ? l.ms[3].status : 'todo',
  ];
  const first = ms.findIndex((x) => !msClosed(x));
  const live = first < 0;
  const volMin = l?.volm_min ?? l?.volm_max ?? 0;
  return {
    key: lead?.id || 'p:' + project.id, lead: l, project: project || null, integ, ms,
    name: project?.name || lead.name, stage: live ? 4 : first, live, dropped: !project && lead?.state === 'dropped',
    volMin, volMax: Math.max(l?.volm_max ?? 0, volMin), revenue: n(l?.revenue) ?? 0,
    court: live ? '' : first === 2 && running ? integ.court : COURT_OF[ms[first]] || '',
    delay: running ? integ.delay : 0, late: running && integ.delay > 0,
  };
}

// כל הלקוחות: הלידים, ואחריהם פרויקטים שעוד אין להם רשומה מסחרית.
export function customers(leads, projects, stepsOf, holidays, today) {
  const linked = new Set(leads.filter((l) => l.project_id).map((l) => l.project_id));
  const byId = new Map(projects.map((p) => [p.id, p]));
  const rows = leads.map((l) => { const p = l.project_id ? byId.get(l.project_id) || null : null; return customerRow(l, p, p ? stepsOf(p.id) : {}, holidays, today); });
  for (const p of projects) if (!linked.has(p.id)) rows.push(customerRow(null, p, stepsOf(p.id), holidays, today));
  return rows;
}

const add = (list) => list.reduce((a, r) => ({ n: a.n + 1, volMin: a.volMin + r.volMin, volMax: a.volMax + r.volMax, revenue: a.revenue + r.revenue }), { n: 0, volMin: 0, volMax: 0, revenue: 0 });

// הסיכומים של הדשבורד: צנרת (עוד לא עלו לאוויר), עלו לאוויר, באיחור, ומשפך לפי אבן הדרך הנוכחית.
export function totals(rows) {
  const open = rows.filter((r) => !r.dropped);
  return {
    pipeline: add(open.filter((r) => !r.live)), live: add(open.filter((r) => r.live)), late: add(open.filter((r) => r.late)),
    dropped: rows.filter((r) => r.dropped).length,
    courts: Object.fromEntries(Object.keys(COURTS).map((c) => [c, open.filter((r) => !r.live && r.court === c).length])),
    funnel: MILESTONES.map((name, i) => ({ name, ...add(open.filter((r) => r.stage === i)) })),
  };
}
