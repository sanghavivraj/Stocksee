const yahooFinance = require('yahoo-finance2').default;
const snapshotService = require('./marketSnapshotService');
const universeService = require('./universeService');
const marketDataService = require('./marketDataService');
const { fetchYahooJson } = require('../lib/yahooHttp');
const { mapLimit } = require('../lib/async');
const { MarketDataUnavailableError } = require('../lib/errors');
const { pickCandidates, analyseStock, sectorsOf, thin } = require('../analytics/orderFlow');
const nseDaily = require('./nseDailyService');
const { dealsOf } = require('../analytics/nseDaily');

/**
 * The Order Flow board for Tip Check: every stock of the live Nifty 500 list, its path through today, and a close
 * look at the strongest movers on each side. Real data only: a stock whose data cannot be fetched is simply left
 * out, and the whole board answers "unavailable" when the market list itself cannot be read.
 *
 * Building it takes 10-15 seconds (hundreds of price requests), so one copy is shared by everybody:
 * 1 minute while the market is open, 15 minutes when it is closed. An older copy is served while a new one builds.
 * Between builds, live prices for every stock come from getLive(), shared and refreshed every 5 seconds.
 */
const PER_SIDE = 45;
const SPARK_CHUNK = 20;
const OPEN_TTL_MS = 60 * 1000; // the checks are worked out again every minute while the market is open
const LIVE_OPEN_MS = 5 * 1000; // live prices: every 5 seconds while the market is open
const LIVE_CLOSED_MS = 60 * 1000;
const QUOTE_CHUNK = 80;
const CLOSED_TTL_MS = 15 * 60 * 1000;
const SOURCE = 'Yahoo Finance (may be delayed)';
const NSE_SOURCE = 'NSE end-of-day files: delivery (sec_bhavdata_full) and bulk / block deals';
const HOSTS = ['query1', 'query2'];

let cached = null; // { at, ttl, data }
let inflight = null;

/** True on a weekday between 9:15 and 15:30 India time. Exchange holidays are not known, so a holiday counts as open (the prices just do not change). */
function marketOpen(now = new Date()) {
  const ist = new Date(now.getTime() + 5.5 * 3600 * 1000);
  const day = ist.getUTCDay();
  const minutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return day >= 1 && day <= 5 && minutes >= 9 * 60 + 15 && minutes <= 15 * 60 + 30;
}

async function yahoo(path) {
  for (const host of HOSTS) {
    const json = await fetchYahooJson(`https://${host}.finance.yahoo.com${path}`, { timeoutMs: 8000 }).catch(() => null);
    if (json) return json;
  }
  return null;
}

/** Today's path of every stock as % from yesterday's close, 20 stocks per request. */
async function fetchPaths(symbols) {
  const chunks = [];
  for (let i = 0; i < symbols.length; i += SPARK_CHUNK) chunks.push(symbols.slice(i, i + SPARK_CHUNK));
  const out = {};
  await mapLimit(chunks, 3, async (part) => {
    const json = await yahoo(`/v8/finance/spark?symbols=${part.map(encodeURIComponent).join(',')}&range=1d&interval=5m`);
    part.forEach((s) => {
      const x = json?.[s];
      const prev = x?.chartPreviousClose ?? x?.previousClose;
      const closes = (x?.close || []).filter((v) => Number.isFinite(v));
      if (prev > 0 && closes.length >= 3) out[s] = thin(closes.map((v) => Math.round(((v - prev) / prev) * 10000) / 100));
    });
  });
  return out;
}

/** Today's 5-minute candles with open, high, low, close and volume. */
async function fetchBars(symbol) {
  const json = await yahoo(`/v8/finance/chart/${encodeURIComponent(symbol)}?interval=5m&range=1d`);
  const r = json?.chart?.result?.[0];
  const q = r?.indicators?.quote?.[0];
  if (!r || !q || !Array.isArray(r.timestamp)) return null;
  const bars = r.timestamp
    .map((t, i) => [t, q.open[i], q.high[i], q.low[i], q.close[i], q.volume[i]])
    .filter((b) => b.slice(1).every((v) => Number.isFinite(v)));
  return { prevClose: r.meta?.chartPreviousClose ?? r.meta?.previousClose ?? null, bars };
}

async function build() {
  const snapshot = await snapshotService.getSnapshot();
  const rows = (snapshot?.rows || []).filter((r) => r && r.price > 0 && Number.isFinite(r.changePercent));
  if (rows.length < 50) throw new MarketDataUnavailableError('The market list is unavailable right now');

  const candidates = pickCandidates(rows, PER_SIDE);
  const [paths, checked, delivery, deals] = await Promise.all([
    fetchPaths(rows.map((r) => r.symbol)),
    mapLimit(candidates, 4, async (row) => {
      const [intraday, history] = await Promise.all([
        fetchBars(row.symbol),
        marketDataService.getHistory(row.symbol, '1y').catch(() => null),
      ]);
      return analyseStock(row, intraday, history?.candles);
    }),
    nseDaily.getDelivery().catch(() => null),
    nseDaily.getDeals().catch(() => null),
  ]);
  const picks = checked.filter(Boolean).map((p) => withNse(p, delivery, deals));
  const asOf = rows.map((r) => r.asOf).filter(Boolean).sort().pop() || null;
  return {
    asOf,
    builtAt: new Date().toISOString(),
    marketOpen: marketOpen(),
    source: SOURCE,
    counts: {
      stocks: rows.length,
      up: rows.filter((r) => r.changePercent > 0).length,
      down: rows.filter((r) => r.changePercent < 0).length,
      checked: picks.length,
    },
    sectors: sectorsOf(rows),
    stocks: rows.map((r) => [r.symbol, r.changePercent, r.industry || 'Other']),
    paths,
    picks,
    nse: {
      source: NSE_SOURCE,
      deliveryDate: delivery?.date || null,
      typical: delivery?.typical ?? null,
      dealsDate: deals ? deals.date : null,
      dealsAvailable: Boolean(deals),
    },
  };
}

/**
 * Adds NSE's own facts to a checked stock: how many shares were taken home (delivery) on NSE's latest day, and the
 * big deals NSE lists for it, with names. null means NSE's file could not be read (shown as "unavailable").
 */
function withNse(p, delivery, deals) {
  const code = p.symbol.replace(/\.(NS|BO)$/, '');
  const d = delivery?.stocks?.[code];
  return {
    ...p,
    kept: d ? { pct: d.pct, kept: d.kept, traded: d.traded, date: delivery.date } : null,
    deals: deals ? dealsOf(code, deals.list) : null,
  };
}

/** The board, from the shared copy when it is fresh enough. */
async function getOrderFlow({ now = Date.now() } = {}) {
  if (cached && now - cached.at < cached.ttl) return cached.data;
  if (!inflight) {
    inflight = build()
      .then((data) => { cached = { at: Date.now(), ttl: data.marketOpen ? OPEN_TTL_MS : CLOSED_TTL_MS, data }; return data; })
      .finally(() => { inflight = null; });
  }
  if (cached) { inflight.catch(() => {}); return cached.data; } // an older copy now, the new one next time
  return inflight;
}

let live = null; // { at, ttl, data }
let liveInflight = null;

/** Latest price and change from Yahoo's batch quote (80 stocks a request). Yahoo sometimes refuses it ("Too Many Requests"). */
async function quotesFromBatch(symbols) {
  const chunks = [];
  for (let i = 0; i < symbols.length; i += QUOTE_CHUNK) chunks.push(symbols.slice(i, i + QUOTE_CHUNK));
  const batches = await mapLimit(chunks, 3, (chunk) => yahooFinance.quote(chunk, {}, { validateResult: false }), []);
  return batches.flat().filter((q) => q?.symbol && q.regularMarketPrice > 0 && Number.isFinite(q.regularMarketChangePercent))
    .map((q) => ({ symbol: q.symbol, price: q.regularMarketPrice, change: q.regularMarketChangePercent, time: q.regularMarketTime ? new Date(q.regularMarketTime).getTime() : 0 }));
}

/** The same from Yahoo's spark data (20 stocks a request): the latest price against yesterday's close. */
async function quotesFromSpark(symbols) {
  const chunks = [];
  for (let i = 0; i < symbols.length; i += SPARK_CHUNK) chunks.push(symbols.slice(i, i + SPARK_CHUNK));
  const out = [];
  await mapLimit(chunks, 5, async (part) => {
    const json = await yahoo(`/v8/finance/spark?symbols=${part.map(encodeURIComponent).join(',')}&range=1d&interval=1d`);
    part.forEach((symbol) => {
      const x = json?.[symbol];
      const prev = x?.chartPreviousClose ?? x?.previousClose;
      const closes = (x?.close || []).filter((v) => Number.isFinite(v));
      const price = closes[closes.length - 1];
      const times = x?.timestamp || [];
      if (prev > 0 && price > 0) out.push({ symbol, price, change: ((price - prev) / prev) * 100, time: (times[times.length - 1] || 0) * 1000 });
    });
  });
  return out;
}

/** Latest price and change of every stock in the list. Tries the batch quote first, then the spark data. */
async function buildLive() {
  const universe = await universeService.getUniverse();
  const symbols = universe.entries.map((e) => e.symbol);
  let rows = await quotesFromBatch(symbols).catch(() => []);
  if (rows.length < symbols.length * 0.5) rows = await quotesFromSpark(symbols);
  if (rows.length < symbols.length * 0.5) throw new MarketDataUnavailableError('Live prices are unavailable right now');
  const asOf = Math.max(0, ...rows.map((r) => r.time || 0));
  return {
    at: new Date().toISOString(),
    asOf: asOf ? new Date(asOf).toISOString() : null,
    marketOpen: marketOpen(),
    quotes: rows.map((r) => [r.symbol, Math.round(r.price * 100) / 100, Math.round(r.change * 100) / 100]),
  };
}

async function getLive() {
  if (live && Date.now() - live.at < live.ttl) return live.data;
  if (!liveInflight) {
    liveInflight = buildLive()
      .then((data) => { live = { at: Date.now(), ttl: data.marketOpen ? LIVE_OPEN_MS : LIVE_CLOSED_MS, data }; return data; })
      .catch((err) => { if (live) return live.data; throw err; }) // Yahoo said no this time: the last real prices beat nothing
      .finally(() => { liveInflight = null; });
  }
  return liveInflight;
}

/**
 * The board's shared copy, without waiting: for the AI, which must answer fast. When there is no copy yet, a build is
 * started in the background for next time and null is returned (the answer then simply has no order flow part).
 */
function peek() {
  if (cached) return cached.data;
  if (!inflight && process.env.NODE_ENV !== 'test') getOrderFlow().catch(() => {}); // tests never start the heavy build
  return null;
}

function clearCache() { cached = null; inflight = null; live = null; liveInflight = null; nseDaily.clearCache(); }

module.exports = { withNse, peek, getOrderFlow, getLive, clearCache, marketOpen, fetchPaths, fetchBars };
