# Sync with My As-Built

My As-Built (Brad's own edition of the native app) keeps a full copy of the archive on the device and syncs both ways
with this server over `/api/sync/v1`. Every request needs `X-API-Key` with the **sync** scope (Integrations page). The
rules are in `backend/src/services/sync.ts`, and `backend/tests/sync.test.ts` has the expected values.

## Records

A record is `{ id, rev, data, info }`. `data` is what either side may change, `rev` is its fingerprint, and `info` is
what only the server knows (sizes, checksums, thumbnails, who and when). Ids are shared: something added on the device
keeps the device's UUID here.

Kinds, in the order to send new ones: `assetTypes`, `assets`, `files`, `drawingSets`, `drawings`, `media`,
`inspections`, `pins`, `noteLinks`. Links to something in the trash read as no link.

Not synced: users, saved searches, site visit reports, share links and scan history.

## Reading

- `GET /snapshot`: `{ archiveId, records: { <kind>: [record] } }`. Send `If-None-Match` to get a 304 when nothing has
  changed. If `archiveId` isn't the one from last time, it's a different archive: start afresh, don't delete anything.
- `GET /media/:id/thumbnail`, `/media/:id/original`, `/files/:id/content` (byte ranges work), `/files/:id/text`.

## Sending changes

`POST /changes` with `{ changes: [{ op, kind, id, base, fields }] }`: up to 200, of which up to 25 deletes, applied in order, each on
its own. `op` is `save` or `delete`; `base` is the `rev` the change was made from, or `null` for something new.
`fields` holds only what changed.

| Result | Meaning | What the device does |
| --- | --- | --- |
| `ok` | Done. `record` is how it was stored. | Keep `record` |
| `conflict` | Changed here since `base`, or already here. Nothing done. | Merge with `record`, send again from its `rev` |
| `exists` | The same type or note link is here under another id. | Use `record`'s id |
| `gone` | Deleted here since `base`. | Drop it, or send again with `base: null` to put it back |
| `error` | Not valid, `error` says why. | Show it, try again next time |

Deleted assets, photos and files go to the Trash. Other kinds have no trash, so the audit log keeps what they held.
Deleting an asset hides its inspections, and deleting a drawing takes its pins, so send only the parent.

## Sending photos and files

1. `POST /uploads` with `{ id, kind: "media" | "file", fileName, size, sha1, fields }` (`fields`: `assetId`, `takenAt`,
   `latitude`, `longitude`; for files `folder`, `category`, `description`). `{ status: "exists", record }` means the
   archive already has those bytes; `{ status: "send", upload }` means go on.
2. `PATCH /uploads/:id` for each piece (`application/octet-stream`, `Upload-Offset`). `GET` says where to resume.
3. `POST /uploads/:id/finish` checks the sha1 and answers with the record. Send any other fields as a change.
