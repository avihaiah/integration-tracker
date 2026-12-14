// TODO(Copilot): תוכן הקבצים המצורפים בספריית מסמכים של SharePoint. ההערות באנגלית, כי הקובץ נכתב בשביל קופיילוט.
//
// Interface (see public/core/store.js, "files"): create(row, bytes) -> id, read(id) -> Uint8Array | null, remove(id).
// Acceptance: filesContract() in test/store-contract.js, against an EMPTY test library.
//
// One document library (LIBRARY in sharepoint-store.js) replaces the D1 tables `files` + `file_chunks`.
// Its metadata columns are the columns of the `files` table in public/core/schema.js (project_id, step_id, name, size, by, at,
// return_body, reply_to); the library item ID is our file `id`. sharepoint-store.js reads them for store.list('files') / get('files').
//
// create(row, bytes): upload `bytes` as a new file and set the metadata columns from `row` in the same operation if the connector
//   allows it, otherwise right after the upload. Use a stored file name that cannot collide, e.g. `${Date.now()}-${row.name}`;
//   the display name is the `name` column, not the stored file name. If setting the metadata fails, delete the uploaded file and
//   throw, so that no file without metadata stays behind. Return the new item ID.
// read(id): the file content as a Uint8Array, or null if the item or its content does not exist (files loaded from the export
//   have metadata but no content: return null, the app then downloads an empty file).
// remove(id): delete the item (file and metadata together).
//
// Files are limited to 10MB by core. Do not build raw HTTP requests. Use only the generated connector service calls.
export function sharepointFiles(store) {
  void store;
  const todo = (what) => { throw Object.assign(new Error(`TODO(Copilot): sharepoint-files ${what}`), { code: 'not_implemented' }); };
  return {
    async create(row, bytes) { void row; void bytes; todo('create'); },
    async read(id) { void id; todo('read'); },
    async remove(id) { void id; todo('remove'); },
  };
}
