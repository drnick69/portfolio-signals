// ─── calibration-summary.mjs ──────────────────────────────────────────────────
// Rolls signals_with_returns.jsonl up into a single pre-computed JSON that the
// dashboard's Calibration tab can fetch and render directly. No client-side
// aggregation over thousands of rows.
//
// Output: docs/history/calibration.json
//
// Structure:
//   {
//     generated_at, signal_count, date_range,
//     per_ticker: {
//       NOW: {
//         n, data_through,
//         layers: {
//           tactical:   { native_horizon, buckets: [...], scatter: [...], hit_rate, mean_return, n_scored },
//           positional: { ... },
//           strategic:  { ... }
//         },
//         rolling: [ { date, tac_hit_rate_20d, pos_hit_rate_20d, str_hit_rate_20d }, ... ],
//         composite: { hit_rate, mean_return, n_scored }
//       },
//       ... (per ticker)
//     },
//     portfolio: { hit_rate, mean_return, n_scored }  // aggregated across all tickers
//   }
//
// Symbol handling: fully symbol-agnostic — groups by whatever tickers appear
// in signals_with_returns.jsonl. Holdings swaps (e.g. V7.6 ETHA → NOW) and
// adds (v8.3.0 MA + ISRG, 12 → 14) need no code changes here; new tickers
// begin accumulating calibration coverage from their first attributed date
// forward (expect MA/ISRG panels to show small-n / insufficient-data grades
// for their first weeks — that is correct behavior, not a bug), while retired
// tickers' historical stats persist until the underlying log entries age out.
//
// v8.4.0 sync (August 2026) — NO CODE CHANGE REQUIRED; note only. The
// IBIT → RDDT swap behaves exactly like the ETHA → NOW precedent: RDDT's panel
// begins accumulating from its first attributed date and will show small-n /
// insufficient-data grades for its first weeks (correct, not a bug), while
// IBIT's historical stats persist until its log entries age out.
// ⚠ Read RDDT's early panels with more caution than MA/ISRG's. This is the
// highest-beta holding in the book (~1.94) with the widest scoring bands
// (score-engine V8.3: RSI 32/72, ±4% daily noise floor), so its forward-return
// distribution is genuinely fatter-tailed than the compounders'. A hit rate
// computed over a handful of observations on this name carries materially less
// information than the same hit rate on LIN or MA. The grades this file emits
// are unweighted by volatility — that is a known and accepted simplification
// across all tickers, but RDDT is where it bites hardest.
//
// v8.5.0 sync (August 2026) — NO CODE CHANGE REQUIRED; note only. The
// RDDT → MLM swap behaves exactly like the ETHA → NOW and IBIT → RDDT
// precedents: MLM's panel begins accumulating from its first attributed date
// and will show small-n / insufficient-data grades for its first weeks
// (correct, not a bug), while RDDT's historical stats persist until its log
// entries age out.
// ✓ THE RDDT VOLATILITY CAUTION ABOVE RETIRES. MLM is a beta-1.11 name with
// correspondingly tight scoring bands (score-engine V8.4: RSI 38/70, ±2% daily
// noise floor, against RDDT's 32/72 and ±4%), so its forward-return
// distribution is far closer to LIN's or MA's than to RDDT's. The known
// simplification that these grades are unweighted by volatility still applies
// across all tickers — it simply bites much less on this one. MLM panels should
// be readable at smaller n than RDDT's were.
// ⚠ A CALENDAR CAUTION REPLACES THE VOLATILITY ONE, and it is sharper in the
// first two months. Two scheduled events land inside MLM's earliest panels: the
// surface-transportation authorization expires 2026-09-30, and the Lhoist
// acquisition closes in H2 2026. Both are known, dated, and capable of moving
// the stock hard on a single session for reasons unrelated to signal quality.
// An early MLM hit rate computed over a handful of observations that straddle
// those dates is measuring the calendar as much as the model. Prefer to judge
// this name's calibration from panels that begin after the authorization
// outcome is settled and the acquisition has closed.
//
// v8.6.0 sync (October 2026) — NO CODE CHANGE REQUIRED; note only. The
// PBR.A → UBER swap behaves exactly like the ETHA → NOW, IBIT → RDDT and
// RDDT → MLM precedents: UBER's panel begins accumulating from its first
// attributed date and will show small-n / insufficient-data grades for its
// first weeks (correct, not a bug), while PBR.A's historical stats persist
// until its log entries age out.
// Volatility sits between the two previous cautions: beta ~1.26, with scoring
// bands to match (score-engine V8.5: RSI 35/70, ±2.5% daily noise floor) —
// wider than MLM's 38/70 and ±2%, narrower than RDDT's 32/72 and ±4%.
// ⚠ THE CALENDAR CAUTION RECURS, AND ARRIVES FASTER. UBER's Q3 print is
// 2026-11-04 (before the open), and the Delivery Hero acceptance period closes
// 2026-11-05 — inside its very first week. Its earliest tactical observations
// therefore straddle an earnings session. On top of that, this name carries an
// UNSCHEDULED event class: autonomous-vehicle headline days (fetch v4.19
// screens for sessions down 4% or more; the LLM attributes them). An early
// UBER hit rate built on a handful of observations around either is measuring
// events as much as the model. Prefer panels that begin after the Q3 print.
// ⚠ And if score-engine V8.5's value-trap gate ever fires, UBER's strategic
// score is floored at 0 by rule on those days. Such scores land in the
// neutral band and drop out of the hit rate — correctly, since a floored score
// is not a call — but a strategic panel that looks thin on UBER may be thin
// for that reason. log-signals V8.6.0 records the gate state per day.
//
// v8.7.0 sync (October 2026) — NO CODE CHANGE REQUIRED; note only. The
// ENB → CVX swap behaves like every precedent: CVX's panel begins accumulating
// from its first attributed date with small-n / insufficient-data grades for
// its first weeks, while ENB's historical stats persist until its log entries
// age out.
// Volatility: five-year beta 0.52, but 2026's realized volatility is the oil
// war's, so score-engine V8.6 uses RSI 35/70 (as UBER) with a ±2% daily noise
// floor (as MLM).
// ⚠ THE CALENDAR CAUTION ARRIVES FASTEST YET. CVX's Q3 print is 2026-10-30
// (before the open) — inside its very first week — so its earliest tactical
// observations straddle an earnings session. It also carries an UNSCHEDULED
// event class: geopolitical air pockets on Iran / Hormuz / Kazakhstan-pipeline
// headlines (fetch v4.20 screens for sessions that move 4% or more; the LLM
// classifies them). Prefer panels that begin after the Q3 print.
// ⚠⚠ CVX'S STRATEGIC PANEL IS ONE-SIDED BY RULE FROM DAY ONE. score-engine
// V8.6's cycle-position gate floors CVX's blended strategic score at 0 while
// Brent is more than 40% above the $70 deck — and because the engine's
// normalization inputs are LLM-sourced, it fails CLOSED, so with Brent near
// $115 it is active every day. Floored scores land in the neutral band and
// drop out of the hit rate (correctly — a floored score is not a call), which
// leaves only TRIM-side strategic calls able to register. A CVX strategic
// panel showing no buy-side calls while Brent is above $98 is the gate, not a
// model finding. log-signals V8.7.0 records cycle_gate_active /
// cycle_gate_side per day.
//
// v8.8.0 sync (October 2026) — NO CODE CHANGE REQUIRED; note only. The NVDA
// ADD (14 → 15; nothing retires) behaves like the v8.3.0 MA/ISRG add: NVDA's
// panel begins accumulating from its first attributed date with small-n /
// insufficient-data grades for its first weeks, and there is no retiring
// panel to age out.
// ⚠ THE RDDT VOLATILITY CAUTION RETURNS, AND BITES HARDER. NVDA is the
// highest-beta name the book has carried (~2.0 five-year, above RDDT's ~1.94),
// moving 5–10% on its own prints and 3–5% on its customers' (2026-10-30: −3 to
// −5%, SOX −6%). score-engine V8.7 bands it RSI 35/70 with a ±2.5% daily noise
// floor (as UBER) plus a 0–40% drawdown ladder. The known simplification that
// these grades are unweighted by volatility bites hardest here: a hit rate
// over a handful of NVDA observations carries less information than the same
// hit rate on any other name in the book. Read its early panels accordingly.
// ⚠ THE CALENDAR CAUTION IS THE DENSEST YET, AND TWO-SIDED. NVDA's own Q3
// FY2027 print is 2026-11-17 after the close (reaction session 2026-11-18) —
// its 12th session if first logged on 2026-11-02 — so its earliest positional
// observations straddle the print. And NVDA alone also gaps on its CUSTOMERS'
// prints: the four hyperscalers report again in late January / early February
// 2027, inside its first 60 sessions. Plus an UNSCHEDULED event class:
// AI-capex air pockets (fetch v4.21 screens for sessions that move 4% or more
// and are SMH-aligned, excluding the reaction day; the LLM classifies them).
// Prefer panels that begin after the 2026-11-18 reaction session, and judge the
// strategic panel only once it clears the January customer prints.
// ⚠⚠ NVDA'S STRATEGIC PANEL IS ONE-SIDED BY RULE FROM DAY ONE — CVX'S CASE
// AGAIN. score-engine V8.7's cycle-position gate floors NVDA's blended
// strategic score at 0 while the capex cycle regime reads EXPANSION (guided
// sequential growth above +10%; +12.2% on the current print) unless the big-
// four capex coverage ratio is ≥ 1.0 on a full read AND forward PEG ≤ 1.0 AND
// gross margin ≥ 70%; PEG is LLM-sourced, so the gate fails CLOSED and is
// active every day. Floored scores land in the neutral band and drop out of
// the hit rate (correctly — a floored score is not a call), leaving only
// TRIM-side strategic calls able to register. An NVDA strategic panel showing
// no buy-side calls while the regime is in expansion is the gate, not a model
// finding. log-signals V8.8.0 records cycle_gate_active / cycle_gate_side per
// day — and driver_stale, which flags the sessions after a print on which the
// per-print regime driver has not yet been refreshed and the engine fell back
// to the base weight triple (a mechanical shift in blended scores, not a view).
//
// v8.9.0 sync (December 2026) — NO CODE CHANGE REQUIRED; note only. The
// NOW → JPM swap behaves like every precedent: JPM's panel begins accumulating
// from its first attributed date with small-n / insufficient-data grades for
// its first weeks, while NOW's historical stats (132 observations, 2026-05-19
// to 2026-12-15) persist until its log entries age out.
// Volatility: no special caution. score-engine V8.8 bands JPM RSI 35/70 with a
// ±1.5% daily noise floor, the tightest of the recent names (CVX ±2%, UBER and
// NVDA ±2.5%).
// ⚠ THE CALENDAR CAUTION IS SCHEDULED. JPM's Q4 2026 print is 2027-01-14
// (company-announced; results at about 6:45 a.m. Eastern, so the reaction is
// that session) — its 20th session if first logged on 2026-12-16. Its earliest
// positional (20d) observations therefore END on the print, and the tactical
// ones from the week before straddle it. It also carries an UNSCHEDULED event
// class: a session of −3% or worse is a HEADLINE MOVE that the LLM classifies
// (sector_macro, guidance, credit_event, cyber_legal, sell_side_name) and
// score-engine V8.8 scores by class. Prefer positional panels that begin after
// the 2027-01-14 print.
// ⚠⚠ JPM'S STRATEGIC PANEL CAN BE ONE-SIDED BY RULE — CONDITIONALLY, AND IN
// EITHER DIRECTION. Unlike CVX's and NVDA's, score-engine V8.8's return gate
// is OFF on an ordinary day. It floors the blended strategic score at 0
// (side "no_buy") while the implied ROTCE cannot be computed or the
// pipeline's tangible book is unverified or stale — which is the state from
// the FIRST run if fetch v4.22's EDGAR read does not reconcile (its XBRL tags
// have not been run against live EDGAR). It caps the score at 0 (side
// "no_trim") while the credit regime reads stress with the franchise intact.
// Both at once pins it at 0 (side "neutral", new in V8.8). Floored, capped and
// pinned scores land in the neutral band and drop out of the hit rate
// (correctly — a gated score is not a call). So a JPM strategic panel with no
// buy-side calls across days logged "no_buy", no trim-side calls across days
// logged "no_trim", or no calls at all across days logged "neutral", is the
// gate, not a model finding. log-signals V8.9.0 records cycle_gate_active /
// cycle_gate_side per day, with regime_basis "hy_oas_bp" and the HY OAS level
// in regime_driver.
//
// Runs nightly after attribute-signals.mjs.
// ────────────────────────────────────────────────────────────────────────────────

import fs from "fs/promises";
import path from "path";

const HISTORY_DIR   = process.env.HISTORY_DIR   || "docs/history";
const INPUT_FILE    = process.env.INPUT_FILE    || path.join(HISTORY_DIR, "signals_with_returns.jsonl");
const OUTPUT_FILE   = process.env.OUTPUT_FILE   || path.join(HISTORY_DIR, "calibration.json");

// Score buckets — symmetric around zero, covering the full -100 to +100 range
const BUCKETS = [
  { label: "≤-60",      min: -101, max: -60 },
  { label: "-60 to -30", min: -60,  max: -30 },
  { label: "-30 to -10", min: -30,  max: -10 },
  { label: "-10 to +10", min: -10,  max: 10  },
  { label: "+10 to +30", min: 10,   max: 30  },
  { label: "+30 to +60", min: 30,   max: 60  },
  { label: "≥+60",      min: 60,   max: 101 },
];

const LAYER_NATIVE_HORIZON = {
  tactical:   "5d",
  positional: "20d",
  strategic:  "60d",
};

const NEUTRAL_BAND = 5;
const ROLLING_WINDOW = 20; // trading days for rolling hit rate

// ─── HELPERS ──────────────────────────────────────────────────────────────────
async function loadJsonl(file) {
  try {
    const text = await fs.readFile(file, "utf8");
    return text.split("\n").filter(l => l.trim()).map(l => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter(Boolean);
  } catch (e) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
}

const mean = arr => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
const hitRate = arr => arr.length ? arr.filter(Boolean).length / arr.length : null;

function directionCorrect(score, ret) {
  if (score == null || ret == null) return null;
  if (Math.abs(score) < NEUTRAL_BAND) return null;
  if (score < 0 && ret > 0) return true;
  if (score > 0 && ret < 0) return true;
  return false;
}

function bucketFor(score) {
  if (score == null) return null;
  for (const b of BUCKETS) {
    if (score >= b.min && score < b.max) return b.label;
  }
  return null;
}

// ─── PER-LAYER CALIBRATION ────────────────────────────────────────────────────
function computeLayerCalibration(records, layer) {
  const horizon = LAYER_NATIVE_HORIZON[layer];
  const scored = records
    .map(r => ({
      date:    r.date,
      score:   r.scores?.[layer],
      return_: r.forward_returns?.[horizon],
      correct: r.layer_attribution?.[layer]?.direction_correct,
    }))
    .filter(x => x.score != null);

  // Bucket table
  const bucketMap = {};
  for (const b of BUCKETS) bucketMap[b.label] = { label: b.label, n: 0, returns: [], corrects: [] };

  for (const x of scored) {
    const b = bucketFor(x.score);
    if (!b) continue;
    bucketMap[b].n++;
    if (x.return_ != null) bucketMap[b].returns.push(x.return_);
    if (x.correct != null) bucketMap[b].corrects.push(x.correct);
  }

  const buckets = BUCKETS.map(b => {
    const m = bucketMap[b.label];
    return {
      label:         b.label,
      n:             m.n,
      n_with_return: m.returns.length,
      mean_return:   mean(m.returns),
      hit_rate:      hitRate(m.corrects),
    };
  });

  // Scatter data — (score, return) pairs only where return is known
  const scatter = scored
    .filter(x => x.return_ != null)
    .map(x => ({ date: x.date, score: x.score, return_: x.return_ }));

  // Aggregates across the whole layer
  const withReturn = scored.filter(x => x.return_ != null);
  const withCorrect = scored.filter(x => x.correct != null);

  return {
    native_horizon: horizon,
    n_total:        scored.length,
    n_scored:       withReturn.length,   // how many have a forward return filled in
    n_conviction:   withCorrect.length,  // how many are outside the neutral band AND have a return
    hit_rate:       hitRate(withCorrect.map(x => x.correct)),
    mean_return:    mean(withReturn.map(x => x.return_)),
    buckets,
    scatter,
  };
}

// ─── COMPOSITE CALIBRATION ────────────────────────────────────────────────────
// Uses the 20d horizon as the canonical composite view.
function computeCompositeCalibration(records) {
  const horizon = "20d";
  const scored = records.map(r => ({
    score:   r.scores?.composite,
    return_: r.forward_returns?.[horizon],
  })).filter(x => x.score != null);

  const withReturn = scored.filter(x => x.return_ != null);
  const corrects = withReturn
    .map(x => directionCorrect(x.score, x.return_))
    .filter(v => v != null);

  return {
    horizon,
    n_total:    scored.length,
    n_scored:   withReturn.length,
    hit_rate:   hitRate(corrects),
    mean_return: mean(withReturn.map(x => x.return_)),
  };
}

// ─── ROLLING SERIES ───────────────────────────────────────────────────────────
// For each (ticker, date), compute trailing-N hit rate per layer.
function computeRollingHitRates(records) {
  // Sort chronologically
  const sorted = [...records].sort((a, b) => a.date.localeCompare(b.date));

  const series = [];
  const windows = { tactical: [], positional: [], strategic: [] };

  for (const r of sorted) {
    for (const layer of ["tactical", "positional", "strategic"]) {
      const correct = r.layer_attribution?.[layer]?.direction_correct;
      if (correct != null) {
        windows[layer].push(correct);
        if (windows[layer].length > ROLLING_WINDOW) windows[layer].shift();
      }
    }
    series.push({
      date:             r.date,
      tac_hit_rate:     hitRate(windows.tactical),
      pos_hit_rate:     hitRate(windows.positional),
      str_hit_rate:     hitRate(windows.strategic),
      tac_n_in_window:  windows.tactical.length,
      pos_n_in_window:  windows.positional.length,
      str_n_in_window:  windows.strategic.length,
    });
  }
  return series;
}

// ─── PORTFOLIO-LEVEL AGGREGATE ────────────────────────────────────────────────
function computePortfolioAggregate(allRecords) {
  const corrects = { tactical: [], positional: [], strategic: [] };
  const returns  = { tactical: [], positional: [], strategic: [] };

  for (const r of allRecords) {
    for (const layer of ["tactical", "positional", "strategic"]) {
      const c = r.layer_attribution?.[layer]?.direction_correct;
      const h = LAYER_NATIVE_HORIZON[layer];
      const ret = r.forward_returns?.[h];
      if (c != null) corrects[layer].push(c);
      if (ret != null && r.scores?.[layer] != null) returns[layer].push(ret);
    }
  }

  return {
    tactical:   { hit_rate: hitRate(corrects.tactical),   mean_return: mean(returns.tactical),   n: corrects.tactical.length },
    positional: { hit_rate: hitRate(corrects.positional), mean_return: mean(returns.positional), n: corrects.positional.length },
    strategic:  { hit_rate: hitRate(corrects.strategic),  mean_return: mean(returns.strategic),  n: corrects.strategic.length },
  };
}

// ─── MAIN ─────────────────────────────────────────────────────────────────────
async function main() {
  console.log("[calibration-summary] loading enriched signals...");
  const records = await loadJsonl(INPUT_FILE);
  console.log(`  loaded ${records.length} records from ${INPUT_FILE}`);

  if (records.length === 0) {
    console.log("  no records to summarize; writing empty file");
    const empty = {
      generated_at: new Date().toISOString(),
      signal_count: 0,
      date_range:   { start: null, end: null },
      per_ticker:   {},
      portfolio:    {},
      note:         "No enriched signals found. Run attribute-signals.mjs first.",
    };
    await fs.mkdir(path.dirname(OUTPUT_FILE), { recursive: true });
    await fs.writeFile(OUTPUT_FILE, JSON.stringify(empty, null, 2) + "\n");
    return;
  }

  // Group by ticker
  const byTicker = {};
  for (const r of records) {
    if (!byTicker[r.symbol]) byTicker[r.symbol] = [];
    byTicker[r.symbol].push(r);
  }

  // Per-ticker rollup
  const perTicker = {};
  for (const [symbol, recs] of Object.entries(byTicker)) {
    const dates = recs.map(r => r.date).sort();
    perTicker[symbol] = {
      n:            recs.length,
      data_through: dates[dates.length - 1],
      data_from:    dates[0],
      layers: {
        tactical:   computeLayerCalibration(recs, "tactical"),
        positional: computeLayerCalibration(recs, "positional"),
        strategic:  computeLayerCalibration(recs, "strategic"),
      },
      composite:    computeCompositeCalibration(recs),
      rolling:      computeRollingHitRates(recs),
    };
  }

  const allDates = records.map(r => r.date).sort();
  const output = {
    generated_at: new Date().toISOString(),
    signal_count: records.length,
    date_range:   { start: allDates[0], end: allDates[allDates.length - 1] },
    rolling_window_days: ROLLING_WINDOW,
    neutral_band:        NEUTRAL_BAND,
    per_ticker:          perTicker,
    portfolio:           computePortfolioAggregate(records),
  };

  await fs.mkdir(path.dirname(OUTPUT_FILE), { recursive: true });
  await fs.writeFile(OUTPUT_FILE, JSON.stringify(output, null, 2) + "\n");
  console.log(`[calibration-summary] wrote ${OUTPUT_FILE}`);

  // Console summary
  console.log("\n  per-ticker hit rates (tactical / positional / strategic):");
  for (const [sym, t] of Object.entries(perTicker).sort()) {
    const fmt = v => v == null ? "  -" : (v * 100).toFixed(0).padStart(3) + "%";
    console.log(`    ${sym.padEnd(8)} n=${t.n.toString().padStart(3)}   ${fmt(t.layers.tactical.hit_rate)}  ${fmt(t.layers.positional.hit_rate)}  ${fmt(t.layers.strategic.hit_rate)}`);
  }

  console.log("\n  portfolio-level:");
  const p = output.portfolio;
  for (const layer of ["tactical", "positional", "strategic"]) {
    const hr = p[layer].hit_rate;
    const mr = p[layer].mean_return;
    console.log(`    ${layer.padEnd(11)} n=${p[layer].n.toString().padStart(3)}  hit=${hr == null ? "-" : (hr * 100).toFixed(0) + "%"}  mean_ret=${mr == null ? "-" : (mr * 100).toFixed(2) + "%"}`);
  }
}

main().catch(e => {
  console.error("[calibration-summary] FATAL:", e);
  process.exit(1);
});
