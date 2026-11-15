import test from 'node:test';
import assert from 'node:assert/strict';
import { workdays, endAfter, nextWorkday, isWorkday, zone, schedule, summary, canStart, gateState } from '../public/shared/calc.js';
import { STEPS, PAR, def, canEdit, BASE_US } from '../public/shared/model.js';

const H = ['2026-09-13', '2026-09-21'];

test('ימי עבודה: ראשון עד חמישי, בלי חגים', () => {
  assert.equal(isWorkday('2026-11-12'), true);   // חמישי
  assert.equal(isWorkday('2026-11-13'), false);  // שישי
  assert.equal(isWorkday('2026-11-14'), false);  // שבת
  assert.equal(isWorkday('2026-11-15'), true);   // ראשון
  assert.equal(isWorkday('2026-09-13', H), false);
});

test('ספירה כוללת את יום ההתחלה', () => {
  assert.equal(workdays('2026-11-12', '2026-11-12'), 1);
  assert.equal(workdays('2026-11-12', '2026-11-15'), 2);
  assert.equal(workdays('2026-11-08', '2026-11-12'), 5);
});

test('קייס Fullhub: 6.8 עד 24.9.2026', () => {
  // המערכת סופרת את יום ההתחלה כיום 1, ולכן 34. הקייס (מצגת v3) ספר הפרשים בין תאריכים, ולכן 33.
  assert.equal(workdays('2026-08-06', '2026-09-24', H), 34);
  assert.equal(workdays('2026-08-06', '2026-09-24', H) - 1, 33);
});

test('סיום שלב ויום עבודה הבא', () => {
  assert.equal(endAfter('2026-11-12', 1), '2026-11-12');
  assert.equal(endAfter('2026-11-12', 2), '2026-11-15');
  assert.equal(nextWorkday('2026-11-12'), '2026-11-15');
  assert.equal(endAfter('2026-11-13', 1), '2026-11-15');
});

test('אזורי צבע', () => {
  const b1 = def('b1');
  assert.equal(zone(b1, 2), 'ok'); assert.equal(zone(b1, 4), 'buf'); assert.equal(zone(b1, 5), 'over');
  assert.equal(zone(def('e1'), 30), 'buf');            // בלי מקסימום
  assert.equal(zone(def('c3'), 1), 'ok'); assert.equal(zone(def('c3'), 3), 'over');
});

test('הבייסליין של מיפוי 3: 13 עד 30 ימי עבודה בצד שלנו', () => {
  // פרויקט ריק שנפתח היום: צד שלנו במינימום ובמקסימום.
  const p = { start: '2026-11-15' };
  const run = (mode) => {
    const s = schedule(p, {}, [], mode, '2026-11-15');
    const total = workdays(p.start, s.g3.end);
    return total - ['c0', 'e1'].reduce((n, id) => n + s[id].len, 0);
  };
  assert.equal(run('opt'), BASE_US[0]);
  assert.equal(run('pes'), BASE_US[1]);
});

test('סיכום פרויקט חדש: במסלול, בלי ניצול מרווח', () => {
  const s = summary({ start: '2026-11-15' }, {}, [], '2026-11-15');
  assert.equal(s.used, 0); assert.equal(s.bufferLabel, 'במסלול'); assert.equal(s.closed, false);
  assert.ok(s.closeLate > s.closeEarly);
});

test('שערים ותלויות', () => {
  const st = { a1: { status: 'done' }, a2: { status: 'done' } };
  assert.equal(canStart(def('b1'), st), false);
  st.a3 = { status: 'done' };
  assert.equal(canStart(def('b1'), st), true);
  for (const id of ['b1', 'b2', 'b3', 'b4', 'b5', 'b6']) st[id] = { status: 'done' };
  assert.equal(gateState(def('g1'), st), 'ready');
  assert.equal(canStart(def('c0'), st), false);        // השער עוד לא אושר
  st.g1 = { approved_at: '2026-11-12' };
  assert.equal(gateState(def('g1'), st), 'passed');
  assert.equal(canStart(def('c0'), st), true);
});

test('הרשאות', () => {
  const mgr = { role: 'manager', body: 'צוות היבוא' };
  const sort = { role: 'member', body: 'מיון נפחי' };
  const view = { role: 'viewer', body: 'הנהלה' };
  assert.equal(canEdit(sort, def('b2'), {}), true);
  assert.equal(canEdit(sort, def('b3'), {}), false);                       // תבל, לא שלו
  assert.equal(canEdit(sort, def('b3'), { ball: 'מיון נפחי' }), true);     // הכדור אצלו
  assert.equal(canEdit(sort, def('c0'), {}), false);                       // שלב לקוח
  assert.equal(canEdit(sort, def('g2'), {}), false);                       // שער 2: מנהל בלבד
  assert.equal(canEdit({ role: 'member', body: 'סחר מקוון' }, def('g1'), {}), true);
  assert.equal(canEdit(mgr, def('c0'), {}), true);
  assert.equal(canEdit(view, def('a1'), {}), false);
});

test('שלמות המיפוי', () => {
  const ids = new Set(STEPS.map((s) => s.id));
  assert.equal(STEPS.filter((s) => s.side !== 'gate').length, 21);
  assert.equal(STEPS.filter((s) => s.side === 'gate').length, 3);
  assert.equal(PAR.length, 5);
  STEPS.forEach((s, i) => s.deps.forEach((d) => { assert.ok(ids.has(d)); assert.ok(STEPS.findIndex((x) => x.id === d) < i); }));
});

import { risks, isStuck, needsReminder, quietDays, projectStatus, autofill } from '../public/shared/calc.js';

test('שלב תקוע, ימי שקט ותזכורת', () => {
  const b1 = def('b1'); // 2 עד 4
  const cur = { status: 'doing', start: '2026-11-01', updated_at: '2026-11-01T08:00:00Z' };
  assert.equal(isStuck(b1, cur, [], '2026-11-04'), false);           // יום 4, בתוך המקסימום
  assert.equal(isStuck(b1, cur, [], '2026-11-05'), true);            // יום 5
  assert.equal(isStuck(b1, { ...cur, still_at: '2026-11-05' }, [], '2026-11-08'), false); // סומן לפני יום עבודה אחד
  assert.equal(isStuck(b1, { ...cur, still_at: '2026-11-05' }, [], '2026-11-09'), true);
  assert.equal(quietDays('b1', cur, [], [], '2026-11-04'), 3);
  assert.equal(quietDays('b1', cur, [{ ref: 'b1', d: '2026-11-03', kind: 'note' }], [], '2026-11-04'), 1);
  assert.equal(quietDays('b1', cur, [{ ref: 'b1', d: '2026-11-03', kind: 'ball' }], [], '2026-11-04'), 3); // כדור לא נספר
  assert.equal(needsReminder(b1, cur, [], [], '2026-11-02'), false);  // עוד בתוך המינימום
  assert.equal(needsReminder(b1, cur, [], [], '2026-11-04'), true);
});

test('סיכונים ומצב פרויקט', () => {
  const p = { start: '2026-11-01' };
  const done = (s, e) => ({ status: 'done', start: s, end: e });
  const st = { a1: done('2026-11-01', '2026-11-01'), a2: done('2026-11-01', '2026-11-02'), a3: done('2026-11-01', '2026-11-02'),
    b1: { status: 'doing', start: '2026-11-03', updated_at: '2026-11-03T08:00:00Z' } };
  let r = risks(p, st, [], '2026-11-08', []);                          // יום 4 של b1: מגיע למקסימום
  assert.ok(r.some((x) => x.id === 'near:b1'));
  r = risks(p, st, [], '2026-11-09', []);                              // יום 5: עבר
  assert.equal(r[0].id, 'over:b1'); assert.equal(r[0].level, 3);
  assert.equal(projectStatus(summary(p, st, [], '2026-11-09'), r), 'בסיכון');
  assert.equal(projectStatus(summary(p, {}, [], '2026-11-01'), []), 'במסלול');
  // שער מוכן שלא אושר יום עבודה אחרי
  for (const id of ['b1', 'b2', 'b3', 'b4', 'b5', 'b6']) st[id] = done('2026-11-03', '2026-11-04');
  assert.ok(risks(p, st, [], '2026-11-05', []).some((x) => x.id === 'gate:g1'));
  assert.ok(!risks(p, st, [], '2026-11-04', []).some((x) => x.id === 'gate:g1'));
});

test('השלמת תאריכים בהזנה בדיעבד', () => {
  const rows = { a1: { status: 'done' }, a2: { status: 'done' }, a3: { status: 'done' }, b1: { status: 'doing' } };
  const out = autofill({ start: '2026-11-01' }, rows, []);
  assert.deepEqual([out.a1.start, out.a1.end], ['2026-11-01', '2026-11-01']);
  assert.deepEqual([out.a2.start, out.a2.end], ['2026-11-01', '2026-11-02']);
  assert.equal(out.b1.start, '2026-11-03'); assert.equal(out.b1.end, undefined);
});

import { eff } from '../public/shared/calc.js';
test('תכנון מותאם לפרויקט: מינימום, מקסימום ו"לא לפני"', () => {
  const p = { start: '2026-11-15' };
  const base = schedule(p, {}, [], 'opt', '2026-11-15');
  // b1 מוארך ממינימום 2 ל-5: הסגירה נדחית ב-3 ימי עבודה
  const st = { b1: { plan_min: 5, plan_max: 8 } };
  const s2 = schedule(p, st, [], 'opt', '2026-11-15');
  assert.equal(workdays(base.g3.end, s2.g3.end) - 1, 3);
  assert.equal(eff(def('b1'), st.b1).max, 8);
  assert.equal(zone(eff(def('b1'), st.b1), 5), 'ok');
  assert.equal(zone(def('b1'), 5), 'over');
  // "לא לפני": c2 לא מתחיל לפני התאריך שנקבע
  const s3 = schedule(p, { c2: { plan_start: '2026-12-20' } }, [], 'opt', '2026-11-15');
  assert.equal(s3.c2.start, '2026-12-20');
  assert.ok(s3.g3.end > base.g3.end);
  // בלי שינוי: זהה לבייסליין
  assert.equal(eff(def('b1'), {}), def('b1'));
});

import { holder, nextHop, CUSTOMER, IMPORT } from '../public/shared/model.js';
test('מסלול הכדור: פותח, מעביר, חוזר וסוגר', () => {
  const a2 = def('a2'); // צוות היבוא, שליחים, צוות היבוא
  assert.equal(holder(a2, {}), IMPORT);                                    // לפני ההתחלה: אצל הפותח
  assert.equal(holder(a2, { status: 'doing' }), 'שליחים');                 // התחיל: עבר לתחנה השנייה
  assert.equal(nextHop(a2, { status: 'doing', ball: 'שליחים' }), IMPORT);  // שליחים מחזירים לצוות היבוא
  assert.equal(nextHop(a2, { status: 'doing', ball: IMPORT }), null);      // חזר: נשאר לסגור
  assert.equal(holder(a2, { status: 'done' }), null);
  const d4 = def('d4'); // סחר מקוון, רשום, צוות היבוא
  assert.equal(holder(d4, {}), 'סחר מקוון');
  assert.equal(nextHop(d4, { status: 'doing', ball: 'רשום' }), IMPORT);
  assert.equal(nextHop(def('b2'), { status: 'doing' }), null);             // שלב של תחנה אחת
  // כל מסלול מתחיל בפותח, ואין בו גוף שחוזר פעמיים אחרי הפתיחה (כך מזהים את התחנה לפי הכדור).
  for (const s of [...STEPS, ...PAR].filter((x) => x.route)) assert.equal(new Set(s.route.slice(1)).size, s.route.slice(1).length);
});

test('הלקוח אינו שחקן: הזמן שלו נספר, ומי שמעדכן הוא מנהל האינטגרציה', () => {
  const c0 = def('c0');
  assert.equal(holder(c0, { status: 'doing' }), CUSTOMER);
  assert.equal(nextHop(c0, { status: 'doing', ball: CUSTOMER }), null);
  assert.equal(canEdit({ role: 'member', body: IMPORT }, c0, { status: 'doing', ball: CUSTOMER }), false);
  assert.equal(canEdit({ role: 'manager', body: IMPORT }, c0, { status: 'doing', ball: CUSTOMER }), true);
  assert.ok(!STEPS.some((s) => s.body === CUSTOMER));                      // אין מסלול "לקוח" במפה
  const s = summary({ start: '2026-11-15' }, {}, [], '2026-11-15');
  assert.ok(s.cust > 0);                                                   // זמן הלקוח נספר בנפרד מהצד שלנו
});

import { applyPlan, validPlan, defaultPlan } from '../public/shared/model.js';
import { baseUs } from '../public/shared/calc.js';
test('תכנון מקורי שמנהל המערכת משנה: חל על כל החישובים, והבייסליין מתעדכן', () => {
  assert.deepEqual(baseUs(), BASE_US);
  applyPlan({ b1: { min: 5, max: 8 }, zz: { min: 1, max: 1 }, d1: { min: 4, max: 2 } }); // שלב לא מוכר והתאמה לא תקינה נזנחים
  assert.equal(def('b1').min, 5); assert.equal(def('b1').max, 8);
  assert.equal(def('d1').min, defaultPlan('d1').min);
  assert.deepEqual(baseUs(), [BASE_US[0] + 3, BASE_US[1] + 4]);
  assert.equal(zone(def('b1'), 5), 'ok');
  applyPlan({});
  assert.equal(def('b1').min, 2); assert.deepEqual(baseUs(), BASE_US);
  assert.equal(validPlan({ min: 0, max: null }), true); assert.equal(validPlan({ min: 3, max: 2 }), false); assert.equal(validPlan({ min: 1.5, max: 2 }), false);
});
