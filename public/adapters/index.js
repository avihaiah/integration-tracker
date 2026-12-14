// מצב קופיילוט: כאן נבחרים האחסון והזהות, במקום אחד, ומכאן app.js מקבל את כל הגישה לנתונים.
// ההחלפה מתצוגה מקומית ל-SharePoint היא שינוי של COPILOT.store ב-config.js. שום דבר אחר לא משתנה.
//
// createBackend(root) מחזיר:
//   call(method, path, body)   כמו fetch אל /api בשרת: מחזיר את ה-JSON, או זורק שגיאה עם הודעה בעברית ו-status.
//   upload(path, headers, file) העלאת קובץ, עם אותן כותרות שהממשק שולח לשרת. מחזיר { ok, json() } כמו תשובת fetch.
//   download(id)               הורדת קובץ מצורף לדיסק של המשתמש.
//   refresh()                  הנתונים הבאים ייקראו מחדש מהאחסון (רענון).
import { COPILOT } from '../config.js';
import { createApi } from '../core/api.js';
import { cachedStore } from '../core/store.js';
import { previewBackend } from './preview-store.js';
import { pickPreviewUser } from './preview-identity.js';
import { sharepointStore } from './sharepoint-store.js';
import { sharepointFiles } from './sharepoint-files.js';
import { signedInUser } from './identity.js';

export async function createBackend(root) {
  let base, rawFiles, who;
  if (COPILOT.store === 'sharepoint') {
    base = sharepointStore();
    rawFiles = sharepointFiles(base);
    who = await signedInUser();
  } else {
    const pv = previewBackend();
    base = pv.store; rawFiles = pv.files;
    who = await pickPreviewUser(root, pv, COPILOT);
  }
  await base.init();
  // כל קריאה לאחסון עולה כסף: כל טבלה נקראת פעם אחת לכל רענון, והשאר נענה מהזיכרון.
  const store = cachedStore(base);
  // ממשק הקבצים כותב לטבלה files בלי לעבור דרך המטמון, ולכן מודיעים לו.
  const around = (fn) => async (...a) => { store.forget('files'); try { return await fn(...a); } finally { store.forget('files'); } };
  const files = { create: around(rawFiles.create), read: rawFiles.read, remove: around(rawFiles.remove) };
  const api = createApi({ store, files, config: { mode: 'copilot', managerEmail: COPILOT.managerEmail } });
  const email = String(who.email || '').trim().toLowerCase(), name = who.name || null;

  async function run(req) {
    // כתיבה תמיד נבדקת מול נתונים טריים, לא מול מה שנקרא ברענון הקודם.
    if (req.method !== 'GET') store.reset();
    try { return await api.handle({ email, name, ...req }); } catch (e) { console.error(e); return { status: 500, body: { error: 'שגיאת שרת' } }; }
  }
  // כמו מעבר דרך הרשת: הגוף והתשובה הם העתקים, ולא אובייקטים משותפים עם הלוגיקה.
  const copy = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

  return {
    email, name,
    async call(method, path, body) {
      const r = await run({ method, path, body: method === 'GET' || method === 'DELETE' ? {} : copy(body) ?? {} });
      if (r.status >= 400) throw Object.assign(new Error(r.body?.error || 'שגיאה'), { status: r.status });
      return copy(r.body);
    },
    async upload(path, headers, file) {
      const h = (k) => headers[k] ?? null;
      const r = await run({ method: 'POST', path: path.replace(/^\/api/, ''), upload: { fileName: h('X-File-Name'), replyTo: h('X-Reply-To'), returnBody: h('X-Return-Body'), bytes: new Uint8Array(await file.arrayBuffer()) } });
      return { ok: r.status < 400, status: r.status, json: async () => copy(r.body) };
    },
    async download(id) {
      const r = await run({ method: 'GET', path: '/files/' + id });
      if (!r.file) throw Object.assign(new Error(r.body?.error || 'שגיאה'), { status: r.status });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([r.file.bytes], { type: 'application/octet-stream' }));
      a.download = r.file.name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    },
    refresh() { store.reset(); },
  };
}
