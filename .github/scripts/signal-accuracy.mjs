#!/usr/bin/env node
// signal-accuracy.mjs v2.0 — Forward-looking signal accuracy tracker.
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

const priceLookup = buildPriceLookup(rows);
const tradingDates = getTradingDates(rows);
const forwardReturns = computeForwardReturns(rows, priceLookup, tradingDates);
const { bySymbol, portfolio } = aggregateStats(forwardReturns);
const yesterday = getYesterdaySnapshot(rows, tradingDates);
const streaks = computeStreaks(rows, tradingDates);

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
const accuracy = {
  generated: new Date().toISOString(),
  data_quality: csvDataQuality,   // v1.3: parse integrity — nonzero rows_skipped means run the rebuild
  totalSignalDays: tradingDates.length,
  dateRange: {
    first: tradingDates[0],
    last: tradingDates[tradingDates.length - 1],
  },
  forwardReturnsSampled: forwardReturns.length,
  reliability,
  bySymbol,
  portfolio,
  yesterday,
  streaks,
};

writeFileSync(ACCURACY_PATH, JSON.stringify(accuracy, null, 2));

// ─── CONSOLE REPORT ──────────────────────────────────────────────────────────
console.log(`\nTracking Period: ${tradingDates[0]} → ${tradingDates[tradingDates.length - 1]} (${tradingDates.length} trading days)`);
console.log(`Forward returns computed: ${forwardReturns.length} data points\n`);

console.log("─── LAYER RELIABILITY ───");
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
