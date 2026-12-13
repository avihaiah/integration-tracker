// מיפוי שלבים גרסה 3 (15.11.2026), לפי מקרה הבוחן Ferryboat.
// short: שם קצר למפת הנתיב, שם המסלול כבר אומר מי הגוף.
// side: 'us' = הצד שלנו, 'cust' = זמן המתנה ללקוח, 'gate' = שער.
// route: מסלול הכדור הקבוע של השלב. הראשון פותח את השלב, האחרון סוגר אותו.
// הלקוח אינו שחקן במערכת: בשלב 'cust' הכדור "ממתין ללקוח", ומי שמעדכן שהלקוח החזיר תשובה הוא מנהל האינטגרציה.
// הזמן הזה נספר כזמן לקוח ולא כזמן של הצד שלנו.

export const CUSTOMER = 'לקוח';
export const IMPORT = 'צוות היבוא';
export const SYSADMIN = 'מנהל מערכת'; // מנהל המערכת אינו שייך לאף גוף

export const BODIES = [
  'צוות היבוא', 'סחר מקוון', 'שליחים', 'שרשרת אספקה', 'מיון נפחי', 'תבל',
  'רשום', 'פוקוס', 'דיגיטל', 'מרכז מיון', 'כספים', 'BI', 'אבטחת מידע', 'הנהלה', 'מכירות',
];

export const PHASES = ['פתיחה', 'הקמה', 'טסט לקוח', 'בדיקות תפעוליות', 'סגירה'];

export const STEPS = [
  { id: 'a1', phase: 0, name: 'מייל ראשוני ללקוח: מסמכי API והנחיות', short: 'מייל ראשוני', body: IMPORT, route: [IMPORT], side: 'us', min: 1, max: 1, deps: [] },
  { id: 'a2', phase: 0, name: 'חוזה שליחים', short: 'חוזה', body: 'שליחים', route: [IMPORT, 'שליחים', IMPORT], side: 'us', min: 2, max: 2, deps: [] },
  { id: 'a3', phase: 0, name: 'מבני ברקוד', short: 'מבני ברקוד', body: 'שרשרת אספקה', route: [IMPORT, 'שרשרת אספקה', IMPORT], side: 'us', min: 2, max: 2, deps: [] },
  { id: 'b1', phase: 1, name: 'הקמה והגדרת לקוח', short: 'הקמת לקוח', body: 'סחר מקוון', route: [IMPORT, 'סחר מקוון'], side: 'us', min: 2, max: 4, deps: ['a1', 'a2', 'a3'] },
  { id: 'b2', phase: 1, name: 'הקמה במיון נפחי', short: 'הקמה', body: 'מיון נפחי', route: ['מיון נפחי'], side: 'us', min: 1, max: 3, deps: ['b1'] },
  { id: 'b3', phase: 1, name: 'הקמה בתבל', short: 'הקמה', body: 'תבל', route: ['תבל'], side: 'us', min: 1, max: 3, deps: ['b1'] },
  { id: 'b4', phase: 1, name: 'הקמה בשליחים', short: 'הקמה', body: 'שליחים', route: ['שליחים'], side: 'us', min: 1, max: 3, deps: ['b1'] },
  { id: 'b5', phase: 1, name: 'הקמה ברשום', short: 'הקמה', body: 'רשום', route: ['רשום'], side: 'us', min: 1, max: 3, deps: ['b1'] },
  { id: 'b6', phase: 1, name: 'הקמה בפוקוס', short: 'הקמה', body: 'פוקוס', route: ['פוקוס'], side: 'us', min: 1, max: 3, deps: ['b1'] },
  { id: 'g1', phase: 1, name: 'שער 1: כל המערכות הוקמו', short: 'שער 1', body: 'סחר מקוון', side: 'gate', deps: ['b2', 'b3', 'b4', 'b5', 'b6'] },
  { id: 'c0', phase: 2, name: 'סיסמאות טסט ללקוח', short: 'טסט אצל הלקוח', body: IMPORT, route: [IMPORT, CUSTOMER], side: 'cust', min: 3, max: 12, deps: ['g1'], remind: [3, 7] },
  { id: 'c3', phase: 2, name: 'בדיקת תקינות מיקודים', short: 'מיקודים', body: 'סחר מקוון', route: [IMPORT, 'סחר מקוון'], side: 'us', min: 1, max: 2, deps: ['c0'] },
  { id: 'c2', phase: 2, name: 'בדיקת מידע מקדים', short: 'מידע מקדים', body: 'סחר מקוון', route: ['סחר מקוון'], side: 'us', min: 1, max: 2, deps: ['c0'] },
  { id: 'd1', phase: 3, name: 'פוקוס: בדיקות', short: 'בדיקות', body: 'פוקוס', route: ['פוקוס'], side: 'us', min: 1, max: 3, deps: ['c2'] },
  { id: 'd2', phase: 3, name: 'דיגיטל: תשלום החשבונית', short: 'תשלום', body: 'דיגיטל', route: ['דיגיטל', 'סחר מקוון'], side: 'us', min: 1, max: 3, deps: ['d1'] },
  { id: 'd6', phase: 3, name: 'פוקוס: שחרור מכס', short: 'שחרור מכס', body: 'פוקוס', route: ['פוקוס'], side: 'us', min: 1, max: 2, deps: ['d2'] },
  // מי מאשר את שער 2 עדיין לא ידוע. ברירת מחדל: מנהל האינטגרציה בלבד.
  { id: 'g2', phase: 3, name: 'שער 2: שחרור אושר', short: 'שער 2', body: null, side: 'gate', deps: ['d6', 'c3'] },
  { id: 'd3', phase: 3, name: 'מיון נפחי: בדיקה תפעולית', short: 'בדיקה', body: 'מיון נפחי', route: ['מיון נפחי', 'סחר מקוון'], side: 'us', min: 2, max: 5, deps: ['g2'] },
  { id: 'd4', phase: 3, name: 'רשום: סטטוסים', short: 'סטטוסים', body: 'רשום', route: ['סחר מקוון', 'רשום', IMPORT], side: 'us', min: 1, max: 2, deps: ['d3'] },
  { id: 'd5', phase: 3, name: 'שליחים: סטטוסים', short: 'סטטוסים', body: 'שליחים', route: ['סחר מקוון', 'שליחים', IMPORT], side: 'us', min: 1, max: 2, deps: ['d3'] },
  { id: 'e1', phase: 4, name: 'משיכת סטטוסים', short: 'משיכת סטטוסים', body: IMPORT, route: [IMPORT, CUSTOMER], side: 'cust', min: 1, max: null, deps: ['d4', 'd5'], remind: [3, 7] },
  { id: 'e2', phase: 4, name: 'סיסמאות ייצור', short: 'סיסמאות ייצור', body: 'סחר מקוון', route: [IMPORT, 'סחר מקוון', IMPORT], side: 'us', min: 1, max: 2, deps: ['d4', 'd5'] },
  { id: 'e3', phase: 4, name: 'בדיקות כספיות', short: 'בדיקות כספיות', body: 'כספים', route: [IMPORT, 'כספים', IMPORT], side: 'us', min: 1, max: 3, deps: ['e1', 'e2'] },
  { id: 'g3', phase: 4, name: 'שער 3: האינטגרציה נסגרה', short: 'שער 3: סגירה', body: IMPORT, side: 'gate', deps: ['e3'] },
];

// משימות מקבילות, לא חוסמות את הנתיב.
export const PAR = [
  { id: 'p1', name: 'אישור כתובות המייל של הלקוח', body: 'אבטחת מידע', route: ['אבטחת מידע'] },
  { id: 'p2', name: 'משא ומתן וחתימה על החוזה', body: IMPORT, route: [IMPORT], tag: 'גמיש' },
  { id: 'p3', name: 'הקמת מק"ט מסירה', body: 'כספים', route: [IMPORT, 'כספים'], tag: 'חובה', required: true },
  { id: 'p4', name: 'הקמה ב־BI', body: 'BI', route: ['BI'], tag: 'גמיש' },
  { id: 'p5', name: 'בדיקת תקינות לייבל במכונת מיון וקלדנות', body: 'מרכז מיון', route: [IMPORT, 'מרכז מיון'] },
];

export const CUST_STEPS = ['c0', 'e1'];
export const CLOSE_GATE = 'g3';
export const BASE_US = [13, 30]; // ימי עבודה בצד שלנו לפי הבייסליין של מיפוי 3

export const ROLES = { manager: 'מנהל אינטגרציה', member: 'חבר צוות', viewer: 'צפייה בלבד' };

// ---- תכנון מקורי שמנהל המערכת שינה ----
// ברירת המחדל של כל שלב נשמרת בצד, וההתאמות (מטבלת ההגדרות) מוחלות מעליה. חל על כל הפרויקטים.
const DEFAULT_PLAN = Object.fromEntries(STEPS.filter((s) => s.side !== 'gate').map((s) => [s.id, { min: s.min, max: s.max }]));
export const defaultPlan = (id) => DEFAULT_PLAN[id];
export let planVersion = 0;
// בדיקת תקינות של התאמה אחת: מינימום 0 עד 120, מקסימום ריק (בלי מקסימום) או לא קטן מהמינימום.
export function validPlan(v) {
  if (!v || !Number.isInteger(v.min) || v.min < 0 || v.min > 120) return false;
  return v.max === null || (Number.isInteger(v.max) && v.max >= v.min && v.max <= 240);
}
export function applyPlan(overrides) {
  for (const s of STEPS) {
    if (s.side === 'gate') continue;
    const d = DEFAULT_PLAN[s.id], o = overrides && validPlan(overrides[s.id]) ? overrides[s.id] : d;
    s.min = o.min; s.max = o.max;
  }
  planVersion++;
}

const byId = new Map([...STEPS, ...PAR].map((s) => [s.id, s]));
export const def = (id) => byId.get(id);
export const isPar = (id) => PAR.some((p) => p.id === id);

// ---- מסלול הכדור ----
// אצל מי הכדור עכשיו: לפני ההתחלה אצל פותח השלב, בתהליך לפי מה שנרשם, ואם לא נרשם אז אצל התחנה השנייה במסלול.
export function holder(stepDef, state) {
  const r = stepDef.route || [stepDef.body];
  const status = state?.status || 'todo';
  if (status === 'todo') return r[0];
  if (status === 'done') return null;
  return state?.ball || r[1] || r[0];
}
// התחנה הבאה במסלול אחרי מי שמחזיק עכשיו בכדור. null: זו התחנה האחרונה, ומי שמחזיק סוגר את השלב.
export function nextHop(stepDef, state) {
  const r = stepDef.route || [stepDef.body];
  if ((state?.status || 'todo') !== 'doing') return r[1] || null;
  const h = holder(stepDef, state);
  const i = r.indexOf(h, 1);
  if (i < 0) return h === r[0] && r.length > 1 && !state?.ball ? r[1] : null;
  return r[i + 1] || null;
}
// מי פועל בפועל כשהכדור "אצל הלקוח": מנהל האינטגרציה, כי הלקוח אינו שחקן במערכת.
export const actor = (stepDef, state) => { const h = holder(stepDef, state); return h === CUSTOMER ? IMPORT : h; };

// מי רשאי לעדכן שלב. מנהל האינטגרציה רשאי תמיד.
// חבר צוות: שלב שהגוף שלו נמצא במסלול שלו, או שלב שהכדור שלו נמצא אצל הגוף שלו.
export function canEdit(user, stepDef, state) {
  if (!user || user.role === 'viewer') return false;
  if (user.role === 'manager') return true;
  if (stepDef.side === 'gate') return stepDef.body !== null && stepDef.body === user.body;
  if (holder(stepDef, state) === CUSTOMER) return false;
  return stepDef.body === user.body || (stepDef.route || []).includes(user.body) || (state && state.ball === user.body);
}
