// Tests the affix scanner's parsing and matching against the compiled output.
// Usage: npm run build:main && node --test scripts/test-affix-matcher.js
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseItem, normalizeStat } = require("../dist/main/scanner/item-parser");
const { compileRules, evaluateItem } = require("../dist/main/scanner/affix-matcher");
const rulesFile = require("../dist/main/scanner/affix-rules.json");

const rules = compileRules(rulesFile);
const evaluate = (text) => evaluateItem(parseItem(text), rules);

/** Builds item text. `mods` are [header, ...stat lines]. */
function item({ itemClass, rarity = "Rare", base = "Some Base", properties = [], extra = [], mods = [] }) {
  const name = rarity === "Rare" ? ["Some Name", base] : [base];
  return [
    `Item Class: ${itemClass}`, `Rarity: ${rarity}`, ...name,
    "--------", ...properties,
    "--------", "Item Level: 81",
    "--------", ...extra,
    "--------", ...mods.flatMap(([header, ...lines]) => [`{ ${header} }`, ...lines]),
  ].join("\r\n");
}
const prefix = (tier, ...lines) => [`Prefix Modifier "Test" (Tier: ${tier}) — Tag`, ...lines];
const suffix = (tier, ...lines) => [`Suffix Modifier "of Test" (Tier: ${tier}) — Tag`, ...lines];
const verdicts = (text) => evaluate(text).modifiers.map((m) => m.verdict);

const BODY_ARMOUR = `Item Class: Body Armours
Rarity: Rare
Vengeance Jack
Runeforged Monastic Garb
--------
Evasion Rating: 567 (augmented)
Energy Shield: 175 (augmented)
Runic Ward: 156
--------
Requires: Level 58, 51 Dex, 51 Int
--------
Sockets: S S 
--------
Item Level: 81
--------
36% increased Armour, Evasion and Energy Shield (rune)
--------
{ Prefix Modifier "Rogue's" (Tier: 2) — Evasion, Energy Shield }
+39(30-39) to Evasion Rating
+11(11-12) to maximum Energy Shield
37(33-38)% increased Evasion and Energy Shield
{ Desecrated Prefix Modifier "Spirit's" (Tier: 4) — Evasion, Energy Shield }
+88(79-94) to Evasion Rating
+28(26-29) to maximum Energy Shield
{ Prefix Modifier "Fecund" (Tier: 4) — Life }
+167(160-179) to maximum Life
{ Suffix Modifier "of the Tempest" (Tier: 4) — Elemental, Lightning, Resistance }
+30(26-30)% to Lightning Resistance
{ Suffix Modifier "of the Volcano" (Tier: 3) — Elemental, Fire, Resistance }
+35(31-35)% to Fire Resistance
{ Suffix Modifier "of the Yeti" (Tier: 5) — Elemental, Cold, Resistance }
+23(21-25)% to Cold Resistance
`;

const JEWEL = `Item Class: Jewels
Rarity: Rare
Sol Glimmer
Sapphire
--------
Item Level: 38
--------
{ Prefix Modifier "Chilling" (Tier: 1) — Damage, Elemental, Cold }
9(8-12)% increased Cold Damage
{ Prefix Modifier "Authoritative" (Tier: 1) — Damage, Minion }
Minions deal 10(8-12)% increased Damage
{ Suffix Modifier "of Osmosis" (Tier: 1) — Mana }
Recover 2(1-2)% of maximum Mana on Kill
{ Suffix Modifier "of Ignition" (Tier: 1) — Elemental, Fire, Ailment }
13(12-18)% increased Flammability Magnitude
--------
Place into an allocated Jewel Socket on the Passive Skill Tree. Right click to remove from the Socket.
`;

const TRAP = `Item Class: Traps
Rarity: Magic
Refined Trap of the Locust
--------
Physical Damage: 36-59
Critical Hit Chance: 10.00%
Attacks per Second: 1.70
--------
Requires: Level 61, 54 Dex, 64 Int
--------
Item Level: 64
--------
{ Implicit Modifier }
+1 to Trap Limit
--------
Grants Skill: Shrapnel Trap
--------
{ Suffix Modifier "of the Locust" (Tier: 4) — Life, Physical, Attack }
Leeches 6.58(6-6.9)% of Physical Damage as Life
`;

test("body armour sample: 1 match, no alarm", () => {
  const parsed = parseItem(BODY_ARMOUR);
  assert.deepEqual(parsed.defences, ["Evasion", "Energy Shield"]);
  assert.equal(parsed.baseLine, "Runeforged Monastic Garb");
  const result = evaluateItem(parsed, rules);
  assert.equal(result.matchCount, 1);
  assert.equal(result.alarm, false);
  assert.deepEqual(result.modifiers.map((m) => m.verdict), ["match", ...Array(5).fill("tier too low")]);
});

test("body armour sample with better tiers: 3 matches, alarm", () => {
  const result = evaluate(BODY_ARMOUR
    .replace('"Fecund" (Tier: 4)', '"Fecund" (Tier: 1)')
    .replace('"of the Volcano" (Tier: 3)', '"of the Volcano" (Tier: 2)'));
  assert.equal(result.matchCount, 3);
  assert.equal(result.alarm, true);
});

test("gloves need Tier 1 skill levels", () => {
  const gloves = (tier) => item({
    itemClass: "Gloves", rarity: "Magic", properties: ["Armour: 50"],
    mods: [prefix(1, "+100(90-109) to maximum Life"), suffix(tier, "+2 to Level of all Melee Skills")],
  });
  assert.equal(evaluate(gloves(1)).alarm, true);
  assert.equal(evaluate(gloves(2)).alarm, false);
  assert.deepEqual(verdicts(gloves(2)), ["match", "tier too low"]);
});

test("a three-line hybrid counts once", () => {
  const result = evaluate(item({
    itemClass: "Body Armours", rarity: "Magic", properties: ["Evasion Rating: 1", "Energy Shield: 1"],
    mods: [prefix(1, "+39 to Evasion Rating", "+11 to maximum Energy Shield", "37% increased Evasion and Energy Shield")],
  }));
  assert.equal(result.matchCount, 1);
  assert.equal(result.alarm, false);
});

test("a listed essence modifier without a tier counts", () => {
  assert.deepEqual(verdicts(item({
    itemClass: "Gloves", properties: ["Evasion Rating: 1"],
    mods: [['Suffix Modifier "of the Essence" — Attack', "16% increased Attack Speed"]],
  })), ["match"]);
});

test("jewel sample: 3 matches, alarm", () => {
  const result = evaluate(JEWEL);
  assert.equal(result.matchCount, 3);
  assert.equal(result.alarm, true);
  assert.equal(result.modifiers[3].verdict, "not listed");
});

test("minimum matches by rarity and class", () => {
  const cold = prefix(1, "9% increased Cold Damage");
  const minion = prefix(1, "Minions deal 10% increased Damage");
  const jewel = (rarity, mods) => evaluate(item({ itemClass: "Jewels", rarity, base: "Sapphire", mods })).alarm;
  assert.equal(jewel("Magic", [cold]), true);
  assert.equal(jewel("Rare", [cold]), false);
  assert.equal(jewel("Rare", [cold, minion]), true);

  const life = prefix(1, "+100 to maximum Life");
  const fire = suffix(1, "+40% to Fire Resistance");
  const chaos = suffix(1, "+20% to Chaos Resistance");
  const amulet = (rarity, mods) => evaluate(item({ itemClass: "Amulets", rarity, mods })).alarm;
  assert.equal(amulet("Magic", [life]), false);
  assert.equal(amulet("Magic", [life, fire]), true);
  assert.equal(amulet("Rare", [life, fire]), false);
  assert.equal(amulet("Rare", [life, fire, chaos]), true);
});

test("trap sample uses the Traps rule: 0 matches, no alarm", () => {
  assert.ok(rules.byClass.has("Traps"));
  const result = evaluate(TRAP);
  assert.equal(result.required, 2);
  assert.equal(result.matchCount, 0);
  assert.equal(result.alarm, false);
  assert.deepEqual(result.modifiers.map((m) => m.verdict), ["ignored", "not listed"]);
});

test("suggested-only affixes never count", () => {
  assert.ok(rulesFile.rules.find((r) => r.itemClass === "Amulets").suggested.includes("+#% to Quality of all Skills"));
  assert.deepEqual(verdicts(item({
    itemClass: "Amulets", mods: [suffix(1, "+5% to Quality of all Skills")],
  })), ["not listed"]);
});

test("implicit, enchant and rune lines never count", () => {
  const result = evaluate(item({
    itemClass: "Amulets", rarity: "Magic",
    extra: ["+40 to maximum Life (rune)", "+40% to Fire Resistance (enchant)"],
    mods: [
      ["Implicit Modifier", "+40 to maximum Life"],
      ["Corruption Enhancement — Life", "+40 to maximum Life"],
    ],
  }));
  assert.equal(result.matchCount, 0);
  assert.equal(result.alarm, false);
});

test("Diamond matches the Ruby, Emerald and Sapphire lists", () => {
  for (const base of ["Ruby", "Emerald", "Sapphire"]) {
    const { affixes } = rulesFile.rules.find((r) => r.itemClass === "Jewels" && r.base === base);
    for (const affix of affixes) {
      const line = (affix.text ?? affix).replace("{any} ", "").replace(/#/g, "5");
      assert.deepEqual(verdicts(item({ itemClass: "Jewels", base: "Diamond", mods: [prefix(1, line)] })), ["match"], line);
    }
  }
});

test('added damage matches with and without "to Attacks"', () => {
  for (const itemClass of ["Bows", "Gloves"]) {
    for (const ending of ["", " to Attacks"]) {
      assert.deepEqual(verdicts(item({
        itemClass, properties: ["Armour: 50"], mods: [prefix(1, `Adds 10(8-12) to 20(18-22) Fire Damage${ending}`)],
      })), ["match"], itemClass + ending);
    }
  }
});

test("Time-Lost Ruby uses its own rule", () => {
  const { affixes } = rulesFile.rules.find((r) => r.base === "Time-Lost Ruby");
  const ruby = rulesFile.rules.find((r) => r.base === "Ruby");
  const only = (list, other) => list.find((a) => !other.includes(a)).replace(/#/g, "5");
  const verdict = (base, line) => verdicts(item({ itemClass: "Jewels", base, mods: [prefix(1, line)] }))[0];
  assert.equal(verdict("Time-Lost Ruby", only(affixes, ruby.affixes)), "match");
  assert.equal(verdict("Time-Lost Ruby", only(ruby.affixes, affixes)), "not listed");
  assert.equal(verdict("Ruby", only(ruby.affixes, affixes)), "match");
});

test("an item with all three defences combines every rule it covers", () => {
  const all = ["Armour: 1", "Evasion Rating: 1", "Energy Shield: 1"];
  assert.deepEqual(verdicts(item({
    itemClass: "Body Armours", properties: all,
    mods: [prefix(1, "50% increased Armour"), prefix(1, "50% increased Evasion and Energy Shield")],
  })), ["match", "match"]);
});

test("Normal, Unique, unidentified and non-item text never alarm or throw", () => {
  const mods = [
    prefix(1, "+100 to maximum Life"), suffix(1, "+40% to Fire Resistance"), suffix(1, "+40% to Cold Resistance"),
  ];
  for (const rarity of ["Normal", "Unique", "Currency"]) {
    assert.equal(evaluate(item({ itemClass: "Amulets", rarity, mods })).alarm, false);
  }
  assert.equal(evaluate(item({ itemClass: "Amulets", extra: ["Unidentified"] })).alarm, false);
  assert.equal(evaluate(item({ itemClass: "Waystones", mods })).alarm, false);
  for (const text of ["", "hello", "--------", "{ }", "Item Class: Amulets"]) assert.equal(parseItem(text), null);
});

test("base line of an item the character cannot use", () => {
  const text = JEWEL.replace("Rarity: Rare\n", "Rarity: Rare\nYou cannot use this item. Its stats will be ignored\n--------\n");
  assert.equal(parseItem(text).baseLine, "Sapphire");
});

test("normalizeStat", () => {
  const cases = {
    "37(33-38)% increased Armour": "#% increased armour",
    "+4.4(3.81–4.4)% to Critical Hit Chance": "#% to critical hit chance",
    "+1,234(1,000—1,500) to Armour (fractured)": "# to armour",
    "5(-10--3)% increased X (crafted) (desecrated) — Unscalable Value": "#% increased x",
  };
  for (const [input, expected] of Object.entries(cases)) assert.equal(normalizeStat(input), expected);
});

test("matching is exact apart from {any}", () => {
  const verdict = (line) => verdicts(item({ itemClass: "Amulets", mods: [prefix(1, line)] }))[0];
  assert.equal(verdict("20% increased Spell Damage"), "match");
  assert.equal(verdict("20% increased Spell Damage per 100 maximum Mana"), "not listed");
  assert.equal(verdict("+1 to Level of all Skills"), "match");
  assert.equal(verdict("+1 to Level of all Chaos Spell Skills"), "match");
  assert.equal(verdict("+1 to Level of all SpellSkills"), "not listed");
});

test("typos in the rules file throw", () => {
  const withRule = (extra) => ({ ...rulesFile, rules: [{ itemClass: "Rings", affixes: [], ...extra }] });
  assert.throws(() => compileRules(withRule({ include: ["nope"] })), /unknown group "nope"/);
  assert.throws(() => compileRules(withRule({ extends: ["nope"] })), /unknown base "nope"/);
});
