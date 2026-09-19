# Engineering Archive

A self-hosted archive for water engineering site photos, videos and general
work files. It indexes files living on NAS-backed volumes, pulls metadata
(EXIF/GPS/camera info for photos, duration/GPS for video) out of them
automatically, and lets you organize everything by **asset** (a pump
station, reservoir, pipeline, etc.) and **asset type**.

## How it works

- **Backend** — Node.js/TypeScript (Fastify + Prisma/SQLite). Walks the
  media and files volumes, extracts metadata, generates thumbnails, and
  serves a REST API.
- **Frontend** — React/TypeScript (Vite + Tailwind). Dashboard, gallery, a
  map of geotagged assets (Leaflet), a bulk review queue for newly-scanned
  photos, duplicate-file detection, a global search box, an asset browser
  (with a parent/child tree), a file browser (with drawing revisions), a
  direct upload page for capturing from a phone, and user/audit-log
  management.
- **Storage** — three separate volumes:
  - `MEDIA_ROOT` — your photos/videos (read from your NAS).
  - `FILES_ROOT` — general work files: drawings, reports, spreadsheets (read
    from your NAS).
  - `APP_DATA_DIR` — the app's own SQLite database and generated thumbnail
    cache (a local Docker volume, not on the NAS).

### Auto-sorting

On each scan, every photo/video is matched to an **asset** two ways, in
order:

1. **GPS proximity** — if the file has GPS metadata and any asset has a
   lat/lon set, the nearest asset within `ASSET_MATCH_RADIUS_METERS`
   (default 200m) is used.
2. **Folder name** — otherwise, if any ancestor folder of the file matches
   an asset's name (case-insensitive), that asset is used.

So the simplest way to get organized: create an asset per site with the
same name as the folder you already keep its photos in (e.g. a folder
`Hillcrest Pump Station/` under your media volume matches an asset named
"Hillcrest Pump Station"), and/or set each asset's lat/lon once and let GPS
do the sorting for geotagged phone/drone photos.

Auto-matched items are flagged `needsReview` until you confirm or reassign
them in the UI, so nothing gets silently mis-filed. The **Review** page
steps through everything that needs review one at a time (asset dropdown
pre-filled with the auto-match, confirm with Enter, skip with →) instead of
hunting through the gallery. A "Delete from archive & NAS" button is also
there for shots that shouldn't have been kept at all (blurry, duplicate,
irrelevant) — it permanently removes the database record, the thumbnail,
and the original file on the NAS, after a confirmation prompt. It's
deliberately not bound to a keyboard shortcut, unlike Confirm/Skip, so it
can't be triggered by a stray keypress while moving quickly through a
queue.

General files (drawings, PDFs, spreadsheets, docs) are indexed the same way
via folder-name matching and get a best-guess `category` from their file
extension.

### Drawing/document versioning

Two or more `FileDocument`s can be linked as revisions of the same
underlying drawing — from the **Files** page, "Link to…" on a document lets
you pick which sibling document (matched by filename, among documents on
the same asset) it's a revision of; "Label" sets free text like "Rev A" /
"Issued for Construction"; "History" expands the full revision group inline.
Revisions are stored flat (every revision points at the same root document,
not at each other), so looking up "every version of this drawing" is always
a single lookup regardless of how many revisions exist.

### Asset hierarchy

Assets can nest under a parent (e.g. a Treatment Plant as the parent of its
own pump stations) — set it from the "Parent asset" dropdown when creating
an asset, or change it later from the "Parent" column on the **Assets**
page, which renders the full list as an indented tree.

### Search

The search box in the top nav (`GET /api/search?q=`) looks across assets
(name, description, address), media (filename, path, camera/lens, reverse-
geocoded location, tags, and its asset's name), and files (filename, path,
category, description, and its asset's name) in one query, grouped on a
single results page.

### Asset types

The **Assets** page's "Add water engineering asset types" button seeds ~28
types spanning water supply (treatment plants, reservoirs, elevated tanks,
pump/booster stations, bores, valves, hydrants, meters, backflow devices,
dosing stations), wastewater (WWTP, sewer pump stations, manholes, odor
control, screening/grit, sludge handling), stormwater (detention basins,
outlets, weirs, gross pollutant traps), and general infrastructure
(pipelines, bridges/culverts, SCADA sites, backup generators). It's
idempotent — safe to click again later, it only adds types you don't
already have — so it's also how you pick up new ones added in a future
update.

### Bulk actions & saved searches

The Gallery and Search pages have a "Select" toggle that turns each photo
into a checkbox — with items selected, a toolbar lets you reassign them all
to one asset, add a tag to all of them, or delete them all (from the
archive and the NAS), in one action instead of one item at a time. The
Files page has the equivalent single-column bulk reassign already built
into its asset dropdown per row.

Any filter combination on Gallery or Files can be saved by name ("+ Save
current search") and reapplied later with one click from the sidebar —
handy for filters you come back to often, like "needs review" or a
particular asset type.

### Mobile upload

The **Upload** page lets you capture or pick photos/videos straight from
your phone's browser (`capture="environment"` opens the camera directly on
mobile) and push them into the archive over your normal login — no need to
plug in the phone and wait for the next scan. "Attach my current location"
uses the browser's Geolocation API so GPS-based auto-sorting still applies
even though there's no EXIF GPS tag from typical browser camera captures.
Files land under `MEDIA_ROOT/Mobile Uploads/<date>/`; assign an asset up
front or leave it for the Review queue.

### Site visit reports

Each asset's detail page has a "Site visit report" form — pick an optional
date range and add free-text notes, and it generates a PDF (via
[pdfkit](https://pdfkit.org/)) with your notes on the cover page followed by
one page per photo in that range, built on demand from whatever's already
in the archive. Nothing about the report itself is saved — regenerate it
any time with different notes or a different range.

## Integrations

The **Integrations** page in the app manages API keys for other services to
talk to this archive. Every external call is authenticated with an
`X-API-Key` header checked against a key created there; keys carry a `read`
and/or `write` scope and can be revoked at any time. Full request examples
(with your actual server URL and a placeholder for the key) are shown on
that page once you're running the app — the summary below is just the shape
of each integration.

### SirisAI

[SirisAI](https://github.com/bradmairs/SirisAI) discovers tools automatically
from an OpenAPI spec, and only ever calls `GET` operations on them (it has no
concept of a destructive/mutating auto-discovered tool). This archive exposes
exactly that at `GET /api/openapi.json`, covering:

- `GET /api/external/status` — media/file/asset counts and the last scan result
- `GET /api/external/recent-media` — recently imported photos/videos, optionally filtered by asset
- `GET /api/external/assets` and `GET /api/external/assets/{id}` — asset list/detail
- `GET /api/external/search?q=` — the same cross-entity search the web UI's search box uses (assets, media, files), API-key authenticated and trimmed to identifying fields

Create a **read**-scoped API key, then register this archive from SirisAI with
`POST /siris/integrations`, passing `base_url` (this app's URL), `spec_url`
(`<base_url>/api/openapi.json`), `auth_header_name: "X-API-Key"`, and
`auth_header_value` set to the key.

### APD project management app (GVW site visits)

The [APD dashboard](https://github.com/bradmairs/APD-Project-Management-Dashboard)
already extracts GPS/timestamp from EXIF on its `SiteVisitPhoto` uploads but,
as of this writing, has no export mechanism yet — this archive exposes the
**receiving** end so that export can call straight into it once it's built:

`POST /api/external/site-visit-photos` (multipart, requires a **write**-scoped
key) accepts a `file` plus form fields `projectName` (or an explicit
`assetId`), `siteVisitId`, `latitude`/`longitude`/`takenAt` (used in place of
whatever EXIF this app would otherwise extract), and `externalId` +
`externalSource` — passing the same `externalId` again updates the existing
item instead of creating a duplicate, so a retried webhook call is safe.

`projectName` is matched against asset names using the exact same
folder-name logic the scanner uses (see Auto-sorting above) — name an asset
the same as the APD project and photos land on it automatically, with
`needsReview` left `true` since it's a fuzzy match. Passing `assetId`
explicitly instead skips matching entirely and clears `needsReview`.

## Running with Docker (production)

The app is designed to run in Docker on a Linux server, reading your NAS
shares as bind-mounted volumes.

### 1. Mount the NAS shares on the host

Docker bind mounts need the NAS share already mounted on the host
filesystem — mount it there first (not from inside the container). On the
Linux server, e.g. for an SMB/CIFS share:

```bash
sudo mkdir -p /mnt/nas/engineering-media /mnt/nas/engineering-files
sudo apt install cifs-utils   # if not already installed
```

Add to `/etc/fstab` (adjust share names/credentials):

```
//192.168.0.211/media   /mnt/nas/engineering-media  cifs  credentials=/etc/nas-credentials,uid=1000,gid=1000,iocharset=utf8  0  0
//192.168.0.211/files   /mnt/nas/engineering-files  cifs  credentials=/etc/nas-credentials,uid=1000,gid=1000,iocharset=utf8  0  0
```

(`/etc/nas-credentials` containing `username=...` / `password=...`, mode
`600`.) Then `sudo mount -a`.

For an NFS export instead:

```
192.168.0.211:/volume1/media   /mnt/nas/engineering-media  nfs  defaults  0  0
192.168.0.211:/volume1/files   /mnt/nas/engineering-files  nfs  defaults  0  0
```

### 2. Configure and start the stack

```bash
cp .env.example .env
# edit .env: set MEDIA_HOST_PATH / FILES_HOST_PATH to the mount points above

docker compose up -d --build
```

The web UI is then available at `http://<server-ip>:8080` (or whatever
`WEB_PORT` you set). The backend's SQLite database and thumbnail cache live
in a named Docker volume (`app_data`), independent of the NAS volumes.

### 3. First-time setup

1. Log in with the `ADMIN_USERNAME` / `ADMIN_PASSWORD` you set in `.env` —
   see [Users & login](#users--login) below.
2. Go to **Assets**, and click "Add water engineering asset types" to seed
   the default types (Water Treatment Plant, Dam, Reservoir, Pump Station,
   Manhole, and 20+ more) — or add your own.
3. Create an asset for each site, matching the folder name you use on the
   NAS where possible, and set lat/lon if you know it.
4. Click **Scan media** / **Scan files** on the dashboard (or wait for the
   scheduled scan — see `SCAN_INTERVAL_MINUTES`).

## Users & login

The web UI sits behind username/password logins — there's no
self-registration. The first account is created automatically the first
time the backend starts with an empty user table, from the `ADMIN_USERNAME`
/ `ADMIN_PASSWORD` you set in `.env` (defaults to `admin` / `change-me` —
change it before exposing this beyond your own LAN). After that first
account exists, those two variables are ignored.

Every login has one of two roles:

- **Admin** — full access: upload, edit, tag, reassign, delete, run AI
  analysis/OCR, manage users, download backups, everything.
- **Viewer** — read-only: can browse, search, download originals/files,
  view AI descriptions and OCR text, and generate/download site visit
  reports, but every write request (upload, edit, delete, tag, reassign,
  bulk actions, user/asset-type management, backups) is rejected with a
  403, both in the UI (write controls are hidden/disabled) and at the API
  itself. The first account created on initial startup is always an admin;
  every login created after that defaults to **viewer** unless you pick
  "Admin" on the create-login form.

- **Users** page (admin-only) — add a login for each person (choosing its
  role), change an existing login's role from a dropdown, or remove one.
  You can't change your own role, delete your own login while signed into
  it, delete or demote the last remaining admin, or delete the last
  remaining login — there's always at least one way in.
- **Account** page — change your own password (this also signs out every
  *other* session for your login) and see/revoke your active sessions.
- **Audit log** (linked from the Users page, admin-only) — every
  reassignment, retag, rename, delete, user/asset/role change, and login
  attempt (successful or failed, with the source IP) is recorded with who
  did it and when. Failed logins are highlighted so a brute-force attempt
  is easy to spot.

A session lasts `SESSION_TTL_DAYS` (30 by default) and is stored as an
`httpOnly` cookie, so it isn't reachable from page scripts. Set
`COOKIE_SECURE=true` only if you put this behind HTTPS — over plain HTTP
(the common case for a LAN-only deployment) it must stay `false` or browsers
will refuse to send the cookie at all.

The external integrations (SirisAI, the APD project-management app) are
unaffected — they authenticate with their own API key (see
[Integrations](#integrations)), not this login.

## Security

This app defaults to settings that are fine for a LAN-only deployment but
**not** safe as-is for something reachable from the internet. If you're
putting this behind a public domain/reverse proxy, go through this list:

- **`CORS_ORIGIN`** — set it to your actual public URL (e.g.
  `https://archive.example.com`), not the default `*`. A wildcard lets any
  website make unauthenticated requests to your API from a visitor's
  browser.
- **`COOKIE_SECURE=true`** — only once you're served over HTTPS end-to-end.
  This marks the session cookie `Secure`, so it's never sent over a
  downgraded/plain-HTTP connection. Leave it `false` if you're not behind
  TLS (it'll break login otherwise, since browsers won't send a `Secure`
  cookie back over HTTP).
- Put this behind a reverse proxy that terminates TLS (Caddy, nginx,
  Cloudflare Tunnel, etc.) — the app itself doesn't do TLS termination.
- Pick a real `ADMIN_PASSWORD` before first startup — see
  [Users & login](#users--login).

Built in, regardless of how you deploy it:

- **Login rate limiting** — `POST /api/auth/login` is capped at
  `LOGIN_RATE_LIMIT_MAX` attempts (default 10) per `LOGIN_RATE_LIMIT_WINDOW`
  (default 5 minutes) per client IP, on top of a more generous whole-API
  ceiling (`RATE_LIMIT_MAX`/`RATE_LIMIT_WINDOW`, default 300/minute) — both
  tunable in `.env`. Client IPs are read from `X-Forwarded-For`, set by the
  bundled nginx container from the real connecting address; the backend is
  never reachable directly (docker-compose only `expose`s it on the internal
  network), so this can't be spoofed by a client.
- **Security headers** (set by the frontend's nginx, `frontend/nginx.conf`)
  — a Content-Security-Policy scoped to the app's actual resources (its own
  bundle, same-origin API calls, and the OpenStreetMap tile hosts the Map
  page uses), plus `X-Frame-Options: DENY`, `X-Content-Type-Options:
  nosniff`, a restrictive `Permissions-Policy`, and `Strict-Transport-
  Security` (only enforced by browsers once you're actually on HTTPS).
- **Failed-login logging** — see the Audit log bullet above.

- **Role-based access control** — see [Users & login](#users--login). Every
  non-`GET` request is rejected for a viewer login at the API layer
  (`blockViewerWrites`), not just hidden in the UI, and a handful of
  identity/security-sensitive routes (users, audit log, API keys, backup)
  require admin regardless of HTTP method.
- **Database backups** — see [Backup & disaster
  recovery](#backup--disaster-recovery) below. Keep at least one recent
  backup somewhere other than the NAS this app runs on.

Not built in yet — see [Suggested features to build
next](#suggested-features-to-build-next) for 2FA/passkeys and IP
allowlisting if you want stronger guarantees than a password login.

## AI photo/video analysis (optional)

If you already run [Ollama](https://ollama.com) somewhere on your network
with a vision-capable model pulled (e.g. `qwen3.5`, `llama3.2-vision`,
`llava`), the archive can use it to help organize new photos and videos as
they're scanned in:

- A one-line description of the equipment/scene (e.g. "underground valve
  chamber with blue gate valve"), which also becomes searchable text. For
  videos this is based on the same representative frame already extracted
  for the thumbnail, so it's only ever a snapshot of one moment, not the
  whole clip.
- A standardized filename suggestion:
  `YYYY-MM-DD_HHmmss_<asset>_<short-description>.jpg` (the asset segment is
  omitted when nothing's matched yet — the item still needs review either way).
- For items the GPS/folder matcher couldn't place, a best-guess existing
  asset match based on keyword overlap between the description and asset
  names.

None of this is applied automatically — the description and suggestions
show up on the item's detail page (and in the Review queue) for you to
review, and renaming the actual file on the NAS only happens when you
click "Rename file to this." Prefer your own name instead? Every rename
control has a plain "type your own name" option next to it — it keeps
the original extension and skips straight past the AI suggestion. A
"Re-analyze" button lets you retry a single item at any time (useful
right after pulling a new/better model).

Enable it by setting three variables in `.env`:

```bash
AI_VISION_ENABLED=true
OLLAMA_BASE_URL=http://192.168.0.x:11434   # wherever Ollama is reachable from this server
OLLAMA_VISION_MODEL=qwen3.5                 # must be a model with vision support
```

Analysis runs inline during scans (one inference per new/changed photo,
roughly half a second once the model is warm), so it only adds noticeable
time to the very first scan of a large backlog. If Ollama is unreachable or
times out, the photo is just left un-analyzed and retried on the next scan
— it never fails the scan itself.

## Site visit reports

From an asset's detail page (admin only to generate; anyone can view/
download), fill in an optional date range and notes and click "Generate
PDF" — it builds a PDF of that asset's photos (cover page with your notes,
one page per photo) and **saves it** as a record under that asset, rather
than just streaming a throwaway download like before. Past reports are
listed underneath with who generated them and when, a download link, and
an admin-only delete button. Deleting an asset also deletes its saved
reports.

## Backup & disaster recovery

The **Users** page (admin-only) has a "Download database backup" link —
it triggers `GET /api/backup`, which uses SQLite's `VACUUM INTO` to take a
consistent snapshot of the live database (safe even with concurrent
writes; never a raw file copy, which could catch SQLite mid-write) and
streams it down as a timestamped `.db` file. This only backs up the
database (assets, tags, users, audit log, saved searches, report/API-key
metadata) — your actual media and file originals live on the NAS volumes
you mounted at `MEDIA_ROOT`/`FILES_ROOT` and should be backed up by
whatever already backs up that storage (the database alone is enough to
lose everything organizationally if it's gone, even with the files intact
on disk). Keep at least one copy of both somewhere other than the NAS this
app runs on.

## Thumbnail/video quality & rotation

- `THUMBNAIL_WIDTH` / `THUMBNAIL_QUALITY` (defaults `480` / `78`) control
  the size and JPEG quality of generated photo/video thumbnails — raise
  `THUMBNAIL_WIDTH` for a sharper gallery grid at the cost of more disk
  space and slower scans, or lower it on constrained hardware.
- Video thumbnails are generated with the correct orientation
  automatically — rotation metadata written by phones/drones (both the
  modern `side_data_list` rotation and the legacy `rotate` tag) is read
  during ffprobe metadata extraction and applied as an explicit ffmpeg
  filter, so a video shot in portrait or upside-down no longer produces a
  sideways/upside-down thumbnail.

## OCR (searchable scanned documents)

Set `OCR_ENABLED=true` to extract text from scanned drawings/documents
(images and PDFs) as they're scanned into the **Files** area, so a
scanned-and-not-typed document becomes findable by its contents in
[Search](#search) and the Files page. Runs fully offline — the English
language model ships as an npm dependency, no network access needed at
runtime (unlike some OCR setups that fetch language data from a CDN on
first use, which won't work in an offline/LAN-only deployment).

- Runs automatically during a Files scan for new/changed documents, and is
  retried automatically for existing documents that haven't been OCR'd
  yet.
- On the Files page, a document with no extracted text yet shows an
  "Extract text" button (admin-only) to run it on demand; once extracted,
  a text preview is shown (hover for the full text).
- PDFs are rasterized to images first via `poppler-utils` (bundled in the
  backend Docker image) before OCR, up to `OCR_MAX_PDF_PAGES` pages
  (default `3`) — set higher for long scanned document sets, at the cost
  of slower scans.
- OCR never fails a scan — if it errors or times out, the document is just
  left without extracted text and retried on the next scan.

## CSV export

Every list view has an "Export CSV" link that exports the currently
filtered results (respecting whatever search/filter/tag/date-range is
applied) as a CSV file, suitable for opening in Excel or importing
elsewhere:

- **Gallery** — photos/videos, with capture date, GPS, location, tags, and
  review status.
- **Files** — documents/drawings/spreadsheets, with category, asset,
  description, and revision label.
- **Assets** — the full asset list, with type, parent, description,
  coordinates/address, and media/file counts.

## Installable app (PWA)

The web app is installable — on a phone, "Add to Home Screen" (iOS Safari)
or the install prompt (Android Chrome) adds it as a standalone app icon
that opens without browser chrome; on desktop, most Chromium browsers show
an install icon in the address bar. This only caches the app shell
(HTML/CSS/JS/icons) for a faster, more native-feeling launch — API calls
are always live, never cached, so you always see current data and it
still requires a network connection to actually load your archive (this
isn't an offline-capable app, just an installable one).

## Local development

Requires Node 20+.

```bash
# Backend
cd backend
npm install
cp .env.example .env   # point MEDIA_ROOT/FILES_ROOT at local test folders, set ADMIN_USERNAME/ADMIN_PASSWORD
npx prisma migrate dev
npm run dev             # http://localhost:4000

# Frontend (separate terminal)
cd frontend
npm install
npm run dev              # http://localhost:5173, proxies /api to :4000
```

## Configuration reference (backend)

| Variable                    | Default                     | Purpose                                              |
| ---------------------------- | ---------------------------- | ----------------------------------------------------- |
| `MEDIA_ROOT`                 | `/data/media`                | Root of the photo/video volume                        |
| `FILES_ROOT`                 | `/data/files`                | Root of the general files volume                      |
| `APP_DATA_DIR`                | `/data/app`                  | SQLite DB + thumbnail cache                            |
| `DATABASE_URL`                | `file:/data/app/archive.db`  | Prisma/SQLite connection string                        |
| `SCAN_ON_STARTUP`             | `true`                       | Run a scan when the backend boots                      |
| `SCAN_INTERVAL_MINUTES`       | `60`                         | Re-scan on a timer (`0` disables)                       |
| `ASSET_MATCH_RADIUS_METERS`   | `200`                        | GPS auto-match radius                                   |
| `ENABLE_GEOCODING`            | `true`                       | Reverse-geocode GPS coordinates via Nominatim (falls back to a bundled offline city dataset when this is `false` or Nominatim is unreachable) |
| `GEOCODE_USER_AGENT`          | —                             | Required by Nominatim's usage policy — set a contact    |
| `CORS_ORIGIN`                 | `*`                          | Lock to your public URL if reachable from the internet — see [Security](#security) |
| `PUBLIC_BASE_URL`             | `http://localhost:8080`      | Cosmetic — used in the `/api/openapi.json` `servers` field |
| `AI_VISION_ENABLED`           | `false`                      | Turns on AI photo/video analysis — see the section above |
| `OLLAMA_BASE_URL`             | `http://localhost:11434`     | Where your Ollama instance is reachable from this container |
| `OLLAMA_VISION_MODEL`         | —                             | Vision-capable Ollama model name (e.g. `qwen3.5`)         |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | —                       | Creates the first login — see [Users & login](#users--login) |
| `SESSION_TTL_DAYS`            | `30`                          | How long a login session lasts                           |
| `COOKIE_SECURE`               | `false`                      | Set `true` only if served over HTTPS                     |
| `RATE_LIMIT_MAX` / `RATE_LIMIT_WINDOW` | `300` / `1 minute`  | Whole-API per-IP rate limit                               |
| `LOGIN_RATE_LIMIT_MAX` / `LOGIN_RATE_LIMIT_WINDOW` | `10` / `5 minutes` | Login-specific per-IP rate limit — the brute-force defense |
| `THUMBNAIL_WIDTH` / `THUMBNAIL_QUALITY` | `480` / `78`        | Generated thumbnail size/JPEG quality — see [Thumbnail/video quality & rotation](#thumbnailvideo-quality--rotation) |
| `OCR_ENABLED`                 | `false`                      | Extract searchable text from scanned documents — see [OCR](#ocr-searchable-scanned-documents) |
| `OCR_MAX_PDF_PAGES`           | `3`                           | Max pages OCR'd per scanned PDF                          |

## Suggested features to build next

- **IP allowlisting** — restrict the API to a set of known source IPs/CIDR
  ranges, for an extra layer beyond login rate limiting if this is exposed
  to the internet.
- **Two-factor auth / passkeys** — stronger login options than a password
  alone, for archives exposed beyond a trusted LAN.
- **Push/email notifications** — e.g. a daily digest of new items that need
  review, or an alert when a scan fails.

Tell me which of these (or anything else) you want next and I'll build it.
