// תצוגה מקומית של מצב קופיילוט: כל הנתונים בזיכרון הדפדפן, ונשמרים ב-localStorage כך שרענון הדף לא מוחק אותם.
// אפשר לטעון קובץ ייצוא של המערכת החיה ("ייצוא כל הנתונים") כנקודת התחלה. לא נשלח שום דבר החוצה.
import { memoryStore, memoryFiles } from '../core/memory-store.js';
import { SYSADMIN } from '../shared/model.js';

const KEY = 'it.preview.data', FKEY = 'it.preview.files';
const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function previewBackend() {
  const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
  // localStorage מוגבל לכמה מגה: קובץ גדול נשמר רק עד רענון הדף, וזה מספיק לתצוגה.
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { console.warn('התצוגה המקומית לא הצליחה לשמור', e); } };
  const store = memoryStore({ data: read(KEY), onChange: () => write(KEY, store.dump()) });
  const bytes = new Map(Object.entries(read(FKEY) || {}).map(([id, s]) => [Number(id), unb64(s)]));
  const files = memoryFiles(store, { bytes, onChange: () => write(FKEY, Object.fromEntries([...bytes].map(([id, u8]) => [id, b64(u8)]))) });
  return {
    store, files,
    users: () => store.dump().tables.users,
    // קובץ ייצוא: { exported_at, tables: { projects: [...], ... } }. מנהל המערכת לא עובר (במצב קופיילוט אין כזה). תוכן הקבצים לא נמצא בייצוא.
    loadExport(json) {
      const t = json?.tables;
      if (!t || !Array.isArray(t.projects)) throw new Error('הקובץ אינו קובץ ייצוא של המערכת');
      store.load({ tables: { ...t, users: (t.users || []).filter((u) => u.body !== SYSADMIN) } });
      bytes.clear();
      write(KEY, store.dump()); write(FKEY, {});
    },
    reset() { localStorage.removeItem(KEY); localStorage.removeItem(FKEY); store.load({}); bytes.clear(); },
  };
}
