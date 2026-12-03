/**
 * Order Block Check: finds order block zones in daily candles and counts what happened when price came back.
 * Facts about the past only: it never says what will happen next.
 *
 * candles: [{ time, open, high, low, close }] oldest first.
 *
 * An order block (as trading reels define it): the last candle against a strong move.
 *   - "before a rise": a red candle, then price closes at least 1.5 x the usual daily move (ATR 14) above its high within 3 days.
 *   - "before a fall": a green candle, then price closes at least 1.5 x ATR below its low within 3 days.
 * The zone is that candle's low to high.
 *
 * When price first comes back into the zone, we look at the next 10 trading days:
 *   - "bounced": price closed at least 1 x ATR away from the zone, on the side the reels expect, before closing beyond the far edge.
 *   - "broke through": price closed beyond the far edge of the zone first.
 *   - "no clear move": neither happened in 10 days (or the data ends).
 */
const ATR_DAYS = 14;
const MOVE_DAYS = 3;
const MOVE_ATR = 1.5;
const AWAY_ATR = 1;
const WATCH_DAYS = 10;

function atrSeries(c) {
  const out = new Array(c.length).fill(null);
  let sum = 0;
  for (let i = 1; i < c.length; i += 1) {
    const tr = Math.max(c[i].high - c[i].low, Math.abs(c[i].high - c[i - 1].close), Math.abs(c[i].low - c[i - 1].close));
    sum += tr;
    if (i > ATR_DAYS) sum -= Math.max(c[i - ATR_DAYS].high - c[i - ATR_DAYS].low, Math.abs(c[i - ATR_DAYS].high - c[i - ATR_DAYS - 1].close), Math.abs(c[i - ATR_DAYS].low - c[i - ATR_DAYS - 1].close));
    if (i >= ATR_DAYS) out[i] = sum / ATR_DAYS;
  }
  return out;
}

/** What happened the first time price came back to a zone. side: 'rise' (zone below price) or 'fall' (zone above price). */
function firstVisit(c, zone, startIdx, atr) {
  const { low, high, side } = zone;
  for (let k = startIdx; k < c.length; k += 1) {
    const touched = side === 'rise' ? c[k].low <= high : c[k].high >= low;
    if (!touched) continue;
    for (let j = k; j < Math.min(c.length, k + WATCH_DAYS + 1); j += 1) {
      if (side === 'rise' && c[j].close < low) return { visit: k, result: 'broke', at: j };
      if (side === 'fall' && c[j].close > high) return { visit: k, result: 'broke', at: j };
      if (side === 'rise' && c[j].close >= high + AWAY_ATR * atr) return { visit: k, result: 'bounced', at: j };
      if (side === 'fall' && c[j].close <= low - AWAY_ATR * atr) return { visit: k, result: 'bounced', at: j };
    }
    return { visit: k, result: 'unclear', at: Math.min(c.length - 1, k + WATCH_DAYS) };
  }
  return { visit: null, result: 'untested', at: null };
}

/** When (if ever) a zone was later closed through, ending it. */
function brokenAt(c, zone, startIdx) {
  for (let k = startIdx; k < c.length; k += 1) {
    if (zone.side === 'rise' && c[k].close < zone.low) return k;
    if (zone.side === 'fall' && c[k].close > zone.high) return k;
  }
  return null;
}

function findOrderBlocks(c) {
  const atr = atrSeries(c);
  const zones = [];
  for (let i = ATR_DAYS; i < c.length - 1; i += 1) {
    const a = atr[i];
    if (!a) continue;
    const red = c[i].close < c[i].open;
    const green = c[i].close > c[i].open;
    const next = c[i + 1];
    for (const side of ['rise', 'fall']) {
      if (side === 'rise' && !(red && next.close > next.open)) continue;
      if (side === 'fall' && !(green && next.close < next.open)) continue;
      let formed = null;
      for (let j = i + 1; j <= Math.min(c.length - 1, i + MOVE_DAYS); j += 1) {
        if (side === 'rise' && c[j].close >= c[i].high + MOVE_ATR * a) { formed = j; break; }
        if (side === 'fall' && c[j].close <= c[i].low - MOVE_ATR * a) { formed = j; break; }
      }
      if (formed === null) continue;
      const zone = { side, index: i, time: c[i].time, formedIndex: formed, formedTime: c[formed].time, low: c[i].low, high: c[i].high, atr: a };
      const v = firstVisit(c, zone, formed + 1, a);
      const end = brokenAt(c, zone, formed + 1);
      zones.push({ ...zone, result: v.result, visitTime: v.visit === null ? null : c[v.visit].time, resultTime: v.at === null ? null : c[v.at].time, endTime: end === null ? null : c[end].time });
    }
  }
  return zones;
}

/** The same "came back" test on every ordinary candle, to compare against. */
function anyCandleBaseline(c) {
  const atr = atrSeries(c);
  const count = { bounced: 0, broke: 0, unclear: 0 };
  for (let i = ATR_DAYS; i < c.length - MOVE_DAYS - 1; i += 1) {
    const a = atr[i];
    if (!a) continue;
    const later = c[i + MOVE_DAYS].close;
    const side = later > c[i].high ? 'rise' : later < c[i].low ? 'fall' : null;
    if (!side) continue;
    const v = firstVisit(c, { side, low: c[i].low, high: c[i].high }, i + MOVE_DAYS + 1, a);
    if (v.result !== 'untested') count[v.result] += 1;
  }
  return count;
}

function summarise(zones) {
  const s = { total: zones.length, untested: 0, bounced: 0, broke: 0, unclear: 0 };
  zones.forEach((z) => { s[z.result] += 1; });
  s.tested = s.bounced + s.broke + s.unclear;
  return s;
}

module.exports = { findOrderBlocks, anyCandleBaseline, summarise, atrSeries, MOVE_ATR, AWAY_ATR, WATCH_DAYS };
