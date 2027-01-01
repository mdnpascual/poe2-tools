/**
 * Compiles affix-rules.json and evaluates parsed items against it.
 * Pure functions only — no Electron imports, so this can be tested with plain node.
 */
import { Defence, ItemModifier, ParsedItem, normalizeStat } from "./item-parser";

type AffixEntry = string | { text: string; maxTier?: number };
type MinPoints = Record<string, number>;

/** Makes affixes worth more than the usual 1 point. They must still be listed for the item type to count. */
export interface ScoringRule {
  /** Applies to every item class when omitted */
  itemClasses?: string[];
  affixes: string[];
  /** Worst tier that gets these points. When omitted, every matching modifier does, even without a tier. */
  maxTier?: number;
  points: number;
}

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
  defaults: {
    maxTier: number;
    minPoints: MinPoints;
    /** Points needed when the item has exactly one prefix or suffix. Applies to every class, and never raises the minimum. */
    singleAffixMinPoints?: MinPoints;
  };
  minPointsByClass?: Record<string, MinPoints>;
  scoring?: ScoringRule[];
  groups: Record<string, AffixEntry[]>;
  rules: AffixRule[];
}

interface CompiledAffix {
  /** Normalised rule text */
  stat: string;
  pattern: RegExp;
  maxTier: number;
  scoring: ScoringRule[];
}

interface CompiledRule {
  itemClass: string;
  base?: string;
  defences?: string[];
  affixes: CompiledAffix[];
}

export interface CompiledRules {
  minPoints: MinPoints;
  singleAffixMinPoints: MinPoints;
  minPointsByClass: Record<string, MinPoints>;
  byClass: Map<string, CompiledRule[]>;
}

export type Verdict = "match" | "tier too low" | "not listed" | "ignored";

export interface EvaluatedModifier extends ItemModifier {
  verdict: Verdict;
  /** 0 unless the verdict is "match" */
  points: number;
}

export interface Evaluation {
  modifiers: EvaluatedModifier[];
  /** Total points of all matching modifiers */
  score: number;
  /** Points needed for an alarm, null when this rarity never alarms */
  required: number | null;
  alarm: boolean;
}

export function compileRules(file: AffixRulesFile): CompiledRules {
  const byClass = new Map<string, CompiledRule[]>();
  const scoring = file.scoring ?? [];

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
      affixes: entries.map((entry) => compileAffix(entry, file.defaults.maxTier, rule.itemClass, scoring)),
    };
    byClass.set(rule.itemClass, [...(byClass.get(rule.itemClass) ?? []), compiled]);
  }

  checkScoring(scoring, byClass);

  return {
    minPoints: file.defaults.minPoints,
    singleAffixMinPoints: file.defaults.singleAffixMinPoints ?? {},
    minPointsByClass: file.minPointsByClass ?? {},
    byClass,
  };
}

/** A scoring entry that no item list contains would silently do nothing, so treat it as a typo. */
function checkScoring(scoring: ScoringRule[], byClass: Map<string, CompiledRule[]>) {
  const allAffixes = [...byClass.values()].flat().flatMap((r) => r.affixes);
  for (const rule of scoring) {
    for (const text of rule.affixes) {
      const stat = normalizeStat(text);
      for (const itemClass of rule.itemClasses ?? [null]) {
        const affixes = itemClass === null ? allAffixes : (byClass.get(itemClass) ?? []).flatMap((r) => r.affixes);
        if (!affixes.some((a) => a.stat === stat)) {
          throw new Error(`affix-rules.json: scoring for "${text}" matches no affix listed for ${itemClass ?? "any item class"}`);
        }
      }
    }
  }
}

function compileAffix(
  entry: AffixEntry, defaultMaxTier: number, itemClass: string, scoring: ScoringRule[],
): CompiledAffix {
  const { text, maxTier = defaultMaxTier } = typeof entry === "string" ? { text: entry } : entry;
  const stat = normalizeStat(text);
  // {any} is zero or more whole words, so the spaces around it belong to the wildcard
  const source = stat
    .split(/( ?\{any\} ?)/)
    .map((part) => {
      if (!part.includes("{any}")) return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return part.startsWith(" ") && !part.endsWith(" ") ? "(?: \\S+)*" : `${part.startsWith(" ") ? " " : ""}(?:\\S+ )*`;
    })
    .join("");
  return {
    stat,
    pattern: new RegExp(`^${source}$`),
    maxTier,
    scoring: scoring.filter((s) =>
      (!s.itemClasses || s.itemClasses.includes(itemClass)) && s.affixes.some((a) => normalizeStat(a) === stat)),
  };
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

/** null when this rarity never alarms */
function requiredPoints(item: ParsedItem, compiled: CompiledRules): number | null {
  const minPoints = compiled.minPointsByClass[item.itemClass] ?? compiled.minPoints;
  const required = minPoints[item.rarity] ?? null;
  if (required === null || item.modifiers.filter((m) => m.isAffix).length !== 1) return required;
  return Math.min(required, compiled.singleAffixMinPoints[item.rarity] ?? required);
}

export function evaluateItem(item: ParsedItem, compiled: CompiledRules): Evaluation {
  const required = requiredPoints(item, compiled);
  const affixes = selectAffixes(item, compiled);

  const modifiers = item.modifiers.map((mod) => ({
    ...mod,
    ...(required === null || !mod.isAffix ? { verdict: "ignored" as const, points: 0 } : judge(mod, affixes)),
  }));
  // Counted per modifier, so a hybrid with several stat lines scores once
  const score = modifiers.reduce((sum, m) => sum + m.points, 0);

  return { modifiers, score, required, alarm: required !== null && score >= required };
}

function judge(mod: ItemModifier, affixes: CompiledAffix[]): { verdict: Verdict; points: number } {
  const stats = mod.lines.map(normalizeStat);
  const listed = affixes.filter((a) => stats.some((s) => a.pattern.test(s)));
  if (listed.length === 0) return { verdict: "not listed", points: 0 };
  // Essence modifiers have no tier and always count
  const { tier } = mod;
  const matching = listed.filter((a) => tier === null || tier <= a.maxTier);
  if (matching.length === 0) return { verdict: "tier too low", points: 0 };
  return { verdict: "match", points: Math.max(...matching.map((a) => pointsFor(a, tier))) };
}

function pointsFor(affix: CompiledAffix, tier: number | null): number {
  const applicable = affix.scoring.filter((s) => s.maxTier === undefined || (tier !== null && tier <= s.maxTier));
  return Math.max(1, ...applicable.map((s) => s.points));
}
