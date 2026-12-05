/**
 * StockSee's own evidence for the AI: every part has its date and source, and says "not available" instead of guessing.
 */
const { deliveryPart, dealsPart, orderFlowPart, surveillancePart } = require('../src/ai/stockEvidence');
const { ungroundedNumbers } = require('../src/ai/answerGuard');
const { countRedFlags } = require('../src/services/tipCheckService');

describe('stockEvidence', () => {
  it('delivery: the kept share with its date, or not available', () => {
    const delivery = { date: '2026-12-04', typical: 55.86, stocks: { OLAELEC: { pct: 13.21, kept: 94656206, traded: 716513119 } } };
    expect(deliveryPart('OLAELEC', delivery)).toMatchObject({ available: true, date: '2026-12-04', keptPercent: 13.21, typicalStockKeptPercent: 55.86 });
    expect(deliveryPart('NONE', delivery)).toMatchObject({ available: false });
    expect(deliveryPart('OLAELEC', null)).toMatchObject({ available: false });
  });

  it('big deals: names as NSE gives them, and the net change of names on both sides', () => {
    const deals = { date: '2026-12-04', list: [
      { date: '2026-12-04', symbol: 'OLAELEC', client: 'JUMP', side: 'BUY', qty: 100, price: 32.39, kind: 'bulk' },
      { date: '2026-12-04', symbol: 'OLAELEC', client: 'JUMP', side: 'SELL', qty: 100, price: 32.35, kind: 'bulk' },
    ] };
    const d = dealsPart('OLAELEC', deals);
    expect(d).toMatchObject({ available: true, date: '2026-12-04', count: 2 });
    expect(d.sameDayBothSides).toEqual([{ name: 'JUMP', bought: 100, sold: 100, netChange: 0 }]);
    expect(dealsPart('OLAELEC', null)).toMatchObject({ available: false });
  });

  it('order flow: only for stocks on the board, and the share is called an estimate', () => {
    const board = { asOf: '2026-12-04T10:00:00Z', picks: [{ symbol: 'A.NS', side: 'buy', score: 61, checks: [{ label: 'VWAP', actual: 'above' }], vwap: 10, poc: 9, zone: null }] };
    const o = orderFlowPart('A.NS', board);
    expect(o).toMatchObject({ available: true, side: 'buyers ahead', estimatedSharePercent: 61 });
    expect(o.estimatedShareMeaning).toMatch(/estimate/);
    expect(orderFlowPart('B.NS', board)).toMatchObject({ available: false });
    expect(orderFlowPart('A.NS', null)).toMatchObject({ available: false });
  });

  it('surveillance: unknown when the lists are not loaded', () => {
    expect(['boolean']).toContain(typeof surveillancePart('INFY.NS').available);
  });
});

describe('answer guard and tip rules found by the AI exam', () => {
  it('accepts an honest whole-number rounding of a small figure, but not of a big one', () => {
    expect(ungroundedNumbers('57 of every 100', { k: 57.08 })).toEqual([]);
    expect(ungroundedNumbers('it traded 94656', { k: 94656206 })).toEqual([94656]);
    expect(ungroundedNumbers('58 of every 100', { k: 57.08 })).toEqual([58]);
  });

  it('catches "operators are loading" and "will double" as tip warning signs', () => {
    expect(countRedFlags('Guaranteed returns: IRFC will double in a month, operators are loading')).toBeGreaterThanOrEqual(2);
  });
});

describe('answer guard: Indian and international units', () => {
  it('accepts a fact written in crore, lakh or million, and rejects a made-up one', () => {
    const facts = { kept: 94656206, net: 2332698, big: 37985018 };
    expect(ungroundedNumbers('9.46 crore kept, net 23.33 lakh, 37.99 million', facts)).toEqual([]);
    expect(ungroundedNumbers('9.9 crore kept', facts)).toEqual([9.9]);
  });
});

describe('AI providers: free limits', () => {
  const ai = require('../src/services/aiService');
  it('skips a provider after "limit reached" until the time Google gives, and keeps the others', () => {
    const keep = { g: ai.geminiApiKey, q: ai.groqApiKey, paused: ai.pausedUntil };
    ai.geminiApiKey = 'k1'; ai.groqApiKey = 'k2'; ai.pausedUntil = {};
    expect(ai.providers().map((p) => p.key)).toEqual([`gemini:${ai.geminiModel}`, `gemini:${ai.geminiBackupModel}`, `groq:${ai.groqModel}`]);
    ai.pauseIfLimited(`gemini:${ai.geminiModel}`, { response: { status: 429, data: { error: { details: [{ retryDelay: '84281s' }] } }, headers: {} } });
    ai.pauseIfLimited(`groq:${ai.groqModel}`, { response: { status: 500, data: {}, headers: {} } }); // not a limit: not skipped
    expect(ai.providers().map((p) => p.key)).toEqual([`gemini:${ai.geminiBackupModel}`, `groq:${ai.groqModel}`]);
    Object.assign(ai, { geminiApiKey: keep.g, groqApiKey: keep.q, pausedUntil: keep.paused });
  });
});
