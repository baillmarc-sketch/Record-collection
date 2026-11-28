# CRATE

A public, phone-first site for a record collection. Anyone can browse it, and only the owner can edit. It syncs both ways with Discogs.

- **Stack:** vanilla HTML/CSS/JS on Vercel, Supabase (Postgres, Auth, Storage), and Vercel functions that keep the Discogs token on the server.
- **Look:** record-store bins. Covers sit in crates behind cardboard dividers, with a grading sticker on each sleeve.
- **Private by design:** prices, where you bought each record and wish-list target prices live in `records_private`, which has no public access at all.

## Status

Phase 1 plus the Discogs sync is built:

- Public crates, grouped by Discogs style by default. You can switch to genre, your own tags or A–Z.
- Search across artist, title, label and track names.
- Record detail with tracklist.
- Public wish list (no prices).
- Owner sign-in.
- Add a record by searching Discogs, or by hand.
- Edit records, including private fields.
- "Bought it" moves a record from the wish list to the crates.
- Random "Pick one" that skips the last 5 picks.
- CSV export.
- **Two-way Discogs sync:** Pull, Fetch tracklists + covers, Push.

Next is Phase 2, the barcode scanner.

## iPad + iPhone

- **iPad, landscape (by the turntable):**
  - Split view: crates on the left, the record you tap on the right.
  - The crates keep their scroll position and search.
  - The cover scales to the screen height so the tracklist (Side A / Side B) stays in view.
  - **Stay awake** in the header keeps the screen on. It needs iPadOS 18.4+ when the app is added to the Home Screen; on older versions it works in Safari only.
- **iPad, portrait:** single-column layout.
- **iPhone:** bottom tab bar within thumb reach, 44pt+ touch targets, safe-area aware, no zoom on input focus.
- **Install:** in Safari, Share → Add to Home Screen on either device. It opens full screen with its own icon.

## Discogs sync: how it works

- **Auth:** a Discogs personal access token. It's a single-user app, so OAuth adds nothing. The token can read and write your own collection and wantlist.
- **Pull:**
  - Every copy in your Discogs collection comes in as an owned record, and everything on your wantlist comes in as a wish-list item.
  - Media condition, sleeve condition and notes come across too.
  - Records you edited in CRATE since the last sync keep your edits.
- **Fetch:** pulls tracklists, country and barcode, and copies each cover into your own Supabase storage. Discogs allows 60 calls a minute, so a big collection takes a few minutes. It's safe to stop and resume.
- **Push:**
  - New owned records go into your Discogs collection (Uncategorized folder).
  - New wish-list items go onto your Discogs wantlist.
  - Records you bought come off your wantlist.
  - Condition and notes edits are sent to the matching copy.
- **Auto-push:** the Discogs page has a toggle, on by default, that pushes each save automatically.
- **Never deletes on either side.** Deleting a record or marking it sold in CRATE leaves Discogs alone.
- **Never sent to Discogs:** prices and where you bought things.
- **Records with no Discogs release id** are left alone by sync. Add the id on the edit screen to link one.

## Setup (about 20 minutes)

1. **Supabase**
   - Create a project. The free tier is fine.
   - In the SQL editor, run `supabase/migrations/0001_init.sql`.
   - Under Authentication → Users → Add user, create your login (email + password).
   - Under Authentication → Providers → Email, turn **off** "Allow new users to sign up".
   - In the SQL editor, register yourself as the owner: `insert into app_owner (user_id) values ('<your user id>');`
2. **Discogs**
   - Go to discogs.com → Settings → Developers → **Generate new token**.
3. **Vercel**
   - Import this repo. No build step is needed.
   - Add the environment variables from `.env.example`:
     - `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`, from Supabase → Project Settings → API.
     - `DISCOGS_TOKEN` and `DISCOGS_USERNAME`.
   - Deploy.
4. **First sync**
   - Open the site and tap the lock to sign in.
   - Go to **Discogs** → **Sync everything**.
5. **Domain**
   - Point a Cloudflare domain at the Vercel project.

## Local dev

```bash
npm install
cp .env.example .env    # optional; without it the app runs in demo mode
npm run dev             # http://localhost:3000
npm test                # mapping + sync engine
npm run test:db         # schema, RLS, sync trigger on a throwaway Postgres (needs Postgres 15+)
```

## Layout

```
public/            front end (no build): index.html, app.js, store.js, styles.css
api/               Vercel functions: config, lookup, release, discogs/{status,pull,hydrate,push}
lib/               discogs client, field mapping, sync engine, Supabase repo
supabase/          SQL migration
test/, scripts/    unit tests, DB test, local dev server
```
