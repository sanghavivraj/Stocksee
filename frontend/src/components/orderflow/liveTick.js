/**
 * Folds one live tick (every stock's latest price and change) into the order flow board's data.
 * Pure: returns new data and never changes the old. Stocks missing from a tick keep their last real numbers.
 */
const MAX_POINTS = 120; // a path gets one point per tick; past this it is thinned to keep drawing fast
const THIN_TO = 80;

export function thinPath(values, n = THIN_TO) {
  if (values.length <= n) return values;
  return Array.from({ length: n }, (_, i) => values[Math.round((i / (n - 1)) * (values.length - 1))]);
}

export function applyTick(data, tick) {
  if (!data || !tick || !Array.isArray(tick.quotes) || !tick.quotes.length) return data;
  const q = new Map(tick.quotes.map(([s, price, change]) => [s, { price, change }]));
  const newer = !data.tickAsOf || (tick.asOf && tick.asOf > data.tickAsOf);

  const stocks = data.stocks.map(([s, ch, ind]) => [s, q.get(s)?.change ?? ch, ind]);
  const paths = { ...data.paths };
  if (tick.marketOpen && newer) {
    stocks.forEach(([s, ch]) => {
      const p = paths[s];
      if (!p || !q.has(s)) return;
      const next = [...p, ch];
      paths[s] = next.length > MAX_POINTS ? thinPath(next) : next;
    });
  }

  const sectors = data.sectors.map((sec) => {
    const mine = stocks.filter(([, , ind]) => ind === sec.name);
    if (!mine.length) return sec;
    const sum = mine.reduce((a, [, ch]) => a + ch, 0);
    return { ...sec, avg: Math.round((sum / mine.length) * 100) / 100, up: mine.filter(([, ch]) => ch > 0).length, down: mine.filter(([, ch]) => ch < 0).length };
  }).sort((a, b) => b.avg - a.avg);

  const picks = data.picks.map((p) => (q.has(p.symbol) ? { ...p, price: q.get(p.symbol).price, change: q.get(p.symbol).change } : p));

  return {
    ...data,
    stocks,
    paths,
    sectors,
    picks,
    prevChange: data.picks.map((p) => [p.symbol, p.change]),
    counts: { ...data.counts, up: stocks.filter(([, ch]) => ch > 0).length, down: stocks.filter(([, ch]) => ch < 0).length },
    marketOpen: tick.marketOpen,
    asOf: tick.asOf || data.asOf,
    tickAsOf: tick.asOf || data.tickAsOf,
    tickAt: tick.at,
  };
}
