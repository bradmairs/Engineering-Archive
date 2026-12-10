import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

// VERSION is the one source of truth (Section.Feature.Fix, the same as SirisOS); scripts/bump-version.sh writes every
// copy, and this keeps them from drifting — as SirisOS's apps/backend/tests/test_version.py does.
describe("version", () => {
  const version = read("VERSION").trim();

  it("is Section.Feature.Fix with release notes", () => {
    expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(fs.existsSync(path.join(ROOT, `docs/releases/${version}.md`))).toBe(true);
    expect(read(`docs/releases/${version}.md`)).toMatch(new RegExp(`^# Engineering Archive ${version.replace(/\./g, "\\.")}\\n`));
  });

  it("matches every copy", () => {
    for (const app of ["backend", "frontend"]) {
      expect(JSON.parse(read(`${app}/package.json`)).version, `${app}/package.json`).toBe(version);
      const lock = JSON.parse(read(`${app}/package-lock.json`));
      expect([lock.version, lock.packages[""].version], `${app}/package-lock.json`).toEqual([version, version]);
    }
    expect(read("backend/src/routes/openapi.ts")).toContain(`version: "${version}",`);
    expect(read("README.md")).toContain(`**Version ${version}** ([release notes](docs/releases/${version}.md)`);
  });
});
