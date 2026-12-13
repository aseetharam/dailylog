# Day Log

A small installable PWA for a day-to-day log of mood, behavior and body feelings.
Entries are appended to a private Google Sheet through an Apps Script web app that
you own. No build step, no dependencies.

## How it works

- The site is static (GitHub Pages). It contains no secrets and no data.
- The sheet stays private. Only a script bound to the sheet can write to it.
- The script accepts a request only if it carries the token. The web app URL and
  token are typed into the app once and stored on the device (localStorage).
- Entries saved without a connection are queued on the device and sent later.
  Each entry has an id, so a retry never creates a duplicate row.

## 1. Sheet and script (about 5 minutes)

Use a personal Google account. A Workspace account may block "Anyone" web apps.

1. Create a new Google Sheet. Leave sharing as Restricted.
2. Extensions > Apps Script. Replace the editor contents with `apps-script/Code.gs`.
3. Select the `setup` function and click Run. Approve the permission prompt.
4. Open the execution log and copy the value after `TOKEN:`.
5. Deploy > New deployment > type Web app.
   - Execute as: Me
   - Who has access: Anyone
6. Copy the web app URL (it ends in `/exec`).

After editing `Code.gs` later, use Deploy > Manage deployments > Edit > New version,
so the URL stays the same.

## 2. Host on GitHub Pages

1. Create a repository and push everything except `apps-script/` (optional to include;
   it holds no secret).
2. Settings > Pages > Deploy from a branch > `main` / root.
3. Open `https://<user>.github.io/<repo>/` on the phone.
4. Add to Home Screen (Chrome: Install app; Safari: Share > Add to Home Screen).

## 3. Connect the app

Open Settings in the app, paste the web app URL and token, tap
"Save and test connection". It should report "Connected."

## What it tracks

- Mind: mood and perceived stress (1 to 5)
- Ear: fullness, muffled hearing, ringing (0 to 3), dizziness type and duration
- Day: context tags (possible triggers), body, behavior, notes

"No ear symptoms today" fills the ear scores with zeros in one tap. Logged zeros matter:
they are what make episode frequency and length computable.

Sleep, heart rate and activity are left to Garmin; sodium, caffeine and alcohol to Cronometer.

## Trends

For 7, 30, 90 days or 1 year:

- Tiles: days logged, streak, episodes, time since the last episode, symptom days, mood and stress averages against the prior period
- Symptoms by day: one row per symptom, one cell per day
- Episodes: consecutive days with any symptom at 2 or more (`EPISODE_THRESHOLD` in `app.js`), with peak scores and the context tags from two days before onset
- Summary for a clinic visit: plain text to copy or share
- One chart per metric: bars for 0-based scores, lines with a 7-day average for mood and stress
- Tag counts, and symptom severity on days with and without each tag (same day or day before)

## Calendar

Month and year heatmaps for any numeric field or for symptom severity (the worst symptom
score of the day). Hollow cell = no entry, grey = logged zero, darker blue = higher.
Tap a day to see its entries, edit them, or add an entry for that day.

## Editing and deleting

History and Calendar entries have Edit and Delete. Both sync through the same offline
queue. An edit rewrites the same sheet row; `logged_at` is kept and `edited_at` is added.

## Local copy

The app keeps a copy of your entries in the browser's storage on the device so Trends and
Calendar open instantly and work offline. Settings has a button to remove it.

## Daily reminder (optional)

A static PWA cannot schedule its own notification; that needs a push server. The
script sends an email instead, only when today has no entry yet.

1. In `Code.gs`, set `REMINDER_HOUR` (0-23) and optionally `APP_URL`.
2. Run `enableReminder` once and approve the extra permissions (send email, triggers).
3. To stop, run `disableReminder`.

The time zone is the spreadsheet's (File > Settings). Apps Script fires the trigger
at some point within the chosen hour, not on the minute.

## Updating from an earlier version

Replace the site files, paste the new `Code.gs`, then Deploy > Manage deployments >
Edit > New version. The URL and token do not change. Old rows stay; new fields add
columns on the next save. Columns for removed fields (energy, sleep) can be deleted by hand.

## Changing what is tracked

Edit the `FIELDS` list at the top of `app.js`. A new `key` adds a new column to the
sheet on the next save. Removing a field leaves its old column and data in place.
Flags: `symptom` (counts toward severity and episodes), `scored` (a choice charted by
position), `episode` (tag listed against episodes), `section` (form heading).

## Sheet columns

`id, logged_at, date, time`, then one column per field key (and `edited_at` after an edit). `logged_at` is the UTC
time of saving; `date` and `time` are the local values from the "When" box, so
backfilled entries keep the day they describe. Multi-select fields are stored as
`A; B; C`.

## Security notes

- Anyone can load the site, but writing or reading requires the token.
- The token is equivalent to a password for this sheet's Log tab only. If a device
  is lost, run `resetToken` in the script editor and enter the new token.
- On iOS, a Home Screen app has its own storage, so enter the settings after installing.
