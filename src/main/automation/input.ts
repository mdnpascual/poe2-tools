import koffi from "koffi";

const user32 = koffi.load("user32.dll");

const SetCursorPos = user32.func("bool SetCursorPos(int32 x, int32 y)");

/**
 * Move mouse to absolute position (physical pixels).
 */
export function mouseMove(x: number, y: number) {
  SetCursorPos(x, y);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const SendInputFn = user32.func("uint32 SendInput(uint32 nInputs, _In_ uint8 *pInputs, int32 cbSize)");
const INPUT_KEYBOARD = 1;
const KEYEVENTF_KEYUP = 0x0002;
const INPUT_SIZE = 40;
const COPY_HOLD_MS = 30;
// Left Ctrl, C
const ITEM_COPY_KEYS = [0xa2, 0x43];

function sendKeys(vks: number[], flags: number) {
  const buf = Buffer.alloc(INPUT_SIZE * vks.length);
  vks.forEach((vk, i) => {
    buf.writeUInt32LE(INPUT_KEYBOARD, i * INPUT_SIZE);
    buf.writeUInt16LE(vk, i * INPUT_SIZE + 8);
    buf.writeUInt32LE(flags, i * INPUT_SIZE + 12);
  });
  SendInputFn(vks.length, buf, INPUT_SIZE);
}

let itemCopyHeld = false;

/**
 * Press Ctrl+C, which copies the hovered item with its modifier tiers.
 */
export async function sendItemCopy(): Promise<void> {
  itemCopyHeld = true;
  try {
    sendKeys(ITEM_COPY_KEYS, 0);
    await sleep(COPY_HOLD_MS);
  } finally {
    releaseItemCopy();
  }
}

/** Release the keys of an unfinished sendItemCopy(). Does nothing if none are held. */
export function releaseItemCopy() {
  if (!itemCopyHeld) return;
  itemCopyHeld = false;
  sendKeys([...ITEM_COPY_KEYS].reverse(), KEYEVENTF_KEYUP);
}
