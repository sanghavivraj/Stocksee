/**
 * Draws the Order Flow board (Tip Check) on a fixed 1600 x 1460 canvas that the page then scales to fit.
 * Left: every stock's real path today flowing into a funnel, with the sectors on top. Right: the checked stocks as
 * tiles and the three strongest on each side as cards. Plain DOM + SVG for speed: about 500 lines are drawn.
 */
export const W = 1600;
export const H = 1460;

const inr = (n) => (n == null ? '–' : n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
export const pc = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(2)}%`;
export const short = (s) => s.replace(/\.(NS|BO)$/, '');
/** "2026-12-04" → "4 Dec". */
export const day = (iso) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '');
/** Kept share as words, for a tooltip: always with the day and the source. */
export const keptTitle = (p, typical) => (p.kept
  ? `NSE, ${day(p.kept.date)}: ${Math.round(p.kept.pct)} of every 100 shares traded were taken home (delivery); the rest were bought and sold again the same day.${typical != null ? ` Typical NSE stock: ${Math.round(typical)}.` : ''}`
  : 'NSE delivery data is unavailable for this stock right now.');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** The checked stocks of one side, filtered and sorted. */
export function ranked(data, side, { sector = '', sort = 'score' } = {}) {
  const key = { score: (p) => p.score * 10 + p.agree, move: (p) => Math.abs(p.change), volume: (p) => p.volumeRatio || 0 }[sort] || ((p) => p.score);
  return data.picks.filter((p) => p.side === side && (!sector || p.industry === sector)).sort((a, b) => key(b) - key(a));
}

function vap(p, w, h, c) {
  const max = Math.max(...p.bins.map(([b, s]) => b + s)) || 1;
  const rowH = h / p.bins.length; const bw = w * 0.78;
  let s = `<line x1="1" x2="1" y1="0" y2="${h}" stroke="${c('--of-muted')}" stroke-dasharray="2 3" opacity="0.6"/>`;
  p.bins.forEach(([b, sl], i) => {
    const y = h - (i + 1) * rowH + rowH * 0.3; const t = Math.max(2, rowH * 0.42);
    const gw = (b / max) * bw; const rw = (sl / max) * bw;
    s += `<rect x="3" y="${y}" width="${gw}" height="${t}" fill="${c('--of-g')}"/><rect x="${3 + gw}" y="${y}" width="${rw}" height="${t}" fill="${c('--of-r')}"/>`;
  });
  const cy = h - ((p.close - p.low) / (p.high - p.low || 1)) * h;
  // the price tag: shrinks its text for long prices so the full price always shows
  const label = inr(p.close); const fs = Math.max(12, Math.min(16, (w - 10) / (label.length * 0.62)));
  const lw = Math.min(w, label.length * fs * 0.62 + 10); const ty = Math.min(h - 22, Math.max(0, cy - 11));
  s += `<rect x="${w - lw}" y="${ty}" width="${lw}" height="22" rx="4" fill="${c('--of-tag')}"/><text x="${w - lw / 2}" y="${ty + 16}" text-anchor="middle" font-size="${fs.toFixed(1)}" style="font-family:var(--font-mono)" font-weight="600" fill="${c('--of-tag-fg')}">${label}</text>`;
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true">${s}</svg>`;
}

function ring(p, c) {
  const r = 25; const len = 2 * Math.PI * r; const col = c(p.side === 'buy' ? '--of-g' : '--of-r');
  return `<svg class="of-ring" width="54" height="54" viewBox="0 0 62 62" role="img" aria-label="${p.score}% of today's volume was ${p.side === 'buy' ? 'buying' : 'selling'} (estimate)"><circle cx="31" cy="31" r="${r}" fill="none" stroke="${c('--of-border')}" stroke-width="4"/><circle cx="31" cy="31" r="${r}" fill="none" stroke="${col}" stroke-width="4" stroke-dasharray="${(len * p.score) / 100} ${len}" transform="rotate(-90 31 31)"/><text x="31" y="38" text-anchor="middle" style="font-family:var(--font-sans)" font-weight="500" font-size="20" fill="${c('--of-text')}">${p.score}</text></svg>`;
}

const FX1 = 410; const FX2 = 545; const TOP = 175;
const hash = (i) => ((i * 2654435761) % 1000) / 1000; // a fixed "random" number per line, so the dots stay put between redraws

/**
 * Where everything sits. The split between the two halves comes from the full build (layoutShare) and does not move
 * with every live tick; only the lines and numbers do.
 */
function layoutOf(data, state) {
  const { up, down } = data.counts;
  const base = data.layoutShare ?? up / ((up + down) || 1);
  const share = state.side === 'buy' ? 0.97 : state.side === 'sell' ? 0.03 : base;
  const axisY = Math.round(TOP + (H - TOP - 30) * Math.min(0.85, Math.max(0.15, share)));
  const all = data.stocks.filter(([s, , ind]) => data.paths[s] && (!state.sector || ind === state.sector));
  const maxAbs = Math.max(4, ...all.map(([s]) => Math.max(...data.paths[s].map(Math.abs))));
  // Which half and which slot each line has comes from the last full build (data.order), so live ticks only move the
  // lines and never reshuffle the board; the next build (every minute) puts every stock in its new place.
  const keep = new Map(all.map((r) => [r[0], r]));
  const fixed = (syms) => (syms || []).map((s) => keep.get(s)).filter(Boolean);
  const ups = data.order ? fixed(data.order.ups) : all.filter(([, ch]) => ch > 0).sort((a, b) => b[1] - a[1]);
  const dns = data.order ? fixed(data.order.dns) : all.filter(([, ch]) => ch < 0).sort((a, b) => a[1] - b[1]);
  const funnelOf = (buy) => {
    const y0 = buy ? TOP : axisY + 8; const y1 = buy ? axisY - 8 : H - 26;
    const nc = (y0 + y1) / 2; const nh = Math.min(70, (y1 - y0) * 0.12);
    return { y0, y1, nc, nh, neck: (y) => nc + ((y - nc) / ((y1 - y0) / 2)) * nh };
  };
  return { axisY, all, maxAbs, ups, dns, fBuy: funnelOf(true), fSell: funnelOf(false), showBuy: state.side !== 'sell', showSell: state.side !== 'buy' };
}
const slotY = (L, i, n, buy) => (buy ? TOP + 12 + ((i + 0.5) / n) * (L.axisY - TOP - 24) : L.axisY + 12 + ((i + 0.5) / n) * (H - L.axisY - 50));

/** One stock's line: its real path today, bent so that it ends at its own slot in the funnel. */
function pathD(L, pts, i, n, buy) {
  const room = buy ? L.axisY - TOP - 20 : H - L.axisY - 50;
  const x0 = 24; const x1 = FX1; const last = pts.length - 1 || 1;
  const ey = slotY(L, i, n, buy); const end = pts[pts.length - 1]; const wig = room * 0.35;
  let d = '';
  pts.forEach((v, k) => {
    const t = k / last; const x = x0 + t * (x1 - x0);
    let y = L.axisY + (ey - L.axisY) * t ** 1.6 - ((v - end * t) / L.maxAbs) * wig;
    y = buy ? Math.max(TOP, Math.min(L.axisY, y)) : Math.min(H - 20, Math.max(L.axisY, y));
    d += `${k ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
  });
  const ny = (buy ? L.fBuy : L.fSell).neck(ey);
  d += ` C ${FX1 + 60} ${ey.toFixed(1)}, ${FX2 - 50} ${ny.toFixed(1)}, ${FX2} ${ny.toFixed(1)}`;
  return d;
}

/** A dot that keeps travelling along a line, for the live flow. */
const dot = (href, i, color, r = 2.6) => `<circle r="${r}" fill="${color}"><animateMotion dur="${(4 + hash(i + 7) * 4).toFixed(2)}s" begin="-${(hash(i) * 8).toFixed(2)}s" repeatCount="indefinite"><mpath href="#${href}"/></animateMotion></circle>`;

/** Changes that need the whole board drawn again (anything else is updated in place by liveUpdate). */
export function structureKey(data, state) {
  return [data.builtAt, state.side, state.sector, state.sort, state.motion].join('|');
}

function flash(el, text, rising) {
  if (!el) return;
  const node = el.firstChild && el.firstChild.nodeType === 3 ? el.firstChild : el; // keeps a rank chip that follows the number
  if (node.textContent === text) return;
  node.textContent = text;
  el.classList.remove('of-flash-up', 'of-flash-down');
  void el.offsetWidth; // restart the flash animation
  el.classList.add(rising ? 'of-flash-up' : 'of-flash-down');
}

/** A live tick: move every line to its new end and update the numbers, without restarting the flowing dots. */
export function liveUpdate(root, data, state) {
  const L = layoutOf(data, state);
  [[L.ups, true], [L.dns, false]].forEach(([list, buy]) => list.forEach(([sym], i) => {
    const el = root.querySelector(`path[data-sym="${CSS.escape(sym)}"]`);
    if (el) el.setAttribute('d', pathD(L, data.paths[sym], i, list.length, buy));
  }));
  const prev = new Map(data.prevChange || []);
  data.picks.forEach((p) => {
    const rising = p.change >= (prev.get(p.symbol) ?? p.change);
    root.querySelectorAll(`[data-chg="${CSS.escape(p.symbol)}"]`).forEach((el) => {
      flash(el, pc(p.change), rising);
      el.classList.toggle('of-gt', p.change >= 0); el.classList.toggle('of-rt', p.change < 0);
    });
    root.querySelectorAll(`[data-px="${CSS.escape(p.symbol)}"]`).forEach((el) => flash(el, `₹${inr(p.price)}`, rising));
  });
  data.sectors.forEach((s) => { const el = root.querySelector(`[data-sec="${CSS.escape(s.name)}"]`); if (el) flash(el, pc(s.avg), s.avg >= 0); });
  flash(root.querySelector('[data-count="up"]'), String(data.counts.up), true);
  flash(root.querySelector('[data-count="down"]'), String(data.counts.down), false);
}

/** Returns the board's HTML. `c(name)` reads a colour token. */
export function boardHtml(data, state, c) {
  const svg = []; const html = [];
  const L = layoutOf(data, state);
  const { showBuy, showSell, axisY } = L;
  const { up: upCount, down: downCount } = data.counts;
  const top = TOP;
  const ROWX = 40; const ROWW = 330; const ROWH = 40;
  const motion = state.motion !== false;

  // histogram of today's moves + the best sector + the counts
  const bins = []; for (let x = -8; x < 8; x += 0.25) bins.push({ x, n: 0 });
  data.stocks.forEach(([, ch]) => { const k = Math.max(0, Math.min(bins.length - 1, Math.floor((ch + 8) / 0.25))); bins[k].n += 1; });
  const hm = Math.max(1, ...bins.map((b) => b.n));
  bins.forEach((b, i) => { const bh = (b.n / hm) * 70; svg.push(`<rect x="${40 + i * 2.6}" y="${130 - bh}" width="1.8" height="${bh}" fill="${c(b.x >= 0 ? '--of-g' : '--of-r')}"/>`); });
  const best = data.sectors[0];
  if (best) html.push(`<div class="of-abs of-hist-title" style="left:240px;top:34px" title="Best sector today: ${esc(best.name)}"><span class="${best.avg >= 0 ? 'of-gt' : 'of-rt'}">${best.avg >= 0 ? '↗' : '↘'}</span><span class="nm">${esc(best.name)}</span><span class="${best.avg >= 0 ? 'of-gt' : 'of-rt'}">${pc(best.avg)}</span></div>`);
  html.push(`<div class="of-abs of-cnt" style="left:300px;top:74px"><small>▲ UP TODAY</small><b class="of-gt" data-count="up">${upCount}</b></div><div class="of-abs of-cnt" style="left:440px;top:74px"><small>▼ DOWN</small><b class="of-rt" data-count="down">${downCount}</b></div>`);
  if (showBuy) svg.push(`<rect x="10" y="${top}" width="5" height="${axisY - top - 8}" rx="2" fill="${c('--of-g')}"/>`);
  if (showSell) svg.push(`<rect x="10" y="${axisY + 8}" width="5" height="${H - axisY - 38}" rx="2" fill="${c('--of-r')}"/>`);

  // every stock's real path today, from the 0 line into the funnel, with dots that keep flowing along them
  const { all, ups, dns } = L;
  let pathNo = 0;
  const funnels = {};
  [[ups, true], [dns, false]].forEach(([list, buy]) => {
    if ((buy && !showBuy) || (!buy && !showSell)) return;
    list.forEach(([sym], i) => {
      const id = `ofp-${pathNo}`; pathNo += 1;
      svg.push(`<path id="${id}" data-sym="${esc(sym)}" d="${pathD(L, data.paths[sym], i, list.length, buy)}" fill="none" stroke="${c(buy ? '--of-g-path' : '--of-r-path')}" stroke-width="0.9"/>`);
      if (motion && i % 2 === 0) svg.push(dot(id, pathNo, c(buy ? '--of-g' : '--of-r')));
    });
    const { y0, y1, nc, nh } = buy ? L.fBuy : L.fSell;
    funnels[buy ? 'buy' : 'sell'] = { nc, nh, list };
    const wall = (from, to) => `M${FX1 - 6} ${from} H${FX1} C ${FX1 + 60} ${from}, ${FX2 - 50} ${to}, ${FX2} ${to} H${FX2 + 10}`;
    svg.push(`<path d="${wall(y0, nc - nh)} ${wall(y1, nc + nh)}" stroke="${c('--of-text')}" stroke-width="2.5" fill="none"/>`);
    svg.push(`<line x1="${FX2}" x2="${FX2}" y1="${nc - nh}" y2="${nc + nh}" stroke="${c(buy ? '--of-g' : '--of-r')}" stroke-width="4" stroke-linecap="round"/>`);
  });

  // sector rows on top of the paths
  const pos = data.sectors.filter((s) => s.avg >= 0); const neg = data.sectors.filter((s) => s.avg < 0).sort((a, b) => b.avg - a.avg);
  const rowHtml = (s, y) => {
    const n = s.count || 1; const flat = n - s.up - s.down;
    return `<button type="button" class="of-abs of-row ${state.sector === s.name ? 'on' : ''}" data-sector="${esc(s.name)}" aria-pressed="${state.sector === s.name}" title="${esc(s.name)}: ${s.up} rose, ${s.down} fell" style="left:${ROWX}px;top:${y}px;width:${ROWW}px;height:${ROWH}px"><span class="nm">${esc(s.name)}</span><span class="${s.avg >= 0 ? 'of-gt' : 'of-rt'}" data-sec="${esc(s.name)}">${pc(s.avg)}</span><span class="mix"><i style="width:${(s.up / n) * 100}%;background:var(--of-g)"></i><i style="width:${(flat / n) * 100}%;background:var(--of-border)"></i><i style="width:${(s.down / n) * 100}%;background:var(--of-r)"></i></span></button>`;
  };
  if (showBuy) pos.forEach((s, i) => { const y = top + 6 + i * (ROWH + 1); if (y + ROWH < axisY - 4) html.push(rowHtml(s, y)); });
  if (showSell) neg.forEach((s, i) => { const y = axisY + 10 + i * (ROWH + 1); if (y + ROWH < H - 20) html.push(rowHtml(s, y)); });

  // the 0 line with the stage counts
  const checkedCount = ranked(data, 'buy', state).length + ranked(data, 'sell', state).length;
  svg.push(`<line x1="20" x2="${FX2 + 40}" y1="${axisY}" y2="${axisY}" stroke="${c('--of-text')}" stroke-width="2"/><circle cx="${FX1}" cy="${axisY}" r="5" fill="${c('--of-text')}"/><circle cx="${FX2}" cy="${axisY}" r="5" fill="${c('--of-text')}"/>`);
  html.push(`<div class="of-abs of-ax" style="left:26px;top:${axisY - 28}px">0</div><div class="of-abs of-ax" style="left:${FX1 - 44}px;top:${axisY - 28}px">${all.length}</div><div class="of-abs of-ax" style="left:${FX2 - 30}px;top:${axisY - 28}px">${checkedCount}</div>`);
  Object.entries(funnels).forEach(([side, fn]) => {
    const n = ranked(data, side, state).length;
    html.push(`<div class="of-abs of-neck ${side === 'buy' ? 'of-gt' : 'of-rt'}" style="left:${FX1 + 4}px;top:${(fn.nc - 12).toFixed(0)}px">${n} checked →</div>`);
  });

  // right side: tiles and cards for each side
  const RX = 575; const halfH = Math.floor((H - 64) / 2); const halves = [];
  if (showBuy) halves.push(['buy', 20]);
  if (showSell) halves.push(['sell', showBuy ? 20 + halfH + 24 : 20]);
  if (showBuy && showSell) {
    const dy = 20 + halfH + 12;
    svg.push(`<path d="M${FX2} ${axisY} C ${FX2 + 30} ${axisY}, ${RX - 40} ${dy}, ${RX} ${dy} H ${W - 14}" stroke="${c('--of-text')}" stroke-width="2.5" fill="none"/>`);
  }
  const COLS = [[RX, 88, 'k1', 8], [RX + 96, 114, 'k2', 5], [RX + 218, 122, 'k3', 5], [RX + 348, 140, 'k4', 3]];
  const CARDX = RX + 498; const CARDW = W - CARDX - 16;
  halves.forEach(([side, y0]) => {
    const list = ranked(data, side, state); const buy = side === 'buy'; const sideCls = buy ? 'of-buy' : 'of-sell';
    const groups = { k4: list.slice(0, 3), k3: list.slice(3, 8), k2: list.slice(8, 13), k1: list.slice(13, 21) };
    const fn = funnels[side]; const slotOf = new Map((fn?.list || []).map(([sym], i) => [sym, i]));
    let wi = 0; const wires = Object.values(groups).reduce((a, b) => a + b.length, 0) || 1;
    const placed = { k1: [], k2: [], k3: [], k4: [] };
    const wire = (d, i, r = 3, strong = false) => {
      const wid = `ofw-${side}-${i}`;
      svg.push(`<path id="${wid}" d="${d}" fill="none" stroke="${c(buy ? '--of-g-wire' : '--of-r-wire')}" stroke-width="${strong ? 1.6 : 1.2}"/>`);
      if (motion) svg.push(dot(wid, i + (buy ? 500 : 900), c(buy ? '--of-g' : '--of-r'), r));
    };
    COLS.forEach(([x, w, k, n]) => {
      const gap = 7; const th = (halfH - gap * (n - 1)) / n;
      groups[k].forEach((p, i) => {
        const y = y0 + i * (th + gap);
        const chartH = Math.max(0, th - (k === 'k4' ? 138 : k === 'k3' ? 118 : k === 'k2' ? 92 : 64));
        const cls = p.change >= 0 ? 'of-gt' : 'of-rt';
        const name = short(p.symbol); const base = { k1: 17, k2: 20, k3: 20, k4: 24 }[k];
        const fit = Math.max(17, Math.min(base, (w - (k === 'k4' ? 20 : 18)) / (name.length * 0.68)));
        const nameEl = `<span class="s"${fit < base ? ` style="font-size:${fit.toFixed(1)}px"` : ''}>${name}</span>`;
        let inner = k === 'k4'
          ? `${nameEl}<span class="c ${cls} of-flex" data-chg="${p.symbol}">${pc(p.change)}<span class="rk">${String(i + 1).padStart(2, '0')}</span></span>`
          : `${nameEl}<span class="c ${cls}" data-chg="${p.symbol}">${pc(p.change)}</span>`;
        const typ = data.nse?.typical;
        if (k !== 'k1') {
          const kp = p.kept ? Math.round(p.kept.pct) : null;
          inner += `<span class="kept" title="${esc(keptTitle(p, typ))}">KEPT ${kp == null ? '–' : `${kp}%`}</span>`;
        }
        if (k === 'k3' || k === 'k4') inner += `<span class="chip ${p.close > p.vwap ? 'of-gt' : 'of-rt'}">${p.close > p.vwap ? 'VWAP ▲' : 'VWAP ▼'}</span>`;
        if (k !== 'k1' && chartH > 30) inner += `<span class="of-chart">${vap(p, w - 20, chartH, c)}</span>`;
        html.push(`<button type="button" class="of-abs of-tile ${k} ${sideCls}" data-sym="${p.symbol}" title="${esc(p.name)}: ${pc(p.change)} today" style="left:${x}px;top:${y}px;width:${w}px;height:${th}px">${inner}</button>`);
        placed[k].push({ x, y, w, h: th });
        // this stock's own line: from its slot at the funnel mouth, through the neck, to its tile
        if (fn) {
          const si = slotOf.get(p.symbol);
          const sy = si === undefined ? fn.nc : slotY(L, si, fn.list.length, buy);
          const ny = fn.nc + ((wi + 0.5) / wires - 0.5) * 2 * fn.nh * 0.9; wi += 1;
          wire(`M${FX1} ${sy.toFixed(1)} C ${FX1 + 60} ${sy.toFixed(1)}, ${FX2 - 50} ${ny.toFixed(1)}, ${FX2} ${ny.toFixed(1)} C ${FX2 + 30} ${ny.toFixed(1)}, ${x - 30} ${(y + 24).toFixed(1)}, ${x} ${(y + 24).toFixed(1)}`, wi, 3, true);
        }
      });
    });
    const ch = (halfH - 2 * 10) / 3;
    // the flow carries on between the columns, and from the top three into their cards
    const link = (a, b, i) => wire(`M${a.x + a.w} ${(a.y + a.h / 2).toFixed(1)} C ${a.x + a.w + 14} ${(a.y + a.h / 2).toFixed(1)}, ${b.x - 14} ${(b.y + b.h / 2).toFixed(1)}, ${b.x} ${(b.y + b.h / 2).toFixed(1)}`, i, 2.6);
    let li = 100;
    [['k1', 'k2'], ['k2', 'k3'], ['k3', 'k4']].forEach(([from, to]) => {
      const A = placed[from]; const Bc = placed[to];
      if (!Bc.length) return;
      A.forEach((a, i) => { link(a, Bc[Math.min(Bc.length - 1, Math.floor((i * Bc.length) / A.length))], li); li += 1; });
    });
    placed.k4.forEach((a, i) => { link(a, { x: CARDX, y: y0 + i * (ch + 10), w: 0, h: ch }, li); li += 1; });
    groups.k4.forEach((p, i) => {
      const z = p.zone ? `${inr(p.zone.low)}–${inr(p.zone.high)}` : 'none open';
      const lv = buy
        ? [['S1', p.sup == null ? 'none' : inr(p.sup)], ['ZONE', z], ['RES', p.res == null ? 'none above' : inr(p.res)]]
        : [['R1', p.res == null ? 'none' : inr(p.res)], ['ZONE', z], ['SUP', p.sup == null ? 'none below' : inr(p.sup)]];
      const abs = p.prevClose ? p.price - p.prevClose : null;
      const cls = p.change >= 0 ? 'of-gt' : 'of-rt';
      html.push(`<button type="button" class="of-abs of-card ${sideCls}" data-sym="${p.symbol}" style="left:${CARDX}px;top:${y0 + i * (ch + 10)}px;width:${CARDW}px;height:${ch}px">
        <span class="hd"><span class="av">${short(p.symbol).slice(0, 2)}</span><span class="who"><span class="sym">${short(p.symbol)}</span><span class="nm">${esc(p.name)}</span><span class="px"><span data-px="${p.symbol}">₹${inr(p.price)}</span> <span class="${cls}">${abs == null ? '' : `${abs >= 0 ? '+' : '−'}${inr(Math.abs(abs))}`}</span></span></span></span>
        <span class="mid"><span class="pill">${buy ? 'BUYERS AHEAD' : 'SELLERS AHEAD'}</span><span class="bigc ${cls}" data-chg="${p.symbol}">${pc(p.change)}</span>${ring(p, c)}</span>
        <span class="lv">${lv.map(([a, b]) => `<span><small>${a}</small>${b}</span>`).join('')}</span>
        <span class="real"><span title="${esc(keptTitle(p, data.nse?.typical))}">${p.kept ? `KEPT ${Math.round(p.kept.pct)}%${data.nse?.typical != null ? ` · TYPICAL ${Math.round(data.nse.typical)}%` : ''}` : 'KEPT unavailable'}${p.deals?.list.length ? ` · ${p.deals.list.length} BIG DEAL${p.deals.list.length > 1 ? 'S' : ''}` : ''}</span><span>Real data</span></span></button>`);
    });
    if (!list.length) html.push(`<div class="of-abs of-empty" style="left:${RX}px;top:${y0 + 20}px">No stock from this sector was checked on this side today.</div>`);
  });

  return `<svg class="of-layer" viewBox="0 0 ${W} ${H}" aria-hidden="true">${svg.join('')}</svg>${html.join('')}`;
}
