"""Renumber this branch's version onto the next one after main's — the same as SirisOS's scripts/rebase_version.py.

Run after `git fetch` when main has moved on (CI's version check says so): it keeps the size of the change (fix,
feature or section, from how this branch's version differs from the one it started from), takes the next number after
main's, and moves everything that carries it: VERSION, both package.json and package-lock.json files, the OpenAPI
version, the README's version line, and the release notes (file and heading).

    scripts/bump-version.sh rebase          # against origin/main
"""

from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from version_files import write_version  # noqa: E402


def git(*args: str) -> str:
    return subprocess.run(["git", *args], cwd=ROOT, check=True, capture_output=True, text=True).stdout.strip()


def parse(v: str) -> tuple[int, int, int]:
    s, f, x = (int(p) for p in v.strip().split("."))
    return s, f, x


def size(start: tuple[int, int, int], mine: tuple[int, int, int]) -> str:
    if mine[0] != start[0]:
        return "section"
    if mine[1] != start[1]:
        return "feature"
    return "fix"


def bump(v: tuple[int, int, int], kind: str) -> str:
    s, f, x = v
    if kind == "section":
        return f"{s + 1}.0.0"
    if kind == "feature":
        return f"{s}.{f + 1}.0"
    return f"{s}.{f}.{x + 1}"


def main(base: str = "origin/main") -> int:
    mine = (ROOT / "VERSION").read_text().strip()
    main_v = git("show", f"{base}:VERSION")
    # Where this branch started: the parent of its first own commit (following its own line, so merging main in
    # doesn't move it), not the merge base, which a merge of main moves up to main itself.
    own = git("rev-list", "--first-parent", "--reverse", f"{base}..HEAD").split()
    start = git("show", f"{own[0]}^:VERSION") if own else main_v
    if parse(mine) > parse(main_v):
        print(f"{mine} is already newer than {base}'s {main_v}: nothing to do.")
        return 0
    new = bump(parse(main_v), size(parse(start), parse(mine)))
    write_version(new)
    old_notes, new_notes = ROOT / f"docs/releases/{mine}.md", ROOT / f"docs/releases/{new}.md"
    if old_notes.exists() and not new_notes.exists():
        text = old_notes.read_text().replace(f"# Engineering Archive {mine}", f"# Engineering Archive {new}", 1)
        new_notes.write_text(text)
        try:  # notes of the same number on main are another change's: they stay as main has them
            old_notes.write_text(git("show", f"{base}:docs/releases/{mine}.md") + "\n")
        except subprocess.CalledProcessError:
            old_notes.unlink()
    print(f"{mine} -> {new} (main is {main_v}; a {size(parse(start), parse(mine))} after it).")
    return 0


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:2]))
