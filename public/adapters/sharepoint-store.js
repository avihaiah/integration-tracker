// TODO(Copilot): מימוש ממשק האחסון מעל רשימות SharePoint, דרך שירותי החיבור (connector services) ש-Managed Runtime מייצר.
// ההערות בקובץ הזה באנגלית, כי הוא נכתב בשביל קופיילוט.
//
// Contract: public/core/store.js (method list and semantics). Acceptance: test/store-contract.js must pass against this store
// (run storeContract(() => sharepointStore({ test: true })) on EMPTY test lists, never on the production lists).
// Data model: public/core/schema.js. List and column definitions: copilot/sharepoint-lists.md (generated from the schema).
//
// Rules that the rest of the app relies on:
// 1. Rows are plain objects with exactly the columns of the table in public/core/schema.js, in that order, with null for empty.
//    Do not return SharePoint fields (Title, ID, Created, Modified, Author, Editor, @odata.*). Map them back to our column names.
//    Numbers come back as numbers (int columns), text as strings. Text columns hold exact strings: dates are 'YYYY-MM-DD' text,
//    timestamps are ISO text, JSON columns (ms, prev, value, file_ids) are text. Never let SharePoint convert them to Date or Number.
// 2. Keys. Tables with auto:true (log, files, history, feedback): the SharePoint item ID is our `id`. insert() returns it.
//    Other tables: our key column(s) are stored as normal columns AND joined with '|' into the Title column, which is indexed and
//    "enforce unique values". get() by key filters on Title. insert() of an existing Title must throw storeError('exists').
//    Composite key (steps): Title = `${project_id}|${step_id}`. A text key named `id` (projects, leads) has no column of its own:
//    it lives only in Title (a column named id collides with SharePoint's built-in ID). Map Title <-> id when reading and writing.
// 3. list(table, where): equality filters only, on the column internal names. null means "is empty". Return ALL matching items
//    (follow paging until the end), ordered by item ID ascending (= insertion order). Do not sort by anything else; core sorts.
//    Prefer one call per table per refresh: core/store.js cachedStore() already asks for each table once, without a filter.
// 4. A read refused because of permissions (the user cannot read the restricted `leads` list) must throw
//    storeError('forbidden'). Core turns that into an empty pipeline. Any other failure must throw a normal error.
// 5. put(table, row): get by key; if found update only the columns present in `row`, else insert.
//    update(table, key, patch): returns false if the item does not exist. remove(table, match): match is a key value or an
//    equality filter object; delete every matching item; return how many were deleted.
// 6. batch(ops): SharePoint has no transactions. Run the ops one after another, in the given order, and stop at the first error
//    (throw it). Core already orders writes so that an interruption leaves a state the UI can recover from.
//    If the connector offers a $batch call, you may use it only if it keeps the order and stops on the first failure.
// 7. Ids are never reused (SharePoint item IDs are not), which core relies on for log ordering and undo.
//
// Do not build raw HTTP requests. Use only the generated connector service calls.
import { storeError } from '../core/store.js';
import { TABLES } from '../core/schema.js';

// List names. Change here only if the lists get different names in SharePoint.
export const LISTS = Object.fromEntries(Object.keys(TABLES).filter((t) => !TABLES[t].internal && !TABLES[t].library).map((t) => [t, 'it_' + t]));
export const LIBRARY = 'it_files'; // the `files` table is the metadata of this document library (see sharepoint-files.js)

export function sharepointStore() {
  const todo = (what) => { throw storeError('not_implemented', `TODO(Copilot): sharepoint-store ${what}`); };
  return {
    // Check that every list exists and is reachable. Do not create lists here; they are created once, by hand, from
    // copilot/sharepoint-lists.md. Resolve without doing anything if everything is in place.
    async init() { todo('init'); },
    // Single item by key. For auto tables `key` is the item ID. For `steps` it is { project_id, step_id }.
    async get(table, key) { void table; void key; todo('get'); },
    // All items that match `where` (equality, null = empty), in item ID order, every page.
    // For table 'files' read the metadata columns of the document library LIBRARY.
    // If SharePoint refuses the read for permission reasons: throw storeError('forbidden').
    async list(table, where) { void table; void where; todo('list'); },
    // New item. Auto tables: SharePoint assigns the ID; ignore any `id` in row and return the new item ID.
    // Other tables: set Title from the key columns, return the key. Duplicate Title: throw storeError('exists').
    async insert(table, row) { void table; void row; todo('insert'); },
    async put(table, row) { void table; void row; todo('put'); },
    async update(table, key, patch) { void table; void key; void patch; todo('update'); },
    async remove(table, match) { void table; void match; todo('remove'); },
    async batch(ops) { void ops; todo('batch'); },
  };
}
