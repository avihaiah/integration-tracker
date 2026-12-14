# SharePoint lists for "מעקב אינטגרציה"

Generated from `public/core/schema.js` by `npm run lists`. Do not edit by hand: change the schema and run the script again.

## Rules for every list

- One list per table below, with the list name shown. Create each column with exactly the internal name shown (create the column with that name first, rename the display name afterwards if you want). If SharePoint refuses an internal name, stop and tell the owner; do not pick another name silently, because `sharepoint-store.js` maps columns by these names.
- **Key.** Tables marked *auto id* use the SharePoint item `ID` as their `id`: do not create an `id` column. All other tables store their key columns as normal columns and also in `Title`, joined with `|` for composite keys (`steps`: `project_id|step_id`). Exception: a text key named `id` (`projects`, `leads`) is stored only in `Title`, because a column named `id` collides with the built-in `ID`. Set `Title` to *required*, *indexed* and *enforce unique values*.
- **Text stays text.** Dates (`YYYY-MM-DD`), timestamps (ISO 8601) and JSON are stored as text, exactly as the app writes them. Do not use Date, Choice, Lookup, Person or Yes/No columns.
- **Required.** Mark no column as required in SharePoint (except `Title`). The app validates everything itself, and a required column would break loading of old rows from the export.
- **Indexes.** Index the columns marked *index* (used to filter). Lists will grow past the 5,000 item view threshold (the journal first); reading them needs indexed filters or paging.
- **Permissions.** Break inheritance where the read or write group differs from the site. Every user who writes must have *Contribute* on that list. Permissions must be set on the list itself: hiding a list in the app is not enough.
- `file_chunks` of the old database is not a list. File content goes into the document library (see `files`).

## Summary

| Table | SharePoint | Key | Who may read | Who writes through the app |
|---|---|---|---|---|
| `users` | list `it_users` | `email` (in Title) | Every user of the app | Every user of the app (Contribute) |
| `projects` | list `it_projects` | `id` (= Title) | Every user of the app | Every user of the app (Contribute) |
| `steps` | list `it_steps` | `project_id` + `step_id` (in Title) | Every user of the app | Every user of the app (Contribute) |
| `log` | list `it_log` | auto id (item ID) | Every user of the app | Every user of the app (Contribute) |
| `settings` | list `it_settings` | `key` (in Title) | Every user of the app | The integration manager |
| `files` | document library `it_files` | auto id (item ID) | Every user of the app | Every user of the app (Contribute) |
| `history` | list `it_history` | auto id (item ID) | Every user of the app | Every user of the app (Contribute) |
| `feedback` | list `it_feedback` | auto id (item ID) | Every user of the app | Every user of the app (Contribute) |
| `leads` | list `it_leads` | `id` (= Title) | Only the integration manager, sales (body מכירות), management (body הנהלה) and users with role viewer | The integration manager and sales |
| `templates` | list `it_templates` | `step_id` (in Title) | Every user of the app | The integration manager |

## `users` → list `it_users`

Users, their body and role, and join requests waiting for approval (pending = 1).

- Key: `email`, also in `Title`
- Read: Every user of the app
- Write: Every user of the app (Contribute)
- Every user writes here: a new user creates his own join request (pending = 1), and every user sets his own `guide_done`. SharePoint cannot restrict this per column, so a user with SharePoint access could change his own role directly. Consider item-level permissions or a flow for approval if that matters; the app itself enforces the rules.

| Internal name | SharePoint type | Notes |
|---|---|---|
| `email` | Single line of text (255) | part of the key (also in Title) |
| `name` | Single line of text (255) |  |
| `body` | Single line of text (255) |  |
| `role` | Single line of text (255) |  |
| `created_at` | Single line of text (255) |  |
| `guide_done` | Number (0 decimal places) |  |
| `pending` | Number (0 decimal places) |  |
| `requested_by` | Single line of text (255) |  |

## `projects` → list `it_projects`

Integration projects.

- Key: `id`, stored only in `Title`
- Read: Every user of the app
- Write: Every user of the app (Contribute)

| Internal name | SharePoint type | Notes |
|---|---|---|
| `id` | `Title` (built in) | do not create a column named id: it collides with the built-in ID. The key is the Title |
| `name` | Single line of text (255) |  |
| `start` | Single line of text (255) |  |
| `created_by` | Single line of text (255) |  |
| `created_at` | Single line of text (255) |  |

## `steps` → list `it_steps`

State of every step of every project. One item per (project, step) that was ever touched.

- Key: `project_id`, `step_id`, also in `Title` as `project_id|step_id`
- Read: Every user of the app
- Write: Every user of the app (Contribute)

| Internal name | SharePoint type | Notes |
|---|---|---|
| `project_id` | Single line of text (255) | index, part of the key (also in Title) |
| `step_id` | Single line of text (255) | index, part of the key (also in Title) |
| `status` | Single line of text (255) |  |
| `start` | Single line of text (255) |  |
| `end` | Single line of text (255) |  |
| `ball` | Single line of text (255) |  |
| `exp` | Number (0 decimal places) |  |
| `approved_at` | Single line of text (255) |  |
| `approved_by` | Single line of text (255) |  |
| `updated_by` | Single line of text (255) |  |
| `updated_at` | Single line of text (255) |  |
| `still_at` | Single line of text (255) |  |
| `plan_min` | Number (0 decimal places) |  |
| `plan_max` | Number (0 decimal places) |  |
| `plan_start` | Single line of text (255) |  |

## `log` → list `it_log`

Project journal: every action and note. The order of IDs is the display order.

- Key: `id` = SharePoint item ID (auto id)
- Read: Every user of the app
- Write: Every user of the app (Contribute)

| Internal name | SharePoint type | Notes |
|---|---|---|
| `id` | item `ID` (built in) | do not create |
| `project_id` | Single line of text (255) | index |
| `ref` | Single line of text (255) |  |
| `d` | Single line of text (255) |  |
| `t` | Multiple lines of text (plain text, not rich text, no append) |  |
| `kind` | Single line of text (255) |  |
| `by` | Single line of text (255) |  |
| `at` | Single line of text (255) |  |

## `settings` → list `it_settings`

Shared settings. Two items: key 'holidays' (JSON array of dates) and key 'plan' (JSON object of baseline overrides).

- Key: `key`, also in `Title`
- Read: Every user of the app
- Write: The integration manager

| Internal name | SharePoint type | Notes |
|---|---|---|
| `key` | Single line of text (255) | part of the key (also in Title) |
| `value` | Multiple lines of text (plain text, not rich text, no append) | JSON text |

## `files` → document library `it_files`

Attachments of steps, and the general document library (project_id = _library).

- Key: `id` = SharePoint item ID (auto id)
- Read: Every user of the app
- Write: Every user of the app (Contribute)
- This is a **document library**, not a list. The file itself is the content (it replaces the old `file_chunks` table). The columns below are metadata columns of the library. Stored file names must not collide; the display name is the `name` column. Members of a body upload "returned" files, so every user needs Contribute.

| Internal name | SharePoint type | Notes |
|---|---|---|
| `id` | item `ID` (built in) | do not create |
| `project_id` | Single line of text (255) | index |
| `step_id` | Single line of text (255) | index |
| `name` | Single line of text (255) |  |
| `size` | Number (0 decimal places) |  |
| `by` | Single line of text (255) |  |
| `at` | Single line of text (255) |  |
| `return_body` | Single line of text (255) |  |
| `reply_to` | Number (0 decimal places) | index |

## `history` → list `it_history`

Undo history: the state of a step before each change.

- Key: `id` = SharePoint item ID (auto id)
- Read: Every user of the app
- Write: Every user of the app (Contribute)

| Internal name | SharePoint type | Notes |
|---|---|---|
| `id` | item `ID` (built in) | do not create |
| `project_id` | Single line of text (255) | index |
| `step_id` | Single line of text (255) | index |
| `grp` | Single line of text (255) | index |
| `prev` | Multiple lines of text (plain text, not rich text, no append) | JSON text |
| `after_at` | Single line of text (255) |  |
| `label` | Multiple lines of text (plain text, not rich text, no append) |  |
| `email` | Single line of text (255) | index |
| `undone` | Number (0 decimal places) | default 0 |

## `feedback` → list `it_feedback`

Feedback sent from the app.

- Key: `id` = SharePoint item ID (auto id)
- Read: Every user of the app
- Write: Every user of the app (Contribute)
- Only the integration manager reads feedback in the app. Optional: set the list's item-level permissions to "Read items that were created by the user", and give the manager Full Control.

| Internal name | SharePoint type | Notes |
|---|---|---|
| `id` | item `ID` (built in) | do not create |
| `email` | Single line of text (255) | index |
| `name` | Single line of text (255) |  |
| `body` | Single line of text (255) |  |
| `tab` | Single line of text (255) |  |
| `text` | Multiple lines of text (plain text, not rich text, no append) |  |
| `at` | Single line of text (255) |  |
| `done` | Number (0 decimal places) | default 0 |

## `leads` → list `it_leads`

Customers: expected volume, revenue and the four milestones. RESTRICTED.

- Key: `id`, stored only in `Title`
- Read: Only the integration manager, sales (body מכירות), management (body הנהלה) and users with role viewer
- Write: The integration manager and sales
- **Restricted list.** Break permission inheritance. Grant Read and Contribute only to the integration manager, the sales group, the management group and the users with role viewer. Everyone else must get "access denied" when opening the list in SharePoint directly. The app treats a refused read as an empty pipeline.

| Internal name | SharePoint type | Notes |
|---|---|---|
| `id` | `Title` (built in) | do not create a column named id: it collides with the built-in ID. The key is the Title |
| `name` | Single line of text (255) |  |
| `project_id` | Single line of text (255) | index |
| `state` | Single line of text (255) |  |
| `vol_now` | Number (0 decimal places) |  |
| `vol_min` | Number (0 decimal places) |  |
| `vol_max` | Number (0 decimal places) |  |
| `mix` | Single line of text (255) |  |
| `revenue` | Number (0 decimal places) |  |
| `go_live` | Single line of text (255) |  |
| `court` | Single line of text (255) |  |
| `next_step` | Multiple lines of text (plain text, not rich text, no append) |  |
| `notes` | Multiple lines of text (plain text, not rich text, no append) |  |
| `commercial` | Single line of text (255) |  |
| `contract` | Single line of text (255) |  |
| `live_at` | Single line of text (255) |  |
| `created_by` | Single line of text (255) |  |
| `created_at` | Single line of text (255) |  |
| `updated_by` | Single line of text (255) |  |
| `updated_at` | Single line of text (255) |  |
| `ms` | Multiple lines of text (plain text, not rich text, no append) | JSON text |
| `vol_text` | Multiple lines of text (plain text, not rich text, no append) |  |
| `volm_min` | Number (0 decimal places) |  |
| `volm_max` | Number (0 decimal places) |  |
| `waiting_on` | Single line of text (255) |  |
| `need` | Multiple lines of text (plain text, not rich text, no append) |  |
| `mgmt_notes` | Multiple lines of text (plain text, not rich text, no append) |  |
| `vol_conf` | Single line of text (255) |  |
| `vol_horizon` | Single line of text (255) |  |

## `templates` → list `it_templates`

Mail templates per step (subject and text).

- Key: `step_id`, also in `Title`
- Read: Every user of the app
- Write: The integration manager

| Internal name | SharePoint type | Notes |
|---|---|---|
| `step_id` | Single line of text (255) | part of the key (also in Title) |
| `subject` | Single line of text (255) |  |
| `body` | Multiple lines of text (plain text, not rich text, no append) |  |
| `file_ids` | Single line of text (255) | JSON text |
| `by` | Single line of text (255) |  |
| `at` | Single line of text (255) |  |
