import { useState, useEffect, useLayoutEffect, useRef } from "react";
import "./hud.css";

const alarmSound = new Audio(new URL("../assets/noot.mp3", import.meta.url).href);

interface ScannerOverlay {
  x: number;
  y: number;
  affixes: { tier: number | null; lines: string[] }[];
}

declare global {
  interface Window {
    api: {
      onBuffUpdate: (cb: (data: any) => void) => void;
      onMacroProgress: (
        cb: (data: { current: number; total: number } | null) => void
      ) => void;
      onPickMode: (cb: (active: boolean, cursorPos?: { x: number; y: number }) => void) => void;
    };
  }
}

export function HudApp() {
  const [buffState, setBuffState] = useState<string>("idle");
  const [macro, setMacro] = useState<{ current: number; total: number; message?: string } | null>(
    null
  );
  const [pickMode, setPickMode] = useState(false);
  const [hintPos, setHintPos] = useState<{ x: number; y: number } | null>(null);
  const [buffOverlayTop, setBuffOverlayTop] = useState<number>(16);
  const [hideOverlay, setHideOverlay] = useState(false);
  const [scannerActive, setScannerActive] = useState(false);
  const [scannerOverlay, setScannerOverlay] = useState<ScannerOverlay | null>(null);

  useEffect(() => {
    window.api.onBuffUpdate((data) => {
      if (!data) {
        setBuffState("idle");
      } else if (Array.isArray(data)) {
        // Derive overall state from array of buff states
        if (data.some((b: any) => b.state === "alarming")) {
          setBuffState("alarming");
        } else if (data.some((b: any) => b.state === "active")) {
          setBuffState("monitoring");
        } else {
          setBuffState("monitoring"); // tracker is running but buffs are idle
        }
      } else if (data.state) {
        setBuffState(data.state);
      }
    });
    window.api.onMacroProgress((data) => setMacro(data));
    window.api.onPickMode((active, cursorPos) => {
      setPickMode(active);
      setHintPos(active && cursorPos ? cursorPos : null);
    });
    (window.api as any).onBuffConfigSync((data: { captureRegion: any; hideOverlay: boolean; scaleFactor: number }) => {
      setHideOverlay(data.hideOverlay);
      if (data.captureRegion && data.scaleFactor) {
        const top = Math.round((data.captureRegion.y + data.captureRegion.height) / data.scaleFactor) + 8;
        setBuffOverlayTop(top);
      }
    });
    (window.api as any).onScannerState((state: { active: boolean }) => setScannerActive(state.active));
    (window.api as any).onScannerOverlay((data: ScannerOverlay | null) => setScannerOverlay(data));
    (window.api as any).onScannerSound((volume: number) => {
      alarmSound.volume = volume;
      alarmSound.currentTime = 0;
      alarmSound.play().catch((e) => console.error("Alarm sound failed:", e));
    });
  }, []);

  return (
    <div className="hud">
      {/* Pick mode hint */}
      {pickMode && (
        <div
          className="hud__pick-hint"
          style={hintPos ? { top: hintPos.y + 20, left: hintPos.x, transform: "translateX(-50%)" } : undefined}
        >
          Scroll wheel to set position · Right-click to cancel
        </div>
      )}

      {/* Buff alarm indicator - positioned below capture region */}
      <div className="hud__top-left" style={{ top: buffOverlayTop }}>
        {!hideOverlay && (
          <div className={`buff-indicator buff-indicator--${buffState}`}>
            <svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor">
              <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z" />
            </svg>
          </div>
        )}
        {scannerActive && <div className="scan-badge">SCAN</div>}
      </div>

      {scannerOverlay && <AffixList {...scannerOverlay} />}

      {/* Macro progress - bottom right */}
      {macro && (
        <div className="hud__bottom-right">
          <div className="macro-progress">
            <span className="macro-progress__text">
              {macro.message || `${macro.current}/${macro.total}`}
            </span>
            <div className="macro-progress__bar">
              <div
                className="macro-progress__fill"
                style={{
                  width: `${(macro.current / macro.total) * 100}%`,
                }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const CURSOR_GAP = 20;
const EDGE_GAP = 8;

/** Matching affixes, next to the cursor but always fully on screen. */
function AffixList({ x, y, affixes }: ScannerOverlay) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });

  useLayoutEffect(() => {
    const { offsetWidth, offsetHeight } = ref.current!;
    // Prefer below-right of the cursor, flip to the other side when that doesn't fit
    const place = (cursor: number, size: number, screen: number) => {
      const after = cursor + CURSOR_GAP;
      const start = after + size + EDGE_GAP <= screen ? after : cursor - CURSOR_GAP - size;
      return Math.max(EDGE_GAP, start);
    };
    setPos({
      left: place(x, offsetWidth, window.innerWidth),
      top: place(y, offsetHeight, window.innerHeight),
    });
  }, [x, y, affixes]);

  return (
    <div ref={ref} className="affix-list" style={pos}>
      {affixes.map((affix, i) => (
        <div key={i} className="affix-list__row">
          <span className="affix-list__tier">T{affix.tier ?? "–"}</span>
          <span>{affix.lines.map((line, j) => <div key={j}>{line}</div>)}</span>
        </div>
      ))}
    </div>
  );
}
