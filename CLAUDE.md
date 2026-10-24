# Siris Engineering Archive

## Versioning & release policy

Current shipped version: **1.0.0** (`backend/package.json`, `frontend/package.json`, and `backend/src/routes/openapi.ts`'s `info.version` — keep all three in sync).

For every change that ships after this:

- Bump the **patch** version (`1.0.0` → `1.0.1`) for small/low-risk changes: bug fixes, copy/UI tweaks, a single small endpoint, dependency bumps, docs-only changes.
- Bump the **minor** version (`1.0.1` → `1.1.0`) for significant/larger changes: a new feature area, a new data model, a new external API surface, a notable UI addition, or any PR touching many files.
- Use judgment on borderline cases; when genuinely unsure, prefer the larger (minor) bump.
- Reset the patch component to `0` on every minor bump (standard semver).

Workflow: bump the version as part of the same PR as the change (not a separate PR), commit, push, and open the PR against `main`. Apply the usual engineering bar first (typecheck/build clean, tested) before asking to merge.

Note: this session's git credentials can push branches and merge PRs via the GitHub API, but a direct `git push` of a tag ref (e.g. `v1.0.0`) gets a clean 403 — tag/release creation needs to be done separately (by the user, or via GitHub's "Draft a new release" UI) if a git tag is wanted alongside the version bump.

## Siris: record what you build (Brad's standing instruction)

Siris is Brad's second brain, the private repo `bradmairs/Siris-Second-Brain`, and his manual for rebuilding everything. When a session in this repo builds, changes, deploys or retires a feature, record it in Siris before finishing, without being asked:

- Follow `plugins/siris-brain/skills/learn/SKILL.md` in that repo. In a cloud session, attach it first (owner `bradmairs`, repo `Siris-Second-Brain`, push access). Always write through its engine (`tools/brain.py learn`), never by editing notes directly, then commit and push.
- Add to this app's note, **"Siris Engineering Archive"**, so it gets a dated update instead of a duplicate.
- Capture what changed and why, the version, how to deploy or update it, the settings that matter (names only), and lessons learned. Never write secrets.
- End your reply with one line, e.g. `🧠 Siris learned: [[Siris Engineering Archive]] (updated)`.
