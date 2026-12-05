/**
 * StockSee's own evidence about one stock, for the AI: the facts our features already show on screen.
 *   - delivery ("kept"): NSE's end-of-day share of traded shares taken home, against the typical NSE stock;
 *   - big deals: NSE's bulk / block deal lists with names, and names that bought and sold the same day;
 *   - order flow: today's checks from the Order flow board (buying share is an estimate), when the stock is on it;
 *   - surveillance: whether the stock is on an NSE ASM / GSM list (only when the lists are loaded).
 * Every part carries its date and source, and says plainly when it is not available. Nothing is guessed.
 */
const nseDaily = require('../services/nseDailyService');
const orderFlowService = require('../services/orderFlowService');
const surveillanceService = require('../services/surveillanceService');
const { dealsOf } = require('../analytics/nseDaily');

/** "2026-12-04T10:00:00Z" → "4 Dec 2026, 3:30 pm IST". */
const istTime = (iso) => (iso ? `${new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })} IST` : null);
const code = (symbol) => String(symbol || '').toUpperCase().replace(/\.(NS|BO)$/, '');

function deliveryPart(c, delivery) {
  const d = delivery?.stocks?.[c];
  if (!d) return { available: false, note: 'NSE delivery data for this stock is not available right now.' };
  return {
    available: true,
    source: 'NSE end-of-day delivery file',
    date: delivery.date,
    keptPercent: d.pct,
    sharesKept: d.kept,
    sharesTraded: d.traded,
    typicalStockKeptPercent: delivery.typical,
    meaning: 'keptPercent of every hundred shares traded were taken home (delivery); the rest were bought and sold again the same day. typicalStockKeptPercent is the middle NSE stock that day. Not good or bad by itself.',
  };
}

function dealsPart(c, deals) {
  if (!deals) return { available: false, note: 'NSE bulk / block deal lists are not available right now.' };
  const { list, bothSides } = dealsOf(c, deals.list);
  return {
    available: true,
    source: 'NSE bulk and block deal lists (names as published by NSE)',
    date: deals.date,
    count: list.length,
    deals: list.slice(0, 6).map((d) => ({ name: d.client, side: d.side === 'BUY' ? 'bought' : 'sold', shares: d.qty, price: d.price, kind: d.kind })),
    sameDayBothSides: bothSides.map((b) => ({ name: b.client, bought: b.bought, sold: b.sold, netChange: b.bought - b.sold })),
    meaning: 'A bulk deal is one trade of more than 0.5% of the company\'s shares; block deals use a special window. Write share counts exactly as given, or in lakh / crore. A name in sameDayBothSides bought and sold on the same day; netChange is what those deals added or removed. Do not guess anyone\'s total holding or motive.',
  };
}

function orderFlowPart(symbol, board) {
  const p = board?.picks?.find((x) => x.symbol === symbol);
  if (!p) return { available: false, note: board ? 'This stock was not among the strongest movers checked on the Order flow board.' : 'The Order flow board is not ready right now.' };
  return {
    available: true,
    source: 'StockSee Order flow board, from 5-minute candles (Yahoo Finance, may be delayed)',
    asOf: istTime(board.asOf), // India time in words, so it is never read as a UTC clock time
    side: p.side === 'buy' ? 'buyers ahead' : 'sellers ahead',
    estimatedSharePercent: p.score,
    estimatedShareMeaning: `estimated share of today's volume that was ${p.side === 'buy' ? 'buying' : 'selling'} (an estimate from candles, not real trade data)`,
    checks: p.checks.map((k) => ({ check: k.label, result: k.actual })),
    vwap: p.vwap,
    busiestPrice: p.poc,
    nearestOrderBlockZone: p.zone ? { low: p.zone.low, high: p.zone.high } : null,
  };
}

function surveillancePart(symbol) {
  const s = surveillanceService.check(symbol);
  if (!s.available) return { available: false, note: 'NSE surveillance lists are not loaded in StockSee, so this is unknown.' };
  return { available: true, source: 'NSE ASM / GSM lists', listDate: s.listDate, onList: s.listed, list: s.list || null, stage: s.stage ?? null };
}

/** The evidence for an NSE stock, or null for anything else (indices, commodities, foreign stocks). */
async function gather(marketData) {
  const symbol = marketData?.symbol;
  if (!symbol || marketData.type !== 'EQUITY' || !/\.NS$/i.test(symbol)) return null;
  const c = code(symbol);
  const [delivery, deals] = await Promise.all([
    nseDaily.getDelivery().catch(() => null),
    nseDaily.getDeals().catch(() => null),
  ]);
  return {
    about: 'Extra facts from StockSee\'s own features. Each part has its own date and source; use the date when you mention it.',
    delivery: deliveryPart(c, delivery),
    bigDeals: dealsPart(c, deals),
    orderFlow: orderFlowPart(symbol, orderFlowService.peek()),
    surveillance: surveillancePart(symbol),
  };
}

module.exports = { gather, deliveryPart, dealsPart, orderFlowPart, surveillancePart };
