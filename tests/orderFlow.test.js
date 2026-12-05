/**
 * Order flow board (Tip Check): the maths of the checks, order block zones, and the route's behaviour.
 * Facts about today only: nothing here may produce a direction call or invent a number.
 */
const { flowOf, checksFor, swings, thin, pickCandidates, analyseStock, sectorsOf } = require('../src/analytics/orderFlow');
const { findOrderBlocks, summarise, anyCandleBaseline } = require('../src/analytics/orderBlocks');
const orderFlowService = require('../src/services/orderFlowService');
const snapshotService = require('../src/services/marketSnapshotService');
const { app, request } = require('./helpers/agent');

afterEach(() => { jest.restoreAllMocks(); orderFlowService.clearCache(); });

// a 5-minute bar: [time, open, high, low, close, volume]
const bar = (o, h, l, c, v = 1000, t = 0) => [t, o, h, l, c, v];

describe('flowOf: VWAP, busiest price and buying share from 5-minute candles', () => {
  it('a day that closes every bar at its high counts as all buying, and price sits above VWAP', () => {
    const bars = Array.from({ length: 20 }, (_, i) => bar(100 + i, 101 + i, 100 + i, 101 + i));
    const f = flowOf(bars);
    expect(f.buyShare).toBeCloseTo(1);
    expect(f.close).toBe(120);
    expect(f.close).toBeGreaterThan(f.vwap);
    expect(f.lastHour).toBeGreaterThan(0);
    expect(f.bins).toHaveLength(14);
  });

  it('VWAP is the volume-weighted typical price', () => {
    const f = flowOf([bar(10, 10, 10, 10, 1), bar(10, 10, 10, 10, 1), bar(10, 10, 10, 10, 1), bar(20, 20, 20, 20, 3), bar(20, 20, 20, 20, 3)]);
    expect(f.vwap).toBeCloseTo((10 * 3 + 20 * 6) / 9);
  });

  it('a doji with no range counts as half buying, not a guess either way', () => {
    const f = flowOf(Array.from({ length: 6 }, () => bar(50, 50, 50, 50)));
    expect(f.buyShare).toBeCloseTo(0.5);
  });

  it('too few or broken candles give no answer instead of a made-up one', () => {
    expect(flowOf([bar(1, 2, 1, 2)])).toBeNull();
    expect(flowOf(Array.from({ length: 6 }, () => [0, 1, NaN, 1, 1, 10]))).toBeNull();
    expect(flowOf(Array.from({ length: 6 }, () => bar(1, 2, 1, 2, 0)))).toBeNull();
  });
});

describe('checksFor', () => {
  const f = { close: 105, vwap: 100, poc: 102, buyShare: 0.7, lastHour: 50 };
  it('buy side: all four checks agree and the order book stays unknown', () => {
    const c = checksFor(f, 'buy');
    expect(c.map((x) => x.pass)).toEqual([true, true, true, true, null]);
    expect(c[4].actual).toMatch(/unknown/);
  });
  it('sell side reads the same facts the other way', () => {
    expect(checksFor(f, 'sell').map((x) => x.pass)).toEqual([false, false, false, false, null]);
  });
  it('never uses buy/sell advice words in its labels', () => {
    const words = checksFor(f, 'buy').map((x) => `${x.label} ${x.actual}`).join(' ');
    expect(words).not.toMatch(/\b(bullish|bearish|target|recommend|should)\b/i);
  });
});

// Daily candles helper
const day = (i, o, h, l, c) => ({ time: `2026-01-${String(i + 1).padStart(2, '0')}`, open: o, high: h, low: l, close: c });
function flat(n, price = 100) { return Array.from({ length: n }, (_, i) => day(i, price, price + 1, price - 1, price)); }

describe('order block zones', () => {
  it('finds the last red day before a strong rise, and counts the bounce when price comes back', () => {
    const c = flat(20);
    c.push(day(20, 100, 100.5, 98, 98.5)); // red day: the zone 98 - 100.5
    c.push(day(21, 99, 103, 99, 102.8)); // green
    c.push(day(22, 103, 106, 102.5, 105.5)); // strong move away
    c.push(day(23, 105, 106, 103, 104));
    c.push(day(24, 103, 103.5, 100, 100.2)); // back into the zone
    c.push(day(25, 101, 104, 100.5, 103.8)); // closes a usual move above the zone: bounced
    const zones = findOrderBlocks(c);
    const z = zones.find((x) => x.side === 'rise' && x.low === 98);
    expect(z).toBeTruthy();
    expect(z.high).toBe(100.5);
    expect(z.result).toBe('bounced');
    expect(summarise(zones).bounced).toBeGreaterThanOrEqual(1);
  });

  it('counts a close below the zone as broken through', () => {
    const c = flat(20);
    c.push(day(20, 100, 100.5, 98, 98.5));
    c.push(day(21, 99, 103, 99, 102.8));
    c.push(day(22, 103, 106, 102.5, 105.5));
    c.push(day(23, 104, 104, 97, 97.2)); // falls straight through
    const z = findOrderBlocks(c).find((x) => x.side === 'rise' && x.low === 98);
    expect(z.result).toBe('broke');
    expect(z.endTime).toBe('2026-01-24');
  });

  it('quiet prices have no zones and nothing to count', () => {
    const zones = findOrderBlocks(flat(60));
    expect(zones).toHaveLength(0);
    expect(summarise(zones)).toMatchObject({ total: 0, tested: 0 });
    expect(anyCandleBaseline(flat(60))).toEqual({ bounced: 0, broke: 0, unclear: 0 });
  });
});

describe('helpers', () => {
  it('swings finds the nearest swing low below and swing high above', () => {
    const c = flat(30);
    c[10] = day(10, 100, 101, 90, 100); // swing low 90
    c[20] = day(20, 100, 112, 99, 100); // swing high 112
    expect(swings(c, 100)).toEqual({ sup: 90, res: 112 });
  });
  it('thin keeps the first and last point', () => {
    const t = thin(Array.from({ length: 75 }, (_, i) => i));
    expect(t).toHaveLength(40);
    expect(t[0]).toBe(0);
    expect(t[39]).toBe(74);
  });
  it('pickCandidates weights the move by volume against normal, per side', () => {
    const rows = [
      { symbol: 'A', changePercent: 3, volumeRatio: 1 },
      { symbol: 'B', changePercent: 2, volumeRatio: 4 },
      { symbol: 'C', changePercent: -1, volumeRatio: 5 },
      { symbol: 'D', changePercent: 0, volumeRatio: 9 },
    ];
    expect(pickCandidates(rows, 1).map((r) => r.symbol)).toEqual(['B', 'C']);
  });
  it('sectorsOf averages each sector and counts rises and falls', () => {
    const s = sectorsOf([
      { industry: 'IT', changePercent: 2 }, { industry: 'IT', changePercent: -1 }, { industry: 'Bank', changePercent: -2 },
    ]);
    expect(s).toEqual([{ name: 'IT', count: 2, up: 1, down: 1, avg: 0.5 }, { name: 'Bank', count: 1, up: 0, down: 1, avg: -2 }]);
  });
  it('analyseStock gives up instead of guessing when the data is missing', () => {
    expect(analyseStock({ symbol: 'X', price: 10, changePercent: 1 }, null, flat(60))).toBeNull();
    expect(analyseStock({ symbol: 'X', price: 10, changePercent: 1 }, { bars: Array.from({ length: 10 }, () => bar(10, 11, 9, 10.5)) }, flat(5))).toBeNull();
  });
  it('analyseStock scores the buying share for a rising stock', () => {
    const bars = Array.from({ length: 20 }, (_, i) => bar(100 + i, 101 + i, 100 + i, 101 + i));
    const p = analyseStock({ symbol: 'X.NS', name: 'X', price: 120, changePercent: 2, volumeRatio: 1.5 }, { prevClose: 99, bars }, flat(60, 110));
    expect(p).toMatchObject({ side: 'buy', score: 100, agree: 4, zone: null });
    expect(p.checks).toHaveLength(5);
  });
});

describe('marketOpen', () => {
  it('is open on a weekday at 11:00 IST and closed at 16:00 IST or on Sunday', () => {
    expect(orderFlowService.marketOpen(new Date('2026-12-03T05:30:00Z'))).toBe(true); // Thu 11:00 IST
    expect(orderFlowService.marketOpen(new Date('2026-12-03T10:30:00Z'))).toBe(false); // Thu 16:00 IST
    expect(orderFlowService.marketOpen(new Date('2026-12-06T05:30:00Z'))).toBe(false); // Sunday
  });
});

describe('GET /api/markets/order-flow/live', () => {
  it('returns every stock\'s latest price and change, never cached by the browser', async () => {
    jest.spyOn(orderFlowService, 'getLive').mockResolvedValue({ marketOpen: true, quotes: [['A.NS', 10, 1.5]] });
    const res = await request(app).get('/api/markets/order-flow/live');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.quotes[0]).toEqual(['A.NS', 10, 1.5]);
  });

  it('says unavailable (503) when most prices cannot be read', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const universe = require('../src/services/universeService');
    const yf = require('yahoo-finance2').default;
    jest.spyOn(universe, 'getUniverse').mockResolvedValue({ entries: [{ symbol: 'A.NS' }, { symbol: 'B.NS' }, { symbol: 'C.NS' }] });
    jest.spyOn(yf, 'quote').mockResolvedValue([{ symbol: 'A.NS', regularMarketPrice: 10, regularMarketChangePercent: 1 }]);
    jest.spyOn(global, 'fetch').mockResolvedValue({ ok: false, json: async () => null });
    const res = await request(app).get('/api/markets/order-flow/live');
    expect(res.status).toBe(503);
  });

  it('falls back to the spark data when the batch quote is refused', async () => {
    const universe = require('../src/services/universeService');
    const yf = require('yahoo-finance2').default;
    jest.spyOn(universe, 'getUniverse').mockResolvedValue({ entries: [{ symbol: 'A.NS' }, { symbol: 'B.NS' }] });
    jest.spyOn(yf, 'quote').mockRejectedValue(new Error('Too Many Requests'));
    jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ 'A.NS': { chartPreviousClose: 100, close: [101], timestamp: [1796370000] }, 'B.NS': { chartPreviousClose: 50, close: [49], timestamp: [1796370000] } }) });
    const res = await request(app).get('/api/markets/order-flow/live');
    expect(res.status).toBe(200);
    expect(res.body.quotes).toEqual([['A.NS', 101, 1], ['B.NS', 49, -2]]);
  });

  it('keeps only real prices', async () => {
    const universe = require('../src/services/universeService');
    const yf = require('yahoo-finance2').default;
    jest.spyOn(universe, 'getUniverse').mockResolvedValue({ entries: [{ symbol: 'A.NS' }, { symbol: 'B.NS' }] });
    jest.spyOn(yf, 'quote').mockResolvedValue([
      { symbol: 'A.NS', regularMarketPrice: 10.123, regularMarketChangePercent: 1.234, regularMarketTime: new Date('2026-12-03T09:00:00Z') },
      { symbol: 'B.NS', regularMarketPrice: 0, regularMarketChangePercent: 2 },
      { symbol: 'C.NS', regularMarketPrice: 5, regularMarketChangePercent: 1 },
    ]);
    const res = await request(app).get('/api/markets/order-flow/live');
    expect(res.status).toBe(200);
    expect(res.body.quotes).toEqual([['A.NS', 10.12, 1.23], ['C.NS', 5, 1]]);
  });
});

describe('GET /api/markets/order-flow', () => {
  it('returns the board', async () => {
    jest.spyOn(orderFlowService, 'getOrderFlow').mockResolvedValue({ counts: { stocks: 2 }, picks: [], sectors: [], paths: {} });
    const res = await request(app).get('/api/markets/order-flow');
    expect(res.status).toBe(200);
    expect(res.body.counts.stocks).toBe(2);
  });

  it('says unavailable (503) when the market list cannot be read, never an empty made-up board', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(snapshotService, 'getSnapshot').mockResolvedValue({ rows: [] });
    const res = await request(app).get('/api/markets/order-flow');
    expect(res.status).toBe(503);
    expect(res.body.error).toBeTruthy();
  });
});

describe('NSE end-of-day facts: delivery and big deals', () => {
  const { isoDate, parseCsv, parseDelivery, parseDeals, dealsOf } = require('../src/analytics/nseDaily');
  const head = 'SYMBOL, SERIES, DATE1, PREV_CLOSE, OPEN_PRICE, HIGH_PRICE, LOW_PRICE, LAST_PRICE, CLOSE_PRICE, AVG_PRICE, TTL_TRD_QNTY, TURNOVER_LACS, NO_OF_TRADES, DELIV_QTY, DELIV_PER';
  const row = (sym, ser, traded, kept, pct) => `${sym}, ${ser}, 04-Dec-2026, 1, 1, 1, 1, 1, 1, 1, ${traded}, 1, 1, ${kept}, ${pct}`;
  const file = (extra = []) => [head, ...Array.from({ length: 120 }, (_, i) => row(`S${i}`, 'EQ', 100, i % 100, i % 100)), ...extra].join('\n');

  it('reads dates and quoted CSV fields', () => {
    expect(isoDate('04-DEC-2026')).toBe('2026-12-04');
    expect(isoDate('nope')).toBeNull();
    expect(parseCsv('a,"b, c",d\n')).toEqual([['a', 'b, c', 'd']]);
  });

  it('reads the delivery file: EQ only, the day, and the middle stock', () => {
    const d = parseDelivery(file([row('OLAELEC', 'EQ', 1000, 132, 13.21), row('OLAELEC', 'BE', 5, 5, 100)]));
    expect(d.date).toBe('2026-12-04');
    expect(d.stocks.OLAELEC).toEqual({ pct: 13.21, kept: 132, traded: 1000 });
    expect(typeof d.typical).toBe('number');
  });

  it('says null for a broken or tiny file instead of guessing', () => {
    expect(parseDelivery('')).toBeNull();
    expect(parseDelivery('SYMBOL, SERIES\nA, EQ')).toBeNull();
    expect(parseDelivery([head, row('A', 'EQ', 10, 5, 50)].join('\n'))).toBeNull();
  });

  it('reads deals and shows names that bought and sold the same day, with both amounts', () => {
    const csv = 'Date,Symbol,Security Name,Client Name,Buy/Sell,Quantity Traded,Trade Price / Wght. Avg. Price,Remarks\n'
      + '04-DEC-2026,OLAELEC,Ola,"JUMP, TRADING",BUY,100,32.39,-\n04-DEC-2026,OLAELEC,Ola,"JUMP, TRADING",SELL,100,32.35,-\n'
      + '04-DEC-2026,OLAELEC,Ola,HRTI,BUY,50,32.6,-\n04-DEC-2026,ABC,Abc,X,BUY,0,1,-';
    const deals = parseDeals(csv, 'bulk');
    expect(deals).toHaveLength(3);
    const o = dealsOf('OLAELEC', deals);
    expect(o.list[0]).toMatchObject({ client: 'JUMP, TRADING', qty: 100, kind: 'bulk' });
    expect(o.bothSides).toEqual([{ client: 'JUMP, TRADING', bought: 100, sold: 100 }]);
    expect(dealsOf('NONE', deals)).toEqual({ list: [], bothSides: [] });
  });

  it('adds the facts to a checked stock, or null when NSE could not be read', () => {
    const p = { symbol: 'OLAELEC.NS' };
    const delivery = { date: '2026-12-04', typical: 58, stocks: { OLAELEC: { pct: 13.21, kept: 132, traded: 1000 } } };
    expect(orderFlowService.withNse(p, delivery, { list: [] })).toMatchObject({ kept: { pct: 13.21, date: '2026-12-04' }, deals: { list: [] } });
    expect(orderFlowService.withNse(p, null, null)).toMatchObject({ kept: null, deals: null });
  });
});
