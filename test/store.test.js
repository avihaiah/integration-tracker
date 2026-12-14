// ממשק האחסון: אותה בדיקת התאמה על הזיכרון ועל D1 (D1 מקומי דרך miniflare, שמגיע עם wrangler).
import test from 'node:test';
import assert from 'node:assert/strict';
import { storeContract, filesContract } from './store-contract.js';
import { memoryStore, memoryFiles } from '../public/core/memory-store.js';
import { cachedStore } from '../public/core/store.js';
import { d1Store, d1Files } from '../src/store-d1.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('אחסון בזיכרון עומד בבדיקת ההתאמה', async () => {
  const n = await storeContract(() => memoryStore(), { deny: () => memoryStore({ deny: (t) => t === 'leads' }) });
  assert.ok(n >= 15);
});
test('קבצים בזיכרון עומדים בבדיקת ההתאמה', async () => {
  await filesContract(() => { const store = memoryStore(); return { store, files: memoryFiles(store) }; });
});
test('עטיפת המטמון עומדת בבדיקת ההתאמה', async () => {
  await storeContract(() => cachedStore(memoryStore()), { deny: () => cachedStore(memoryStore({ deny: (t) => t === 'leads' })) });
});

// D1 מקומי דרך getPlatformProxy של wrangler, על תיקייה זמנית. לא נוגעים בתיקיית .wrangler של הפרויקט.
let proxy = null, tmp = null;
async function d1() {
  if (!proxy) {
    const { getPlatformProxy } = await import('wrangler');
    tmp = mkdtempSync(join(tmpdir(), 'store-d1-'));
    proxy = await getPlatformProxy({ configPath: fileURLToPath(new URL('../wrangler.jsonc', import.meta.url)), persist: { path: tmp } });
  }
  const db = proxy.env.DB;
  // מסד ריק לכל בדיקה: מוחקים את כל הטבלאות.
  const { results } = await db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'`).all();
  for (const r of results) await db.prepare(`DROP TABLE "${r.name}"`).run();
  await db.prepare('DELETE FROM sqlite_sequence').run().catch(() => {});
  return db;
}
test('D1 עומד בבדיקת ההתאמה', { timeout: 60000 }, async (t) => {
  try {
    await storeContract(async () => d1Store(await d1()));
    await filesContract(async () => { const db = await d1(); const store = d1Store(db); return { store, files: d1Files(db, store) }; });
    // מסד קיים מגרסה ישנה: CREATE לא נוגע בו, ו-init מוסיף רק את העמודות החסרות בלי לגעת בשורות.
    const db = await d1();
    await db.prepare(`CREATE TABLE users (email TEXT PRIMARY KEY, name TEXT, body TEXT NOT NULL, role TEXT NOT NULL, created_at TEXT NOT NULL)`).run();
    await db.prepare(`INSERT INTO users VALUES ('old@x.y', 'ותיק', 'שליחים', 'member', '2026-01-01')`).run();
    const s = d1Store(db);
    await s.init();
    assert.deepEqual(await s.get('users', 'old@x.y'), { email: 'old@x.y', name: 'ותיק', body: 'שליחים', role: 'member', created_at: '2026-01-01', guide_done: null, pending: null, requested_by: null });
  } finally { await proxy?.dispose(); proxy = null; rmSync(tmp, { recursive: true, force: true }); }
});
