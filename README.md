# Receipt Itemizer 🧾✨

Receipt Itemizer is a modern, responsive web application for splitting receipt costs from a photo, line by line. Using the Google Gemini 3.5 Flash Lite API, it extracts line items, assigns costs to different people, and handles tax adjustments automatically.

---

## 🔒 Security First: API Key Protection

To use the advanced AI features of Gemini for parsing receipt items, the application requires a Gemini API Key. To ensure your API key remains safe and is **never** pushed to GitHub:

1. **`.env` is ignored by Git**: The `.gitignore` file is pre-configured to ignore all local environment configuration files (`.env`, `.env.*`).
2. **Use the Template**: A template file named `.env.example` is provided in the repository.
3. **Local Setup**:
   - Copy `.env.example` to a new file named `.env`:
     ```bash
     cp .env.example .env
     ```
   - Open `.env` and insert your Gemini API key:
     ```env
     GEMINI_API_KEY=your_actual_api_key_here
     ```
4. **Per-user keys**: Any account can add its own Gemini API key from the settings panel. It is stored server-side, encrypted at rest with AES-256-GCM, and is never sent back to the browser — the app only ever reports whether a key exists.
5. **Capacity limits**: an instance holds at most `MAX_USERS` accounts (20 by default), and each non-admin account at most `MAX_RECEIPTS_PER_USER` receipts (20 by default). Registration past the account limit answers 403, as does saving past the receipt limit; editing or deleting existing receipts is unaffected. Admins are exempt from both, so a full instance never locks the owner out. A blank or malformed value falls back to the default rather than lifting the limit.
6. **Admin accounts and everyone else**: `ADMIN_EMAILS` lists the accounts that may spend the shared `GEMINI_API_KEY` from `.env` and use the Plaid integration. Every other account brings its own Gemini key and never touches the bank side. Who may hold an account at all is a separate switch: `ALLOWED_LOGIN_EMAILS` (a closed list; admins are always on it) or `ALLOW_PUBLIC_SIGNUP=true` (anyone). A production deployment refuses to start with neither. See [Admin and regular accounts](#-admin-and-regular-accounts) for what each tier can do.
7. **Rate limiting**: sign-in, registration, receipt scanning, item identification and the education-expense export are counted in Postgres, so one window is shared by every instance. In-memory counters sit in front of them as a free first line, but they cannot be the only line on a serverless host, where each instance keeps its own copy and a cold start forgets it.
8. **Account deletion**: any account can delete itself from **Settings**, with a password confirmation. That removes its receipts and photos too, which the database would otherwise keep (a receipt's owner link is `SetNull`, so deleting the user alone would orphan them).
9. **Row-level security**: every table has RLS enabled with no policies (migration `20260917120000`). The app connects as the table owner, which bypasses RLS, so nothing changes for it; on Supabase it means the project's REST API and anon key can read nothing, even before you close the API off in the dashboard.

---

## 🚀 Key Features

- **AI Receipt Parsing**: Gemini copies out what a receipt prints, and the server works out what it means by checking the lines against the printed total, so a discount comes off the right item once, however the store prints it. If the lines don't add up, the photo is read again. The split shows whether it matches the receipt, or by how much it is off. See [How a receipt is read](#how-a-receipt-is-read).
- **Only receipts are kept**: a photo that isn't of a receipt is turned away, and can't be saved with one.
- **Multiple Assignment Modes**:
  - **Split Evenly**: Distribute the cost of items equally among selected people.
  - **Split by Percentage**: Allocate item shares based on custom percentages.
  - **Split by Custom Amount**: Assign exact cost allocations to individuals.
- **Per-line People Assignment**: Each receipt line has a dropdown of the people you've added — check/uncheck to assign, choose even / percentage / custom-amount split per line.
- **Batch Select**: Tick several lines (or the header checkbox for all of them, shift-click for a run) and a bar appears above the table: one click puts a person on every selected line, clicking their name again takes them off, and the same bar marks the selection as food, ignores it, or identifies just those items. Escape clears the selection.
- **Tax Auto-Calculation**: Input tax and automatically distribute it proportionally based on each person's subtotal.
- **Item Identification**: Receipts print shorthand — `GV SHRD MOZZ 8Z` — which is unreadable weeks later. Hit **Identify items** and every line gets its real product name, with a confidence score. Click any item to see what the receipt printed, its item code, brand, size, where the answer came from and why; correct it, or pick one of the alternatives. Corrections are remembered, so the same item on your next receipt from that shop is named for free.
- **Smart Categorization**: Categorize receipt items (Dining, Groceries, Travel, etc.) and save defaults for specific items. Receipt category defaults to **Groceries**.
- **Saved History (Postgres)**: Save a split to a Postgres database and review previous receipts, items, prices, and per-person splits under the **History** tab. Marked something wrong? **Edit in Split** reopens a saved receipt in the Split tab with its assignments, food flags, and item names, and **Save changes** updates it in place — it keeps its photo, its budget month, and any linked bank transaction.
- **Filter a receipt by person**: Every saved receipt with a split shows a row of names in **History**. Click one to see only what that person bought: each item with their share of it, how it was split (`Split evenly · 3 people`, `Split by % · 40%`, `Custom amount`, `Not split`), their share of the tax and their total. **Everyone** brings the full list back. The amounts come from the same calculator as the Split tab, so they add up to what the split says that person owes.
- **Connect Claude (MCP)**: add Receipt Ring to Claude as a connector, attach a photo of a receipt, and Claude checks it against the saved copy and corrects the prices you agree to. It also answers questions such as who owes what, what one person had, or what an item cost, and can do almost anything else you can do in the app: splits, share links, rent, budgets, the bank and the admin tools. Each person sets how far assistants may go, area by area, in their own Settings. See [Connecting Claude](#-connecting-claude-mcp).
- **Share links**: **Share** on a saved receipt creates a link anyone can open, with or without an account, for as long as you choose (1 minute to 30 days).
  - The page at `/r/<token>` shows the items, totals, who owes what and the same filter by person. It never shows the photo, your email, the bank transaction, or lines you marked ignored.
  - Turn on **Allow editing** and whoever holds the link can also change the store name, items, prices, tax and who is on each item. They can only pick people already on the receipt. Food flags, the category, the photo and any linked bank transaction stay out of reach. If two people edit at once, the second is told to reload rather than overwriting the first.
  - The dialog lists a receipt's live links, where editing can be flipped on or off and **Stop sharing** ends a link at once. Deleting the receipt ends its links too.
  - A link's address can only be copied when it is created: only a hash of its token is stored, as with sessions.
- **Education Expense Export**: From **Budgets → Education expenses**, **Export** asks for a format and for one month or a whole year, then downloads:
  - a **PDF** to read, print or send: a summary with the Food / Rent / Total figures, then every food receipt with its items and your share, and every rent payment, each with its photo beside it. Every page carries the Receipt Ring logo and name in its header and a page number in its footer, and the text is set in the app's own Fraunces and Nunito.
  - a **spreadsheet** (`.xlsx`) to sort and total yourself: a Summary, the food receipts (each receipt photo embedded beside its row), the individual food items, and rent payments (each proof photo embedded).

  PDF and WebP attachments cannot be placed inside either file, so their rows say so. The dialog remembers the format you used last, and **Cancel** stops a file that is still being built. Both formats share one limit of 10 exports per 15 minutes per account, one at a time.
- **Bank Connection (Plaid)**: Securely link a bank through [Plaid Link](https://plaid.com/docs/link/) to import **read-only** transactions. Access tokens are exchanged server-side and stored AES-256-GCM encrypted at rest — they never reach the browser.
- **Budgeting**: The **Budgeting** tab aggregates saved receipts and imported bank transactions into monthly spend by category, visualized as a spending ring, with a **Month at a glance** panel beside it (change from last month, per-day average, biggest category, top merchant).
- **Receipts on bank transactions**: A transaction's menu attaches a photo or links a saved receipt. The picker names the transaction it is for, opens on **Unlinked** receipts (with **Linked** and **All** a click away, plus a search), and lists any receipt for exactly the transaction's amount first; picking one already linked elsewhere asks before moving it. Once the attached receipt has a food line, the row's **Food** box shows ticked and locked: the receipt's food lines (your share of them) count toward education expenses, never the whole charge. A pending charge that posts keeps its receipt, food flag, budget category and rent entry.
- **Sort a month with AI**: **Sort this month with AI** under the ring sends the month's receipts (with their items) and transactions to Gemini in one request, which files each under a budget category (Groceries, Dining, Transport, Travel, Shopping, Home, Utilities, Health, Subscriptions, …). The result is stored as `budgetCategory` beside the original category, which is never overwritten; changing a receipt's category by hand clears the AI's guess.
- **Full data export**: **Settings → Your data** (or **History → Overview**) downloads one ZIP with every receipt photo and rent proof, `transactions.csv` (every receipt, bank transaction and rent payment, each naming the photo that belongs to it), `items.csv` (every receipt line) and a README. The ZIP is assembled in the browser from the app's own endpoints, so it is not limited by the size cap on a serverless response.
- **Even splits, to the cent**: when odd amounts are split evenly — a batch of $0.99 items four ways — the spare cents go to whoever has paid least against their exact share so far, and tax is shared on those exact shares, so nobody ends up more than a cent from even.
- **Device Camera Support**: Snap receipt photos directly from your phone's or laptop's camera.
- **Landing Page**: Visitors without a session land on a page that explains the app, with **Log in** / **Get started** opening the account dialog. Signed-in users go straight to the workspace, and can open the home page again by clicking the Receipt Ring logo (its **Open app** button, or Back, returns). Everything the browser loads lives in `public/`: plain HTML + CSS (`styles.css` holds the design tokens and app components, `landing.css` the landing sections) and `app.js`, the TypeScript under `src/` compiled by `npm run build`.

---

## 👤 Admin and regular accounts

| | Admin | Regular |
| --- | --- | --- |
| Scan and split receipts | yes | yes |
| Gemini key used | the server's `GEMINI_API_KEY`, or a personal one | a personal key only |
| Saved receipts | unlimited | `MAX_RECEIPTS_PER_USER` (20) |
| Education expenses: food lines, rent entries | yes | yes |
| Export education expenses as a PDF or spreadsheet (with photos) | yes | yes |
| Spending ring and monthly trend | yes | yes |
| Connect a bank through Plaid | yes | no |
| Imported bank transactions | yes | no |
| Attach a receipt to a transaction | yes | no |
| Log rent from a bank transaction | yes | no |
| Settings: profile, password, sessions, preferences, full data export | yes | yes |
| Admin tools (usage across every account) | yes | no |
| Database backup | yes | no |

An account is an admin when its email is listed in `ADMIN_EMAILS`. Nothing in the database marks it,
so promoting or demoting someone is an environment change and a redeploy.

A regular account sees the Bank transactions panel with a **Coming soon** note in place of the Plaid
controls, rather than a missing panel: the feature exists, it is just not open to them. The server
enforces the same line independently — every Plaid route, the receipt-to-transaction link, and rent
backed by a transaction all answer 403 for a non-admin, whatever the page shows.

### Settings

**Settings** in the app bar opens a page every account gets:

- **Profile**: the display name.
- **Sign-in & security**: change the password (needs the current one, signs every other session out,
  revokes access tokens and disconnects connected apps), see where the account is signed in, and sign
  out everywhere else.
- **Claude & AI assistants**: the connection URL and how to add it to Claude, personal access tokens
  for Claude Code and other tools, and the apps connected through OAuth. See
  [Connecting Claude](#-connecting-claude-mcp).
- **Assistant permissions**: what those assistants may do on this account, area by area.
- **Gemini**: the personal API key (write-only from the browser) and the model.
- **Preferences**: the tab the app opens on and the category new receipts start in, kept on the device.
- **Your data**: the full export (every photo plus a CSV of every transaction).
- **Admin** (admin accounts only): a way into Admin tools, and the database backup.
- **Delete account**.

### Admin tools

Admin accounts get an **Admin** button in the app bar. The page shows accounts (new, active in the last
30 days, with their own Gemini key), receipts, items itemized and how many were named, spend recorded,
photos and the storage they take, bank links, rent and saved item names; twelve months of receipts and
sign-ups; capacity against `MAX_USERS`; and every account in a searchable, sortable table. Selecting an
account shows its usage, its receipts by month and its recent receipts' store, date, category and total,
with a button to sign it out of every device.

What an admin sees is counts and metadata. The admin routes return no password hashes, Gemini keys,
bank tokens, photos or receipt contents, and every `/api/admin/*` route answers 403 to a non-admin
whatever the page shows. A test checks the responses for leaked secrets.

### Database backup

**Settings → Admin → Download database backup** saves one ZIP: `manifest.json`, then every table as
JSON Lines in the order a restore loads them (users, people, item names, receipts with their photos,
lines, splits, rent, bank connections, accounts and transactions). Sessions, share links, access
tokens, OAuth clients and grants, and rate-limit counters are left out. Credential columns (password hashes, encrypted Gemini keys and Plaid tokens) are left out
unless you tick **Include credentials** and confirm; with them, a restore keeps sign-ins and bank links
working, and the encrypted values still need the server's `TOKEN_ENCRYPTION_KEY`. The server hands the
tables over a page at a time (`GET /api/admin/backup`, then `GET /api/admin/backup/:table?cursor=`), so
no single response outgrows a serverless limit.

---

## 🔌 Using the API from another app

The browser app is one client of the API; a separate front end or a mobile app can be another.

- **Base path**: every route answers under `/api/v1/...` (and `/api/...`, which this repo's page uses).
  Use `/api/v1` from anything else, so a breaking change can ship as `/api/v2` without stranding you.
- **Discovery**: `GET /api/v1/meta` says how to sign in; `GET /api/v1/openapi.json` is an OpenAPI 3.1
  description of every route. A test fails if a route is added without being documented there.
- **Sign-in without cookies** (mobile apps, other origins): send `X-Auth-Mode: token` to
  `POST /api/v1/auth/login` or `/register`. The response carries `token` and `expiresAt` and sets no
  cookie. Send it as `Authorization: Bearer <token>`; `POST /api/v1/auth/logout` ends it. It is the same
  kind of session as the cookie, stored only as a hash.
- **Browsers on another origin**: list the origin in `CORS_ORIGINS` (comma-separated, e.g.
  `https://app.example.com`). Nothing else is allowed; there is no wildcard.

```bash
TOKEN=$(curl -s -X POST https://your-app/api/v1/auth/login \
  -H 'Content-Type: application/json' -H 'X-Auth-Mode: token' \
  -d '{"email":"you@example.com","password":"..."}' | jq -r .token)
curl -s https://your-app/api/v1/receipts -H "Authorization: Bearer $TOKEN"
```

---

## 🤖 Connecting Claude (MCP)

Receipt Ring is also a [Model Context Protocol](https://modelcontextprotocol.io) server, so Claude (or
any MCP client) can work with your receipts. The endpoint is `/api/mcp` on your deployment, for example
`https://receipts.example.com/api/mcp`. **Settings → Claude & AI assistants** shows the exact URL and
everything below.

### Adding it to Claude

**claude.ai, Claude Desktop and the mobile apps** (signs in with OAuth, no token to paste):

1. In Claude, open **Settings → Connectors → Add custom connector**.
2. Name it *Receipt Ring* and paste the connection URL. Leave the advanced settings empty.
3. Choose **Add**, then **Connect**. A Receipt Ring page opens: sign in and choose **Allow**.
4. In a chat, turn Receipt Ring on from the tools menu, attach a receipt photo and ask
   *"Check this receipt against Receipt Ring and fix any prices that are different."*

**Claude Code** (and other tools that take a header), with a personal access token from Settings:

```bash
claude mcp add --transport http receipt-ring https://receipts.example.com/api/mcp \
  --header "Authorization: Bearer rr_pat_..."
```

**Claude Desktop through its config file** instead of a connector: Settings shows a ready
`claude_desktop_config.json` entry that runs [`mcp-remote`](https://www.npmjs.com/package/mcp-remote)
with the token.

### What Claude can do

| Tool | Level it needs | What it does |
| --- | --- | --- |
| **Receipts** | | |
| `list_receipts` | view | Saved receipts, newest first, filtered by store, dates, total or a person on them |
| `get_receipt` | view | One receipt: every item, each person's share, who owes what with tax, and whether the items add up to the saved totals |
| `search_items` | view | Find an item across receipts by name, as printed or as identified, or by item code |
| `list_people` | view | The people you split with |
| `person_summary` | view | Everything one person had, with their share and tax, per receipt and in total |
| `who_owes_what` | view | Totals per person across receipts |
| `compare_receipt` | view | Pairs the items Claude read off a photo with the saved lines (item code, then label, then a similar label) and reports price differences, missing items and totals. Changes nothing |
| `update_receipt` | edit | Applies the changes you agree to: prices, tax, store name, category, labels, names, food flags, who each item is split between, and added, ignored or removed items. Subtotal and total are recalculated the way the app saves them |
| `create_receipt` | edit | Saves a receipt that is not there yet, split between named people |
| `get_receipt_photo`, `set_receipt_photo` | view, edit | See the saved photo, replace it or take it off |
| `delete_receipt` | full | Deletes a receipt |
| **People** | | |
| `add_person`, `remove_person` | edit, full | The people you split with |
| **Share links** | | |
| `list_share_links` | view | A receipt's live public links |
| `create_share_link`, `update_share_link`, `stop_sharing` | full | Make, change and end them |
| **Item names** | | |
| `list_item_names` | view | Names you confirmed for receipt shorthand |
| `save_item_name`, `forget_item_name`, `identify_items` | full | Save and forget them, and look items up with Gemini |
| **Rent and education expenses** | | |
| `education_expenses`, `export_education_expenses`, `get_rent_photo` | view | Food and rent totals, a download link for the PDF or spreadsheet, and proofs of payment |
| `add_rent`, `update_rent`, `delete_rent` | edit, edit, full | Rent payments |
| **Budget** | | |
| `spending_summary` | view | Spending by month and category, the same figures as the Budget tab |
| `categorize_month` | full | Re-sorts a month with Gemini |
| **Bank** (admin accounts) | | |
| `list_banks`, `list_transactions`, `export_spending` | view | Linked banks, transactions, and a download link for the CSV |
| `sync_bank`, `set_transaction_food`, `link_receipt`, `unlink_receipt` | edit | Import transactions, flag them as food, attach receipts |
| `disconnect_bank` | full | Unlinks a bank and deletes its transactions |
| **Account** | | |
| `get_account` | view | Profile, sign-ins, Gemini status and connected assistants |
| `update_profile` | edit | Display name |
| `sign_out_everywhere`, `disconnect_assistant`, `remove_gemini_key` | full | |
| **Admin tools** (admin accounts) | | |
| `admin_overview`, `admin_list_accounts`, `admin_get_account` | view | What the Admin page shows |
| `admin_sign_out_account` | full | Signs an account out |

The account owner is assumed to have paid each receipt, so everyone else's share is what they owe.
When checking a photo you attach, Claude reads it itself; that photo is not sent to Receipt Ring.

### Choosing what it may do

**Settings → Assistant permissions** lists those areas, each set to *Off*, *View only*, *View and change*
or *Full control*. The choice belongs to the account, so everyone with an account sets their own, and it
applies at once to every assistant connected to it. Everything starts at *Full control*. An area that is
off disappears from Claude's tool list, and a call to one of its tools is refused with the reason.

This sits on top of what the connection was approved for. A connection holds `receipts:read`,
`receipts:write` or `account:full`, and a tool runs only if both allow it. Everything outside reading and
correcting receipts needs `account:full`, so an app connected before that scope existed keeps what you
gave it then: disconnect it and connect it again to give it more.

Some things no setting opens to an assistant: changing your password, deleting the account or saving a
Gemini key (each would put a secret in a chat), changing these permissions or creating a token (it could
raise its own access), and linking a new bank (Plaid needs you in a browser). The ZIP exports and the
database backup are put together in the browser, so they stay in Settings.

### Security

- **Two ways in, both only for `/api/mcp`.** A personal access token (`rr_pat_…`, expiring after 7 to
  365 days, with the access you pick) or an OAuth access token. Neither opens any other route, and
  a session cookie never opens the MCP endpoint, so a web page cannot drive it with a visitor's session.
  A request from a web page on another origin is refused unless it is listed in `CORS_ORIGINS`.
- **Only hashes are stored** for tokens, refresh tokens, authorization codes and client secrets. A new
  personal token is shown once.
- **OAuth**: discovery at `/.well-known/oauth-protected-resource` and
  `/.well-known/oauth-authorization-server`, open dynamic client registration, PKCE (S256) required,
  redirect URIs must be https (or http on localhost) and match exactly, codes last five minutes and are
  used up by the first attempt, access tokens last an hour, and refresh tokens rotate. A refresh token
  presented a second time revokes the whole grant. The consent page names the app, your account and
  the site you will be sent back to, cannot be framed, runs under a nonce-based CSP, and its form is
  tied to your session and the exact request.
- **Tools run the app's own routes.** Anything beyond receipts goes through the same route the page uses
  (`server/internal-request.mjs`), as the account the token belongs to, so validation, ownership, the
  admin check and the limits are the same. A request from the network cannot pass for one of these.
- **Permissions are checked on every call**, not only when listing tools, and cover side doors: a share
  link cannot open a receipt the assistant may not see, and totals leave out the bank when it is off.
- **Edits cannot overwrite each other.** `update_receipt` carries the version Claude read; if the
  receipt changed since (in the app, through a share link, or another chat), nothing is written.
  Everything is scoped to your account in the query itself, so another account's receipt reads as "not
  found".
- **Revoking**: from Settings, one token or app at a time. Changing your password revokes all of them,
  as does an admin signing your account out, and deleting the account removes them.
- **Limits**: 300 calls per 15 minutes per account, counted across instances, plus a per-address
  ceiling. The receipt and people limits apply to `create_receipt` as they do in the app.

### Deployment notes

**Vercel preview deployments are behind Vercel's own login by default** (Deployment Protection →
Vercel Authentication). Claude's servers cannot get past it, so every request, discovery and
registration included, gets Vercel's `401 Protected deployment` and Claude reports that it
"couldn't register". Connect Claude to your production URL, or to test a preview, turn Vercel
Authentication off for preview deployments under **Project Settings → Deployment Protection**. The app
still requires its own sign-in and tokens. A protection-bypass secret in the URL does not help: Claude
builds the discovery URLs from the origin and drops the query string.

The OAuth metadata names the server by the address the request came in on. That is right on Vercel
(`vercel.json` routes `/.well-known/oauth-*` to the function) and behind a proxy that `TRUST_PROXY`
trusts. Anywhere else, or if Claude reports an `http://` or mismatched address, set `PUBLIC_URL` to
the address people use, such as `https://receipts.example.com`.

---

## 🔍 How item identification works

Receipt shorthand is ambiguous, so identification runs in tiers. Names you
saved come first and are free; every other line goes to Gemini in one batched
request, so the whole receipt gets a real name:

| Tier | What it is | Cost | Confidence |
| --- | --- | --- | --- |
| 1 | **Names you confirmed before**, looked up by item code or label, scoped to the store | free, instant | 100% |
| 2 | **Gemini**, one batched request for every line tier 1 did not cover, with the local abbreviation dictionary's guess (`GV`→Great Value, `MLK`→Milk, `8Z`→8 oz) sent along as a hint | one API call | self-reported, clamped |
| 3 | **Local abbreviation dictionary** — the fallback when Gemini skips a line twice or has no better answer, and the only tier besides yours when no key is set | free, instant | up to 90% |
| 4 | **Unresolved** — only when nothing at all could be made of the line | — | — |

A few consequences worth knowing:

- **Corrections compound.** Confirming a name saves it against the item's
  code (or its label) for that store. Your second Costco receipt is mostly
  named before Gemini is called at all.
- **The item code is used when the receipt prints one.** `007874203922` names
  a product unambiguously in a way `GV SHRD MOZZ 8Z` never can, so the parser
  keeps it and the lookup prefers it.
- **A confidence chip only appears when it should change what you do.** Nothing
  is shown on a name you confirmed, or on one the app is confident about.
- **Every line gets a name.** A line Gemini skips is asked about once more on
  its own. A low-confidence guess is still shown, with a "not sure" chip so
  you know to check it, rather than leaving the row in shorthand.
- **It costs money per receipt**, so the identify endpoint is rate limited
  separately from the rest of the API. It is one request per receipt however
  many lines it has.

Identifications are saved with the receipt, so reopening it from **History**
shows the names without paying for them again.

---

## 🛠️ Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) (v20+)
- [Docker](https://www.docker.com/) (for the local Postgres database)

### Installation

1. Clone this repository:
   ```bash
   git clone https://github.com/Rahil-Shah/Receipt-Itemizer.git
   cd Receipt-Itemizer
   ```

2. Install the dependencies:
   ```bash
   npm install
   ```

3. Set up your environment variables:
   ```bash
   cp .env.example .env
   ```
   Open `.env` and replace `your_gemini_api_key_here` with your real Gemini API key. The
   `DATABASE_URL` is pre-filled to match the bundled Docker Postgres. Put your own address in
   `ADMIN_EMAILS` so your account can use the shared Gemini key and the bank integration; leave
   `ALLOWED_LOGIN_EMAILS` blank locally for open sign-up (see
   [Security First](#-security-first-api-key-protection) for what each switch does).

   Then generate the two secrets the server refuses to start without —
   `AUTH_SESSION_SECRET` and `TOKEN_ENCRYPTION_KEY`. The placeholders in
   `.env.example` are not valid keys:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```
   Run it once for each and paste the results in. Keep `TOKEN_ENCRYPTION_KEY` stable —
   rotating it makes already-stored bank tokens undecryptable.

   To enable the optional **bank connection**, add your [Plaid](https://dashboard.plaid.com/)
   credentials — `PLAID_CLIENT_ID` and `PLAID_SECRET`. `PLAID_ENV` defaults to `sandbox`
   (fake data); switch to `production` with the matching secret to link real banks — no
   code change required. Leave these blank to run without bank import.

### Running the App Locally

1. Start the Postgres database (Docker):
   ```bash
   npm run db:up
   ```

2. Apply the database schema (first run only, or after schema changes):
   ```bash
   npm run db:migrate
   ```

   > **Databases created before September 2026**: one migration was renamed from
   > `20260819230000_add_rent_entry_bank_transaction` to `20260820030100_…` so that it sorts after
   > the migration that creates the table it alters (a fresh database could never get past it).
   > `npm run db:deploy` takes the renamed migration as a no-op. `npm run db:migrate`, though, will
   > see the old name in the database's history and offer a reset; to keep your data, remove that
   > one history row first:
   > ```sql
   > DELETE FROM "_prisma_migrations" WHERE migration_name = '20260819230000_add_rent_entry_bank_transaction';
   > ```

3. Build the frontend bundle and start the server:
   ```bash
   npm run start
   ```
   (`npm run start` runs `build` then launches the server. During development you can run
   `npm run build` and `npm run dev` in separate terminals.)

Open `http://localhost:4173` in your browser.

> The single Node/Express server serves `public/` **and** the `/api` routes. Nothing outside
> `public/` is ever served — source, config and `.env` stay on disk — and the only Gemini
> configuration the browser receives comes from `/api/gemini-config`, never a key.

### Architecture & Scaling

```
Browser (public/app.js)  ──fetch /api──▶  Express (server.mjs)  ──Prisma──▶  Postgres
                                           └─ also serves public/ when self-hosted
```

The database connection is a single `DATABASE_URL`. Locally it points at the Docker Postgres
(`npm run db:up`); to scale, point it at a managed Postgres (Neon, Supabase, RDS, …) and run
`npm run db:deploy` — no code changes required. Schema changes are versioned as Prisma
migrations under `prisma/migrations/`. When `DATABASE_URL` goes through a transaction-mode
pooler, give migrations the direct connection as `DIRECT_DATABASE_URL`.

### Deploying to Vercel

The repository deploys to Vercel as it is: `vercel.json` serves `public/` from the CDN and runs
the Express app as a single serverless function (`api/index.mjs`) behind `/api/*`. You need a
hosted Postgres — the Vercel Postgres (Neon) integration is the least work, but any managed
Postgres does.

1. Import the repository into Vercel. Framework preset **Other**; build and output settings come
   from `vercel.json`.
2. Add the environment variables, for Production and Preview alike:

   | Variable | Value |
   | --- | --- |
   | `DATABASE_URL` | the (pooled) connection string of your Postgres |
   | `DIRECT_DATABASE_URL` | the direct / unpooled string, used only by migrations. Not needed with the Vercel Postgres integration, which sets `DATABASE_URL_UNPOOLED` |
   | `ADMIN_EMAILS` | your email address. Admins may use the shared Gemini key and the bank integration. **Required** unless sign-up is opened: the function refuses to serve when no account could sign in |
   | `ALLOWED_LOGIN_EMAILS` | optional: other accounts allowed to sign in (comma-separated). Or set `ALLOW_PUBLIC_SIGNUP=true` to let anyone register as a regular account |
   | `MAX_USERS`, `MAX_RECEIPTS_PER_USER` | optional: both default to 20, and only matter when sign-up is open |
   | `AUTH_SESSION_SECRET`, `TOKEN_ENCRYPTION_KEY` | generated as described above |
   | `GEMINI_API_KEY`, `GEMINI_MODEL` | your Gemini key (or save one in Settings after signing in) and the model |
   | `GEMINI_ESCALATION_MODEL` | optional: the model used when that one is busy or keeps misreading a receipt. Defaults to `gemini-3.5-flash` |
   | `PUBLIC_URL` | optional: your app's address, if the MCP connector reports a mismatched one (see [Connecting Claude](#-connecting-claude-mcp)) |
   | `PLAID_ENV`, `PLAID_CLIENT_ID`, `PLAID_SECRET` | optional, for bank import |

3. Deploy. The build runs `npm run vercel-build`: it generates the Prisma client, applies pending
   migrations with `prisma migrate deploy`, then compiles the frontend. A failed migration fails
   the deploy, so the live site never runs against a schema it does not expect.
4. Open the site and choose **Get started** with an address from `ADMIN_EMAILS` to create your
   account. An address that is not allowed in is told that registration is closed.

What the serverless shape changes:

- **Request size.** Vercel caps a function request at 4.5 MB. The browser shrinks receipt photos
  before upload (2400px JPEG for parsing, 1600px for the stored copy), so ordinary phone photos
  fit with room to spare. A photo the browser cannot decode (HEIC outside Safari) is sent as it
  is and may be refused as too large.
- **Function duration.** `vercel.json` allows 120 seconds per request for the Gemini calls. Hobby
  projects with Fluid compute allow up to 300; if your plan caps it lower, reduce the value.
- **Rate limits are shared.** Sign-in, registration, receipt parsing, identification and the
  education-expense export count their windows in Postgres (the `rate_limits` table), so the limit
  holds across instances and cold starts. The in-memory limiters stay mounted in front as a free local guard. If the database cannot
  be reached the shared check allows the request rather than failing the app closed.
- **Export size.** Vercel refuses a function response over 4.5 MB, so there the education-expense
  export (PDF or spreadsheet) embeds at most ~3.5 MB of photos and names the rest in their place
  (export a single month to get them all). A self-hosted server allows 40 MB.
- **PDF fonts.** The PDF export reads its typefaces from `server/fonts` at runtime, so
  `vercel.json` names that directory in `includeFiles` to ship it with the function. If the
  fonts are ever missing, the PDF falls back to the standard PDF fonts rather than failing.
- **Health check.** `GET /api/health` answers `{ "ok": true }` when the function can reach the
  database, for uptime monitors.

### Moving an existing database to Supabase

The app runs on any Postgres, and Supabase's free tier is a convenient host for a Vercel
deployment. This moves the data from the local Docker Postgres without losing anything. Two
things decide whether it is lossless:

- **`TOKEN_ENCRYPTION_KEY` must be the same on the new server.** It encrypts saved Gemini keys and
  Plaid bank tokens at rest. With a different key everything else still works, but the app asks
  for the Gemini key again and the bank has to be reconnected.
- **Sign in with the same email afterwards**, and list it in `ADMIN_EMAILS` so the existing account
  keeps its bank access.

1. Create the Supabase project and open **Connect**. You need two strings, both on the pooler host
   (`aws-0-<region>.pooler.supabase.com`, user `postgres.<project-ref>`):
   the **transaction pooler** (port 6543) for `DATABASE_URL`, and the **session pooler** (port
   5432) for `DIRECT_DATABASE_URL`. Skip the direct `db.<ref>.supabase.co` host: it is IPv6-only,
   which neither Vercel functions nor most home connections can reach.
2. Create the schema with the repo's migrations:
   ```bash
   DIRECT_DATABASE_URL="postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres?sslmode=require" npm run db:deploy
   ```
3. Copy the rows. Data only, without Prisma's history table (Supabase now has its own, correct
   one), and run both tools inside the Docker container so their versions match:
   ```bash
   docker exec receipt-ring-db pg_dump -U receipt -d receipt_ring --data-only --no-owner --no-privileges --exclude-table=_prisma_migrations > receipt-ring-data.sql

   docker exec -i receipt-ring-db psql "postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres?sslmode=require" -v ON_ERROR_STOP=1 --single-transaction < receipt-ring-data.sql
   ```
   The restore is all-or-nothing: if it fails, nothing is written and it can be rerun. The schema
   has no circular foreign keys, so the dump's own table order is correct.
4. Compare counts on both sides:
   ```sql
   SELECT (SELECT count(*) FROM users) users, (SELECT count(*) FROM receipts) receipts,
          (SELECT count(*) FROM receipt_lines) lines, (SELECT count(*) FROM line_assignments) assignments,
          (SELECT count(*) FROM bank_transactions) transactions, (SELECT count(*) FROM rent_entries) rent,
          (SELECT count(*) FROM item_aliases) aliases, (SELECT count(*) FROM account_people) people;
   ```
5. In Supabase, under Project Settings → API → *Exposed schemas*, remove `public`. The app never
   uses Supabase's REST API, and the row-level security migration already blocks it, but there is
   no reason to leave the door in place.
6. On Vercel, set `DATABASE_URL` to the transaction pooler string (add `?sslmode=verify-full`),
   `DIRECT_DATABASE_URL` to the session pooler string (`?sslmode=require`), and the rest of the
   variables from the table above with `TOKEN_ENCRYPTION_KEY` copied from your local `.env`. Or
   install the Supabase integration from the Vercel marketplace, which sets `POSTGRES_URL` and
   `POSTGRES_URL_NON_POOLING` for you; both are picked up automatically. If the function logs show
   a certificate error, change the suffix to `?uselibpqcompat=true&sslmode=require`, which keeps
   the connection encrypted but skips certificate verification, as `psql` does.
7. Deploy, then **Log in** (not Get started) with your existing email and password.

### Useful scripts

| Script | Description |
| --- | --- |
| `npm run db:up` / `npm run db:down` | Start / stop the local Postgres container |
| `npm run db:migrate` | Create & apply a migration (development) |
| `npm run db:deploy` | Apply existing migrations (production) |
| `npm run build` | Generate the Prisma client and compile the TypeScript frontend to `public/app.js` and the share link's page to `public/shared.js` |
| `npm run check` | Typecheck the frontend, and the server files marked `// @ts-check`, without emitting |
| `npm test` | Build the test bundles and run every test (unit, API routes, and UI) |
| `npm run test:e2e` | Take the example receipts through the app in a real browser (Chrome) |
| `npm run coverage` | `npm test`, with coverage of `src/` and `server/`; fails under 80% of lines |
| `npm run dev` | Run the server with `--watch` for reloads |
| `npm run start` | Build the frontend and start the server |
| `npm run vercel-build` | What Vercel runs on deploy: generate the client, `migrate deploy`, compile |

### Tests

`npm test` needs nothing running. The route tests start the real Express app (`createApp` in
`server/app.mjs`) on PGlite, Postgres compiled to WebAssembly, with every migration applied. The UI
tests open `public/index.html` and the app compiled from `src/` (and `public/shared.html` with its own
bundle) in jsdom, pointed at that same test server. Gemini and Plaid are stubbed. `npm run coverage` reports against the TypeScript and server
sources, counting files no test loads as zero, and CI (`.github/workflows/test.yml`) runs it on every
push and pull request.

`npm run test:e2e` takes the photos in [`tests/receipts`](tests/receipts) through the whole app: picked
in a real browser, read by the server, shown, saved, and compared with what each receipt says. The
account and database are made for the run. Gemini's answers are recorded, so it needs no key. To have
Gemini read the photos for real:

```bash
E2E_GEMINI=live GEMINI_API_KEY=your_key npm run test:e2e
```

It also opens the app on three phone sizes, and checks that dark mode works there and that nothing in the
header or on a tab runs off the screen.

CI runs both, as `e2e` and `e2e-live`. The live one needs a `GEMINI_API_KEY` repository secret
(**Settings → Secrets and variables → Actions**) and fails without it. A key of its own is best, so
tests don't use up the app's quota.

---

## ⚖️ Before you let other people in

`public/privacy.html` and `public/terms.html` ship with the app and are linked from the footer and
the sign-up dialog. Both name the operator and route contact to the repository's issue tracker rather
than to a personal inbox, since the one request that would otherwise need an email, deleting your
data, is self-serve in **Settings**.

Two things are deliberately left loose and are worth revisiting:

- **Governing law** says "the state and country in which the operator resides" rather than naming
  one. That needs no maintenance and is determinate enough to apply, but naming your state is
  stronger if you ever want to rely on it. It is one sentence in `public/terms.html`.
- **Contact is public.** A GitHub issue is fine for a question about the policy and wrong for
  anything personal, which the privacy page says out loud. If the service grows past friends, add a
  private address.

They are a starting point written for this app, not legal advice, and they have not been reviewed by
a lawyer. If you plan to take Plaid to production, to accept anyone beyond friends, or to operate
somewhere with its own privacy regime, have someone qualified read them first. Plaid's own developer
policy requires you to publish a privacy policy describing how you handle bank data.

Three things in the app matter for liability and are worth keeping:

- The education expense totals carry a visible note that they are a record, not tax advice. That
  feature is the one most likely to be relied on for a filing.
- Deleting an account really deletes its data, which is what the privacy policy promises.
- The MIT licence covers the source; the Terms cover the hosted service. They are separate.

---

## ⚙️ How It Works

1. **Upload or Capture**: Upload a receipt image file or use the built-in camera function to capture one.
2. **Parse**: The photo is read into items, discounts and tax that add up to the receipt's total (see below).
3. **Itemize**: You can also paste raw receipt text and click **Itemize receipt** to detect lines locally.
4. **Add People**: Enter names of individuals to add them to the splitting roster.
5. **Identify** (optional): Click **Identify items** to turn abbreviated line
   items into real product names. Click any item to check, correct, or rename
   it — corrections are remembered for next time. With lines selected, the
   batch bar's **Identify** does just those.
6. **Assign**: Open a line's dropdown to assign it, or tick several lines and click a name in the batch bar to assign them all at once.
7. **Settle Up**: Review individual totals under the **Split** panel including taxes.

### How a receipt is read

Stores print the same thing and mean opposites. Costco's `6.00-` under an item still has to come off
its price; Fry's `YOUR SAVINGS 4.00` already has. Looking at the line can't settle it, but the receipt's
total can.

1. **Copy** (`server/receipt-reader.mjs`): the model is asked only what is printed, line by line, minus
   signs included. It does no arithmetic.
2. **Work it out** (`server/receipt-reconcile.mjs`): each line that could mean more than one thing
   (discounts, "you saved" notes, voids, coupons) is tried each way, and the likeliest combination that
   comes to the printed total, to the cent, is used.
3. **Look again**: if none does, something was misread. The photo goes back with the size of the gap and
   the lines most likely to blame, then once more to a stronger model. If it still doesn't add up, the
   closest reading is shown, marked with how far off it is.
