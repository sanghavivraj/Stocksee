/**
 * NSE's end-of-day files for the Order flow board: delivery (shares taken home vs bought and sold the same day) and
 * the bulk / block deal lists (big trades with the names NSE publishes). NSE puts these out after the market closes,
 * so during the day the newest file is the last full trading day's, and the board says which day it is.
 * When NSE cannot be reached, the answer is null / empty and the board says "unavailable". Nothing is guessed.
 */
const { istDate } = require('../lib/time');
const { parseDelivery, parseDeals } = require('../analytics/nseDaily');

const BASE = 'https://nsearchives.nseindia.com';
const FETCH_TIMEOUT_MS = 15 * 1000;
const OK_TTL_MS = 30 * 60 * 1000;
const FAIL_TTL_MS = 5 * 60 * 1000;
const LOOK_BACK_DAYS = 8; // weekends and holidays: walk back to the last day that has a file
const HEADERS = { 'User-Agent': 'Mozilla/5.0 (compatible; StockSee)', Accept: 'text/csv,*/*' };

let delivery = null; // { at, ttl, data }
let deals = null;

async function getText(url) {
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) return null;
  return res.text();
}

const fileDate = (iso) => `${iso.slice(8, 10)}${iso.slice(5, 7)}${iso.slice(0, 4)}`; // 2026-12-04 → 04122026

/** The newest delivery file, walking back from today (India time). */
async function fetchDelivery(now) {
  for (let back = 0; back < LOOK_BACK_DAYS; back += 1) {
    const day = istDate(new Date(now - back * 24 * 3600 * 1000));
    const dow = new Date(`${day}T12:00:00Z`).getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const text = await getText(`${BASE}/products/content/sec_bhavdata_full_${fileDate(day)}.csv`).catch(() => null);
    const parsed = text && parseDelivery(text);
    if (parsed) return parsed;
  }
  return null;
}

async function getDelivery({ now = Date.now() } = {}) {
  if (delivery && now - delivery.at < delivery.ttl) return delivery.data;
  const data = await fetchDelivery(now).catch(() => null);
  delivery = { at: now, ttl: data ? OK_TTL_MS : FAIL_TTL_MS, data: data || delivery?.data || null };
  return delivery.data;
}

/** The latest bulk and block deal lists together (NSE keeps only the last trading day in these files). */
async function getDeals({ now = Date.now() } = {}) {
  if (deals && now - deals.at < deals.ttl) return deals.data;
  const [bulk, block] = await Promise.all([
    getText(`${BASE}/content/equities/bulk.csv`).catch(() => null),
    getText(`${BASE}/content/equities/block.csv`).catch(() => null),
  ]);
  const ok = bulk !== null && block !== null;
  const list = [...parseDeals(bulk, 'bulk'), ...parseDeals(block, 'block')];
  const data = ok ? { date: list.map((d) => d.date).sort().pop() || null, list } : deals?.data || null;
  deals = { at: now, ttl: ok ? OK_TTL_MS : FAIL_TTL_MS, data };
  return data;
}

function clearCache() { delivery = null; deals = null; }

module.exports = { getDelivery, getDeals, clearCache };
