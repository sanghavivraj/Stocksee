/**
 * Order flow board: where buyers and sellers were stronger today, measured from 5-minute candles.
 * Facts about today only. It never says what will happen next and never says buy or sell.
 *
 * Four checks per stock (the fifth, the order book, is always "unknown": free data has no order book):
 *   1. VWAP: last price against the day's volume-weighted average price.
 *   2. Busiest price (point of control): last price against the price where most volume traded today.
 *   3. Buying share: estimated from where each 5-minute candle closed inside its own high-low range.
 *   4. Last hour: estimated buying minus selling in the last 12 five-minute candles.
 * Buying and selling are ESTIMATES from candles, not real trade data, and the screen says so.
 */
const { findOrderBlocks, summarise } = require('./orderBlocks');

const BINS = 14;
const LAST_HOUR_BARS = 12;
const SWING_DAYS = 60;
const PATH_POINTS = 40;

const round2 = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);

/** bars: [[time, open, high, low, close, volume], ...] oldest first. */
function flowOf(bars) {
  const clean = bars.filter((b) => b.slice(1).every((v) => Number.isFinite(v)) && b[5] >= 0);
  if (clean.length < 5) return null;
  let pv = 0; let vol = 0; let buy = 0; let lastBuy = 0; let lastSell = 0;
  const low = Math.min(...clean.map((b) => b[3]));
  const high = Math.max(...clean.map((b) => b[2]));
  const step = (high - low) / BINS || 1;
  const bins = Array.from({ length: BINS }, () => ({ buy: 0, sell: 0 }));
  clean.forEach(([, , h, l, c, v], i) => {
    const tp = (h + l + c) / 3;
    const share = h > l ? (c - l) / (h - l) : 0.5;
    pv += tp * v; vol += v; buy += v * share;
    const k = Math.min(BINS - 1, Math.max(0, Math.floor((tp - low) / step)));
    bins[k].buy += v * share; bins[k].sell += v * (1 - share);
    if (i >= clean.length - LAST_HOUR_BARS) { lastBuy += v * share; lastSell += v * (1 - share); }
  });
  if (!(vol > 0)) return null;
  let pocIndex = 0;
  bins.forEach((b, i) => { if (b.buy + b.sell > bins[pocIndex].buy + bins[pocIndex].sell) pocIndex = i; });
  return {
    close: clean[clean.length - 1][4],
    vwap: pv / vol,
    poc: low + (pocIndex + 0.5) * step,
    buyShare: buy / vol,
    lastHour: lastBuy - lastSell,
    bins,
    low,
    high,
  };
}

/** The four checks for one side ('buy' = the stock rose today, 'sell' = it fell), plus the unknown order book. */
function checksFor(f, side) {
  const up = side === 'buy';
  return [
    { key: 'vwap', label: 'Price vs VWAP', pass: up ? f.close > f.vwap : f.close < f.vwap, actual: f.close > f.vwap ? 'above' : 'below' },
    { key: 'poc', label: 'Price vs busiest price', pass: up ? f.close > f.poc : f.close < f.poc, actual: f.close > f.poc ? 'above' : 'below' },
    { key: 'share', label: 'Buying share (estimate)', pass: up ? f.buyShare > 0.5 : f.buyShare < 0.5, actual: `${Math.round(f.buyShare * 100)}% buying` },
    { key: 'hour', label: 'Last hour, buying minus selling (estimate)', pass: up ? f.lastHour > 0 : f.lastHour < 0, actual: f.lastHour > 0 ? 'more buying' : 'more selling' },
    { key: 'book', label: 'Order book', pass: null, actual: 'unknown (no free data)' },
  ];
}

/** Nearest swing low below and swing high above the price in the last 60 daily candles (lower/higher than 2 days each side). */
function swings(daily, price) {
  const c = daily.slice(-SWING_DAYS);
  let sup = null; let res = null;
  for (let i = 2; i < c.length - 2; i += 1) {
    const around = [c[i - 2], c[i - 1], c[i + 1], c[i + 2]];
    if (around.every((x) => x.low > c[i].low) && c[i].low < price && (sup === null || c[i].low > sup)) sup = c[i].low;
    if (around.every((x) => x.high < c[i].high) && c[i].high > price && (res === null || c[i].high < res)) res = c[i].high;
  }
  return { sup, res };
}

/** Keeps at most `n` evenly spaced points of a path (the first and last always kept). */
function thin(values, n = PATH_POINTS) {
  if (values.length <= n) return values;
  return Array.from({ length: n }, (_, i) => values[Math.round((i / (n - 1)) * (values.length - 1))]);
}

/** Which stocks get the close look: the strongest movers on each side, weighting the move by volume against normal. */
function pickCandidates(rows, perSide) {
  const weight = (r) => Math.abs(r.changePercent) * (r.volumeRatio || 1);
  const up = rows.filter((r) => r.changePercent > 0).sort((a, b) => weight(b) - weight(a)).slice(0, perSide);
  const down = rows.filter((r) => r.changePercent < 0).sort((a, b) => weight(b) - weight(a)).slice(0, perSide);
  return [...up, ...down];
}

/** One checked stock: today's flow, its checks, its score and its nearest order block zone and swing levels. */
function analyseStock(row, intraday, daily) {
  const f = intraday && flowOf(intraday.bars);
  if (!f || !Array.isArray(daily) || daily.length < 30) return null;
  const side = row.changePercent >= 0 ? 'buy' : 'sell';
  const checks = checksFor(f, side);
  const zones = findOrderBlocks(daily);
  const open = zones.filter((z) => !z.endTime);
  const zone = side === 'buy'
    ? open.filter((z) => z.side === 'rise' && z.low <= row.price).sort((a, b) => b.high - a.high)[0]
    : open.filter((z) => z.side === 'fall' && z.high >= row.price).sort((a, b) => a.low - b.low)[0];
  const sw = swings(daily, row.price);
  return {
    symbol: row.symbol,
    name: row.name,
    industry: row.industry || 'Other',
    price: row.price,
    prevClose: round2(intraday.prevClose),
    change: row.changePercent,
    volumeRatio: row.volumeRatio ?? null,
    side,
    score: Math.round((side === 'buy' ? f.buyShare : 1 - f.buyShare) * 100),
    agree: checks.filter((c) => c.pass).length,
    checks,
    close: round2(f.close),
    vwap: round2(f.vwap),
    poc: round2(f.poc),
    low: round2(f.low),
    high: round2(f.high),
    bins: f.bins.map((b) => [Math.round(b.buy), Math.round(b.sell)]),
    zone: zone ? { low: round2(zone.low), high: round2(zone.high), formed: zone.time } : null,
    sup: round2(sw.sup),
    res: round2(sw.res),
    past: summarise(zones),
  };
}

/** Sectors with their average move and how many of their stocks rose and fell, best first. */
function sectorsOf(rows) {
  const map = new Map();
  rows.forEach((r) => {
    const name = r.industry || 'Other';
    if (!map.has(name)) map.set(name, { name, count: 0, up: 0, down: 0, sum: 0 });
    const s = map.get(name);
    s.count += 1; s.sum += r.changePercent;
    if (r.changePercent > 0) s.up += 1; else if (r.changePercent < 0) s.down += 1;
  });
  return [...map.values()]
    .map(({ sum, ...s }) => ({ ...s, avg: round2(sum / s.count) }))
    .sort((a, b) => b.avg - a.avg);
}

module.exports = { flowOf, checksFor, swings, thin, pickCandidates, analyseStock, sectorsOf, BINS, PATH_POINTS };
