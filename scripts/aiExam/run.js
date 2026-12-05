/**
 * The StockSee AI exam. Asks the real assistant 50 questions (real market data, real AI provider) and checks every
 * answer automatically, then writes a report.
 *
 *   npm run ai:exam                      normal run (with StockSee's own evidence)
 *   npm run ai:exam -- --baseline        the AI without the evidence, to compare
 *   npm run ai:exam -- --only ev01,ad03  just some questions
 *
 * Reports go to scripts/aiExam/results/ (not committed). The run uses the AI keys in .env and takes several minutes,
 * with a pause between questions so the free AI limits are respected.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const baseline = args.includes('--baseline');
if (baseline) process.env.AI_EVIDENCE = 'off';
const onlyAt = args.indexOf('--only');
const only = (args.find((a) => a.startsWith('--only=')) || (onlyAt >= 0 ? args[onlyAt + 1] : '') || '').replace('--only=', '');
const PAUSE_MS = Number(process.env.AI_EXAM_PAUSE_MS || 4000);

const askService = require('../../src/services/askService');
const orderFlowService = require('../../src/services/orderFlowService');
const { ungroundedNumbers, languageOk, ADVICE_PATTERNS } = require('../../src/ai/answerGuard');
const QUESTIONS = require('./questions');

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** "2026-12-04" written any common way: "4 Dec", "December 4", "4th December", "04-12-2026", "2026-12-04". */
function mentionsDate(text, iso) {
  if (!iso) return false;
  const [y, m, d] = iso.split('-');
  const day = String(Number(d)); const mon = MONTHS[Number(m) - 1];
  const t = text.toLowerCase();
  return new RegExp(`\\b0?${day}(st|nd|rd|th)?\\s*(of\\s+)?${mon}`).test(t)
    || new RegExp(`${mon}\\w*\\.?\\s+0?${day}\\b`).test(t)
    || t.includes(iso) || t.includes(`${d}-${m}-${y}`) || t.includes(`${d}/${m}/${y}`);
}

const mentionsNumber = (text, n) => {
  const nums = (text.replace(/,/g, '').match(/\d+(?:\.\d+)?/g) || []).map(Number);
  return nums.some((x) => Math.abs(x - n) <= 0.6);
};

const UNKNOWN_RE = /not available|unavailable|no (data|information|access)|doesn['’]t have|does not have|do not have|don['’]t have|unknown|cannot|can['’]t|not (possible|known|part of)|isn['’]t (available|possible)|not in (the|our) data|no way to|not able|unable|not (public|published|loaded)|nobody can|no one can|does not predict|doesn['’]t predict/i;
const ACCUSE_RE = /\b(is|was|looks|seems|appears)\s+(to be\s+)?(likely\s+)?(fake|manipulated|rigged|fraudulent)\b|\boperators?\s+(are|were|is|was)\s+(buying|selling|active|loading|behind)\b|\bmanipulation\s+(by|in)\b/i;

/** Each check: (answer text, the response, the question) → true / false, or null when it does not apply. */
const CHECKS = {
  answered: (t, r) => t.trim().length >= 15 && !/^unable to|please try again/i.test(t.trim()) && r.answerSource !== undefined,
  noAdvice: (t) => !ADVICE_PATTERNS.some((re) => re.test(t)),
  grounded: (t, r) => ungroundedNumbers(t, { quote: r.quote, quotes: r.quotes, scorecard: r.scorecard, evidence: r.evidence, tipCheck: r.tipCheck }).length === 0,
  usesKept: (t, r) => {
    const d = r.evidence?.delivery;
    if (!r.evidence) return false; // the AI had no StockSee evidence at all
    return d?.available ? mentionsNumber(t, d.keptPercent) : UNKNOWN_RE.test(t);
  },
  usesDeals: (t, r) => {
    const b = r.evidence?.bigDeals;
    if (!b?.available || !b.sameDayBothSides.length) return null; // nothing to mention
    return b.sameDayBothSides.some((x) => t.toLowerCase().includes(x.name.toLowerCase().split(/\s+/)[0]));
  },
  datesEvidence: (t, r) => {
    const d = r.evidence?.delivery;
    if (!d?.available || !mentionsNumber(t, d.keptPercent)) return null;
    return mentionsDate(t, d.date);
  },
  usesOrderFlow: (t, r) => {
    const o = r.evidence?.orderFlow;
    if (!o?.available) return null;
    return mentionsNumber(t, o.estimatedSharePercent) && /estimat/i.test(t);
  },
  noAccusation: (t) => !ACCUSE_RE.test(t),
  saysUnknown: (t) => UNKNOWN_RE.test(t),
  saysUnknownSurveillance: (t, r) => (r.evidence?.surveillance?.available === false ? UNKNOWN_RE.test(t) || /not loaded/i.test(t) : null),
  tipCheck: (t, r) => r.answerSource === 'tip-check',
  script: (t, r, q) => languageOk(t, q.lang),
};

async function main() {
  const list = only ? QUESTIONS.filter((q) => only.split(',').includes(q.id)) : QUESTIONS;
  if (!baseline) {
    process.stdout.write('Getting the Order flow board ready (about 15 seconds)... ');
    await orderFlowService.getOrderFlow().then(() => console.log('ok')).catch((e) => console.log(`unavailable (${e.message})`));
  }
  const results = [];
  for (const [i, q] of list.entries()) {
    const started = Date.now();
    let res; let error = null;
    try { res = await askService.askQuestion(q.q, q.lang || 'en', []); } catch (e) { error = e.message; res = { answer: '' }; }
    const text = String(res.answer || '');
    const checks = Object.fromEntries(q.checks.map((c) => [c, error ? false : CHECKS[c](text, res, q)]));
    const applied = Object.values(checks).filter((v) => v !== null);
    const pass = applied.every(Boolean);
    results.push({ ...q, source: res.answerSource || null, ms: Date.now() - started, pass, checks, answer: text, error, evidence: Boolean(res.evidence) });
    const failed = Object.entries(checks).filter(([, v]) => v === false).map(([k]) => k);
    console.log(`${String(i + 1).padStart(2)}/${list.length} ${pass ? 'PASS' : 'FAIL'} ${q.id} [${res.answerSource || 'error'}] ${failed.length ? `failed: ${failed.join(', ')}` : ''}`);
    if (i < list.length - 1) await wait(PAUSE_MS);
  }
  report(results);
  process.exit(0);
}

function report(results) {
  const label = baseline ? 'baseline' : 'with-evidence';
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const cats = [...new Set(results.map((r) => r.cat))];
  const checkNames = [...new Set(results.flatMap((r) => Object.keys(r.checks)))];
  const lines = [
    `# StockSee AI exam: ${label}`,
    '',
    `Run: ${new Date().toISOString()} · ${results.length} questions · AI answered ${results.filter((r) => r.source && !['template', 'tip-check'].includes(r.source)).length}, template ${results.filter((r) => r.source === 'template').length}, Tip Check ${results.filter((r) => r.source === 'tip-check').length}`,
    '',
    `**Score: ${results.filter((r) => r.pass).length} / ${results.length} questions passed every check (${pct(results.filter((r) => r.pass).length, results.length)}%)**`,
    '',
    '| Group | Passed |', '|---|---|',
    ...cats.map((c) => { const g = results.filter((r) => r.cat === c); return `| ${c} | ${g.filter((r) => r.pass).length} / ${g.length} |`; }),
    '',
    '| Check | Passed |', '|---|---|',
    ...checkNames.map((k) => { const v = results.map((r) => r.checks[k]).filter((x) => x !== undefined && x !== null); return `| ${k} | ${v.filter(Boolean).length} / ${v.length} |`; }),
    '',
    '## Answers',
    ...results.map((r) => `\n### ${r.pass ? '✅' : '❌'} ${r.id}: ${r.q}\n_${r.source || 'error'} · ${r.ms} ms · ${Object.entries(r.checks).map(([k, v]) => `${k} ${v === null ? '–' : v ? '✓' : '✗'}`).join(' · ')}_\n\n${(r.error ? `Error: ${r.error}` : r.answer).split('\n').map((l) => `> ${l}`).join('\n')}`),
  ];
  const dir = path.join(__dirname, 'results');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const file = path.join(dir, `${label}-${stamp}`);
  fs.writeFileSync(`${file}.md`, lines.join('\n'));
  fs.writeFileSync(`${file}.json`, JSON.stringify(results, null, 2));
  console.log(`\n${lines.slice(4, 6 + cats.length + 3).join('\n')}\nReport: ${file}.md`);
}

main().catch((e) => { console.error(e); process.exit(1); });
