# As-Built (web app and server)

Called Siris Engineering Archive before 2.9.2; the repo, folders, containers and backup folder keep that name.

A self-hosted archive for water engineering site photos, videos and general
work files. It indexes files living on NAS-backed volumes, pulls metadata
(EXIF/GPS/camera info for photos, duration/GPS for video) out of them
automatically, and lets you organize everything by **asset** (a pump
station, reservoir, pipeline, etc.) and **asset type**.

**Version 2.10.0** ([release notes](docs/releases/2.10.0.md); every release in [docs/releases/](docs/releases/)). Every change bumps
the version (Section.Feature.Fix, the same as SirisOS: a fix, a feature, or a whole new section) and merges to main once
CI is green; a version bump tags and publishes the release ([docs/releases.md](docs/releases.md)).

## How it works

- **Backend** — Node.js/TypeScript (Fastify + Prisma/SQLite). Walks the
  media and files volumes, extracts metadata, generates thumbnails, and
  serves a REST API.
- **Frontend** — React/TypeScript (Vite + Tailwind). Dashboard, gallery, a
  map of geotagged assets (Leaflet), a bulk review queue for newly-scanned
  photos, duplicate-file detection, a global search box, an asset browser
  (with a parent/child tree), a file browser (with drawing revisions), a
  drawing register linked to asset types and assets, an upload page for
  photos/videos and files, and user/audit-log management.
- **Storage** — three separate volumes:
  - `MEDIA_ROOT` — your photos/videos (read from your NAS).
  - `FILES_ROOT` — general work files: drawings, reports, spreadsheets (read
    from your NAS).
  - `APP_DATA_DIR` — the app's own SQLite database and generated thumbnail
    cache (a local Docker volume, not on the NAS).

### When the NAS is offline

A scan never treats an unreachable NAS as "everything was deleted". If the
folder is empty or can't be read, the scan fails, says so and changes nothing.
If more than half the archive (and at least 20 items) is missing, nothing is
removed until you confirm it from the scan button. A file that was moved or
renamed on the NAS is recognised by its content and keeps its record.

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
them in the UI, so nothing gets silently mis-filed. The **Media Review** page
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

### File review

Documents scanned from `FILES_ROOT` start out flagged for review too. The
admin-only **File Review** page steps through them one at a time with a
preview (PDFs, images and text show in place; other types offer a download)
and lets you, in one step:

- **Rename** the file (base name only — the extension is kept),
- **Move** it into a folder on the files volume (pick an existing one, or
  type a new path to create it; quick-picks suggest `<asset>`,
  `<asset>/<type>` and `<type>`),
- set its **type** (drawing, document, spreadsheet, other, or your own), and
- assign or create its **asset**, plus an optional description.

Renaming/moving changes the real file on the volume and never overwrites —
a clash gets a `-2` suffix. Folders can't escape the files volume (`..` and
absolute paths are rejected). A type you set is kept when a later scan sees
the file change. The dashboard's "Files to review" card links to the queue.

Beyond the one-at-a-time flow:

- **Bulk apply** — tick files in the "Up next" list, then set a folder, type
  and/or asset for all of them at once (only the fields you fill in change;
  names stay per-file). Each file succeeds or fails on its own.
- **Suggest with AI** (needs `AI_VISION_ENABLED`) — proposes a title and
  drops it in the Name field for you to edit; it's never applied
  automatically. It reads a PDF's text (or its first page, for scans), looks
  at images, samples sheet names and cell text from Excel files (and body
  text from Word/PowerPoint), and for any other type tidies up the current
  filename.
- **Delete file** — moves it to the [Trash](#trash--recovering-deleted-items).
  It stays on the files volume until it's deleted from there.

Audit-log entries: `file.move`, `file.reassign`, `file.recategorize`,
`file.delete`.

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

### Editing records

Everything can be corrected after it's created (admin only):

- **Assets** — **Edit details** on an asset's page changes its name, type,
  parent, latitude/longitude, address and description. Renaming changes
  which NAS folder auto-sorts into the asset on future scans; items already
  assigned stay put. A parent can't be the asset itself or anything nested
  under it.
- **Asset types** — rename them, or click a type's colour swatch under
  **Manage types** on the Assets page to recolour it (map pins, service
  areas and badges follow).
- **Files** — the Files page's Category dropdown changes a file's type
  ("New type…" adds one) and Add/Edit description sets its description,
  without sending it back through File Review.
- **Photos/videos** — asset, tags and filename from the item's page; drag
  its pin on the Map to fix its location.

Every change is recorded in the audit log, asset edits with each field's old
and new value.

### Search

The search box in the top nav (`GET /api/search?q=`) looks across assets
(name, description, address), media (filename, path, camera/lens, reverse-
geocoded location, tags, and its asset's name), files (filename, path,
category, description, the text inside it, and its asset's name) and drawings (number,
title, description, discipline, linked assets/asset types, pinned notes, and
the text inside their file) in one query, grouped on a single results page.
When the match is inside a document, the words around it are shown.

Text inside PDFs, Word, Excel, PowerPoint and text files is read on a files
scan, with nothing to turn on: most CAD drawings already contain theirs. Only
scanned paper needs [OCR](#ocr-searchable-scanned-documents).

With AI enabled (see [AI analysis](#ai-photovideo-analysis-optional)), the
results page offers **Ask the AI instead**: your Ollama model turns a
plain-English question ("photos of the Hillcrest wet well from March") into
search keywords and an optional date range, each keyword runs through the
same search, and the results are merged. The page shows what it searched
for. Dates narrow photos by when they were taken, files by when they were
modified and drawings by their drawing date.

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

### Duplicates

The **Duplicates** page groups photos/videos with identical content (same
checksum) at different paths. In each group you choose which copy to keep
with **Keep this** (the first import is picked until you choose — it isn't
always the right one), and each copy shows its path, import/modified/taken
dates, asset and tags to help decide. Then clear the rest however suits:

- **Keep only this** on a copy — keeps it, removes the others in that group.
- **Delete the other copies** on a group — keeps the chosen copy.
- **Delete all duplicates** — keeps the chosen copy in every group at once.
- Tick **Select** on any copies (the first import included, across groups),
  then **Delete selected**. Selecting every copy in a group warns first.

Deleted copies go to [Trash](#trash--recovering-deleted-items) and can be
restored from there.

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

The **Upload** page takes photos and videos straight from your phone or
computer: the camera or your photo library. They land under
`MEDIA_ROOT/Mobile Uploads/<date>/`; assign an asset up front or leave it for
Media Review. "Attach my current location" adds GPS for photos without it, so
auto-sorting still works.

Uploads go up in pieces, so size isn't limited by one request (`UPLOAD_MAX_MB`,
10 GB by default). After a dropped connection, a reload or a server restart
they carry on from where they stopped.

**No signal on site?** Photos wait on the device and upload by themselves when
there's a connection and the archive is open. A strip under the menu shows how
many are waiting.

- Opening the app with no signal needs HTTPS (browsers require it), and one
  visit beforehand while connected. Add it to your home screen: iPhones may
  clear waiting photos of a site you only visit in Safari.
- Until they upload, the device has the only copy.

### Uploading files

The Upload page's **Files** tab (also linked as "Upload files" from the Files
page, admin only) adds drawings, PDFs, spreadsheets and other documents
straight to `FILES_ROOT`, without copying them onto the NAS and waiting for
a scan. Pick several at once, then optionally:

- a **folder** on the files volume (existing folders are suggested; a new
  one is created; default `Uploads/<date>`). Folders can't escape the
  volume.
- an **asset**, a **type** (otherwise guessed from the extension) and a
  **description**, applied to every file in the batch.

Files are indexed exactly as a scan would index them (checksum, OCR when
enabled, folder-name asset matching). Choosing an asset marks them reviewed;
otherwise they wait in File Review like scanned files. A file with the same
name already in that folder is never overwritten — the upload gets a `-2`
suffix. Photos/videos go through the other tab. Large files resume the same way.

### Site visit reports

From an asset's detail page (admins generate; anyone signed in can view and
download), pick an optional date range, add notes and click "Generate PDF".
It builds a PDF of that asset's photos (a cover page with your notes, then one
page per photo) and **saves it** under the asset. Past reports are listed
there with who made them and when, a download link, and an admin-only delete
button. Permanently deleting an asset also deletes its saved reports.

## Integrations

The **Integrations** page in the app manages API keys for other services to
talk to this archive. Every external call is authenticated with an
`X-API-Key` header checked against a key created there; keys carry a `read`,
`write` and/or `sync` scope and can be revoked at any time. Full request examples
(with your actual server URL and a placeholder for the key) are shown on
that page once you're running the app — the summary below is just the shape
of each integration.

### My As-Built

Brad's own edition of the native As-Built app syncs both ways with this
archive over `/api/sync/v1`, using a key with only the `sync` scope. That
scope can see and change everything the archive holds, so it's separate from
`read` and `write`. See [docs/sync.md](docs/sync.md).

### SirisAI

[SirisAI](https://github.com/bradmairs/SirisAI) discovers tools automatically
from an OpenAPI spec, and only ever calls `GET` operations on them (it has no
concept of a destructive/mutating auto-discovered tool). This archive exposes
exactly that at `GET /api/openapi.json`, covering:

- `GET /api/external/status` — media/file/asset counts and the last scan result
- `GET /api/external/recent-media` — recently imported photos/videos, optionally filtered by asset
- `GET /api/external/assets` and `GET /api/external/assets/{id}` — asset list/detail
- `GET /api/external/search?q=` — the same cross-entity search the web UI's search box uses (assets, media, files, drawings), API-key authenticated and trimmed to identifying fields
- `GET /api/external/drawings` (filter by `q`, `assetId`, `assetTypeId`, `discipline`) and `GET /api/external/drawings/{id}` — the drawing register: number, revision, status, linked asset types/assets, location, and other revisions
- `GET /api/external/files` (filter by `q` — also matches OCR text — `assetId`, `category`) — documents, newest first
- `GET /api/external/media/{id}` — one photo/video: when/where it was taken, its asset, tags and AI description
- `GET /api/external/inspections-due` — assets with a maintenance schedule, soonest due first, overdue flagged

So SirisAI can answer questions like "which drawings cover the Hillcrest pump
station?", "what's overdue for inspection?" or "find the latest condition
report for reservoir 3".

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
  *other* session for your login), turn on two-factor authentication (see
  below), and see/revoke your active sessions.
- **Audit log** (linked from the Users page, admin-only) — every
  reassignment, retag, rename, delete, user/asset/role change, and login
  attempt (successful or failed, with the source IP) is recorded with who
  did it and when. Failed logins are highlighted so a brute-force attempt
  is easy to spot.

A session lasts `SESSION_TTL_DAYS` (30 by default) and is stored as an
`httpOnly` cookie, so it isn't reachable from page scripts. Set
`COOKIE_SECURE=true` only if *everything* is served over HTTPS — over plain
HTTP (the common case for a LAN-only deployment) a `Secure` cookie is silently
discarded, so login "succeeds" and then bounces straight back to the login
page. If you reach the app both ways (an HTTPS domain *and* `http://<lan-ip>`),
use `COOKIE_SECURE=auto`: the cookie is marked `Secure` only on requests that
arrived over HTTPS (per your proxy's `X-Forwarded-Proto`).

The external integrations (SirisAI, the APD project-management app) are
unaffected — they authenticate with their own API key (see
[Integrations](#integrations)), not this login.

### Two-factor authentication

Any login (admin or viewer) can turn on TOTP-based two-factor authentication
from their own **Account** page — it's self-service, not something an admin
sets up for someone else. Click "Enable", scan the QR code (or type the key) with an
authenticator app (Google Authenticator, 1Password, Authy, anything that
speaks standard TOTP — RFC 6238, 30-second codes), then confirm with the
6-digit code it shows.

Once enabled, logging in is two steps: password first, then the current
code from your authenticator app — no session is created until both are
right. Turning it back off requires your current password.

**Recovery codes**: turning it on shows ten one-time codes. Save them somewhere
other than your phone; any of them works in place of the 6-digit code. The
Account page shows how many are left and makes new ones. If someone loses both
the app and their codes, an admin can use **Reset 2FA** on the Users page.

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
- **`TRUST_PROXY_HOPS`** — set it to the number of proxies in front of the
  backend (default `1` = just the bundled nginx; `2` behind Nginx Proxy
  Manager/Caddy/Traefik; add one more for Cloudflare). It's how the app
  works out the real client IP for the login rate limit and audit log. Too
  high lets a client spoof its address to dodge the limit; too low puts every
  visitor in one shared bucket (an attacker could then lock everyone out).
  To check yours: `docker logs <frontend container>` shows each request's
  peer address and `X-Forwarded-For`.
- Pick a real `ADMIN_PASSWORD` before first startup — see
  [Users & login](#users--login).

Built in, regardless of how you deploy it:

- **Login rate limiting** — `POST /api/auth/login` is capped at
  `LOGIN_RATE_LIMIT_MAX` attempts (default 10) per `LOGIN_RATE_LIMIT_WINDOW`
  (default 5 minutes) per client IP, on top of a more generous whole-API
  ceiling (`RATE_LIMIT_MAX`/`RATE_LIMIT_WINDOW`, default 300/minute) — both
  tunable in `.env`. Client IPs come from `X-Forwarded-For`, counted from the
  right by `TRUST_PROXY_HOPS` (below) — a client can add fake entries on the
  left but can't forge the ones your own proxies append, so rotating a fake
  header doesn't dodge the limit.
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
  identity/security-sensitive routes (users, audit log, API keys, backup,
  trash, guest share link management) require admin regardless of HTTP
  method.
- **Database backups** — see [Backup & disaster
  recovery](#backup--disaster-recovery) below. Keep at least one recent
  backup somewhere other than the NAS this app runs on.

One deliberate, narrow exception to "everything needs a login": **guest
share links** (`/api/public/share/...`, see [Guest share
links](#guest-share-links)) are unauthenticated by design, gated only by an
unguessable random token in the URL and an expiry date, and scoped to
exactly the one asset or report they were created for — nothing else in
the API is reachable through them. Only an admin can create one, and
they're worth treating like any other secret link (a Google Docs share
link, a Dropbox link): anyone who has the URL has access until it expires
or is revoked.

- **Two-factor authentication (TOTP)** — see [Two-factor
  authentication](#two-factor-authentication) above. Optional and
  self-service per login, not enforced account-wide.

Not built in yet — see [Suggested features to build
next](#suggested-features-to-build-next) for IP allowlisting if you want
stronger guarantees than a password login.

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
- A standardized filename suggestion: `YYYY-MM-DD_HHmmss_<short-description>.jpg`.
  Deliberately never includes an asset or place name — the asset match
  below is often a guess, and a wrong site/suburb name baked into the
  filename itself is tedious to keep correcting by hand.
- For items the GPS/folder matcher couldn't place, a best-guess existing
  asset match based on keyword overlap between the description and asset
  names — shown separately, as a suggested tag, not folded into the name.

The same model also helps with documents and drawings (admin, nothing saved
until you confirm):

- **Fill empty fields from the drawing (AI)** on the drawing form reads the
  linked file's title block — its text, or a picture of the first page for
  scans and images — and fills the drawing number, title, revision,
  discipline, status, date and description that are still empty. Fields you
  already filled are never overwritten.
- **Summarise with AI** on a drawing, and **Summarise (AI)** on a Files
  row, writes a 2–4 sentence summary you can save as the description.
- **Ask the AI** on the search results page — see [Search](#search).

**Tags for what's in the picture** are the one thing added without asking.
Each photo and video is tagged as it's analysed (Pit, Pipe, Reservoir, Valve,
Corrosion and so on, up to 8, from a fixed list in
`backend/src/services/autoTags.ts`). Photos described before 2.10.0 are tagged
from their descriptions at the next scan. A tag already in the archive keeps its
own spelling, your own tags are never touched, and a tag you remove isn't put
back. Search and the Gallery look in tags as well as names, places and assets,
and every word has to match, so `valve hillcrest` works. Set
`AUTO_TAG_ENABLED=false` to turn it off.

Nothing else is applied automatically — the description and suggestions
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

## Drawings

The **Drawings** page is the archive's drawing register. Each drawing has a
drawing number, title, revision, discipline, status, drawing date,
description and location, and is linked to:

- **Asset types** it applies to — e.g. a standard wet-well arrangement for
  every "Pump Station (Water)". A new asset type can be created right from the
  drawing form.
- **Assets** (specific sites) it's for.

The asset page lists every drawing linked to that asset **or** to its asset
type, so a site's own drawings and its type's standard drawings show
together.

**Files.** A drawing's file is an ordinary file on the files volume (so it's
on the NAS and in its backups), shown in Files too. When adding a drawing
you can upload a file (it lands in `Drawings/` unless you pick another
folder; never overwriting), pick a file already in the archive, or add the
file later. PDFs and images preview in the page; other types (DWG etc.)
download. If files typed "drawing" exist that aren't drawings yet, the page
offers to **Import** them in one step (title from the file's description or
name, asset carried over). Removing a drawing removes only the register
entry; its file stays in Files. If its file is deleted or disappears from the
volume, the drawing stays with no file until you relink one.

**Drawing sets (bulk upload).** **Upload drawing sets** on the Drawings page
takes one or more PDF sets. Each is saved to the files volume and split into
one drawing per sheet. With AI enabled, your Ollama model reads every
sheet's title block — its text, plus a picture of the sheet when there's
little text — for the drawing number, title, revision, discipline, status
and date, then names the whole set from its sheets and cover page. Without
AI, sheets are named from the "DRAWING NO", "REV" and "TITLE" labels found
in the title block ("Sheet N" otherwise) and the set keeps its file name.
Processing runs in the background, one set at a time, with progress shown.

Nothing is final: the set's page lets you edit the set name and description
and every sheet's fields in one table, link asset types/assets (including a
**+ New asset** made on the spot) to every sheet, and **Re-run AI naming**.
Saving renames the files to match by default —
`Drawings/<set name>/<number> <title>.pdf`, next to the original PDF, never
overwriting — or untick it to leave the files where they are. Deleting a set
removes it and its sheets from Drawings; the files stay in Files. A PDF with
several sheets uploaded through **Add drawing** is treated the same way: it
becomes a set and opens its review page.

The drawing form's Assets list also has **+ New asset**, like File Review.

**Revisions.** Drawings sharing a drawing number are revisions of each other
and are listed on each one's page.

**Location.** Click the map on the drawing form to drop a pin (drag to
adjust), type coordinates, or use a linked asset's location. Located
drawings appear on the Map page as amber squares.

Search and filters (asset type, discipline, status) are on the Drawings page;
`/drawings?assetTypeId=…` and `?assetId=…` links filter by type or site.
Viewers can browse and download; adding and editing is admin-only.

### Pins on a drawing

A PDF drawing has a **Pins** tab. Choose "Add a pin", tap a spot, and write a
note, attach a photo, or both. Drag a pin to move it, zoom up to 400%, and mark
pins done when they're dealt with. Search finds their text. Pins are kept beside
the drawing: the PDF is never changed, and each revision has its own.

### Obsidian notes

Assets and drawings each have an **Obsidian notes** panel linking to notes
in your Obsidian vault — click one and it opens in Obsidian (via an
`obsidian://` link, so on any device with Obsidian installed). To add one
(admin), either paste the note's URL (in Obsidian: right-click the note →
**Copy Obsidian URL**) or type its path inside the vault (e.g.
`Work/Sites/Hillcrest PS`) plus the vault's name, which the browser
remembers. The label defaults to the note's name. Only `obsidian://` links
are accepted, and the same note can't be linked twice to the same record.

Standards (engineering specifications) used to live here; they moved to
SirisOS and were removed in 2.0.0 along with their data and reference
documents.

## Backup & disaster recovery

The database (assets, tags, reviews, drawings, users, audit log) is backed up
**every night to the NAS**, into `Siris Archive Backups` on the files volume.
Each backup is a complete copy, checked before it's kept, then compressed.
Saved site visit report PDFs are copied there too. The newest `BACKUP_KEEP`
(30) are kept. If the server was off overnight, it catches up when it's back.

The **System** page (admins) lists the backups, has **Back up now**, and lets
you download a copy. To store them elsewhere, mount that folder into the
backend container and set `BACKUP_DIR` to it.

- Backups hold password hashes and 2FA secrets, so limit who can open the folder.
- Your photos and files are on the NAS itself. Back the NAS up as well, and keep
  one copy of everything somewhere else.

### Restoring

From the folder with `docker-compose.yml`, with the backup's own file name:

```sh
docker compose stop backend
docker compose run --rm --no-deps --entrypoint sh backend -c '
  set -e
  cp /data/app/archive.db /data/app/archive-before-restore.db || true
  gunzip -c "/data/files/Siris Archive Backups/archive-2026-12-21-020000.db.gz" > /data/app/restored.db
  rm -f /data/app/archive.db-journal /data/app/archive.db-wal /data/app/archive.db-shm
  mv /data/app/restored.db /data/app/archive.db
  mkdir -p /data/app/reports
  cp -n "/data/files/Siris Archive Backups/reports/"*.pdf /data/app/reports/ 2>/dev/null || true'
docker compose start backend
```

The database it replaces is kept as `archive-before-restore.db`. A backup from
an older version is updated automatically on start. Thumbnails aren't in the
backup: after restoring onto a new server, run a media scan to make them again.

## Alerts

The archive can message you when:

- the NAS drops out, or comes back
- a scan or nightly backup fails
- a disk is nearly full (under 5% free)
- an inspection becomes overdue

Each problem is sent once, with another message when it's fixed. Everything
also shows on the System page and the Dashboard.

- **Phone**: install the free [ntfy](https://ntfy.sh) app, subscribe to a topic
  with a long, hard-to-guess name, and set `ALERT_NTFY_URL`, e.g.
  `https://ntfy.sh/my-archive-x7k2p9`. Anyone who knows the name can read it;
  a self-hosted ntfy with `ALERT_NTFY_TOKEN` is private.
- **Email**: set `ALERT_EMAIL_TO` and the `SMTP_*` settings from your provider.

Restart, then use **Send a test alert** on the System page.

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

PDFs that already contain text are searchable without this. For scanned paper,
set `OCR_ENABLED=true` to extract text from scanned drawings/documents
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

## Trash & recovering deleted items

Deleting a photo/video (from Duplicates, a media detail page, or a bulk
selection), a file (from Files or File Review) or an asset doesn't remove it right away — it's moved to
**Trash** (admin-only, linked from the nav bar) instead. From there you can:

- **Restore** it, putting it right back where it was.
- **Delete forever**, which actually removes the database record and (for
  media) the original file/thumbnail on disk immediately.

Anything left in Trash for `TRASH_RETENTION_DAYS` (30 by default) is purged
automatically — permanently deleted, file included — the next time a scan
runs (on startup, on the `SCAN_INTERVAL_MINUTES` timer, or triggered
manually from the Dashboard). A trashed media item's original file is left
untouched on the NAS the whole time it's recoverable, so the scanner
correctly recognizes it as already-tracked and won't re-import it as a new
item; a trashed asset keeps its media/files assigned to it exactly as they
were, only the asset itself is hidden until restored.

## Guest share links

From an asset's detail page or a saved site visit report, an admin can
create a **share link** — a random, unguessable URL
(`/share/<token>`) that works without any login, for handing off to a
contractor or client:

- An **asset** link gives read-only access to that asset's photos/videos
  and files (view + download), plus its name/description/address — nothing
  else about the archive is exposed.
- A **report** link gives access to just that one PDF.

Links default to expiring in 14 days (a report link created from the
"Share" button next to a saved report) or whatever you choose when creating
one from the asset page, up to 365 days; an admin can see every active link
on that asset and revoke one early at any time. An expired or revoked link
just 404s — nothing about it lingers accessible. This bypasses the normal
login entirely by design, so only share what you'd be comfortable putting
in an email: there's no way to scope a link to "read-only except this one
file" or track who actually opened it beyond what's in your web server's
own access logs.

## Bulk asset import (CSV)

The Assets page has an "Import CSV" button (admin-only) alongside "Export
CSV" — feed it a CSV using the same columns the export produces (only
`name` is required) to bulk-create or update assets:

- Matched to an existing asset by an exact (case-sensitive) `name` match —
  found, it's updated in place; not found, it's created.
- `type` and `parent` are resolved by matching an existing AssetType label
  / Asset name — neither is auto-created, so a typo just leaves that field
  unset for that row and shows up as a warning in the import result rather
  than silently creating a near-duplicate type or asset. Fix the typo (or
  create the type first) and re-import — re-running only touches rows that
  still need it.
- Parents can appear anywhere in the file relative to their children (the
  import runs in two passes precisely so ordering doesn't matter).

Handy for seeding a whole asset register at once from a spreadsheet you
already have, or bulk-updating GPS coordinates/descriptions later.

## Dashboard & maintenance scheduling

The Dashboard is a page of widgets:

- **Greeting and "needs attention"** — quick actions (Upload, Drawing set,
  Scan media/files) and chips for whatever wants you: items to review,
  overdue inspections, drawing sets processing or failed, a failed scan —
  or "All caught up".
- **Totals** — photos/videos, files, drawings, assets and the review queue,
  each with a 30-day trend line and what was added this week.
- **Archive activity** — what was added each day for the last 30 days
  (photos/videos, files, drawings), with a per-day tooltip. Days follow your
  browser's time zone.
- **Organisation progress** — rings for media reviewed, media on an asset,
  files reviewed, and AI-described photos (or drawings ready).
- **Latest photos & videos**, **Assets by type** (donut in each type's
  colour), **Recent drawings** (with sets still processing), **Recent
  activity** (admins; changes from the audit log, sign-ins left out) and
  **Scans**.
- **Storage** — total space used by media and by files, the largest assets
  by combined size (linked straight to each one), and a gauge for each of the
  `MEDIA_ROOT`/`FILES_ROOT` volumes that turns red with a "running low"
  label once free space drops below 10%. Disk usage needs the container's
  filesystem to support `statfs`, which it just quietly omits if not.
- **Inspections** — for any asset with a maintenance interval set (see
  below), the ones coming up soonest, with overdue ones called out.

### Inspections

An asset's page has an **Inspections** section. Admins set "inspect every N
days" and record each visit: the date, a condition from 1 (very good) to 5
(very poor), notes, and photos already on the asset. Everything stays as a
dated history that can be edited, and the next due date follows the newest one.
Leave the interval unset for assets that don't need a schedule. Overdue ones
also send an [alert](#alerts).

### Before and after

**Before and after** on an asset with two or more photos lays one over the
other with a divider to drag, or shows them side by side. It starts with the
oldest and newest; pick any others underneath. In the Gallery, select two
photos and choose **Compare**.

### QR labels

**Assets → QR labels** prints a label for every asset (or pick a type, or one
asset from its own page). Scanning it with a phone camera opens that asset,
after signing in, ready to add photos or record an inspection. Labels carry the
address you have open when you print, so print from the address your phone uses.

## Correcting a photo's location on the map

A geotagged photo/video's pin on the Map page is draggable (admin-only) —
drop it in the right spot and its stored GPS coordinates update to match,
along with a fresh reverse-geocoded location name, exactly as if that had
been the original GPS fix. Handy for a device with an inaccurate GPS, or a
photo whose location was never quite right. This only moves the one pin
you drag; nothing else about the item changes.

## Map service areas

An asset can optionally have a coverage/service-area polygon — useful for
network-level assets like a pump station's service zone or a pipeline's
catchment — set as raw GeoJSON (a `Polygon` or `MultiPolygon`, bare or
wrapped in a `Feature`) in the **Service area** section of its detail page
(admin-only to edit). Any asset with one set renders it as a shaded overlay
on the Map page, in that asset's type color, with a popup naming it. This
is a text field, not an interactive drawing tool — the easiest way to get
the coordinates is drawing the shape in a tool like
[geojson.io](http://geojson.io) and pasting its output in.

## Mobile-friendly layout

The whole app is responsive — the same pages adapt to a phone screen (a
collapsible hamburger menu instead of the full nav bar, filter sidebars
stack above their content instead of squeezing beside it, and wide tables
scroll horizontally within their own box instead of overflowing the page)
without any separate mobile build or server-side device detection. It's
driven entirely by CSS breakpoints reacting to the browser's viewport
width, so it correctly adapts to any phone, tablet, or resized desktop
window, and the desktop experience above that breakpoint (~768px) is
completely unchanged from before.

## Theme

The UI is styled to match [SirisOS](https://github.com/bradmairs/sirisos)'s
"Liquid Glass" look — the same ice-blue accent color, the SF Pro/Inter font
stack, and translucent, backdrop-blurred glass panels (nav bar, cards,
tables) over a faint tinted wallpaper, in both light and dark mode. Buttons
are pill-shaped with a soft glow on the primary accent color, mirroring
SirisOS's own `.button`/`.glass--tint` treatment.

The sun / screen / moon switch in the nav bar (inside the menu on a phone)
picks **Light**, **System** or **Dark**. System, the default, follows the
OS/browser setting and changes with it live; the choice is remembered per
browser.

## Installable app (PWA)

The web app is installable — on a phone, "Add to Home Screen" (iOS Safari)
or the install prompt (Android Chrome) adds it as a standalone app icon
that opens without browser chrome; on desktop, most Chromium browsers show
an install icon in the address bar. This only caches the app shell
(HTML/CSS/JS/icons) for a faster, more native-feeling launch — API calls
are always live, never cached, so you always see current data and it
still requires a network connection to actually load your archive (this
isn't an offline-capable app, just an installable one).

## Native apps (As-Built)

[**As-Built**](https://github.com/bradmairs/As-Built) is this archive rebuilt as **server-free** native apps for iPhone,
iPad and Mac (SwiftUI), for the App Store, the way SETSTRA was built from SirisGym. It doesn't connect to this server:
the archive lives on the person's devices and syncs through their own iCloud, and what this server does (metadata,
thumbnails, OCR, asset matching, drawing sets, search) runs on the device.

The two are kept in step. After every release here, As-Built's `scripts/upstream-check.sh` opens a "Port Engineering
Archive x.y.z" issue there, with these release notes. Each release note's **As-Built** section says what the native
apps need. As-Built's `PARITY.md` lists what is native and what has no equivalent without a server.

## Local development

Requires Node 22+.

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

### Running the backend tests

```bash
cd backend
npm test                # vitest run
```

Tests run against a disposable SQLite database under
`backend/.vitest-data/` (migrated fresh each run, never your real data) and
exercise the real Fastify app via in-process requests — no server actually
binds a port. Coverage includes auth/sessions, two-factor authentication,
media metadata edits, duplicates, file uploads, drawings, and record editing.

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
| `AUTO_TAG_ENABLED`            | `true`                       | Tags photos and videos with what is in them (needs descriptions) |
| `OLLAMA_BASE_URL`             | `http://localhost:11434`     | Where your Ollama instance is reachable from this container |
| `OLLAMA_VISION_MODEL`         | —                             | Vision-capable Ollama model name (e.g. `qwen3.5`)         |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | —                       | Creates the first login — see [Users & login](#users--login) |
| `SESSION_TTL_DAYS`            | `30`                          | How long a login session lasts                           |
| `COOKIE_SECURE`               | `false`                      | `true` only if always HTTPS; `auto` if both HTTPS and plain-HTTP LAN access |
| `UPLOAD_MAX_MB`               | `10240`                       | Largest file the web app uploads, in MB (the ingest API stays at 100 MB) |
| `BACKUP_ENABLED` / `BACKUP_HOUR` / `BACKUP_KEEP` | `true` / `2` / `30` | Nightly backup: on or off, the hour to run after, how many to keep |
| `BACKUP_DIR`                  | `<FILES_ROOT>/Siris Archive Backups` | Where backups go                                  |
| `ALERT_NTFY_URL` / `ALERT_NTFY_TOKEN` | (unset)               | ntfy topic for phone alerts, and its access token if private |
| `ALERT_EMAIL_TO`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | (unset; port `587`) | Email alerts |
| `TZ`                          | `UTC`                         | Your time zone, e.g. `Australia/Brisbane`: for photos whose camera doesn't record one, and report dates |
| `RATE_LIMIT_MAX` / `RATE_LIMIT_WINDOW` | `300` / `1 minute`  | Whole-API per-IP rate limit                               |
| `LOGIN_RATE_LIMIT_MAX` / `LOGIN_RATE_LIMIT_WINDOW` | `10` / `5 minutes` | Login-specific per-IP rate limit — the brute-force defense |
| `THUMBNAIL_WIDTH` / `THUMBNAIL_QUALITY` | `480` / `78`        | Generated thumbnail size/JPEG quality — see [Thumbnail/video quality & rotation](#thumbnailvideo-quality--rotation) |
| `OCR_ENABLED`                 | `false`                      | Extract searchable text from scanned documents — see [OCR](#ocr-searchable-scanned-documents) |
| `OCR_MAX_PDF_PAGES`           | `3`                           | Max pages OCR'd per scanned PDF                          |
| `TRASH_RETENTION_DAYS`        | `30`                          | How long a deleted item stays recoverable — see [Trash](#trash--recovering-deleted-items) |

## Suggested features to build next

- **IP allowlisting** — restrict the API to a set of known source IPs/CIDR
  ranges, for an extra layer beyond login rate limiting if this is exposed
  to the internet.

Tell me which of these (or anything else) you want next and I'll build it.
