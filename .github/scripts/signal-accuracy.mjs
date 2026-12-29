#!/usr/bin/env node
// signal-accuracy.mjs v3.1 — Forward-looking signal accuracy tracker.
//
// v3.1 (December 2026) — EDGE VS SPY. Built on v3.0 — deploy this one, not both.
//   v3.0 could only measure a signal against the same-day book, because this
//   step had no SPY price history. v3.1 fetches SPY daily closes for the
//   scored span in ONE Alpaca request — the same request, headers and
//   sip → iex fallback benchmark-scorecard.mjs has used in production — and
//   reports, beside every edge-vs-book figure, the same direction-signed
//   excess return measured against SPY over the same trading dates
//   (edge_vs_spy_pct, its 95% block-bootstrap interval, and how many episodes
//   had a SPY return). SPY is close-to-close; a holding's return is logged
//   price to logged price. The two answer different questions: vs book is
//   "did the signal pick the right name within the book", vs SPY is "did
//   acting on it beat the market" and so includes the book's own tilt.
//   THE VERDICT STILL RESTS ON THE BOOK — SPY is reported, not graded.
//   REQUIRES the ALPK / ALPS secrets on the "Compute signal accuracy" step of
//   daily-signal.yml (the paired workflow edit). WITHOUT them, or on any fetch
//   failure, the SPY fields are null, data_quality.spy says why, and every
//   other number is IDENTICAL to v3.0 — the SPY intervals draw from their own
//   seeded stream so they cannot perturb the book intervals. This makes the
//   step's main flow asynchronous (one top-level await); nothing else moves.
//
// v3.0 (December 2026) — SCOREBOARD V2 + TRADING-CALENDAR GATE + INPUT HEALTH.
//   An audit of the live log (206 logged dates, 2026-03-07 → 2026-12-25) found
//   the v2.0 scoreboard could not tell a coin flip from an edge, for five
//   reasons this version removes:
//     (a) ~95% of directional signals are buys and a "hit" was raw direction,
//         so hit rate ≈ the base rate of names going up (51–57%).
//     (b) every signal-DAY counted as a bet — overlapping windows on the same
//         streak (one LHX positional run was 18% of all positional "signals").
//     (c) avg_return pooled buys and sells unsigned.
//     (d) 12 of 206 logged dates were weekends / NYSE holidays, which duplicate
//         a neighbouring row's price and shift every "N-day" window.
//     (e) grades were fixed hit-rate cutoffs with no interval.
//
//   WHAT CHANGED
//   1. TRADING-CALENDAR GATE. Rows dated on a weekend or NYSE holiday are
//      excluded from price lookup, forward returns and every statistic
//      (legacy and new). The holiday calendar is computed (Easter + the fixed
//      and nth-weekday rules), not a hardcoded list, so it needs no yearly
//      maintenance; unscheduled closures are not modelled. The yesterday
//      snapshot and streaks still read EVERY logged row — they describe what
//      was last logged, not a return. Excluded dates are listed in
//      data_quality.calendar. totalSignalDays / dateRange now count trading
//      days only.
//      DUPLICATE ROWS. signals.csv holds 70 rows that repeat a (date, symbol)
//      already logged — five dates on which the pipeline ran twice (2026-10-29,
//      11-03, 12-08, 12-16, 12-17) appended a second row instead of replacing
//      the first; daily-log.jsonl has one entry per date. Scoring keeps the
//      LAST row per (date, symbol) — the same row the price lookup already
//      resolved to — and drops the earlier one. Counts are in
//      data_quality.duplicates. Like the calendar gate this applies to scoring
//      only; the yesterday snapshot and streaks are untouched.
//   2. NEW top-level `scoreboard` block (per layer, at the same primary windows
//      as layerReliability — tactical 5d, positional 20d, strategic 60d,
//      composite 20d):
//        • EXCESS RETURN vs the same-day book average (equal-weight mean of
//          every name scored that day, same window). Buys and sells are
//          reported separately; `edge_pct` is direction-signed (positive =
//          the signal was right).
//        • EPISODES, not days. An episode is a non-overlapping entry: the
//          first day a name crosses a buy/sell threshold, then no new entry
//          for that name and side until the window has elapsed. A signal that
//          persists re-enters once per window; a score flickering around the
//          threshold does not manufacture bets.
//        • 95% INTERVALS by circular block bootstrap over calendar blocks one
//          window long (keeps same-day cross-name correlation intact). Seeded,
//          so accuracy.json does not jitter between runs on identical data.
//        • RANK IC (Spearman of −score vs forward return, within each day,
//          averaged over days) with two reference rows: a NAME-SHUFFLE PLACEBO
//          (each name's score history assigned to another name's returns) and
//          a NAIVE RULE (distance below the 200-day average). Within-name IC
//          is reported for reference only: in a sample this short ANY
//          price-level rule looks mean-reverting within a name (the naive rule
//          out-scores all three layers on it), so it never grades anything.
//        • SCORE QUINTILES (most-buy → most-sell): mean return and excess.
//        • DET vs LLM: correlation, median gap, and each one's rank IC.
//        • VERDICT replaces the letter grade: "edge" only if the interval on
//          edge_pct excludes zero AND rank IC beats the placebo's 95th
//          percentile AND beats the naive rule; "too few bets" below
//          MIN_EPISODES / MIN_WINDOWS; otherwise "no detectable edge".
//        • by_symbol: the same episode stats per name, flagged `sufficient`
//          only at SYMBOL_MIN_EPISODES+ — calibration-loader v1.4 feeds THESE
//          to the LLM instead of day counts.
//        • sample: the first and last date that actually carry a score. The
//          352 rows logged 2026-03-07 → 2026-04-17 have blank score columns in
//          signals.csv (daily-log.jsonl holds those scores as bare numbers,
//          which the CSV rebuild does not map), so the scoreboard starts
//          2026-04-21, not at the first logged date.
//   3. NEW top-level `input_health` block: over the last 20 trading days, for
//      current holdings — columns never populated, columns gone dark, columns
//      partly null, daily-cadence numeric inputs unchanged for 5+ days, and
//      holding-days missing from the log. Printed loudly when degraded.
//      Event-driven fields (populated only when something fires) and engine
//      outputs are not audited — only fields that were arriving daily.
//
//   BACKWARD COMPATIBILITY. reliability / bySymbol / portfolio / yesterday /
//   streaks keep their exact v2.0 shape (now computed on gated rows), so
//   calibration-loader ≤ v1.3 and generate-signals ≤ v8.9.0 keep working
//   unchanged if this file is deployed alone. `reliability` is LEGACY from
//   here on — do not read meaning into its grade. The CSV width contract and
//   every yesterday-snapshot propagation rule below are untouched.
//   NOT BUILT: excess vs SPY. This step has no SPY price history (signals.csv
//   carries SPY rows for 48 early dates only and the step has no API keys).
//
// v1.3 (June 2026) — CSV PARSE HARDENING:
//   The naive split(",") parser accepted rows WIDER than the header and read
//   them by header position — so when signals.csv accumulated appended-column
//   schemas under the original 30-column header, every post-change row was
//   silently misparsed (scores read from valuation columns, regime/cohort
//   snapshot propagation dead). v1.3:
//   • Quote-aware line splitting (handles esc()-quoted fields with commas).
//   • EXACT width contract: rows whose field count ≠ header width are
//     SKIPPED, never misparsed — counted per width and reported loudly with
//     instructions to run rebuild-signals-csv.mjs.
//   • accuracy.json gains a top-level data_quality block so corruption is
//     visible downstream instead of silent.
//   Run .github/scripts/rebuild-signals-csv.mjs once (Rebuild signals.csv
//   workflow) to unify the historical file; v1.3 then parses full history.
//
// Reads the signal history CSV, computes N-day forward returns for each
// past signal, and generates accuracy statistics per holding, per layer,
// per signal bucket. This is the feedback loop that tells you whether
// the system's recommendations actually predicted price movement.
//
// Outputs:
//   docs/history/accuracy.json — per-holding, per-layer hit rates and avg returns
//   (consumed by calibration-loader.mjs → injected into LLM prompts)
//
// Runs BEFORE generate-signals.mjs in the daily pipeline.
// On the first run (no history), outputs empty stats gracefully.
//
// Forward return windows:
//   Tactical:   1-day, 3-day, 5-day
//   Positional:  5-day, 10-day, 20-day
//   Strategic:  20-day, 40-day, 60-day
//
// Symbol handling: this script is symbol-agnostic — it processes whatever
// tickers appear in the CSV. Holdings swaps (e.g. V7.6 ETHA → NOW) require
// no changes to the aggregation logic; per-symbol stats simply begin
// accumulating for new tickers from their first logged date forward.
//
// v1.1 — LIN v3 regime propagation:
// Yesterday-snapshot propagates regime / regime_pmi / weights from the
// CSV (columns added in log-signals v3 — currently LIN-only, blank elsewhere)
// into accuracy.json so calibration-loader v1.1 can surface them in the
// LLM prompt's CALIBRATION FEEDBACK block. Forward-compatible: if the CSV
// header doesn't include those columns yet (older history mid-upgrade),
// every check no-ops and behavior matches v1.0.
//
// v1.2 — NOW v7.6 cohort context propagation:
// Yesterday-snapshot also propagates NOW-specific context fields from the
// CSV (columns added in log-signals v4 — currently NOW-only, blank elsewhere)
// into accuracy.json: cohort P/E premium vs CRM/WDAY/ADBE, rotation pressure
// pp vs cohort 30d, IGV-vs-SPY factor flow, and cRPO YoY growth (NOW's
// signature operational metric). Same forward-compatibility pattern as v1.1:
// if those CSV columns aren't present yet, all checks no-op cleanly.
//
// v1.4 — MA + ISRG v8.3 context propagation (12 → 14 holdings sync with
// log-signals V8.3.0, which appends the columns and migrates the header
// 115 → 155; this script's EXACT-width contract is DYNAMIC against the
// on-disk header, so no width constant changes here — the contract simply
// follows the migrated header). Yesterday-snapshot additionally propagates:
//   • MA: twin_premium_pct (vs V), twin_spread_30d_pp, duopoly_vs_spy_pp
//     (the V8.2 MA weight-gate driver), disruption_fear_regime, and
//     cross_border_growth_pct (MA's signature operational metric).
//   • ISRG: cohort_rotation_pp, ihi_vs_spy_30d_pp (the V8.2 ISRG weight-gate
//     driver), procedure_growth_pct (ISRG's signature operational metric),
//     moat_status, and instrument_transition_status. ISRG's cohort P/E
//     premium needs nothing new — it reuses the shared cohort_premium_pct
//     column the v1.2 block already propagates (as MSFT/LHX rows do).
// Same forward-compatibility pattern: blanks/absent columns no-op; fields
// only attach when populated, so other holdings and pre-v8.3 history stay
// clean. Aggregation logic remains symbol-agnostic — MA/ISRG stats simply
// accumulate from their first logged date forward (no other changes).
//
// v1.5 — RDDT v8.4 context propagation (IBIT → RDDT holdings swap; sync with
// log-signals V8.4.0, which appends 31 columns and migrates the header
// 155 → 186). As at v1.4, the EXACT-width contract is DYNAMIC against the
// on-disk header (headers.length), so NO width constant changes here — the
// contract follows the migrated header automatically. Pipeline order makes
// this self-consistent: this script runs BEFORE generate-signals, log-signals
// runs after and migrates the header in the same run it appends wider rows,
// so the file is never left with a header/row width disagreement between runs.
// Yesterday-snapshot additionally propagates:
//   • xlc_vs_spy_30d_pp — the V8.3 RDDT weight-gate driver (peer of
//     duopoly_vs_spy_pp for MA and ihi_vs_spy_30d_pp for ISRG)
//   • ad_revenue_growth_yoy_pct — RDDT's signature operational metric (peer of
//     procedure_growth_pct / cross_border_growth_pct / crpo_growth_pct)
//   • arpu_growth_yoy_pct — the monetization ramp; the second operational
//     metric, because on this name a stalling ARPU breaks the thesis faster
//     than slowing users would
//   • search_referral_status / licensing_status / competitive_threat — the
//     three categoricals that carry deterministic thesis-break weight in
//     engine V8.3 (peers of moat_status / instrument_transition_status)
//   • share_count_change_yoy_pct — the NET share count change. RDDT prints
//     POSITIVE here because its gross buyback does not offset stock comp.
//     [v1.6 CORRECTION: this is not a special convention — it is the raw YoY
//     % change, and MLM prints NEGATIVE on the same column. The column that
//     genuinely differs is MA's buyback_share_reduction_yoy_pct, which
//     measures a different quantity. Do not compare THOSE two as one measure.]
//   • ps_pct_of_3y_avg + own_history_window_partial — propagated as a PAIR and
//     meaningless apart: RDDT listed March 2024, so the own-history anchor
//     spans a partial window and the flag is what tells a downstream consumer
//     how much to trust the number. A calibration study that reads the ratio
//     without the flag would treat a ~2.4-year sample like ISRG's decade.
// RDDT's ads-cohort rotation needs nothing new — it reuses the shared
// cohort_rotation_pp column the v1.4 block already propagates (thresholds
// differ upstream: RDDT fires at -8pp, ISRG at -6pp, but the CSV carries the
// already-applied value). Same forward-compatibility pattern throughout:
// blanks/absent columns no-op, fields attach only when populated, so other
// holdings and pre-v8.4 history stay clean. Aggregation logic remains
// symbol-agnostic — RDDT stats accumulate from its first logged date forward,
// and IBIT's historical rows keep aggregating unchanged as closed history.

// v1.6 — MLM v8.5 context propagation (RDDT → MLM holdings swap; sync with
// log-signals V8.5.0, which appends 48 columns and migrates the header
// 186 → 234). As at v1.4/v1.5, the EXACT-width contract is DYNAMIC against the
// on-disk header (headers.length), so NO width constant changes here — the
// contract follows the migrated header automatically. Verified, not assumed:
// the only width references in this file are headers.length comparisons.
//
// ★★ THE IMPORTANT CHANGE IN v1.6 IS NOT A NEW FIELD — IT IS A PAIRED FLAG.
// The v1.2 block propagates cohort_premium_pct UNCONDITIONALLY for any holding
// whose row carries it. On MLM rows that value is roughly −50%, and it is an
// ACCOUNTING ARTIFACT: MLM's TTM window carries a large non-operating gain from
// the Quikrete asset exchange, so its trailing P/E (~12.9x against a ~26.8x
// forward) is meaningless and the cohort premium computed from it is a mirage.
// fetch v4.17 gates it, score-engine V8.4 scores it ZERO, and log-signals
// V8.5.0 persists the gate — but THIS file was still about to hand the raw
// number to accuracy.json with nothing recording that it is invalid.
//   Scope of the risk, stated precisely rather than overstated: calibration-
//   loader v1.3 renders only regime / regime_pmi / weights / scores / price /
//   role into the LLM prompt, so the artifact does NOT reach today's prompt.
//   The exposure is FUTURE — accuracy.json is the substrate for the calibration
//   curve, the proposal engine, and the telemetry-to-active-learning loop, and
//   a study reading cohort_premium_pct across history without the flag would
//   learn a relationship between "deep cohort discount" and forward returns
//   that does not exist. So v1.6 propagates premium_pct_reliable and
//   trailing_discount_artifact_suspected alongside it, on the same
//   travel-together principle already established for the
//   ps_pct_of_3y_avg / own_history_window_partial pair in v1.5.
//
// Yesterday-snapshot additionally propagates:
//   • federal_authorization_status + days_to_authorization_expiry +
//     state_dot_budget_trend — the V8.4 MLM weight-gate driver. NOTE this is
//     the first CATEGORICAL regime driver in this file: MA/ISRG/RDDT all gate
//     on a numeric factor spread (duopoly_vs_spy_pp / ihi_vs_spy_30d_pp /
//     xlc_vs_spy_30d_pp), whereas MLM gates on federal surface-transportation
//     authorization status. ⚠ "short_term_extension" is the BASE CASE, not a
//     downgrade — twelve extensions followed TEA-21 and ten followed
//     SAFETEA-LU. A calibration study must not read it as a negative regime.
//   • xlb_vs_spy_30d_pp — the materials factor overlay (tactical, not the gate)
//   • mix_adjusted_organic_pricing_pct — MLM's signature operational metric
//     (peer of crpo_growth_pct / cross_border_growth_pct / procedure_growth_pct
//     / ad_revenue_growth_yoy_pct). Aggregates have no exchange price, so
//     mix-adjusted organic pricing IS the local-monopoly test; below 1% is the
//     cleanest falsifier in the model.
//   • organic_volume_growth_pct + weather_impact_flag — propagated as a PAIR
//     and misleading apart, exactly like the ps_pct/own_history pair. Aggregates
//     is the most weather-contaminated quarterly print in the book; a negative
//     organic-volume reading with weather_impact_flag = "material_headwind" is
//     rain, not demand destruction, and the engine removes the penalty entirely.
//     A study that reads the volume number without the flag would attribute
//     weather to demand.
//   • reported_asp_signal_status — records WHY reported ASP is absent from
//     scoring during M&A integration (mix-contaminated: Q2'26 printed −2%
//     reported against +3.7% organic mix-adjusted).
//   • mlm_vs_vmc_pct + vmc_spread_30d_pp + vmc_dislocation_active — the TWIN
//     read (peer of MA's twin_premium_pct / twin_spread_30d_pp). Carried
//     separately from the cohort average because VMC is the only true
//     like-for-like US aggregates pure play.
//   • cash_gross_profit_per_ton — the industry's cleanest unit-economics measure
//   • forward_pe + forward_pe_consensus_basis, ev_ebitda + ev_ebitda_basis,
//     pro_forma_ev_ebitda + pro_forma_basis_consistent — each multiple travels
//     WITH its basis tag. A forward multiple compared against a trailing one
//     fabricates a re-rating; the basis is what tells a consumer which
//     comparison the stored number actually supports.
//   • lna_integration_state + pro_forma_net_leverage + delever_glidepath_status
//     — ⚠ leverage is scored on the GLIDEPATH, never the level. 3.7x at close
//     is the plan working as announced. Reading pro_forma_net_leverage without
//     delever_glidepath_status would score a successful deal as a risk event.
//   • roic_pct + roic_denominator_distorted — another travel-together pair.
//     TRUE means the capital base was inflated by acquisitions ahead of their
//     earnings, so roic_pct is not a quality read on that row.
//
// ⚠ CORRECTION TO THE v1.5 NOTE BELOW on share_count_change_yoy_pct. That
// column is NOT a special "positive = dilution" convention — it is simply the
// raw YoY % change in share count. RDDT happened to print POSITIVE (+2.8%,
// stock comp exceeding buyback); MLM prints NEGATIVE (−1.11%, a genuine
// buyback that satisfies the portfolio's criterion). Same column, same
// arithmetic, opposite observed sign — and it needs no new propagation code,
// since v1.5 already reads it. The genuinely distinct column is MA's
// buyback_share_reduction_yoy_pct, which measures a different quantity; THAT
// is the pair a consumer must not conflate.
//
// MLM's aggregates-cohort rotation needs nothing new — it reuses the shared
// cohort_rotation_pp column the v1.4 block already propagates (log-signals
// V8.5.0 folds fetch v4.17's peer_rotation_pp into that column). Thresholds
// differ upstream (MLM −5pp, RDDT −8pp, ISRG −6pp) and the CSV carries the
// already-applied value, so the ACTIVE flag compares cleanly across archetypes
// while the raw pp value does not. Same forward-compatibility pattern
// throughout: blanks/absent columns no-op, fields attach only when populated,
// so other holdings and pre-v8.5 history stay clean. Aggregation logic remains
// symbol-agnostic — MLM stats accumulate from its first logged date forward,
// and RDDT's historical rows keep aggregating unchanged as closed history.

// v1.7 — UBER v8.6 context propagation (PBR.A → UBER holdings swap; sync with
// log-signals V8.6.0, which appends 53 columns and migrates the header
// 234 → 287). As at v1.4–v1.6, the EXACT-width contract is DYNAMIC against the
// on-disk header (headers.length), so NO width constant changes here. Re-tested
// rather than assumed: genuine v1.6 parses a post-migration 287-wide file with
// zero rows skipped, and so does this file.
//
// ★★ AS AT v1.6, THE IMPORTANT CHANGE IS A FLAG, NOT A METRIC — two of them.
//   • value_trap_gate_active travels with strategic_score. score-engine V8.5
//     FLOORS UBER's blended strategic score at 0 when the AV supply regime is
//     disintermediating and the Mobility canary is below 12% cc (or unknown).
//     On such a day the snapshot's strategic_score is a RULE OUTPUT, not a
//     judgment, and a calibration study that fits strategic scores to forward
//     returns without the flag would credit the model with a call it never
//     made. This is the first flag in this file that qualifies a SCORE rather
//     than an input. false = evaluated and clear; absent = not evaluated
//     (every other holding).
//   • premium_unreliable_reason + tax_release_in_ttm travel with the
//     already-propagated cohort_premium_pct / premium_pct_reliable pair. On
//     UBER rows the premium computes near −72% from GAAP trailing P/Es on both
//     legs (UBER's $4.9B tax release + equity revaluations; LYFT's tax-benefit
//     P/E). premium_pct_reliable=false already says it is invalid; the reason
//     says why, which matters once a study pools gated rows from MLM
//     (divestiture gain) and UBER (tax release) — different artifacts.
//     ⚠ CALENDAR TRAP: the tax release rolls out of UBER's TTM window at the
//     2026-11-04 print. Trailing P/E roughly doubles and cohort_premium_pct
//     jumps by tens of points overnight with no change in the business.
//     tax_release_in_ttm flips true → false on exactly that day; it is the
//     only field that labels the discontinuity as accounting.
//   Scope, stated precisely as at v1.6: calibration-loader v1.3 renders only
//   regime / regime_pmi / weights / scores / price / role into the LLM prompt,
//   so none of these reach today's prompt. The exposure is the future
//   calibration substrate.
//
// Yesterday-snapshot additionally propagates:
//   • av_supply_regime_state — the V8.5 UBER weight-gate driver, the second
//     CATEGORICAL driver in this file after MLM's federal authorization status.
//     ⚠ "leader_exiting_tail_aggregating" is the BASE CASE (regime contested,
//     scores zero), not a downgrade; a study must not read it as negative. The
//     engine regime it maps to already arrives via the v1.1 regime field.
//   • dh_offer_state + dh_basis_scored + gross_leverage — Delivery Hero is
//     PENDING and scored STANDALONE. dh_basis_scored labels the basis change
//     when the deal closes; leverage is read against the stated <2x gross
//     ceiling, never as a level.
//   • xly_vs_spy_30d_pp — the consumer factor overlay (tactical, not the gate)
//   • mobility_gb_growth_cc_pct + delivery_gb_growth_cc_pct — UBER's signature
//     operational metric, propagated as a PAIR. The canary is the GAP:
//     Mobility below 12% WHILE Delivery holds is the AV-disintermediation
//     signature; both slowing together is the consumer cycle. Either number
//     alone cannot tell those apart.
//   • owner_fcf_yield_pct — the flagship strategic lens (FCF less SBC, ~6.1%,
//     not the ~7.5% headline)
//   • av_shock_candidate_active + worst_1d_return_5s_pct +
//     av_headline_shock_active — the PRICE event and the LLM's ATTRIBUTION of
//     it, kept apart. Whether unattributed −4% days turn out to be AV news is
//     exactly what this loop should learn, and it can only learn it from both.
//   • forward_pe_non_gaap + non_gaap_eps_sbc_treatment, ev_adj_ebitda +
//     ev_adj_ebitda_basis — each multiple WITH its basis tag (v1.6
//     principle). These are UBER's own fields, deliberately separate from
//     MLM's forward_pe / ev_ebitda: the Adj, Adj-less-SBC and GAAP EBITDA bases
//     span ~5 turns on the same EV.
//   • roic_gaap_inflated — pairs with roic_pct (propagated since v1.6). ⚠ Not
//     the same flag as MLM's roic_denominator_distorted: UBER's NUMERATOR is
//     tax-inflated, MLM's DENOMINATOR is acquisition-inflated. Both mean
//     "roic_pct is not a quality read on this row", for opposite reasons.
//
// Needs nothing new, already read by earlier blocks: cohort_premium_pct +
// premium_pct_reliable (v1.2 / v1.6), cohort_rotation_pp (v1.4 — log-signals
// folds fetch v4.19's peer_rotation_pp into it; UBER fires at −6pp),
// share_count_change_yoy_pct (v1.5 — UBER prints NEGATIVE, a net buyback),
// roic_pct (v1.6). NOT propagated, deliberately: gaap_pe_signal_status and
// revenue_signal_status (structural constants on every UBER row, and the
// numbers they qualify — trailing_pe, reported revenue — are not in the
// snapshot), and dash_spread_30d_pp (context only; the engine does not score
// it). All three remain in signals.csv.
//
// Same forward-compatibility pattern throughout: blanks/absent columns no-op,
// fields attach only when populated, so other holdings and pre-v8.6 history
// stay clean. Aggregation logic remains symbol-agnostic — UBER stats
// accumulate from its first logged date forward, and PBR.A's historical rows
// keep aggregating unchanged as closed history.

// v2.0 — JPM v8.9 context propagation (NOW → JPM holdings swap; sync with
// log-signals V8.9.0, which appends 44 columns and migrates the header
// 410 → 454 — or from any earlier prefix; all pure appends). BUILT ON v1.9
// (NVDA add): deploy this file INSTEAD of v1.9. As at v1.4–v1.9, the
// EXACT-width contract is DYNAMIC against the on-disk header (headers.length),
// so NO width constant changes here. Re-tested rather than assumed: genuine
// v1.9 parses a post-migration 454-wide file with zero rows skipped, and so
// does this file. NOW's rows stop arriving; its closed history keeps
// aggregating unchanged (aggregation is symbol-agnostic), and its columns stay
// in the file, blank from the first post-swap row. JPM stats accumulate from
// its first logged date forward.
//
// ★★ AS AT v1.6–v1.9, THE IMPORTANT CHANGES ARE FLAGS, NOT METRICS — and the
//    most important one arrives with NO new code, because log-signals V8.9.0
//    REUSES columns:
//   • cycle_gate_active + cycle_gate_side (v1.8's read) now also qualify JPM's
//     strategic_score. score-engine V8.8's RETURN GATE bounds the BLENDED
//     strategic score and rides the same two flags, with a THIRD side:
//       "no_buy"  — tangible book unverified, stale or missing → floored at 0
//                   (FAILS CLOSED: a day the SEC read fails reads true / no_buy)
//       "no_trim" — STRESS credit regime with the franchise intact → capped at 0
//       "neutral" — both at once → pinned at 0. ⚠ NEW VALUE. It needs no code
//                   here (the side is carried as a string), but any reader that
//                   assumed two sides must admit a third.
//     strategic_score on such a row is rule-bounded, not a valuation read.
//   • regime (v1.1) on JPM rows reads benign | normal | stress_level |
//     stress_velocity | stress_both | base — the suffix names the leg of the
//     credit regime that fired.
// New reads, attached only when the CSV cell is populated (JPM-only today):
//   • credit_velocity_missing — pairs with regime, as NVDA's driver_stale does.
//     TRUE = the 90-day change in high-yield spreads was unavailable, so the
//     regime was set on the LEVEL alone and a velocity-triggered stress regime
//     could not have been detected. hy_oas_90d_change_bp travels with it (the
//     trigger is +100bp) so the distance to the trigger is on the snapshot.
//   • The flagship strategic lens travels TOGETHER: price_to_tbv with
//     tbv_verified (FALSE = the multiple is on an unreconciled, stale or
//     out-of-band tangible book — not a valuation read, and the gate holds the
//     buy side shut), tbv_per_share, tbv_period_end and tbv_source. Implied
//     ROTCE is price_to_tbv × 5 + 5 (COE 10%, g 5%) — derivable, not carried.
//   • premium_to_peer_median_pct with peer_median_p_tbv and peer_p_tbv_count.
//     ⚠ The premium is not a signal on its own: a wide premium in a stress
//     regime is flight to quality, so read it beside regime.
//   • peer_spread_30d_pp + peer_spread_z + peer_dislocation_active +
//     peer_dislocation_strong + peer_dislocation_basis — THE signature tactical
//     read. ★ peer_dislocation_basis labels the flags: "z_score" is the full
//     read; "drift_adjusted_fallback" is indicative (half weight in the engine).
//   • kbwb_vs_spy_30d_pp — the bank factor overlay.
// Needs nothing new: regime (v1.1), market_cap_busd and the gate pair (v1.8).
// NOT propagated, deliberately: the five tangible-book components and the raw
// filing figure with its anchor residual (diagnostics — they recompute
// tbv_per_share and stay in signals.csv and daily-log); the six individual
// 30-day returns and five individual P/TBVs (the median and the spread carry
// the read); the trailing mean / SD / observation count (peer_spread_z is
// their product); hy_oas_5d_change_bp. All remain in signals.csv.
//
// Same forward-compatibility pattern throughout: blanks/absent columns no-op,
// fields attach only when populated, so other holdings and pre-v8.9 history
// stay clean.

// v1.9 — NVDA v8.8 context propagation (15th-holding ADD; sync with
// log-signals V8.8.0, which appends 69 columns and migrates the header
// 341 → 410 — or from any earlier prefix; all pure appends). BUILT ON v1.8
// (ENB → CVX): deploy this file INSTEAD of v1.8. As at v1.4–v1.8, the
// EXACT-width contract is DYNAMIC against the on-disk header (headers.length),
// so NO width constant changes here. Re-tested rather than assumed: genuine
// v1.7 and v1.8 parse a post-migration 410-wide file with zero rows skipped,
// and so does this file. An ADD retires nothing: no closed-history branch
// changes, and aggregation stays symbol-agnostic — NVDA stats accumulate from
// its first logged date forward.
//
// ★★ AS AT v1.6–v1.8, THE IMPORTANT CHANGES ARE FLAGS, NOT METRICS — and two of
//    them arrive with NO new code, because log-signals V8.8.0 REUSES columns:
//   • cycle_gate_active + cycle_gate_side (v1.8's read) now also qualify NVDA's
//     strategic_score. score-engine V8.7's cycle-position gate FLOORS NVDA's
//     blended strategic score at 0 ("no_buy") while the capex cycle regime is
//     EXPANSION unless the big-four capex coverage ratio is ≥ 1.0 on a FULL
//     four-company read AND forward PEG ≤ 1.0 AND gross margin ≥ 70%, and CAPS
//     it at 0 ("no_trim") in DIGESTION unless the franchise is impaired (gross
//     margin < 60% or PEG > 2.5). ⚠ Forward PEG is LLM-sourced and null in the
//     engine's data, so the gate FAILS CLOSED: every NVDA snapshot reads true /
//     no_buy while the regime reads expansion. Same consequence as CVX's: a
//     study fitting strategic scores to forward returns without the flag would
//     credit the model with calls it never made.
//   • air_pocket_candidate_active + largest_1d_move_5s_pct + idiosyncratic_pp
//     (v1.8's read) populate on NVDA rows too — fetch v4.21's screen emits the
//     same payload keys as v4.20's. ⚠ idiosyncratic_pp is "vs XLE" on CVX rows
//     and "vs SMH" on NVDA rows; the new smh_same_day_return_pct below is the
//     aligned leg that makes the NVDA reading explicit. The excluded session on
//     NVDA is the post-print REACTION day (after-close print), not the print
//     date.
//   • premium_pct_reliable + premium_unreliable_reason (v1.6 / v1.7, via the
//     log-signals fold) qualify twin_premium_pct (v1.4) on NVDA rows as they
//     do on CVX's: NVDA vs AVGO, trailing GAAP on BOTH legs — equity-securities
//     gains inflate NVDA's, VMware acquisition amortization depresses AVGO's —
//     hard-gated false upstream.
//   New flags, read here for the first time:
//   • driver_stale travels with regime (v1.1). fetch v4.21's regime driver is a
//     PER-PRINT CONFIG constant (no API publishes a revenue guide). When the
//     print date has passed and the guide still predates it, fetch WITHHOLDS the
//     driver and score-engine V8.7 writes regime "base_stale" and the base
//     triple rather than scoring the old regime — a label this snapshot has not
//     carried before. TRUE = the weights on that row were a fallback, not a
//     regime read.
//   • coverage_partial travels with capex_coverage_ratio. TRUE = a big-four
//     company was missing from the read; a three-company ratio that drops a
//     cash burner (Amazon: TTM FCF −$42.4B) OVERSTATES coverage, and the engine's
//     gate fails closed on it. "gated by partial" and "gated by the number" are
//     different facts, and only the pair tells them apart.
//   • gross_margin_canary travels with gross_margin_pct (intact ≥73 · degraded
//     70–73 · broken <70 = thesis-level); beat_inflection_flag travels with
//     beat_vs_guide_pct (<3% or a miss); receivables_canary_active travels with
//     dso_trend (two quarters of receivables outgrowing revenue).
//   • earnings_window_active qualifies the TACTICAL score — the LLM half-sizes
//     conviction inside ±10 days of the print (NVDA also gaps on its customers'
//     prints). The first flag here that labels a tactical rather than a
//     strategic number.
//   Scope, stated precisely as at v1.6–v1.8: calibration-loader v1.3 renders
//   only regime / regime_pmi / weights / scores / price / role into the LLM
//   prompt, so none of these reach today's prompt. The exposure is the future
//   calibration substrate.
//
// Yesterday-snapshot additionally propagates:
//   • capex_coverage_ratio + coverage_partial + coverage_zone +
//     big4_ocf_ttm_busd + big4_capex_ttm_busd + big4_fcf_negative_names — the
//     flagship strategic lens (big-four TTM operating cash flow over TTM capex,
//     computed by fetch v4.21 from SEC filings: 10-Q cash flows are year-to-
//     date, TTM = latest YTD + prior FY − prior-year YTD), propagated TOGETHER:
//     the two aggregates reproduce the ratio, the partial flag says whether all
//     four companies were in it, and the negatives name the cash burners. The
//     regime band this feeds into already arrives via regime ("expansion" etc.);
//     the numeric driver via the v1.8-style regime_driver on the row.
//   • smh_spread_30d_pp + ai_trade_dislocation_active — THE signature tactical
//     read (NVDA lagging SMH, its own factor, by more than 5pp over 30 days);
//     peer of CVX's xom_* pair, MLM's vmc_* pair and MA's twin_spread_30d_pp.
//   • smh_vs_spy_30d_pp — the AI/semis factor overlay (tactical, not the gate).
//   • smh_same_day_return_pct — the air-pocket screen's aligned leg (see above).
//   • gross_margin_pct + gross_margin_canary and capex_guide_trajectory — the
//     two CANARIES (positional's operational metrics).
//   • beat_vs_guide_pct + beat_inflection_flag — the second derivative.
//   • share_capture_pp — Data Center YoY growth minus big-four capex YoY growth
//     (two quarters negative = share loss to custom silicon / AMD).
//   • dso_trend + receivables_canary_active — the cash-conversion pair.
//   • forward_peg — the gate's valuation input (FY2 P/E over FY2 growth; the
//     FY2 multiple is PEAK-CYCLE and is read only through the gate).
//   • clean_trailing_pe — GAAP EPS ex equity-securities gains (the ~30x behind
//     the ~27x headline); context, like twin_premium_pct.
//   • financed_demand_share_pct — revenue from customers NVIDIA has invested in
//     or financed (Guardrail c: above 15% is a strategic headwind).
//   • taiwan_headline_class — duration_changing / nvda_asset / noise.
//
// Needs nothing new, already read by earlier blocks: regime (v1.1),
// twin_premium_pct (v1.4), share_count_change_yoy_pct (v1.5), the
// premium_pct_reliable / premium_unreliable_reason pair (v1.6 / v1.7),
// cycle_gate_active / cycle_gate_side, market_cap_busd and the air-pocket trio
// (v1.8). NOT propagated, deliberately: gaap_pe_signal_status (it labels
// trailing_pe, which the snapshot does not carry — the v1.7 reasoning; the
// clean figure travels instead), revisions_signal_status (eps_revisions_* are
// not in the snapshot), the eight per-company OCF / capex inputs (the two
// aggregates above recompute the ratio; the per-company split stays in
// signals.csv and daily-log), next_q_guide_midpoint_busd + revenue_last_q_busd
// (regime_driver is their ratio), and china_headline_class (an option, never
// run-rate). All remain in signals.csv.
//
// Same forward-compatibility pattern throughout: blanks/absent columns no-op,
// fields attach only when populated, so other holdings and pre-v8.8 history
// stay clean.

// v1.8 — CVX v8.7 context propagation (ENB → CVX holdings swap; sync with
// log-signals V8.7.0, which appends 54 columns and migrates the header
// 287 → 341 — or 234 → 341 if V8.6.0 never ran; both are pure appends). BUILT
// ON v1.7 (PBR.A → UBER): deploy this file INSTEAD of v1.7. As at v1.4–v1.7,
// the EXACT-width contract is DYNAMIC against the on-disk header
// (headers.length), so NO width constant changes here. Re-tested rather than
// assumed: genuine v1.6 and v1.7 parse a post-migration 341-wide file with zero
// rows skipped, and so does this file.
//
// ★★ AS AT v1.6/v1.7, THE IMPORTANT CHANGES ARE FLAGS, NOT METRICS.
//   • cycle_gate_active + cycle_gate_side travel with strategic_score — the
//     second score-qualifying flag in this file, after UBER's
//     value_trap_gate_active. score-engine V8.6 FLOORS CVX's blended strategic
//     score at 0 ("no_buy") while Brent is more than 40% above the $70 deck
//     unless normalized FCF yield is ≥ 6% on a full normalization, and CAPS it
//     at 0 ("no_trim") more than 40% below unless that yield is < 4%. ⚠ The
//     engine's normalization inputs are LLM-sourced, so the gate FAILS CLOSED:
//     every CVX snapshot reads true / no_buy while Brent sits above $98. On
//     such a day strategic_score is rule-bounded, and a calibration study
//     fitting strategic scores to forward returns without the flag would credit
//     the model with calls it never made. false = evaluated and clear; absent =
//     not evaluated (every other holding).
//   • share_count_base_clean travels with share_count_change_yoy_pct (v1.5).
//     ⚠ HESS ANNIVERSARY: Hess closed 2025-07-18 with ~301M shares issued, so a
//     YoY window crossing that date shows ~+14% mechanical "dilution". FALSE =
//     the number is not a buyback or dilution read. Without the flag the
//     snapshot would hand a study a fabricated dilution event every day until
//     the first clean comparison.
//   • premium_pct_reliable + premium_unreliable_reason need NO new code —
//     log-signals V8.7.0 folds CVX's twin-block keys into the existing columns,
//     so the v1.6 / v1.7 reads attach them. On CVX rows they qualify
//     twin_premium_pct (v1.4), which computes from GAAP trailing P/Es on BOTH
//     legs (windfall earnings + CVX's Hess DD&A step-up) and is hard-gated
//     false upstream.
//   Scope, stated precisely as at v1.6/v1.7: calibration-loader v1.3 renders
//   only regime / regime_pmi / weights / scores / price / role into the LLM
//   prompt, so none of these reach today's prompt. The exposure is the future
//   calibration substrate.
//
// Yesterday-snapshot additionally propagates:
//   • brent_spot — the V8.6 CVX weight-gate driver, the first PRICE-LEVEL
//     driver in this file (numeric, like the factor spreads, but an absolute
//     commodity price against a fixed $70 deck). The band it maps to already
//     arrives via the v1.1 regime field ("dislocated_high" etc.).
//   • xle_vs_spy_30d_pp — the energy factor overlay (tactical, not the gate).
//   • xom_spread_30d_pp + xom_dislocation_active — the TWIN read (peer of MLM's
//     vmc_spread_30d_pp / vmc_dislocation_active and MA's twin_spread_30d_pp).
//   • air_pocket_candidate_active + largest_1d_move_5s_pct + idiosyncratic_pp —
//     the geopolitical air-pocket PRICE event with its sector-relative
//     classification (≥3pp worse than XLE = possibly a Chevron asset event).
//     Price only: the headline classification lives in the LLM's prose.
//   • tco_canary_status — CVX's signature operational metric (TCO ≈ $6B of
//     Chevron-share FCF at $70 Brent, exported through one pipeline).
//   • buyback_guide_trend — whether the windfall reaches shareholders.
//   • adj_fcf_ttm_busd + downstream_earnings_ttm_busd + brent_ttm_avg +
//     henry_hub_ttm_avg + market_cap_busd — the five inputs of the normalized
//     FCF yield (the flagship strategic lens), propagated TOGETHER: no single
//     one is a valuation read, and any four cannot reproduce the yield.
//   • net_debt_ratio_ex_deconsolidation_pct + hesm_deconsolidation_state —
//     leverage travels with its basis state (the HESM exit removes ~$3.7B of
//     debt with no cash generated).
//
// Needs nothing new, already read by earlier blocks: regime (v1.1),
// twin_premium_pct (v1.4), share_count_change_yoy_pct (v1.5), the
// premium_pct_reliable / premium_unreliable_reason pair (v1.6 / v1.7, via the
// log-signals fold). NOT propagated, deliberately: q3_2025_in_ttm (it labels
// trailing_pe, which the snapshot does not carry, and the twin premium it
// would otherwise qualify is already hard-gated), revisions_signal_status and
// roce_spot_inflated (eps_revisions_* and roce_pct are not in the snapshot),
// forward_pe_consensus (SPOT — never scored), and production_growth_yoy_pct
// (Hess-contaminated context). All remain in signals.csv.
//
// Same forward-compatibility pattern throughout: blanks/absent columns no-op,
// fields attach only when populated, so other holdings and pre-v8.7 history
// stay clean. Aggregation logic remains symbol-agnostic — CVX stats accumulate
// from its first logged date forward, and ENB's historical rows keep
// aggregating unchanged as closed history.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";

const HISTORY_DIR = "docs/history";
const CSV_PATH = `${HISTORY_DIR}/signals.csv`;
const ACCURACY_PATH = `${HISTORY_DIR}/accuracy.json`;

mkdirSync(HISTORY_DIR, { recursive: true });

// ─── SIGNAL BUCKETS ──────────────────────────────────────────────────────────
// Map raw scores into discrete buckets for analysis.
// A "hit" for a buy signal = positive forward return.
// A "hit" for a sell signal = negative forward return.
function scoreToBucket(score) {
  if (score <= -60) return "STRONG_BUY";
  if (score <= -25) return "BUY";
  if (score <= 24)  return "NEUTRAL";
  if (score <= 59)  return "SELL";
  return "STRONG_SELL";
}

function isBuyBucket(bucket) {
  return bucket === "STRONG_BUY" || bucket === "BUY";
}

function isSellBucket(bucket) {
  return bucket === "SELL" || bucket === "STRONG_SELL";
}

// ─── NORMALIZE ROLE ──────────────────────────────────────────────────────────
// CSV parser auto-converts numeric-looking cells to floats, so row.role
// may come through as a number. Coerce to uppercase string so downstream
// .includes() / === comparisons are always safe.
function normalizeRole(v) {
  if (v === null || v === undefined || v === "") return "HOLD";
  return String(v).trim().toUpperCase();
}

// ─── PARSE CSV ───────────────────────────────────────────────────────────────
// v1.3: quote-aware CSV line splitter — esc() in log-signals quotes fields
// containing commas; naive split(",") miscounts those rows.
function splitCSVLine(line) {
  const out = [];
  let cur = "", inQ = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQ) {
      if (c === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; }
        else inQ = false;
      } else cur += c;
    } else if (c === '"') inQ = true;
    else if (c === ",") { out.push(cur); cur = ""; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

// v1.3: parse stats surfaced into accuracy.json (data_quality) + console.
const csvDataQuality = {
  header_width: null,
  rows_total: 0,
  rows_parsed: 0,
  rows_skipped: 0,
  skipped_by_width: {},   // { "30": n, "87": n, ... }
};

function parseCSV(path) {
  if (!existsSync(path)) return [];

  const raw = readFileSync(path, "utf-8").trim();
  const lines = raw.split("\n");
  if (lines.length < 2) return [];

  const headers = splitCSVLine(lines[0]);
  csvDataQuality.header_width = headers.length;
  const rows = [];

  for (let i = 1; i < lines.length; i++) {
    const vals = splitCSVLine(lines[i]);
    csvDataQuality.rows_total++;

    // v1.3 EXACT width contract: a row that doesn't match the header width
    // cannot be safely read by position — skip it rather than misparse it.
    if (vals.length !== headers.length) {
      csvDataQuality.rows_skipped++;
      const w = String(vals.length);
      csvDataQuality.skipped_by_width[w] = (csvDataQuality.skipped_by_width[w] || 0) + 1;
      continue;
    }

    const row = {};
    for (let j = 0; j < headers.length; j++) {
      const key = headers[j].trim();
      let val = (vals[j] || "").trim();
      // Try to parse numbers
      if (val !== "" && !isNaN(val)) val = parseFloat(val);
      row[key] = val;
    }
    rows.push(row);
    csvDataQuality.rows_parsed++;
  }

  if (csvDataQuality.rows_skipped > 0) {
    console.warn("");
    console.warn("⚠".repeat(34));
    console.warn(`⚠ CSV SCHEMA MISMATCH: skipped ${csvDataQuality.rows_skipped}/${csvDataQuality.rows_total} rows whose width ≠ header (${headers.length} cols).`);
    console.warn(`⚠ Skipped widths: ${Object.entries(csvDataQuality.skipped_by_width).map(([w, n]) => `${w}-field × ${n}`).join(", ")}`);
    console.warn("⚠ These rows were NOT misparsed — they were excluded from accuracy stats.");
    console.warn("⚠ FIX: run the 'Rebuild signals.csv' workflow (rebuild-signals-csv.mjs) once");
    console.warn("⚠ to unify the historical file under the current header.");
    console.warn("⚠".repeat(34));
    console.warn("");
  }

  return rows;
}

// ─── TRADING CALENDAR (v3.0) ─────────────────────────────────────────────────
// A logged date is scored only if the NYSE was open. Weekend runs (manual
// dispatch) and holiday runs (the weekday cron) log a row whose price merely
// repeats a neighbouring session, which duplicates an observation and shifts
// every "N trading days later" lookup by one. Holidays are computed from the
// NYSE rules rather than listed, so nothing here expires at year-end.
// Unscheduled closures (e.g. a national day of mourning) are not modelled.
function easterSunday(year) {
  // Anonymous Gregorian algorithm (Meeus/Jones/Butcher).
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31); // 3 = March, 4 = April
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

const calIso = (d) => d.toISOString().slice(0, 10);

// n-th given weekday (0 = Sunday) of a month.
function calNthWeekday(year, month0, weekday, n) {
  const first = new Date(Date.UTC(year, month0, 1));
  const offset = (weekday - first.getUTCDay() + 7) % 7;
  return new Date(Date.UTC(year, month0, 1 + offset + 7 * (n - 1)));
}

// Last given weekday of a month.
function calLastWeekday(year, month0, weekday) {
  const last = new Date(Date.UTC(year, month0 + 1, 0));
  const offset = (last.getUTCDay() - weekday + 7) % 7;
  return new Date(Date.UTC(year, month0, last.getUTCDate() - offset));
}

// Fixed-date holiday → the session actually closed. Sunday rolls to Monday.
// Saturday rolls back to Friday, EXCEPT New Year's Day, which the NYSE does not
// observe when it lands on a Saturday.
function calObserved(year, month0, day, saturdayRollsBack = true) {
  const d = new Date(Date.UTC(year, month0, day));
  const wd = d.getUTCDay();
  if (wd === 0) return new Date(Date.UTC(year, month0, day + 1));
  if (wd === 6) return saturdayRollsBack ? new Date(Date.UTC(year, month0, day - 1)) : null;
  return d;
}

const nyseHolidayCache = {};
function nyseHolidays(year) {
  if (nyseHolidayCache[year]) return nyseHolidayCache[year];
  const goodFriday = new Date(easterSunday(year).getTime() - 2 * 86400000);
  const list = [
    calObserved(year, 0, 1, false),    // New Year's Day
    calNthWeekday(year, 0, 1, 3),      // Martin Luther King Jr. Day — 3rd Monday of January
    calNthWeekday(year, 1, 1, 3),      // Washington's Birthday — 3rd Monday of February
    goodFriday,                        // Good Friday
    calLastWeekday(year, 4, 1),        // Memorial Day — last Monday of May
    calObserved(year, 5, 19),          // Juneteenth
    calObserved(year, 6, 4),           // Independence Day
    calNthWeekday(year, 8, 1, 1),      // Labor Day — 1st Monday of September
    calNthWeekday(year, 10, 4, 4),     // Thanksgiving — 4th Thursday of November
    calObserved(year, 11, 25),         // Christmas
  ].filter(Boolean).map(calIso);
  nyseHolidayCache[year] = new Set(list);
  return nyseHolidayCache[year];
}

// "weekend" | "holiday" | "unparseable" for a date the gate excludes, null for
// a trading day. Anything that is not a clean YYYY-MM-DD is excluded rather
// than guessed at.
function nonTradingReason(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr ?? "").trim());
  if (!m) return "unparseable";
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (calIso(d) !== m[0]) return "unparseable";
  const wd = d.getUTCDay();
  if (wd === 0 || wd === 6) return "weekend";
  if (nyseHolidays(+m[1]).has(m[0])) return "holiday";
  return null;
}

function isTradingDay(dateStr) {
  return nonTradingReason(dateStr) === null;
}

// ─── BUILD PRICE LOOKUP ──────────────────────────────────────────────────────
// From CSV rows, build a map: symbol → date → price
// This lets us compute forward returns by looking up price N days later.
function buildPriceLookup(rows) {
  const lookup = {}; // { symbol: { "2026-03-01": 42.50, ... } }

  for (const row of rows) {
    const sym = row.symbol;
    const date = row.date;
    const price = row.price;

    if (!sym || !date || !price || price === "") continue;

    if (!lookup[sym]) lookup[sym] = {};
    lookup[sym][date] = typeof price === "number" ? price : parseFloat(price);
  }

  return lookup;
}

// ─── GET TRADING DATES ───────────────────────────────────────────────────────
// Extract sorted unique dates from the CSV to map "N trading days later"
function getTradingDates(rows) {
  const dates = [...new Set(rows.map(r => r.date).filter(Boolean))];
  dates.sort();
  return dates;
}

// ─── COMPUTE FORWARD RETURNS ─────────────────────────────────────────────────
function computeForwardReturns(rows, priceLookup, tradingDates) {
  const results = []; // Array of { symbol, date, layer, score, bucket, fwd_1d, fwd_3d, fwd_5d, fwd_10d, fwd_20d, fwd_40d, fwd_60d }

  const dateIndex = {};
  tradingDates.forEach((d, i) => { dateIndex[d] = i; });

  const WINDOWS = [1, 3, 5, 10, 20, 40, 60];

  for (const row of rows) {
    const sym = row.symbol;
    const date = row.date;
    const entryPrice = typeof row.price === "number" ? row.price : parseFloat(row.price);

    if (!sym || !date || !entryPrice || isNaN(entryPrice)) continue;

    const idx = dateIndex[date];
    if (idx == null) continue;

    const prices = priceLookup[sym];
    if (!prices) continue;

    // Compute forward returns for each window
    const fwdReturns = {};
    for (const n of WINDOWS) {
      const fwdIdx = idx + n;
      if (fwdIdx < tradingDates.length) {
        const fwdDate = tradingDates[fwdIdx];
        const fwdPrice = prices[fwdDate];
        if (fwdPrice && !isNaN(fwdPrice)) {
          fwdReturns[`fwd_${n}d`] = +((fwdPrice - entryPrice) / entryPrice * 100).toFixed(4);
        }
      }
    }

    // Skip if no forward returns available (too recent)
    if (Object.keys(fwdReturns).length === 0) continue;

    // One entry per layer
    const layers = [
      { layer: "tactical",   score: row.tactical_score },
      { layer: "positional", score: row.positional_score },
      { layer: "strategic",  score: row.strategic_score },
      { layer: "composite",  score: row.composite_score },
    ];

    for (const { layer, score } of layers) {
      const s = typeof score === "number" ? score : parseFloat(score);
      if (isNaN(s)) continue;

      results.push({
        symbol: sym,
        date,
        layer,
        score: s,
        bucket: scoreToBucket(s),
        ...fwdReturns,
      });
    }
  }

  return results;
}

// ─── AGGREGATE STATS ─────────────────────────────────────────────────────────
function aggregateStats(forwardReturns) {
  // Structure: { symbol: { layer: { bucket: { count, hits_Nd, avg_return_Nd, ... } } } }
  // Also compute portfolio-wide stats.

  const stats = {};
  const portfolioStats = {};

  // Relevant windows per layer
  const LAYER_WINDOWS = {
    tactical:   ["fwd_1d", "fwd_3d", "fwd_5d"],
    positional: ["fwd_5d", "fwd_10d", "fwd_20d"],
    strategic:  ["fwd_20d", "fwd_40d", "fwd_60d"],
    composite:  ["fwd_5d", "fwd_20d", "fwd_60d"],
  };

  for (const r of forwardReturns) {
    const { symbol, layer, bucket } = r;

    // Per-symbol stats
    if (!stats[symbol]) stats[symbol] = {};
    if (!stats[symbol][layer]) stats[symbol][layer] = {};
    if (!stats[symbol][layer][bucket]) {
      stats[symbol][layer][bucket] = { count: 0 };
    }
    const b = stats[symbol][layer][bucket];
    b.count++;

    // Portfolio-wide stats
    if (!portfolioStats[layer]) portfolioStats[layer] = {};
    if (!portfolioStats[layer][bucket]) {
      portfolioStats[layer][bucket] = { count: 0 };
    }
    const pb = portfolioStats[layer][bucket];
    pb.count++;

    // Compute per-window stats
    const windows = LAYER_WINDOWS[layer] || [];
    for (const w of windows) {
      const ret = r[w];
      if (ret == null) continue;

      // Per-symbol
      if (!b[w]) b[w] = { returns: [], hits: 0, misses: 0 };
      b[w].returns.push(ret);
      // "Hit" = return matches signal direction
      if (isBuyBucket(bucket) && ret > 0) b[w].hits++;
      else if (isSellBucket(bucket) && ret < 0) b[w].hits++;
      else if (bucket === "NEUTRAL") b[w].hits++; // Neutral is always "right" if small move
      else b[w].misses++;

      // Portfolio-wide
      if (!pb[w]) pb[w] = { returns: [], hits: 0, misses: 0 };
      pb[w].returns.push(ret);
      if (isBuyBucket(bucket) && ret > 0) pb[w].hits++;
      else if (isSellBucket(bucket) && ret < 0) pb[w].hits++;
      else if (bucket === "NEUTRAL") pb[w].hits++;
      else pb[w].misses++;
    }
  }

  // Compute summary stats (hit rate, avg return, median return)
  const summarize = (obj) => {
    for (const layer of Object.keys(obj)) {
      for (const bucket of Object.keys(obj[layer])) {
        const b = obj[layer][bucket];
        for (const key of Object.keys(b)) {
          if (key === "count") continue;
          const data = b[key];
          if (!data || !data.returns) continue;

          const n = data.returns.length;
          data.n = n;
          data.hit_rate = n > 0 ? +(data.hits / n * 100).toFixed(1) : null;
          data.avg_return = n > 0 ? +(data.returns.reduce((a, b) => a + b, 0) / n).toFixed(4) : null;

          // Median
          const sorted = [...data.returns].sort((a, b) => a - b);
          data.median_return = n > 0 ? +(sorted[Math.floor(n / 2)]).toFixed(4) : null;

          // Remove raw returns array to keep JSON compact
          delete data.returns;
        }
      }
    }
  };

  // bySymbol has one extra nesting level: stats[symbol][layer][bucket]
  for (const sym of Object.keys(stats)) {
    summarize(stats[sym]);
  }
  summarize(portfolioStats);

  return { bySymbol: stats, portfolio: portfolioStats };
}

// ─── GENERATE YESTERDAY'S SNAPSHOT ───────────────────────────────────────────
// For calibration injection: what did each holding score yesterday, and what
// happened to the price since?
//
// v1.1: Also propagates v3 regime context (regime, regime_pmi, weights{t,p,s})
// when the CSV row carries those columns. They were added by log-signals v3
// and are LIN-only in current builds — blank cells elsewhere produce empty
// strings from the CSV parser, which the helpers below convert to null and
// then omit from the output object so non-LIN holdings stay clean.
//
// v1.2: Also propagates NOW v7.6 cohort context (cohort_premium_pct,
// rotation_pressure_pp, igv_vs_spy_30d_pp, crpo_growth_pct) when the CSV
// row carries those columns. Added by log-signals v4 and currently NOW-only.
// Same forward-compatibility pattern: helpers coerce blanks to null and
// fields only attach when populated, so non-NOW holdings stay clean and
// pre-v4 CSV history is a no-op.
//
// v1.4: Also propagates MA + ISRG v8.3 context (MA: twin_premium_pct,
// twin_spread_30d_pp, duopoly_vs_spy_pp, disruption_fear_regime,
// cross_border_growth_pct; ISRG: cohort_rotation_pp, ihi_vs_spy_30d_pp,
// procedure_growth_pct, moat_status, instrument_transition_status) when the
// CSV row carries those columns. Added by log-signals V8.3.0. Same pattern.
//
// v1.6: Also propagates MLM v8.5 context (the federal authorization regime
// triple, xlb_vs_spy_30d_pp, mix_adjusted_organic_pricing_pct, the
// organic_volume/weather PAIR, reported_asp_signal_status, the VMC twin read,
// cash_gross_profit_per_ton, each multiple WITH its basis tag, the LNA
// glidepath block, the roic/distortion PAIR, and — most importantly — the
// premium_pct_reliable / trailing_discount_artifact_suspected flags that make
// the already-propagated cohort_premium_pct interpretable on MLM rows).
// v1.5: Also propagates RDDT v8.4 context (xlc_vs_spy_30d_pp,
// ad_revenue_growth_yoy_pct, arpu_growth_yoy_pct, search_referral_status,
// licensing_status, competitive_threat, share_count_change_yoy_pct, and the
// ps_pct_of_3y_avg / own_history_window_partial pair) when the CSV row
// carries those columns. Added by log-signals V8.4.0. Same pattern. RDDT's
// rotation reuses the shared cohort_rotation_pp read above.
//
// v1.7: Also propagates UBER v8.6 context — value_trap_gate_active (the first
// flag here that qualifies a SCORE: true means strategic_score was floored at
// 0 by rule), premium_unreliable_reason + tax_release_in_ttm (completing the
// cohort_premium_pct pairing across the 2026-11-04 calendar trap),
// av_supply_regime_state, the Delivery Hero state/basis/leverage triple,
// xly_vs_spy_30d_pp, the Mobility/Delivery canary PAIR, owner_fcf_yield_pct,
// the AV-shock price-event/attribution trio, UBER's multiples WITH their basis
// tags, and roic_gaap_inflated — when the CSV row carries those columns. Added
// by log-signals V8.6.0. Same pattern.
//
// v1.8: Also propagates CVX v8.7 context — cycle_gate_active + cycle_gate_side
// (the second flag here that qualifies a SCORE: true means strategic_score was
// bounded at 0 by rule), share_count_base_clean (pairs with
// share_count_change_yoy_pct across the Hess anniversary), brent_spot (the
// weight-gate driver), xle_vs_spy_30d_pp, the XOM twin read, the air-pocket
// price event, tco_canary_status, buyback_guide_trend, the five
// normalized-FCF inputs, and leverage ex-HESM with its state — when the CSV
// row carries those columns. Added by log-signals V8.7.0. Same pattern.
//
// v1.9: Also propagates NVDA v8.8 context — driver_stale (pairs with regime:
// the per-print regime driver was withheld and the base triple applied),
// the capex-coverage read (ratio + partial flag + zone + the two aggregates +
// the FCF-negative names, TOGETHER), the SMH factor spread/dislocation pair,
// smh_vs_spy_30d_pp, the air-pocket screen's aligned SMH leg, the two canaries
// (gross margin + its canary label; the capex-guide trajectory), beat vs guide
// + its inflection flag, share_capture_pp, the dso_trend / receivables-canary
// pair, forward_peg, clean_trailing_pe, financed_demand_share_pct,
// earnings_window_active (the first flag here that labels a TACTICAL score),
// and taiwan_headline_class — when the CSV row carries those columns. Added by
// log-signals V8.8.0. cycle_gate_active / cycle_gate_side and the air-pocket
// trio need no new read: log-signals V8.8.0 reuses those columns. Same pattern.
// v2.0: Also propagates JPM v8.9 context — credit_velocity_missing (pairs with
// regime: the regime was set on the level alone) with hy_oas_90d_change_bp,
// the tangible-book read (price_to_tbv + tbv_verified + tbv_per_share +
// tbv_period_end + tbv_source, TOGETHER), the peer-median premium trio, the
// peer-median dislocation set (spread, z, the two flags and the basis that
// labels them) and kbwb_vs_spy_30d_pp — when the CSV row carries those
// columns. Added by log-signals V8.9.0. cycle_gate_active / cycle_gate_side
// need no new read (the return gate reuses them; the side may now read
// "neutral"). Same pattern.
function getYesterdaySnapshot(rows, tradingDates) {
  if (tradingDates.length < 2) return null;

  const yesterday = tradingDates[tradingDates.length - 1];
  const yesterdayRows = rows.filter(r => r.date === yesterday);

  if (yesterdayRows.length === 0) return null;

  const numOrNull = (v) => {
    if (v === null || v === undefined || v === "") return null;
    const n = typeof v === "number" ? v : parseFloat(v);
    return isNaN(n) ? null : n;
  };
  const strOrNull = (v) => {
    if (v === null || v === undefined || v === "") return null;
    const s = String(v).trim();
    return s ? s : null;
  };
  // v1.5: booleans arrive from the CSV as the strings "true"/"false" (the
  // parser's isNaN guard leaves them alone), so neither numOrNull nor
  // strOrNull gives a usable value — strOrNull would hand downstream the
  // string "false", which is truthy. Anything unrecognized returns null
  // rather than guessing, so a malformed cell cannot silently read as false.
  const boolOrNull = (v) => {
    if (v === null || v === undefined || v === "") return null;
    if (typeof v === "boolean") return v;
    const s = String(v).trim().toLowerCase();
    if (s === "true") return true;
    if (s === "false") return false;
    return null;
  };

  const snapshot = { date: yesterday, holdings: {} };

  for (const row of yesterdayRows) {
    const holding = {
      price: typeof row.price === "number" ? row.price : parseFloat(row.price),
      tactical_score: typeof row.tactical_score === "number" ? row.tactical_score : parseFloat(row.tactical_score),
      positional_score: typeof row.positional_score === "number" ? row.positional_score : parseFloat(row.positional_score),
      strategic_score: typeof row.strategic_score === "number" ? row.strategic_score : parseFloat(row.strategic_score),
      composite_score: typeof row.composite_score === "number" ? row.composite_score : parseFloat(row.composite_score),
      recommendation: row.recommendation,
      role: normalizeRole(row.role),
    };

    // v1.1: v3 regime context — only attached when CSV cells are populated.
    // Older CSV rows (pre-v3 log-signals) don't have these columns; the
    // parser leaves row.regime / row.regime_pmi / row.weight_* undefined,
    // and the helpers + conditional attachments make this a no-op.
    const regime = strOrNull(row.regime);
    const regimePmi = numOrNull(row.regime_pmi);
    const wt = numOrNull(row.weight_t);
    const wp = numOrNull(row.weight_p);
    const ws = numOrNull(row.weight_s);

    if (regime != null) holding.regime = regime;
    if (regimePmi != null) holding.regime_pmi = regimePmi;
    if (wt != null && wp != null && ws != null) {
      holding.weights = { t: wt, p: wp, s: ws };
    }

    // v1.2: NOW v7.6 cohort context — only attached when CSV cells are
    // populated (NOW-only in current builds). Pre-v4 log-signals CSV history
    // leaves these columns undefined, helpers no-op, non-NOW rows stay clean.
    const cohortPremium = numOrNull(row.cohort_premium_pct);
    const rotationPressure = numOrNull(row.rotation_pressure_pp);
    const igvVsSpy = numOrNull(row.igv_vs_spy_30d_pp);
    const crpoGrowth = numOrNull(row.crpo_growth_pct);

    if (cohortPremium != null) holding.cohort_premium_pct = cohortPremium;
    if (rotationPressure != null) holding.rotation_pressure_pp = rotationPressure;
    if (igvVsSpy != null) holding.igv_vs_spy_30d_pp = igvVsSpy;
    if (crpoGrowth != null) holding.crpo_growth_pct = crpoGrowth;

    // v1.4: MA + ISRG v8.3 context — only attached when CSV cells are
    // populated (MA-only / ISRG-only in current builds). Pre-v8.3 CSV history
    // leaves these columns undefined, helpers no-op, other holdings stay
    // clean. ISRG's cohort premium arrives via the shared cohort_premium_pct
    // read above — nothing ISRG-specific needed for it.
    const twinPremium = numOrNull(row.twin_premium_pct);
    const twinSpread30d = numOrNull(row.twin_spread_30d_pp);
    const duopolyVsSpy = numOrNull(row.duopoly_vs_spy_pp);
    const fearRegime = strOrNull(row.disruption_fear_regime);
    const crossBorder = numOrNull(row.cross_border_growth_pct);

    if (twinPremium != null) holding.twin_premium_pct = twinPremium;
    if (twinSpread30d != null) holding.twin_spread_30d_pp = twinSpread30d;
    if (duopolyVsSpy != null) holding.duopoly_vs_spy_pp = duopolyVsSpy;
    if (fearRegime != null) holding.disruption_fear_regime = fearRegime;
    if (crossBorder != null) holding.cross_border_growth_pct = crossBorder;

    const cohortRotation = numOrNull(row.cohort_rotation_pp);
    const ihiVsSpy = numOrNull(row.ihi_vs_spy_30d_pp);
    const procedureGrowth = numOrNull(row.procedure_growth_pct);
    const moatStatus = strOrNull(row.moat_status);
    const transitionStatus = strOrNull(row.instrument_transition_status);

    if (cohortRotation != null) holding.cohort_rotation_pp = cohortRotation;
    if (ihiVsSpy != null) holding.ihi_vs_spy_30d_pp = ihiVsSpy;
    if (procedureGrowth != null) holding.procedure_growth_pct = procedureGrowth;
    if (moatStatus != null) holding.moat_status = moatStatus;
    if (transitionStatus != null) holding.instrument_transition_status = transitionStatus;

    // v1.5: RDDT v8.4 context — only attached when CSV cells are populated
    // (RDDT-only in current builds). Pre-v8.4 CSV history leaves these columns
    // undefined, helpers no-op, other holdings stay clean. RDDT's ads-cohort
    // rotation arrives via the shared cohort_rotation_pp read above — nothing
    // RDDT-specific needed for it.
    const xlcVsSpy = numOrNull(row.xlc_vs_spy_30d_pp);
    const adRevGrowth = numOrNull(row.ad_revenue_growth_yoy_pct);
    const arpuGrowth = numOrNull(row.arpu_growth_yoy_pct);
    const referralStatus = strOrNull(row.search_referral_status);
    const licensingStatus = strOrNull(row.licensing_status);
    const competitiveThreat = strOrNull(row.competitive_threat);
    const shareCountChange = numOrNull(row.share_count_change_yoy_pct);
    const psPctOfAvg = numOrNull(row.ps_pct_of_3y_avg);
    const ownHistPartial = boolOrNull(row.own_history_window_partial);

    if (xlcVsSpy != null) holding.xlc_vs_spy_30d_pp = xlcVsSpy;
    if (adRevGrowth != null) holding.ad_revenue_growth_yoy_pct = adRevGrowth;
    if (arpuGrowth != null) holding.arpu_growth_yoy_pct = arpuGrowth;
    if (referralStatus != null) holding.search_referral_status = referralStatus;
    if (licensingStatus != null) holding.licensing_status = licensingStatus;
    if (competitiveThreat != null) holding.competitive_threat = competitiveThreat;
    // ⚠ POSITIVE = DILUTION here. MA's buyback_share_reduction_yoy_pct uses the
    // opposite convention (negative = shares shrank). Never compare the two.
    if (shareCountChange != null) holding.share_count_change_yoy_pct = shareCountChange;
    // ps_pct_of_3y_avg and own_history_window_partial travel TOGETHER. The
    // ratio without the flag invites a consumer to treat RDDT's ~2.4-year
    // sample (listed March 2024) like ISRG's decade of multiple history.
    if (psPctOfAvg != null) holding.ps_pct_of_3y_avg = psPctOfAvg;
    if (ownHistPartial != null) holding.own_history_window_partial = ownHistPartial;

    // v1.6: MLM v8.5 context — only attached when CSV cells are populated
    // (MLM-only in current builds). Pre-v8.5 CSV history leaves these columns
    // undefined, helpers no-op, other holdings stay clean. MLM's aggregates
    // rotation arrives via the shared cohort_rotation_pp read above — nothing
    // MLM-specific needed for it.

    // ★★ THE PAIRED FLAGS FOR cohort_premium_pct. The v1.2 block above attaches
    // cohort_premium_pct unconditionally. On MLM rows that number is roughly
    // −50% and is an ACCOUNTING ARTIFACT (Quikrete divestiture gain inflating
    // TTM earnings, so the trailing P/E the premium is computed from is
    // meaningless). These two flags are what make the stored value
    // interpretable to any future calibration study. Without them accuracy.json
    // would teach a relationship between "deep cohort discount" and forward
    // returns that does not exist. Attach them BEFORE anything else MLM-ish so
    // the pairing is impossible to miss when reading this block.
    const premiumReliable = boolOrNull(row.premium_pct_reliable);
    const trailingArtifact = boolOrNull(row.trailing_discount_artifact_suspected);
    if (premiumReliable != null) holding.premium_pct_reliable = premiumReliable;
    if (trailingArtifact != null) holding.trailing_discount_artifact_suspected = trailingArtifact;

    // Public construction funding regime — the V8.4 MLM weight-gate driver, and
    // the first CATEGORICAL regime driver in this file (MA/ISRG/RDDT all gate on
    // a numeric factor spread). ⚠ "short_term_extension" is the BASE CASE, not
    // a downgrade: twelve extensions followed TEA-21 and ten followed
    // SAFETEA-LU. A study must not read it as a negative regime.
    const fedAuth = strOrNull(row.federal_authorization_status);
    const daysToExpiry = numOrNull(row.days_to_authorization_expiry);
    const dotTrend = strOrNull(row.state_dot_budget_trend);
    const xlbVsSpy = numOrNull(row.xlb_vs_spy_30d_pp);

    if (fedAuth != null) holding.federal_authorization_status = fedAuth;
    if (daysToExpiry != null) holding.days_to_authorization_expiry = daysToExpiry;
    if (dotTrend != null) holding.state_dot_budget_trend = dotTrend;
    if (xlbVsSpy != null) holding.xlb_vs_spy_30d_pp = xlbVsSpy;

    // MLM's signature operational metric. Aggregates have no exchange price, so
    // mix-adjusted organic pricing IS the local-monopoly test; below 1% is the
    // cleanest falsifier in the model.
    const mixAdjPricing = numOrNull(row.mix_adjusted_organic_pricing_pct);
    if (mixAdjPricing != null) holding.mix_adjusted_organic_pricing_pct = mixAdjPricing;

    // organic_volume_growth_pct and weather_impact_flag travel TOGETHER and are
    // misleading apart — the same pairing logic as ps_pct/own_history above.
    // Aggregates is the most weather-contaminated quarterly print in the book:
    // a negative organic-volume reading carrying "material_headwind" is RAIN,
    // not demand destruction, and the engine removes the penalty entirely. A
    // study reading the volume number alone would attribute weather to demand.
    const organicVolume = numOrNull(row.organic_volume_growth_pct);
    const weatherFlag = strOrNull(row.weather_impact_flag);
    if (organicVolume != null) holding.organic_volume_growth_pct = organicVolume;
    if (weatherFlag != null) holding.weather_impact_flag = weatherFlag;

    // Records WHY reported ASP is absent from scoring during M&A integration
    // (mix-contaminated: Q2'26 printed −2% reported vs +3.7% organic
    // mix-adjusted). The absence of a scored value is itself information.
    const reportedAspStatus = strOrNull(row.reported_asp_signal_status);
    if (reportedAspStatus != null) holding.reported_asp_signal_status = reportedAspStatus;

    // The TWIN read — peer of MA's twin_premium_pct / twin_spread_30d_pp.
    // Carried separately from the cohort average because VMC is the only true
    // like-for-like US aggregates pure play; averaging it away would destroy
    // this archetype's single most informative tactical input.
    // ⚠ mlm_vs_vmc_pct is computed from the SAME contaminated trailing basis as
    // cohort_premium_pct, so premium_pct_reliable gates this too.
    const mlmVsVmc = numOrNull(row.mlm_vs_vmc_pct);
    const vmcSpread30d = numOrNull(row.vmc_spread_30d_pp);
    const vmcDislocation = boolOrNull(row.vmc_dislocation_active);
    if (mlmVsVmc != null) holding.mlm_vs_vmc_pct = mlmVsVmc;
    if (vmcSpread30d != null) holding.vmc_spread_30d_pp = vmcSpread30d;
    if (vmcDislocation != null) holding.vmc_dislocation_active = vmcDislocation;

    const cashGpPerTon = numOrNull(row.cash_gross_profit_per_ton);
    if (cashGpPerTon != null) holding.cash_gross_profit_per_ton = cashGpPerTon;

    // Each multiple travels WITH its basis tag. Comparing a forward multiple
    // against a trailing one fabricates a re-rating; the basis is what tells a
    // consumer which comparison the stored number actually supports.
    const forwardPe = numOrNull(row.forward_pe);
    const forwardPeBasis = strOrNull(row.forward_pe_consensus_basis);
    const evEbitda = numOrNull(row.ev_ebitda);
    const evEbitdaBasis = strOrNull(row.ev_ebitda_basis);
    const proFormaEvEbitda = numOrNull(row.pro_forma_ev_ebitda);
    const proFormaBasisOk = boolOrNull(row.pro_forma_basis_consistent);

    if (forwardPe != null) holding.forward_pe = forwardPe;
    if (forwardPeBasis != null) holding.forward_pe_consensus_basis = forwardPeBasis;
    if (evEbitda != null) holding.ev_ebitda = evEbitda;
    if (evEbitdaBasis != null) holding.ev_ebitda_basis = evEbitdaBasis;
    if (proFormaEvEbitda != null) holding.pro_forma_ev_ebitda = proFormaEvEbitda;
    if (proFormaBasisOk != null) holding.pro_forma_basis_consistent = proFormaBasisOk;

    // ⚠ Leverage is scored on the GLIDEPATH, never the level — 3.7x at close is
    // the plan working as announced (target sub-2.5x within 24 months). Reading
    // pro_forma_net_leverage without delever_glidepath_status would score a
    // successful deal as a risk event.
    const lnaState = strOrNull(row.lna_integration_state);
    const proFormaLeverage = numOrNull(row.pro_forma_net_leverage);
    const glidepath = strOrNull(row.delever_glidepath_status);
    if (lnaState != null) holding.lna_integration_state = lnaState;
    if (proFormaLeverage != null) holding.pro_forma_net_leverage = proFormaLeverage;
    if (glidepath != null) holding.delever_glidepath_status = glidepath;

    // roic_pct and roic_denominator_distorted travel TOGETHER. TRUE means the
    // capital base was inflated by acquisitions ahead of their earnings, so
    // roic_pct is NOT a quality read on that row.
    const roic = numOrNull(row.roic_pct);
    const roicDistorted = boolOrNull(row.roic_denominator_distorted);
    if (roic != null) holding.roic_pct = roic;
    if (roicDistorted != null) holding.roic_denominator_distorted = roicDistorted;

    // v1.7: UBER v8.6 context — only attached when CSV cells are populated
    // (UBER-only in current builds). Pre-v8.6 CSV history leaves these columns
    // undefined, helpers no-op, other holdings stay clean. UBER's marketplace
    // rotation arrives via the shared cohort_rotation_pp read above, its net
    // share count via share_count_change_yoy_pct, its ROIC via roic_pct.

    // ★★ THE FLAG THAT QUALIFIES A SCORE. true = UBER's blended strategic
    // score was FLOORED at 0 by the value-trap gate (disintermediating AV
    // regime + Mobility canary <12% cc or unknown) — strategic_score above is a
    // rule output on that day, not a judgment. false = evaluated and clear.
    // Attached first so the pairing with strategic_score cannot be missed.
    const valueTrapGate = boolOrNull(row.value_trap_gate_active);
    if (valueTrapGate != null) holding.value_trap_gate_active = valueTrapGate;

    // ★★ Completes the cohort_premium_pct / premium_pct_reliable pairing. The
    // reason distinguishes UBER's artifact (tax release + revaluations on its
    // own leg, LYFT's tax-benefit P/E on the peer leg) from MLM's (divestiture
    // gain). tax_release_in_ttm flips true → false at the 2026-11-04 print —
    // the day UBER's trailing P/E roughly doubles on accounting alone.
    const premiumReason = strOrNull(row.premium_unreliable_reason);
    const taxReleaseInTtm = boolOrNull(row.tax_release_in_ttm);
    if (premiumReason != null) holding.premium_unreliable_reason = premiumReason;
    if (taxReleaseInTtm != null) holding.tax_release_in_ttm = taxReleaseInTtm;

    // AV supply regime — the V8.5 UBER weight-gate driver (categorical, like
    // MLM's federal_authorization_status). ⚠ "leader_exiting_tail_aggregating"
    // is the BASE CASE (contested, scores zero), NOT a downgrade.
    const avSupplyState = strOrNull(row.av_supply_regime_state);
    const xlyVsSpy = numOrNull(row.xly_vs_spy_30d_pp);
    if (avSupplyState != null) holding.av_supply_regime_state = avSupplyState;
    if (xlyVsSpy != null) holding.xly_vs_spy_30d_pp = xlyVsSpy;

    // Delivery Hero — PENDING, scored STANDALONE. dh_basis_scored labels the
    // day the basis changes; gross_leverage is read against the stated <2x
    // ceiling, never as a level, so it travels with the deal state.
    const dhState = strOrNull(row.dh_offer_state);
    const dhBasis = strOrNull(row.dh_basis_scored);
    const grossLeverage = numOrNull(row.gross_leverage);
    if (dhState != null) holding.dh_offer_state = dhState;
    if (dhBasis != null) holding.dh_basis_scored = dhBasis;
    if (grossLeverage != null) holding.gross_leverage = grossLeverage;

    // UBER's signature operational metric, as a PAIR. The canary is the GAP:
    // Mobility below 12% WHILE Delivery holds = AV disintermediation; both
    // slowing together = the consumer cycle. Neither number alone separates them.
    const mobilityGb = numOrNull(row.mobility_gb_growth_cc_pct);
    const deliveryGb = numOrNull(row.delivery_gb_growth_cc_pct);
    if (mobilityGb != null) holding.mobility_gb_growth_cc_pct = mobilityGb;
    if (deliveryGb != null) holding.delivery_gb_growth_cc_pct = deliveryGb;

    // The flagship strategic lens — FCF less SBC (~6.1%, not the ~7.5% headline).
    const ownerFcfYield = numOrNull(row.owner_fcf_yield_pct);
    if (ownerFcfYield != null) holding.owner_fcf_yield_pct = ownerFcfYield;

    // The AV-shock PRICE event and the LLM's ATTRIBUTION of it, kept apart —
    // whether unattributed −4% days prove to be AV news is what this loop
    // should learn, and it needs both sides to learn it.
    const shockCandidate = boolOrNull(row.av_shock_candidate_active);
    const worst1d = numOrNull(row.worst_1d_return_5s_pct);
    const shockAttributed = boolOrNull(row.av_headline_shock_active);
    if (shockCandidate != null) holding.av_shock_candidate_active = shockCandidate;
    if (worst1d != null) holding.worst_1d_return_5s_pct = worst1d;
    if (shockAttributed != null) holding.av_headline_shock_active = shockAttributed;

    // Each multiple WITH its basis tag (v1.6 principle). UBER's own fields,
    // separate from MLM's forward_pe / ev_ebitda — the Adj, Adj-less-SBC and
    // GAAP EBITDA bases span ~5 turns on the same EV.
    const fwdPeNonGaap = numOrNull(row.forward_pe_non_gaap);
    const sbcTreatment = strOrNull(row.non_gaap_eps_sbc_treatment);
    const evAdjEbitda = numOrNull(row.ev_adj_ebitda);
    const evAdjEbitdaBasis = strOrNull(row.ev_adj_ebitda_basis);
    if (fwdPeNonGaap != null) holding.forward_pe_non_gaap = fwdPeNonGaap;
    if (sbcTreatment != null) holding.non_gaap_eps_sbc_treatment = sbcTreatment;
    if (evAdjEbitda != null) holding.ev_adj_ebitda = evAdjEbitda;
    if (evAdjEbitdaBasis != null) holding.ev_adj_ebitda_basis = evAdjEbitdaBasis;

    // Pairs with roic_pct (v1.6). ⚠ NOT roic_denominator_distorted: UBER's
    // NUMERATOR is tax-inflated, MLM's DENOMINATOR is acquisition-inflated.
    const roicGaapInflated = boolOrNull(row.roic_gaap_inflated);
    if (roicGaapInflated != null) holding.roic_gaap_inflated = roicGaapInflated;

    // v1.8: CVX v8.7 context — only attached when CSV cells are populated
    // (CVX-only in current builds). Pre-v8.7 CSV history leaves these columns
    // undefined, helpers no-op, other holdings stay clean. CVX's twin premium
    // arrives via twin_premium_pct (v1.4), its qualifier pair via
    // premium_pct_reliable / premium_unreliable_reason (log-signals folds the
    // twin-block keys), its oil-regime band via regime (v1.1).

    // ★★ THE SECOND FLAG THAT QUALIFIES A SCORE. true = CVX's blended strategic
    // score was BOUNDED by the cycle-position gate — floored at 0 (no_buy,
    // Brent > $98) or capped at 0 (no_trim, Brent < $42). strategic_score above
    // is rule-bounded on that day. ⚠ Fails closed: true / no_buy every day
    // Brent sits above $98. false = evaluated and clear. Attached first so the
    // pairing with strategic_score cannot be missed.
    const cycleGate = boolOrNull(row.cycle_gate_active);
    const cycleGateSide = strOrNull(row.cycle_gate_side);
    if (cycleGate != null) holding.cycle_gate_active = cycleGate;
    if (cycleGateSide != null) holding.cycle_gate_side = cycleGateSide;

    // ★★ Pairs with share_count_change_yoy_pct (v1.5). FALSE = the YoY window
    // crosses the 2025-07-18 Hess close (~+14% mechanical "dilution") — the
    // number on that row is not a buyback or dilution read.
    const shareBaseClean = boolOrNull(row.share_count_base_clean);
    if (shareBaseClean != null) holding.share_count_base_clean = shareBaseClean;

    // The V8.6 CVX weight-gate driver — spot Brent against the fixed $70 deck
    // (the first price-level driver here). The band arrives via regime.
    const brentSpot = numOrNull(row.brent_spot);
    const xleVsSpy = numOrNull(row.xle_vs_spy_30d_pp);
    if (brentSpot != null) holding.brent_spot = brentSpot;
    if (xleVsSpy != null) holding.xle_vs_spy_30d_pp = xleVsSpy;

    // The TWIN read — peer of MLM's vmc_spread_30d_pp / vmc_dislocation_active.
    // CVX lagging XOM by more than 4pp over 30 days is the signature setup.
    const xomSpread30d = numOrNull(row.xom_spread_30d_pp);
    const xomDislocation = boolOrNull(row.xom_dislocation_active);
    if (xomSpread30d != null) holding.xom_spread_30d_pp = xomSpread30d;
    if (xomDislocation != null) holding.xom_dislocation_active = xomDislocation;

    // The air-pocket PRICE event with its sector-relative classification
    // (idiosyncratic_pp ≤ −3 = possibly a Chevron asset event, not bought blind).
    const airPocket = boolOrNull(row.air_pocket_candidate_active);
    const largestMove = numOrNull(row.largest_1d_move_5s_pct);
    const idiosyncratic = numOrNull(row.idiosyncratic_pp);
    if (airPocket != null) holding.air_pocket_candidate_active = airPocket;
    if (largestMove != null) holding.largest_1d_move_5s_pct = largestMove;
    if (idiosyncratic != null) holding.idiosyncratic_pp = idiosyncratic;

    // CVX's signature operational metric, and whether the windfall reaches
    // shareholders.
    const tcoCanary = strOrNull(row.tco_canary_status);
    const buybackGuideTrend = strOrNull(row.buyback_guide_trend);
    if (tcoCanary != null) holding.tco_canary_status = tcoCanary;
    if (buybackGuideTrend != null) holding.buyback_guide_trend = buybackGuideTrend;

    // The five inputs of the normalized FCF yield travel TOGETHER — no single
    // one is a valuation read, and any four cannot reproduce the yield.
    const adjFcfTtm = numOrNull(row.adj_fcf_ttm_busd);
    const downstreamTtm = numOrNull(row.downstream_earnings_ttm_busd);
    const brentTtm = numOrNull(row.brent_ttm_avg);
    const henryHubTtm = numOrNull(row.henry_hub_ttm_avg);
    const marketCapBusd = numOrNull(row.market_cap_busd);
    if (adjFcfTtm != null) holding.adj_fcf_ttm_busd = adjFcfTtm;
    if (downstreamTtm != null) holding.downstream_earnings_ttm_busd = downstreamTtm;
    if (brentTtm != null) holding.brent_ttm_avg = brentTtm;
    if (henryHubTtm != null) holding.henry_hub_ttm_avg = henryHubTtm;
    if (marketCapBusd != null) holding.market_cap_busd = marketCapBusd;

    // Leverage travels with its basis state — the HESM exit removes ~$3.7B of
    // debt with no cash generated.
    const ndrExDecon = numOrNull(row.net_debt_ratio_ex_deconsolidation_pct);
    const hesmState = strOrNull(row.hesm_deconsolidation_state);
    if (ndrExDecon != null) holding.net_debt_ratio_ex_deconsolidation_pct = ndrExDecon;
    if (hesmState != null) holding.hesm_deconsolidation_state = hesmState;

    // v1.9: NVDA v8.8 context — only attached when CSV cells are populated
    // (NVDA-only in current builds). Pre-v8.8 CSV history leaves these columns
    // undefined, helpers no-op, other holdings stay clean. NVDA's twin premium
    // arrives via twin_premium_pct (v1.4) with its qualifier pair (v1.6 / v1.7
    // fold), its cycle gate via cycle_gate_active / cycle_gate_side (v1.8), its
    // air-pocket price event via the v1.8 trio (same payload keys as CVX), and
    // its regime band via regime (v1.1).

    // ★★ Pairs with regime (v1.1). TRUE = fetch v4.21 withheld the per-print
    // regime driver (the print has passed, the guide predates it) and the engine
    // wrote "base_stale" + the base triple — the weights on this row are a
    // fallback, not a regime read. Attached first, beside the gate flags above.
    const driverStale = boolOrNull(row.driver_stale);
    if (driverStale != null) holding.driver_stale = driverStale;

    // ★★ The flagship strategic lens travels TOGETHER: the two aggregates
    // reproduce the ratio, coverage_partial says whether all four big-four
    // companies were in it (TRUE = overstated if the missing name burns cash;
    // the engine's gate fails closed on it), and the negatives name the burners.
    const coverageRatio = numOrNull(row.capex_coverage_ratio);
    const coveragePartial = boolOrNull(row.coverage_partial);
    const coverageZone = strOrNull(row.coverage_zone);
    const big4Ocf = numOrNull(row.big4_ocf_ttm_busd);
    const big4Capex = numOrNull(row.big4_capex_ttm_busd);
    const big4Negatives = strOrNull(row.big4_fcf_negative_names);
    if (coverageRatio != null) holding.capex_coverage_ratio = coverageRatio;
    if (coveragePartial != null) holding.coverage_partial = coveragePartial;
    if (coverageZone != null) holding.coverage_zone = coverageZone;
    if (big4Ocf != null) holding.big4_ocf_ttm_busd = big4Ocf;
    if (big4Capex != null) holding.big4_capex_ttm_busd = big4Capex;
    if (big4Negatives != null) holding.big4_fcf_negative_names = big4Negatives;

    // THE signature tactical read — NVDA lagging SMH (its own factor) by more
    // than 5pp over 30 days. Peer of CVX's xom_* pair and MLM's vmc_* pair.
    const smhSpread30d = numOrNull(row.smh_spread_30d_pp);
    const aiTradeDislocation = boolOrNull(row.ai_trade_dislocation_active);
    const smhVsSpy = numOrNull(row.smh_vs_spy_30d_pp);
    if (smhSpread30d != null) holding.smh_spread_30d_pp = smhSpread30d;
    if (aiTradeDislocation != null) holding.ai_trade_dislocation_active = aiTradeDislocation;
    if (smhVsSpy != null) holding.smh_vs_spy_30d_pp = smhVsSpy;

    // The air-pocket screen's aligned factor leg. The trio above (v1.8) already
    // attached on this row; this makes "idiosyncratic_pp is vs SMH" explicit.
    const smhSameDay = numOrNull(row.smh_same_day_return_pct);
    if (smhSameDay != null) holding.smh_same_day_return_pct = smhSameDay;

    // The two CANARIES — positional's operational metrics. gross_margin_canary
    // qualifies gross_margin_pct (intact ≥73 · degraded 70–73 · broken <70 =
    // thesis-level); the trajectory is the LLM's classification of the four
    // latest hyperscaler guides (raised / held / cut).
    const grossMargin = numOrNull(row.gross_margin_pct);
    const grossMarginCanary = strOrNull(row.gross_margin_canary);
    const capexGuideTrajectory = strOrNull(row.capex_guide_trajectory);
    if (grossMargin != null) holding.gross_margin_pct = grossMargin;
    if (grossMarginCanary != null) holding.gross_margin_canary = grossMarginCanary;
    if (capexGuideTrajectory != null) holding.capex_guide_trajectory = capexGuideTrajectory;

    // The second derivative — beat vs NVIDIA's own guide midpoint, with its
    // inflection flag (<3% or a miss).
    const beatVsGuide = numOrNull(row.beat_vs_guide_pct);
    const beatInflection = boolOrNull(row.beat_inflection_flag);
    if (beatVsGuide != null) holding.beat_vs_guide_pct = beatVsGuide;
    if (beatInflection != null) holding.beat_inflection_flag = beatInflection;

    // Share capture (Data Center YoY growth − big-four capex YoY growth) and the
    // cash-conversion PAIR (two quarters of receivables outgrowing revenue).
    const shareCapture = numOrNull(row.share_capture_pp);
    const dsoTrend = strOrNull(row.dso_trend);
    const receivablesCanary = boolOrNull(row.receivables_canary_active);
    if (shareCapture != null) holding.share_capture_pp = shareCapture;
    if (dsoTrend != null) holding.dso_trend = dsoTrend;
    if (receivablesCanary != null) holding.receivables_canary_active = receivablesCanary;

    // The gate's valuation input (FY2 P/E over FY2 growth — the FY2 multiple is
    // PEAK-CYCLE and is read only through the gate), the clean trailing P/E
    // (GAAP EPS ex equity-securities gains — context, like twin_premium_pct),
    // and the financed-demand share (Guardrail c).
    const forwardPeg = numOrNull(row.forward_peg);
    const cleanTrailingPe = numOrNull(row.clean_trailing_pe);
    const financedDemand = numOrNull(row.financed_demand_share_pct);
    if (forwardPeg != null) holding.forward_peg = forwardPeg;
    if (cleanTrailingPe != null) holding.clean_trailing_pe = cleanTrailingPe;
    if (financedDemand != null) holding.financed_demand_share_pct = financedDemand;

    // ★ Qualifies the TACTICAL score — the LLM half-sizes conviction inside ±10
    // days of the print. The first flag here that labels a tactical number.
    const earningsWindow = boolOrNull(row.earnings_window_active);
    if (earningsWindow != null) holding.earnings_window_active = earningsWindow;

    // Classified, never scored on sight: duration_changing / nvda_asset / noise.
    const taiwanClass = strOrNull(row.taiwan_headline_class);
    if (taiwanClass != null) holding.taiwan_headline_class = taiwanClass;

    // v2.0: JPM v8.9 context — only attached when CSV cells are populated
    // (JPM-only in current builds). Pre-v8.9 CSV history leaves these columns
    // undefined, helpers no-op, other holdings stay clean. JPM's return gate
    // arrives via cycle_gate_active / cycle_gate_side (v1.8) — the side may
    // read "no_buy", "no_trim" or, new with this archetype, "neutral" — and
    // its regime band via regime (v1.1).

    // ★★ Pairs with regime (v1.1). TRUE = the 90-day change in high-yield
    // spreads was unavailable, so the credit regime on this row was set on the
    // LEVEL alone — a velocity-triggered stress regime could not have been
    // detected. The change itself travels with it (the trigger is +100bp).
    const creditVelocityMissing = boolOrNull(row.credit_velocity_missing);
    const hyOas90dChange = numOrNull(row.hy_oas_90d_change_bp);
    if (creditVelocityMissing != null) holding.credit_velocity_missing = creditVelocityMissing;
    if (hyOas90dChange != null) holding.hy_oas_90d_change_bp = hyOas90dChange;

    // ★★ The flagship strategic lens travels TOGETHER. tbv_verified labels
    // price_to_tbv: FALSE = the multiple sits on an unreconciled, stale or
    // out-of-band tangible book — not a valuation read, and the return gate
    // holds the buy side shut (cycle_gate_side above reads no_buy / neutral).
    // Implied ROTCE = price_to_tbv × 5 + 5 (COE 10%, g 5%) — derivable.
    const priceToTbv = numOrNull(row.price_to_tbv);
    const tbvVerified = boolOrNull(row.tbv_verified);
    const tbvPerShare = numOrNull(row.tbv_per_share);
    const tbvPeriodEnd = strOrNull(row.tbv_period_end);
    const tbvSource = strOrNull(row.tbv_source);
    if (priceToTbv != null) holding.price_to_tbv = priceToTbv;
    if (tbvVerified != null) holding.tbv_verified = tbvVerified;
    if (tbvPerShare != null) holding.tbv_per_share = tbvPerShare;
    if (tbvPeriodEnd != null) holding.tbv_period_end = tbvPeriodEnd;
    if (tbvSource != null) holding.tbv_source = tbvSource;

    // Premium to the peer-median P/TBV (BAC / WFC / C / GS / MS — never one
    // bank) with the count behind the median. ⚠ Not a signal on its own: a wide
    // premium in a stress regime is flight to quality — read it beside regime.
    const premiumToPeerMedian = numOrNull(row.premium_to_peer_median_pct);
    const peerMedianPTbv = numOrNull(row.peer_median_p_tbv);
    const peerPTbvCount = numOrNull(row.peer_p_tbv_count);
    if (premiumToPeerMedian != null) holding.premium_to_peer_median_pct = premiumToPeerMedian;
    if (peerMedianPTbv != null) holding.peer_median_p_tbv = peerMedianPTbv;
    if (peerPTbvCount != null) holding.peer_p_tbv_count = peerPTbvCount;

    // THE signature tactical read — JPM's 30-session spread to the peer median,
    // less its own trailing mean, in trailing SDs. ★ peer_dislocation_basis
    // labels the two flags: "z_score" is the full read, "drift_adjusted_fallback"
    // an indicative one (half weight in the engine).
    const peerSpread30d = numOrNull(row.peer_spread_30d_pp);
    const peerSpreadZ = numOrNull(row.peer_spread_z);
    const peerDislocation = boolOrNull(row.peer_dislocation_active);
    const peerDislocationStrong = boolOrNull(row.peer_dislocation_strong);
    const peerDislocationBasis = strOrNull(row.peer_dislocation_basis);
    if (peerSpread30d != null) holding.peer_spread_30d_pp = peerSpread30d;
    if (peerSpreadZ != null) holding.peer_spread_z = peerSpreadZ;
    if (peerDislocation != null) holding.peer_dislocation_active = peerDislocation;
    if (peerDislocationStrong != null) holding.peer_dislocation_strong = peerDislocationStrong;
    if (peerDislocationBasis != null) holding.peer_dislocation_basis = peerDislocationBasis;

    // Bank factor overlay (tactical, not the gate).
    const kbwbVsSpy = numOrNull(row.kbwb_vs_spy_30d_pp);
    if (kbwbVsSpy != null) holding.kbwb_vs_spy_30d_pp = kbwbVsSpy;

    snapshot.holdings[row.symbol] = holding;
  }

  return snapshot;
}

// ─── GENERATE HOLDING STREAKS ────────────────────────────────────────────────
// Track consecutive days a holding has been in each role (buy/trim/hold)
function computeStreaks(rows, tradingDates) {
  const streaks = {}; // { symbol: { current_role, streak_days, longest_buy_streak, longest_trim_streak } }

  for (const sym of [...new Set(rows.map(r => r.symbol))]) {
    const symRows = rows
      .filter(r => r.symbol === sym)
      .sort((a, b) => a.date.localeCompare(b.date));

    if (symRows.length === 0) continue;

    let currentRole = normalizeRole(symRows[symRows.length - 1].role);
    let streak = 0;
    let longestBuy = 0;
    let longestTrim = 0;

    for (let i = symRows.length - 1; i >= 0; i--) {
      const role = normalizeRole(symRows[i].role);
      if (i === symRows.length - 1 || role === currentRole) {
        streak++;
      } else {
        break;
      }
    }

    // Count longest streaks
    let prevRole = null;
    let runLen = 0;
    for (const r of symRows) {
      const role = normalizeRole(r.role);
      if (role === prevRole) {
        runLen++;
      } else {
        if (prevRole && prevRole.includes("BUY")) longestBuy = Math.max(longestBuy, runLen);
        if (prevRole === "TRIM") longestTrim = Math.max(longestTrim, runLen);
        runLen = 1;
        prevRole = role;
      }
    }
    if (prevRole && prevRole.includes("BUY")) longestBuy = Math.max(longestBuy, runLen);
    if (prevRole === "TRIM") longestTrim = Math.max(longestTrim, runLen);

    streaks[sym] = {
      current_role: currentRole,
      streak_days: streak,
      longest_buy_streak: longestBuy,
      longest_trim_streak: longestTrim,
    };
  }

  return streaks;
}

// ─── SPY CLOSES (v3.1) ───────────────────────────────────────────────────────
// One Alpaca request for the whole scored span. Same request, headers and
// sip → iex fallback as benchmark-scorecard.mjs. Never throws: any failure
// returns { closes: null, reason } and the scoreboard runs without a SPY leg.
const ALPACA_KEY = process.env.ALPK;
const ALPACA_SECRET = process.env.ALPS;

async function fetchSpyCloses(startDate, endDate) {
  if (!startDate || !endDate) return { closes: null, reason: "no scored dates" };
  if (!ALPACA_KEY || !ALPACA_SECRET) {
    console.log("  [SPY] No Alpaca keys (ALPK / ALPS) on this step — edge vs SPY not computed this run.");
    return { closes: null, reason: "no Alpaca keys on this step" };
  }
  try {
    const url = `https://data.alpaca.markets/v2/stocks/SPY/bars?timeframe=1Day&start=${startDate}&end=${endDate}&limit=10000&adjustment=split&feed=sip`;
    const headers = { "APCA-API-KEY-ID": ALPACA_KEY, "APCA-API-SECRET-KEY": ALPACA_SECRET };
    let resp = await fetch(url, { headers });
    if (resp.status === 403) {
      console.log("  [SPY] 403 on feed=sip — retrying with feed=iex (key has no SIP entitlement).");
      resp = await fetch(url.replace("feed=sip", "feed=iex"), { headers });
    }
    if (!resp.ok) {
      console.log(`  [SPY] Alpaca ${resp.status} — edge vs SPY not computed this run.`);
      return { closes: null, reason: `Alpaca HTTP ${resp.status}` };
    }
    const data = await resp.json();
    const closes = {};
    for (const b of (data.bars || [])) {
      if (typeof b.c === "number" && b.c > 0) closes[String(b.t).slice(0, 10)] = b.c;
    }
    const n = Object.keys(closes).length;
    if (n === 0) {
      console.log("  [SPY] Alpaca returned no bars — edge vs SPY not computed this run.");
      return { closes: null, reason: "Alpaca returned no bars" };
    }
    console.log(`  [SPY] ${n} closes loaded (${startDate} → ${endDate}).`);
    return { closes, reason: null };
  } catch (e) {
    console.log(`  [SPY] fetch failed (${e.message}) — edge vs SPY not computed this run.`);
    return { closes: null, reason: `fetch failed: ${e.message}` };
  }
}

// ─── SCOREBOARD (v3.0) ───────────────────────────────────────────────────────
// The evidence layer that replaces the letter grade. See the v3.0 header note
// for what each statistic is and why. Everything here reads the GATED rows
// (trading days only) and is deterministic — the PRNG is seeded.
const SCOREBOARD_CFG = {
  // Primary window per layer, in trading days — identical to layerReliability.
  PRIMARY_WINDOW: { tactical: 5, positional: 20, strategic: 60, composite: 20 },
  MIN_BOOK_NAMES: 5,        // names needed that day before a book average exists
  MIN_EPISODES: 30,         // fewer episodes than this → "too few bets"
  MIN_WINDOWS: 6,           // sample span ÷ window; fewer → the bootstrap has too few blocks to trust
  MIN_NAMES_PER_DAY: 8,     // a day needs this many names to contribute a rank IC
  MIN_DAYS_FOR_IC: 20,      // days needed before a rank IC is reported
  MIN_OBS_PER_NAME: 30,     // observations needed for a within-name rank IC
  SYMBOL_MIN_EPISODES: 8,   // per-name stats below this are flagged insufficient
  BOOTSTRAP_REPS: 2000,
  SYMBOL_BOOTSTRAP_REPS: 1000,
  PLACEBO_REPS: 500,
  SEED: 20260307,
};

const VERDICT_LABEL = {
  EDGE: "edge",
  NO_DETECTABLE_EDGE: "no detectable edge",
  TOO_FEW_BETS: "too few bets",
};

// Small deterministic PRNG (mulberry32) — same data in, same intervals out.
function sbRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sbNum(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

const sbMean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const sbRound = (v, dp = 4) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(dp));
const sbPct = (num, den) => (den > 0 ? +(num / den * 100).toFixed(1) : null);

function sbQuantile(sorted, p) {
  if (sorted.length === 0) return null;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))));
  return sorted[i];
}

function sbMedian(a) {
  if (a.length === 0) return null;
  const s = [...a].sort((x, y) => x - y);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// Average ranks (ties share the mean rank).
function sbRanks(xs) {
  const idx = xs.map((_, i) => i).sort((i, j) => xs[i] - xs[j]);
  const r = new Array(xs.length);
  let i = 0;
  while (i < idx.length) {
    let j = i;
    while (j + 1 < idx.length && xs[idx[j + 1]] === xs[idx[i]]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) r[idx[k]] = avg;
    i = j + 1;
  }
  return r;
}

function sbPearson(a, b) {
  const n = a.length;
  if (n < 3) return null;
  const ma = sbMean(a), mb = sbMean(b);
  let va = 0, vb = 0, cov = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - ma, db = b[i] - mb;
    va += da * da; vb += db * db; cov += da * db;
  }
  if (va === 0 || vb === 0) return null;
  return cov / Math.sqrt(va * vb);
}

const sbSpearman = (a, b) => sbPearson(sbRanks(a), sbRanks(b));

// +1 = buy bucket, −1 = sell bucket, 0 = neutral — the same thresholds as scoreToBucket.
function sbSide(score) {
  const bucket = scoreToBucket(score);
  return isBuyBucket(bucket) ? 1 : isSellBucket(bucket) ? -1 : 0;
}

// Non-overlapping entries per name and side. `obs` carries idx (trading-day
// index), side, ret and ex. An entry blocks further entries on the same name
// and side for `window` trading days, so no two episodes of a name share a
// forward window.
function sbBuildEpisodes(obs, window) {
  const bySym = new Map();
  for (const o of obs) {
    if (!bySym.has(o.sym)) bySym.set(o.sym, []);
    bySym.get(o.sym).push(o);
  }
  const episodes = [];
  for (const list of bySym.values()) {
    list.sort((x, y) => x.idx - y.idx);
    const nextOk = { 1: -Infinity, [-1]: -Infinity };
    for (const o of list) {
      if (o.side === 0 || o.idx < nextOk[o.side]) continue;
      episodes.push({
        sym: o.sym, date: o.date, idx: o.idx, side: o.side,
        ret: o.ret, ex: o.ex,
        signedRet: o.side * o.ret,   // > 0 = direction was right
        signedEx: o.side * o.ex,     // > 0 = beat the book in the signalled direction
        signedExSpy: o.exSpy == null ? null : o.side * o.exSpy,   // v3.1: same, against SPY — null when no SPY close
      });
      nextOk[o.side] = o.idx + window;
    }
  }
  episodes.sort((x, y) => x.idx - y.idx);
  return episodes;
}

// Circular block bootstrap over trading-day blocks `blockLen` long. Every
// episode entered in a drawn block comes along together, so same-day
// cross-name correlation and serial dependence inside a window are preserved.
function sbBlockBootstrap(episodes, blockLen, statFn, rng, reps) {
  if (episodes.length < 2) return null;
  let minIdx = Infinity, maxIdx = -Infinity;
  for (const e of episodes) { if (e.idx < minIdx) minIdx = e.idx; if (e.idx > maxIdx) maxIdx = e.idx; }
  const span = maxIdx - minIdx + 1;
  const buckets = Array.from({ length: span }, () => []);
  for (const e of episodes) buckets[e.idx - minIdx].push(e);
  const len = Math.max(1, Math.min(blockLen, span));
  const blocks = Math.max(1, Math.ceil(span / len));
  const out = [];
  for (let r = 0; r < reps; r++) {
    const sample = [];
    for (let b = 0; b < blocks; b++) {
      const start = Math.floor(rng() * span);
      for (let j = 0; j < len; j++) {
        const bucket = buckets[(start + j) % span];
        for (const e of bucket) sample.push(e);
      }
    }
    if (sample.length === 0) continue;
    const v = statFn(sample);
    if (v != null && Number.isFinite(v)) out.push(v);
  }
  if (out.length < reps / 2) return null;
  out.sort((x, y) => x - y);
  return [sbQuantile(out, 0.025), sbQuantile(out, 0.975)];
}

// Plain resampling of one name's episodes (they never overlap within a name).
function sbIidBootstrap(values, rng, reps) {
  if (values.length < 2) return null;
  const out = [];
  for (let r = 0; r < reps; r++) {
    let s = 0;
    for (let i = 0; i < values.length; i++) s += values[Math.floor(rng() * values.length)];
    out.push(s / values.length);
  }
  out.sort((x, y) => x - y);
  return [sbQuantile(out, 0.025), sbQuantile(out, 0.975)];
}

const sbMeanSignedEx = (eps) => sbMean(eps.map(e => e.signedEx));
const sbBeatRate = (eps) => (eps.length ? eps.filter(e => e.signedEx > 0).length / eps.length * 100 : null);

const sbMeanSignedExSpy = (eps) => sbMean(eps.map(e => e.signedExSpy));

function sbEpisodeStats(eps, signalDays, window, rng, reps, spyRng) {
  if (eps.length === 0) {
    return { episodes: 0, signal_days: signalDays, hit_rate_pct: null, beat_book_rate_pct: null,
             mean_return_pct: null, mean_excess_vs_book_pct: null, edge_pct: null, edge_ci95_pct: null,
             beat_book_rate_ci95_pct: null,
             edge_vs_spy_pct: null, edge_vs_spy_ci95_pct: null, episodes_with_spy: 0 };
  }
  const ci = sbBlockBootstrap(eps, window, sbMeanSignedEx, rng, reps);
  const beatCi = sbBlockBootstrap(eps, window, sbBeatRate, rng, reps);
  // v3.1: the SPY leg draws from its own stream, so its presence never moves the book intervals.
  const withSpy = eps.filter(e => e.signedExSpy != null);
  const spyCi = withSpy.length >= 2 ? sbBlockBootstrap(withSpy, window, sbMeanSignedExSpy, spyRng, reps) : null;
  return {
    episodes: eps.length,
    signal_days: signalDays,
    hit_rate_pct: sbPct(eps.filter(e => e.signedRet > 0).length, eps.length),     // direction right on raw return
    beat_book_rate_pct: sbPct(eps.filter(e => e.signedEx > 0).length, eps.length), // direction right vs the book
    mean_return_pct: sbRound(sbMean(eps.map(e => e.ret))),                         // raw, unsigned
    mean_excess_vs_book_pct: sbRound(sbMean(eps.map(e => e.ex))),                  // raw, unsigned
    edge_pct: sbRound(sbMeanSignedEx(eps)),                                        // signed: > 0 = the signal was right
    edge_ci95_pct: ci ? [sbRound(ci[0]), sbRound(ci[1])] : null,
    beat_book_rate_ci95_pct: beatCi ? [+beatCi[0].toFixed(1), +beatCi[1].toFixed(1)] : null,
    edge_vs_spy_pct: withSpy.length ? sbRound(sbMeanSignedExSpy(withSpy)) : null,           // v3.1: signed, against SPY
    edge_vs_spy_ci95_pct: spyCi ? [sbRound(spyCi[0]), sbRound(spyCi[1])] : null,
    episodes_with_spy: withSpy.length,
  };
}

// Mean within-day Spearman of `key` (higher = more bullish) against forward
// return. Within a day, ranking on return and on excess-vs-book are identical.
function sbWithinDayIC(obs, key, cfg) {
  const byDay = new Map();
  for (const o of obs) {
    if (o[key] == null) continue;
    if (!byDay.has(o.idx)) byDay.set(o.idx, []);
    byDay.get(o.idx).push(o);
  }
  const ics = [];
  for (const list of byDay.values()) {
    if (list.length < cfg.MIN_NAMES_PER_DAY) continue;
    const c = sbSpearman(list.map(o => o[key]), list.map(o => o.ret));
    if (c != null) ics.push(c);
  }
  if (ics.length < cfg.MIN_DAYS_FOR_IC) return { ic: null, days: ics.length };
  return { ic: sbRound(sbMean(ics)), days: ics.length };
}

// Observation-weighted mean within-name Spearman of `key` against excess
// return. REFERENCE ONLY — see the v3.0 header note on short-sample bias.
function sbWithinNameIC(obs, key, cfg) {
  const bySym = new Map();
  for (const o of obs) {
    if (o[key] == null) continue;
    if (!bySym.has(o.sym)) bySym.set(o.sym, []);
    bySym.get(o.sym).push(o);
  }
  let wSum = 0, nSum = 0, names = 0, positive = 0;
  for (const list of bySym.values()) {
    if (list.length < cfg.MIN_OBS_PER_NAME) continue;
    const c = sbSpearman(list.map(o => o[key]), list.map(o => o.ex));
    if (c == null) continue;
    names++; if (c > 0) positive++;
    wSum += c * list.length; nSum += list.length;
  }
  return { ic: nSum > 0 ? sbRound(wSum / nSum) : null, names, names_positive: positive };
}

// Name-shuffle placebo: give every name another name's score history and
// recompute the within-day rank IC. Each score series keeps its own
// persistence and each return series its own path, so the null reflects how
// far a mean IC can drift by chance in THIS panel (overlapping windows, few
// names) rather than a textbook standard error.
function sbPlacebo(obs, observedIc, rng, cfg) {
  const empty = { reps: 0, null_median: null, null_p025: null, null_p975: null, observed_percentile: null };
  if (observedIc == null) return empty;
  const signalBySym = new Map();
  const byDay = new Map();
  for (const o of obs) {
    if (!signalBySym.has(o.sym)) signalBySym.set(o.sym, new Map());
    signalBySym.get(o.sym).set(o.idx, o.signal);
    if (!byDay.has(o.idx)) byDay.set(o.idx, []);
    byDay.get(o.idx).push(o);
  }
  const names = [...signalBySym.keys()].sort();
  if (names.length < cfg.MIN_NAMES_PER_DAY) return empty;
  const days = [...byDay.values()];
  const nulls = [];
  for (let r = 0; r < cfg.PLACEBO_REPS; r++) {
    // Derangement by rejection: no name keeps its own scores.
    let perm = null;
    for (let attempt = 0; attempt < 50 && !perm; attempt++) {
      const p = [...names];
      for (let i = p.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [p[i], p[j]] = [p[j], p[i]];
      }
      if (p.every((donor, i) => donor !== names[i])) perm = p;
    }
    if (!perm) continue;
    const donorOf = new Map(names.map((nm, i) => [nm, signalBySym.get(perm[i])]));
    const ics = [];
    for (const list of days) {
      const sig = [], ret = [];
      for (const o of list) {
        const s = donorOf.get(o.sym)?.get(o.idx);
        if (s == null) continue;
        sig.push(s); ret.push(o.ret);
      }
      if (sig.length < cfg.MIN_NAMES_PER_DAY) continue;
      const c = sbSpearman(sig, ret);
      if (c != null) ics.push(c);
    }
    if (ics.length >= cfg.MIN_DAYS_FOR_IC) nulls.push(sbMean(ics));
  }
  if (nulls.length < cfg.PLACEBO_REPS / 5) return { ...empty, reps: nulls.length };
  nulls.sort((x, y) => x - y);
  return {
    reps: nulls.length,
    null_median: sbRound(sbQuantile(nulls, 0.5)),
    null_p025: sbRound(sbQuantile(nulls, 0.025)),
    null_p975: sbRound(sbQuantile(nulls, 0.975)),
    observed_percentile: +(nulls.filter(v => v < observedIc).length / nulls.length * 100).toFixed(1),
  };
}

function sbQuintiles(obs) {
  if (obs.length < 50) return [];
  const sorted = [...obs].sort((x, y) => x.score - y.score); // most-buy (most negative) first
  const out = [];
  for (let q = 0; q < 5; q++) {
    const seg = sorted.slice(Math.floor(q * sorted.length / 5), Math.floor((q + 1) * sorted.length / 5));
    if (seg.length === 0) continue;
    out.push({
      quintile: q + 1,
      score_min: seg[0].score,
      score_max: seg[seg.length - 1].score,
      n: seg.length,
      mean_return_pct: sbRound(sbMean(seg.map(o => o.ret))),
      mean_excess_vs_book_pct: sbRound(sbMean(seg.map(o => o.ex))),
    });
  }
  return out;
}

function sbDetVsLlm(obs, cfg) {
  const both = obs.filter(o => o.det != null && o.llm != null);
  if (both.length < 30) return { n: both.length, correlation: null, median_gap_pts: null, within_10_pts_pct: null, rank_ic_det: null, rank_ic_llm: null };
  const gaps = both.map(o => Math.abs(o.det - o.llm));
  const flipped = both.map(o => ({ ...o, detSignal: -o.det, llmSignal: -o.llm }));
  return {
    n: both.length,
    correlation: sbRound(sbPearson(both.map(o => o.det), both.map(o => o.llm)), 3),
    median_gap_pts: sbRound(sbMedian(gaps), 1),
    within_10_pts_pct: sbPct(gaps.filter(g => g <= 10).length, gaps.length),
    rank_ic_det: sbWithinDayIC(flipped, "detSignal", cfg).ic,
    rank_ic_llm: sbWithinDayIC(flipped, "llmSignal", cfg).ic,
  };
}

function buildScoreboard(rows, priceLookup, tradingDates, spyCloses = null) {
  const cfg = SCOREBOARD_CFG;
  const dateIndex = new Map(tradingDates.map((d, i) => [d, i]));
  const windows = [...new Set(Object.values(cfg.PRIMARY_WINDOW))];

  // Pass 1 — forward return per logged row, per primary window.
  const base = [];
  for (const row of rows) {
    const sym = row.symbol;
    const idx = dateIndex.get(row.date);
    const entry = sbNum(row.price);
    if (!sym || idx == null || !entry) continue;
    const prices = priceLookup[sym] || {};
    const ret = {};
    const spyRet = {};   // v3.1: SPY close-to-close over the same trading dates
    const spyEntry = spyCloses ? spyCloses[row.date] : null;
    for (const n of windows) {
      const fwdDate = tradingDates[idx + n];
      const fwdPrice = fwdDate ? prices[fwdDate] : null;
      if (fwdPrice && Number.isFinite(fwdPrice)) ret[n] = (fwdPrice - entry) / entry * 100;
      const spyExit = spyCloses && fwdDate ? spyCloses[fwdDate] : null;
      if (spyEntry > 0 && spyExit > 0) spyRet[n] = (spyExit - spyEntry) / spyEntry * 100;
    }
    const sma200 = sbNum(row.sma200);
    // Naive reference rule: the further below its 200-day average, the more "buy".
    const naive = sma200 ? -((entry / sma200) - 1) * 100 : null;
    base.push({ row, sym, date: row.date, idx, ret, spyRet, naive });
  }

  // Pass 2 — same-day book average (equal-weight, every name scored that day).
  const book = new Map(); // `${idx}|${window}` → { sum, n }
  for (const b of base) {
    for (const n of windows) {
      if (b.ret[n] == null) continue;
      const key = `${b.idx}|${n}`;
      const acc = book.get(key) || { sum: 0, n: 0 };
      acc.sum += b.ret[n]; acc.n++;
      book.set(key, acc);
    }
  }
  const bookAvg = (idx, n) => {
    const acc = book.get(`${idx}|${n}`);
    return acc && acc.n >= cfg.MIN_BOOK_NAMES ? acc.sum / acc.n : null;
  };

  // What the scoreboard can actually see: rows carrying a score. Rows logged
  // before the score columns existed in their current form are blank in
  // signals.csv and contribute nothing here.
  const scoredDates = new Set();
  const unscoredDates = new Set();
  let rowsScored = 0, rowsWithoutScores = 0;
  for (const row of rows) {
    if (sbNum(row.composite_score) != null) { rowsScored++; scoredDates.add(row.date); }
    else { rowsWithoutScores++; unscoredDates.add(row.date); }
  }
  const scoredList = [...scoredDates].sort();
  const unscoredOnly = [...unscoredDates].filter(d => !scoredDates.has(d)).sort();
  const sample = {
    scored_from: scoredList[0] ?? null,
    scored_to: scoredList[scoredList.length - 1] ?? null,
    trading_days_scored: scoredList.length,
    rows_scored: rowsScored,
    rows_without_scores: rowsWithoutScores,
    unscored_dates: unscoredOnly.length,
    unscored_from: unscoredOnly[0] ?? null,
    unscored_to: unscoredOnly[unscoredOnly.length - 1] ?? null,
  };

  const layers = {};
  const bySymbol = {};
  let layerNo = 0;

  for (const [layer, window] of Object.entries(cfg.PRIMARY_WINDOW)) {
    layerNo++;
    const rng = sbRng(cfg.SEED + 1000 * layerNo);

    const obs = [];
    for (const b of base) {
      const score = sbNum(b.row[`${layer}_score`]);
      const ret = b.ret[window];
      if (score == null || ret == null) continue;
      const bk = bookAvg(b.idx, window);
      if (bk == null) continue;
      obs.push({
        sym: b.sym, date: b.date, idx: b.idx,
        score, signal: -score, side: sbSide(score),
        det: sbNum(b.row[`det_${layer}`]), llm: sbNum(b.row[`llm_${layer}`]),
        ret, ex: ret - bk, naive: b.naive,
        exSpy: b.spyRet[window] != null ? ret - b.spyRet[window] : null,   // v3.1
      });
    }

    const episodes = sbBuildEpisodes(obs, window);
    const buyEps = episodes.filter(e => e.side === 1);
    const sellEps = episodes.filter(e => e.side === -1);
    const buyDays = obs.filter(o => o.side === 1).length;
    const sellDays = obs.filter(o => o.side === -1).length;

    const spyRng = sbRng(cfg.SEED + 1000 * layerNo + 250);   // v3.1: separate stream for the SPY intervals
    const all = sbEpisodeStats(episodes, buyDays + sellDays, window, rng, cfg.BOOTSTRAP_REPS, spyRng);
    const buys = sbEpisodeStats(buyEps, buyDays, window, rng, cfg.BOOTSTRAP_REPS, spyRng);
    const sells = sbEpisodeStats(sellEps, sellDays, window, rng, cfg.BOOTSTRAP_REPS, spyRng);

    const withinDay = sbWithinDayIC(obs, "signal", cfg);
    const placebo = sbPlacebo(obs, withinDay.ic, rng, cfg);
    const naiveDay = sbWithinDayIC(obs, "naive", cfg);

    let spanDays = 0;
    if (obs.length > 0) {
      let lo = Infinity, hi = -Infinity;
      for (const o of obs) { if (o.idx < lo) lo = o.idx; if (o.idx > hi) hi = o.idx; }
      spanDays = hi - lo + 1;
    }
    const windowsSpanned = +(spanDays / window).toFixed(1);

    const checks = {
      enough_bets: all.episodes >= cfg.MIN_EPISODES && windowsSpanned >= cfg.MIN_WINDOWS,
      interval_excludes_zero: !!(all.edge_ci95_pct && all.edge_ci95_pct[0] > 0),
      beats_placebo: placebo.observed_percentile != null && placebo.observed_percentile >= 95,
      beats_naive_rule: withinDay.ic != null && naiveDay.ic != null && withinDay.ic > naiveDay.ic,
    };
    const verdict = !checks.enough_bets ? "TOO_FEW_BETS"
      : (checks.interval_excludes_zero && checks.beats_placebo && checks.beats_naive_rule) ? "EDGE"
      : "NO_DETECTABLE_EDGE";

    layers[layer] = {
      window_days: window,
      verdict,
      verdict_label: VERDICT_LABEL[verdict],
      checks,
      // True when the interval sits wholly BELOW zero — the layer is not merely
      // unproven, its signals have pointed the wrong way.
      wrong_signed: !!(checks.enough_bets && all.edge_ci95_pct && all.edge_ci95_pct[1] < 0),
      observations: obs.length,
      windows_spanned: windowsSpanned,
      all,
      buys,
      sells,
      rank_ic: {
        within_day: withinDay,
        placebo,
        naive_rule_within_day: naiveDay,
        within_name: sbWithinNameIC(obs, "signal", cfg),
        naive_rule_within_name: sbWithinNameIC(obs, "naive", cfg),
      },
      quintiles: sbQuintiles(obs),
      det_vs_llm: sbDetVsLlm(obs, cfg),
    };

    // Per-name episode stats — what calibration-loader v1.4 hands the LLM.
    const symRng = sbRng(cfg.SEED + 1000 * layerNo + 500);
    const symbols = [...new Set(obs.map(o => o.sym))].sort();
    for (const sym of symbols) {
      const out = {};
      for (const [sideName, side] of [["buy", 1], ["sell", -1]]) {
        const eps = episodes.filter(e => e.sym === sym && e.side === side);
        if (eps.length === 0) continue;
        const sufficient = eps.length >= cfg.SYMBOL_MIN_EPISODES;
        const ci = sufficient ? sbIidBootstrap(eps.map(e => e.signedEx), symRng, cfg.SYMBOL_BOOTSTRAP_REPS) : null;
        out[sideName] = {
          episodes: eps.length,
          signal_days: obs.filter(o => o.sym === sym && o.side === side).length,
          hits: eps.filter(e => e.signedRet > 0).length,
          beat_book: eps.filter(e => e.signedEx > 0).length,
          mean_return_pct: sbRound(sbMean(eps.map(e => e.ret))),
          edge_pct: sbRound(sbMeanSignedEx(eps)),
          edge_ci95_pct: ci ? [sbRound(ci[0]), sbRound(ci[1])] : null,
          sufficient,
        };
      }
      if (Object.keys(out).length === 0) continue;
      if (!bySymbol[sym]) bySymbol[sym] = {};
      bySymbol[sym][layer] = { window_days: window, ...out };
    }
  }

  return {
    version: "3.0",
    config: {
      primary_window_days: cfg.PRIMARY_WINDOW,
      min_episodes: cfg.MIN_EPISODES,
      min_windows: cfg.MIN_WINDOWS,
      symbol_min_episodes: cfg.SYMBOL_MIN_EPISODES,
      bootstrap_reps: cfg.BOOTSTRAP_REPS,
      placebo_reps: cfg.PLACEBO_REPS,
      seed: cfg.SEED,
    },
    definitions: {
      episode: "A non-overlapping entry: the first day a name crosses a buy or sell threshold, then no new entry for that name and side until the window has elapsed.",
      excess: "Forward return minus the equal-weight average forward return of every name scored the same day, over the same window.",
      edge_pct: "Mean direction-signed excess return per episode. Positive means the signal pointed the right way.",
      edge_vs_spy_pct: "The same direction-signed excess return, measured against SPY (close to close over the same trading dates) instead of the book. Reported, not graded. Null when SPY closes were not available to this run.",
      interval: "95% circular block bootstrap over calendar blocks one window long.",
      rank_ic: "Spearman correlation of -score with forward return across names within a day, averaged over days. Positive means better-ranked names did better.",
      placebo: "The same rank IC after assigning each name another name's score history. observed_percentile is the share of shuffles the real scores beat.",
      naive_rule: "Rank IC of a one-variable rule: distance below the 200-day average.",
      within_name: "Reference only. In a short sample any price-level rule looks mean-reverting within a name, so this never grades a layer.",
      verdict: "edge = interval excludes zero AND rank IC beats 95% of placebo shuffles AND beats the naive rule. too few bets = under min_episodes episodes or min_windows windows. Otherwise no detectable edge.",
    },
    sample,
    benchmarks: {
      book: "equal-weight average of every name scored the same day",
      spy: spyCloses ? { available: true, closes: Object.keys(spyCloses).length } : { available: false, closes: 0 },
    },
    layers,
    by_symbol: bySymbol,
  };
}

// ─── INPUT HEALTH (v3.0) ─────────────────────────────────────────────────────
// Which inputs are actually arriving. A column that is blank looks the same to
// the scorer whether the field is not applicable, was never wired up, or went
// dark last week — this separates those cases for the names currently held.
const INPUT_HEALTH_CFG = {
  LOOKBACK_DAYS: 20,        // trading days audited
  REFERENCE_DAYS: 40,       // trading days before the lookback that define what "normal" was
  CURRENT_DAYS: 3,          // a name is "current" if logged in the last N trading days
  REGULAR_PCT: 80,          // populated on at least this share of reference days → the field is regular for that name
  REGULAR_MIN_DAYS: 10,     // reference days needed before "regular" is judged
  UNIVERSAL_PCT: 80,        // regular for at least this share of holdings → every holding is expected to have it
  GAP_NULL_PCT: 20,         // blank on more than this share of lookback days → a gap
  STALE_DAYS: 5,            // unchanged this many consecutive trading days…
  DAILY_CADENCE_PCT: 60,    // …for a field that historically changed on at least this share of days
  CADENCE_MIN_PAIRS: 20,    // history needed before cadence is judged
  LIST_CAP: 60,             // cap on each field list written to accuracy.json
};

// Engine OUTPUTS logged beside the inputs — not audited as inputs.
const INPUT_HEALTH_OUTPUT_COLUMN = /^(det_|llm_|z_|tz_|confidence_)|^(tactical|positional|strategic|composite)_(score|signal)$|^(recommendation|role)$/;

function computeInputHealth(rows, tradingDates) {
  const cfg = INPUT_HEALTH_CFG;
  if (rows.length === 0 || tradingDates.length === 0) return null;

  const isBlank = (v) => v === "" || v === null || v === undefined;
  const lookbackDates = tradingDates.slice(-cfg.LOOKBACK_DAYS);
  const lookbackSet = new Set(lookbackDates);
  const referenceSet = new Set(tradingDates.slice(-(cfg.LOOKBACK_DAYS + cfg.REFERENCE_DAYS), -cfg.LOOKBACK_DAYS));
  const currentDates = new Set(tradingDates.slice(-cfg.CURRENT_DAYS));
  const current = [...new Set(rows.filter(r => currentDates.has(r.date)).map(r => r.symbol))].filter(Boolean).sort();
  const currentSet = new Set(current);

  // Rows per current holding, chronological.
  const bySym = new Map(current.map(s => [s, []]));
  for (const r of rows) if (currentSet.has(r.symbol)) bySym.get(r.symbol).push(r);
  for (const list of bySym.values()) list.sort((a, b) => a.date.localeCompare(b.date));

  const columns = Object.keys(rows[0]).filter(c => c !== "date" && c !== "symbol" && !INPUT_HEALTH_OUTPUT_COLUMN.test(c));
  const neverPopulated = [];
  const dark = [];
  const partial = [];
  const chronic = [];
  const stale = [];
  let retiredOnly = 0;

  for (const col of columns) {
    let ever = false;
    for (const r of rows) { if (!isBlank(r[col])) { ever = true; break; } }
    if (!ever) { neverPopulated.push(col); continue; }

    // Per current holding: how the field behaved in the lookback vs the reference period.
    const per = [];
    for (const [sym, list] of bySym) {
      let total = 0, populated = 0, refTotal = 0, refPopulated = 0, everForSym = false, last = null;
      for (const r of list) {
        const has = !isBlank(r[col]);
        if (lookbackSet.has(r.date)) { total++; if (has) populated++; }
        else if (referenceSet.has(r.date)) { refTotal++; if (has) refPopulated++; }
        if (has) { everForSym = true; last = r.date; }
      }
      if (!everForSym) { per.push({ sym, total, populated, regular: false, never: true, last: null }); continue; }
      const regular = refTotal >= cfg.REGULAR_MIN_DAYS && refPopulated / refTotal * 100 >= cfg.REGULAR_PCT;
      per.push({ sym, total, populated, regular, never: false, last, list });
    }

    if (per.every(p => p.never)) { retiredOnly++; continue; }   // only ever populated for names no longer held

    const audited = per.filter(p => p.total > 0);
    const liveNow = audited.filter(p => p.populated / p.total * 100 >= 100 - cfg.GAP_NULL_PCT);
    // A field every holding is expected to carry (price, RSI, the macro block…).
    const universal = audited.length > 0 && liveNow.length / audited.length * 100 >= cfg.UNIVERSAL_PCT;

    const anyPopulated = audited.some(p => p.populated > 0);
    const darkSyms = [], gapSyms = [], chronicSyms = [];
    let holdingDays = 0, nullDays = 0;
    for (const p of audited) {
      if (p.regular) {
        // It was arriving daily for this name. Is it still?
        holdingDays += p.total; nullDays += p.total - p.populated;
        if (p.populated === 0) darkSyms.push({ symbol: p.sym, last_populated: p.last });
        else if ((p.total - p.populated) / p.total * 100 > cfg.GAP_NULL_PCT) gapSyms.push(p.sym);
      } else if (universal && p.populated / p.total * 100 < cfg.GAP_NULL_PCT) {
        // Every other holding carries it; this one (almost) never has.
        chronicSyms.push(p.sym);
      }
      // Anything else is a sporadic, event-driven field — not expected daily.
    }

    // Staleness — numeric fields with a daily cadence only.
    const staleSyms = [];
    let maxStale = 0;
    for (const p of audited) {
      if (p.never || p.populated === 0) continue;
      const vals = [];
      for (const r of p.list) { const v = r[col]; if (typeof v === "number" && Number.isFinite(v)) vals.push(v); }
      if (vals.length < cfg.CADENCE_MIN_PAIRS + cfg.STALE_DAYS + 1) continue;
      let run = 1;
      while (run < vals.length && vals[vals.length - 1 - run] === vals[vals.length - 1]) run++;
      const hist = vals.slice(0, vals.length - run + 1);
      let changes = 0;
      for (let i = 1; i < hist.length; i++) if (hist[i] !== hist[i - 1]) changes++;
      const pairs = hist.length - 1;
      if (pairs < cfg.CADENCE_MIN_PAIRS) continue;
      const unchangedDays = run - 1;
      if (changes / pairs * 100 >= cfg.DAILY_CADENCE_PCT && unchangedDays >= cfg.STALE_DAYS) {
        staleSyms.push(p.sym);
        if (unchangedDays > maxStale) maxStale = unchangedDays;
      }
    }

    if (darkSyms.length > 0 && !anyPopulated) {
      const lastPopulated = darkSyms.map(d => d.last_populated).filter(Boolean).sort().pop() ?? null;
      dark.push({ field: col, last_populated: lastPopulated, holdings_affected: darkSyms.length });
    } else if (darkSyms.length > 0 || gapSyms.length > 0) {
      partial.push({
        field: col,
        null_pct: holdingDays > 0 ? +(nullDays / holdingDays * 100).toFixed(1) : null,
        holdings_dark: darkSyms,
        holdings_with_gaps: gapSyms,
      });
    }
    if (chronicSyms.length > 0) chronic.push({ field: col, holdings: chronicSyms });
    if (staleSyms.length > 0) {
      stale.push({ field: col, days_unchanged: maxStale, holdings_affected: staleSyms.length });
    }
  }

  // Coverage — holding-days missing from the log inside the lookback.
  const firstSeen = new Map();
  for (const [sym, list] of bySym) if (list.length) firstSeen.set(sym, list[0].date);
  const present = new Set(rows.filter(r => lookbackSet.has(r.date)).map(r => `${r.date}|${r.symbol}`));
  let expected = 0, missing = 0;
  const missingBySymbol = {};
  const datesWithGaps = new Set();
  for (const d of lookbackDates) {
    for (const sym of current) {
      if (firstSeen.get(sym) > d) continue;
      expected++;
      if (!present.has(`${d}|${sym}`)) {
        missing++;
        missingBySymbol[sym] = (missingBySymbol[sym] || 0) + 1;
        datesWithGaps.add(d);
      }
    }
  }

  dark.sort((a, b) => String(a.last_populated).localeCompare(String(b.last_populated)));
  partial.sort((a, b) => (b.null_pct ?? 0) - (a.null_pct ?? 0));
  stale.sort((a, b) => b.days_unchanged - a.days_unchanged);
  const cap = (list) => list.slice(0, cfg.LIST_CAP);
  const degraded = dark.length > 0 || partial.length > 0 || stale.length > 0 || missing > 0;

  return {
    status: degraded ? "DEGRADED" : "OK",
    as_of: tradingDates[tradingDates.length - 1],
    lookback_trading_days: lookbackDates.length,
    holdings_audited: current,
    columns_audited: columns.length,
    columns_only_ever_populated_for_retired_names: retiredOnly,
    never_populated: { count: neverPopulated.length, fields: cap(neverPopulated) },
    dark: { count: dark.length, fields: cap(dark) },
    partial: { count: partial.length, fields: cap(partial) },
    stale: { count: stale.length, fields: cap(stale) },
    chronic_gaps: { count: chronic.length, fields: cap(chronic) },
    coverage: {
      expected_holding_days: expected,
      missing_holding_days: missing,
      missing_by_symbol: missingBySymbol,
      dates_with_gaps: [...datesWithGaps].sort(),
    },
    definitions: {
      never_populated: "The column exists but has been blank on every row ever logged, for every name.",
      dark: "Was arriving daily for at least one current holding (populated on most of the 40 trading days before the lookback) and is now blank for every holding throughout the lookback.",
      partial: "Was arriving daily for a holding and is now either blank throughout the lookback for it (holdings_dark, with the last date it was populated) or blank on more than a fifth of its days (holdings_with_gaps), while other holdings still carry it.",
      chronic_gaps: "A field nearly every holding carries that has (almost) never been populated for the listed holdings. Informational: it does not set status to DEGRADED, since it can be legitimate (a dividend yield for a non-payer).",
      stale: "A numeric field that historically changed most days and has now been unchanged for the stated number of consecutive trading days.",
      coverage: "Holding-days a current holding should have been logged in the lookback and was not.",
      not_audited: "Event-driven fields that are only sometimes populated, engine outputs (scores, signals, z-scores, confidence), and fields only ever populated for names no longer held.",
    },
  };
}

// ─── MAIN ────────────────────────────────────────────────────────────────────
console.log("Signal Accuracy Tracker");
console.log("=======================");

const rows = parseCSV(CSV_PATH);

if (rows.length === 0) {
  console.log("No signal history found. Writing empty accuracy file.");
  writeFileSync(ACCURACY_PATH, JSON.stringify({
    generated: new Date().toISOString(),
    totalSignalDays: 0,
    message: "No history yet — accuracy tracking starts after first signal day.",
    bySymbol: {},
    portfolio: {},
    yesterday: null,
    streaks: {},
  }, null, 2));
  process.exit(0);
}

// v3.0 TRADING-CALENDAR GATE: returns and every statistic read only rows dated
// on an NYSE session. The yesterday snapshot and streaks keep reading every
// logged row — they report what was last logged, not a forward return.
const loggedDates = getTradingDates(rows);
const excludedDates = loggedDates
  .map(d => ({ date: d, reason: nonTradingReason(d) }))
  .filter(x => x.reason !== null);
const tradingRows = rows.filter(r => isTradingDay(r.date));
const calendarQuality = {
  logged_dates: loggedDates.length,
  trading_dates: loggedDates.length - excludedDates.length,
  excluded_dates: excludedDates,
  excluded_rows: rows.length - tradingRows.length,
};

// v3.0 DUPLICATE GATE: a second run on the same day appended a second row per
// holding. Keep the LAST row per (date, symbol) — the one the price lookup
// already resolved to — so no observation is counted twice.
const lastRowIndex = new Map();
tradingRows.forEach((r, i) => lastRowIndex.set(`${r.date}|${r.symbol}`, i));
const scoredRows = tradingRows.filter((r, i) => lastRowIndex.get(`${r.date}|${r.symbol}`) === i);
const duplicateDates = {};
tradingRows.forEach((r, i) => {
  if (lastRowIndex.get(`${r.date}|${r.symbol}`) !== i) duplicateDates[r.date] = (duplicateDates[r.date] || 0) + 1;
});
const duplicateQuality = {
  rows_dropped: tradingRows.length - scoredRows.length,
  by_date: duplicateDates,
};

const priceLookup = buildPriceLookup(scoredRows);
const tradingDates = getTradingDates(scoredRows);
const forwardReturns = computeForwardReturns(scoredRows, priceLookup, tradingDates);
const { bySymbol, portfolio } = aggregateStats(forwardReturns);
const yesterday = getYesterdaySnapshot(rows, loggedDates);
const streaks = computeStreaks(rows, loggedDates);

// ─── COMPUTE LAYER RELIABILITY SCORES ────────────────────────────────────────
// A single number per layer: how reliable are its signals overall?
// Based on buy-signal hit rate at the layer's primary window.
function layerReliability(portfolioStats) {
  const reliability = {};

  const PRIMARY_WINDOW = {
    tactical: "fwd_5d",
    positional: "fwd_20d",
    strategic: "fwd_60d",
    composite: "fwd_20d",
  };

  for (const [layer, buckets] of Object.entries(portfolioStats)) {
    const window = PRIMARY_WINDOW[layer];
    let totalHits = 0;
    let totalN = 0;
    let avgReturn = 0;
    let returnN = 0;

    for (const [bucket, data] of Object.entries(buckets)) {
      if (!isBuyBucket(bucket) && !isSellBucket(bucket)) continue;
      const windowData = data[window];
      if (!windowData) continue;

      totalHits += windowData.hits || 0;
      totalN += windowData.n || 0;
      if (windowData.avg_return != null) {
        avgReturn += windowData.avg_return * windowData.n;
        returnN += windowData.n;
      }
    }

    reliability[layer] = {
      primary_window: window,
      total_signals: totalN,
      hit_rate: totalN > 0 ? +(totalHits / totalN * 100).toFixed(1) : null,
      avg_return: returnN > 0 ? +(avgReturn / returnN).toFixed(4) : null,
      grade: totalN < 5 ? "INSUFFICIENT_DATA" :
             (totalHits / totalN) >= 0.65 ? "STRONG" :
             (totalHits / totalN) >= 0.55 ? "MODERATE" :
             (totalHits / totalN) >= 0.45 ? "WEAK" : "POOR",
    };
  }

  return reliability;
}

const reliability = layerReliability(portfolio);

// ─── OUTPUT ──────────────────────────────────────────────────────────────────
// v3.1: SPY closes for the scored span — one request; null (with a reason) on any failure.
const spy = await fetchSpyCloses(tradingDates[0], tradingDates[tradingDates.length - 1]);
const spyQuality = {
  available: !!spy.closes,
  closes_loaded: spy.closes ? Object.keys(spy.closes).length : 0,
  trading_dates_without_close: spy.closes ? tradingDates.filter(d => !(d in spy.closes)).length : null,
  reason: spy.reason,
};

// v3.0: the evidence layer and the input audit. Both read gated rows only.
const scoreboard = buildScoreboard(scoredRows, priceLookup, tradingDates, spy.closes);
const inputHealth = computeInputHealth(scoredRows, tradingDates);

const accuracy = {
  generated: new Date().toISOString(),
  data_quality: { ...csvDataQuality, calendar: calendarQuality, duplicates: duplicateQuality, spy: spyQuality },   // v1.3: parse integrity — nonzero rows_skipped means run the rebuild · v3.0: calendar + duplicate gates
  totalSignalDays: tradingDates.length,   // v3.0: trading days only
  dateRange: {
    first: tradingDates[0] ?? null,
    last: tradingDates[tradingDates.length - 1] ?? null,
  },
  forwardReturnsSampled: forwardReturns.length,
  reliability,          // LEGACY (v3.0): raw-direction hit rate on signal-days — superseded by `scoreboard`
  scoreboard,           // v3.0
  input_health: inputHealth,   // v3.0
  bySymbol,
  portfolio,
  yesterday,
  streaks,
};

writeFileSync(ACCURACY_PATH, JSON.stringify(accuracy, null, 2));

// ─── CONSOLE REPORT ──────────────────────────────────────────────────────────
console.log(`\nTracking Period: ${tradingDates[0]} → ${tradingDates[tradingDates.length - 1]} (${tradingDates.length} trading days)`);
console.log(`Forward returns computed: ${forwardReturns.length} data points\n`);

if (excludedDates.length > 0) {
  const byReason = excludedDates.reduce((acc, x) => { acc[x.reason] = (acc[x.reason] || 0) + 1; return acc; }, {});
  console.log(`Calendar gate: ${excludedDates.length} logged date(s) excluded from scoring (${Object.entries(byReason).map(([r, n]) => `${n} ${r}`).join(", ")}) — ${calendarQuality.excluded_rows} rows.`);
}
if (duplicateQuality.rows_dropped > 0) {
  console.log(`Duplicate gate: ${duplicateQuality.rows_dropped} repeated (date, symbol) row(s) dropped, last row kept — ${Object.entries(duplicateDates).map(([d, n]) => `${d}×${n}`).join(", ")}.`);
}
console.log("");

console.log("─── SCOREBOARD (episodes · excess vs same-day book · 95% block-bootstrap interval) ───");
console.log(`  scored ${scoreboard.sample.scored_from} → ${scoreboard.sample.scored_to} (${scoreboard.sample.trading_days_scored} trading days)${scoreboard.sample.rows_without_scores > 0 ? ` · ${scoreboard.sample.rows_without_scores} logged rows carry no score${scoreboard.sample.unscored_dates > 0 ? ` (${scoreboard.sample.unscored_from} → ${scoreboard.sample.unscored_to})` : ""}` : ""}`);
for (const [layer, L] of Object.entries(scoreboard.layers)) {
  const a = L.all;
  const fmt = (v) => (v == null ? "n/a" : `${v > 0 ? "+" : ""}${v.toFixed(2)}%`);
  const ci = a.edge_ci95_pct ? `[${fmt(a.edge_ci95_pct[0])}, ${fmt(a.edge_ci95_pct[1])}]` : "[n/a]";
  const ic = L.rank_ic.within_day.ic;
  const icStr = ic == null ? "n/a" : `${ic > 0 ? "+" : ""}${ic.toFixed(3)}`;
  const pc = L.rank_ic.placebo.observed_percentile;
  const nv = L.rank_ic.naive_rule_within_day.ic;
  console.log(`  ${layer.padEnd(11)} ${L.verdict_label.toUpperCase().padEnd(19)} episodes:${String(a.episodes).padStart(4)} (from ${a.signal_days} signal-days, ${L.windows_spanned} windows)  edge ${fmt(a.edge_pct)} ${ci}  rankIC ${icStr} (placebo pctile ${pc ?? "n/a"}, naive ${nv == null ? "n/a" : (nv > 0 ? "+" : "") + nv.toFixed(3)})${L.wrong_signed ? "  ⚠ WRONG-SIGNED" : ""}`);
  if (a.edge_vs_spy_pct != null) {
    const sci = a.edge_vs_spy_ci95_pct ? `[${fmt(a.edge_vs_spy_ci95_pct[0])}, ${fmt(a.edge_vs_spy_ci95_pct[1])}]` : "[n/a]";
    console.log(`  ${"".padEnd(11)} vs SPY: edge ${fmt(a.edge_vs_spy_pct)} ${sci} on ${a.episodes_with_spy}/${a.episodes} episodes`);
  }
  const d = L.det_vs_llm;
  if (d.correlation != null) {
    console.log(`  ${"".padEnd(11)} buys ${L.buys.episodes} / sells ${L.sells.episodes} episodes · det↔llm corr ${d.correlation}, median gap ${d.median_gap_pts} pts, rankIC det ${d.rank_ic_det ?? "n/a"} / llm ${d.rank_ic_llm ?? "n/a"}`);
  }
}

if (inputHealth) {
  console.log(`\n─── INPUT HEALTH (last ${inputHealth.lookback_trading_days} trading days, ${inputHealth.holdings_audited.length} holdings) — ${inputHealth.status} ───`);
  console.log(`  columns audited: ${inputHealth.columns_audited} · never populated: ${inputHealth.never_populated.count} · dark: ${inputHealth.dark.count} · partial: ${inputHealth.partial.count} · stale: ${inputHealth.stale.count} · missing holding-days: ${inputHealth.coverage.missing_holding_days}/${inputHealth.coverage.expected_holding_days}`);
  if (inputHealth.status === "DEGRADED") {
    console.warn("⚠".repeat(34));
    for (const f of inputHealth.dark.fields) console.warn(`⚠ DARK    ${f.field} — last populated ${f.last_populated} (${f.holdings_affected} holding(s))`);
    for (const f of inputHealth.stale.fields) console.warn(`⚠ STALE   ${f.field} — unchanged ${f.days_unchanged} trading days (${f.holdings_affected} holding(s))`);
    for (const f of inputHealth.partial.fields.slice(0, 25)) console.warn(`⚠ PARTIAL ${f.field} — ${f.null_pct}% blank${f.holdings_dark.length ? ` · dark for ${f.holdings_dark.map(h => `${h.symbol} (last ${h.last_populated})`).join(", ")}` : ""}${f.holdings_with_gaps.length ? ` · gaps for ${f.holdings_with_gaps.join(", ")}` : ""}`);
    if (inputHealth.partial.count > 25) console.warn(`⚠ … ${inputHealth.partial.count - 25} more partial field(s) in accuracy.json → input_health.partial`);
    if (inputHealth.coverage.missing_holding_days > 0) console.warn(`⚠ MISSING ${Object.entries(inputHealth.coverage.missing_by_symbol).map(([s, n]) => `${s}×${n}`).join(", ")}`);
    console.warn("⚠".repeat(34));
  }
  if (inputHealth.chronic_gaps.count > 0) {
    console.log(`  chronic gaps (${inputHealth.chronic_gaps.count}): ${inputHealth.chronic_gaps.fields.slice(0, 12).map(f => `${f.field} → ${f.holdings.join(",")}`).join(" · ")}${inputHealth.chronic_gaps.count > 12 ? " · …" : ""}`);
  }
  if (inputHealth.never_populated.count > 0) {
    console.log(`  never populated (${inputHealth.never_populated.count}): ${inputHealth.never_populated.fields.slice(0, 20).join(", ")}${inputHealth.never_populated.count > 20 ? ", …" : ""}`);
  }
}

console.log("\n─── LAYER RELIABILITY (legacy — raw direction on signal-days) ───");
for (const [layer, r] of Object.entries(reliability)) {
  const hitStr = r.hit_rate != null ? `${r.hit_rate}%` : "N/A";
  const retStr = r.avg_return != null ? `${r.avg_return > 0 ? "+" : ""}${r.avg_return}%` : "N/A";
  console.log(`  ${layer.padEnd(12)} ${r.grade.padEnd(20)} Hit:${hitStr.padStart(7)} Avg:${retStr.padStart(8)} (n=${r.total_signals}, window=${r.primary_window})`);
}

console.log("\n─── HOLDING STREAKS ───");
for (const [sym, s] of Object.entries(streaks)) {
  console.log(`  ${sym.padEnd(7)} Currently: ${s.current_role.padEnd(16)} (${s.streak_days}d streak) | Longest buy: ${s.longest_buy_streak}d | Longest trim: ${s.longest_trim_streak}d`);
}

if (yesterday) {
  console.log(`\n─── YESTERDAY (${yesterday.date}) ───`);
  for (const [sym, d] of Object.entries(yesterday.holdings)) {
    const scoreStr = `T:${d.tactical_score ?? "?"} P:${d.positional_score ?? "?"} S:${d.strategic_score ?? "?"} C:${d.composite_score ?? "?"}`;
    console.log(`  ${sym.padEnd(7)} $${d.price ?? "?"} | ${scoreStr} | ${d.role}`);
  }
}

console.log("\n✓ Accuracy tracking complete → " + ACCURACY_PATH);
