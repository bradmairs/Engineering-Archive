import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { prisma } from "../db.js";
import { aiEnabled, drawingDetailsFrom, type DrawingDetailSuggestion, nameDrawingSet } from "./aiDocuments.js";
import { fileDocumentData } from "./fileIngest.js";
import { availableRelPath, inFilesRoot, moveFile, normalizeFolder, sanitizeBaseName } from "./fileOrganize.js";

function runTool(cmd: string, args: string[]): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve) => {
    const proc = spawn(cmd, args, { stdio: ["ignore", "pipe", "ignore"], timeout: 300_000 });
    let stdout = "";
    proc.stdout.on("data", (d) => (stdout += d));
    proc.on("error", () => resolve({ code: -1, stdout }));
    proc.on("close", (code) => resolve({ code: code ?? -1, stdout }));
  });
}

export async function pdfPageCount(abs: string): Promise<number> {
  const { stdout } = await runTool("pdfinfo", [abs]);
  return Number(/^Pages:\s+(\d+)/m.exec(stdout)?.[1] ?? 0);
}

async function pageText(abs: string, page: number): Promise<string> {
  const { stdout } = await runTool("pdftotext", ["-f", String(page), "-l", String(page), "-layout", abs, "-"]);
  return stdout;
}

async function pageImage(abs: string, page: number): Promise<string | null> {
  const dir = path.join(os.tmpdir(), `sheet-${randomUUID()}`);
  await fs.mkdir(dir, { recursive: true });
  try {
    await runTool("pdftoppm", ["-jpeg", "-r", "100", "-f", String(page), "-l", String(page), abs, path.join(dir, "p")]);
    const file = (await fs.readdir(dir)).find((f) => f.endsWith(".jpg"));
    return file ? await fs.readFile(path.join(dir, file), { encoding: "base64" }) : null;
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/** Best-effort title-block reading without AI: "DRAWING NO", "REV" and "TITLE" labels as most CAD templates print them. */
export function guessFromTitleBlock(text: string): DrawingDetailSuggestion {
  const out: DrawingDetailSuggestion = {};
  const number = /\b(?:DWG|DRAWING)\s*(?:NO|NUMBER|#)\.?\s*[:\-]?\s*([A-Z0-9][A-Z0-9_./-]{2,40})/i.exec(text);
  if (number) out.drawingNumber = number[1].replace(/[.\-/]+$/, "");
  const rev = /\bREV(?:ISION)?\.?\s*[:\-]?\s*([A-Z0-9]{1,3})\b/i.exec(text);
  if (rev && !/^(NO|DESC|DATE|BY)$/i.test(rev[1])) out.revision = rev[1].toUpperCase();
  const title = /\b(?:DRAWING\s+)?TITLE\s*[:\-]?\s+([^\n]{4,100})/i.exec(text);
  if (title) out.title = title[1].replace(/\s{2,}.*$/, "").trim();
  return out;
}

function sheetBaseName(d: { drawingNumber?: string | null; title: string }, sheet: number): string {
  try {
    return sanitizeBaseName([d.drawingNumber, d.title].filter(Boolean).join(" "));
  } catch {
    return `Sheet ${String(sheet).padStart(2, "0")}`;
  }
}

function setFolder(name: string): string {
  let segment: string;
  try {
    segment = sanitizeBaseName(name);
  } catch {
    segment = "Drawing set";
  }
  return normalizeFolder(`Drawings/${segment}`);
}

/** Moves the set's original PDF and every sheet's file to Drawings/<set name>/<number title>.pdf, never overwriting. */
export async function syncSetFiles(setId: string): Promise<void> {
  const set = await prisma.drawingSet.findUniqueOrThrow({
    where: { id: setId },
    include: { file: true, drawings: { include: { file: true }, orderBy: { sheetNumber: "asc" } } },
  });
  const folder = setFolder(set.name);
  const move = async (file: { id: string; relPath: string; fileName: string }, baseName?: string) => {
    const moved = await moveFile(file, { folder, baseName });
    if (moved.changed) {
      await prisma.fileDocument.update({ where: { id: file.id }, data: { relPath: moved.relPath, fileName: moved.fileName } });
    }
  };
  if (set.file) await move(set.file);
  for (const d of set.drawings) {
    if (d.file) await move(d.file, sheetBaseName(d, d.sheetNumber ?? 0));
  }
}

/** What the model reads for one sheet: its text, plus a picture of it when there's little text (scans, sparse sheets). */
async function sheetInput(abs: string, page: number, text: string): Promise<{ text?: string; images?: string[] }> {
  const image = text.length < 60 ? await pageImage(abs, page) : null;
  return { ...(text ? { text: text.slice(0, 6000) } : {}), ...(image ? { images: [image] } : {}) };
}

const dateOrNull = (iso?: string) => (iso ? new Date(`${iso}T00:00:00Z`) : null);

/** Splits the set's PDF into one drawing per sheet, names the sheets and the set, then files them under the set's name. */
async function processSet(setId: string, links: { assetTypeIds: string[]; assetIds: string[] }) {
  const set = await prisma.drawingSet.findUniqueOrThrow({ where: { id: setId }, include: { file: true } });
  const abs = set.file && inFilesRoot(set.file.relPath);
  if (!abs) throw new Error("The set's PDF is missing");

  const pages = await pdfPageCount(abs);
  if (!pages) throw new Error("Couldn't read any pages — is this a valid PDF?");
  await prisma.drawingSet.update({ where: { id: setId }, data: { sheetCount: pages } });

  const tmp = path.join(os.tmpdir(), `set-${setId}-${randomUUID()}`);
  await fs.mkdir(tmp, { recursive: true });
  try {
    const split = await runTool("pdfseparate", [abs, path.join(tmp, "page-%d.pdf")]);
    if (split.code !== 0) throw new Error("Couldn't split the PDF into sheets");

    const useAi = aiEnabled();
    const folder = setFolder(set.name);
    const sheets: { drawingNumber?: string | null; title: string }[] = [];
    let coverText = "";
    let anyAi = false;

    for (let n = 1; n <= pages; n++) {
      const text = (await pageText(abs, n)).replace(/[ \t]+/g, " ").trim();
      if (n === 1) coverText = text;
      let details = guessFromTitleBlock(text);
      if (useAi) {
        const fromAi = await drawingDetailsFrom(await sheetInput(abs, n, text), `${set.file!.fileName}, sheet ${n} of ${pages}`);
        if (fromAi) {
          anyAi = true;
          details = { ...details, ...fromAi };
        }
      }
      const title = details.title || `Sheet ${n}`;
      sheets.push({ drawingNumber: details.drawingNumber, title });

      const target = await availableRelPath(folder, sheetBaseName({ drawingNumber: details.drawingNumber, title }, n), ".pdf");
      await fs.mkdir(path.dirname(target.absPath), { recursive: true });
      await fs.copyFile(path.join(tmp, `page-${n}.pdf`), target.absPath);
      const fileData = await fileDocumentData(target.absPath, target.relPath, await fs.stat(target.absPath));
      const file = await prisma.fileDocument.create({
        data: {
          relPath: target.relPath,
          ...fileData,
          category: "drawing",
          description: title,
          assetId: links.assetIds.length === 1 ? links.assetIds[0] : fileData.assetId,
          needsReview: false,
        },
      });
      await prisma.drawing.create({
        data: {
          title,
          drawingNumber: details.drawingNumber ?? null,
          revision: details.revision ?? null,
          discipline: details.discipline ?? null,
          status: details.status ?? null,
          drawingDate: dateOrNull(details.drawingDate),
          description: details.description ?? null,
          sheetNumber: n,
          set: { connect: { id: setId } },
          file: { connect: { id: file.id } },
          assetTypes: { connect: links.assetTypeIds.map((id) => ({ id })) },
          assets: { connect: links.assetIds.map((id) => ({ id })) },
        },
      });
      await prisma.drawingSet.update({ where: { id: setId }, data: { progress: n } });
    }

    const named = useAi ? await nameDrawingSet(sheets, coverText, set.file!.fileName) : null;
    await prisma.drawingSet.update({
      where: { id: setId },
      data: { ...(named ? { name: named.name, description: named.description ?? null } : {}), aiNamed: anyAi || !!named },
    });
    // Files move before the set reads "ready", so nobody edits it mid-move.
    await syncSetFiles(setId);
    await prisma.drawingSet.update({ where: { id: setId }, data: { status: "ready" } });
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

/** Re-reads every sheet with AI and overwrites what it finds (number, title, revision…), then renames the set. */
async function renameWithAi(setId: string) {
  const set = await prisma.drawingSet.findUniqueOrThrow({
    where: { id: setId },
    include: { file: true, drawings: { include: { file: true }, orderBy: { sheetNumber: "asc" } } },
  });
  await prisma.drawingSet.update({ where: { id: setId }, data: { progress: 0, sheetCount: set.drawings.length } });
  const sheets: { drawingNumber?: string | null; title: string }[] = [];
  let coverText = "";
  for (const [i, d] of set.drawings.entries()) {
    const abs = d.file && inFilesRoot(d.file.relPath);
    let fromAi: DrawingDetailSuggestion | null = null;
    if (abs) {
      const text = (await pageText(abs, 1)).replace(/[ \t]+/g, " ").trim();
      if (i === 0) coverText = text;
      fromAi = await drawingDetailsFrom(await sheetInput(abs, 1, text), `${d.file!.fileName}, sheet ${d.sheetNumber ?? i + 1}`);
    }
    const updated = fromAi
      ? await prisma.drawing.update({
          where: { id: d.id },
          data: {
            ...(fromAi.title ? { title: fromAi.title } : {}),
            ...(fromAi.drawingNumber ? { drawingNumber: fromAi.drawingNumber } : {}),
            ...(fromAi.revision ? { revision: fromAi.revision } : {}),
            ...(fromAi.discipline ? { discipline: fromAi.discipline } : {}),
            ...(fromAi.status ? { status: fromAi.status } : {}),
            ...(fromAi.drawingDate ? { drawingDate: dateOrNull(fromAi.drawingDate) } : {}),
            ...(fromAi.description ? { description: fromAi.description } : {}),
          },
        })
      : d;
    sheets.push({ drawingNumber: updated.drawingNumber, title: updated.title });
    await prisma.drawingSet.update({ where: { id: setId }, data: { progress: i + 1 } });
  }
  const named = await nameDrawingSet(sheets, coverText, set.file?.fileName ?? set.name);
  await prisma.drawingSet.update({
    where: { id: setId },
    data: { ...(named ? { name: named.name, description: named.description ?? null } : {}), aiNamed: true },
  });
  await syncSetFiles(setId);
  await prisma.drawingSet.update({ where: { id: setId }, data: { status: "ready" } });
}

// One set at a time, so a big upload doesn't flood Ollama or the disk.
let queue: Promise<unknown> = Promise.resolve();

function enqueue(setId: string, job: () => Promise<void>): Promise<void> {
  const run = queue.then(job).catch(async (err) => {
    await prisma.drawingSet
      .update({ where: { id: setId }, data: { status: "failed", error: String((err as Error).message ?? err).slice(0, 500) } })
      .catch(() => undefined);
  });
  queue = run;
  return run;
}

export function queueSetProcessing(setId: string, links: { assetTypeIds: string[]; assetIds: string[] }) {
  return enqueue(setId, () => processSet(setId, links));
}

export function queueSetRenameWithAi(setId: string) {
  return enqueue(setId, () => renameWithAi(setId));
}

/** Sets left "processing" by a restart can't resume; mark them so the UI says what happened. */
export async function failInterruptedSets(): Promise<number> {
  const { count } = await prisma.drawingSet.updateMany({
    where: { status: "processing" },
    data: { status: "failed", error: "Processing was interrupted by a restart. Its sheets so far are kept; delete the set and upload it again to finish." },
  });
  return count;
}
