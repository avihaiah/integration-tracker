// בדיקת התאמה לממשק האחסון (public/core/store.js) ולממשק הקבצים. אותה בדיקה רצה על כל מימוש:
// זיכרון ו-D1 כאן (npm test), ו-SharePoint אצל קופיילוט. בלי תלות ב-Node: אפשר להריץ אותה גם בדפדפן.
//
//   await storeContract(makeStore, { log, deny })
//     makeStore: פונקציה (אסינכרונית או לא) שמחזירה אחסון חדש וריק. ב-SharePoint: רשימות בדיקה ריקות, לא רשימות הייצור.
//     deny: אופציונלי. פונקציה שמחזירה אחסון שבו קריאת הטבלה leads נדחית, כדי לבדוק את שגיאת ההרשאה.
//     log: אופציונלי. מקבל שורה לכל בדיקה שעברה.
//   await filesContract(makeBoth)   makeBoth מחזיר { store, files } חדשים.
// כל כישלון נזרק כשגיאה עם תיאור הבדיקה. מחזיר את מספר הבדיקות שעברו.
import { METHODS } from '../public/core/store.js';
import { TABLES, columns } from '../public/core/schema.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function check(cond, what, got) { if (!cond) throw new Error(`בדיקת אחסון נכשלה: ${what}${got !== undefined ? ` (התקבל: ${JSON.stringify(got)})` : ''}`); }
async function throwsCode(fn, code, what) {
  try { await fn(); } catch (e) { check(e?.code === code, what + `: קוד השגיאה צריך להיות '${code}'`, e?.code ?? String(e)); return; }
  check(false, what + ': הייתה צריכה להיזרק שגיאה');
}

export async function storeContract(makeStore, { log = () => {}, deny } = {}) {
  let n = 0;
  const ok = (what) => { n++; log('✓ ' + what); };
  const s = await makeStore();
  for (const m of METHODS) check(typeof s[m] === 'function', `קיימת הפעולה ${m}`);
  ok('כל שמונה הפעולות קיימות');
  await s.init();
  await s.init();
  ok('init רץ פעמיים בלי שגיאה');

  // מספור אוטומטי
  const id1 = await s.insert('log', { project_id: 'p1', ref: 'a1', d: '2026-10-01', t: 'ראשון', kind: 'note', by: 'דנה', at: '2026-10-01T08:00:00.000Z' });
  const id2 = await s.insert('log', { project_id: 'p1', ref: 'a2', d: '2026-10-02', t: 'שני', kind: null, by: 'דנה', at: '2026-10-02T08:00:00.000Z' });
  const id3 = await s.insert('log', { project_id: 'p2', ref: 'projlog', d: '2026-10-03', t: 'שלישי', by: 'רון', at: '2026-10-03T08:00:00.000Z' });
  check(Number.isInteger(id1) && id2 > id1 && id3 > id2, 'insert בטבלה עם מספור אוטומטי מחזיר מזהה שלם ועולה', [id1, id2, id3]);
  ok('מספור אוטומטי: מזהה שלם ועולה');
  const r1 = await s.get('log', id1);
  check(same(Object.keys(r1 || {}), columns('log')), 'get מחזיר את כל העמודות לפי הסדר בסכמה', r1 && Object.keys(r1));
  check(r1.id === id1 && r1.t === 'ראשון' && r1.kind === 'note' && r1.project_id === 'p1', 'get מחזיר את הערכים שנשמרו', r1);
  const r3 = await s.get('log', id3);
  check(r3.kind === null, 'עמודה שלא נשלחה חוזרת כ-null', r3.kind);
  check((await s.get('log', 999999)) === null, 'get של מזהה שלא קיים מחזיר null');
  ok('get לפי מזהה');
  check((await s.remove('log', id3)) === 1, 'remove לפי מזהה מחזיר 1');
  const id4 = await s.insert('log', { project_id: 'p2', ref: 'projlog', d: '2026-10-04', t: 'רביעי', by: 'רון', at: '2026-10-04T08:00:00.000Z' });
  check(id4 > id3, 'מזהה שנמחק לא חוזר לשימוש', [id3, id4]);
  ok('מזהה לא חוזר לשימוש אחרי מחיקה');

  // ברירות מחדל
  const h = await s.insert('history', { project_id: 'p1', step_id: 'a1', grp: 'g', prev: null, after_at: 'x', label: 'l', email: 'a@b.c' });
  check((await s.get('history', h)).undone === 0, 'history.undone מקבל 0 כברירת מחדל');
  const fb = await s.insert('feedback', { email: 'a@b.c', text: 'משוב', at: 'x' });
  check((await s.get('feedback', fb)).done === 0, 'feedback.done מקבל 0 כברירת מחדל');
  ok('ברירות מחדל של עמודות');

  // מפתח טקסט
  const k = await s.insert('projects', { id: 'pA', name: 'פרויקט "א"', start: '2026-10-01', created_by: 'דנה', created_at: '2026-10-01T08:00:00.000Z' });
  check(k === 'pA', 'insert במפתח טקסט מחזיר את המפתח', k);
  await throwsCode(() => s.insert('projects', { id: 'pA', name: 'כפול', start: '2026-10-01', created_at: 'x' }), 'exists', 'מפתח כפול');
  check((await s.get('projects', 'pA')).name === 'פרויקט "א"', 'הכנסה כפולה לא שינתה את השורה הקיימת');
  ok('מפתח טקסט ייחודי');

  // מפתח מורכב
  await s.insert('steps', { project_id: 'pA', step_id: 'a1', status: 'doing', start: '2026-10-01', exp: 0 });
  await s.insert('steps', { project_id: 'pA', step_id: 'a2', status: 'done' });
  await s.insert('steps', { project_id: 'pB', step_id: 'a1', status: null });
  await throwsCode(() => s.insert('steps', { project_id: 'pA', step_id: 'a1' }), 'exists', 'מפתח מורכב כפול');
  const st = await s.get('steps', { project_id: 'pA', step_id: 'a1' });
  check(st && st.status === 'doing' && st.exp === 0, 'get במפתח מורכב, ו-0 נשמר כ-0 ולא כריק', st);
  check((await s.get('steps', { project_id: 'pA', step_id: 'zz' })) === null, 'get במפתח מורכב שלא קיים מחזיר null');
  ok('מפתח מורכב');

  // list
  const all = await s.list('steps');
  check(same(all.map((x) => x.project_id + x.step_id), ['pAa1', 'pAa2', 'pBa1']), 'list בלי סינון: כל השורות לפי סדר ההכנסה', all.map((x) => x.project_id + x.step_id));
  check(same((await s.list('steps', { project_id: 'pA' })).map((x) => x.step_id), ['a1', 'a2']), 'list עם סינון שוויון');
  check(same((await s.list('steps', { project_id: 'pA', status: 'done' })).map((x) => x.step_id), ['a2']), 'list עם שני תנאים');
  check(same((await s.list('steps', { status: null })).map((x) => x.project_id), ['pB']), 'list עם null מוצא שורות ריקות');
  check((await s.list('steps', { project_id: 'none' })).length === 0, 'list בלי התאמות מחזיר רשימה ריקה');
  check(same((await s.list('log', { project_id: 'p1' })).map((x) => x.id), [id1, id2]), 'list בטבלה עם מספור אוטומטי: מזהה עולה');
  check(same((await s.list('history', { undone: 0 })).map((x) => x.id), [h]), 'list עם סינון על מספר');
  ok('list וסינון שוויון');

  // put
  await s.put('settings', { key: 'holidays', value: '["2026-10-05"]' });
  await s.put('settings', { key: 'holidays', value: '["2026-10-06"]' });
  check(same(await s.list('settings'), [{ key: 'holidays', value: '["2026-10-06"]' }]), 'put מכניס ואחר כך מעדכן, בלי שורה כפולה', await s.list('settings'));
  await s.put('steps', { project_id: 'pA', step_id: 'a1', status: 'done' });
  const st2 = await s.get('steps', { project_id: 'pA', step_id: 'a1' });
  check(st2.status === 'done' && st2.start === '2026-10-01', 'put על שורה קיימת משנה רק את העמודות שנשלחו', st2);
  ok('put');

  // update
  check((await s.update('projects', 'pA', { start: '2026-09-01' })) === true, 'update מחזיר true');
  const p = await s.get('projects', 'pA');
  check(p.start === '2026-09-01' && p.name === 'פרויקט "א"', 'update משנה רק את מה שנשלח', p);
  check((await s.update('projects', 'nope', { start: 'x' })) === false, 'update של שורה שלא קיימת מחזיר false');
  check((await s.update('steps', { project_id: 'pB', step_id: 'a1' }, { ball: 'שליחים' })) === true, 'update במפתח מורכב');
  check((await s.get('steps', { project_id: 'pB', step_id: 'a1' })).ball === 'שליחים', 'update במפתח מורכב נשמר');
  check((await s.update('history', h, { undone: 1 })) && (await s.get('history', h)).undone === 1, 'update של מספר');
  check((await s.update('projects', 'pA', { created_by: null })) && (await s.get('projects', 'pA')).created_by === null, 'update לריק');
  ok('update');

  // remove
  check((await s.remove('steps', { project_id: 'pA' })) === 2, 'remove לפי סינון מחזיר את מספר השורות');
  check((await s.list('steps')).length === 1, 'remove לפי סינון מחק רק את המתאימות');
  check((await s.remove('steps', { project_id: 'pB', step_id: 'a1' })) === 1, 'remove לפי מפתח מורכב');
  check((await s.remove('projects', 'nope')) === 0, 'remove של שורה שלא קיימת מחזיר 0');
  ok('remove');

  // batch
  const res = await s.batch([
    { op: 'insert', table: 'projects', row: { id: 'pC', name: 'ג', start: '2026-10-01', created_at: 'x' } },
    { op: 'update', table: 'projects', key: 'pC', patch: { name: 'ג מעודכן' } },
    { op: 'put', table: 'steps', row: { project_id: 'pC', step_id: 'a1', status: 'doing' } },
    { op: 'insert', table: 'log', row: { project_id: 'pC', ref: 'projlog', d: 'x', t: 'נפתח', at: 'x' } },
    { op: 'remove', table: 'log', match: { project_id: 'p2' } },
  ]);
  check(Array.isArray(res) && res.length === 5, 'batch מחזיר תוצאה לכל פעולה', res);
  check(res[0] === 'pC' && res[1] === true && Number.isInteger(res[3]) && res[3] > id4 && res[4] === 1, 'תוצאות batch: מפתח, true, מזהה חדש, מספר נמחקים', res);
  check((await s.get('projects', 'pC')).name === 'ג מעודכן', 'batch מבצע לפי הסדר: עדכון אחרי הכנסה באותה קבוצה');
  check((await s.get('steps', { project_id: 'pC', step_id: 'a1' })).status === 'doing', 'put בתוך batch');
  check((await s.list('log', { project_id: 'p2' })).length === 0, 'remove בתוך batch');
  check(same(await s.batch([]), []), 'batch ריק');
  ok('batch');

  // טקסט ארוך, עברית, JSON
  const long = 'א'.repeat(1500) + ' "ציטוט" \'גרש\' \\ / ' + 'ב'.repeat(1500);
  const json = JSON.stringify([{ status: 'done', notes: 'שורה\nחדשה', updated: '2026-10-01' }, { status: 'todo' }, {}, { n: 1.5 }]);
  await s.insert('leads', { id: 'lA', name: 'לקוח', state: 'lead', created_at: 'x', ms: json, mgmt_notes: long, revenue: 120000000, volm_min: 0 });
  const l = await s.get('leads', 'lA');
  check(l.ms === json && l.mgmt_notes === long, 'טקסט ארוך (3000 תווים) ו-JSON נשמרים בדיוק', [l.ms?.length, l.mgmt_notes?.length]);
  check(l.revenue === 120000000 && l.volm_min === 0 && l.project_id === null, 'מספרים גדולים, 0 וריק נשמרים כמו שהם', l);
  check(same(Object.keys(l), columns('leads')), 'כל עמודות הלידים לפי הסדר', Object.keys(l));
  ok('טקסט ארוך, עברית ו-JSON');

  // העתקים
  const a = await s.get('projects', 'pC');
  a.name = 'שונה בזיכרון';
  check((await s.get('projects', 'pC')).name === 'ג מעודכן', 'שינוי באובייקט שהוחזר לא משנה את האחסון');
  ok('שורות מוחזרות כהעתקים');

  // משתמשים: מפתח מייל
  await s.insert('users', { email: 'a@b.c', name: null, body: 'שליחים', role: 'member', created_at: 'x', pending: 1 });
  check((await s.get('users', 'a@b.c')).pending === 1 && (await s.get('users', 'a@b.c')).guide_done === null, 'משתמש לפי מייל');
  ok('טבלת משתמשים');

  // דחיית קריאה
  if (deny) {
    const d = await deny();
    await throwsCode(() => d.list('leads'), 'forbidden', 'קריאה חסומה של leads (list)');
    await throwsCode(() => d.get('leads', 'lA'), 'forbidden', 'קריאה חסומה של leads (get)');
    check(Array.isArray(await d.list('projects')), 'טבלאות אחרות נקראות כרגיל');
    ok("קריאה חסומה נזרקת עם code 'forbidden'");
  }
  for (const t of Object.keys(TABLES)) if (!TABLES[t].internal) await s.list(t).catch((e) => check(false, `list של ${t}`, String(e)));
  ok('כל הטבלאות נקראות');
  return n;
}

export async function filesContract(makeBoth, { log = () => {} } = {}) {
  let n = 0;
  const ok = (what) => { n++; log('✓ ' + what); };
  const { store, files } = await makeBoth();
  await store.init();
  for (const m of ['create', 'read', 'remove']) check(typeof files[m] === 'function', `קיימת הפעולה files.${m}`);
  const small = new Uint8Array([0, 1, 2, 250, 255]);
  const row = { project_id: 'pA', step_id: 'a2', name: 'טופס.xlsx', size: small.byteLength, by: 'דנה', at: '2026-10-01T08:00:00.000Z', return_body: 'שליחים', reply_to: null };
  const id = await files.create(row, small);
  check(Number.isInteger(id), 'create מחזיר מזהה שלם', id);
  const f = await store.get('files', id);
  check(f && f.name === 'טופס.xlsx' && f.size === 5 && f.return_body === 'שליחים' && f.reply_to === null, 'שורת הקובץ נקראת דרך האחסון', f);
  check(same([...(await files.read(id))], [...small]), 'read מחזיר את אותו תוכן');
  ok('קובץ קטן: שמירה וקריאה');
  const big = new Uint8Array(2.5 * 1024 * 1024).map((_, i) => (i * 7) % 256);
  const id2 = await files.create({ ...row, name: 'גדול.pdf', size: big.byteLength, return_body: null, reply_to: id }, big);
  const back = await files.read(id2);
  check(back && back.byteLength === big.byteLength && back.every((x, i) => x === big[i]), 'קובץ של 2.5MB חוזר בדיוק', back?.byteLength);
  check((await store.list('files', { reply_to: id })).map((x) => x.id)[0] === id2, 'קובץ במענה נמצא לפי reply_to');
  ok('קובץ גדול: שמירה וקריאה');
  await files.remove(id);
  check((await store.get('files', id)) === null && (await files.read(id)) === null, 'remove מוחק את השורה ואת התוכן');
  check((await files.read(id2)) !== null, 'remove לא נוגע בקבצים אחרים');
  check((await files.read(987654)) === null, 'read של קובץ שלא קיים מחזיר null');
  ok('מחיקת קובץ');
  return n;
}
