const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "how", "in", "is", "it", "of", "on", "or",
  "the", "to", "what", "when", "where", "which", "who", "with", "does", "do", "should", "shall", "must",
  "any", "all", "show", "me", "find", "i", "my", "we", "our", "there", "that", "this", "these", "those",
]);

/** Splits a query into lowercase search terms, dropping stop words and 1-letter tokens. Keeps quoted phrases whole. */
export function searchTerms(query: string): string[] {
  const terms: string[] = [];
  const re = /"([^"]+)"|(\S+)/g;
  for (let m = re.exec(query); m; m = re.exec(query)) {
    const raw = (m[1] ?? m[2]).toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    if (!raw || (m[2] && (raw.length < 2 || STOP_WORDS.has(raw)))) continue;
    if (!terms.includes(raw)) terms.push(raw);
  }
  return terms.slice(0, 8);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** How many times each term appears in `text` (case-insensitive), summed. */
export function scoreText(text: string, terms: string[]): number {
  const lower = text.toLowerCase();
  let score = 0;
  for (const term of terms) {
    let i = lower.indexOf(term);
    let hits = 0;
    while (i !== -1 && hits < 50) {
      hits++;
      i = lower.indexOf(term, i + term.length);
    }
    score += hits ? 10 + hits : 0; // matching every term matters more than repeats
  }
  return score;
}

/**
 * A short excerpt of `text` around the densest cluster of terms, with
 * whitespace collapsed. Matched terms are wrapped in [[ ]] so the UI can
 * highlight them without trusting HTML.
 */
export function snippet(text: string, terms: string[], radius = 110): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (!terms.length) return flat.slice(0, radius * 2);
  const lower = flat.toLowerCase();
  let best = -1;
  let bestScore = -1;
  for (const term of terms) {
    for (let i = lower.indexOf(term); i !== -1; i = lower.indexOf(term, i + 1)) {
      const window = lower.slice(Math.max(0, i - radius), i + radius);
      const score = terms.filter((t) => window.includes(t)).length;
      if (score > bestScore) {
        best = i;
        bestScore = score;
      }
    }
  }
  if (best === -1) return flat.slice(0, radius * 2);
  const start = Math.max(0, best - radius);
  const end = Math.min(flat.length, best + radius);
  let out = flat.slice(start, end);
  const re = new RegExp(`(${terms.map(escapeRegExp).join("|")})`, "gi");
  out = out.replace(re, "[[$1]]");
  return `${start > 0 ? "…" : ""}${out}${end < flat.length ? "…" : ""}`;
}
