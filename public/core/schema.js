// מודל הנתונים, במקום אחד. כל מתאם אחסון (D1, זיכרון, SharePoint) נבנה מכאן, וגם המסמך לקופיילוט (copilot/sharepoint-lists.md).
// סדר העמודות הוא הסדר הפיזי במסד הקיים: העמודות המקוריות ואחריהן העמודות שנוספו בגרסאות מאוחרות, לפי סדר ההוספה.
// הסדר חשוב: הוא קובע את סדר השדות ב-JSON שהשרת מחזיר, והמעבר לא אמור לשנות אותו.
//
// key: עמודות המפתח. auto: המפתח הוא מספר שהאחסון מקצה בהכנסה (ב-SharePoint: מזהה הפריט).
// type: text, int, blob. long: טקסט שעלול לעבור 255 תווים (ב-SharePoint: טקסט מרובה שורות). json: טקסט שמכיל JSON.
// read: מי רשאי לקרוא. 'all' כל משתמש רשום, 'pipeline' הנהלה, מכירות ומנהל האינטגרציה בלבד.
// write: מי כותב לטבלה דרך המערכת. 'all' כל משתמש רשום, 'manager' מנהל האינטגרציה, 'pipeline' מכירות ומנהל האינטגרציה.
// added: העמודה נוספה אחרי יצירת הטבלה המקורית (ALTER במסד קיים).
// library: הטבלה היא חלק מספריית המסמכים ולא רשימה רגילה.

const c = (type, more = {}) => ({ type, ...more });
const text = (more) => c('text', more), int = (more) => c('int', more);

export const TABLES = {
  users: {
    key: ['email'], read: 'all', write: 'all', note: 'משתמשים, הגוף והתפקיד שלהם, ובקשות הצטרפות שממתינות לאישור',
    cols: {
      email: text({ notNull: true }), name: text(), body: text({ notNull: true }), role: text({ notNull: true }), created_at: text({ notNull: true }),
      guide_done: int({ added: true }), pending: int({ added: true }), requested_by: text({ added: true }),
    },
  },
  projects: {
    key: ['id'], read: 'all', write: 'all', note: 'פרויקטי אינטגרציה. רק מנהל האינטגרציה פותח ומוחק, אבל הזנה בדיעבד של כל משתמש יכולה להקדים את תאריך הפתיחה',
    cols: { id: text({ notNull: true }), name: text({ notNull: true }), start: text({ notNull: true }), created_by: text(), created_at: text({ notNull: true }) },
  },
  steps: {
    key: ['project_id', 'step_id'], read: 'all', write: 'all', note: 'מצב של כל שלב בכל פרויקט',
    cols: {
      project_id: text({ notNull: true }), step_id: text({ notNull: true }), status: text(), start: text(), end: text(), ball: text(), exp: int(),
      approved_at: text(), approved_by: text(), updated_by: text(), updated_at: text(),
      still_at: text({ added: true }), plan_min: int({ added: true }), plan_max: int({ added: true }), plan_start: text({ added: true }),
    },
  },
  log: {
    key: ['id'], auto: true, read: 'all', write: 'all', note: 'יומן הפרויקט: כל פעולה והערה',
    cols: { id: int(), project_id: text({ notNull: true }), ref: text({ notNull: true }), d: text({ notNull: true }), t: text({ notNull: true, long: true }), kind: text(), by: text(), at: text({ notNull: true }) },
    indexes: [['log_project', ['project_id', 'id']]],
  },
  settings: {
    key: ['key'], read: 'all', write: 'manager', note: 'הגדרות משותפות: ימי חג (holidays) ותכנון מקורי (plan)',
    cols: { key: text({ notNull: true }), value: text({ notNull: true, long: true, json: true }) },
  },
  files: {
    key: ['id'], auto: true, read: 'all', write: 'all', library: true, note: 'קבצים מצורפים לשלבים, וספריית המסמכים הכללית (project_id = _library)',
    cols: {
      id: int(), project_id: text({ notNull: true }), step_id: text({ notNull: true }), name: text({ notNull: true }), size: int({ notNull: true }), by: text(), at: text({ notNull: true }),
      return_body: text({ added: true }), reply_to: int({ added: true }),
    },
    indexes: [['files_project', ['project_id']]],
  },
  // תוכן הקבצים ב-D1: מפוצל לחלקים, כי שורה ב-D1 מוגבלת ל-2MB. פרט מימוש של מתאם הקבצים של D1, לא חלק ממשק האחסון.
  file_chunks: {
    key: ['file_id', 'seq'], read: 'all', write: 'all', library: true, internal: true, note: 'תוכן הקבצים (D1 בלבד)',
    cols: { file_id: int({ notNull: true }), seq: int({ notNull: true }), data: c('blob', { notNull: true }) },
  },
  // היסטוריה לביטול פעולה: המצב של השלב לפני כל שינוי. grp מקבץ שינויים שנעשו יחד (הזנה בדיעבד).
  history: {
    key: ['id'], auto: true, read: 'all', write: 'all', note: 'היסטוריה לביטול פעולה',
    cols: {
      id: int(), project_id: text({ notNull: true }), step_id: text({ notNull: true }), grp: text({ notNull: true }), prev: text({ long: true, json: true }), after_at: text({ notNull: true }),
      label: text({ long: true }), email: text({ notNull: true }), undone: int({ default: 0 }),
    },
    indexes: [['history_user', ['project_id', 'email', 'id']]],
  },
  feedback: {
    key: ['id'], auto: true, read: 'all', write: 'all', note: 'משוב מהמשתמשים',
    cols: { id: int(), email: text(), name: text(), body: text(), tab: text(), text: text({ notNull: true, long: true }), at: text({ notNull: true }), done: int({ default: 0 }) },
  },
  // ליד ונתונים מסחריים של לקוח. project_id ריק: ליד שעוד לא הפך לאינטגרציה. state: 'lead' או 'dropped' (ירד מהפרק).
  leads: {
    key: ['id'], read: 'pipeline', write: 'pipeline', note: 'לקוחות: נפח, הכנסה ואבני דרך. רשימה מוגבלת',
    cols: {
      id: text({ notNull: true }), name: text({ notNull: true }), project_id: text(), state: text({ notNull: true }), vol_now: int(), vol_min: int(), vol_max: int(), mix: text(), revenue: int(),
      go_live: text(), court: text(), next_step: text({ long: true }), notes: text({ long: true }), commercial: text(), contract: text(), live_at: text(),
      created_by: text(), created_at: text({ notNull: true }), updated_by: text(), updated_at: text(),
      ms: text({ added: true, long: true, json: true }), vol_text: text({ added: true, long: true }), volm_min: int({ added: true }), volm_max: int({ added: true }),
      waiting_on: text({ added: true }), need: text({ added: true, long: true }), mgmt_notes: text({ added: true, long: true }),
      // vol_now: נפח יומי היום (אצל לקוח פעיל) או נפח הפתיחה שנמסר. vol_conf: רמת הודאות של ההערכה. vol_horizon: מתי צפוי היעד.
      vol_conf: text({ added: true }), vol_horizon: text({ added: true }),
    },
  },
  // תבנית מייל מוכנה לשלב: נושא ונוסח. file_ids נשאר תמיד רשימה ריקה (צירוף קבצים הוסר).
  templates: {
    key: ['step_id'], read: 'all', write: 'manager', note: 'תבניות מייל לשלבים',
    cols: { step_id: text({ notNull: true }), subject: text({ notNull: true }), body: text({ notNull: true, long: true }), file_ids: text({ notNull: true, json: true }), by: text(), at: text({ notNull: true }) },
  },
};

export const columns = (table) => Object.keys(TABLES[table].cols);
export const keyOf = (table) => TABLES[table].key;
// הטבלאות שממשק האחסון מטפל בהן. file_chunks שייכת למתאם הקבצים של D1.
export const STORE_TABLES = Object.keys(TABLES).filter((t) => !TABLES[t].internal);
