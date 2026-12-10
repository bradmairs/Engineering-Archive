"""Every copy of the version (docs/releases.md). VERSION is the source of truth; these follow it."""

from __future__ import annotations

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def _sub(path: str, pattern: str, repl: str) -> None:
    p = ROOT / path
    p.write_text(re.sub(pattern, repl, p.read_text(), count=1, flags=re.M))


def write_version(new: str) -> None:
    (ROOT / "VERSION").write_text(new + "\n")
    for app in ("backend", "frontend"):
        _sub(f"{app}/package.json", r'^  "version": "[^"]*"', f'  "version": "{new}"')
        lock = ROOT / f"{app}/package-lock.json"
        data = json.loads(lock.read_text())
        data["version"] = new
        data["packages"][""]["version"] = new
        lock.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
    _sub("backend/src/routes/openapi.ts", r'^(\s*)version: "[0-9.]+",', rf'\g<1>version: "{new}",')
    _sub(
        "README.md",
        r"^\*\*Version [0-9.]+\*\* \(\[release notes\]\(docs/releases/[0-9.]+\.md\)",
        f"**Version {new}** ([release notes](docs/releases/{new}.md)",
    )


if __name__ == "__main__":
    import sys

    write_version(sys.argv[1])
