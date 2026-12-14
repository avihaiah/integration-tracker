// מחזור חיי לקוח: ארבע אבני דרך מעל שלבי האינטגרציה, מהליד ועד תחילת הפעילות.
// משותף לשרת, לדפדפן ולבדיקות.
import { STEPS, CUSTOMER, CLOSE_GATE, holder } from './model.js';
import { summary, schedule, workdays, gateState, canStart, isComplete, dayOfWeek } from './calc.js';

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
// כמה ההערכה מבוססת: מה שהלקוח מסר כנפח רגיל, צפי לעתיד, או הערכה שעוד מחכה לתשובת הלקוח.
export const VOL_CONF = { confirmed: 'נמסר מהלקוח', future: 'צפי עתידי', pending: 'ממתין לתשובה' };
export const perDay = (monthly) => Math.round((monthly || 0) / DAYS_PER_MONTH);

// מי רואה את הצנרת המסחרית (נפח וכסף), ומי מזין ליד.
export const canSeePipeline = (u) => !!u && (u.role === 'manager' || u.role === 'viewer' || u.body === 'הנהלה' || u.body === SALES);
export const canEditLead = (u) => !!u && u.role !== 'viewer' && (u.role === 'manager' || u.body === SALES);
// אבני הדרך שמנהל האינטגרציה בלבד מעדכן: אינטגרציה ותחילת פעילות.
export const MANAGER_ONLY_MS = [2, 3];

export const msClosed = (s) => s === 'done' || s === 'na';
const n = (x) => (Number.isFinite(x) ? x : null);

// רשומת לקוח אחידה. רשומות מהגרסה הראשונה (13.12.2026) שמרו שלושה סטטוסים ונפח יומי, והן מתורגמות כאן.
export function normalizeLead(l) {
  let ms;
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
  const volMin = l?.volm_min ?? l?.volm_max ?? 0, volMax = Math.max(l?.volm_max ?? 0, volMin);
  const dayMin = perDay(volMin), dayMax = perDay(volMax), conf = VOL_CONF[l?.vol_conf] ? l.vol_conf : 'confirmed';
  // הנפח ביום מתחלק לשלושה: פעיל היום, צפוי (נמסר מהלקוח ועוד לא עלה לאוויר), ולא מאושר (צפי עתידי או ממתין לתשובה).
  // "נפח היום" של לקוח: אצל לקוח פעיל זה מה שעובר בפועל, ואצל לקוח שעוד לא עלה זה נפח הפתיחה שהוא מסר. היתרה עד היעד מסווגת לפי רמת הודאות.
  // לקוח פעיל שהנפח שלו הוא צפי עתידי ואין לו נפח נוכחי: לא נספר כפעיל היום.
  const base = n(l?.vol_now) === null ? null : Math.min(l.vol_now, dayMax || l.vol_now);
  const rest = base === null ? [dayMin, dayMax] : [Math.max(0, dayMin - base), Math.max(0, dayMax - base)];
  const zero = [0, 0], firm = conf === 'confirmed';
  const split = live
    ? { active: base !== null ? [base, base] : firm ? [dayMin, dayMax] : zero, expected: base !== null && firm ? rest : zero, unconfirmed: firm ? zero : rest }
    : { active: zero, expected: firm ? [dayMin, dayMax] : base === null ? zero : [base, base], unconfirmed: firm ? zero : rest };
  // אצל מי הלקוח מחכה עכשיו: בפרויקט רץ מי שמחזיק בכדור, אחרת האחראי של אבן הדרך הנוכחית או מה שהוזן ב"ממתין אצל מי".
  const court = live ? '' : first === 2 && running ? integ.court : COURT_OF[ms[first]] || '';
  const parties = live ? [] : first === 2 && running && integ.balls.length ? integ.balls
    : [l?.ms[first]?.owner || l?.waiting_on || (court ? COURTS[court] : 'לא שויך')];
  return {
    key: lead?.id || 'p:' + project.id, lead: l, project: project || null, integ, ms,
    name: project?.name || lead.name, stage: live ? 4 : first, live, dropped: !project && lead?.state === 'dropped',
    volMin, volMax, revenue: n(l?.revenue) ?? 0,
    dayMin, dayMax, dayNow: base, conf, split, parties, court,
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

const add = (list) => list.reduce((a, r) => ({ n: a.n + 1, volMin: a.volMin + r.volMin, volMax: a.volMax + r.volMax, dayMin: a.dayMin + r.dayMin, dayMax: a.dayMax + r.dayMax, revenue: a.revenue + r.revenue }), { n: 0, volMin: 0, volMax: 0, dayMin: 0, dayMax: 0, revenue: 0 });
const bucket = (list, k) => list.reduce((a, r) => ({ n: a.n + (r.split[k][1] > 0 ? 1 : 0), min: a.min + r.split[k][0], max: a.max + r.split[k][1] }), { n: 0, min: 0, max: 0 });

// הסיכומים של הדשבורד: צנרת (עוד לא עלו לאוויר), עלו לאוויר, באיחור, ומשפך לפי אבן הדרך הנוכחית.
export function totals(rows) {
  const open = rows.filter((r) => !r.dropped);
  return {
    pipeline: add(open.filter((r) => !r.live)), live: add(open.filter((r) => r.live)), late: add(open.filter((r) => r.late)),
    dropped: rows.filter((r) => r.dropped).length,
    courts: Object.fromEntries(Object.keys(COURTS).map((c) => [c, open.filter((r) => !r.live && r.court === c).length])),
    funnel: MILESTONES.map((name, i) => ({ name, ...add(open.filter((r) => r.stage === i)) })),
    day: { active: bucket(open, 'active'), expected: bucket(open, 'expected'), unconfirmed: bucket(open, 'unconfirmed') },
    top: concentration(open), parties: byParty(open),
  };
}

// ריכוזיות: איזה חלק מהנפח היומי (לפי היעד) יושב על שלושת הלקוחות הגדולים.
function concentration(open) {
  const withVol = open.filter((r) => r.dayMax > 0).sort((a, b) => b.dayMax - a.dayMax), total = withVol.reduce((a, r) => a + r.dayMax, 0);
  const top = withVol.slice(0, 3), sum = top.reduce((a, r) => a + r.dayMax, 0);
  return { names: top.map((r) => r.name), share: total ? Math.round((sum / total) * 100) : 0, total };
}
// סיכום לפי גורם: כמה לקוחות שעוד לא עלו לאוויר מחכים אצל כל גורם, וכמה נפח יומי תלוי בו. לקוח שמחכה אצל כמה גורמים נספר אצל כל אחד מהם.
function byParty(open) {
  const map = new Map();
  for (const r of open) for (const p of r.parties) {
    const k = String(p).trim() || 'לא שויך', cur = map.get(k) || { name: k, n: 0, dayMax: 0, customers: [] };
    cur.n++; cur.dayMax += r.dayMax; cur.customers.push(r.name); map.set(k, cur);
  }
  return [...map.values()].sort((a, b) => b.n - a.n || b.dayMax - a.dayMax || a.name.localeCompare(b.name, 'he'));
}

// מה זז: שלבים שהושלמו, שערים שאושרו (מעבר משלב לשלב) ואבני דרך שעודכנו, מהחדש לישן. מקבל את שורות הלקוחות ואת מצב השלבים של כל פרויקט.
export function movements(rows, stepsOf, since) {
  const out = [];
  for (const r of rows) {
    if (r.dropped) continue;
    if (r.project) {
      const st = stepsOf(r.project.id);
      for (const s of STEPS) {
        const x = st[s.id]; if (!x) continue;
        if (s.side === 'gate') { if (x.approved_at) out.push({ d: x.approved_at.slice(0, 10), name: r.name, kind: 'gate', step: s.short, from: s.phase, to: Math.min(s.phase + 1, 4), closed: s.id === CLOSE_GATE }); }
        else if (x.status === 'done' && x.end) out.push({ d: x.end.slice(0, 10), name: r.name, kind: 'step', step: s.short, from: s.phase });
      }
    }
    (r.lead?.ms || []).forEach((m, i) => {
      // מצב הפתיחה של לקוח (ביום שהוזן או יובא) אינו תזוזה.
      if (!m.updated || (i === 2 && r.project) || m.updated === String(r.lead.created_at || '').slice(0, 10)) return;
      out.push({ d: m.updated.slice(0, 10), name: r.name, kind: 'ms', ms: i, status: m.status });
    });
  }
  return out.filter((e) => !since || e.d >= since).sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : a.name.localeCompare(b.name, 'he')));
}

const shiftDay = (d, k) => new Date(Date.parse(d + 'T00:00:00Z') + k * 86400000).toISOString().slice(0, 10);
// מגמה שבועית: כמה שלבים ושערים הושלמו וכמה אבני דרך עודכנו בכל אחד מהשבועות האחרונים (שבוע מתחיל ביום ראשון), מהישן לחדש.
export function weekly(events, today, weeks = 8) {
  const thisWeek = shiftDay(today, -dayOfWeek(today));
  const out = Array.from({ length: weeks }, (_, i) => ({ start: shiftDay(thisWeek, -7 * (weeks - 1 - i)), steps: 0, ms: 0 }));
  for (const e of events) {
    const w = out.find((x) => e.d >= x.start && e.d < shiftDay(x.start, 7));
    if (w) w[e.kind === 'ms' ? 'ms' : 'steps']++;
  }
  return out;
}
export const daysAgo = (today, k) => shiftDay(today, -k);
