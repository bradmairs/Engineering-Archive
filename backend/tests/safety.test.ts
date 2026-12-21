import fs from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import type { FastifyInstance } from "fastify";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { config } from "../src/config.js";
import { prisma } from "../src/db.js";
import { checkAlerts } from "../src/services/alerts.js";
import { backUpIfDue, backupDue, createBackup, listBackups } from "../src/services/backups.js";
import { correctedTime, fixPhotoTimes } from "../src/services/photoTimes.js";
import { scanFinished, startScan } from "../src/services/scanner.js";
import { totp } from "../src/services/totp.js";
import { createUser, login, resetDb } from "./helpers.js";

const log = { info: () => undefined, warn: () => undefined };
const original = { ...config };
let app: FastifyInstance;
let cookie: string;
let ntfy: http.Server;
let received: { title: string; body: string }[] = [];
let ntfyStatus = 200;

const emptyDir = async (dir: string) => {
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir, { recursive: true });
};
const call = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object, as = cookie) =>
  app.inject({ method, url, headers: { cookie: as }, ...(payload ? { payload } : {}) });

beforeAll(async () => {
  app = await buildApp({ logger: false });
  ntfy = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (ntfyStatus === 200) received.push({ title: String(req.headers.title), body });
      res.writeHead(ntfyStatus).end();
    });
  });
  await new Promise<void>((ok) => ntfy.listen(0, "127.0.0.1", ok));
});
afterAll(async () => {
  await app.close();
  ntfy.close();
  await emptyDir(config.filesRoot);
});
beforeEach(async () => {
  await resetDb();
  await emptyDir(config.filesRoot);
  await emptyDir(config.mediaRoot);
  received = [];
  ntfyStatus = 200;
  Object.assign(config, {
    backupKeep: original.backupKeep,
    alertNtfyUrl: `http://127.0.0.1:${(ntfy.address() as net.AddressInfo).port}/archive`,
    alertEmailTo: "",
    smtpHost: "",
  });
  cookie = await login(app, "admin", "test-admin-password-1");
});

const putFile = async (rel: string, text = rel) => {
  await fs.mkdir(path.dirname(path.join(config.filesRoot, rel)), { recursive: true });
  await fs.writeFile(path.join(config.filesRoot, rel), text);
};
const scanFiles = async () => {
  await startScan("FILES");
  await scanFinished();
};

describe("nightly backups", () => {
  it("writes a compressed database that opens, holds the data, and isn't scanned as a document", async () => {
    await putFile("a.txt");
    await prisma.asset.create({ data: { name: "In the backup" } });
    const res = await call("POST", "/api/system/backup");
    expect(res.statusCode).toBe(201);
    const [backup] = await listBackups();
    const restored = path.join(config.dataDir, "restored.db");
    await fs.writeFile(restored, gunzipSync(await fs.readFile(path.join(config.backupDir, backup.name))));
    const copy = new PrismaClient({ datasourceUrl: `file:${restored}` });
    expect(await copy.asset.findFirst()).toMatchObject({ name: "In the backup" });
    await copy.$disconnect();
    await fs.rm(restored);
    expect((await fs.readdir(config.dataDir)).filter((n) => n.startsWith("backup-"))).toEqual([]);

    await scanFiles();
    expect((await prisma.fileDocument.findMany()).map((f) => f.relPath)).toEqual(["a.txt"]);
  });

  it("keeps only the newest BACKUP_KEEP, and leaves other files in the folder alone", async () => {
    config.backupKeep = 2;
    await fs.mkdir(config.backupDir, { recursive: true });
    await fs.writeFile(path.join(config.backupDir, "notes.txt"), "mine");
    for (const d of ["01", "02", "03"]) {
      const f = path.join(config.backupDir, `archive-2026-01-${d}-020000.db.gz`);
      await fs.writeFile(f, "x");
      await fs.utimes(f, new Date(`2026-01-${d}`), new Date(`2026-01-${d}`));
    }
    await createBackup();
    const names = (await fs.readdir(config.backupDir)).sort();
    expect(names).toContain("notes.txt");
    expect(names.filter((n) => n.startsWith("archive-"))).toHaveLength(2);
    expect(names).toContain("archive-2026-01-03-020000.db.gz");
  });

  it("runs once a day from the hour set, and catches up", () => {
    const at = (h: number) => new Date(2026, 5, 10, h);
    expect(backupDue(undefined, at(1))).toBe(true);
    expect(backupDue("archive-2026-06-09-020000.db.gz", at(1))).toBe(false);
    expect(backupDue("archive-2026-06-09-020000.db.gz", at(9))).toBe(true);
    expect(backupDue("archive-2026-06-10-020000.db.gz", at(9))).toBe(false);
  });

  it("doesn't write into an unmounted folder; alerts once, then says when it's fixed", async () => {
    await prisma.fileDocument.create({ data: { relPath: "x", fileName: "x", fileSize: 1, modifiedAt: new Date() } });
    await backUpIfDue(log);
    await backUpIfDue(log);
    expect(await listBackups()).toEqual([]);
    expect(received.map((r) => r.title)).toEqual(["Siris Engineering Archive: Nightly backup failed"]);
    await putFile("x");
    await backUpIfDue(log);
    expect(await listBackups()).toHaveLength(1);
    expect(received.at(-1)!.title).toMatch(/Fixed/);
  });
});

describe("alerts", () => {
  it("reports an offline folder once, and retries when sending failed", async () => {
    await prisma.mediaItem.create({ data: { relPath: "a.jpg", fileName: "a.jpg", kind: "PHOTO", fileSize: 1, modifiedAt: new Date() } });
    ntfyStatus = 500;
    await checkAlerts(log);
    ntfyStatus = 200;
    await checkAlerts(log);
    await checkAlerts(log);
    expect(received).toHaveLength(1);
    expect(received[0].title).toMatch(/media folder is offline/);
    expect((await call("GET", "/api/system")).json().alerts[0].key).toBe("volume:media");
  });

  it("reports a failed scan, but not one a restart cut off", async () => {
    await prisma.scanRun.create({ data: { target: "FILES", status: "FAILED", errors: JSON.stringify([{ path: "", message: "Interrupted by a server restart." }]) } });
    await checkAlerts(log);
    expect(received).toEqual([]);
    await prisma.scanRun.create({ data: { target: "FILES", status: "FAILED", errors: JSON.stringify([{ path: "", message: "Disk error" }]) } });
    await checkAlerts(log);
    expect(received).toEqual([{ title: "Siris Engineering Archive: The files scan failed", body: "Disk error" }]);
  });

  it("sends newly overdue inspections as one message, each once", async () => {
    const old = new Date(Date.now() - 40 * 86_400_000);
    for (const name of ["Pump A", "Pump B"]) await prisma.asset.create({ data: { name, inspectionIntervalDays: 30, lastInspectedAt: old } });
    await checkAlerts(log);
    await checkAlerts(log);
    expect(received).toHaveLength(1);
    expect(received[0].title).toMatch(/2 inspections are overdue/);
    expect(received[0].body).toMatch(/Pump A.*\n.*Pump B/);
    await prisma.asset.updateMany({ data: { lastInspectedAt: new Date() } });
    await checkAlerts(log);
    expect(await prisma.alert.count()).toBe(0);
  });

  it("sends email", async () => {
    let mail = "";
    const smtp = net.createServer((socket) => {
      let inData = false;
      socket.write("220 test\r\n");
      socket.on("data", (chunk) => {
        const text = chunk.toString();
        if (inData) {
          mail += text;
          if (mail.endsWith("\r\n.\r\n")) {
            inData = false;
            socket.write("250 ok\r\n");
          }
          return;
        }
        if (/^DATA/i.test(text)) {
          inData = true;
          socket.write("354 go\r\n");
        } else if (/^QUIT/i.test(text)) socket.end("221 bye\r\n");
        else socket.write("250 ok\r\n");
      });
      socket.on("error", () => undefined);
    });
    await new Promise<void>((ok) => smtp.listen(0, "127.0.0.1", ok));
    Object.assign(config, { alertNtfyUrl: "", alertEmailTo: "to@example.com", smtpHost: "127.0.0.1", smtpPort: (smtp.address() as net.AddressInfo).port, smtpFrom: "from@example.com" });
    const res = await call("POST", "/api/system/test-alert");
    smtp.close();
    expect(res.statusCode).toBe(200);
    expect(mail).toMatch(/Subject: Siris Engineering Archive: Test alert/);
  });

  it("says so when no channel is set up, and is admin-only", async () => {
    config.alertNtfyUrl = "";
    expect((await call("POST", "/api/system/test-alert")).statusCode).toBe(400);
    await createUser("v", "viewer-password", "viewer");
    expect((await call("GET", "/api/system", undefined, await login(app, "v", "viewer-password"))).statusCode).toBe(403);
  });
});

describe("2FA recovery", () => {
  async function turnOn(as: string) {
    const { secret } = (await call("POST", "/api/auth/2fa/setup", undefined, as)).json();
    return (await call("POST", "/api/auth/2fa/enable", { code: totp(secret) }, as)).json().recoveryCodes as string[];
  }
  const signIn = async (code: string, username = "admin", password = "test-admin-password-1") => {
    const { challengeToken } = (await app.inject({ method: "POST", url: "/api/auth/login", payload: { username, password } })).json();
    return (await app.inject({ method: "POST", url: "/api/auth/login/verify-totp", payload: { challengeToken, code } })).statusCode;
  };

  it("each code signs in once, however it's typed, and isn't stored readable", async () => {
    const codes = await turnOn(cookie);
    expect(new Set(codes).size).toBe(10);
    expect(JSON.stringify(await prisma.recoveryCode.findMany())).not.toContain(codes[0]);
    expect(await signIn(codes[0].toUpperCase().replace(/-/g, " "))).toBe(200);
    expect(await signIn(codes[0])).toBe(401);
    expect((await call("GET", "/api/auth/2fa/status")).json()).toEqual({ enabled: true, recoveryCodesLeft: 9 });
  });

  it("new codes need the password and replace the old ones", async () => {
    const codes = await turnOn(cookie);
    expect((await call("POST", "/api/auth/2fa/recovery-codes", { password: "wrong" })).statusCode).toBe(401);
    const { recoveryCodes } = (await call("POST", "/api/auth/2fa/recovery-codes", { password: "test-admin-password-1" })).json();
    expect(await signIn(codes[0])).toBe(401);
    expect(await signIn(recoveryCodes[0])).toBe(200);
  });

  it("one user's code doesn't work for another, and an admin can reset someone's 2FA", async () => {
    const mine = await turnOn(cookie);
    const user = await createUser("v", "viewer-password", "viewer");
    const viewer = await login(app, "v", "viewer-password");
    await turnOn(viewer);
    expect(await signIn(mine[0], "v", "viewer-password")).toBe(401);
    expect((await call("POST", `/api/users/${user.id}/reset-2fa`, undefined, viewer)).statusCode).toBe(403);
    expect((await call("POST", `/api/users/${user.id}/reset-2fa`)).statusCode).toBe(204);
    expect((await call("GET", "/api/media", undefined, viewer)).statusCode).toBe(401);
    await login(app, "v", "viewer-password"); // straight in, no code
  });
});

describe("trash for files", () => {
  it("hides a deleted file everywhere, keeps its links, and restores it", async () => {
    await putFile("spec.txt");
    await scanFiles();
    const asset = await prisma.asset.create({ data: { name: "PS" } });
    const file = await prisma.fileDocument.findFirstOrThrow();
    await call("PATCH", `/api/files/${file.id}`, { assetId: asset.id });
    const drawing = await prisma.drawing.create({ data: { title: "Spec", fileId: file.id } });

    expect((await call("DELETE", `/api/files/${file.id}`)).statusCode).toBe(204);
    await scanFiles();
    expect(await fs.readFile(path.join(config.filesRoot, "spec.txt"), "utf8")).toBe("spec.txt");
    expect((await call("GET", "/api/files")).json().total).toBe(0);
    expect((await call("GET", "/api/search?q=spec")).json().files).toEqual([]);
    expect((await call("GET", "/api/stats")).json().totalFiles).toBe(0);
    expect((await call("GET", "/api/assets")).json()[0]._count.fileDocuments).toBe(0);
    expect((await call("GET", `/api/drawings/${drawing.id}`)).json().file).toBeNull();
    expect((await call("GET", `/api/files/${file.id}/download`)).statusCode).toBe(404);
    expect((await call("DELETE", `/api/files/${file.id}`)).statusCode).toBe(404);

    expect((await call("GET", "/api/trash")).json().files).toHaveLength(1);
    expect((await call("POST", `/api/trash/files/${file.id}/restore`)).statusCode).toBe(204);
    expect((await call("GET", `/api/drawings/${drawing.id}`)).json().file.id).toBe(file.id);
    expect((await call("GET", "/api/files")).json().items[0].assetId).toBe(asset.id);
  });

  it("deletes for good only from the trash", async () => {
    await putFile("a.txt");
    await scanFiles();
    const { id } = await prisma.fileDocument.findFirstOrThrow();
    expect((await call("DELETE", `/api/trash/files/${id}`)).statusCode).toBe(404);
    await call("DELETE", `/api/files/${id}`);
    await putFile("other.txt");
    expect((await call("DELETE", "/api/trash")).json()).toMatchObject({ filesPurged: 1, failed: 0 });
    expect(await fs.readdir(config.filesRoot)).toEqual(["other.txt"]);
  });
});

describe("old photo times", () => {
  it("uses the camera's offset, else the server's zone", () => {
    expect(correctedTime("2026-07-01T14:00:00.000Z", "+10:00")).toEqual({ time: new Date("2026-07-01T04:00:00Z"), from: "camera" });
    expect(correctedTime("2026-07-01T14:00:00.000Z", undefined).time).toEqual(new Date(2026, 6, 1, 14));
  });

  it("corrects old photos once, and leaves newer ones alone", async () => {
    const reading = "2026-07-01T14:00:00.000Z";
    const base = { kind: "PHOTO", fileSize: 1, modifiedAt: new Date(), capturedAt: new Date(reading), rawMetadata: JSON.stringify({ DateTimeOriginal: reading, OffsetTimeOriginal: "+10:00" }) };
    await prisma.mediaItem.create({ data: { ...base, relPath: "old.jpg", fileName: "old.jpg", importedAt: new Date("2026-08-01") } });
    await prisma.mediaItem.create({ data: { ...base, relPath: "new.jpg", fileName: "new.jpg", importedAt: new Date(Date.now() + 1000) } });
    expect((await call("GET", "/api/system/photo-times")).json()).toMatchObject({ toFix: 1, fixed: 0, fromCamera: 1 });
    expect((await call("POST", "/api/system/photo-times")).json()).toMatchObject({ fixed: 1 });
    expect((await prisma.mediaItem.findFirstOrThrow({ where: { relPath: "old.jpg" } })).capturedAt).toEqual(new Date("2026-07-01T04:00:00Z"));
    expect((await prisma.mediaItem.findFirstOrThrow({ where: { relPath: "new.jpg" } })).capturedAt).toEqual(new Date(reading));
    expect((await fixPhotoTimes(false)).toFix).toBe(0);
  });
});
