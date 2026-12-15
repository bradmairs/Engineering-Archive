#!/usr/bin/env bash
# Bump the version (docs/releases.md). Versions are Section.Feature.Fix, e.g. 2.6.1, the same rule as SirisOS and SirisAI:
#   scripts/bump-version.sh fix       # a fix or minor change                 2.6.1 -> 2.6.2
#   scripts/bump-version.sh feature   # a new feature or bigger upgrade       2.6.1 -> 2.7.0
#   scripts/bump-version.sh section   # a significant new section             2.6.1 -> 3.0.0
#   scripts/bump-version.sh rebase    # main moved on: renumber this branch onto the next version after main's
# (patch, minor and major also work, as fix, feature and section.) Each part counts on its own and never rolls over
# into the next, so a whole-number change always means a new section.
# Writes VERSION and every copy of it (scripts/version_files.py), and starts
# docs/releases/<version>.md. Merging the bump to main tags and releases it.
set -euo pipefail
cd "$(dirname "$0")/.."

kind="${1:-}"
if [ "$kind" = "rebase" ]; then
  # Main moved on while this branch waited: renumber onto the next version after main's, keeping this branch's size
  # of change, and move its release notes along (the same as SirisOS's scripts/rebase_version.py).
  git fetch -q origin main
  exec python3 scripts/rebase_version.py origin/main
fi
current="$(tr -d '[:space:]' < VERSION)"
next="$(python3 - "$current" "$kind" <<'PY'
import sys
current, kind = sys.argv[1], {"patch": "fix", "minor": "feature", "major": "section"}.get(sys.argv[2], sys.argv[2])
parts = current.split(".")
if len(parts) != 3 or not all(p.isdigit() for p in parts):
    sys.exit(f"VERSION should be Section.Feature.Fix, like 2.6.1, not {current}")
s, f, x = (int(p) for p in parts)
if kind == "fix":
    x += 1
elif kind == "feature":
    f, x = f + 1, 0
elif kind == "section":
    s, f, x = s + 1, 0, 0
else:
    sys.exit("usage: scripts/bump-version.sh fix|feature|section|rebase")
print(f"{s}.{f}.{x}")
PY
)"

# VERSION and every copy of it: both package.json and package-lock.json files, the OpenAPI version, the README line.
python3 scripts/version_files.py "$next"
mkdir -p docs/releases
notes="docs/releases/$next.md"
# The As-Built section goes to the native apps' port issue (CLAUDE.md): what they need, or "Nothing native".
[ -f "$notes" ] || printf '# Engineering Archive %s\n\n- \n\n## As-Built\n\n- \n' "$next" > "$notes"
echo "Engineering Archive $current -> $next (fill in $notes)"
