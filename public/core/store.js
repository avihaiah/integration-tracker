// ממשק האחסון. הלוגיקה (core/api.js) מדברת רק איתו, בלי SQL ובלי ידיעה איפה הנתונים יושבים.
// מימושים: D1 (src/store-d1.js), זיכרון (core/memory-store.js), SharePoint (adapters/sharepoint-store.js).
// בדיקת התאמה לכל מימוש: test/store-contract.js.
//
//   init()                     יצירת טבלאות ועמודות חסרות, אם צריך. מותר שלא יעשה כלום.
//   get(table, key)            שורה אחת לפי מפתח, או null. key: ערך אחד, או אובייקט { עמודה: ערך } למפתח מורכב.
//   list(table, where)         כל השורות שכל העמודות ב-where שוות בהן לערך שניתן (null תואם לריק). בלי where: כל הטבלה.
//                              הסדר: סדר ההכנסה (בטבלאות עם מספור אוטומטי: מזהה עולה). אין מיון, צירוף או סיכום: את זה עושה הלוגיקה.
//   insert(table, row)         שורה חדשה. בטבלה עם מספור אוטומטי בלי id, ומחזיר את המזהה החדש. מפתח שכבר קיים: שגיאה עם code 'exists'.
//   put(table, row)            הכנסה, ואם המפתח כבר קיים: עדכון של העמודות שבשורה (ורק שלהן).
//   update(table, key, patch)  עדכון העמודות שב-patch בשורה אחת. מחזיר false אם השורה לא קיימת.
//   remove(table, match)       מחיקה לפי מפתח (ערך אחד) או לפי אובייקט שוויון. מחזיר כמה שורות נמחקו.
//   batch(ops)                 כמה כתיבות כיחידה אחת, לפי הסדר: { op: 'insert'|'put'|'update'|'remove', table, row | key+patch | match }.
//                              ב-D1 אטומי. ב-SharePoint אין טרנזקציות, והכתיבות רצות אחת אחרי השנייה. לכן הלוגיקה מסדרת אותן
//                              כך שהפסקה באמצע תשאיר מצב שהממשק יודע להציג ולתקן (ראו הערות "סדר הכתיבות" ב-core/api.js).
//
// קריאה שנדחתה בגלל הרשאות (רשימת הלידים ב-SharePoint, למשתמש שאינו מורשה) נזרקת כשגיאה עם code 'forbidden'.
// שורות מוחזרות כאובייקטים פשוטים, עם כל העמודות של הטבלה (ריק = null), לפי הסדר שב-core/schema.js.
//
// ממשק הקבצים (תוכן הקבצים המצורפים):
//   create(row, bytes)  שומר את שורת הקובץ (בלי id) ואת התוכן כיחידה אחת, ומחזיר את המזהה החדש.
//                       אם שמירת התוכן נכשלה, גם השורה לא נשארת.
//   read(id)            התוכן כ-Uint8Array, או null אם אין.
//   remove(id)          מחיקת השורה והתוכן.
// קריאת הפרטים של קבצים (שם, גודל, מי צירף) נעשית דרך ממשק האחסון, בטבלה files.

import { TABLES } from './schema.js';

export const METHODS = ['init', 'get', 'list', 'insert', 'put', 'update', 'remove', 'batch'];

export const storeError = (code, message) => Object.assign(new Error(message || code), { code });
export const isForbidden = (e) => e?.code === 'forbidden';

// מפתח כאובייקט, משני צורות הקריאה.
export function keyObj(table, key) {
  const k = TABLES[table].key;
  if (key !== null && typeof key === 'object') return Object.fromEntries(k.map((c) => [c, key[c]]));
  if (k.length !== 1) throw storeError('bad_key', `${table}: מפתח מורכב דורש אובייקט`);
  return { [k[0]]: key };
}
export const keyString = (table, row) => TABLES[table].key.map((c) => String(row[c])).join('|');

// עטיפה שמונעת קריאה כפולה של אותה טבלה. כל טבלה נקראת פעם אחת במלואה, והשאר נענה מהזיכרון.
// כתיבה לטבלה מוחקת את העותק שלה. reset() מתחיל מחדש, למשל ברענון. בשימוש בדפדפן, כשכל קריאה עולה כסף.
export function cachedStore(store) {
  const cache = new Map();
  const load = (table) => {
    if (!cache.has(table)) cache.set(table, store.list(table).then((rows) => ({ rows }), (e) => { if (isForbidden(e)) return { e }; cache.delete(table); throw e; }));
    return cache.get(table).then((x) => { if (x.e) throw x.e; return x.rows; });
  };
  const match = (row, where) => Object.entries(where || {}).every(([c, v]) => (row[c] ?? null) === (v ?? null));
  const clone = (r) => ({ ...r });
  const drop = (t) => cache.delete(t);
  return {
    reset() { cache.clear(); },
    // כתיבה שעקפה את העטיפה (למשל ממשק הקבצים, שכותב לטבלה files ישירות).
    forget: (table) => drop(table),
    init: () => store.init(),
    async get(table, key) { const k = keyObj(table, key); const r = (await load(table)).find((x) => match(x, k)); return r ? clone(r) : null; },
    async list(table, where) { return (await load(table)).filter((x) => match(x, where)).map(clone); },
    async insert(table, row) { drop(table); return store.insert(table, row); },
    async put(table, row) { drop(table); return store.put(table, row); },
    async update(table, key, patch) { drop(table); return store.update(table, key, patch); },
    async remove(table, m) { drop(table); return store.remove(table, m); },
    async batch(ops) { for (const o of ops) drop(o.table); return store.batch(ops); },
  };
}
