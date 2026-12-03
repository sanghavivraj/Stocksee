import { describe, it, expect } from 'vitest';
import { applyTick, thinPath } from './liveTick';

const base = () => ({
  stocks: [['A.NS', 1, 'IT'], ['B.NS', -1, 'IT'], ['C.NS', 2, 'Bank']],
  paths: { 'A.NS': [0, 1], 'B.NS': [0, -1], 'C.NS': [0, 2] },
  sectors: [{ name: 'Bank', count: 1, up: 1, down: 0, avg: 2 }, { name: 'IT', count: 2, up: 1, down: 1, avg: 0 }],
  picks: [{ symbol: 'A.NS', price: 100, change: 1, score: 60 }],
  counts: { stocks: 3, up: 2, down: 1, checked: 1 },
  marketOpen: true,
  asOf: '2026-12-04T04:00:00.000Z',
});

describe('applyTick: live prices folded into the board', () => {
  it('updates changes, prices, counts and sector averages', () => {
    const d = applyTick(base(), { marketOpen: true, asOf: '2026-12-04T04:00:05.000Z', quotes: [['A.NS', 98, -2], ['C.NS', 50, 3]] });
    expect(d.stocks).toEqual([['A.NS', -2, 'IT'], ['B.NS', -1, 'IT'], ['C.NS', 3, 'Bank']]);
    expect(d.picks[0]).toMatchObject({ price: 98, change: -2, score: 60 });
    expect(d.counts).toMatchObject({ up: 1, down: 2, stocks: 3 });
    expect(d.sectors.find((s) => s.name === 'IT')).toMatchObject({ avg: -1.5, up: 0, down: 2 });
    expect(d.prevChange).toEqual([['A.NS', 1]]);
  });

  it('adds a point to each moving path only while the market is open and the tick is newer', () => {
    const d = applyTick(base(), { marketOpen: true, asOf: '2026-12-04T04:00:05.000Z', quotes: [['A.NS', 98, -2]] });
    expect(d.paths['A.NS']).toEqual([0, 1, -2]);
    expect(d.paths['B.NS']).toEqual([0, -1]); // no new price: unchanged, nothing invented
    const again = applyTick(d, { marketOpen: true, asOf: '2026-12-04T04:00:05.000Z', quotes: [['A.NS', 98, -2]] });
    expect(again.paths['A.NS']).toEqual([0, 1, -2]);
    const closed = applyTick(base(), { marketOpen: false, asOf: '2026-12-04T10:00:00.000Z', quotes: [['A.NS', 98, -2]] });
    expect(closed.paths['A.NS']).toEqual([0, 1]);
  });

  it('keeps the old data for an empty tick and never changes the input', () => {
    const b = base();
    expect(applyTick(b, { quotes: [] })).toBe(b);
    applyTick(b, { marketOpen: true, asOf: '2026-12-04T04:00:05.000Z', quotes: [['A.NS', 1, 5]] });
    expect(b.stocks[0][1]).toBe(1);
    expect(b.paths['A.NS']).toEqual([0, 1]);
  });

  it('thinPath keeps long paths short with the first and last point', () => {
    const t = thinPath(Array.from({ length: 200 }, (_, i) => i));
    expect(t).toHaveLength(80);
    expect([t[0], t[79]]).toEqual([0, 199]);
  });
});
