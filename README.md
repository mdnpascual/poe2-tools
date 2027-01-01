# PoE2-Tools

A collection of automation and utility tools for Path of Exile 2. Built with Electron, React, and TypeScript.

**Hotkeys:**
- `Ctrl+F12` — Toggle settings window
- `Ctrl+F10` — Run waystone macro
- `F9` — Toggle affix scanner
- `F8` — Toggle buff tracker
- `F7` — Price check reward panel
- `F6` — Stash shift-insert

---

## Waystone Macro

Automatically applies currency to waystones in your stash based on their affix count. Set up currency rules (e.g., Alchemy on normals, Exalted on rares) and orb positions, then run the macro to upgrade an entire tab of waystones in one go.

- Detects stash tab type (normal, quad, map)
- Reads affix count via search bar filters
- Applies the correct orb to each waystone sequentially
- Supports "Exalt (5 mod)" mode that skips corruption
- Cancellable with Escape

https://github.com/user-attachments/assets/4a7fda29-a10b-4942-a2d1-c981928edad7

---

## Sorter

### Waystone Sorter

Sorts waystones in your stash tab by a chosen stat. Scans all waystones using search bar regex filters, then withdraws them in sorted order (column-down traversal).

**Sort modes:**
- Pack Size (45→20%)
- Rarity (64→30%)
- Monster Rarity (65→35%)
- Drop Chance (150→110%)

Works on normal (12×12), quad (24×24), and map (12×8) stash tabs. Pauses between batches so you can deposit into your inventory.

https://github.com/user-attachments/assets/a57f6cef-dfb5-4a54-bf0c-8a69cf71d799

### Stash Shift-Insert

Inserts a waystone at a specific sorted position by shifting all items below it down by one slot. Hold a waystone on your cursor, hover over the target slot, and press F6. The tool finds the next empty slot and executes a swap chain to shift everything down.

https://github.com/user-attachments/assets/8eed2570-5e5c-48e4-ab6a-a0a401478508

---

## Scanner

Plays a sound and lists the matching affixes when you hover an item with enough good modifiers. Press F9 to turn it on, then sweep the mouse over your stash.

- Copies the hovered item once each time the mouse stops on something new, and only while PoE2 is focused
- Scores desirable affixes at Tier 2 or better, 1 point each: magic items need 2 points (1 if they only have one affix, not counting implicits), rare items need 3 (jewels need 1 and 2)
- Key affixes score 2 points at Tier 1: skill levels, maximum life, physical damage/attack speed/critical chance on martial weapons, spell damage/cast speed/additional projectiles on wands and staves (additional projectiles count at Tier 1 only), and armour applying to elemental damage. Movement speed on boots scores 2 at Tier 1 or 2
- The Scanner tab shows every modifier of the last item and why it did or didn't count
- Turns itself off when another macro starts
- The affix lists and scoring live in `src/main/scanner/affix-rules.json`

Scanning replaces whatever is on your clipboard. English game client only.

//TODO: ADD VIDEO EXPLAINING THE FEATURE

---

## Buff Alarm

Monitors active buffs on screen using template matching. When a tracked buff expires (icon disappears), plays an alarm sound. Useful for maintaining uptime on important auras or flasks.

- Capture screen to define buff icon regions
- Supports multiple tracked buffs with individual alarm sounds
- Configurable alarm cadence
- Optional HUD overlay showing buff status
- Timer OCR for buff duration remaining

https://github.com/user-attachments/assets/32ab551d-00f4-423a-8204-2e7215275a6f

---

## Verisium (Price Checker)

Two-part price checking system for Verisium reward panels:

### Reward Panel OCR (F7)

Captures the Verisium reward panel, detects individual reward rows, removes rune icons, OCRs the text, and fuzzy-matches against the poe2scout price database. Displays prices in a click-through overlay next to the panel.

### Trade API Gem Prices

Fetches live prices for all Verisium skill and support gems from the official PoE2 trade API using your POESESSID. Prices are cached for 24 hours. When F7 detects a "Skill:" or "Support:" line, it shows the trade API price instead of the poe2scout estimate.

- Paste your POESESSID in the Verisium tab
- Automatic rate limiting (respects API throttle headers)
- Invalid/expired session detection (textbox turns red)

//TODO: ADD VIDEO EXPLAINING THE FEATURE

---

## Building

```bash
npm install
npm run dev          # Run in development mode
npm run build        # Compile TypeScript + bundle renderer
npm run release:local  # Full local build (portable .exe)
```

## Releasing

```bash
npm version patch    # Bump version, commit, tag, push → triggers GitHub build
npm version minor
npm version major
```

GitHub Actions builds the Windows portable and installer executables automatically on version tags.
