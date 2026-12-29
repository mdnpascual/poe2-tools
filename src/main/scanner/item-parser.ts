/**
 * Parses the text PoE2 puts on the clipboard for Ctrl+C.
 * Pure functions only — no Electron imports, so this can be tested with plain node.
 */

export type Defence = "Armour" | "Evasion" | "Energy Shield";

export interface ItemModifier {
  /** Header text, e.g. "Desecrated Prefix Modifier" */
  kind: string;
  name: string | null;
  /** null when the header has no tier (essence modifiers, implicits) */
  tier: number | null;
  lines: string[];
  /** True for prefixes and suffixes, including crafted, fractured and desecrated ones */
  isAffix: boolean;
}

export interface ParsedItem {
  itemClass: string;
  rarity: string;
  baseLine: string;
  defences: Defence[];
  modifiers: ItemModifier[];
}

const SEPARATOR = "--------";
const CANNOT_USE = "You cannot use this item. Its stats will be ignored";
const HEADER = /^\{ ([^"]*?)(?: "([^"]*)")?(?: \(Tier: (\d+)\))?(?: \(Rank: \d+\))?(?: \u2014 .*)? \}$/;
const AFFIX_KIND = /(Prefix|Suffix) Modifier$/;

// "Runic Ward: " is deliberately absent
const DEFENCE_PROPERTIES: [string, Defence][] = [
  ["Armour: ", "Armour"],
  ["Evasion Rating: ", "Evasion"],
  ["Energy Shield: ", "Energy Shield"],
];

/** Returns null when the text is not an item. */
export function parseItem(text: string): ParsedItem | null {
  const lines = text.replace(/\r\n/g, "\n").split("\n").map((l) => l.trim());

  const valueOf = (label: string) => lines.find((l) => l.startsWith(label))?.slice(label.length).trim();
  const itemClass = valueOf("Item Class: ");
  const rarity = valueOf("Rarity: ");
  if (!itemClass || !rarity) return null;

  const defences: Defence[] = [];
  const modifiers: ItemModifier[] = [];
  let current: ItemModifier | null = null;

  for (const line of lines) {
    if (line === SEPARATOR) {
      current = null;
    } else if (line.startsWith("{ ") && line.endsWith(" }")) {
      const m = HEADER.exec(line);
      const kind = m ? m[1] : line.slice(2, -2);
      current = {
        kind,
        name: m?.[2] ?? null,
        tier: m?.[3] ? Number(m[3]) : null,
        lines: [],
        isAffix: AFFIX_KIND.test(kind),
      };
      modifiers.push(current);
    } else if (current) {
      if (line && !line.startsWith("(")) current.lines.push(line);
    } else {
      const property = DEFENCE_PROPERTIES.find(([label]) => line.startsWith(label));
      if (property && !defences.includes(property[1])) defences.push(property[1]);
    }
  }

  return { itemClass, rarity, baseLine: findBaseLine(lines), defences, modifiers };
}

/** Last line before the first separator. */
function findBaseLine(lines: string[]): string {
  const first = lines.indexOf(SEPARATOR);
  const head = lines.slice(0, first === -1 ? undefined : first).filter(Boolean);
  if (first !== -1 && head[head.length - 1] === CANNOT_USE) {
    // The warning takes the first section, pushing the name into the next one
    const second = lines.indexOf(SEPARATOR, first + 1);
    const name = lines.slice(first + 1, second === -1 ? undefined : second).filter(Boolean);
    return name[name.length - 1] ?? "";
  }
  return head[head.length - 1] ?? "";
}

const UNSCALABLE = /\s*\u2014 Unscalable Value$/i;
const TRAILING_MARKERS = /(?:\s*\([a-z][a-z ]*\))+$/i;
// A number with an optional roll range: 37(33-38), 4.4(3.81-4.4)
const ROLLED_NUMBER = /\d[\d,]*(?:\.\d+)?(?:\(\s*[+-]?[\d.,]+\s*[-\u2013\u2014]\s*[+-]?[\d.,]+\s*\))?/g;

/** Reduces a stat line (from an item or a rule) to a comparable form. */
export function normalizeStat(line: string): string {
  const stat = line
    .trim()
    .replace(UNSCALABLE, "")
    .replace(TRAILING_MARKERS, "")
    .replace(ROLLED_NUMBER, "#")
    .replace(/^[+-](?=#)/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  // Items may or may not end added damage lines with "to Attacks"
  return stat.startsWith("adds # to #") ? stat.replace(/ to attacks$/, "") : stat;
}
