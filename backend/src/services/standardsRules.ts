import * as yaml from "js-yaml";

/**
 * Matches the Siris Engineering Reviewer app's rule shape exactly (see
 * README Integrations section) — `parameter` is a dotted key (e.g.
 * "min_cover_m.road") and `value` is opaque JSON, neither transformed nor
 * validated beyond existence here.
 */
export interface StandardsRule {
  id: string;
  parameter: string;
  value: unknown;
  title: string;
  document: string | null;
  clause: string | null;
  verified: boolean;
  note: string | null;
}

/**
 * A profile's rulesYaml column holds just the rules array (YAML or JSON —
 * js-yaml's load() parses both, since JSON is a valid YAML subset), not
 * the whole Profile envelope. id/name/description/extends/abstract live
 * as their own StandardsProfile columns instead.
 */
export function parseRulesText(text: string): StandardsRule[] {
  const trimmed = text.trim();
  if (!trimmed) return [];

  const parsed = yaml.load(trimmed);
  if (!Array.isArray(parsed)) {
    throw new Error("Rules must be a YAML/JSON list");
  }

  return parsed.map((raw, index) => {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      throw new Error(`Rule ${index + 1} must be an object`);
    }
    const r = raw as Record<string, unknown>;
    if (typeof r.id !== "string" || !r.id) {
      throw new Error(`Rule ${index + 1} is missing "id"`);
    }
    if (typeof r.parameter !== "string" || !r.parameter) {
      throw new Error(`Rule "${r.id}" is missing "parameter"`);
    }
    if (!("value" in r)) {
      throw new Error(`Rule "${r.id}" is missing "value"`);
    }
    if (typeof r.title !== "string" || !r.title) {
      throw new Error(`Rule "${r.id}" is missing "title"`);
    }

    return {
      id: r.id,
      parameter: r.parameter,
      value: r.value,
      title: r.title,
      document: typeof r.document === "string" ? r.document : null,
      clause: typeof r.clause === "string" ? r.clause : null,
      verified: r.verified === true,
      note: typeof r.note === "string" ? r.note : null,
    };
  });
}

/**
 * Best-effort summary for list views — never throws, so one profile with
 * malformed rulesYaml can't break the whole /api/standards listing.
 */
export function summarizeRules(text: string): { ruleCount: number; rulesValid: boolean } {
  try {
    return { ruleCount: parseRulesText(text).length, rulesValid: true };
  } catch {
    return { ruleCount: 0, rulesValid: false };
  }
}

export interface ProfileRef {
  id: string;
  slug: string;
  name: string;
}

export interface EffectiveRule extends StandardsRule {
  /** The profile in the extends chain that this rule (as applied) comes from. */
  source: ProfileRef;
  /** Set when this rule replaced a same-`parameter` rule from a base profile. */
  overrides: ProfileRef | null;
}

interface ChainProfile extends ProfileRef {
  extendsSlug: string | null;
  rulesYaml: string;
}

/**
 * Resolves what the Siris Engineering Reviewer actually applies for a
 * profile: its extends chain merged root → leaf, keyed by `parameter`, so a
 * child rule replaces a base rule with the same parameter (keeping the base
 * rule's position, like the Reviewer's own dict merge). Read-only display
 * helper — the external API still returns each profile's own rules and
 * leaves merging to the Reviewer.
 */
export function resolveEffectiveRules(
  slug: string,
  bySlug: Map<string, ChainProfile>,
): { rules: EffectiveRule[]; ancestors: ProfileRef[]; missingParent: string | null; warnings: string[] } {
  const chain: ChainProfile[] = [];
  const seen = new Set<string>();
  const warnings: string[] = [];
  let missingParent: string | null = null;

  let cur = bySlug.get(slug);
  while (cur) {
    if (seen.has(cur.slug)) {
      warnings.push(`Circular "extends" involving '${cur.slug}'`);
      break;
    }
    seen.add(cur.slug);
    chain.unshift(cur);
    if (!cur.extendsSlug) break;
    const parent = bySlug.get(cur.extendsSlug);
    if (!parent) missingParent = cur.extendsSlug;
    cur = parent;
  }

  const merged = new Map<string, EffectiveRule>();
  for (const profile of chain) {
    let rules: StandardsRule[] = [];
    try {
      rules = parseRulesText(profile.rulesYaml);
    } catch (err) {
      warnings.push(`Rules for '${profile.slug}' are invalid: ${(err as Error).message}`);
    }
    const source = { id: profile.id, slug: profile.slug, name: profile.name };
    for (const rule of rules) {
      const previous = merged.get(rule.parameter);
      merged.set(rule.parameter, { ...rule, source, overrides: previous ? previous.source : null });
    }
  }

  return {
    rules: [...merged.values()],
    ancestors: chain.slice(0, -1).map(({ id, slug: s, name }) => ({ id, slug: s, name })),
    missingParent,
    warnings,
  };
}
