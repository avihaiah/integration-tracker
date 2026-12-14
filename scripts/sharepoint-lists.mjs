// מייצר את copilot/sharepoint-lists.md מתוך public/core/schema.js. הרצה: npm run lists
// המסמך באנגלית, כי הוא נכתב בשביל קופיילוט.
import { writeFileSync } from 'node:fs';
import { TABLES } from '../public/core/schema.js';
import { LISTS, LIBRARY } from '../public/adapters/sharepoint-store.js';

const EN = {
  users: 'Users, their body and role, and join requests waiting for approval (pending = 1).',
  projects: 'Integration projects.',
  steps: 'State of every step of every project. One item per (project, step) that was ever touched.',
  log: 'Project journal: every action and note. The order of IDs is the display order.',
  settings: "Shared settings. Two items: key 'holidays' (JSON array of dates) and key 'plan' (JSON object of baseline overrides).",
  files: 'Attachments of steps, and the general document library (project_id = _library).',
  history: 'Undo history: the state of a step before each change.',
  feedback: 'Feedback sent from the app.',
  leads: 'Customers: expected volume, revenue and the four milestones. RESTRICTED.',
  templates: 'Mail templates per step (subject and text).',
};
const READ = { all: 'Every user of the app', pipeline: 'Only the integration manager, sales (body מכירות), management (body הנהלה) and users with role viewer' };
const WRITE = { all: 'Every user of the app (Contribute)', manager: 'The integration manager', pipeline: 'The integration manager and sales' };
const spType = (c) => (c.type === 'int' ? 'Number (0 decimal places)' : c.long ? 'Multiple lines of text (plain text, not rich text, no append)' : 'Single line of text (255)');

const out = [];
const w = (s = '') => out.push(s);
w('# SharePoint lists for "מעקב אינטגרציה"');
w();
w('Generated from `public/core/schema.js` by `npm run lists`. Do not edit by hand: change the schema and run the script again.');
w();
w('## Rules for every list');
w();
w('- One list per table below, with the list name shown. Create each column with exactly the internal name shown (create the column with that name first, rename the display name afterwards if you want). If SharePoint refuses an internal name, stop and tell the owner; do not pick another name silently, because `sharepoint-store.js` maps columns by these names.');
w('- **Key.** Tables marked *auto id* use the SharePoint item `ID` as their `id`: do not create an `id` column. All other tables store their key columns as normal columns and also in `Title`, joined with `|` for composite keys (`steps`: `project_id|step_id`). Exception: a text key named `id` (`projects`, `leads`) is stored only in `Title`, because a column named `id` collides with the built-in `ID`. Set `Title` to *required*, *indexed* and *enforce unique values*.');
w('- **Text stays text.** Dates (`YYYY-MM-DD`), timestamps (ISO 8601) and JSON are stored as text, exactly as the app writes them. Do not use Date, Choice, Lookup, Person or Yes/No columns.');
w('- **Required.** Mark no column as required in SharePoint (except `Title`). The app validates everything itself, and a required column would break loading of old rows from the export.');
w('- **Indexes.** Index the columns marked *index* (used to filter). Lists will grow past the 5,000 item view threshold (the journal first); reading them needs indexed filters or paging.');
w('- **Permissions.** Break inheritance where the read or write group differs from the site. Every user who writes must have *Contribute* on that list. Permissions must be set on the list itself: hiding a list in the app is not enough.');
w('- `file_chunks` of the old database is not a list. File content goes into the document library (see `files`).');
w();
w('## Summary');
w();
w('| Table | SharePoint | Key | Who may read | Who writes through the app |');
w('|---|---|---|---|---|');
for (const [t, d] of Object.entries(TABLES)) {
  if (d.internal) continue;
  w(`| \`${t}\` | ${d.library ? `document library \`${LIBRARY}\`` : `list \`${LISTS[t]}\``} | ${d.auto ? 'auto id (item ID)' : d.key[0] === 'id' ? '`id` (= Title)' : '`' + d.key.join('` + `') + '` (in Title)'} | ${READ[d.read]} | ${WRITE[d.write]} |`);
}
w();
for (const [t, d] of Object.entries(TABLES)) {
  if (d.internal) continue;
  w(`## \`${t}\` → ${d.library ? `document library \`${LIBRARY}\`` : `list \`${LISTS[t]}\``}`);
  w();
  w(EN[t]);
  w();
  w(`- Key: ${d.auto ? '`id` = SharePoint item ID (auto id)' : d.key[0] === 'id' ? '`id`, stored only in `Title`' : `\`${d.key.join('`, `')}\`, also in \`Title\`${d.key.length > 1 ? ' as `' + d.key.join('|') + '`' : ''}`}`);
  w(`- Read: ${READ[d.read]}`);
  w(`- Write: ${WRITE[d.write]}`);
  if (t === 'leads') w('- **Restricted list.** Break permission inheritance. Grant Read and Contribute only to the integration manager, the sales group, the management group and the users with role viewer. Everyone else must get "access denied" when opening the list in SharePoint directly. The app treats a refused read as an empty pipeline.');
  if (t === 'files') w(`- This is a **document library**, not a list. The file itself is the content (it replaces the old \`file_chunks\` table). The columns below are metadata columns of the library. Stored file names must not collide; the display name is the \`name\` column. Members of a body upload "returned" files, so every user needs Contribute.`);
  if (t === 'users') w('- Every user writes here: a new user creates his own join request (pending = 1), and every user sets his own `guide_done`. SharePoint cannot restrict this per column, so a user with SharePoint access could change his own role directly. Consider item-level permissions or a flow for approval if that matters; the app itself enforces the rules.');
  if (t === 'feedback') w('- Only the integration manager reads feedback in the app. Optional: set the list\'s item-level permissions to "Read items that were created by the user", and give the manager Full Control.');
  w();
  w('| Internal name | SharePoint type | Notes |');
  w('|---|---|---|');
  for (const [c, x] of Object.entries(d.cols)) {
    if (d.auto && c === 'id') { w('| `id` | item `ID` (built in) | do not create |'); continue; }
    // עמודה בשם id מתנגשת בשדה ID המובנה של SharePoint. המפתח נשמר רק ב-Title.
    if (c === 'id') { w('| `id` | `Title` (built in) | do not create a column named id: it collides with the built-in ID. The key is the Title |'); continue; }
    const notes = [x.json && 'JSON text', x.default !== undefined && `default ${x.default}`, ['project_id', 'email', 'grp', 'reply_to', 'step_id'].includes(c) && !(d.key.length === 1 && d.key[0] === c) && 'index', d.key.includes(c) && 'part of the key (also in Title)'].filter(Boolean).join(', ');
    w(`| \`${c}\` | ${spType(x)} | ${notes} |`);
  }
  w();
}
writeFileSync(new URL('../copilot/sharepoint-lists.md', import.meta.url), out.join('\n'));
console.log('copilot/sharepoint-lists.md');
