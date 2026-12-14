# Migration brief: move "מעקב אינטגרציה" from Cloudflare to Copilot Managed Runtime

Read this whole file before changing anything. It is the single source of instructions for the migration. The code in this repository is the source of truth for behaviour. Where this brief and the code disagree about how something works today, the code wins. Where this brief says "change", the brief wins.

## 1. What this system is

An internal Israel Post tool (Hebrew, right-to-left) that tracks two things:

1. **Integration projects.** Connecting a new e-commerce customer to the postal delivery service takes 21 steps across about ten internal teams ("bodies"). Each step has a fixed "ball route": the ball starts with the import team, passes to the team that does the work, and returns. At every moment the system shows who holds the ball, what was done, what is next and how many working days the project is behind plan. Three "gates" separate the phases. The customer is never a user. Steps that wait on the customer are shown as "waiting for the customer" and their time is counted separately.
2. **The customer pipeline.** Above the integration there are four milestones per customer: commercial agreement, contract, integration, start of activity. Each has one of seven statuses and its own detail. The management dashboard shows the pipeline totals, a funnel, and a customer by milestone matrix.

It runs today as a Cloudflare Worker with a D1 database and is used by real people. It must keep working exactly as it does now, in the organisational Microsoft 365 environment.

## 2. The goal, in one sentence

Keep the user interface and the business logic exactly as they are, and replace only the server and the database with SharePoint lists reached through Copilot Managed Runtime connectors.

This is a port, not a redesign. Do not rewrite the interface in another framework. Do not restyle anything. Do not rename Hebrew labels.

## 3. Map of the repository

| Path | What it is | What to do with it |
|---|---|---|
| `public/shared/model.js` | The 21 steps, gates, ball routes, bodies, phases | Keep unchanged |
| `public/shared/calc.js` | Working-day calendar, schedule, delays, risks | Keep unchanged |
| `public/shared/pipeline.js` | Customer milestones, statuses, dashboard totals, who may see and edit | Keep unchanged |
| `test/calc.test.js` | 24 tests of the three files above (`npm test`) | Keep. All must still pass |
| `public/app.js` | The whole interface: rendering, dialogs, event handling | Keep. Change only the three network touchpoints (section 5) and the items in section 7 |
| `public/map.js` | The path map views | Keep unchanged |
| `public/style.css`, `public/fonts/`, `public/*.png` | Design, motion, fonts, logo | Keep unchanged |
| `public/index.html` | Page shell | Keep. Adjust only what the build tool needs |
| `src/index.js` | The server: authentication, permissions, all API routes, the database schema | Port into a client-side data module (section 5). Do not deploy it |
| `wrangler.jsonc` | Cloudflare configuration | Not used after the migration |
| `copilot/data/` | Export of the live data (JSON) | Use to fill the SharePoint lists (section 8) |
| `copilot/screenshots/` | How every screen looks today. Taken from a test copy: the design is exact, the two projects in them are test projects | The visual acceptance reference for layout and style, not for project data |

## 4. Design and motion

The look and the movement are part of the product and were tuned over many rounds with the users. They live entirely in `public/style.css` (colours and spacing as CSS variables at the top, transitions and keyframes throughout) and in the HTML that `public/app.js` and `public/map.js` produce. If those files are carried over unchanged, the design and motion carry over unchanged.

- Right-to-left everywhere (`<html lang="he" dir="rtl">`).
- Font: Assistant, bundled in `public/fonts/`. Do not load fonts from an external host.
- Side menu that collapses to an icon rail, project tiles on the home screen, two path-map views with a switch, dialogs that fade in, toast messages with undo.
- Compare every screen against `copilot/screenshots/` when you finish. Any visible difference is a defect.

## 5. The only part to rewrite: the data layer

The interface talks to the server in exactly three places:

1. `call(method, path, body)` near the top of `public/app.js`. Every read and write goes through it and expects JSON back, or a thrown error whose `message` is a Hebrew sentence shown to the user.
2. One `fetch` for file upload (search for `/steps/${t.dataset.upload}/files`).
3. Download links of the form `/api/files/<id>`.

Create a new module, for example `public/data/api.js`, that exports a function with the same signature as `call` and implements every route of `src/index.js` in the browser. Then point the three places above at it. Nothing else in `public/app.js` should need to know that the server is gone.

Port route by route from `src/index.js`. For each route keep, in the same order:

- the permission checks (who may do this),
- the validation and the Hebrew error messages, word for word,
- the business rules (for example: a team member closes a step only when the ball is with their team and at the last station of the route; gates open only when the steps they depend on are complete; undo restores the previous state of a step),
- the log lines that are written,
- the exact shape of the JSON returned.

Routes to port: `/me`, `/me/guide`, `/bootstrap`, `/projects` (create, read, rename, delete), `/projects/:id/steps/:step` (all step actions), `/projects/:id/steps/:step/files`, `/projects/:id/log`, `/projects/:id/retro`, `/projects/:id/undo`, `/files/:id`, `/leads` (create, update, delete, convert, import), `/export`, `/plan`, `/holidays`, `/users`, `/users/approve`, `/users/:email`, `/feedback`, `/feedback/:id`, `/templates/:step`. Read `src/index.js` for the full list. Do not skip any.

Replace SQL with operations on SharePoint lists through the generated connector services. Never build raw HTTP requests.

## 6. Data: SharePoint lists

Create one list per table of the `SCHEMA` constant in `src/index.js`, with the same columns. Use the column names from the schema as internal names.

| Table today | In SharePoint | Who may read |
|---|---|---|
| `projects`, `steps`, `log`, `history` | Lists | Every user of the app |
| `users` | List | Every user of the app |
| `settings`, `templates`, `feedback` | Lists | Every user of the app |
| `files` + `file_chunks` | One document library, with project and step as metadata columns. Do not store file content in a list | Every user of the app |
| `leads` | A separate list with its own permissions | Only management, sales and the integration manager |

The `leads` list holds expected volume and revenue per customer. Bodies must not be able to read it, even by opening SharePoint directly. This must be enforced by the permissions of the list itself, not only by hiding it in the interface. The app must work for a user who has no access to that list: treat a refused read as an empty list, exactly as the server does today when it returns `leads: []`.

The `ms` column of `leads` holds JSON text (an array of four milestone objects). Keep it as multi-line plain text.

## 7. What changes on purpose

These are the only intended differences from the current behaviour.

1. **Sign-in.** Today: Cloudflare Access plus an email link. After: the Microsoft Entra sign-in that Managed Runtime provides. Get the signed-in user's email and display name from the Office 365 Users connector. Remove all Cloudflare Access code.
2. **No system administrator.** Today there is a "system admin" (the owner, `ADMIN_EMAIL`) who can view the app as any role and act in any body's name (`X-Act-As`, `viewAs`, `sysadmin` in the code). Remove this role and the view-as bar. There is exactly one integration manager (role `manager`, body `צוות היבוא`). He inherits what the system admin could do that matters: enter a project retroactively, complete a step on behalf of a body that is not updating, approve users, import and export.
3. **Self-registration.** On first entry a user who is not in the `users` list sees a screen asking which body they belong to. The choice creates a pending request. The integration manager approves or rejects it on the admin page, and only then the user gets in. The bodies `הנהלה` (management) and `מכירות` (sales) are not offered on that screen. Only the integration manager assigns them. The very first user, the integration manager himself, is created from a configured email address.
4. **Fewer data calls.** Every connector call costs Copilot Credits. Today the app silently refreshes every 30 seconds (the `setInterval` at the bottom of `public/app.js`). Replace it with: refresh when the window regains focus after at least two minutes, plus a visible manual refresh button. Load the lists once per refresh, not once per screen. Ship one script bundle and one style sheet.
5. **Email.** The app opens the user's mail program with a prepared text (`mailto:` links). If `mailto:` does not work inside the Managed Runtime frame, open a new message through the Outlook connector with the same recipients, subject and body. Do not send anything automatically.
6. **Build step.** The current project is served without a build. Add the smallest build that produces `dist/index.html` and bundles the Managed Runtime SDK. Keep the source files as plain JavaScript modules.

Everything not listed here stays as it is.

## 8. Loading the existing data

`copilot/data/` contains the JSON file produced by the "export all data" button of the live system. Its `tables` object has one array per table. Load every row into the matching SharePoint list, keeping ids, dates and JSON columns as they are. File contents are not in the export. Mark files whose content is missing so the interface shows them as unavailable instead of failing.

In the `users` table, drop the system administrator row if there is one, and keep a single integration manager.

## 9. Content security

Managed Runtime blocks inline scripts, scripts and fonts from other hosts, and direct network requests to other origins. The code was already prepared for this: fonts are local and there are no inline event handlers. Do not add any. Inline `style` attributes are allowed and are used for bar widths.

## 10. Order of work

Work in this order and stop after each stage to show the result.

1. **Proof.** Before porting everything, build one thin slice and confirm four things: two different users see the same data; a user without access to the `leads` list gets an empty pipeline and no error; the signed-in user's email is available to the app; one step can be started and closed with its ball route. If any of the four fails, stop and report. Do not work around it silently.
2. **Lists and data.** Create the lists and the library, set the permissions, load the export.
3. **Data module.** Port the routes. Run `npm test`.
4. **Intended changes.** Section 7.
5. **Publish** to Copilot Managed Runtime and share with the listed users.

## 11. Definition of done

- `npm test` passes: 24 tests, unchanged.
- Every project from the export shows the same current step, the same ball holder, the same number of delay days and the same forecast closing date as in the live system. I will compare them side by side.
- The project "Ferryboat": closed on 21 October 2026, 37 working days late.
- The dashboard shows the same counts as before the migration: customers in the pipeline, live customers, waiting on us, waiting on the customer, waiting on a third party.
- A user from a regular body cannot see volume or revenue anywhere, including in SharePoint.
- A step closed by one user appears for another user after refresh, with the ball moved.
- Undo works after a step action.
- Every screen matches its screenshot in layout, colours, fonts and spacing.
- No request goes to a host other than the app's own origin and the connectors.

## 12. Do not

- Do not redesign, restyle or reword anything.
- Do not replace the three shared logic files or the tests.
- Do not put customer names or data into source files.
- Do not invent data that is missing from the export. Leave it empty.
- Do not add features that are not in this brief.
