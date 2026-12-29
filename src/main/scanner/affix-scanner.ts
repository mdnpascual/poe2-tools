import { clipboard } from "electron";
import koffi from "koffi";
import { uIOhook, UiohookMouseEvent } from "uiohook-napi";
import { releaseItemCopy, sendItemCopy, sleep } from "../automation/input";
import { MonitorBounds } from "../windowing/monitor";
import { AffixRulesFile, compileRules, Evaluation, evaluateItem } from "./affix-matcher";
import rules from "./affix-rules.json";
import { parseItem } from "./item-parser";

const POLL_MS = 30;
/** How long the mouse must rest before a scan */
const SETTLE_MS = 80;
/** How long to wait after a click or wheel, for the game to update the item */
const SETTLE_AFTER_INPUT_MS = 150;
const COPY_TIMEOUT_MS = 150;
const COPY_POLL_MS = 10;
// Pixel distances at 2160p
const REARM_DISTANCE = 8;
const STILL_DISTANCE = 3;
const MIN_DISTANCE = 2;

const GAME_TITLE = "Path of Exile 2";
const MOUSE_LEFT = 1;
// Left/right/middle mouse, Shift, Ctrl, Alt
const BLOCKING_KEYS = [0x01, 0x02, 0x04, 0x10, 0x11, 0x12];

const user32 = koffi.load("user32.dll");
const POINT_SCAN = koffi.struct("POINT_SCAN", { x: "int32", y: "int32" });
const GetCursorPos = user32.func("bool GetCursorPos(_Out_ POINT_SCAN *lpPoint)");
const GetAsyncKeyState = user32.func("int16 GetAsyncKeyState(int32 vKey)");
const GetForegroundWindow = user32.func("intptr GetForegroundWindow()");
const GetWindowTextW = user32.func("int32 GetWindowTextW(intptr hWnd, _Out_ uint8 *lpString, int32 nMaxCount)");
const GetClipboardSequenceNumber = user32.func("uint32 GetClipboardSequenceNumber()");

interface Point {
  x: number;
  y: number;
}

export interface ScannedItem extends Evaluation {
  itemClass: string;
  rarity: string;
  baseLine: string;
}

export interface ScannerEvents {
  onActiveChange: (active: boolean) => void;
  /** A new item was scanned. `cursor` is in physical pixels. */
  onItem: (item: ScannedItem, cursor: Point) => void;
  /** Nothing is under the cursor any more, or the scanner was turned off */
  onClear: () => void;
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function getCursor(): Point {
  const pt = { x: 0, y: 0 };
  GetCursorPos(pt);
  return pt;
}

function isGameFocused(): boolean {
  const title = Buffer.alloc(512);
  const length = GetWindowTextW(GetForegroundWindow(), title, title.length / 2);
  return title.toString("utf16le", 0, length * 2) === GAME_TITLE;
}

/** Copies the hovered item each time the mouse stops on something new. */
export class AffixScanner {
  private readonly compiled = compileRules(rules as AffixRulesFile);
  private readonly unknownClasses = new Set<string>();
  private readonly rearmDistance: number;
  private readonly stillDistance: number;

  private timer: ReturnType<typeof setInterval> | null = null;
  /** Changes on every start and stop, so a scan can tell it has been overtaken */
  private session = 0;
  private scanning = false;
  private armed = false;
  private anchor: Point = { x: 0, y: 0 };
  private stillSince = 0;
  private notBefore = 0;
  private lastScanPos: Point = { x: 0, y: 0 };
  private lastText: string | null = null;

  constructor(monitor: MonitorBounds, private readonly events: ScannerEvents) {
    const scale = monitor.height / 2160;
    this.rearmDistance = Math.max(MIN_DISTANCE, REARM_DISTANCE * scale);
    this.stillDistance = Math.max(MIN_DISTANCE, STILL_DISTANCE * scale);
  }

  get isActive(): boolean {
    return this.timer !== null;
  }

  toggle() {
    if (this.isActive) this.stop();
    else this.start();
  }

  start() {
    if (this.isActive) return;
    this.session++;
    this.armed = true;
    this.anchor = this.lastScanPos = getCursor();
    this.stillSince = Date.now();
    this.notBefore = 0;
    this.lastText = null;
    uIOhook.on("mouseup", this.onMouseUp);
    uIOhook.on("wheel", this.armAfterInput);
    this.timer = setInterval(() => this.poll(), POLL_MS);
    this.events.onActiveChange(true);
  }

  stop() {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
    this.session++;
    uIOhook.off("mouseup", this.onMouseUp);
    uIOhook.off("wheel", this.armAfterInput);
    // Whatever runs next must not inherit held keys from a scan in progress
    releaseItemCopy();
    this.events.onClear();
    this.events.onActiveChange(false);
  }

  private onMouseUp = (e: UiohookMouseEvent) => {
    if (e.button === MOUSE_LEFT) this.armAfterInput();
  };

  private armAfterInput = () => {
    this.armed = true;
    this.notBefore = Date.now() + SETTLE_AFTER_INPUT_MS;
  };

  private poll() {
    const cursor = getCursor();
    const now = Date.now();

    if (distance(cursor, this.anchor) > this.stillDistance) {
      this.anchor = cursor;
      this.stillSince = now;
    }
    if (distance(cursor, this.lastScanPos) >= this.rearmDistance) this.armed = true;

    if (!this.armed || this.scanning) return;
    if (now - this.stillSince < SETTLE_MS || now < this.notBefore) return;
    // Both checks leave the scanner armed, so it scans as soon as they clear
    if (!isGameFocused()) return;
    if (BLOCKING_KEYS.some((vk) => GetAsyncKeyState(vk) & 0x8000)) return;

    this.armed = false;
    this.lastScanPos = cursor;
    this.scanning = true;
    this.scan(cursor)
      .catch((e) => console.error("[scanner] Scan failed:", e))
      .finally(() => { this.scanning = false; });
  }

  private async scan(cursor: Point) {
    const session = this.session;
    const text = await this.copyHoveredItem();
    if (session !== this.session) return;

    if (text === this.lastText) return;
    this.lastText = text;

    const item = text === null ? null : parseItem(text);
    if (!item) {
      this.events.onClear();
      return;
    }

    if (!this.compiled.byClass.has(item.itemClass) && !this.unknownClasses.has(item.itemClass)) {
      this.unknownClasses.add(item.itemClass);
      console.log(`[scanner] No affix rules for item class "${item.itemClass}"`);
    }

    const { itemClass, rarity, baseLine } = item;
    this.events.onItem({ itemClass, rarity, baseLine, ...evaluateItem(item, this.compiled) }, cursor);
  }

  /** Returns null when nothing was copied, i.e. no item is under the cursor. */
  private async copyHoveredItem(): Promise<string | null> {
    const before = GetClipboardSequenceNumber();
    await sendItemCopy();

    const deadline = Date.now() + COPY_TIMEOUT_MS;
    for (;;) {
      if (GetClipboardSequenceNumber() !== before) {
        // Empty while the game is between clearing the clipboard and filling it
        const text = clipboard.readText();
        if (text) return text;
      }
      if (Date.now() >= deadline) return null;
      await sleep(COPY_POLL_MS);
    }
  }
}
