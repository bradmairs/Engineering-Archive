import fs from "node:fs/promises";
import path from "node:path";

export interface WalkedFile {
  absPath: string;
  relPath: string; // posix-style, relative to root
  stat: { size: number; mtime: Date };
}

// ".incoming" holds in-progress phone uploads (routes/upload.ts) — never scan half-written files.
const SKIP_NAMES = new Set([".DS_Store", "Thumbs.db", "@eaDir", ".Trashes", "$RECYCLE.BIN", ".incoming"]);

export async function* walk(root: string, dir = root): AsyncGenerator<WalkedFile> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return; // unreadable directory (permissions, race with deletion) — skip
  }

  for (const entry of entries) {
    if (SKIP_NAMES.has(entry.name) || entry.name.startsWith("._")) continue;
    const abs = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      yield* walk(root, abs);
    } else if (entry.isFile()) {
      try {
        const stat = await fs.stat(abs);
        yield {
          absPath: abs,
          relPath: path.relative(root, abs).split(path.sep).join("/"),
          stat: { size: stat.size, mtime: stat.mtime },
        };
      } catch {
        continue; // file vanished between readdir and stat
      }
    }
  }
}
