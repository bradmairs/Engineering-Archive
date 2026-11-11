import fs from "node:fs/promises";
import { config } from "../config.js";

export interface AssetCandidate {
  id: string;
  name: string;
  description: string | null;
}

export interface AiAnalysisResult {
  description: string | null;
  suggestedName: string | null;
  suggestedAssetId: string | null;
}

const OLLAMA_TIMEOUT_MS = 30_000;

function slugify(text: string, maxWords = 6, maxLen = 50): string {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, maxWords);
  return words.join("-").slice(0, maxLen).replace(/-+$/, "");
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * Picks the best-matching asset for a description by counting how many of
 * an asset's name words (3+ letters, to skip "the"/"of"/etc.) appear in the
 * description. Deliberately simple — no embeddings/vector search — since
 * this is only ever a suggestion the user reviews before it's applied.
 */
function matchAsset(description: string, candidates: AssetCandidate[]): string | null {
  const haystack = description.toLowerCase();
  let best: { id: string; score: number } | null = null;
  for (const asset of candidates) {
    const words = asset.name.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [];
    const score = words.filter((w) => haystack.includes(w)).length;
    if (score > 0 && (!best || score > best.score)) {
      best = { id: asset.id, score };
    }
  }
  return best?.id ?? null;
}

/**
 * Asks the local Ollama vision model to describe a photo's contents. Returns
 * null (never throws) on any failure — Ollama being unreachable or the model
 * missing should never break a scan.
 */
async function describeImage(imagePath: string): Promise<string | null> {
  if (!config.aiVisionEnabled || !config.ollamaVisionModel) return null;

  let base64: string;
  try {
    base64 = await fs.readFile(imagePath, { encoding: "base64" });
  } catch {
    return null;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), OLLAMA_TIMEOUT_MS);
  try {
    const res = await fetch(`${config.ollamaBaseUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        model: config.ollamaVisionModel,
        think: false,
        stream: false,
        images: [base64],
        prompt:
          "You are labeling photos and video stills for a water/wastewater engineering archive. " +
          "In one short factual sentence (10-15 words), describe the equipment, structure, or " +
          "scene visible — e.g. \"underground valve chamber with blue gate valve\" or " +
          "\"concrete dam spillway with water flowing over it\". If it's not infrastructure-related " +
          "(a map, a document, a selfie, etc.), describe what it actually is instead. Describe only " +
          "the generic equipment/scene — never a town, suburb, site, or asset name, even if one is " +
          "visible on a sign or label in the image. Do not add commentary or preamble, just the " +
          "description.",
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { response?: string };
    return data.response?.trim() || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function analyzeMediaItem(
  imagePath: string,
  fileExt: string,
  capturedAt: Date | null,
  currentAssetName: string | null,
  candidates: AssetCandidate[],
): Promise<AiAnalysisResult> {
  const description = await describeImage(imagePath);
  if (!description) {
    return { description: null, suggestedName: null, suggestedAssetId: null };
  }

  const suggestedAssetId = currentAssetName ? null : matchAsset(description, candidates);
  const descriptionSlug = slugify(description, 6, 50) || "photo";
  const when = capturedAt ?? new Date();
  const datePart = `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`;
  const timePart = `${pad(when.getHours())}${pad(when.getMinutes())}${pad(when.getSeconds())}`;
  // Deliberately no asset name or place name in the suggested filename — an
  // asset match (suggestedAssetId, used by the Review queue) is often wrong
  // or just a guess, and a place/asset slug baked into the name itself is
  // wrong far more often than it's helpful, and tedious to keep correcting.
  const suggestedName = [datePart, timePart, descriptionSlug]
    .filter(Boolean)
    .join("_") + fileExt.toLowerCase();

  return { description, suggestedName, suggestedAssetId };
}

/**
 * General-purpose call to the local Ollama model (text, optionally with
 * images). Returns null on any failure so callers can degrade gracefully.
 */
export async function askOllama(
  prompt: string,
  images: string[] = [],
  timeoutMs = 60_000,
  format?: "json",
): Promise<string | null> {
  if (!config.aiVisionEnabled || !config.ollamaVisionModel) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${config.ollamaBaseUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        model: config.ollamaVisionModel,
        think: false,
        stream: false,
        ...(images.length ? { images } : {}),
        ...(format ? { format } : {}),
        prompt,
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { response?: string };
    return data.response?.trim() || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}
