// מימוש ממשק האחסון (public/core/store.js) מעל D1. כל ה-SQL של המערכת נמצא כאן, ונבנה מ-core/schema.js.
import { TABLES, columns } from '../public/core/schema.js';
import { storeError, keyObj } from '../public/core/store.js';

const q = (s) => `"${s}"`;
const SQL_TYPE = { text: 'TEXT', int: 'INTEGER', blob: 'BLOB' };
const val = (v) => (v === undefined ? null : v);

// יצירת הטבלאות כפי שהיו במסד המקורי: העמודות המקוריות ב-CREATE, והעמודות שנוספו מאוחר יותר ב-ALTER.
// במסד קיים CREATE לא עושה כלום, וה-ALTER מוסיף רק מה שחסר. שורות קיימות לא נוגעים בהן.
function createSql(table) {
  const t = TABLES[table], single = t.key.length === 1;
  const cols = Object.entries(t.cols).filter(([, c]) => !c.added).map(([name, c]) => {
    if (t.auto && name === 'id') return `${q(name)} INTEGER PRIMARY KEY AUTOINCREMENT`;
    if (single && name === t.key[0]) return `${q(name)} ${SQL_TYPE[c.type]} PRIMARY KEY`;
    return `${q(name)} ${SQL_TYPE[c.type]}${c.notNull ? ' NOT NULL' : ''}${c.default !== undefined ? ' DEFAULT ' + c.default : ''}`;
  });
  if (!single) cols.push(`PRIMARY KEY (${t.key.map(q).join(', ')})`);
  return `CREATE TABLE IF NOT EXISTS ${q(table)} (${cols.join(', ')})`;
}
const alterSql = (table) => Object.entries(TABLES[table].cols).filter(([, c]) => c.added)
  .map(([name, c]) => `ALTER TABLE ${q(table)} ADD COLUMN ${q(name)} ${SQL_TYPE[c.type]}${c.default !== undefined ? ' DEFAULT ' + c.default : ''}`);
const indexSql = (table) => (TABLES[table].indexes || []).map(([n, cols]) => `CREATE INDEX IF NOT EXISTS ${q(n)} ON ${q(table)} (${cols.map(q).join(', ')})`);

function where(table, m) {
  const w = m !== null && typeof m === 'object' ? m : keyObj(table, m);
  const ks = Object.keys(w);
  // IS ולא =: השוואה שעובדת גם עם ריק (null).
  return { sql: ks.length ? ' WHERE ' + ks.map((k) => `${q(k)} IS ?`).join(' AND ') : '', args: ks.map((k) => val(w[k])) };
}
const known = (table, row) => Object.keys(row).filter((c) => c in TABLES[table].cols && row[c] !== undefined);
const mapErr = (e) => (/UNIQUE constraint failed|PRIMARY KEY/i.test(String(e?.message || e)) ? storeError('exists', 'המפתח כבר קיים') : e);

export function d1Store(db) {
  const stmt = {
    insert(table, row) {
      const cols = known(table, row);
      return db.prepare(`INSERT INTO ${q(table)} (${cols.map(q).join(', ')}) VALUES (${cols.map(() => '?').join(',')})`).bind(...cols.map((c) => val(row[c])));
    },
    put(table, row) {
      const cols = known(table, row), keys = TABLES[table].key, rest = cols.filter((c) => !keys.includes(c));
      return db.prepare(`INSERT INTO ${q(table)} (${cols.map(q).join(', ')}) VALUES (${cols.map(() => '?').join(',')}) ON CONFLICT (${keys.map(q).join(', ')}) DO ${rest.length ? 'UPDATE SET ' + rest.map((c) => `${q(c)} = excluded.${q(c)}`).join(', ') : 'NOTHING'}`)
        .bind(...cols.map((c) => val(row[c])));
    },
    update(table, key, patch) {
      const cols = known(table, patch), w = where(table, keyObj(table, key));
      return db.prepare(`UPDATE ${q(table)} SET ${cols.map((c) => `${q(c)} = ?`).join(', ')}${w.sql}`).bind(...cols.map((c) => val(patch[c])), ...w.args);
    },
    remove(table, m) {
      const w = where(table, m);
      return db.prepare(`DELETE FROM ${q(table)}${w.sql}`).bind(...w.args);
    },
  };
  const keyResult = (table, row, meta) => (TABLES[table].auto ? meta.last_row_id : TABLES[table].key.length === 1 ? row[TABLES[table].key[0]] : keyObj(table, row));
  const toStmt = (o) => (o.op === 'insert' ? stmt.insert(o.table, o.row) : o.op === 'put' ? stmt.put(o.table, o.row) : o.op === 'update' ? stmt.update(o.table, o.key, o.patch) : o.op === 'remove' ? stmt.remove(o.table, o.match) : (() => { throw storeError('bad_op', 'פעולה לא מוכרת: ' + o.op); })());
  const result = (o, r) => (o.op === 'insert' ? keyResult(o.table, o.row, r.meta) : o.op === 'update' ? r.meta.changes > 0 : o.op === 'remove' ? r.meta.changes : undefined);

  return {
    async init() {
      const tables = Object.keys(TABLES);
      await db.batch([...tables.map(createSql), ...tables.flatMap(indexSql)].map((s) => db.prepare(s)));
      // הוספת עמודות לגרסאות קודמות של המסד. שגיאת "עמודה קיימת" צפויה ומותרת.
      for (const s of tables.flatMap(alterSql)) {
        try { await db.prepare(s).run(); } catch (e) { if (!/duplicate column/i.test(String(e))) throw e; }
      }
    },
    async get(table, key) {
      const w = where(table, keyObj(table, key));
      return (await db.prepare(`SELECT * FROM ${q(table)}${w.sql}`).bind(...w.args).first()) || null;
    },
    // סדר ההכנסה (rowid), כמו קריאה בלי ORDER BY במסד המקורי. המיון עצמו נעשה בלוגיקה.
    async list(table, m) {
      const w = where(table, m || {});
      return (await db.prepare(`SELECT * FROM ${q(table)}${w.sql} ORDER BY rowid`).bind(...w.args).all()).results;
    },
    async insert(table, row) {
      try { return keyResult(table, row, (await stmt.insert(table, row).run()).meta); } catch (e) { throw mapErr(e); }
    },
    async put(table, row) { await stmt.put(table, row).run(); },
    async update(table, key, patch) { return (await stmt.update(table, key, patch).run()).meta.changes > 0; },
    async remove(table, m) { return (await stmt.remove(table, m).run()).meta.changes; },
    // ב-D1 כל הכתיבות יחד באטומיות: או כולן או אף אחת.
    async batch(ops) {
      if (!ops.length) return [];
      try { return (await db.batch(ops.map(toStmt))).map((r, i) => result(ops[i], r)); } catch (e) { throw mapErr(e); }
    },
  };
}

// תוכן הקבצים ב-D1: מפוצל לחלקים של 1MB בטבלה file_chunks, כי שורה ב-D1 מוגבלת ל-2MB.
const CHUNK = 1024 * 1024;
export function d1Files(db, store) {
  return {
    async create(row, bytes) {
      const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      const id = await store.insert('files', row);
      try {
        for (let i = 0, seq = 0; i < u8.byteLength; i += CHUNK, seq++) {
          await db.prepare('INSERT INTO file_chunks (file_id, seq, data) VALUES (?,?,?)').bind(id, seq, u8.slice(i, i + CHUNK).buffer).run();
        }
      } catch (e) {
        await db.batch([db.prepare('DELETE FROM file_chunks WHERE file_id = ?').bind(id), db.prepare('DELETE FROM files WHERE id = ?').bind(id)]);
        throw e;
      }
      return id;
    },
    async read(id) {
      const f = await db.prepare('SELECT size FROM files WHERE id = ?').bind(id).first();
      if (!f) return null;
      const { results } = await db.prepare('SELECT data FROM file_chunks WHERE file_id = ? ORDER BY seq').bind(id).all();
      const out = new Uint8Array(f.size);
      let off = 0;
      for (const r of results) { const part = new Uint8Array(r.data); out.set(part, off); off += part.length; }
      return out;
    },
    async remove(id) {
      await db.batch([db.prepare('DELETE FROM file_chunks WHERE file_id = ?').bind(id), db.prepare('DELETE FROM files WHERE id = ?').bind(id)]);
    },
  };
}
