// מחזור חיי לקוח: ארבע אבני דרך מעל שלבי האינטגרציה, מהליד ועד תחילת הפעילות.
// משותף לשרת, לדפדפן ולבדיקות.
import { STEPS, CUSTOMER, CLOSE_GATE, holder } from './model.js';
import { summary, schedule, workdays, gateState, canStart, isComplete } from './calc.js';

export const MILESTONES = ['הסכמה מסחרית', 'חוזה', 'אינטגרציה', 'תחילת פעילות'];
export const MS_STATUS = { todo: 'טרם התחיל', doing: 'בתהליך', done: 'הושלם' };
export const COURTS = { post: 'במגרש הדואר', customer: 'במגרש הלקוח', third: 'צד שלישי' };
export const MIXES = ['PUDO', 'מסירה לבית', 'משולב'];
export const SALES = 'מכירות';

// מי רואה את הצנרת המסחרית (נפח וכסף), ומי מזין ליד.
export const canSeePipeline = (u) => !!u && (u.role === 'manager' || u.role === 'viewer' || u.body === 'הנהלה' || u.body === SALES);
export const canEditLead = (u) => !!u && u.role !== 'viewer' && (u.role === 'manager' || u.body === SALES);

const best = (...xs) => (xs.includes('done') ? 'done' : xs.includes('doing') ? 'doing' : 'todo');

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

// שורה ללקוח. lead: הרשומה המסחרית (או null לפרויקט שעוד אין לו), project: הפרויקט (או null לליד שעוד לא הפך לאינטגרציה).
export function customerRow(lead, project, steps, holidays, today) {
  const integ = project ? integration(project, steps, holidays, today) : null;
  const ms = [
    lead?.commercial || (project ? 'done' : 'todo'),
    best(lead?.contract || 'todo', project ? steps.p2?.status || 'todo' : 'todo'),
    !project ? 'todo' : integ.closed ? 'done' : 'doing',
    lead?.live_at ? 'done' : 'todo',
  ];
  const first = ms.findIndex((x) => x !== 'done');
  const dropped = !project && lead?.state === 'dropped';
  const n = (x) => (Number.isFinite(x) ? x : null);
  const volMin = n(lead?.vol_min) ?? n(lead?.vol_max) ?? n(lead?.vol_now) ?? 0;
  const volMax = Math.max(n(lead?.vol_max) ?? 0, volMin);
  const running = !!integ && !integ.closed;
  return {
    key: lead?.id || 'p:' + project.id, lead: lead || null, project: project || null, integ, ms,
    name: project?.name || lead.name, stage: first < 0 ? 4 : first, live: first < 0, dropped,
    volMin, volMax, revenue: n(lead?.revenue) ?? 0,
    court: running ? integ.court : first < 0 ? '' : lead?.court || '',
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
    funnel: MILESTONES.map((name, i) => ({ name, ...add(open.filter((r) => r.stage === i)) })),
  };
}
