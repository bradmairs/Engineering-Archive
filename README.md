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
- **Frontend** — React/TypeScript (Vite + Tailwind). Dashboard, gallery,
  asset browser and file browser.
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
them in the UI, so nothing gets silently mis-filed.

General files (drawings, PDFs, spreadsheets, docs) are indexed the same way
via folder-name matching and get a best-guess `category` from their file
extension.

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

1. Open the app, go to **Assets**, and click "Add common water utility
   types" to seed asset types (Pump Station, Reservoir, Treatment Plant,
   Pipeline, Valve Chamber, Meter, Manhole/Pit, Bridge/Culvert) — or add
   your own.
2. Create an asset for each site, matching the folder name you use on the
   NAS where possible, and set lat/lon if you know it.
3. Click **Scan media** / **Scan files** on the dashboard (or wait for the
   scheduled scan — see `SCAN_INTERVAL_MINUTES`).

## Local development

Requires Node 20+.

```bash
# Backend
cd backend
npm install
cp .env.example .env   # point MEDIA_ROOT/FILES_ROOT at local test folders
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
| `ENABLE_GEOCODING`            | `true`                       | Reverse-geocode GPS coordinates via Nominatim           |
| `GEOCODE_USER_AGENT`          | —                             | Required by Nominatim's usage policy — set a contact    |
| `CORS_ORIGIN`                 | `*`                          | CORS origin allowed to call the API                     |

## Suggested features to build next

Roughly in order of value for a one-person/small-team engineering archive:

- **Map view** — plot assets and geotagged photos on a real map (Leaflet +
  OpenStreetMap tiles) instead of just a link out to OSM.
- **Bulk review queue** — a fast "swipe through unreviewed/unassigned
  photos" screen instead of clicking into each one from the gallery.
- **Duplicate detection** — checksums are already captured; surface exact
  duplicates (same sha1, different path) so re-imported card dumps don't
  bloat the archive.
- **Full-text/EXIF search** — search by camera model, lens, or any raw EXIF
  field, not just filename.
- **Drawing/document versioning** — track revisions of the same drawing
  (e.g. `P&ID-001 rev A/B/C`) as a linked history rather than unrelated
  files.
- **User accounts & audit log** — who tagged/reassigned what, useful once
  more than one person uses the archive.
- **Site visit reports** — group a batch of photos + notes from one visit
  into a shareable report (PDF export).
- **Mobile-friendly capture flow** — upload directly from a phone in the
  field (with GPS from the phone) rather than only importing after the
  fact.
- **Asset hierarchy view** — the schema already supports parent/child
  assets (e.g. Treatment Plant → its pump stations); add a tree view once
  you have a few levels of nesting.
- **Offline reverse-geocoding** — swap Nominatim for a local dataset if the
  server won't always have internet access.
- **Thumbnail/video transcode quality options** and **EXIF-based rotation
  fixes** for oddly-oriented drone/phone footage.
- **Backup/export** — a "download everything for this asset as a zip"
  button.

Tell me which of these (or anything else) you want next and I'll build it.
