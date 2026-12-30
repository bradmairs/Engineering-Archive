# As-Built web app and server

People see this as **As-Built** (since 2.9.2). "Engineering Archive" stays as the name of the repo, its folder, containers and
releases, and is how these notes tell it from the native apps' repo, `bradmairs/As-Built`.

## Versions and shipping (Brad's standing instructions)

- **Bump the version in every pull request.** Versions are **Section.Feature.Fix** (e.g. 2.6.1), the same rule as SirisOS and SirisAI: `scripts/bump-version.sh fix` (+0.0.1) for a fix or minor change; `scripts/bump-version.sh feature` (+0.1.0) for a new feature or a bigger upgrade; `scripts/bump-version.sh section` (+1.0.0) only for a significant new section. Fill in the `docs/releases/<version>.md` it starts. If CI's version check says main has moved on, run `scripts/bump-version.sh rebase`. See [docs/releases.md](docs/releases.md).
- Merging a `VERSION` change tags `v<version>` and publishes the GitHub release by itself.
- **Merge and deploy automatically**: open the pull request, wait for CI to go green, merge it (squash) and deploy, without being asked. Never merge red.

## Native apps: As-Built (Brad's standing instruction)

Every feature and change here is also built into **As-Built**, the native iPhone/iPad/Mac app (public repo
`bradmairs/As-Built`, SwiftUI). As-Built is **server-free** (Brad's decision, 2026-12-15): it doesn't use this app's
API; the archive lives on the device (SwiftData + the person's iCloud), and this server's logic is ported into its
tested Swift package, AsBuiltKit. It ships the SETSTRA way: Xcode Cloud, 0.x versions until the App Store, no GitHub
Actions. The repos are linked:

- After each release here (once it's tagged), run As-Built's `scripts/upstream-check.sh` (attach the repo: owner
  `bradmairs`, repo `As-Built`, push access). It opens a "Port Engineering Archive x.y.z" issue there with the release
  notes. So **fill in the `## As-Built` section of every release note**: what the native apps need (the server logic to
  port to the device, new or changed fields, the feature as a user sees it), or "Nothing native" for server-only work
  (auth, users, backups) or web styling.
- When a session here finishes a user-facing feature, port it to As-Built too, unless Brad says otherwise: follow its
  `CLAUDE.md` and `docs/porting.md`, and open its own pull request (its own version). Porting is separate work: server
  logic becomes Swift with this repo's tests as expected values, and a web page becomes native screens. If it can't be
  done in the same session, the port issue keeps it on the list.

## Siris: record what you build (Brad's standing instruction)

Siris is Brad's second brain, the private repo `bradmairs/Siris-Second-Brain`, and his manual for rebuilding everything. When a session in this repo builds, changes, deploys or retires a feature, record it in Siris before finishing, without being asked:

- Follow `plugins/siris-brain/skills/learn/SKILL.md` in that repo. In a cloud session, attach it first (owner `bradmairs`, repo `Siris-Second-Brain`, push access). Always write through its engine (`tools/brain.py learn`), never by editing notes directly, then commit and push.
- Add to this app's note, **"Siris Engineering Archive"**, so it gets a dated update instead of a duplicate.
- Capture what changed and why, the version, how to deploy or update it, the settings that matter (names only), and lessons learned. Never write secrets.
- End your reply with one line, e.g. `🧠 Siris learned: [[Siris Engineering Archive]] (updated)`.
