// אחסון בזיכרון: לבדיקות ולתצוגה המקומית של מצב קופיילוט. מממש את ממשק האחסון (core/store.js) במלואו.
// deny: טבלאות שהקריאה שלהן נדחית, כדי לבדוק משתמש בלי הרשאה לרשימת הלידים. onChange: נקרא אחרי כל כתיבה (שמירה ב-localStorage).
import { TABLES, STORE_TABLES, columns } from './schema.js';
import { storeError, keyObj } from './store.js';

export function memoryStore({ data, deny = () => false, onChange = () => {} } = {}) {
  const T = Object.fromEntries(STORE_TABLES.map((t) => [t, []]));
  const next = Object.fromEntries(STORE_TABLES.filter((t) => TABLES[t].auto).map((t) => [t, 1]));
  const norm = (table, row) => Object.fromEntries(columns(table).map((c) => [c, row[c] === undefined ? TABLES[table].cols[c].default ?? null : row[c]]));
  const match = (row, where) => Object.entries(where || {}).every(([c, v]) => (row[c] ?? null) === (v ?? null));
  const tbl = (t) => { if (!T[t]) throw storeError('bad_table', 'טבלה לא מוכרת: ' + t); return T[t]; };
  const find = (t, key) => { const k = keyObj(t, key); return tbl(t).find((r) => match(r, k)); };
  const read = (t) => { if (deny(t)) throw storeError('forbidden', 'אין הרשאת קריאה: ' + t); return tbl(t); };
  const copy = (r) => (r ? { ...r } : null);

  const ops = {
    insert(table, row) {
      const def = TABLES[table];
      row = { ...row };
      if (def.auto) { if (row.id == null) row.id = next[table]++; else next[table] = Math.max(next[table], row.id + 1); }
      if (find(table, Object.fromEntries(def.key.map((c) => [c, row[c]])))) throw storeError('exists', 'המפתח כבר קיים');
      tbl(table).push(norm(table, row));
      return def.auto ? row.id : def.key.length === 1 ? row[def.key[0]] : Object.fromEntries(def.key.map((c) => [c, row[c]]));
    },
    put(table, row) {
      const cur = find(table, Object.fromEntries(TABLES[table].key.map((c) => [c, row[c]])));
      if (cur) Object.assign(cur, Object.fromEntries(Object.entries(row).filter(([c]) => c in cur)));
      else ops.insert(table, row);
    },
    update(table, key, patch) {
      const cur = find(table, key);
      if (!cur) return false;
      for (const [c, v] of Object.entries(patch)) if (c in cur) cur[c] = v;
      return true;
    },
    remove(table, m) {
      const where = m !== null && typeof m === 'object' ? m : keyObj(table, m), list = tbl(table), keep = list.filter((r) => !match(r, where));
      const n = list.length - keep.length;
      T[table] = keep;
      return n;
    },
  };
  const write = (fn) => (...a) => { const r = fn(...a); onChange(); return r; };

  const store = {
    async init() {},
    async get(table, key) { read(table); return copy(find(table, key)); },
    async list(table, where) { return read(table).filter((r) => match(r, where)).map(copy); },
    insert: async (...a) => write(ops.insert)(...a),
    put: async (...a) => write(ops.put)(...a),
    update: async (...a) => write(ops.update)(...a),
    remove: async (...a) => write(ops.remove)(...a),
    // בזיכרון אין כשל באמצע, ולכן רצף הכתיבות הוא גם אטומי.
    async batch(list) {
      const out = list.map((o) => (o.op === 'insert' ? ops.insert(o.table, o.row) : o.op === 'put' ? ops.put(o.table, o.row) : o.op === 'update' ? ops.update(o.table, o.key, o.patch) : o.op === 'remove' ? ops.remove(o.table, o.match) : (() => { throw storeError('bad_op', 'פעולה לא מוכרת: ' + o.op); })()));
      onChange();
      return out;
    },
    // לא חלק מהממשק: גיבוי ושחזור של כל התוכן (localStorage, טעינת קובץ ייצוא).
    dump: () => ({ tables: Object.fromEntries(STORE_TABLES.map((t) => [t, T[t].map(copy)])), next: { ...next } }),
    load(d) {
      for (const t of STORE_TABLES) T[t] = [];
      for (const t of STORE_TABLES) for (const r of d?.tables?.[t] || []) ops.insert(t, r);
      Object.assign(next, d?.next || {});
    },
  };
  if (data) store.load(data);
  return store;
}

// תוכן הקבצים בזיכרון, מעל אותו אחסון: השורה בטבלה files והתוכן במפה. onChange: נקרא אחרי כל שינוי (שמירה בתצוגה המקומית).
export function memoryFiles(store, { bytes = new Map(), onChange = () => {} } = {}) {
  return {
    bytes,
    async create(row, data) {
      const id = await store.insert('files', row);
      bytes.set(id, new Uint8Array(data));
      onChange();
      return id;
    },
    async read(id) { return bytes.get(Number(id)) || null; },
    async remove(id) { await store.remove('files', Number(id)); bytes.delete(Number(id)); onChange(); },
  };
}
