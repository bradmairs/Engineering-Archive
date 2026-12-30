import { config } from "../config.js";
import { prisma } from "../db.js";

/**
 * Tags for what's in a photo or video (Pit, Pipe, Reservoir, Valve...), from a
 * fixed list, so a search for "valve" finds them all and near-duplicates don't
 * pile up. They come from the vision model, and from the words of a
 * description. As-Built has the same list (AsBuiltKit's AutoTags.swift):
 * change both together.
 */
export const AUTO_TAGS: readonly (readonly [tag: string, ...words: string[]])[] = [
  ["Pump station", "pump station", "pumping station", "lift station", "pump house", "pumphouse"],
  ["Pipe", "pipe", "pipeline", "pipework", "piping", "water main", "rising main"],
  ["Pit", "pit"],
  ["Chamber", "chamber", "vault"],
  ["Manhole", "manhole", "maintenance hole", "access cover", "access hatch"],
  ["Valve", "valve"],
  ["Pump", "pump"],
  ["Hydrant", "hydrant"],
  ["Meter", "water meter", "flow meter", "flowmeter", "electricity meter", "meter box", "meter"],
  ["Gauge", "gauge"],
  ["Reservoir", "reservoir"],
  ["Tank", "tank", "water tower"],
  ["Dam", "dam"],
  ["Spillway", "spillway"],
  ["Weir", "weir"],
  ["Channel", "channel", "canal", "aqueduct"],
  ["Culvert", "culvert"],
  ["Bore", "bore", "borehole", "wellhead"],
  ["Clarifier", "clarifier", "settling tank", "sedimentation tank"],
  ["Motor", "motor"],
  ["Generator", "generator"],
  ["Electrical", "control panel", "electrical panel", "electrical cabinet", "control cabinet", "switchboard", "switchgear", "transformer"],
  ["Solar", "solar panel", "solar array"],
  ["Bridge", "bridge", "footbridge"],
  ["Road", "road", "roadway"],
  ["Building", "building", "shed"],
  ["Roof", "roof"],
  ["Ladder", "ladder"],
  ["Walkway", "walkway", "catwalk", "gantry", "handrail", "guardrail"],
  ["Fence", "fence", "fencing"],
  ["Excavation", "excavation", "trench"],
  ["Excavator", "excavator", "backhoe", "digger"],
  ["Crane", "crane"],
  ["Sign", "sign", "signage", "nameplate"],
  ["Corrosion", "corrosion", "corroded", "rust", "rusted", "rusty", "rusting"],
  ["Crack", "crack", "cracked", "cracking"],
  ["Leak", "leak", "leaking", "leakage", "seepage"],
  ["Damage", "damage", "damaged", "broken"],
  ["Erosion", "erosion", "eroded"],
  ["Vegetation", "vegetation", "overgrown", "weeds"],
];

export const MAX_AUTO_TAGS = 8;
const NEGATIONS = new Set(["no", "not", "without", "never"]);
/** Where a "no" stops: "no corrosion on the tank" still has a tank. */
const PLACES = new Set("on in at near beside inside under above around along next behind".split(" "));
const COUNTS = new Set("a one two three four five six seven eight nine ten several few many cubic square per".split(" "));

// Longest first, so "pump station" is one thing and not also a pump.
const PHRASES = AUTO_TAGS.flatMap(([tag, ...words]) => words.map((w) => ({ tag, words: w.split(" ") }))).sort((a, b) => b.words.length - a.words.length);
const same = (word: string, wanted: string) => word === wanted || word === `${wanted}s` || word === `${wanted}es`;

/** Whether the word at `i` is something the clause says isn't there. */
function denied(words: string[], i: number): boolean {
  for (let k = i - 1; k >= 0 && !PLACES.has(words[k]!); k--) if (NEGATIONS.has(words[k]!)) return true;
  return false;
}

/** The tags a sentence names, in the order they appear. "No visible corrosion" and "two meters deep" name none. */
export function tagsInText(text: string | null | undefined): string[] {
  const found: { at: number; tag: string }[] = [];
  let offset = 0;
  // A "no" only reaches to the end of its own clause.
  for (const clause of (text ?? "").toLowerCase().split(/[.,;:!?\n]+|\b(?:but|with|and)\b(?=\s)/)) {
    const words = clause.match(/[a-z0-9]+/g) ?? [];
    const used = new Set<number>();
    for (const p of PHRASES) {
      for (let i = 0; i + p.words.length <= words.length; i++) {
        const last = p.words.length - 1;
        if (!p.words.every((w, k) => !used.has(i + k) && (k === last ? same(words[i + k]!, w) : words[i + k] === w))) continue;
        if (denied(words, i)) continue;
        if (p.words.length === 1 && p.tag === "Meter" && i > 0 && (COUNTS.has(words[i - 1]!) || /^\d/.test(words[i - 1]!))) continue;
        p.words.forEach((_, k) => used.add(i + k));
        found.push({ at: offset + i, tag: p.tag });
      }
    }
    offset += words.length;
  }
  return [...new Set(found.sort((a, b) => a.at - b.at).map((f) => f.tag))].slice(0, MAX_AUTO_TAGS);
}

/** What the model answered, kept to the list, then what its sentence names. */
export function autoTags(fromModel: unknown, description: string | null): string[] {
  const known = new Map(AUTO_TAGS.map(([tag]) => [tag.toLowerCase(), tag]));
  const chosen = (Array.isArray(fromModel) ? fromModel : []).flatMap((t) => (typeof t === "string" ? (known.get(t.trim().toLowerCase()) ?? []) : []));
  return [...new Set([...chosen, ...tagsInText(description)])].slice(0, MAX_AUTO_TAGS);
}

/**
 * Adds tags to an item, keeping the ones it has. A tag already in the archive
 * keeps its own spelling ("valve" isn't joined by "Valve"). Marks the item as
 * done, so a tag someone takes off isn't put back by the next scan.
 */
export async function addAutoTags(mediaItemId: string, names: string[]): Promise<void> {
  const [existing, mine] = await Promise.all([
    names.length ? prisma.tag.findMany() : [],
    prisma.mediaTag.findMany({ where: { mediaItemId }, include: { tag: true } }),
  ]);
  const has = new Set(mine.map((m) => m.tag.name.toLowerCase()));
  for (const name of names) {
    if (has.has(name.toLowerCase())) continue;
    const tag = existing.find((t) => t.name.toLowerCase() === name.toLowerCase()) ?? (await prisma.tag.upsert({ where: { name }, create: { name }, update: {} }));
    await prisma.mediaTag.upsert({ where: { mediaItemId_tagId: { mediaItemId, tagId: tag.id } }, create: { mediaItemId, tagId: tag.id }, update: {} });
  }
  await prisma.mediaItem.update({ where: { id: mediaItemId }, data: { autoTaggedAt: new Date() } });
}

/** Tags the photos described before tagging existed, from their descriptions. Each is done once. Returns how many. */
export async function tagDescribed(): Promise<number> {
  if (!config.autoTagEnabled) return 0;
  let done = 0;
  for (;;) {
    const rows = await prisma.mediaItem.findMany({
      where: { deletedAt: null, autoTaggedAt: null, aiDescription: { not: null } },
      select: { id: true, aiDescription: true },
      take: 200,
    });
    if (!rows.length) return done;
    for (const row of rows) await addAutoTags(row.id, tagsInText(row.aiDescription));
    done += rows.length;
  }
}
