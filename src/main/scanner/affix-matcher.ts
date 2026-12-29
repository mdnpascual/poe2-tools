/**
 * Compiles affix-rules.json and evaluates parsed items against it.
 * Pure functions only — no Electron imports, so this can be tested with plain node.
 */
import { Defence, ItemModifier, ParsedItem, normalizeStat } from "./item-parser";

type AffixEntry = string | { text: string; maxTier?: number };
type MinMatches = Record<string, number>;

export interface AffixRule {
  itemClass: string;
  base?: string;
  defences?: string[];
  extends?: string[];
  include?: string[];
  affixes: AffixEntry[];
  /** Kept for reference only, never matched */
  suggested?: string[];
}

export interface AffixRulesFile {
  version: number;
  defaults: { maxTier: number; minMatches: MinMatches };
  minMatchesByClass?: Record<string, MinMatches>;
  groups: Record<string, AffixEntry[]>;
  rules: AffixRule[];
}

interface CompiledAffix {
  pattern: RegExp;
  maxTier: number;
}

interface CompiledRule {
  itemClass: string;
  base?: string;
  defences?: string[];
  affixes: CompiledAffix[];
}

export interface CompiledRules {
  minMatches: MinMatches;
  minMatchesByClass: Record<string, MinMatches>;
  byClass: Map<string, CompiledRule[]>;
}

export type Verdict = "match" | "tier too low" | "not listed" | "ignored";

export interface EvaluatedModifier extends ItemModifier {
  verdict: Verdict;
}

export interface Evaluation {
  modifiers: EvaluatedModifier[];
  matchCount: number;
  /** Matches needed for an alarm, null when this rarity never alarms */
  required: number | null;
  alarm: boolean;
}

export function compileRules(file: AffixRulesFile): CompiledRules {
  const byClass = new Map<string, CompiledRule[]>();

  for (const rule of file.rules) {
    const label = [rule.itemClass, rule.base, rule.defences?.join("/")].filter(Boolean).join(" / ");
    const entries = [...rule.affixes];

    for (const group of rule.include ?? []) {
      if (!Object.hasOwn(file.groups, group)) {
        throw new Error(`affix-rules.json: "${label}" includes unknown group "${group}"`);
      }
      entries.push(...file.groups[group]);
    }
    for (const base of rule.extends ?? []) {
      const parent = file.rules.find((r) => r.itemClass === rule.itemClass && r.base === base);
      if (!parent) throw new Error(`affix-rules.json: "${label}" extends unknown base "${base}"`);
      entries.push(...parent.affixes);
    }

    const compiled: CompiledRule = {
      itemClass: rule.itemClass,
      base: rule.base,
      defences: rule.defences,
      affixes: entries.map((entry) => compileAffix(entry, file.defaults.maxTier)),
    };
    byClass.set(rule.itemClass, [...(byClass.get(rule.itemClass) ?? []), compiled]);
  }

  return {
    minMatches: file.defaults.minMatches,
    minMatchesByClass: file.minMatchesByClass ?? {},
    byClass,
  };
}

function compileAffix(entry: AffixEntry, defaultMaxTier: number): CompiledAffix {
  const { text, maxTier = defaultMaxTier } = typeof entry === "string" ? { text: entry } : entry;
  // {any} is zero or more whole words, so the spaces around it belong to the wildcard
  const source = normalizeStat(text)
    .split(/( ?\{any\} ?)/)
    .map((part) => {
      if (!part.includes("{any}")) return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return part.startsWith(" ") && !part.endsWith(" ") ? "(?: \\S+)*" : `${part.startsWith(" ") ? " " : ""}(?:\\S+ )*`;
    })
    .join("");
  return { pattern: new RegExp(`^${source}$`), maxTier };
}

/** Affixes that count for this item. Empty when no rule covers it. */
function selectAffixes(item: ParsedItem, compiled: CompiledRules): CompiledAffix[] {
  const rules = compiled.byClass.get(item.itemClass) ?? [];

  if (rules.some((r) => r.base)) {
    // Longest name first, so "Time-Lost Ruby" wins over "Ruby"
    const match = rules
      .filter((r) => r.base && item.baseLine.includes(r.base))
      .sort((a, b) => b.base!.length - a.base!.length)[0];
    return match?.affixes ?? [];
  }

  if (rules.some((r) => r.defences)) {
    const covered = rules.filter((r) => r.defences?.every((d) => item.defences.includes(d as Defence)));
    const exact = covered.find((r) => r.defences!.length === item.defences.length);
    return (exact ? [exact] : covered).flatMap((r) => r.affixes);
  }

  return rules.flatMap((r) => r.affixes);
}

export function evaluateItem(item: ParsedItem, compiled: CompiledRules): Evaluation {
  const minMatches = compiled.minMatchesByClass[item.itemClass] ?? compiled.minMatches;
  const required = minMatches[item.rarity] ?? null;
  const affixes = selectAffixes(item, compiled);

  const modifiers = item.modifiers.map((mod) => ({
    ...mod,
    verdict: required === null || !mod.isAffix ? ("ignored" as const) : judge(mod, affixes),
  }));
  // Counted per modifier, so a hybrid with several stat lines is one match
  const matchCount = modifiers.filter((m) => m.verdict === "match").length;

  return { modifiers, matchCount, required, alarm: required !== null && matchCount >= required };
}

function judge(mod: ItemModifier, affixes: CompiledAffix[]): Verdict {
  const stats = mod.lines.map(normalizeStat);
  const listed = affixes.filter((a) => stats.some((s) => a.pattern.test(s)));
  if (listed.length === 0) return "not listed";
  // Essence modifiers have no tier and always count
  const { tier } = mod;
  return tier === null || listed.some((a) => tier <= a.maxTier) ? "match" : "tier too low";
}
