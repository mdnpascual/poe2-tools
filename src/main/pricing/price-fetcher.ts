import https from "https";
import type { ClientRequest } from "http";

export interface PriceEntry {
  name: string;
  chaosValue: number;
  divineValue: number;
}

const BASE_URL = "https://api.poe2scout.com/poe2";
const REQUEST_TIMEOUT_MS = 15_000;
let priceCache: PriceEntry[] = [];
let refreshTimer: ReturnType<typeof setInterval> | null = null;

export function getPriceCache(): PriceEntry[] {
  return priceCache;
}

function httpGet(url: string): Promise<any> {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { "User-Agent": "PoE2-Tools/0.1.0" } }, (res) => {
      if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => { try { resolve(JSON.parse(data)); } catch (e) { reject(e); } });
    }).on("error", reject).setTimeout(REQUEST_TIMEOUT_MS, function (this: ClientRequest) {
      this.destroy(new Error(`Request timed out: ${url}`));
    });
  });
}

export interface League {
  Value: string;
  DivinePrice: number; // in exalts
  IsCurrent: boolean;
}

/** Get the current softcore league from poe2scout. Throws if it can't be determined. */
export async function fetchCurrentLeague(): Promise<League> {
  const json = await httpGet(`${BASE_URL}/Leagues`);
  const leagues: League[] = Array.isArray(json) ? json : json.value || [];
  // The hardcore variant ("HC <name>") is flagged as current too
  const league = leagues.find((l) => l.IsCurrent && !l.Value.startsWith("HC ") && l.Value !== "Hardcore");
  if (!league) throw new Error("No current league found");
  return league;
}

async function fetchItems(): Promise<PriceEntry[]> {
  const league = await fetchCurrentLeague();
  const divineInExalts = league.DivinePrice || 400;

  // Get all items (prices in exalts)
  const url = `${BASE_URL}/Leagues/${encodeURIComponent(league.Value)}/Items`;
  const itemsJson = await httpGet(url);
  const itemList: { Text: string; CurrentPrice: number }[] = Array.isArray(itemsJson) ? itemsJson : itemsJson.value || itemsJson;

  return itemList
    .filter((i) => i.CurrentPrice > 0)
    .map((i) => ({
      name: i.Text,
      chaosValue: i.CurrentPrice,
      divineValue: i.CurrentPrice / divineInExalts,
    }));
}

export async function startPriceFetcher(): Promise<void> {
  const fs = await import("fs");
  const path = await import("path");
  const { app } = await import("electron");
  const cachePath = path.default.join(app.getPath("userData"), "price-cache.json");

  // Use cached file if less than 1 hour old
  try {
    const stat = fs.default.statSync(cachePath);
    if (Date.now() - stat.mtimeMs < 60 * 60 * 1000) {
      priceCache = JSON.parse(fs.default.readFileSync(cachePath, "utf-8"));
      console.log(`[price-fetcher] Loaded ${priceCache.length} prices from cache (${Math.round((Date.now() - stat.mtimeMs) / 60000)}min old)`);
      refreshTimer = setInterval(async () => {
        try {
          priceCache = await fetchItems();
          fs.default.writeFileSync(cachePath, JSON.stringify(priceCache, null, 2));
        } catch (e) {
          console.error("[price-fetcher] Refresh failed:", e);
        }
      }, 60 * 60 * 1000);
      return;
    }
  } catch {}

  try {
    priceCache = await fetchItems();
    console.log(`[price-fetcher] Cached ${priceCache.length} item prices`);
    fs.default.writeFileSync(cachePath, JSON.stringify(priceCache, null, 2));
    console.log(`[price-fetcher] Saved to ${cachePath}`);
  } catch (e) {
    console.error("[price-fetcher] Initial fetch failed:", e);
  }
  refreshTimer = setInterval(async () => {
    try {
      priceCache = await fetchItems();
      fs.default.writeFileSync(cachePath, JSON.stringify(priceCache, null, 2));
    } catch (e) {
      console.error("[price-fetcher] Refresh failed:", e);
    }
  }, 60 * 60 * 1000);
}

export function stopPriceFetcher(): void {
  if (refreshTimer) clearInterval(refreshTimer);
}
