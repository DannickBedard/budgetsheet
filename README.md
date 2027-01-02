# Enveloppe

An envelope budget that lives in each person's own Google Sheet. One PHP page, no database, nothing to build.

- Nothing is stored online by the site. The browser talks to Google directly, and the PHP server never receives the sheet's link or any budget data.
- The site can only open the sheets it created or that the person chose (Google's `drive.file` permission).
- The link of the sheet is kept only in the browser (localStorage). Google's access key lasts about an hour and is kept only in the browser tab.
- The sheet works without the site: every total, envelope and payoff date is also a formula in the sheet.

## Run it

```bash
php -S localhost:8080 -t public
```

To put it online, point the site's document root at `public/`. The other files must stay outside the document root. Use HTTPS, which Google requires.

## Update the live site

Put the change on `main`. The server keeps a copy of that branch outside the web folder, checks GitHub every 15 minutes, and puts any new version online. Run `npm test` first: the server doesn't run the tests.

The check is a scheduled task in cPanel > **Cron Jobs**:

```bash
cd "$HOME/repositories/budgetsheet" && { git pull -q --ff-only origin main && /bin/sh tools/deploy.sh new; } >> "$HOME/budget-update.log" 2>&1
```

`budget-update.log`, in the home folder, gets one line for each update, and any error.

To update right away: in cPanel > **Git Version Control**, click **Manage** beside the repository, then **Pull or Deploy**, **Update from Remote** and **Deploy HEAD Commit**. To stop the automatic updates, delete the scheduled task.

`tools/deploy.sh` says what is copied and where; change the folder there to use it for another site. A file deleted here stays on the server until you delete it there.

## Set up Google sign-in (site owner, once)

People who use the site never do this. You need a Google account. Google changes its menus now and then, so a label may differ a little.

### 1. Create the project

1. Open [console.cloud.google.com](https://console.cloud.google.com) and create a project, for example "Enveloppe".
2. Turn on two APIs in that project: [Google Sheets API](https://console.cloud.google.com/apis/library/sheets.googleapis.com) and [Google Picker API](https://console.cloud.google.com/apis/library/picker.googleapis.com).

### 2. Describe the site

In **Google Auth Platform**:

1. **Branding**: enter the app name and a support email.
2. **Audience**: choose **External**. Under test users, add your own Google address.
3. **Data Access**: add the scope `https://www.googleapis.com/auth/drive.file`. No other scope is needed.

### 3. Get the client ID

1. **Google Auth Platform > Clients > Create client**, type **Web application**.
2. Under **Authorized JavaScript origins**, add `http://localhost` and `http://localhost:8080`, and later your site's address, such as `https://budget.example.com` (no slash or path at the end). Leave the redirect URIs empty.
3. Copy the **Client ID**. Ignore the client secret; this site doesn't use one.

### 4. Get the API key

1. **APIs & Services > Credentials > Create credentials > API key**.
2. Limit it to **Websites**: `http://localhost:8080/*`, `https://docs.google.com/*`, and later your site's address followed by `/*`. Without the docs.google.com line, the window to choose a sheet doesn't work.
3. Limit it to one API: **Google Picker API**.

### 5. Fill in `config.php`

Copy `config.example.php` to `config.php`, paste the client ID and the API key, then reload the site. Both must come from the same project. Google says changes can take from 5 minutes to a few hours to work.

### 6. When the site is online: open it to everyone

While the project is in **Testing**, only the test users you listed can sign in (100 at most), and Google asks each one for permission again every 7 days. To open it to everyone:

1. Add the real address in steps 3 and 4.
2. In **Branding**, add the home page and the privacy page (`https://your-site/privacy.html`). Read that page first: it makes promises in your name.
3. In **Audience**, click **Publish app**. Google shows the app's name on its permission screen only after it has checked the branding.

### If something goes wrong

| What you see | What to do |
|---|---|
| `origin_mismatch` | The address in the browser isn't in the client's JavaScript origins, or the change isn't active yet. |
| "Access blocked" or `access_denied` | The project is in Testing and this account isn't a test user. |
| "API developer key is invalid" | Check the key, its website list (with docs.google.com) and that the Picker API is on. |
| "The Google Sheets API isn't turned on" | Turn it on in step 1, then wait a few minutes. |

## Connect a sheet (everyone)

- **Create my budget sheet**: sign in, and the site creates the sheet with its tabs, columns and formulas in the person's own Google Drive. Then the wizard fills it from a few questions or an import file.
- **Choose it from Google Drive** or **paste its link**: for a sheet that already has this structure, or on another device. The first time on a sheet the site didn't create, Google's window asks the person to choose it; that is what gives the site access.

About once an hour, Google asks for one click to reconnect. A change made at that moment waits, then is saved.

## Payday

The **Payday** page says what to do with each pay: what to send to which account, what to keep, and whether quarterly and yearly payments will be covered on their due dates. It needs three things:

- **Edit my pay**: the amount, how often, any one payday, and the account it arrives in (kept in the Settings tab).
- **Money kept in**, on an envelope: the account that money waits in, such as savings for taxes. Empty means it stays where the pay arrives.
- **Payments** that come every 3 months, 6 months or year, each with its envelope. Tick "The amount is an estimate" until the real bill arrives.

Every pay fills each envelope with the same share of its monthly target (target × 12 ÷ pays per year). A pay counts for the month that holds the middle of the days it covers, so a pay on December 31 is January's money. Give yearly payments their own envelope: everyday spending from the same envelope would use up the money the page counts on. The **Pay plan** tab does the same calculation with formulas.

### Envelopes by pay

**Settings > Fill the envelopes** has two choices: every month, or every pay. Nothing changes until someone picks "Every pay". Then:

- The Envelopes page shows the days one pay covers, from a payday to the day before the next one. A payday's spending belongs to the new pay.
- **Fill with this pay** puts each envelope's share (target × 12 ÷ pays per year) in it. The amounts go in the **Pays** tab. The monthly amounts in **Budget** stay as they are, so switching back loses nothing.
- An envelope with a payment always keeps what is left for the next pay. The others do it when "Keep what is left" is ticked.
- When a payment comes before enough was put aside, a banner says how much is missing and can add it. That can assign more than the pay brings: lower another envelope, or use money already in the account.
- The home page shows what is left for everyday spending until the next pay. Money in envelopes with payments is not part of it.

The sheet does the same with formulas. The dates of the current period are in **Pay plan**, cells V2 to Y2.

## Budget for two

**Settings > Budget for two** adds a partner's budget. It is a second Google Sheet with the same structure, so nothing changes in the first one. A switch then appears on every page: **Me**, the partner's name, and **Together**, which adds up both budgets.

- **Create their budget** makes the sheet in your own Google Drive, and you fill in both.
- **Choose their sheet** is for a partner who has their own Google account on this site. They share their sheet with you as Editor, then you choose it.
- **Between you two**, on the Together page, says how the money you send each other appears (a name or an account number in the payee). Those rows are left out of that page only, otherwise they would count twice. The text is kept in each sheet's Settings tab, as `between_payees`.
- Keep a joint account in only one of the two budgets.

The link of the partner's sheet is kept in the browser, so add it again on each device.

## How the sheet and the site stay in step

The structure of the sheet is defined only by the numbered files in `schema/migrations/`. The site reads those files to know where every column is, to create new sheets, and to upgrade old ones. Each sheet records its version and history in its **Schema log** tab.

| When | What happens |
|---|---|
| Someone opens an older sheet | The site lists the changes and upgrades it in one step. If Google refuses any part, nothing changes. |
| A column was moved by hand | Nothing to do. Columns are found by their header. |
| A column was renamed or deleted by hand | The site stops before writing, names the column and offers to repair it. |
| A column was added by hand | It is kept. Settings offers to download it as a migration file, so it can become part of the site. |
| The sheet is newer than the site | The site refuses to write until its files are updated. |

### Change the structure

```bash
node tools/schema.mjs new add_tags
```

Edit the new file, then check it. This also refreshes [SCHEMA.md](SCHEMA.md):

```bash
node tools/schema.mjs check && npm test
```

Operations: `addTab`, `addColumn`, `renameColumn` (`key`, `from`, `to`), `setFormula`, `cells`, `fill`, `style`, `widths`, `seed`, `chart`. In code, columns are used by `key`, which never changes, so renaming a header needs no code change. **Never edit a migration that people already have; add a new one.**

## Share it

Send people the site's address. Each person signs in with their own Google account and gets their own sheet with the same structure. If the project is still in Testing, add them as test users first.

## Files

| Path | Contents |
|---|---|
| `public/index.php` | The page |
| `config.example.php` | Copy it to `config.php` for your two Google values. Git ignores `config.php` |
| `public/privacy.html` | What the site does with data; Google asks for this page |
| `public/assets/js/wizard.js` | The setup wizard |
| `public/assets/js/app.js`, `views.js`, `ui.js` | Actions, screens, HTML helpers |
| `public/assets/js/store.js` | Reads and writes rows |
| `public/assets/js/schema.js` | Structure engine |
| `public/assets/js/calc.js` | Balances, envelopes, statistics, debt plan |
| `public/assets/js/sheets.js` | Google sign-in, choosing a sheet, reading and writing it, and the in-memory sheet used by the sample data and tests |
