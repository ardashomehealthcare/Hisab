# Hisab — Caretaker Services Manager

A simple calculator + employee database for a 2-partner caretaker services company.
Runs fully in the browser, saves entries on the device and shows their save status, and
sends entries to **your Google Sheet** when signed in and connected.

## What it does

| Section | What you enter |
|---|---|
| **Employees** | Name, phone, monthly / per-day wage, wage amount, 24 hr / 12 hr duty — **24 hr: duty start time • 12 hr: ☀️ day or 🌙 night duty** — joining date, client name |
| **Leave Entry** | One form: pick the employee and the leave start (time option appears for 24-hr duty) — a **Substitute box sits right below in the same form**: type any name (new/temporary OK), add a Wage per day if they're not in Employees, and one Submit saves leave + substitute together. Select an employee who is **already on leave** and the same form shows their status, a substitute type bar and the **🤝 Join duty** button (also in the live On-leave card below). On join duty the leave days are totalled automatically (24-hr shifts: 8 AM → next day 8 AM = 1 day, from the substitute's own start time), every substitute's duty **ends automatically** and their **salary is calculated automatically** (daily: rate × days • monthly: wage ÷ days-in-month × days) — record it as paid in one tap; it lands in All Records, Profit/Loss and the salary balance. Running substitute salaries are shown live while they cover |
| **Money Entry** | Client payment received — the client is selected from the client names saved on Employees • **Auto-generated invoice** (invoice #, date, amount + amount-in-words, employee, mode — only client name, address & WhatsApp number are editable; round **PAID stamp** with the company name on the border + date; the bottom line is just **Thank you**; print / save as PDF, and re-print any past invoice from All Records) • **📲 Send on WhatsApp** — the invoice goes as an **image**: on a phone (**Android Chrome / iPhone Safari**) the **share sheet opens with the image already attached and your message as the caption under it** — pick WhatsApp → the client → press **Send** yourself; nothing is sent by the app, and a copy of the image is still saved to the device. WhatsApp's own chat link can carry text only, so a device without file sharing (desktop / old browser) keeps the other way: the image is saved and **WhatsApp opens directly on their number** with the message typed — just attach the saved picture (number saved per client and auto-filled next time — a number saved **without 91** still opens the right chat, the app adds the country code itself; if no number is saved the app asks for it once and remembers it). There is also a **🖼 Save as image** button to keep the PNG anytime • Payment given to employee (with date) — with its own **🧾 Generate receipt** button — a **paid-only** receipt (receipt #, payment type, salary period, **amount paid** + amount-in-words, and the **leave period** if the employee had leave in that period, PAID stamp; **no salary calculation, no balance**; print / save as image / 📲 Send on WhatsApp) and a **payment screenshot** attachable right in the form or on the receipt — always offered, **Cash included** (UPI / bank proof, or a photo of a cash payment) — which prints on the receipt and is saved with the payment, previewed right under the form and updating as you edit (the salary working still goes to the Sheet's summary/balance columns) • Other expenses — each with its **own Submit button**, **no field is compulsory** |
| **Salary Calculator** | Pick employee + a date range (From → To). **The list has every person on the app**: active employees, employees whose duty ended (marked “— duty ended”), and every substitute / Duty-&-Leave-only person (marked “— not in Employees”) — a substitute is paid from the rate on their own duty rows even with no Employees row; one click takes them to the Employees tab to save the wage permanently (From date auto-fills to their first substitute duty). The From date auto-fills to the employee's **last paid salary** date (or joining date). Shows full employee details, duty/leave days, salary, complete payment history for the range, and balance to pay. Monthly employees: per-day pro-rata (wage ÷ days-in-month × duty days, summed across any months in the range) — a full month with no leave equals full salary. Per-day employees = rate × duty days. Leave days deducted. For 24-hr duty employees a time option appears so days are counted by 24-hour shifts (8 AM → next day 8 AM = 1 day). **Auto-generated salary payment receipt** (same style as the client invoice, with the PAID stamp): receipt #, date, duty & leave details exactly like the copy message, salary, amount paid, balance, amount-in-words — plus a **payment screenshot** (UPI / bank transfer proof, or a photo of a cash payment) attached to the receipt whenever you have one. Preview first, then print / save as PDF, or **📲 Send on WhatsApp** — same as the client invoice: the **share sheet opens with the receipt image already attached and the message as its caption** (pick WhatsApp → the employee → Send; a copy of the image is saved), and on a device without file sharing the image is saved and the chat opens directly on the employee's saved number instead (a substitute not in Employees is asked for their number once on the spot — it is remembered for next time — or the contact chooser picks the chat), plus **🖼 Save as image**; re-print any past receipt from All Records. |
| **Profit / Loss** | Per calendar month: Received − Employee payments − Expenses, split **50-50 between the two partners** |
| **All Records** | Every saved entry, filter by employee/month, delete entries, download / import JSON backup |

## Device storage, offline use and updates

- **Before updating an existing phone:** close other old Hisab tabs, download a JSON
  backup of the records, and keep separate copies of important payment screenshots.
  The JSON backup and Google Sheet do **not** include screenshots.
- On the first start of this version, the five tables, pending deletions and receipt
  screenshots are copied from the old browser storage to **IndexedDB**. They are
  committed together before the old keys are removed. The app waits for this before
  showing editable records or pulling the Sheet. No Sheet tabs or columns are added
  or rearranged by this change.
- The banner reports **Saving** / **Saved** and, where supported, an approximate
  storage meter for the whole site (including cached files). Browser quotas can
  change and a save can fail before the meter is full. If saving fails, keep the tab open,
  download the current records, free storage and press **Retry saving**. The JSON
  download contains records, not screenshots. If another tab has newer data, the
  app refuses to overwrite it: download the current records, close the other tabs,
  reload, and reconcile the backup. Do not clear browser/site data to fix an error.
- IndexedDB is subject to browser quota and eviction; it is not a replacement for
  backups. If the browser has no IndexedDB support and this device has not migrated,
  Hisab uses limited localStorage instead. Once migrated, an unavailable database
  blocks startup rather than silently opening a stale copy. Google settings, token,
  theme and other small preferences continue to use localStorage.
- On **HTTPS or localhost**, a service worker saves the app shell after an online
  visit. Wait for **Offline app ready** before disconnecting; then the app can
  reopen offline and use its on-device records.
  Google sign-in, Sheet sync, remote fonts and the external image-rendering library
  still require a network unless the browser happens to have them cached. The
  shipped data file and Google/API responses are not cached by the worker. A supported
  browser offers an **Install app** button; on iPhone use Share → Add to Home Screen.
- A new shell waits for **Update now**; save open forms and finish sync before
  accepting. The app reloads only after its pending device saves complete. The
  classic split scripts can still run from `file://` where the browser permits local
  storage, but service workers and Google sign-in are unavailable there.

### Code layout and tests

`index.html` holds the page, `css/app.css` the styles, and `js/` holds storage,
Sheet sync, employee/leave, money, salary, billing, records and startup scripts.
`sw.js` caches only the versioned shell. The site remains static: **no build step or
backend is required**. For development, run `npm ci` and `npm test` (Node 20+).
With a local Chromium installed, `CHROME_PATH=/path/to/chromium npm run test:browser`
exercises real migration, offline use and the update flow. Never point tests at a
real Google account or Sheet.

When releasing app changes, update `APP_BUILD` in `js/core.js`, the shell cache name
and asset versions in `sw.js`, and the matching versioned `css/` and `js/` URLs in
`index.html` together. Bump the `config.js` URL in both files when that file changes.
This prevents different versions of the split files being mixed in an offline shell —
**and it is what makes a change reach a phone at all**: a release that forgets the bump
keeps its old cache name, so the worker's cache-first fetch answers every
`index.html` / `js/*.js?v=…` request from the already-saved shell and the new code
never runs (this is what hid PR #51's *All Time Total* card). `npm test` fails if
`CACHE_NAME`, the `?v=` tags in `index.html` and the shell list in `sw.js` disagree.

## How it works — every rule in one place

📖 **[HOW-IT-WORKS.md](HOW-IT-WORKS.md)** — the five tables (= the five Sheet tabs), how days and
24-hour shifts are counted, employee / leave / substitute / join-duty / end-duty logic, the salary
calculator step by step, Money Entry, client billing, Profit/Loss, the Google Sheets sync
(push & pull, column-name mapping), the data that ships with the app, and what is stored in the browser.

## Data included in the app

Hisab carries **`data/hisab-data.json`** — the employees, duty & leave rows, employee payments, client receipts and expenses. All app data has been cleared: the file **ships with the five tables empty** — the records are added **from your Google Sheet** (sign in and they are pulled in, or press **⬇ Load from Google Sheet**). It is only the **rows**: the app is not connected to any other spreadsheet, and nothing points at one — `config.js` still names the single Sheet Hisab writes into (`HISAB_SPREADSHEET_ID`).

| File | What it holds |
|---|---|
| `data/hisab-data.json` | The five tables — same columns as the Sheet tabs, **empty**; the Sheet's rows are added after sign-in |
| `tools/stamp-image.test.mjs` | The stamp-in-the-image tests (`node tools/stamp-image.test.mjs`): runs the real render code from the split app scripts against a stub DOM and pins down that the round **RECEIVED / PAID stamp is painted into every saved / shared image** — drawn once onto the finished canvas at its own screen position, −12° angle and 0.92 opacity, with html2canvas's leftover context transform reset first, the serialized copy free of the layout CSS that used to blank it out, and both 🖼 and 📲 going through that path. 39 assertions. |
| `tools/whatsapp-share.test.mjs` | The 📲 WhatsApp share tests (`node tools/whatsapp-share.test.mjs`): runs the real share code from the split app scripts against a **mock share sheet** in Node — no phone, nothing is sent anywhere. It pins down both ways of sending: on a phone that can share files the share sheet opens with the invoice / receipt image **already attached** and the message as its **caption under it** (nothing is sent until **Send**, a copy of the image is still saved to the device, and closing the sheet sends and opens nothing); a refused share falls back to the `wa.me` chat link; a desktop/old browser keeps the old way (image saved, chat opens directly on their number with the message typed); and the "Number not saved" note only ever appears in the chat-link path — never in a client's caption. |
| `tools/money-receipt.test.mjs` | The Money-Entry receipt tests (`node tools/money-receipt.test.mjs`): runs the real split scripts in Node and pins down that a receipt generated from the **Money Entry** employee payment form carries **only the amount paid** — no salary line, no duty or salary working, no balance — while still listing the **leave period** when the employee had leave, the Salary Calculator receipt keeps its full salary working, a re-print from All Records stays as the payment was made, and the payment screenshot option is always offered (Cash included), reaches the receipt from the form, and is stored with the saved payment. 65 assertions. |
| `tools/client-billing.test.mjs` | The client 24-hour billing tests (`node tools/client-billing.test.mjs`): runs the real split scripts in Node and proves a **client on a 24-hour duty is billed by its hours**, exactly like the employee salary — `days = hours ÷ 24`, month by month (a shift counts in the month it starts in), leave taken out and a substitute put back, the old calendar rule kept when no duty time is saved, and the client invoice carrying the same duty block as the salary receipt. 51 assertions. |
| `tools/sync-engine.test.mjs` | The sync engine's tests (`node tools/sync-engine.test.mjs`): runs the real split scripts against a **mock Sheets API** in Node — no Google account, nothing is sent anywhere. It is what proves the important rules: a push never clears a tab, a phone holding 3 rows cannot delete the 500 it has never seen, an empty Sheet cannot empty a device, a cleared device cannot push, a delete removes exactly its own row, one entry saved while a push runs lands in the Sheet **once**, and **📥 Add missing records** adds only what the Sheet lacks — never an old copy over a newer one. |

* **The data comes from the Sheet.** Sign in with Google and the Sheet's rows are added on the device (pulled automatically on every start; **⬇ Load from Google Sheet** takes the Sheet as-is). While the file is empty there is nothing bundled to load — a new phone starts clean and fills from the Sheet.
* **📥 Add missing records** (*All Records*) — while this file is empty (as now) it asks for a Hisab file on the phone: a *⬇ backup*, or an older copy of this records file. It **reads your Google Sheet first**, shows how many records are missing per tab, asks, and adds **only those**. Nothing is replaced or deleted, nothing the Sheet already has is added twice, and an old copy never goes over a newer one. If the Sheet cannot be read, nothing is added at all. (If this file carries records again, 📥 offers those the same way.)
* **Employee entries are separate by ID** — adding the same name on the same or a different client creates a new row; ✎ edits the selected row. Name-based screens default to the newest active assignment. Backup imports match employee IDs (legacy ID-less employees fall back to name), so distinct IDs with the same name are kept. Other transactions still dedupe by person/client + date + amount when importing.
* **One thing it cannot know:** a record deleted *after* the file was made, whose deletion has already reached the Sheet, comes back when the file is added — delete it again.
* Added records are marked *not sent yet*, so **🔄 Push app data to Sheet** writes them into your own Sheet when you are ready.
* The file is a plain Hisab backup (the same shape as *⬇ Download backup (JSON)*), so you can also edit it, or add it on a phone with **📥 Add missing records**. (*⬆ Import backup (JSON)* is different: it **replaces** everything on the phone, so records changed since go back to the file's version when you push, and entries typed in again are sent twice.)

> ⚠️ If rows are put back into this file (names, wages, client numbers/addresses): on a **public** GitHub repo they are readable by anyone — keep the repo private or the file empty if the app is public.

## Clearing the app data

The books live in **two** places — **this device** and **your Google Sheet** — so *All Records* → **🗑 Clear app data** opens a dialog that shows how many records are on the device and asks which of the two to empty:

| Choice | What is deleted | What is kept |
|---|---|---|
| **This device only** | Every record, the saved receipt images and the remembered WhatsApp numbers on this device | The whole Google Sheet — **⬇ Load data FROM Sheet** (or **⬆ Import backup**) brings the books back any time |
| **This device *and* the Google Sheet** | The same, **plus** every row inside the five tabs of the Sheet (the tabs keep only their column headings) | Nothing — recoverable only from Google Sheets → **File → Version history** |

* **The Sheet is emptied first.** If Google refuses before clearing starts, the device copy is kept. If a network/API error occurs part-way through clearing multiple tabs, check the Sheet: some tabs may already have been cleared.
* **A cleared device stays cleared.** The wipe leaves a dated note in the browser (`hisabDeviceCleared`) that switches the automatic pull **off**, so the next time the app opens the rows do **not** come back from the Sheet — this is what made the old *Clear all data* look like it had not worked. An amber note on *All Records* and on the *Google Sheet* tab shows the cleared state with two buttons: **⬇ Load data FROM Sheet** (brings the books back and resumes the pull) and **↩ Turn the automatic pull back on** (resumes without loading). An imported backup never switches the pull back on, so nothing overwrites it behind your back.
* **Download a backup first** — the dialog has a **⬇ Download backup first** button that saves all five tables as one JSON file.
* **Emptied the Sheet by accident? It is recoverable.** (1) **Reload both phones first** (an older cached copy still writes the old way — compare 📱 *App version* on the *Google Sheet* tab); (2) if a phone still shows yesterday's rows, press **🔄 Push app data to Sheet** once — the merge adds back only what the Sheet is missing; (3) if not, on a computer use Google's own **File → Version history → See version history** → pick the version from just before the wipe → **Restore this version** (whole file, all five tabs); (4) from a file — a JSON backup downloaded earlier, or an older copy of `data/hisab-data.json` from the project's history — use *All Records* → **📥 Add missing records** and pick the file: it reads the Sheet first and adds only what the Sheet is missing (nothing doubled, no later change undone), then press **🔄 Push app data to Sheet**. Full walkthrough: HOW-IT-WORKS §12.2.
* **A wipe can no longer spread.** The old build emptied the tabs and wrote that phone's few rows; every other phone then read its own rows as “deleted on another phone” and threw them away. Now a pull that would remove **six rows or more *and* a third of a tab at once** is read as a wipe, not as deletions: the rows are kept, marked *not sent yet*, and an amber notice says so — one press of **🔄 Push app data to Sheet** puts them back. Single deletions still travel between the phones as before (HOW-IT-WORKS §12.3).
* **🔄 Push app data to Sheet is refused on a cleared device.** It used to ask “overwrite anyway?” and then rewrite the Sheet from a device that holds almost nothing — which is how a push after a clear could empty the books. Now it says *nothing was written* and points at **⬇ Load data FROM Sheet** / **↩ Turn the automatic pull back on**.

## How to run

Host it anywhere — GitHub Pages works great (sign-in with Google needs a proper `https://` address, so hosting is required for the Sheet sync; opening the file directly still works for on-device saving only).

## Connect Google Sheets — Google OAuth (one time, ~5 min)

The app talks to your Google Sheet **directly from the browser with Google's official OAuth sign-in** — there is no shared URL to hand out, nothing to host, and no "Anyone with the link" access. Each partner signs in with their own Google account, and Google itself checks that the account may edit the spreadsheet.

The main spreadsheet is set in `config.js`: `HISAB_SPREADSHEET_ID = '1VV5TZyNEpBHS6gnaBU7XujuBdtzBEQwqofMmHzmKFAY'` — your existing sheet, existing data, existing tabs. An optional second Sheet can be set as `HISAB_BACKUP_SPREADSHEET_ID` (leave it empty until you make and share a backup Sheet).

### One-time setup (admin, in Google Cloud Console)

📖 **[SETUP-GUIDE.md](SETUP-GUIDE.md)** — plain-language setup and fixes, organised by the message you saw.
📖 **[SETUP-GOOGLE-CONSOLE.md](SETUP-GOOGLE-CONSOLE.md)** — the same steps with a **direct link to every console page** (project, Sheets API, consent screen, test users, clients, Workspace admin), and the error → step table.

1. Open <https://console.cloud.google.com/cloud-resource-manager> → create (or pick) a project, e.g. *Hisab*; copy its **Project ID**.
2. <https://console.cloud.google.com/apis/library/sheets.googleapis.com> → **Enable** the **Google Sheets API**.
3. <https://console.cloud.google.com/auth/overview> — the consent screen is now **Google Auth Platform** (the old “OAuth consent screen” menu item is gone). In **Audience** (<https://console.cloud.google.com/auth/audience>) pick **Internal** (Google Workspace only — every partner must sign in with a work address) or **External** and add each partner under **Test users**; **Publish app** removes the test-user list.
4. <https://console.cloud.google.com/auth/clients> → **Create client** → **Web application**.
5. **Authorised JavaScript origins** → add the exact origin where the app is served, e.g. `https://ardashomehealthcare.github.io` (add `http://localhost:8000` as well for local testing). Sign-in only works from a listed origin.
6. Copy the **Client ID** (ends in `.apps.googleusercontent.com`) → paste it into **`config.js`** as `HISAB_GOOGLE_CLIENT_ID` (or into the box in the app's **Google Sheet** tab).
7. Share the main Google Sheet with your partner as **Editor**, then in the app → **Google Sheet** tab → **🔐 Sign in with Google** → **Allow**. Done.

### Optional second Google Sheet backup

1. Make a second empty Google Sheet with **🆕 New empty Sheet** in the app's **Optional backup Google Sheet** box (or open <https://sheet.new>).
2. Share that Sheet with the Google account used by Hisab as **Editor**.
3. Paste its address in **Optional backup Google Sheet** → **💾 Use this backup Sheet**.
4. Press **💾 Backup app data to second Sheet** whenever you want a complete copy. This backup is **upload-only**: Hisab clears and replaces the backup tab rows with the current device snapshot; it never imports rows from the backup Sheet into the app. If you want the copy after each main-Sheet write or push, tick **Also update this backup after every successful main-Sheet write or push**. The backup is separate, so a failed backup does not stop or undo the main write.

The app auto-creates tabs on first sign-in: `Employees`, `DutyLeave`, `EmployeePayments`, `ClientReceipts`, `Expenses` — every submit lands in its respective tab. (DutyLeave also stores open leaves, join-duty dates and substitutes — substitute rows have the covering employee in `empName` and the employee on leave in the `forEmp` column.) Anything already in those tabs is read as-is — no migration needed.

### The records included in the app — column for column

The records file (`data/hisab-data.json`) is simply **the app's own books** — the five tables in
the standard column layout — and it ships **empty**: all app data has been cleared, and the
records are added **from your main Google Sheet** after sign-in (the automatic pull on start, or
**⬇ Load from Google Sheet**). The main Sheet (`HISAB_SPREADSHEET_ID` in `config.js`) remains the
collaborative source of truth. An optional second Sheet (`HISAB_BACKUP_SPREADSHEET_ID`) is an
**upload-only** safety copy: configure it on the **Google Sheet** tab, then press **💾 Backup app
data to second Sheet** whenever required. Hisab never loads this backup Sheet into the app; it
replaces its app-managed rows with the current device snapshot. You can turn on automatic backup
after every successful main-Sheet write or push. Backup failure never rolls back a successful
main-Sheet write. On the main Sheet, **🔄 Push app data to Sheet** brings the device and main Sheet
together row by row (by `id`) and writes only what differs; tabs are never cleared.

### The Sheet layout — column for column

This is the **arrangement the app writes into** — the column order of every tab:

* **Reading is by column name.** The app reads the Sheet's own header row every time it loads, so a Sheet that is still in an older arrangement (or that has an extra column of your own) is read correctly, and a single new entry is still appended under the right headings.
* **A row that was written in an older column order is recognised and read that way.** The three arrangements this app has used are known to it (`LEGACY_LAYOUTS`): Employees before the client columns existed, DutyLeave before `wageType` / `wageAmount`, and **ClientReceipts before `clientPhone` moved from the last column to position 3**. A row is spotted by what its cells *are* — a saved-at stamp where a payment mode belongs, a date-only cell where a name belongs — and then read with the arrangement it really holds. This is what puts money received back under **Amount** (instead of under **Date**) and the payment mode back under **Mode** (instead of the saved date) on a Sheet that was written half-way through a column change.
* **Records already on a device repair themselves** at start-up: a receipt that was read while the columns were out of step is put back in its right columns, marked *not sent yet*, and the *Google Sheet* tab says so.
* **Every write touches ONE row — a tab is never cleared.** A new entry is appended as one row, an edited entry rewrites its own row (`values:batchUpdate` on `<Tab>!A<row>`), a deleted entry removes its own row (`deleteDimension`). `values:clear` is not used by the sync at all any more — the one place it still exists is **🗑 Clear app data → *this device and the Google Sheet***, which is a deliberate wipe with two confirmations. The row to delete is found **by its own `id`** in the Sheet right before the delete, so rows that moved in the meantime cannot make the app delete the wrong one.
* **A push reads and merges first, then writes only what differs.** Press **🔄 Push app data to Sheet** (on the *Google Sheet* tab and in *All Records*) and it reads all five tabs, merges them with this device by `id` — this device wins for its unsent changes, the Sheet's copy wins for anything newer there, rows only the Sheet has are kept, rows only this device has are added — and then writes just those rows. A phone that holds 3 rows can no longer delete the 500 it has never seen. One push runs at a time, and a push whose books already match writes nothing at all.
* **An empty Sheet never empties a device, and a cleared device never writes.** If a tab comes back empty while this device holds rows, the rows are kept, marked *not sent yet* and the app says so — pressing the push puts them back. A device that was deliberately **cleared** refuses to push instead of overwriting the Sheet with nothing.
* **Each row carries `updatedAt`** (an ISO stamp used for per-row conflict resolution). The app appends missing optional metadata columns to older Sheets without moving existing columns. When both phones hold the same row, the newer stamp wins — the last write wins *per row*, not per Sheet.
* **Rows in an older column order are repaired by the same push.** The app reads them with the arrangement they really hold (see below) *and* rewrites those rows in the Sheet's own current order when you press 🔄 Push — one row at a time, nothing deleted. The app tells you on the *Google Sheet* tab when a tab is still in the old arrangement or has rows in an older order.
* If the Sheet does not have a column the app needs at all, the app says which one — it never guesses and never shifts values into the wrong column.

| Tab | Columns (A → …) |
|---|---|
| **Employees** | `id` • `name` • `phone` • `wageType` • `wageAmount` • `dutyHours` • `dutyTime` • `joinDate` • `clientDutyStartDate` • `client` • `clientPhone` • `clientDeal` • `savedAt` • `createdAt` • `updatedAt` |
| **DutyLeave** | `id` • `empName` • `type` • `from` • `fromTime` • `to` • `toTime` • `days` • `client` • `savedAt` • `forEmp` • `wageType` • `wageAmount` • `reason` • `notes` • `employeeIds` • `createdAt` • `updatedAt` |
| **EmployeePayments** | `id` • `empName` • `date` • `amount` • `payType` • `mode` • `savedAt` • `periodFrom` • `periodTo` • `invoiceNo` • `summary` • `balance` • `updatedAt` |
| **ClientReceipts** | `id` • `client` • `clientPhone` • `date` • `amount` • `empName` • `mode` • `savedAt` • `clientAddress` • `invoiceNo` • `dealAmount` • `updatedAt` |
| **Expenses** | `id` • `item` • `date` • `amount` • `savedAt` • `updatedAt` |

Where each value comes from:

* **`updatedAt`** is an ISO stamp (`2026-09-25T09:12:33.114Z`) the app writes on every change to a
  row. It is what makes two partners safe on one Sheet — when both phones hold the same row, the
  newer stamp wins. New optional metadata columns (`createdAt`, `employeeIds`) are appended to older
  Sheets on first write; existing columns are never moved.

* **Employees** — every *Add employee* submit makes a separate row, even for a repeated name/client; **✎** edits the selected row by ID. The last three client boxes are `clientDutyStartDate`, `clientPhone` and `clientDeal`; typing a client name can fill its phone/deal from the latest receipt. `createdAt` records when that assignment row was added.
* **DutyLeave** — a substitute row carries the covering person in `empName`, the person on leave in `forEmp`, `daily` in `wageType` and the substitute's wage in `wageAmount`; an **End employee duty / End client duty** row carries affected employee row IDs in `employeeIds`, plus `Assignment completed` in `reason` and the corresponding end-duty text in `notes`.
* **12-hour duty has no day/night column in the new layout** — the ☀️ day / 🌙 night choice travels in `dutyTime` (that column only holds a start time for 24-hour duty) and comes back as day/night duty on every device. While a Sheet still has the older `dutyShift` column, that column keeps being filled as well.
* Nothing is dropped while your Sheet is still in the older arrangement: the app also keeps filling the old `dutyShift` (Employees) and `byShifts` / `subWage` (DutyLeave) columns until the tabs are rewritten.
* Amounts and dates are written as **plain text** (`RAW`), so nothing is re-typed by Google Sheets and what you entered is what comes back.

### What every column drives

The app calculates from the columns, so a row typed straight into the Sheet works the same as one entered in the app:

| Column | What it decides |
|---|---|
| `Employees.wageType` + `wageAmount` | The salary rule: per-day = rate × duty days • monthly = wage ÷ days-in-month × duty days, summed across months |
| `Employees.joinDate` + `clientDutyStartDate` | **When duty starts** — the earlier of the two. The salary's *From* date and the "count duty" window use it, and the client bill starts there |
| `Employees.dutyHours` + `dutyTime` | 24-hour duty → days counted as 24-hr shifts (8 AM → next day 8 AM = 1 day) |
| `Employees.client` • `clientDeal` • `clientPhone` | The client bill rate (deal), the client's WhatsApp number, and the *From* date of a client bill |
| `DutyLeave.type` | `leave` • `substitute` • `endEmployeeDuty` • `endClientDuty` — the app's whole duty/leave state |
| `DutyLeave.from` `fromTime` `to` `toTime` `days` | Day and shift counting; an empty `to` means the leave/substitute is still open. **Join duty** fills `to` + `days`; the substitute's duty is closed with the same dates and its salary is calculated at once |
| `DutyLeave.forEmp` | Who the substitute is covering (and who is on leave) |
| `DutyLeave.wageType` + `wageAmount` | The pay for **that** substitute duty: `daily` × days, or `monthly` pro-rata ÷ days-in-month. Empty → the person's Employees row is used |
| `DutyLeave.reason` + `notes` | Why a duty ended (`Assignment completed` by default — the app asks) and the leave note; both are shown again in the app's records |
| `endEmployeeDuty.to` / `endClientDuty.to` | **When duty stops** — the salary window closes on this date, so no salary accrues after it |
| `EmployeePayments.amount` / `date` / `periodFrom` / `periodTo` | What has been paid, and over which period (the Salary Calculator picks up from the last paid date) |
| `EmployeePayments.summary` / `balance` / `invoiceNo` | Written by the app: duty + leave days, the rule used, paid and balance left, plus the receipt number |
| `ClientReceipts.amount` / `date` | Money received; the client bill and Profit/Loss count these per month |
| `ClientReceipts.dealAmount` / `clientPhone` / `clientAddress` / `invoiceNo` | Saved with each receipt, and used to pre-fill the next invoice (deal, WhatsApp number, address) |
| `Expenses.amount` / `date` | Counted in the monthly Profit/Loss for the partners |


To use the same data on a second phone/computer: open the app there, press **Sign in with Google** once — from then on it **auto-loads the latest data from the Sheet every time it starts** (a pull never writes; you can still press **Load data FROM Sheet** to take the Sheet's rows as they are, or use the JSON backup export/import in All Records). Another partner can work at the same time: writes are per row, so their entries are merged in, not overwritten. Sign-in lasts about an hour per session; if it expires, the app keeps saving on the device and one tap on **Sign in with Google** (or any sync button) refreshes it silently.

### If Google refuses the sign-in — what each error means

Press **🩺 Check my Google setup** on the app's **Google Sheet** tab: it prints the exact origin Google must allow, the Client ID in use and where it came from (`config.js` or this device), whether the Sheet is reachable with your current sign-in, and the last error Google sent — with the numbered clicks to fix it (copyable, to send to whoever manages the Google account). The app also shows this guidance automatically whenever Google refuses something.

| What you see | What it means | What to do |
|---|---|---|
| **Error 401: invalid_client** (`flowName=GeneralOAuthFlow`) | Google does not know this **Client ID** at all. It is typed with one wrong character, cut short, it is actually the *Client secret* (starts with `GOCSPX-`), or the client/project was deleted. Not a password problem, and no data is lost. | Cloud Console → **APIs & Services → Credentials → OAuth 2.0 Client IDs** → open the **Web application** row → copy the **Client ID** with its copy icon. Paste it into the **Google OAuth Client ID** box in the app → **💾 Use this Client ID** → sign in. No Web application row (or Google still says invalid)? **Create credentials → OAuth client ID → Web application**, add the origin the setup check prints, and put the new ID in `config.js`. |
| **Access blocked: authorization error / `origin_mismatch` / “no registered origin” (Error 401: invalid_client)** | The address the app is served from is not in the client's *Authorised JavaScript origins* — Google knows the Client ID but does not allow this web address to use it. | Add exactly the origin shown by the setup check (e.g. `https://ardashomehealthcare.github.io`, plus `http://localhost:8000` for testing). `file://` can never sign in. |
| **`403: access_denied` / “The developer hasn't given you access to this app” / “Google hasn't verified this app”** | Google **accepted** the Client ID *and* the origin (those fail as `invalid_client` / `origin_mismatch`) and then refused the **Google account**. Causes: the consent screen is still in **Testing** and that address is not a **test user**; or it is **Internal** and a personal `@gmail.com` was used; or a Workspace admin policy blocks the client; or **Cancel** was pressed on the consent screen. | **OAuth consent screen → Publishing status**: add every partner under **Audience → Test users → + Add users**, or press **Publish app** (In production — the “unverified” warning is then normal, press Continue). Internal screen → sign in with the work address. Admin policy: **Security → Access and data control → API controls → App access control** → add the Client ID. Cancelled by mistake → sign in again and press **Allow** (clear a stuck grant at `myaccount.google.com/permissions`). |
| **`unauthorized_client`** | That Client ID is an Android / iOS / Desktop / TV client, not a web one. | Create a **Web application** client ID. |
| **“The caller does not have permission” (403)** | The account you signed in with cannot edit the Sheet. | Open the Sheet → **Share** → add that exact email as **Editor** → sign in again with it. Every partner needs their own Editor access. |
| **Sign-in works but no Sheet / no tabs appear** | Hisab **never creates a Google Sheet** — the Sheets API cannot create files. It creates the 5 *tabs* inside the Sheet named by `HISAB_SPREADSHEET_ID`, so if that ID is missing, wrong, or the Sheet isn't shared with the account you signed in with, nothing new shows up in Drive. | Create one Sheet once — **🆕 New empty Sheet** in the app's **Google Sheet to write into** box, or `sheet.new` — then paste its address in that box → **💾 Use this Sheet** → **🔐 Sign in with Google** again. Share it with every partner as **Editor**, and put the same ID in `config.js` so every phone writes to it. |
| **“Requested entity was not found” (404)** | `HISAB_SPREADSHEET_ID` in `config.js` is not a Sheet this account can open. | Copy the long string between `/d/` and `/edit` in the Sheet's own URL into the **Google Sheet to write into** box (fixes that phone instantly) or into `config.js` (fixes every phone). |
| **“Google Sheets API has not been used in project …”** | The API is not enabled in the project that owns the Client ID. | Library → enable **Google Sheets API** in that project, wait a minute, sign in again. |
| **`idpiframe_initialization_failed`, popup blocked/closed** | Google's window cannot open: in-app browser (WhatsApp/Instagram), blocked cookies, or pop-ups disallowed. | Open the link in Chrome/Safari directly, allow cookies + pop-ups for the site, sign in once and press **Allow**. |
| **Works on one phone but not another** — or it still fails after you *fixed* `config.js` | The browser is running an **old cached copy of `config.js`** and signs in with a Client ID the server no longer has, so Google answers `401: invalid_client` even though the file on GitHub is correct. | Press **🔄 Re-read config.js** in the red box on the Google Sheet tab (the app also re-reads it by itself whenever the settings look off, and adopts the server values). Or hard-reload: Ctrl+Shift+R / Cmd+Shift+R; iPhone Home-Screen icon → remove and add again. When you edit `config.js`, bump the `?v=` number on its `<script>` tag in `index.html` and the matching entry in `sw.js` so every device fetches the new copy. |
| **One phone shows corrected/new behaviour and another does not** (columns out of step, money under Date and the date under Mode) | That phone is running an **old cached copy of `index.html`**. Both phones talk to the same Sheet, so the new copy repairs the rows it finds in the old order on its next **🔄 Push app data to Sheet**, while an old copy can still write the mismatch back — and an old copy's push also *clears the tabs first*, which is what empties the Sheet. | On the **Google Sheet** tab, compare **📱 App version** (also printed by 🩺 *Check my Google setup*). If a phone shows an older version, reload the page — or close the app and open it again (iPhone Home-Screen icon: remove and add it again) **before** it writes anything. Then press **🔄 Push app data to Sheet** from either phone: the rows in the old order are rewritten in place, nothing is deleted. `APP_BUILD` in `js/core.js` is bumped with every release; accept a waiting app update before syncing. |
| **A feature was merged and is on GitHub Pages, but the website still looks the same** (no *Update now* bar either) | The release was published **without bumping the shell version**: `CACHE_NAME` in `sw.js` and the `?v=` tags in `index.html` were left at the previous tag (PR #51's *All Time Total* vs the site still at `20261128-4`). The old worker keeps serving its cache because the new `sw.js` is byte-identical, and a plain reload requests exactly the URLs that worker already owns — so neither the page nor a new worker appears. `?v=…` on the URL does not help, because `/Hisab/` always resolves to `index.html`. | Fix the release: bump `CACHE_NAME`, every `?v=` in `index.html` and the `sw.js` list, and `APP_BUILD` together, then push. On a phone that already has the old shell, reload once more — the new worker installs, the **Update now** bar appears (or the shell activates), and the page reloads with the new code. `npm test` now fails on a mismatched release tag. |

Signing in on one device never unlocks another: each phone/laptop signs in with its own Google account. **A wrong `config.js` Client ID used to be unfixable without re-uploading the code** — now the value typed on the device overrides `config.js` (the tag next to the box shows which one is live), and **↩ Use the one in config.js** hands control back to the file.
