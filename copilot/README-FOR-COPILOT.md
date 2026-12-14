# Brief: finish the move of "מעקב אינטגרציה" to Copilot Managed Runtime

Read this whole file before changing anything. It is the single source of instructions for this work. The code in this repository is the source of truth for behaviour. Where this brief and the code disagree about how something works, the code wins, and you tell the owner.

## 1. What this system is

An internal Israel Post tool (Hebrew, right-to-left) that tracks two things:

1. **Integration projects.** Connecting a new e-commerce customer to the postal delivery service takes 21 steps across about ten internal teams ("bodies"). Each step has a fixed "ball route": the ball starts with the import team, passes to the team that does the work, and returns. At every moment the system shows who holds the ball, what was done, what is next and how many working days the project is behind plan. Three "gates" separate the phases. The customer is never a user. Steps that wait on the customer are shown as "waiting for the customer" and their time is counted separately.
2. **The customer pipeline.** Above the integration there are four milestones per customer: commercial agreement, contract, integration, start of activity. Each has one of seven statuses and its own detail. The management dashboard shows the pipeline totals, a funnel, and a customer by milestone matrix.

It runs today as a Cloudflare Worker with a D1 database and is used by real people. It must keep working exactly as it does now, in the organisational Microsoft 365 environment, with the data in SharePoint lists.

## 2. Where things stand, and your job

The port is mostly done already. The application has two modes, chosen by one switch in `public/config.js`:

- `'cloudflare'`: the live site today. The browser talks to the Worker in `src/index.js`.
- `'copilot'`: there is no server. All business logic (`public/core/api.js`) runs in the browser, against a storage adapter chosen in one place (`public/adapters/index.js`). `npm run build` builds this mode into `dist/`.

Copilot mode already works end to end with a **preview store**: an in-browser store with a user picker, so the whole app can be clicked through without SharePoint. Run `npm run preview:copilot` and open http://127.0.0.1:4173/. Every permission check, rule, Hebrew message and log line is in `public/core/api.js` and is covered by tests. You do not port any logic.

Your job is small and precise:

1. **Create the SharePoint lists and the document library** described in `copilot/sharepoint-lists.md`, with the permissions stated there.
2. **Implement three adapters** against the documented interfaces, using the connector services that Managed Runtime generates:
   - `public/adapters/sharepoint-store.js`: the storage interface over the SharePoint lists.
   - `public/adapters/sharepoint-files.js`: attachment content in the document library.
   - `public/adapters/identity.js`: the signed-in user's email and display name, from the Office 365 Users connector.
3. **Make `test/store-contract.js` pass against your store and your files adapter**, on empty test lists.
4. **Load the JSON export** from `copilot/data/` into the lists (section 8).
5. **Switch the store** from `'preview'` to `'sharepoint'` in `public/config.js`, build, and publish.

## 3. Map of the repository

| Path | What it is | What to do with it |
|---|---|---|
| `public/shared/model.js`, `calc.js`, `pipeline.js` | Steps, gates, ball routes, bodies; working-day calendar, schedule, delays; customer milestones and dashboard totals | Do not touch |
| `public/core/api.js` | All server logic: permissions, validation, Hebrew error messages, business rules, JSON shapes, log lines | Do not touch |
| `public/core/schema.js` | The data model: every table, its key, its columns and types, who reads and writes it | Do not touch. `npm run lists` regenerates `copilot/sharepoint-lists.md` from it |
| `public/core/store.js` | The storage interface (documentation), the read cache, error codes | Do not touch |
| `public/core/memory-store.js` | In-memory store, used by tests and by the preview | Do not touch |
| `public/adapters/index.js` | Chooses store and identity in copilot mode; gives `app.js` its data access | Do not touch, unless the runtime SDK must be initialised here |
| `public/adapters/sharepoint-store.js`, `sharepoint-files.js`, `identity.js` | Skeletons with `TODO(Copilot)` bodies and precise comments | **Implement** |
| `public/adapters/preview-store.js`, `preview-identity.js` | The working preview store and user picker | Do not touch. Use as a reference |
| `public/config.js` | The mode switch, the store choice, the integration manager's email | Change only `COPILOT.store` at stage 5 |
| `public/app.js`, `public/map.js` | The whole interface | Do not touch. It already supports copilot mode |
| `public/style.css`, `public/fonts/`, `public/*.png`, `public/index.html` | Design, motion, fonts, logo, page shell | Do not touch |
| `vite.config.js`, `package.json` | The build. One script bundle and one style sheet | Change only if the Managed Runtime SDK must be added to the build |
| `src/` , `wrangler.jsonc` | The Cloudflare Worker and its D1 adapter | Not used by you. Do not delete |
| `test/` | `npm test`: the 24 original tests, the API scenarios, the store contract on memory and on D1. `test/store-contract.js` is the contract you must pass. `test/parity.mjs` and `test/copilot-preview.e2e.py` are tools the owner used to verify the split | Do not change any test |
| `copilot/sharepoint-lists.md` | Lists, columns, keys and permissions, generated from the schema | Follow it |
| `copilot/data/` | Export of the live data (JSON). Real customer data, not in the repository | Load it at stage 2 |
| `copilot/screenshots/` | How every screen looks today. Taken from a test copy: the design is exact, the projects in them are test projects | The visual acceptance reference for layout and style, not for data |

## 4. Design and motion

The look and the movement are part of the product and were tuned over many rounds with the users. They live entirely in `public/style.css` and in the HTML that `public/app.js` and `public/map.js` produce. You do not touch those files, so the design and motion carry over unchanged.

- Right-to-left everywhere (`<html lang="he" dir="rtl">`).
- Font: Assistant, bundled in `public/fonts/`. Do not load fonts from an external host.
- Side menu that collapses to an icon rail, project tiles on the home screen, two path-map views with a switch, dialogs that fade in, toast messages with undo.
- Compare every screen against `copilot/screenshots/` when you finish. Any visible difference is a defect. Two things are new on purpose: a "רענון" (refresh) item in the side menu (an icon in the mobile header), and the registration screen for new users.

## 5. How copilot mode works

### 5.1 Data flow

`public/app.js` calls `call(method, path, body)`, exactly as before. In copilot mode that call goes to `public/adapters/index.js`, which runs `public/core/api.js` in the browser. Core reads and writes only through the storage interface and the files interface. Nothing else in the app knows where the data is.

### 5.2 The storage interface (implement in `sharepoint-store.js`)

Full semantics are in `public/core/store.js` and in the comments of `sharepoint-store.js`. In short:

| Method | Does |
|---|---|
| `init()` | Check the lists are reachable. Do not create lists from code |
| `get(table, key)` | One row by key, or `null`. Key: a value, or `{ project_id, step_id }` for `steps` |
| `list(table, where)` | All rows matching equality filters (`null` = empty), all pages, in item ID order |
| `insert(table, row)` | New row. Auto-id tables return the new item ID. Duplicate key: throw code `'exists'` |
| `put(table, row)` | Insert, or update only the given columns if the key exists |
| `update(table, key, patch)` | Update given columns; `false` if the row does not exist |
| `remove(table, match)` | Delete by key or by equality filter; return the count |
| `batch(ops)` | Several writes in order. SharePoint has no transactions: run them one by one and stop at the first error. Core already orders writes so an interruption is recoverable |

Rows are plain objects with exactly the columns of `public/core/schema.js`, in that order, `null` for empty. A read refused for permissions must throw an error with `code: 'forbidden'`; core then shows an empty pipeline. Never build raw HTTP requests; use only the generated connector services.

### 5.3 The files interface (implement in `sharepoint-files.js`)

`create(row, bytes) -> id`, `read(id) -> Uint8Array | null`, `remove(id)`. One document library replaces the old `files` and `file_chunks` tables; the library item ID is the file id, and the metadata columns are the columns of `files`. Downloads are built in the browser from the bytes (a Blob and a temporary link). Details in the file.

### 5.4 Identity (implement in `identity.js`)

`signedInUser() -> { email, name }`: primary email in lower case, display name. From the Office 365 Users connector. Called once per page load.

### 5.5 Roles in copilot mode (already implemented)

- There is no system administrator and no "view as" bar. There is exactly one integration manager (role `manager`, body `צוות היבוא`), created on his first entry from `COPILOT.managerEmail` in `public/config.js`. He does what the system administrator did: retro entry, completing a step on behalf of a body that is not updating, approving users, import and export, editing the baseline plan, reading feedback. A second manager cannot be added from the app.
- Self-registration: a signed-in user who is not in the `users` list sees a screen asking which body they belong to. The choice creates a pending request; the manager approves or rejects it on the admin page; only then the user gets in. The bodies `הנהלה` and `מכירות` are not offered; only the manager assigns them.

### 5.6 Reads and cost (already implemented)

Every connector call costs Copilot Credits. The app therefore:

- does not poll. It refreshes when the window regains focus after at least two minutes, and when the user presses "רענון";
- reads each list at most once per refresh: `cachedStore` in `public/core/store.js` reads a whole list once and answers every later read from memory until the next refresh;
- reads fresh data before every write (the cache is cleared at the start of each write), so a write is never checked against stale data;
- ships one script bundle and one style sheet.

Do not add polling, timers or per-screen reloads. If you need a different read strategy for very large lists (for example the journal), ask the owner first.

### 5.7 Content security

The build runs under the Managed Runtime default policy (`script-src 'self'`, `style-src 'self' 'unsafe-inline'`, `font-src 'self'`, `img-src 'self' data:`, `connect-src 'self'`). The owner verified the built app under exactly that policy with no console errors. Do not add inline scripts, inline event handlers, external fonts or external hosts. Inline `style` attributes are allowed and are used for bar widths.

### 5.8 Email

The app opens the user's mail program with a prepared text (`mailto:` links). Leave it exactly as it is. Do not add an Outlook connector and do not send anything.

## 6. The lists

Follow `copilot/sharepoint-lists.md`. The points that matter most:

- One list per table, internal column names exactly as listed. If SharePoint refuses a name, stop and tell the owner.
- Keys: auto-id tables use the SharePoint item ID; other tables keep the key in `Title` (unique, indexed).
- Dates, timestamps and JSON are text. No Date, Choice, Lookup or Person columns.
- The `leads` list holds expected volume and revenue per customer. Regular bodies must not be able to read it, even by opening SharePoint directly. This must be enforced by the permissions of the list itself, not only by the app.

## 7. The store contract

`test/store-contract.js` exports `storeContract(makeStore, { deny, log })` and `filesContract(makeBoth, { log })`. They are plain ES modules with no Node dependency. Run them against your adapters, on **empty test lists and an empty test library** (a separate test site, or lists with a test prefix), never on the production lists: the contract creates and deletes rows. Pass `deny` as a factory for a store whose user cannot read `leads`, to check the `'forbidden'` error. If the connectors can only be called inside the runtime, add a temporary test entry that runs both contracts and prints the result, and remove it before publishing. Show the owner the full output.

## 8. Loading the existing data

`copilot/data/` contains the JSON file produced by the "ייצוא כל הנתונים" button of the live system. Its `tables` object has one array per table. `public/adapters/preview-store.js` (`loadExport`) shows the rules in code; in the lists:

- Load every row of every table into the matching list, keeping all text exactly as it is (dates, timestamps, JSON).
- Auto-id tables (`log`, `files`, `feedback`) get new item IDs. Insert their rows in ascending old `id` order, so the order is kept. Keep a map from old to new file IDs and rewrite `files.reply_to` with it.
- `history` is not in the export. Undo history starts empty. That is expected.
- File contents are not in the export. Create the library items with their metadata and no content; `read()` returns `null` for them and the app downloads an empty file. Do not invent content.
- In `users`, drop the row whose body is `מנהל מערכת` (the old system administrator). Make sure the user with the email in `COPILOT.managerEmail` exists with role `manager` and body `צוות היבוא`. If any other user has role `manager`, stop and ask the owner what that user should become.
- Do not invent data that is missing from the export. Leave it empty.

## 9. Order of work

Work in this order and stop after each stage to show the owner the result.

1. **Proof.** Before anything else, implement `identity.js` and enough of `sharepoint-store.js` for a thin slice, and confirm four things: two different users see the same data; a user without access to the `leads` list gets an empty pipeline and no error; the signed-in user's email is available to the app; one step can be started and closed with its ball route. If any of the four fails, stop and report. Do not work around it silently.
2. **Lists and data.** Create all lists and the library with their permissions, load the export (section 8).
3. **Adapters.** Finish `sharepoint-store.js`, `sharepoint-files.js` and `identity.js`. Run the store contract (section 7) and `npm test`.
4. **Publish.** Set `COPILOT.store` to `'sharepoint'` in `public/config.js`, run `npm run build`, publish `dist/` to Copilot Managed Runtime and share it with the listed users.

## 10. Definition of done

- `npm test` passes, unchanged: the 24 original tests and all the others.
- `storeContract` and `filesContract` pass against your adapters (show the output).
- Every project from the export shows the same current step, the same ball holder, the same number of delay days and the same forecast closing date as in the live system. The owner will compare them side by side.
- The project "Ferryboat": closed on 21 October 2026, 37 working days late.
- The dashboard shows the same counts as before the migration: customers in the pipeline, live customers, waiting on us, waiting on the customer, waiting on a third party.
- A user from a regular body cannot see volume or revenue anywhere, including in SharePoint.
- A step closed by one user appears for another user after refresh, with the ball moved. Undo works after a step action.
- A new user can register, the manager approves, and the user gets in.
- Every screen matches its screenshot in layout, colours, fonts and spacing.
- No request goes to a host other than the app's own origin and the connectors. No polling.

## 11. Not verified from our side

Everything that depends on the real Managed Runtime could not be tested before you start. Check these early, at stage 1, and report what you find:

- The shape of the generated SharePoint and Office 365 Users connector calls (names, parameters, paging, error objects).
- What a refused read of the restricted `leads` list looks like, so that it can be mapped to `code: 'forbidden'`, and that it does not break anything else.
- Whether item IDs, `Title` uniqueness and the column internal names behave as `copilot/sharepoint-lists.md` assumes (names such as `name`, `body`, `start`, `end`, `key`, `by` may collide with built-in fields).
- File download inside the runtime frame (a Blob URL with a `download` attribute), and whether `mailto:` links open the mail program from inside the frame.
- Whether the app is served at the root of its origin or under a sub-path (the build uses relative asset paths).
- Behaviour and cost of reading whole lists once per refresh as they grow past 5,000 items.

## 12. Do not

- Do not redesign, restyle or reword anything. Do not rewrite the interface in another framework.
- Do not change `public/shared/`, `public/core/`, `public/app.js`, `public/map.js`, `public/style.css` or any test.
- Do not port or re-implement business logic. If something seems to need a change in core, stop and ask the owner.
- Do not put customer names or data into source files or into the repository.
- Do not invent data that is missing from the export.
- Do not add features that are not in this brief.
