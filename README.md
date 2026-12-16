# Better Canvas

A private homework and grades dashboard for **MCPS students**. It puts your Canvas assignments and your StudentVUE grades in one place, shows what is missing or due next, and installs on your phone like an app. Better Canvas reads your school accounts. Tasks, checkmarks and other personal changes stay in Better Canvas.

## Set up your own copy (no downloads or installs)

Better Canvas is for **MCPS students only**. Each student hosts a private copy. Use the same site address and app passphrase on all your devices. You can set it up in a browser, including on a Chromebook.

You need your MCPS Canvas account, a [Render](https://render.com) account and a private PostgreSQL database for sync. If you already have a site, see [Turn on sync for an existing copy](#turn-on-sync-for-an-existing-copy).

### Step 1: Generate your Canvas API key

A Canvas API key (also called an access token) lets your site read your assignments. Treat it like a password. Better Canvas only makes read requests to Canvas.

1. Sign in to [MCPS Canvas](https://mcpsmd.instructure.com) in your browser.
2. Click **Account** (your profile picture, top left), then **Settings**.

   <img src="docs/setup/canvas-key-1-settings.png" alt="Canvas Account menu with Settings highlighted" width="420">

3. Scroll down to **Approved Integrations** and click **+ New Access Token** at the bottom of the list.

   <img src="docs/setup/canvas-key-2-new-token.png" alt="Approved Integrations list with the New Access Token button highlighted" width="520">

4. For **Purpose**, type `Better Canvas`. For **Expiration date**, pick the latest date allowed and **write the date down**. **MCPS keys last at most 90 days**, so you will need to make a new one about every three months (see "When your Canvas key expires" below).
5. Click **Generate Token**.

   <img src="docs/setup/canvas-key-3-form.png" alt="New Access Token form with Purpose and Expiration date" width="520">

6. **Copy the key right away and keep it somewhere private.** Canvas says "Copy this token down now": once you close this window you can never see it again. If you lose it, click **Regenerate Token** (or delete it and make a new one). The old key then stops working.

   <img src="docs/setup/canvas-key-4-copy.png" alt="Access Token Details showing where the token appears, with the warning to copy it now" width="520">

**Only paste the key into your own Render service or the Canvas connection form on your own private site.** Keep it out of chat, GitHub and screenshots.

### Step 2: Prepare storage and start the deploy

Create a private PostgreSQL database dedicated to this copy. For example, in [Neon](https://neon.com/docs/connect/connect-from-any-app), create a project and choose **Connect**. Copy the full PostgreSQL connection string, including its TLS settings. It contains a password. Keep it private and use it only in your hosting settings.

Pick storage that will last as long as you need your data. [Render’s free web service loses local files on restart, and its free Postgres databases expire after 30 days](https://render.com/docs/free).

Click this button and sign in to Render (or create a free account):

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/ewith20es/bettercanvas)

Render reads this project's `render.yaml` file and prepares a new web service in **your** Render account. If it asks for a **Blueprint name**, any name works, for example `bettercanvas`.

### Step 3: Enter your environment variables

Enter the three private settings marked **You enter** before deploying. Never use a `VITE_` prefix for any of these values.

| Variable | Who fills it in | What to put |
| --- | --- | --- |
| `CANVAS_ACCESS_TOKEN` | **You enter** | The Canvas key you copied in Step 1. |
| `APP_PASSWORD` | **You enter** | A password you make up for **your Better Canvas site**, at least 8 characters. Do **not** reuse your Canvas, Google, or school password. |
| `DATABASE_URL` | **You enter** | The full private PostgreSQL connection string from Step 2. |
| `APP_SECRET` | Filled in for you | Keep this generated encryption secret unchanged. You need it to read saved data. |
| `CANVAS_BASE_URL` | Filled in for you | `https://mcpsmd.instructure.com`. Do not change it. |
| `STUDENTVUE_PROXY_PROVIDER` | Filled in for you | `mobile` (signs in to StudentVUE directly with MCPS). |
| `NODE_ENV`, `NODE_VERSION` | Filled in for you | Leave as they are. |

StudentVUE mobile mode automatically retrieves a public app compatibility value
from `https://axum-svue.fly.dev/akey`. That lookup sends no account information;
your StudentVUE sign-in and grade requests go directly to MCPS. If the public key
service is unavailable, the gradebook connection cannot refresh. No extra setting
is required. See [connection details](docs/STUDENTVUE.md).

To edit your settings later, open the service in Render, select **Environment** and choose **Save and deploy** after editing. Keep the database and its encryption secret together across deployments. Losing the secret makes existing data unreadable.

### Step 4: Deploy and sign in

1. Click **Deploy Blueprint** (Render may call it **Deploy** or **Apply**) and wait for the first build to finish. It takes a few minutes. When it is done, your service shows **Live**.
2. Open your service in Render and click the web address near the top, something like `https://bettercanvas-xxxx.onrender.com`. **Bookmark it.** This is your Better Canvas site.
3. On the **App passphrase** screen, type the `APP_PASSWORD` you made up in Step 3.
4. Open **Courses** and use each class's **Schedule period** menu so your classes list in your schedule order. If a Canvas course or section name already says the period (like "Period 3"), it is filled in for you. Canvas has no real class schedule, so the rest you set once yourself. Your choices sync to your other devices.
5. **Set your key reminder:** open **Settings**, enter the expiration date from Step 1 under **Key expiration date**, and click **Save date**. The sidebar then counts down so your key does not expire by surprise.
6. **Optional, for grades:** open **Gradebook**, choose **Student ID and password**, and sign in with your MCPS student ID and StudentVUE password. The Gradebook gets your periods, rooms and bell schedule from StudentVUE automatically.
7. **Optional, on your phone:** open your site and use **Share → Add to Home Screen** (iPhone, in Safari) or **Install app** (Android/Chrome). **Settings → Install the app** also shows how.

### Turn on sync for an existing copy

1. Deploy the version that includes **Settings → Cloud sync**. If you have unsynced tasks, keep the original browser signed in and do not clear its data.
2. In Render → your web service → **Environment**, add `DATABASE_URL` from Step 2. Keep your existing `APP_SECRET`. If it’s missing, set a strong random value of at least 32 characters. Choose **Save and deploy**. No separate database migrations are needed.
3. Open the site on the device that has your tasks first. Once Canvas connects, wait for **Settings → Cloud sync → Synced**. Then open the same site on your other devices. Existing browser data is imported for the matching Canvas account.

Without a configured database on Render, the app still works in **This device only** mode. Clearing the browser or signing out then removes local tasks. A public demo never uploads your preferences.

### What syncs

- Your site saves personal tasks, their dates and time intervals, completion marks, submitted-in-person records, hidden assignments and courses, course nicknames, colors and periods, timezone, theme, layout choices, bell settings and the Canvas key reminder.
- Changes save automatically. Open devices check for new changes on launch, when you switch back, after reconnecting and every 30 seconds while visible. **Sync now** checks immediately. Edits to different items merge. If two devices change the same field before syncing, the newer saved server version wins.
- Unsaved edits wait in this browser and retry after a connection failure. Wait for **Synced** before signing out. Signing out or clearing device data keeps cloud changes. Only turn on **Offline assignments** on a trusted device. That choice, the offline copy, and StudentVUE sign-ins stay on each device. Grades and what-if changes are excluded from workspace sync.
- The Canvas key is shared by the server. Once connected, you can replace it in **Settings → Canvas connection**. The server checks the new key, encrypts it separately, and never sends it back to your devices. Changing `CANVAS_ACCESS_TOKEN` in Render overrides the in-app replacement.

### Optional poll: Did you host your own copy?

Once your copy is running, you can [vote “I hosted my own copy” on GitHub](https://github.com/ewith20es/bettercanvas/issues/new?title=Self-host%20poll%3A%20I%20hosted%20my%20own%20copy&body=I%20hosted%20my%20own%20copy.). Sign in and submit the prefilled issue once per person. Your GitHub username and vote will be public. No site URL, school information, or credentials are needed.

[See the reported votes](https://github.com/ewith20es/bettercanvas/issues?q=is%3Aissue%20in%3Atitle%20%22Self-host%20poll%3A%20I%20hosted%20my%20own%20copy%22). This counts voluntary reports, not every deployment.

### Good to know

- If you see **Demo workspace**, connect your key in Settings on a private, sync-enabled copy, or set `CANVAS_ACCESS_TOKEN` in Render.
- **"Canvas token expired or was rejected"?** The key is wrong, expired, or was deleted in Canvas. Make a new one (Step 1) and replace it as described below.
- If the site fails to start, check Render’s logs and verify the database connection, `APP_PASSWORD` and `APP_SECRET`. Keep credentials private.
- **First load is slow sometimes.** Render's free plan puts your site to sleep after 15 minutes without visitors. The next visit shows a loading page for about a minute while it wakes. This is normal.
- When your Canvas key expires, generate a new one and select **Verify and save key** in Settings. On a site without sync, replace `CANVAS_ACCESS_TOKEN` in Render and deploy. Update the reminder under **Key expiration date**.
- **Getting updates:** the template follows `ewith20es/bettercanvas`, branch `main`, with **Auto-Deploy → On Commit**. Supported Git-connected copies rebuild on maintainer pushes without separate approval. Your environment settings are kept. You can disable automatic updates in Render or use **Manual Deploy → Deploy latest commit**.
- **Existing copies:** check your service's **Settings** for the upstream repository, branch `main`, and **Auto-Deploy → On Commit**. For Blueprint-managed copies, sync the updated Blueprint and review the changes before applying. Copies linked to a fork follow that fork instead of upstream pushes. Keep existing secrets and add the database URL to enable cloud sync.
- **Auto-Deploy unavailable?** Render requires a connected Git provider; services created through **Public Git Repository** do not support automatic deployments. This YAML cannot remove that restriction. Use manual deploys unless you can configure a supported Git connection. See [Render deployment requirements](https://render.com/docs/deploys) and [Deploy to Render buttons](https://render.com/docs/deploy-to-render).
- **Keep your site address and `APP_PASSWORD` to yourself.** Anyone with both can see your assignments.
- **Free plan limits:** one Better Canvas site fits within Render's free monthly hours. Other free Render services in the same account share those hours.

If something goes wrong, ask in the [support Discord](https://discord.gg/e7Cwd6YWHU).

## Features

- Choose **Add task** on Home, Assignments or Calendar. Add an optional course, date and time, or turn on **Interval** to enter a start and end on the same day. The end time is the deadline. Without a date, times are for display only. Check off a task to complete it, reopen it under Submitted or All, or use the pencil to edit or delete it. Tasks never affect grades.

- Home: missing/overdue/redo work first, followed by Today, Tomorrow, Later, and undated work.
- Assignments: search, course filter, All / Upcoming / Missing / Submitted / Graded / Hidden, plus a Needs work filter. Missing includes both Canvas-marked missing work and overdue unsubmitted assignments, with a red count badge when any remain. Hidden assignments and courses are excluded from the badge.
- Hide announcement-like assignments with the eye button. They turn gray until you leave the current page or assignment tab. Find and restore them under Hidden, with search, course/status filters, and sorting by due date, name, or course. Hiding and marking work submitted in person are personal records. They do not change Canvas.
- Calendar: assignment deadlines, month navigation, selected-day agenda, and undated work.
- Courses: show or hide courses and edit nicknames, colors and schedule periods.
- Gradebook opens with official StudentVUE grades. Select **Unofficial (Canvas + StudentVUE)** above the bell settings to include current Canvas scores and new assignments for the selected class and quarter. Blue badges identify Canvas changes. Red rows are your own what-if edits. Combined and what-if percentages are estimates.
- Settings: connection state, per-course update results, timezone, theme, optional offline data, installation instructions, clear data, and sign out.
- Assignment details: due/submitted times, grading, missing/late flags, points, availability, and the Canvas link.

Submission, grading, and deadline status are independent. A graded zero can still be missing. Overdue is calculated; Missing and Late come from Canvas. External-tool or absent submission data gets an explicit check/unavailable label. The app cannot submit work or mark something submitted.

## For developers

Running the code on your own computer, configuration details, how the StudentVUE connection works, and the project structure are in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Copyright and Licensing

Copyright © 2026 Evan Zhang and Sean Zhang. All rights reserved.

Better Canvas's original source code, interface, documentation, graphics,
and other original materials may not be copied, modified, redistributed,
published, hosted, or used in another project without prior written
permission.

**Personal-use exception:** any current MCPS student may deploy an unmodified copy of this software for their own personal, non-commercial use by following the setup instructions in the README. This exception does not permit modifying, redistributing, or selling the software, or hosting it for anyone other than yourself.

Third-party packages and other third-party materials remain subject to
their respective licenses.

See [LICENSE.md](LICENSE.md) for the complete notice.
