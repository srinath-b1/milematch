# MileMatch 🚚

Truckers post their empty **return route**. Shippers along that road book the free space and track the truck live on a map.

**Free to run:** OpenStreetMap maps, OSRM road routing, address search, mobile + password login, live GPS. No API keys or credit card needed.

---

## Part 1: Run on your Mac

```bash
cd ~/MileMatch
npm install
node server.js            # or: PORT=5050 node server.js
```
Open **http://localhost:3000** (or the port you chose).

**Test with two people:**
1. **Driver** (normal Chrome window): **Sign in ▸ Create account**. Switch to **Driver ▸ Post return trip**, choose start and end, then **Publish**.
2. **Shipper** (private window, ⌘ + Shift + N): **Find trucks**. Click the trip to see its route, then **Book this truck**. Set pickup and drop on that road and create a second account with another number.
3. **Driver:** **Accept ▸ Start trip · GPS** (or **Simulate** on a laptop).
4. **Shipper:** **My bookings ▸ Track live**.

---

## Part 2: Put it online with Netlify (free)

You need three free accounts: **GitHub**, **Neon** (database) and **Netlify** (website + server).

### Step 1: Create the database (Neon)
1. Go to **https://neon.tech** and sign up (Google sign-in works).
2. Click **Create project**. Name it `milematch` and choose the region **closest to India** (e.g. Singapore). Click **Create**.
3. On the project dashboard, click **Connect**. Copy the **connection string**. It looks like
   `postgresql://user:password@ep-xxxx.ap-southeast-1.aws.neon.tech/neondb?sslmode=require`
   Keep it for Step 4. The tables are created automatically.

### Step 2: Put the code on GitHub
1. Go to **https://github.com/new**. Name the repository `milematch`, choose **Private**, and click **Create repository**.
2. On the new repository page, click **uploading an existing file**.
3. In Finder, open your **MileMatch** folder and drag in **everything inside it**: `netlify.toml`, `package.json`, `server.js`, and the `server`, `public`, `netlify` and `android-app` folders.
   - Don't upload `node_modules` or `data.json`.
4. Click **Commit changes**.

To see hidden files like `.gitignore` in Finder, press ⌘ + Shift + . (they're optional).

### Step 3: Create the site on Netlify
1. Go to **https://app.netlify.com** and sign up with GitHub.
2. Click **Add new project** (or **Add new site**) **▸ Import an existing project ▸ GitHub**, and allow access to the `milematch` repository.
3. Netlify reads the settings from `netlify.toml` automatically. Leave them as they are and click **Deploy**.

### Step 4: Add the 2 secret settings
1. In your Netlify project, go to **Project configuration ▸ Environment variables ▸ Add a variable**.
2. Add:

   | Key | Value |
   |---|---|
   | `DATABASE_URL` | the Neon connection string from Step 1 |
   | `SESSION_SECRET` | a long random text. Make one in Terminal: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |

3. Go to **Deploys ▸ Trigger deploy ▸ Deploy site**, so the new settings take effect.

### Step 5: Check it works
1. Open `https://YOUR-SITE.netlify.app/api/health`. You should see `{"ok":true,"missing":[]}`.
   If `missing` lists something, add that setting (Step 4) and deploy again.
2. Open `https://YOUR-SITE.netlify.app` and create an account.
3. **On your phone**, open the same link. Because it's https, **phone GPS works**: post a trip as a driver and tap **Start trip · GPS**.

**Updating later:** change files on GitHub (upload again) and Netlify redeploys automatically.

**Optional settings** (same Environment variables page):
- `ALLOW_SIMULATION` = `true`: shows the **Simulate** button online, useful for demos. It's off by default so drivers can't fake their location.
- `GOOGLE_MAPS_BROWSER_KEY` / `GOOGLE_MAPS_SERVER_KEY`: switch to Google Maps (needs Google billing).

**How live updates work on Netlify:** Netlify can't keep a connection open, so pages refresh automatically, every ~4 seconds while a truck is moving and ~12 seconds otherwise, and pause when the tab is hidden. Netlify's and Neon's free plans have monthly usage limits; check the **Usage** pages in each dashboard as you get more users.

---

## Part 3 (optional): Android driver app with background GPS

In a browser, GPS stops when the phone locks. The app keeps tracking with the screen off.

1. Install **Android Studio** (free) from https://developer.android.com/studio.
2. Run:
   ```bash
   cd ~/MileMatch/android-app
   node setup-android.js https://YOUR-SITE.netlify.app
   npx cap open android
   ```
3. Connect an Android phone by USB (turn on **Developer options ▸ USB debugging**) and press **▶ Run**.

---

## How it works
- **Matching:** a truck matches only if its road passes near both pickup and drop, in the right direction, and hasn't passed the pickup yet. The server checks this again and calculates the fare (stretch × weight × rate, minimum ₹500).
- **Status flow:** request → accept/decline → picked up → delivered. Only the driver can accept and deliver; the shipper can cancel.
- **GPS:** positions are queued on the phone when there's no signal and sent when it returns. Short signal drops don't interrupt the driver.
- **Privacy:** the public map shows moving trucks only approximately (~1 km). The exact position and phone numbers are visible only to the matched driver and shipper.
- **Security:** passwords are hashed (scrypt), with HttpOnly session cookies, cross-site request blocking, rate limits and input validation. All user text is shown as plain text, never as code.

## Files
```
netlify.toml                Netlify settings
netlify/functions/api.mjs   the API as a Netlify Function
server/app.js               API logic (shared)
server/index.js, server.js  Node server for your Mac / other hosts (instant updates)
server/db.js                PostgreSQL + local JSON storage
public/                     website
android-app/                Android driver app (Capacitor)
```
