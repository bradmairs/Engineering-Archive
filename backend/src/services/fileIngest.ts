import type { Stats } from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { findAssetByFolderName } from "./assetMatch.js";
import { sha1File } from "./checksum.js";
import { extractOcrText } from "./ocr.js";

const CATEGORY_BY_EXT: Record<string, string> = {
  ".dwg": "drawing",
  ".dxf": "drawing",
  ".pdf": "document",
  ".doc": "document",
  ".docx": "document",
  ".txt": "document",
  ".rtf": "document",
  ".xls": "spreadsheet",
  ".xlsx": "spreadsheet",
  ".csv": "spreadsheet",
};

export function categoryForExtension(ext: string): string {
  return CATEGORY_BY_EXT[ext.toLowerCase()] ?? "other";
}

/** The FileDocument fields a scan derives from a file on the files volume (asset by folder name, checksum, OCR). */
export async function fileDocumentData(absPath: string, relPath: string, stat: Pick<Stats, "size" | "mtime">) {
  const ext = path.extname(relPath).toLowerCase();
  const assetId = await findAssetByFolderName(relPath);
  const checksum = await sha1File(absPath).catch(() => undefined);
  const ocrText = await extractOcrText(absPath, ext);
  return {
    fileName: path.basename(relPath),
    fileSize: stat.size,
    checksum,
    mimeType: null,
    category: categoryForExtension(ext),
    modifiedAt: stat.mtime,
    assetId: assetId ?? undefined,
    ocrText,
    ocrRanAt: config.ocrEnabled ? new Date() : undefined,
  };
}
