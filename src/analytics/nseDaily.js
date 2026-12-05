/**
 * NSE's own end-of-day files, read as plain facts:
 *   - the delivery file: of all shares traded in a stock that day, how many were taken home (delivery) instead of
 *     being bought and sold again the same day;
 *   - the bulk and block deal lists: very big trades, with the real name of the buyer or seller as NSE publishes it.
 * Nothing here judges a trade. A low delivery share only means most shares changed hands within the day.
 */
const MONTHS = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };

/** "04-Dec-2026" or "04-DEC-2026" → "2026-12-04"; null if it is not such a date. */
function isoDate(s) {
  const m = /^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(String(s || '').trim());
  const mm = m && MONTHS[m[2].toUpperCase()];
  return mm ? `${m[3]}-${mm}-${m[1]}` : null;
}

/** A small CSV reader: commas, quoted fields with commas inside, and spaces after commas. */
function parseCsv(text) {
  const rows = [];
  String(text || '').split(/\r?\n/).forEach((line) => {
    if (!line.trim()) return;
    const out = []; let cur = ''; let q = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (q) {
        if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1; } else if (ch === '"') q = false; else cur += ch;
      } else if (ch === '"') q = true;
      else if (ch === ',') { out.push(cur.trim()); cur = ''; } else cur += ch;
    }
    out.push(cur.trim());
    rows.push(out);
  });
  return rows;
}

const num = (s) => {
  const n = Number(String(s ?? '').replace(/,/g, '').trim());
  return String(s ?? '').trim() !== '' && Number.isFinite(n) ? n : null;
};

/**
 * The delivery file (sec_bhavdata_full). Returns { date, typical, stocks: { SYMBOL: { pct, kept, traded } } } for the
 * normal equity series (EQ), or null when the file does not look right. `typical` is the middle stock's delivery share.
 */
function parseDelivery(text) {
  const [head, ...rows] = parseCsv(text);
  if (!head) return null;
  const col = (name) => head.findIndex((h) => h.toUpperCase() === name);
  const iSym = col('SYMBOL'); const iSer = col('SERIES'); const iDate = col('DATE1');
  const iTraded = col('TTL_TRD_QNTY'); const iKept = col('DELIV_QTY'); const iPct = col('DELIV_PER');
  if ([iSym, iSer, iDate, iTraded, iKept, iPct].some((i) => i < 0)) return null;
  const stocks = {}; let date = null;
  rows.forEach((r) => {
    if (r[iSer] !== 'EQ') return;
    const pct = num(r[iPct]); const traded = num(r[iTraded]); const kept = num(r[iKept]);
    if (pct === null || pct < 0 || pct > 100 || !traded) return;
    stocks[r[iSym]] = { pct, kept, traded };
    date = date || isoDate(r[iDate]);
  });
  const all = Object.values(stocks).map((s) => s.pct).sort((a, b) => a - b);
  if (!date || all.length < 100) return null;
  const m = all.length >> 1;
  const typical = Math.round((all.length % 2 ? all[m] : (all[m - 1] + all[m]) / 2) * 100) / 100;
  return { date, typical, stocks };
}

/** A bulk or block deal list. Returns [{ date, symbol, client, side: 'BUY' | 'SELL', qty, price, kind }]. */
function parseDeals(text, kind) {
  const [head, ...rows] = parseCsv(text);
  if (!head) return [];
  const col = (re) => head.findIndex((h) => re.test(h));
  const iDate = col(/^date$/i); const iSym = col(/^symbol$/i); const iClient = col(/^client name$/i);
  const iSide = col(/^buy\s*\/\s*sell$/i); const iQty = col(/^quantity/i); const iPrice = col(/price/i);
  if ([iDate, iSym, iClient, iSide, iQty, iPrice].some((i) => i < 0)) return [];
  return rows
    .map((r) => ({ date: isoDate(r[iDate]), symbol: r[iSym], client: r[iClient], side: String(r[iSide]).toUpperCase(), qty: num(r[iQty]), price: num(r[iPrice]), kind }))
    .filter((d) => d.date && d.symbol && d.client && (d.side === 'BUY' || d.side === 'SELL') && d.qty > 0 && d.price > 0);
}

/**
 * One stock's deals, biggest first, and the names that both bought and sold it that day (with both amounts, so the
 * reader can see the net for themselves).
 */
function dealsOf(symbol, deals) {
  const list = deals.filter((d) => d.symbol === symbol).sort((a, b) => b.qty - a.qty);
  const byName = new Map();
  list.forEach((d) => {
    const k = `${d.date}|${d.client}`;
    if (!byName.has(k)) byName.set(k, { client: d.client, bought: 0, sold: 0 });
    byName.get(k)[d.side === 'BUY' ? 'bought' : 'sold'] += d.qty;
  });
  const bothSides = [...byName.values()].filter((x) => x.bought > 0 && x.sold > 0);
  return { list: list.map(({ symbol: _s, ...d }) => d), bothSides };
}

module.exports = { isoDate, parseCsv, parseDelivery, parseDeals, dealsOf };
