#!/usr/bin/env node
// calibration-loader.mjs v1.4 — Loads signal accuracy data and yesterday's snapshot
// for injection into the LLM qualitative prompt.
//
// v1.4 (December 2026): EPISODE-LEVEL TRACK RECORD — signal-accuracy v3.0 sync.
//   The "YOUR HISTORICAL ACCURACY" block handed the LLM a hit rate counted in
//   signal-DAYS at one primary window. Consecutive days on the same signal
//   share one forward window, so a single losing run read as many independent
//   failures — the UBER review of 2026-12-25 cites "my positional BUY hit 0/18"
//   for what was ONE entry. (The block also paired the summed n of the BUY and
//   STRONG_BUY buckets with the hit rate of whichever bucket iterated last.)
//   v1.4 reads signal-accuracy v3.0's `scoreboard` instead:
//   • Per holding: independent EPISODES (non-overlapping entries), how many
//     beat the same-day book, the mean direction-signed excess return and its
//     95% interval. Below scoreboard.config.symbol_min_episodes the numbers
//     are WITHHELD and the line says so explicitly — following the v1.3
//     principle that silence is indistinguishable from "nothing to report".
//   • Portfolio-wide: each layer's verdict ("edge" / "no detectable edge" /
//     "too few bets") with episodes, edge and interval, replacing the
//     STRONG/MODERATE/WEAK/POOR letter grade. The old POOR warning now fires
//     only when a layer is WRONG-SIGNED (interval wholly below zero).
//   FULLY BACKWARD-COMPATIBLE: when accuracy.json carries no `scoreboard`
//   (signal-accuracy ≤ v2.0), both sections fall through to the exact v1.3
//   text, so this file can be deployed before or after signal-accuracy v3.0.
//   loadCalibration() additionally returns `scoreboard` (null when absent) for
//   generate-signals' email table. Yesterday's-scores, streak, confidence and
//   temporal-z logic are UNCHANGED.
//
// v1.2 (July 2026): TEMPORAL Z SUPPORT for calibration-v2.mjs / generate-signals
// v8.2.0. Three additive exports, no changes to existing functions:
//   loadTemporalZ()                  — reads docs/history/calibration-v2.json
//                                      (nightly output of calibration-v2.mjs);
//                                      degrades to { available: false } cleanly
//                                      when the file is absent (first run) or
//                                      malformed.
//   buildTemporalLine(symbol, tz)    — one prompt line placing the ticker's own
//                                      recent score history in front of the LLM
//                                      ("this name's composite has averaged
//                                      μ ± σ over its last N sessions").
//                                      v1.3: ineligible tickers now get an
//                                      explicit one-line CALIBRATION PENDING
//                                      (n/60) notice instead of silence — see
//                                      the v1.3 note below.
//   computeTz(symbol, tz, blended)   — today's temporal z per layer from the
//                                      stored baseline vs today's blended
//                                      scores; null per layer when ineligible.
//                                      Attached to results as `tz` for the
//                                      logger (log-signals persists it).
//
// v1.3 (July 2026): CALIBRATION PENDING surfacing — v8.3 MA/ISRG add support.
//   New holdings start at n=0 against the 60-observation temporal-z threshold
//   (MA/ISRG won't be eligible until ~late Sep/Oct 2026). Previously
//   buildTemporalLine returned "" for ineligible tickers, which reads to the
//   LLM the same as "temporal context doesn't exist" — indistinguishable from
//   an eligible name on a quiet day. v1.3 replaces the silence with one
//   explicit line: "CALIBRATION PENDING — n/60 observations", plus an
//   instruction not to make own-history-percentile claims for the name. The
//   count comes from calibration-v2.json, which already records
//   { eligible:false, observations, min_obs } for every pending ticker;
//   tickers absent from the file entirely (first days before their first
//   nightly calibration-v2 run) surface as 0/60. Gating unchanged: the notice
//   requires tz.available (file present with ≥1 eligible ticker — true since
//   the first 7 crossed), so pre-first-run behavior is identical to v1.2.
//   computeTz is UNCHANGED — pending tickers still log tz nulls.
//
// v8.4.0 sync (August 2026) — NO CODE CHANGE REQUIRED; note only.
//   The IBIT → RDDT swap needs nothing here. The v1.3 pending mechanism is
//   symbol-agnostic and already does the right thing in both directions:
//     • RDDT enters at n=0 against the 60-observation threshold and surfaces
//       "CALIBRATION PENDING — 0/60 observations" from its first run, with the
//       accompanying instruction not to make own-history-percentile claims.
//       Eligibility should arrive around late October / November 2026.
//     • IBIT simply stops appearing in calibration-v2.json as its rows age out
//       of the trailing window. No retirement handling is needed because the
//       loader only ever reads the tickers the file contains.
//   ⚠ The pending notice matters MORE for RDDT than it did for MA/ISRG. RDDT
//   listed in March 2024, so even once the 60-observation temporal-z gate
//   opens, this name has the shallowest own-history of anything in the book —
//   the same partial-window constraint the valuation layers carry (score-engine
//   V8.3 halves its P/S-vs-history contribution; generate-signals v8.4.0 warns
//   the LLM explicitly). Temporal z is a score-vs-own-baseline measure, not a
//   valuation-multiple measure, so the 60-observation gate is the correct and
//   sufficient control for IT — but do not read an eligible temporal z on RDDT
//   as evidence that its VALUATION history is equally trustworthy. Different
//   window, different question.
//
// v8.5.0 sync (August 2026) — NO CODE CHANGE REQUIRED; note only.
//   The RDDT → MLM swap needs nothing here. The v1.3 pending mechanism is
//   symbol-agnostic and behaves identically in both directions:
//     • MLM enters at n=0 against the 60-observation threshold and surfaces
//       "CALIBRATION PENDING — 0/60 observations" from its first run, with the
//       accompanying instruction not to make own-history-percentile claims.
//       Eligibility should arrive around late October / November 2026.
//     • RDDT simply stops appearing in calibration-v2.json as its rows age out
//       of the trailing window. No retirement handling is needed.
//   ✓ THE RDDT PARTIAL-WINDOW CAVEAT ABOVE RETIRES ENTIRELY. It existed because
//   RDDT listed in March 2024 and had the shallowest own-history in the book.
//   MLM has traded continuously since 1994 and carries roughly two decades of
//   Item 1A disclosure and multi-cycle valuation history, including the
//   2008-2011 construction collapse. There is no partial-window constraint on
//   this name and none is carried in the scoring layers.
//   ⚠ ONE THING NOT TO CONFLATE, because it is the opposite trap. MLM's deep
//   PRICE history says nothing about its SCORE history in this system, which
//   starts at zero on the swap date exactly as MA's and ISRG's did. The
//   60-observation gate measures the latter. A reader who knows this company
//   has thirty years of market data may be tempted to treat an early temporal z
//   as well-founded — it is not; the baseline it is measured against is days
//   old. Same gate, same discipline, for a name whose long history makes the
//   shortcut more tempting rather than less.
//   ⚠ Separately: MLM's trailing P/E is currently an accounting artifact (the
//   Quikrete divestiture gain — fetch v4.17 gates it, score-engine V8.4 scores
//   it zero). That does NOT touch temporal z, which measures score-vs-own-
//   baseline rather than any valuation multiple. Noted only so the two gates
//   are not mistaken for one another.
//
// v8.6.0 sync (October 2026) — NO CODE CHANGE REQUIRED; note only.
//   The PBR.A → UBER swap needs nothing here. The v1.3 pending mechanism is
//   symbol-agnostic and behaves identically in both directions:
//     • UBER enters at n=0 against the 60-observation threshold and surfaces
//       "CALIBRATION PENDING — 0/60 observations" from its first run, with the
//       accompanying instruction not to make own-history-percentile claims.
//       If it is first logged on 2026-10-28, the 60th session falls on
//       2027-01-25; any later deploy pushes that back day for day.
//     • PBR.A simply stops appearing in calibration-v2.json as its rows age
//       out of the trailing window. No retirement handling is needed.
//   The MLM note above applies again unchanged: a company with a long price
//   history (UBER, public since 2019) still has a score history in THIS system
//   that starts at zero on the swap date.
//   ⚠ NEW, AND WORTH KNOWING BEFORE TRUSTING UBER'S STRATEGIC TEMPORAL Z.
//   score-engine V8.5 can FLOOR UBER's blended strategic score at 0 (the
//   value-trap gate: disintermediating AV regime + Mobility canary below 12%
//   cc or unknown). On those days the strategic score is a rule output, not a
//   judgment, and a run of them compresses the dispersion of the baseline that
//   temporal z is measured against — inflating |tz| on the first ungated day.
//   log-signals V8.6.0 records strategic.value_trap_gate_active in
//   daily-log.jsonl; calibration-v2.mjs does not read it. The gate is inactive
//   today (AV regime "contested"), so this is latent — but if it ever fires,
//   read UBER's strategic tz with that in mind.
//   ⚠ Not to be confused with UBER's GAAP trailing P/E, which roughly doubles
//   at the 2026-11-04 print as a $4.9B tax release leaves the TTM window.
//   fetch v4.19 gates it and score-engine V8.5 never scores it, so — like
//   MLM's Quikrete artifact — it does not touch temporal z.
//
// v8.7.0 sync (October 2026) — NO CODE CHANGE REQUIRED; note only.
//   The ENB → CVX swap needs nothing here, for the same reasons as UBER above:
//     • CVX enters at n=0 and surfaces "CALIBRATION PENDING — 0/60
//       observations" from its first run. If it is first logged on 2026-10-28
//       (the same day as UBER, if the two swaps deploy together), its 60th
//       session also falls on 2027-01-25; any later deploy pushes that back
//       day for day.
//     • ENB stops appearing in calibration-v2.json as its rows age out of the
//       trailing window. No retirement handling is needed.
//   ⚠⚠ UNLIKE UBER'S VALUE-TRAP GATE, CVX'S GATE IS NOT LATENT — IT IS ON FROM
//   DAY ONE. score-engine V8.6's cycle-position gate floors CVX's blended
//   strategic score at 0 whenever Brent is more than 40% above the $70 deck
//   (above $98), unless normalized FCF yield is ≥ 6% on a full normalization.
//   The normalization inputs are LLM-sourced and null in the engine's data, so
//   the gate fails CLOSED: with Brent near $115, every CVX strategic score is
//   bounded at ≥ 0 from the first run. CVX's strategic baseline is therefore
//   one-sided — censored at zero from below — for as long as Brent stays above
//   $98. Its dispersion is compressed, and |tz| on the first ungated day will
//   read larger than the move deserves. log-signals V8.7.0 records
//   strategic.cycle_gate_active / cycle_gate_side in daily-log.jsonl;
//   calibration-v2.mjs does not read them. Read CVX's strategic tz with that
//   in mind until Brent drops back inside the deck's ±40% band.
//   ⚠ Not to be confused with CVX's GAAP trailing P/E, which falls from ~22x
//   toward ~17x at the 2026-10-30 print as Q3'25 leaves the TTM window. fetch
//   v4.20 labels it and score-engine V8.6 never scores it, so it does not
//   touch temporal z.
//
// v8.8.0 sync (October 2026) — NO CODE CHANGE REQUIRED; note only.
//   The NVDA ADD (14 → 15; nothing retires) needs nothing here. The v1.3
//   pending mechanism was built for exactly this case (the MA/ISRG add):
//     • NVDA enters at n=0 and surfaces "CALIBRATION PENDING — 0/60
//       observations" from its first run, with the accompanying instruction
//       not to make own-history-percentile claims. If it is first logged on
//       2026-11-02, the 60th session falls on 2027-01-28; any later deploy
//       pushes that back day for day.
//     • No retirement leg: an add removes nothing from calibration-v2.json.
//   The MLM note above applies again, and more sharply than for any name yet:
//   NVIDIA has the deepest, most-watched price history in the book, and its
//   score history in THIS system starts at zero on the add date. The 60-
//   observation gate measures the latter. Same gate, same discipline.
//   ⚠⚠ LIKE CVX'S GATE, NVDA'S IS ON FROM DAY ONE — AND FOR THE SAME REASON.
//   score-engine V8.7's cycle-position gate floors NVDA's blended strategic
//   score at 0 while the capex cycle regime reads EXPANSION (guided sequential
//   growth above +10%; +12.2% on the current print) unless the big-four capex
//   coverage ratio is ≥ 1.0 on a FULL four-company read AND forward PEG ≤ 1.0
//   AND gross margin ≥ 70%. Forward PEG is LLM-sourced and null in the engine's
//   data, so the gate fails CLOSED: every NVDA strategic score is bounded at
//   ≥ 0 from the first run. The strategic baseline is one-sided — censored at
//   zero from below — for as long as the regime stays in expansion; its
//   dispersion is compressed, and |tz| on the first ungated day will read
//   larger than the move deserves. log-signals V8.8.0 records
//   strategic.cycle_gate_active / cycle_gate_side on NVDA rows; calibration-v2
//   .mjs does not read them. Read NVDA's strategic tz with that in mind.
//   ⚠ A SECOND baseline artifact, new with this name. The regime driver is a
//   PER-PRINT CONFIG constant in fetch v4.21 (no API publishes a revenue
//   guide). After the 2026-11-17 print, until the four constants are updated,
//   fetch withholds the driver and the engine writes regime "base_stale" with
//   the base weight triple (20/35/45) instead of expansion's (15/30/55) — a
//   MECHANICAL shift in every blended score, not a change of view. A run of
//   base_stale sessions inside NVDA's first 60 observations is a baseline
//   discontinuity. log-signals V8.8.0 records driver_stale per row; signal-
//   accuracy v1.9 propagates it beside regime. Prefer a baseline that begins
//   after the constants are refreshed if the stale stretch is more than a few
//   days.
//   ⚠ Not to be confused with NVDA's GAAP trailing P/E, which carries ~$21B of
//   TTM gains on equity securities (stakes in its own customers): fetch v4.21
//   labels it (gaap_pe_signal_status) and score-engine V8.7 never scores the
//   contaminated figure (the clean one is scored as context only), so — like
//   MLM's Quikrete artifact and CVX's Q3'25 roll-off — it does not touch
//   temporal z.
//
// v8.9.0 sync (December 2026) — NO CODE CHANGE REQUIRED; note only.
//   The NOW → JPM swap needs nothing here, for the same reasons as CVX above:
//     • JPM enters at n=0 and surfaces "CALIBRATION PENDING — 0/60
//       observations" from its first run, with the accompanying instruction
//       not to make own-history-percentile claims. If it is first logged on
//       2026-12-16, the 60th session falls on 2027-03-15; any later deploy
//       pushes that back day for day.
//     • NOW stops appearing in calibration-v2.json as its rows age out of the
//       trailing window. No retirement handling is needed.
//   The MLM note applies again: JPMorgan has decades of price history and a
//   score history in THIS system that starts at zero on the swap date. The
//   60-observation gate measures the latter.
//   ⚠⚠ JPM'S GATE IS TWO-SIDED AND CONDITIONAL — NOT ON FROM DAY ONE BY RULE,
//   UNLIKE CVX'S AND NVDA'S. On an ordinary day score-engine V8.8's return
//   gate is OFF and both sides of JPM's strategic score are live. It turns on
//   in two situations, and they censor OPPOSITE sides:
//     • no_buy — the implied ROTCE cannot be computed, or the pipeline's
//       tangible book is unverified or stale. Every strategic score is bounded
//       at ≥ 0 until the book verifies. ⚠ This is the state from the FIRST run
//       if fetch v4.22's EDGAR read does not reconcile: its XBRL tags have not
//       been run against live EDGAR. Check the first run's "JPM tangible book"
//       log line before reading anything into an early strategic baseline.
//     • no_trim — the credit regime reads stress (HY OAS above 450bp, or up
//       100bp or more in 90 days) with the franchise intact and the stock not
//       verifiably rich. Every strategic score is bounded at ≤ 0.
//     Both at once is side "neutral" (new in V8.8): the score is exactly 0.
//   A gated stretch censors the baseline from one side (or pins it): its
//   dispersion is compressed, and |tz| on the first ungated day will read
//   larger than the move deserves. log-signals V8.9.0 records
//   strategic.cycle_gate_active / cycle_gate_side on JPM rows; calibration-v2
//   .mjs does not read them. Read JPM's strategic tz with the logged gate
//   state beside it.
//   ⚠ A SECOND baseline artifact, of NVDA's base_stale kind. The credit regime
//   re-weights the layers: 25/40/35 with HY OAS under 300bp, 20/35/45 from 300
//   to 450bp, 15/30/55 in stress, and the base 20/35/45 when the series is
//   missing. A crossing changes the weight triple — a MECHANICAL shift in the
//   composite, not a change of view. HY OAS read 380bp in the 2026-12-15 log:
//   mid-band, 80bp above the lower crossing and 70bp under stress.
//   log-signals V8.9.0 records regime, regime_driver (the level in bp) and
//   regime_basis "hy_oas_bp" per row.
//   ⚠ A step that DOES touch temporal z, once a quarter, and is not news: the
//   strategic lens is implied ROTCE on the EDGAR tangible book, which refreshes
//   only when a 10-Q or 10-K is filed. Between filings P/TBV moves with price
//   alone; on the filing day the denominator steps. A jump in JPM's strategic
//   score on a 10-Q / 10-K date with no price move is that refresh.
//   ⚠ Not to be confused with JPM's reported trailing P/E, which can carry a
//   significant item (Q3 2026 did): score-engine V8.8 never scores it — like
//   the MLM, CVX and NVDA artifacts above, it does not touch temporal z.
//
// Imported by generate-signals.mjs:
//   import { loadCalibration, buildCalibrationBlock } from "./calibration-loader.mjs";
//
// Provides two things:
// 1. Yesterday's scores + what happened (price change since yesterday)
// 2. Per-holding, per-layer hit rates from accuracy.json
//
// This breaks the LLM's "always moderately bullish" tendency by giving it
// concrete feedback on whether its previous calls were right or wrong.
//
// v1.1 additions (LIN v3 regime awareness — fully forward-compatible):
// - Surfaces yesterday's regime / regime_pmi / weights when present in the
//   accuracy.json yesterday snapshot. Lets the LLM see whether yesterday's
//   composite score was generated under different macro weights than today's.
// - When the upstream accuracy aggregator doesn't propagate regime fields
//   (older builds), every check no-ops via optional chaining and the block
//   degrades cleanly to v1.0 behavior.
// - computeConfidence is intentionally unchanged — it scores cross-archetype
//   data quality, and LIN's v3 fields (BBB OAS, ASU util, H2 layer) are
//   archetype-specific extras, not core data quality indicators.

import { readFileSync, existsSync } from "fs";

const ACCURACY_PATH = "docs/history/accuracy.json";

// ─── LOAD CALIBRATION DATA ──────────────────────────────────────────────────
export function loadCalibration() {
  const result = {
    available: false,
    totalDays: 0,
    yesterday: null,       // { date, holdings: { SYM: { price, scores... } } }
    reliability: null,     // { tactical: { grade, hit_rate }, ... }
    bySymbol: null,        // { SYM: { tactical: { BUY: { fwd_5d: { hit_rate } } } } }
    streaks: null,         // { SYM: { current_role, streak_days } }
    scoreboard: null,      // v1.4: signal-accuracy v3.0 evidence block — { layers, by_symbol, config, sample } or null
  };

  if (!existsSync(ACCURACY_PATH)) {
    console.log("  [calibration] No accuracy.json found — first run, skipping calibration.");
    return result;
  }

  try {
    const data = JSON.parse(readFileSync(ACCURACY_PATH, "utf-8"));

    result.available = data.totalSignalDays > 0;
    result.totalDays = data.totalSignalDays || 0;
    result.yesterday = data.yesterday || null;
    result.reliability = data.reliability || null;
    result.bySymbol = data.bySymbol || null;
    result.streaks = data.streaks || null;
    result.scoreboard = data.scoreboard || null;   // v1.4

    console.log(`  [calibration] Loaded: ${result.totalDays} days of history, yesterday=${result.yesterday?.date || "none"}`);
    return result;
  } catch (e) {
    console.error(`  [calibration] Error loading accuracy.json: ${e.message}`);
    return result;
  }
}

// ─── BUILD CALIBRATION BLOCK FOR A SPECIFIC HOLDING ─────────────────────────
// Returns a string to inject into the LLM prompt, or empty string if no data.
export function buildCalibrationBlock(symbol, calibration, currentPrice) {
  if (!calibration.available) return "";

  const parts = [];

  // ── Yesterday's scores + price movement ──
  const yest = calibration.yesterday?.holdings?.[symbol];
  if (yest && currentPrice && yest.price) {
    const priceChange = ((currentPrice - yest.price) / yest.price * 100).toFixed(2);
    const direction = priceChange > 0 ? "UP" : priceChange < 0 ? "DOWN" : "FLAT";

    // V3: surface yesterday's regime context if present (LIN-only in v3, but
    // the field can appear on any holding the upstream aggregator chooses to
    // tag; render it whenever the data exists rather than hardcoding LIN).
    const regimeBits = [];
    if (yest.regime) {
      regimeBits.push(`regime=${String(yest.regime).toUpperCase()}`);
    }
    if (yest.regime_pmi != null) {
      regimeBits.push(`PMI=${(+yest.regime_pmi).toFixed(1)}`);
    }
    if (yest.weights && yest.weights.t != null && yest.weights.p != null && yest.weights.s != null) {
      const t = Math.round(yest.weights.t * 100);
      const p = Math.round(yest.weights.p * 100);
      const s = Math.round(yest.weights.s * 100);
      regimeBits.push(`composite weights ${t}/${p}/${s}`);
    }
    const regimeLine = regimeBits.length > 0
      ? `\n  Regime context: ${regimeBits.join(" · ")} — if today's regime differs, weight your composite differently than yesterday's score implied.`
      : "";

    parts.push(`YESTERDAY'S SCORES (${calibration.yesterday.date}):
  Price was $${yest.price.toFixed(2)} → now $${currentPrice.toFixed(2)} (${direction} ${priceChange}%)
  Your scores: Tactical=${yest.tactical_score ?? "?"}, Positional=${yest.positional_score ?? "?"}, Strategic=${yest.strategic_score ?? "?"}, Composite=${yest.composite_score ?? "?"}
  Role assigned: ${yest.role || "HOLD"}${regimeLine}
  ${parseFloat(priceChange) > 0 && (yest.composite_score ?? 0) < -10
    ? "→ Yesterday's BUY signal was CORRECT (price rose)."
    : parseFloat(priceChange) < 0 && (yest.composite_score ?? 0) > 10
    ? "→ Yesterday's SELL/TRIM signal was CORRECT (price fell)."
    : parseFloat(priceChange) < 0 && (yest.composite_score ?? 0) < -10
    ? "→ Yesterday's BUY signal was INCORRECT (price fell). Consider whether your conviction was justified."
    : parseFloat(priceChange) > 0 && (yest.composite_score ?? 0) > 10
    ? "→ Yesterday's SELL/TRIM signal was INCORRECT (price rose). Re-examine your bearish thesis."
    : "→ Signal was NEUTRAL or move was small. No strong calibration signal."
  }`);
  }

  // ── Streak info ──
  const streak = calibration.streaks?.[symbol];
  if (streak) {
    parts.push(`SIGNAL STREAK: ${symbol} has been ${streak.current_role} for ${streak.streak_days} consecutive day(s).
  ${streak.streak_days >= 5 ? "⚠️ Extended streak — verify the thesis hasn't gone stale." : ""}`);
  }

  // ── Track record ──
  // v1.4: episode-level evidence from signal-accuracy v3.0 when present; the
  // v1.3 signal-day hit rates only as a fallback for an older accuracy.json.
  const signedPct = (v) => `${v > 0 ? "+" : ""}${(+v).toFixed(2)}%`;
  const scoreboard = calibration.scoreboard?.layers ? calibration.scoreboard : null;
  const symAccuracy = calibration.bySymbol?.[symbol];
  if (scoreboard) {
    const symRecord = scoreboard.by_symbol?.[symbol];
    const minEpisodes = scoreboard.config?.symbol_min_episodes ?? 8;
    const lines = [];
    for (const layer of ["tactical", "positional", "strategic", "composite"]) {
      const rec = symRecord?.[layer];
      if (!rec) continue;
      for (const [side, label] of [["buy", "BUY"], ["sell", "SELL/TRIM"]]) {
        const d = rec[side];
        if (!d) continue;
        if (d.sufficient && Array.isArray(d.edge_ci95_pct) && d.edge_pct != null) {
          lines.push(`  ${layer} ${label}: ${d.episodes} independent episodes, ${d.beat_book} beat the book — mean edge ${signedPct(d.edge_pct)} over ${rec.window_days}d (95% interval ${signedPct(d.edge_ci95_pct[0])} to ${signedPct(d.edge_ci95_pct[1])})`);
        } else {
          lines.push(`  ${layer} ${label}: ${d.episodes} independent episode${d.episodes === 1 ? "" : "s"} — too few to draw on (needs ${minEpisodes}). Infer no track record for this layer.`);
        }
      }
    }
    if (lines.length > 0) {
      parts.push(`YOUR TRACK RECORD FOR ${symbol} (independent episodes, NOT signal-days):
${lines.join("\n")}
  An episode is one non-overlapping entry — consecutive days on the same signal are ONE bet, not many. "Edge" is the return in excess of the same-day book average, signed so that positive means the signal was right. An interval that spans zero is evidence of nothing in either direction.`);
    }
  } else if (symAccuracy) {
    const layerSummaries = [];

    for (const [layer, buckets] of Object.entries(symAccuracy)) {
      // Find the buy-signal hit rate at the primary window
      const primaryWindow = layer === "tactical" ? "fwd_5d" :
                           layer === "positional" ? "fwd_20d" :
                           layer === "strategic" ? "fwd_60d" : "fwd_20d";

      let buyHitRate = null;
      let buyN = 0;
      let buyAvg = null;

      for (const [bucket, data] of Object.entries(buckets)) {
        if (bucket === "BUY" || bucket === "STRONG_BUY") {
          const wd = data[primaryWindow];
          if (wd && wd.n > 0) {
            buyN += wd.n;
            buyHitRate = wd.hit_rate;
            buyAvg = wd.avg_return;
          }
        }
      }

      if (buyN > 0) {
        layerSummaries.push(`  ${layer}: BUY signals hit ${buyHitRate}% of the time (avg ${buyAvg > 0 ? "+" : ""}${buyAvg}%, n=${buyN}, window=${primaryWindow})`);
      }
    }

    if (layerSummaries.length > 0) {
      parts.push(`YOUR HISTORICAL ACCURACY FOR ${symbol}:\n${layerSummaries.join("\n")}`);
    }
  }

  // ── Portfolio-wide evidence ──
  // v1.4: verdicts from the scoreboard when present; v1.3 letter grades otherwise.
  if (scoreboard) {
    const bits = [];
    const wrongSigned = [];
    for (const [layer, L] of Object.entries(scoreboard.layers)) {
      const a = L.all || {};
      const ci = Array.isArray(a.edge_ci95_pct) ? a.edge_ci95_pct : null;
      bits.push(`${layer}=${L.verdict_label} (${a.episodes ?? 0} episodes${a.edge_pct != null ? `, edge ${signedPct(a.edge_pct)}` : ""}${ci ? `, 95% interval ${signedPct(ci[0])} to ${signedPct(ci[1])}` : ""})`);
      if (L.wrong_signed) wrongSigned.push(layer);
    }
    if (bits.length > 0) {
      parts.push(`PORTFOLIO-WIDE LAYER EVIDENCE: ${bits.join("; ")}
  "no detectable edge" and "too few bets" mean UNPROVEN, not wrong — neither is a reason to lean with or against a layer.${wrongSigned.length > 0
    ? `\n  ⚠️ WRONG-SIGNED: ${wrongSigned.join(", ")} — the interval sits wholly below zero, so these signals have pointed the wrong way. Re-examine the reasoning behind that layer before repeating it.`
    : ""}`);
    }
  } else if (calibration.reliability) {
    const grades = [];
    for (const [layer, r] of Object.entries(calibration.reliability)) {
      if (r.grade && r.grade !== "INSUFFICIENT_DATA") {
        grades.push(`${layer}=${r.grade}(${r.hit_rate}%)`);
      }
    }
    if (grades.length > 0) {
      parts.push(`PORTFOLIO-WIDE LAYER RELIABILITY: ${grades.join(", ")}
  ${Object.values(calibration.reliability).some(r => r.grade === "POOR")
    ? "⚠️ Some layers are grading POOR — consider whether those layers are adding signal or noise."
    : ""}`);
    }
  }

  if (parts.length === 0) return "";

  return `\n─── CALIBRATION FEEDBACK (${calibration.totalDays} days of history) ───
${parts.join("\n\n")}
─── END CALIBRATION ───\n`;
}

// ─── COMPUTE DATA CONFIDENCE ─────────────────────────────────────────────────
// Returns "high", "medium", or "low" based on data completeness for a holding.
// Used by score-engine and generate-signals to weight signal reliability.
export function computeConfidence(marketData, symbol) {
  const md = marketData[symbol];
  if (!md) return { level: "low", score: 0, missing: ["all data"] };

  const checks = [];
  const missing = [];

  // Price (critical)
  if (md.price?.current && md.price.current > 0) {
    checks.push(3); // weight 3 — most important
  } else {
    missing.push("price");
  }

  // RSI (important for tactical)
  if (md.technicals?.rsi14 != null && md.technicals.rsi14 > 0) {
    checks.push(2);
  } else {
    missing.push("RSI");
  }

  // Moving averages (important for positional)
  if (md.technicals?.sma50 && md.technicals?.sma200) {
    checks.push(2);
  } else if (md.technicals?.sma50 || md.technicals?.sma200) {
    checks.push(1);
    missing.push("partial MAs");
  } else {
    missing.push("moving averages");
  }

  // 52-week range (important for positioning)
  if (md.price?.week52_high && md.price?.week52_low &&
      md.price.week52_high > md.price.week52_low) {
    checks.push(2);
  } else {
    missing.push("52-week range");
  }

  // Valuation metrics (important for strategic)
  const hasValuation = md.valuation?.trailingPE || md.valuation?.priceToBook || md.valuation?.dividendYield;
  if (hasValuation) {
    checks.push(1);
  } else {
    missing.push("valuation metrics");
  }

  // Data source quality
  if (md.completeness === "full" || md.completeness === "A") {
    checks.push(1);
  } else if (md.completeness === "partial" || md.completeness === "B") {
    checks.push(0.5);
  }

  const totalWeight = checks.reduce((a, b) => a + b, 0);
  const maxWeight = 3 + 2 + 2 + 2 + 1 + 1; // 11

  const confidenceScore = +(totalWeight / maxWeight * 100).toFixed(0);

  const level = confidenceScore >= 75 ? "high" :
                confidenceScore >= 45 ? "medium" : "low";

  return { level, score: confidenceScore, missing };
}

// ─── TEMPORAL Z (v1.2 — calibration-v2.mjs consumer support) ─────────────────

const CALIBRATION_V2_PATH = "docs/history/calibration-v2.json";

// Loads the temporal-z section of calibration-v2.json. Cleanly degrades when
// the file doesn't exist yet (calibration-v2.mjs hasn't had its first nightly
// run) or is malformed — callers see { available: false } and all downstream
// consumers no-op, so generate-signals never depends on it being present.
export function loadTemporalZ() {
  const result = { available: false, generated_at: null, window: null, bySymbol: {} };
  if (!existsSync(CALIBRATION_V2_PATH)) {
    console.log("  [temporal-z] No calibration-v2.json yet — temporal context disabled this run.");
    return result;
  }
  try {
    const data = JSON.parse(readFileSync(CALIBRATION_V2_PATH, "utf-8"));
    result.bySymbol = data.temporal_z || {};
    result.generated_at = data.generated_at || null;
    result.window = data.params?.temporal_window ?? null;
    result.available = Object.values(result.bySymbol).some(v => v?.eligible);
    const n = Object.values(result.bySymbol).filter(v => v?.eligible).length;
    console.log(`  [temporal-z] Loaded calibration-v2 (${data.generated_at || "?"}): ${n} eligible ticker(s).`);
    return result;
  } catch (e) {
    console.error(`  [temporal-z] Error loading calibration-v2.json: ${e.message}`);
    return result;
  }
}

// One line of temporal context for the LLM prompt. Uses only the composite
// baseline — one honest sentence, not a stats dump. v1.3: pending (ineligible)
// tickers get an explicit CALIBRATION PENDING (n/60) line. Empty string when the
// ticker is ineligible (pre-threshold names see zero prompt change).
export function buildTemporalLine(symbol, tz) {
  if (!tz?.available) return "";
  const rec = tz.bySymbol?.[symbol];
  // v1.3: below-threshold names (incl. tickers not yet in calibration-v2.json
  // at all — 0 observations) get an explicit pending notice instead of silence.
  if (!rec?.eligible) {
    const obs = rec?.observations ?? 0;
    const min = rec?.min_obs ?? 60;
    return `\nTEMPORAL CONTEXT: CALIBRATION PENDING — ${symbol} has ${obs}/${min} logged observations toward its own-history baseline (activates automatically at ${min}). No own-history percentile exists for this name yet: do NOT make claims about how unusual today's setup is FOR THIS NAME; cross-sectional and archetype context still apply.\n`;
  }
  const c = rec.layers?.composite;
  if (!c?.eligible) return "";
  const zStr = c.latest?.z != null ? ` (yesterday's ${c.latest.score} was z=${c.latest.z >= 0 ? "+" : ""}${c.latest.z})` : "";
  return `\nTEMPORAL CONTEXT: over its own last ${c.window_n} sessions, ${symbol}'s composite score has averaged ${c.mean} with a standard deviation of ${c.std}${zStr}. Judge whether today's setup is genuinely unusual FOR THIS NAME, not just vs the rest of the book.\n`;
}

// Today's temporal z per layer, computed from the stored baseline (built
// nightly, excludes its own latest observation) against today's blended
// scores. Returns { tactical, positional, strategic, composite } with nulls
// where ineligible — safe to attach unconditionally.
export function computeTz(symbol, tz, blendedScores) {
  const out = { tactical: null, positional: null, strategic: null, composite: null };
  const rec = tz?.bySymbol?.[symbol];
  if (!tz?.available || !rec?.eligible) return out;
  for (const layer of ["tactical", "positional", "strategic", "composite"]) {
    const base = rec.layers?.[layer];
    const score = blendedScores?.[layer]?.score;
    if (base?.eligible && typeof score === "number" && base.std > 0) {
      out[layer] = +((score - base.mean) / base.std).toFixed(2);
    }
  }
  return out;
}
