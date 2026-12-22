# GamesX Tournaments — backend

Express + MySQL API: admin login (super admin + admin), games and tournaments.

## Setup

```bash
cd backend
npm install
copy .env.example .env      # (mac/linux: cp .env.example .env) then fill DB_* and JWT_SECRET
npm run seed                # creates the database, all tables, the admin accounts and the starter games
npm run dev                 # API on http://localhost:6001 (fixed in src/config.js)
```

Then in another terminal run the frontend (`cd gamesxtournaments && npm run dev`) and open
http://localhost:3000/admin/login. After login you land on /admin/dashboard.

- `JWT_SECRET`: any long random string, e.g. `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`
- Admin emails/passwords are set in the `ADMIN_ACCOUNTS` list at the top of `seed.js`; the seed bcrypt-hashes them before saving.
- `npm run seed` is safe to re-run (existing accounts are left alone).
  `npm run seed:reset` resets those accounts' passwords to the values in `seed.js` (and logs them out).

## Super admin vs admin

Both log in on the same page and see the same dashboard. The role is stored only in the
database (not in the login token). The API tells a super admin they are a super admin;
a normal admin only ever sees "admin" and is never shown who the super admin is.
Super-admin-only routes answer a normal admin with 404.

## API

| Method | Path | |
|---|---|---|
| POST | /api/admin/auth/login | `{ email, password }` → sets httpOnly cookie |
| GET | /api/admin/auth/me | current admin (401 if logged out) |
| POST | /api/admin/auth/logout | clears the cookie |
| POST | /api/admin/auth/logout-all | logs this admin out on every device |
| POST | /api/admin/auth/change-password | `{ currentPassword, newPassword }` own password (any admin); other devices logged out |

### Admin accounts (super admin only — normal admins get 404)

| Method | Path | |
|---|---|---|
| GET | /api/admin/admins | all admin accounts |
| POST | /api/admin/admins | `{ name, email, phone?, password, role }` add an admin |
| PATCH | /api/admin/admins/:id/role | `{ role }` (logs them out; at least one super admin must remain) |
| PUT | /api/admin/admins/:id/password | `{ password }` set a normal admin's password (logs them out everywhere) |
| DELETE | /api/admin/admins/:id | remove (not yourself, not the last super admin) |

Passwords: 8–72 characters with at least one letter and one number, stored as bcrypt hashes.
A super admin can't set another super admin's password; each super admin changes their own.

The frontend calls these as `/api/...` on its own domain; `next.config.ts` proxies them to
`BACKEND_URL` (must be `http://localhost:6001`). On the VPS, set `COOKIE_SECURE=true` (HTTPS).

### Games

| Method | Path | |
|---|---|---|
| GET | /api/games | active games (`?all=1` includes switched-off ones) |
| GET | /api/games/counts | open (upcoming + live) tournaments per game |
| GET | /api/games/:id | one game |
| GET | /api/admin/games | all games + tournament count (admin) |
| GET | /api/admin/games/:id | one game (admin) |
| POST | /api/admin/games | add a game |
| PUT | /api/admin/games/:id | edit a game (the id can't change) |
| PATCH | /api/admin/games/:id/active | `{ active }` switch on/off |
| DELETE | /api/admin/games/:id | delete (refused while tournaments use it) |

### Images (Cloudinary)

Every image — game covers, images inside game descriptions and tournament feature images — is
stored on **Cloudinary**; MySQL keeps only the Cloudinary URL. Add your keys to `backend/.env`
(see `.env.example`: `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`,
optional `CLOUDINARY_FOLDER`) and restart the backend.

- The admin panel sends a picked file as a base64 data URL (or a pasted https link). The backend checks
  it (PNG/JPG/WebP, under 3 MB, real image bytes), uploads it with a **signed** request (the API secret
  never reaches the browser) into `<folder>/games` or `<folder>/tournaments`, and saves the URL.
- Pasted links are copied into Cloudinary too, so nothing depends on other sites.
- Replaced, removed or deleted images are also deleted from Cloudinary. If saving fails, images
  uploaded during that request are deleted again.
- Images inside descriptions are delivered with `f_auto,q_auto,c_limit,w_1600` (right format and
  size per browser).
- Descriptions are cleaned on save: only the editor's own formatting survives (no scripts, styles,
  event handlers or `javascript:` links).

### Tournaments

| Method | Path | |
|---|---|---|
| GET | /api/tournaments | `?game=&teamSize=&status=&price=free\|paid&sort=start\|prize` (no room details) |
| GET | /api/tournaments/stats | home page totals |
| GET | /api/tournaments/:id | one tournament (no room details) |
| GET | /api/tournaments/:id/results | final standings |
| GET | /api/admin/tournaments | `?search=&status=` (admin, includes room details) |
| GET | /api/admin/tournaments/stats | active tournament count |
| GET | /api/admin/tournaments/:id | one tournament (admin) |
| POST | /api/admin/tournaments | create (start time must be in the future; optional `image`) |
| PUT | /api/admin/tournaments/:id | edit |
| POST | /api/admin/tournaments/:id/cancel | cancel |
| POST | /api/admin/tournaments/:id/registrations/:regId/remove | remove one team `{ reason? }`; refunds the entry fee, frees the slot, player may join again |
| PUT | /api/admin/tournaments/:id/room | `{ roomId, roomPass }` publish room details |
| PUT | /api/admin/tournaments/:id/results | `{ rows, markCompleted? }` save results (total points and kill prizes are calculated here) |
| DELETE | /api/admin/tournaments/:id | delete (cancel first if teams registered) |

Prize types: `survivalBased` (prize pool + breakup by rank) and `killBased` (`perKillPrize` rupees per kill);
at least one must be on. With both on, a team that wins a survival prize gets only that, and every other team gets
kills x `perKillPrize`, paid on top of the prize pool. In results, send only the survival prize as `prize`; the
saved `prize` is the full amount and `killPrize` is the part from kills.

### SEO

Games and tournaments carry `slug`, `meta_title`, `meta_description`, `focus_keyword` and `noindex`.
Admin forms send them as `seo: { slug, metaTitle, metaDescription, focusKeyword, noindex }`.
An empty slug is generated from the name/title (and kept as-is when editing); slugs are unique.
Public URLs use the slug (`/api/games/:slug`, `/api/tournaments/:slug`); ids still work for old links.

| Method | Path | |
|---|---|---|
| GET | /api/seo/sitemap | indexable games + tournaments (slug, last change) for the website's sitemap.xml |

Upcoming tournaments switch to **live** automatically once their start time passes. Missing tables are
created on every server start, so pulling new code never needs a manual migration.

Not in the backend yet: player accounts, registrations/joining and payments (the frontend still keeps
those in the browser), so room details aren't sent to players yet.
"# gamesxtournament-frontend" 
"# gamesxtournament-backend" 
"# gamesxtournament-backend" 
