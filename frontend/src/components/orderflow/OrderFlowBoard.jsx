import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Loader2, RefreshCw, X } from 'lucide-react';
import marketService from '../../services/marketService';
import { boardHtml, liveUpdate, structureKey, ranked, pc, short, W, H } from './drawBoard';
import { applyTick } from './liveTick';
import { prefersReducedMotion } from '../../utils/webgl';
import '../../styles/orderflow.css';

const LIVE_MS = 5 * 1000; // live prices while the market is open
const CLOSED_MS = 60 * 1000; // when closed: look once a minute, so the board wakes up by itself at 9:15
const FULL_MS = 60 * 1000; // the checks (score, VWAP, zones) are worked out again every minute
const WIDE_ENOUGH = 980; // below this the board would be too small to read, so a plain list is shown instead

const inr = (n) => (n == null ? '–' : n.toLocaleString('en-IN', { maximumFractionDigits: 2 }));
const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', second: '2-digit' }) : '');
const timeText = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '');

/**
 * Tip Check → Order flow: where buyers and sellers were stronger today across the Nifty 500, from real 5-minute
 * candles. Facts about today, never a tip. The data comes from /api/markets/order-flow; when it is unavailable the
 * page says so and shows nothing made up.
 */
export default function OrderFlowBoard() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [state, setState] = useState(() => ({ side: 'all', sector: '', sort: 'score', motion: !prefersReducedMotion() }));
  const [picked, setPicked] = useState(null);
  const [wide, setWide] = useState(true);
  const [themeTick, setThemeTick] = useState(0);
  const rootRef = useRef(null);
  const frameRef = useRef(null);
  const canvasRef = useRef(null);
  const closeRef = useRef(null);
  const drawn = useRef({ key: '', theme: -1 });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const fresh = await marketService.getOrderFlow();
      const ups = fresh.stocks.filter(([, ch]) => ch > 0).sort((x, y) => y[1] - x[1]).map(([sym]) => sym);
      const dns = fresh.stocks.filter(([, ch]) => ch < 0).sort((x, y) => x[1] - y[1]).map(([sym]) => sym);
      // the board's layout is fixed until the next full build; live ticks only move lines and numbers
      setData({ ...fresh, order: { ups, dns }, layoutShare: fresh.counts.up / ((fresh.counts.up + fresh.counts.down) || 1) });
      setError(null);
    } catch (err) {
      setError(err.userMessage || 'Order flow data is unavailable right now.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Live: every stock's price every 5 seconds while the market is open (once a minute when closed, to notice the open)
  const open = !!data?.marketOpen;
  const hasData = !!data;
  useEffect(() => {
    if (!hasData) return undefined;
    let stop = false;
    const tick = async () => {
      if (document.hidden) return;
      try {
        const t = await marketService.getOrderFlowLive();
        if (stop) return;
        setData((d) => applyTick(d, t));
        if (t.marketOpen && !open) load(); // the market just opened: work out the checks again
      } catch { /* keep the last real numbers; the next tick tries again */ }
    };
    const id = setInterval(tick, open ? LIVE_MS : CLOSED_MS);
    return () => { stop = true; clearInterval(id); };
  }, [hasData, open, load]);

  // The checks themselves every minute while the market is open
  useEffect(() => {
    if (!open) return undefined;
    const id = setInterval(() => { if (!document.hidden) load(); }, FULL_MS);
    return () => clearInterval(id);
  }, [open, load]);

  // Redraw when the visitor switches light / dark or the accent colour
  useEffect(() => {
    const mo = new MutationObserver(() => setThemeTick((t) => t + 1));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-palette'] });
    return () => mo.disconnect();
  }, []);

  // Fit the fixed-size board to the space available
  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame) return undefined;
    const fit = () => {
      const width = frame.clientWidth;
      setWide(width >= WIDE_ENOUGH);
      const s = width / W;
      if (canvasRef.current) canvasRef.current.style.transform = `scale(${s})`;
      frame.style.height = width >= WIDE_ENOUGH ? `${H * s}px` : 'auto';
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(frame);
    return () => ro.disconnect();
  }, [data]);

  // Draw the board
  useLayoutEffect(() => {
    if (!data || !wide || !canvasRef.current || !rootRef.current) return;
    const styles = getComputedStyle(rootRef.current);
    const c = (name) => styles.getPropertyValue(name).trim();
    const key = structureKey(data, state);
    if (drawn.current.key === key && drawn.current.theme === themeTick && canvasRef.current.firstChild) {
      liveUpdate(canvasRef.current, data, state); // a live tick: lines and numbers move, the flowing dots keep going
      return;
    }
    canvasRef.current.innerHTML = boardHtml(data, state, c);
    drawn.current = { key, theme: themeTick };
  }, [data, state, wide, themeTick]);

  const onBoardClick = (e) => {
    const t = e.target.closest('[data-sym]');
    if (t) { setPicked(t.dataset.sym); return; }
    const row = e.target.closest('[data-sector]');
    if (row) setState((s) => ({ ...s, sector: s.sector === row.dataset.sector ? '' : row.dataset.sector }));
  };

  const pick = useMemo(() => data?.picks.find((p) => p.symbol === picked) || null, [data, picked]);
  useEffect(() => {
    if (!pick) return undefined;
    closeRef.current?.focus();
    const onKey = (e) => { if (e.key === 'Escape') setPicked(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pick]);

  if (loading && !data) {
    return (
      <div className="of-root of-state" ref={rootRef} role="status">
        <Loader2 size={20} className="spinner" aria-hidden="true" />
        <span>Gathering today’s order flow for every Nifty 500 stock. The first time takes about half a minute.</span>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="of-root of-state" ref={rootRef} role="alert">
        <span>{error || 'Order flow data is unavailable right now.'} Nothing is shown instead of made-up numbers.</span>
        <button type="button" className="btn-editorial" onClick={load}><RefreshCw size={15} aria-hidden="true" /> Try again</button>
      </div>
    );
  }

  return (
    <div className="of-root" ref={rootRef}>
      <p className="of-status">
        <span className={`of-dot ${data.marketOpen ? 'live' : ''}`} aria-hidden="true" />
        <b>{data.marketOpen ? 'LIVE' : 'Market closed'}</b>
        <span aria-live="off">
          {data.marketOpen
            ? `Prices update every 5 seconds · last ${clock(data.asOf)} IST · checks every minute · ${data.source}`
            : `Prices of ${timeText(data.asOf)} IST (last close) · live updates start at 9:15 am IST · ${data.source}`}
        </span>
        <button type="button" className="of-refresh" onClick={load} disabled={loading} aria-label="Refresh now">
          {loading ? <Loader2 size={15} className="spinner" aria-hidden="true" /> : <RefreshCw size={15} aria-hidden="true" />}
        </button>
      </p>

      <div className="of-filters" role="group" aria-label="Filters">
        {[['all', 'All'], ['buy', '▲ Buyers ahead'], ['sell', '▼ Sellers ahead']].map(([v, label]) => (
          <button key={v} type="button" className="of-btn" aria-pressed={state.side === v} onClick={() => setState((s) => ({ ...s, side: v }))}>{label}</button>
        ))}
        <label className="of-lb" htmlFor="of-sector">Sector</label>
        <select id="of-sector" className="of-select" value={state.sector} onChange={(e) => setState((s) => ({ ...s, sector: e.target.value }))}>
          <option value="">All sectors</option>
          {data.sectors.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}
        </select>
        <label className="of-lb" htmlFor="of-sort">Sort</label>
        <select id="of-sort" className="of-select" value={state.sort} onChange={(e) => setState((s) => ({ ...s, sort: e.target.value }))}>
          <option value="score">Strongest flow</option>
          <option value="move">Biggest move</option>
          <option value="volume">Most volume vs usual</option>
        </select>
      </div>

      <div className="of-frame" ref={frameRef}>
        {wide
          ? <div className="of-canvas" ref={canvasRef} onClick={onBoardClick} />
          : <NarrowList data={data} state={state} onPick={setPicked} />}
      </div>

      <div className="of-explain">
        <div><h3>How to read it</h3><p>Left: every stock’s real path today, from yesterday’s close (the line marked 0) into the funnel. Green rose, red fell. Sectors sit on top with their average move. Right: the checked stocks where buying or selling was strongest, best first. Click any stock to see its checks.</p></div>
        <div><h3>The score and the checks</h3><p>The ring is the share of today’s volume that was buying (or selling), estimated from 5-minute candles. Checks: price vs VWAP, price vs the busiest price, buying share, last hour. The order book is unknown (no free data). Zone is the nearest open order block from daily candles; S1 / R1 are the nearest swing low / high of the last 60 days.</p></div>
        <div><h3>What this is not</h3><p><b>Not a buy or sell signal.</b> “Buyers ahead” means buyers were stronger today, measured. It says nothing about tomorrow. Buying and selling volumes are estimates from candles, not real trade data. StockSee is not a SEBI-registered adviser.</p></div>
      </div>

      {pick && (
        <div className="of-modal-back" onClick={() => setPicked(null)}>
          <div className="of-modal" role="dialog" aria-modal="true" aria-labelledby="of-modal-title" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="of-close" ref={closeRef} onClick={() => setPicked(null)} aria-label="Close"><X size={18} /></button>
            <h2 id="of-modal-title">{short(pick.symbol)} <span className={pick.change >= 0 ? 'of-gt' : 'of-rt'}>{pc(pick.change)}</span></h2>
            <p className="of-sub">{pick.name} · {pick.industry}</p>
            <ul className="of-checks">
              {pick.checks.map((c) => (
                <li key={c.key}>
                  <span className={c.pass === null ? 'un' : c.pass ? 'ok' : 'no'} aria-label={c.pass === null ? 'unknown' : c.pass ? 'agrees' : 'does not agree'}>{c.pass === null ? '?' : c.pass ? '✓' : '✕'}</span>
                  <span>{c.label}</span><span>{c.actual}</span>
                </li>
              ))}
            </ul>
            <p>Today’s VWAP ₹{inr(pick.vwap)} · busiest price ₹{inr(pick.poc)} · volume {pick.volumeRatio ?? '–'}× usual · {pick.score}% {pick.side === 'buy' ? 'buying' : 'selling'} (estimate)</p>
            <p>Nearest order block zone: {pick.zone ? `₹${inr(pick.zone.low)} – ₹${inr(pick.zone.high)}` : 'none open'}. Swing low ₹{inr(pick.sup)} · swing high ₹{inr(pick.res)}.</p>
            <p><b>History check:</b> {pick.past.tested
              ? `in the last year price came back to this stock's order block zones ${pick.past.tested} times: it bounced ${pick.past.bounced} times and broke through ${pick.past.broke} times.`
              : "in the last year price did not come back to any of this stock's order block zones."}</p>
            <p className="of-sub">Facts about the past, not a tip.</p>
          </div>
        </div>
      )}
    </div>
  );
}

/** For narrow windows: the same checked stocks as a plain list. */
function NarrowList({ data, state, onPick }) {
  const sides = state.side === 'all' ? ['buy', 'sell'] : [state.side];
  return (
    <div className="of-narrow">
      <p className="of-sub">The full board needs a wider window. Here are the strongest stocks on each side.</p>
      {sides.map((side) => (
        <section key={side} aria-label={side === 'buy' ? 'Buyers ahead' : 'Sellers ahead'}>
          <h3 className={side === 'buy' ? 'of-gt' : 'of-rt'}>{side === 'buy' ? `▲ Buyers ahead · ${data.counts.up} up today` : `▼ Sellers ahead · ${data.counts.down} down today`}</h3>
          {ranked(data, side, state).slice(0, 8).map((p) => (
            <button key={p.symbol} type="button" className={`of-nrow ${side === 'buy' ? 'of-buy' : 'of-sell'}`} onClick={() => onPick(p.symbol)}>
              <span className="sym">{short(p.symbol)}</span>
              <span className={p.change >= 0 ? 'of-gt' : 'of-rt'}>{pc(p.change)}</span>
              <span className="score">{p.score}% {side === 'buy' ? 'buying' : 'selling'}</span>
            </button>
          ))}
        </section>
      ))}
    </div>
  );
}
