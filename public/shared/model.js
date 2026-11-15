// מיפוי שלבים גרסה 2 (12.11.2026). מקור האמת: wiki-03-steps-mapping-v2.md
// short: שם קצר למפת הנתיב, שם המסלול כבר אומר מי הגוף.
// side: 'us' = הצד שלנו, 'cust' = צד לקוח (מעדכן: מנהל האינטגרציה), 'gate' = שער.

export const CUSTOMER = 'לקוח';

export const BODIES = [
  'צוות היבוא', 'סחר מקוון', 'שליחים', 'שרשרת אספקה', 'מיון נפחי', 'תבל',
  'רשום', 'פוקוס', 'דיגיטל', 'מרכז מיון', 'כספים', 'BI', 'אבטחת מידע', 'הנהלה',
];

export const PHASES = ['פתיחה', 'הקמה', 'טסט לקוח', 'בדיקות תפעוליות', 'סגירה'];

export const STEPS = [
  { id: 'a1', phase: 0, name: 'שליחת מסמכי API והנחיות ללקוח', short: 'מסמכי API ללקוח', body: 'צוות היבוא', side: 'us', min: 1, max: 1, deps: [] },
  { id: 'a2', phase: 0, name: 'חוזה שליחים', short: 'חוזה', body: 'שליחים', side: 'us', min: 2, max: 2, deps: [] },
  { id: 'a3', phase: 0, name: 'מבני ברקוד', short: 'מבני ברקוד', body: 'שרשרת אספקה', side: 'us', min: 2, max: 2, deps: [] },
  { id: 'b1', phase: 1, name: 'הקמה והגדרת לקוח', short: 'הקמת לקוח', body: 'סחר מקוון', side: 'us', min: 2, max: 4, deps: ['a1', 'a2', 'a3'] },
  { id: 'b2', phase: 1, name: 'הקמה במיון נפחי', short: 'הקמה', body: 'מיון נפחי', side: 'us', min: 1, max: 3, deps: ['b1'] },
  { id: 'b3', phase: 1, name: 'הקמה בתבל', short: 'הקמה', body: 'תבל', side: 'us', min: 1, max: 3, deps: ['b1'] },
  { id: 'b4', phase: 1, name: 'הקמה בשליחים', short: 'הקמה', body: 'שליחים', side: 'us', min: 1, max: 3, deps: ['b1'] },
  { id: 'b5', phase: 1, name: 'הקמה ברשום', short: 'הקמה', body: 'רשום', side: 'us', min: 1, max: 3, deps: ['b1'] },
  { id: 'b6', phase: 1, name: 'הקמה בפוקוס', short: 'הקמה', body: 'פוקוס', side: 'us', min: 1, max: 3, deps: ['b1'] },
  { id: 'g1', phase: 1, name: 'שער 1: כל המערכות הוקמו', short: 'שער 1', body: 'סחר מקוון', side: 'gate', deps: ['b2', 'b3', 'b4', 'b5', 'b6'] },
  { id: 'b7', phase: 1, name: 'שליחת סיסמאות טסט ללקוח', short: 'סיסמאות טסט', body: 'סחר מקוון', side: 'us', min: 0, max: 0, deps: ['g1'] },
  { id: 'c0', phase: 2, name: 'חיבור הלקוח לסביבת הטסט', short: 'חיבור לטסט', body: CUSTOMER, side: 'cust', min: 1, max: 10, deps: ['b7'], remind: [3, 7] },
  { id: 'c1', phase: 2, name: 'הלקוח יוצר פריטי טסט', short: 'פריטי טסט', body: CUSTOMER, side: 'cust', min: 2, max: 2, deps: ['c0'], remind: [2] },
  { id: 'c2', phase: 2, name: 'בדיקת מידע מקדים, כולל מיקודים', short: 'מידע מקדים', body: 'סחר מקוון', side: 'us', min: 1, max: 2, deps: ['c1'] },
  { id: 'd1', phase: 3, name: 'פוקוס (מכס): שחרור ואישור', short: 'שחרור ואישור', body: 'פוקוס', side: 'us', min: 1, max: 3, deps: ['c2'] },
  { id: 'd2', phase: 3, name: 'דיגיטל: שחרור ואישור', short: 'שחרור ואישור', body: 'דיגיטל', side: 'us', min: 1, max: 3, deps: ['c2'] },
  // מי מאשר את שער 2 עדיין לא ידוע. ברירת מחדל: מנהל האינטגרציה בלבד.
  { id: 'g2', phase: 3, name: 'שער 2: שחרור אושר', short: 'שער 2', body: null, side: 'gate', deps: ['d1', 'd2'] },
  { id: 'd3', phase: 3, name: 'מיון נפחי', short: 'בדיקה', body: 'מיון נפחי', side: 'us', min: 1, max: 2, deps: ['g2'] },
  { id: 'd4', phase: 3, name: 'רשום: סטטוסים', short: 'סטטוסים', body: 'רשום', side: 'us', min: 1, max: 2, deps: ['d3'] },
  { id: 'd5', phase: 3, name: 'שליחים: סטטוסים', short: 'סטטוסים', body: 'שליחים', side: 'us', min: 1, max: 2, deps: ['d3'] },
  { id: 'e1', phase: 4, name: 'משיכת סטטוסים', short: 'משיכת סטטוסים', body: CUSTOMER, side: 'cust', min: 1, max: null, deps: ['d4', 'd5'], remind: [3, 7] },
  { id: 'e2', phase: 4, name: 'שליחת סיסמאות בייצור', short: 'סיסמאות ייצור', body: 'סחר מקוון', side: 'us', min: 0, max: 2, deps: ['e1'] },
  { id: 'g3', phase: 4, name: 'שער 3: האינטגרציה נסגרה', short: 'שער 3: סגירה', body: 'סחר מקוון', side: 'gate', deps: ['e2'] },
];

// משימות מקבילות, לא חוסמות את הנתיב.
export const PAR = [
  { id: 'p1', name: 'אישור כתובות המייל של הלקוח', body: 'אבטחת מידע' },
  { id: 'p2', name: 'משא ומתן וחתימה על החוזה', body: 'צוות היבוא', tag: 'גמיש' },
  { id: 'p3', name: 'הקמת מק"ט מסירה', body: 'כספים', tag: 'חובה', required: true },
  { id: 'p4', name: 'הקמה ב־BI', body: 'BI', tag: 'גמיש' },
  { id: 'p5', name: 'בדיקת תקינות לייבל במכונת מיון וקלדנות', body: 'מרכז מיון' },
  { id: 'p6', name: 'בדיקות כספיות', body: 'כספים' },
];

export const CUST_STEPS = ['c0', 'c1', 'e1'];
export const CLOSE_GATE = 'g3';
export const BASE_US = [9, 20]; // ימי עבודה בצד שלנו לפי הבייסליין

export const ROLES = { manager: 'מנהל אינטגרציה', member: 'חבר צוות', viewer: 'צפייה בלבד' };

const byId = new Map([...STEPS, ...PAR].map((s) => [s.id, s]));
export const def = (id) => byId.get(id);
export const isPar = (id) => PAR.some((p) => p.id === id);

// מי רשאי לעדכן שלב. מנהל האינטגרציה רשאי תמיד.
// חבר צוות: רק שלבים של הגוף שלו, או שלב שהכדור שלו נמצא אצל הגוף שלו.
export function canEdit(user, stepDef, state) {
  if (!user || user.role === 'viewer') return false;
  if (user.role === 'manager') return true;
  if (stepDef.side === 'cust') return false;
  if (stepDef.side === 'gate') return stepDef.body !== null && stepDef.body === user.body;
  return stepDef.body === user.body || (state && state.ball === user.body);
}
