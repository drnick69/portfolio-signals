#!/usr/bin/env node
// fetch-market-data.mjs v4.24 — Finnhub (quotes) + TwelveData (technicals) + FRED (macro) + NY Fed (GSCPI) + Alpaca (bars) + SEC EDGAR (tangible book)
//
// v4.24 (December 2026): NVDA Q3 FY27 PER-PRINT REVIEW + UBER DELIVERY HERO
// STATE. Built on v4.23 — deploy this one, not both.
// NVDA — the per-print config, overdue since the 2026-11-17 print (the driver
// has been emitting NULL / driver_stale, base triple, since 2026-11-18):
//   • Q3 FY27 actuals and the Q4 FY27 guide from NVIDIA's release of
//     2026-11-17: revenue $115,844M; guide $130.0B ±3%; gross margin 74.8%
//     GAAP / 74.9% non-GAAP; Q4 gross-margin guide 71.0–72.0%. The prior guide
//     ($108.0B) makes the beat +7.3%; the running average over 15 beats is 8.0%.
//   • THE DRIVER IS NOW COMPARED PER WEEK. NVIDIA's Q4 FY27 "includes an
//     additional week" (14 weeks, ending 2027-01-31). Unadjusted, $130.0B on
//     $115.84B is +12.2% → EXPANSION; per week it is +4.2% → MODERATION. The
//     driver exists to read the capex cycle, not the calendar, and the
//     unadjusted figure fails twice: it fakes an expansion now, and it would
//     fake a DIGESTION next quarter when a 13-week Q1 FY28 guide is set against
//     a 14-week base. nvdaCycleRegime() therefore divides each side by its
//     week count (two new constants). With 13 and 13 the result is identical
//     to v4.23's, to the decimal. guided_sequential_growth_pct carries the
//     per-week figure — it is what score-engine and generate-signals band on,
//     so neither needs a change to agree; the unadjusted figure travels beside
//     it as guided_sequential_growth_raw_pct.
//   • GROSS-MARGIN CANARY still reads the REPORTED margin (74.9 → INTACT). The
//     Q4 guide midpoint (71.5) is below the 73 intact line: a print inside the
//     guide flips the canary to DEGRADED at the next review, not before.
//   • ⚠ NVDA_NEXT_PRINT_DATE IS A PLACEHOLDER (2027-02-24). NVIDIA had not
//     announced the Q4 FY27 date when this was written; it usually sets the
//     call in late January. The EARLIER of the two plausible Wednesdays was
//     chosen deliberately: if it is wrong, the driver goes stale (base triple)
//     a week early rather than scoring an old regime a week late. Replace it,
//     and the reaction date, when NVIDIA announces.
//   • NOT in this file and NOT changed: nvda-strategy.jsx (project knowledge)
//     still carries the Q2 FY27 figures and the unadjusted formula.
// UBER — UBER_DH_OFFER_STATE "acceptance_period" → "regulatory_review". The
//   tender succeeded: about 87.13% of Delivery Hero's share capital after the
//   additional acceptance period ended 2026-11-24 (announced 2026-11-27);
//   merger-control and other clearances outstanding, completion expected H2
//   2027. Still scored STANDALONE (dh_basis_scored flips only on "closed").
//   NOT reviewed here: UBER_AV_SUPPLY_REGIME_STATE and its last-reviewed date
//   (2026-10-27) — the Q3 call was a listed review trigger and that read is a
//   judgment about AV supply, not a number in a release. Its 90-day staleness
//   warning will fire on schedule.
//
// v4.23 (December 2026): DIVIDEND YIELD TRACKS PRICE AGAIN. Nothing else changes.
// dividend_yield was Finnhub's metric.dividendYieldIndicatedAnnual, passed
// straight through. That field stopped moving on 2026-08-19/20 for every
// holding at once (the P/E in the same response kept changing daily): MSFT has
// read 0.79485 on every run since, while its price ranged $428-$528. Before
// the freeze, yield × price was near-constant (MSFT ~$3.67, LIN ~$6.40, MA
// ~$3.48 — the annual dividends), i.e. the field was dividend ÷ price; after
// it, the yield is whatever it was that day. The score engine reads this in
// 14 places (data.valuation.dividendYield).
// resolveDividendYield() now derives the yield from Finnhub's own dividend per
// share (dividendPerShareTTM, else dividendPerShareAnnual) over today's price,
// and uses it ONLY when it lands within 0.6x-1.6x of the indicated figure. The
// band is the unit check: an ADR whose dividend is quoted in another currency
// (KOF, GLNCY, AMKBY) produces a ratio far outside it and keeps the indicated
// value, exactly as before. If the per-share fields are absent from the
// response, every holding keeps the indicated value, exactly as before. So the
// worst case of this change is the v4.22 behaviour.
// ⚠ NOT VERIFIED AGAINST A LIVE FINNHUB RESPONSE — this file was changed
// without API access. The run log prints one [FH-DIV] line per holding saying
// which path it took; read those on the first run. TTM dividends sit a few
// percent under the indicated (latest × 4) rate for names that raised the
// payout in the last year, so expect a small one-time step down in yield for
// those.
//
// v4.22 (December 2026): HOLDINGS SWAP — sold NOW (ServiceNow /
// ai_workflow_quality_compounder), bought JPM (JPMorgan Chase /
// fortress_franchise_capital_compounder). Still 15 scored holdings. BUILT ON
// v4.21 (NVDA add): every prior swap and add lives in this file, so v4.22
// supersedes v4.21 — deploy this one, not both.
//   Removals:
//     - NOW removed from SYMBOLS; JPM takes its slot.
//     - CRM, WDAY, ADBE, IGV aux entries removed (NOW-only; no other consumer —
//       the MSFT mega-cap cohort is GOOGL/META/AAPL and is untouched).
//     - fetchNOWHistoricalReturns(), Stage 3g and the NOW attachment block
//       removed (6 Alpaca calls and 3 Finnhub metric calls retired). The stage
//       letter is left vacant rather than relettering every later stage.
//     - ⚠ TIPS 10Y (DFII10) is NOT removed from the FRED stage. NOW's real-rate
//       gate was one reader among many in score-engine, and log-signals writes
//       it as a CSV column. Nothing in the macro stage changes.
//   Additions for JPM (PEER-MEDIAN pattern — new to this file):
//     - BAC, WFC, C, GS, MS aux quotes, WITHOUT metrics. No bank shares JPM's
//       mix (BAC/WFC the deposit franchise, GS/MS banking and markets, C global
//       payments), so there is no twin and no weighted cohort: the benchmark is
//       the MEDIAN of the five, null below three. Their P/Es are not fetched —
//       the valuation read is price to TANGIBLE BOOK, from filings.
//     - KBWB aux quote (Invesco KBW Bank ETF — the bank FACTOR proxy only. The
//       dislocation benchmark is the peer median, never this index.)
//     - New fetchJPMHistoricalReturns() (8 Alpaca calls: JPM + five peers over
//       ~430 calendar days, KBWB and SPY over 60) → cohort_relative and
//       factor_flow. ★ THE PEER SPREAD DRIFTS: JPM has out-returned the group
//       for years, so a raw "lagging by Npp" rule (every other block's test)
//       is wrong here. The read is the 30-session spread to the peer median
//       LESS its own trailing mean, in trailing SDs, from a year of rolling
//       spreads: peer_spread_z ≤ −1.5 setup, ≤ −2.0 strong. Under 126
//       observations it degrades to a labelled, indicative drift-adjusted
//       spread (≤ −5pp). factor_flow.kbwb_vs_spy_30d_pp: active >+2pp |
//       neutral ±2pp | absent <−2pp.
//   ★ CREDIT REGIME — NUMERIC AND SELF-UPDATING. No human-maintained constant.
//     New fetchJPMCreditRegime() pulls 140 days of ICE BofA US High Yield OAS
//     (FRED BAMLH0A0HYM2 — the macro stage already takes its latest print; this
//     is 1 more call for the history) and emits credit_regime: benign < 300bp
//     (25/40/35) · normal 300–450 (20/35/45) · stress > 450bp OR a widening of
//     ≥ 100bp over 90 calendar days (15/30/55), with the trigger named. The
//     velocity leg is the point: 376bp is a normal level, but it was 270bp in
//     late August. Identical bands and boundary handling to jpm-strategy.jsx
//     v1 resolveCreditRegime(). If the history pull fails the level falls back
//     to the macro stage's reading and velocity_missing goes TRUE; no reading
//     at all → driver_missing TRUE and the base triple.
//   ★ TANGIBLE BOOK — FROM SEC FILINGS, ANCHOR-RECONCILED. The model's
//     flagship lens is implied ROTCE = P/TBV × (COE − g) + g, and its return
//     gate fails the buy side closed on an unverified tangible book — so an
//     LLM-sourced one would close the gate every day (the NVDA PEG lesson).
//     New fetchJPMTangibleBook() takes SEC EDGAR's XBRL companyfacts for JPM
//     and the five peers (6 calls) and computes tangible common equity per
//     share from tagged components, then reconciles the arithmetic at the
//     2026-09-30 anchor against the figure each bank REPORTED for that date
//     (JPM within 2% of tangible common equity; peers within 6%). The
//     reconciling residual — the deferred-tax add-back and share-basis items
//     XBRL does not carry — is carried in dollars to the latest filed period
//     on the same tags. Reconciled → source "pipeline_edgar"; not →
//     "pipeline_edgar_unreconciled" with the per-share value NULL. Details and
//     the failure modes it catches are at the stage itself (3r).
//       • cohort_valuation: JPM and peer P/TBV, the peer median and
//         premium_to_peer_median_pct. NOT gated the way the trailing-P/E
//         premiums in this file are — but its ZONE is not computed here: it is
//         conditioned on the ROTCE lead (LLM-sourced) and on the regime.
//       • implied ROTCE, the buy and trim lines and the return gate are
//         score-engine's. This file stops at a verified P/TBV.
//   ⚠ ONE DEPLOYMENT DEPENDENCY: data.sec.gov refuses undeclared agents. This
//     file reads the RLD_USER_AGENT secret risk-language-diff.mjs already uses;
//     daily-signal.yml must pass it to the Fetch Market Data step. Without it
//     the run still completes — JPM's tangible book is null, logged loudly.
//   ⚠ UNTESTED AGAINST LIVE FILINGS AT BUILD TIME. The six banks' XBRL tags
//     were written from the taxonomy, not read off EDGAR. The anchor check is
//     the live test: the first run logs, per bank, the components, the tags
//     used and the deviation from the reported figure, and a bank that does
//     not reconcile is withheld, not trusted. A miss logs the tags that DO
//     carry a fact at the anchor date, so the fix is one candidate-list entry.
//   NOT done here, by design: core ROTCE (JPM's and the peers'), NII
//   ex-Markets, the guides, card charge-offs, CET1 against its requirement,
//   net repurchases and significant items are LLM-sourced (segment, guidance
//   and non-GAAP data are not standard XBRL tags) and ship as explicit nulls.
//   No earnings-date constant: JPM's regime driver needs none, and the Q4
//   2026 date was not yet confirmed by the company at build time.
//
// v4.21 (October 2026): HOLDINGS ADD — NVDA (NVIDIA /
// ai_compute_platform_cycle_leader). 14 → 15 scored holdings. An ADD, not a
// swap (the v4.14 MA/ISRG precedent): nothing is removed, no slot's logic
// transfers, and NVDA appends to SYMBOLS after ISRG. BUILT ON v4.20
// (ENB → CVX): every prior swap lives in this file, so v4.21 supersedes v4.20
// — deploy this one, not both.
//   Additions for NVDA (TWIN pattern, same as MA/V, MLM/VMC and CVX/XOM):
//     - AVGO aux quote WITH metrics — the twin on the AI-silicon multiple
//       (the custom-ASIC alternative; six custom customers incl. Google,
//       Anthropic, Meta, OpenAI).
//     - AMD, TSM aux quotes WITH metrics — a REFERENCE, not a cohort. AMD is
//       the merchant rival (5–7% accelerator share), TSM the sole leading-edge
//       foundry (the supplier read). Their trailing P/Es are carried for the
//       record and never averaged into anything NVDA is scored against.
//     - SMH aux quote (VanEck Semiconductor ETF — the AI/semis factor proxy).
//     - twin_valuation (NVDA vs AVGO trailing P/E) — ★ PERMANENTLY GATED:
//       premium_pct_reliable is hard FALSE. NVDA's trailing GAAP EPS carries
//       gains on equity securities ($15.9B Q1 FY27, ~$5.7B Q2 FY27 — the marks
//       on its own customer stakes), and AVGO's trailing GAAP EPS carries
//       VMware acquisition amortization; the two contaminations run in
//       opposite directions, so the trailing premium is noise. The model's
//       twin read is FORWARD P/E, LLM-sourced downstream, and secondary even
//       there.
//     - twin_relative (daily NVDA − AVGO spread) and cohort_relative (30d:
//       smh_spread_30d_pp, ai_trade_dislocation_active = TRUE if < -5pp — the
//       signature tactical setup: NVDA lagging its own factor with no
//       NVDA-specific event is rotation WITHIN the AI trade, not a thesis
//       change; AVGO/AMD/TSM 30d carried as reference only)
//     - factor_flow.smh_vs_spy_30d_pp (AI/semis factor bid: active >+3pp |
//       neutral ±3pp | absent <-3pp — wider than CVX's ±2 because SMH's beta
//       to the AI trade swamps 2pp on an ordinary day)
//     - tactical_extras: AI-CAPEX AIR-POCKET PRICE SCREEN — largest
//       single-session move in the last 5 sessions in EITHER direction, SMH on
//       that same date, the idiosyncratic residual, and a candidate flag at
//       |move| ≥ 4% off the Q3 FY27 REACTION date. NVDA prints AFTER the close
//       (2026-11-17), so the session excluded is the next one (2026-11-18) —
//       unlike CVX, whose pre-market print excludes the print date itself.
//       Classification (guide_cut / funding_anxiety / nvda_specific /
//       macro_rates) is LLM territory and lands in the strategy model.
//     - New fetchNVDAHistoricalReturns() (6 Alpaca calls: NVDA, AVGO, AMD,
//       TSM, SMH, SPY — same budget as the MLM, UBER and CVX functions)
//   ★ CAPEX CYCLE REGIME — PER-PRINT CONFIG, SELF-CLEARING STALENESS. The
//     regime driver is guided_sequential_growth_pct = next-quarter revenue
//     guide midpoint / last reported quarterly revenue − 1 (> +10% expansion
//     15/30/55 · 0–10% moderation 25/40/35 · < 0% digestion 15/30/55). Both
//     numbers are in the quarterly press release and no API publishes them, so
//     they are constants reviewed FOUR TIMES A YEAR ON KNOWN DATES — the
//     narrowest human-maintenance surface in this file after UBER's. The
//     v4.17 → v4.18 lesson is applied in both directions: the config SHIPS
//     POPULATED (Q3 FY27 guide $108.0B vs Q2 actual $96.22B = +12.2% →
//     EXPANSION), and it CANNOT GO SILENTLY STALE — once NVDA_NEXT_PRINT_DATE
//     has passed while NVDA_GUIDE_AS_OF_PRINT still predates it, the driver is
//     emitted NULL with driver_stale TRUE and the engine falls to the base
//     triple (the house "missing driver → base" convention). A stale guide
//     scoring EXPANSION for weeks after a guide-down is exactly the MLM
//     failure mode; here it fails to neutral and logs loudly every run.
//     The same per-print block carries the gross-margin pair (last actual
//     75.0% / guide 74.0% → gross_margin_canary computed: ≥73 intact, 70–73
//     degraded, <70 broken) and the beat pair (last actual $96.22B vs the
//     prior $91.0B guide → beat_vs_guide_pct +5.7%, beat_inflection_flag at
//     <3%). Identical bands and boundary handling to nvda-strategy.jsx v1.
//   ★ CAPEX COVERAGE RATIO — NUMERIC AND SELF-UPDATING FROM SEC FILINGS. The
//     model's flagship strategic lens is the big-four's (MSFT/GOOGL/AMZN/META)
//     aggregate TTM operating cash flow over aggregate TTM capex: can the
//     customers fund the next year of the cycle? New fetchNVDACapexCoverage()
//     pulls Finnhub's as-reported XBRL financials (free tier; 4 calls) and
//     computes it deterministically — the CVX deck precedent (FRED supplied
//     the normalization inputs an API had; the LLM supplied the rest):
//       • 10-Q cash-flow statements are YEAR-TO-DATE, not discrete quarters,
//         so TTM = latest YTD + prior fiscal year − prior-year same-period YTD
//         (exact; fiscal-year-agnostic — MSFT's June year-end needs no special
//         case). A 10-K latest entry is the TTM outright.
//       • Discrete latest-quarter capex (YTD less the prior YTD in the same
//         fiscal year) feeds big4_capex_growth_yoy_pct, aggregated only when
//         all four latest quarter-ends align within 10 days (they do — all
//         four close September 30); otherwise null with aligned FALSE.
//       • Basis: the cash-flow-statement capex line (purchases of property and
//         equipment), EXCLUDING finance leases — MSFT and META disclose those
//         separately and the LLM may refine. Labelled in the output.
//       • Each company's pair must land inside plausibility bands (OCF $15–400B,
//         capex $5–500B) or it is treated as MISSING — a mis-parsed YTD cannot
//         masquerade as a TTM. Any missing company → coverage_partial TRUE, and
//         the engine's cycle gate FAILS CLOSED in expansion (a three-company
//         ratio that drops Amazon, TTM FCF −$42.4B, OVERSTATES coverage).
//         Every component (L, F, P with dates) is emitted so the arithmetic can
//         be re-run from the JSON.
//     Zones: ≥ 1.2 self_funded · 1.0–1.2 stretched · < 1.0 debt_funded. Also
//     emitted: big4_fcf_ttm_busd and big4_fcf_negative_names.
//   ★ STRUCTURAL CATEGORICALS emitted non-null (the MLM / UBER / CVX precedent):
//     gaap_pe_signal_status is "null_signal_equity_gains_contaminated" (the
//     known property of the current reporting period — Q1–Q2 FY27 equity gains
//     ran ~11% of GAAP net income; the engine may clear it on LLM evidence that
//     TTM gains fell below 5%); forward_pe_signal_status and
//     revisions_signal_status derive from the regime; earnings_window_active
//     and days_to_earnings derive from the date and the confirmed print date.
//   NOT done here, by design: NVDA's own Data Center growth, Rubin mix, DSO,
//   equity gains, FY1/FY2 consensus and the big-four capex GUIDES are
//   LLM-sourced (segment and guidance data are not standard XBRL tags) and
//   ship as explicit nulls. share_capture_pp is computed downstream from the
//   LLM's dc_revenue_growth_yoy_pct and this file's big4_capex_growth_yoy_pct.
//
// v4.20 (October 2026): HOLDINGS SWAP — sold ENB (Enbridge / dividend_compounder),
// bought CVX (Chevron / integrated_major_capital_returner). Still 14 scored
// holdings. BUILT ON v4.19 (PBR.A → UBER): both swaps live in this file, so
// v4.20 supersedes v4.19 — deploy this one, not both.
//   Removals:
//     - ENB removed from SYMBOLS. That is the whole removal: ENB never had an
//       aux symbol, an Alpaca stage or an attachment block here. Its yield-
//       spread-vs-10Y line is computed in generate-signals and retires there.
//       DGS10 stays — every rate-sensitive branch still reads it.
//     - WTI (DCOILWTICO) regains a consumer: CVX's oil_regime reports the
//       Brent–WTI spread as context. BRL/USD stays orphaned, kept for the CSV
//       width per the v4.19 decision.
//   Additions for CVX (TWIN pattern, same as MA/V and MLM/VMC):
//     - XOM aux quote WITH metrics — the twin. The only other US super-major
//       and Chevron's Stabroek partner.
//     - SHEL, TTE aux quotes WITH metrics — a STRUCTURAL-DISCOUNT REFERENCE,
//       not a cohort. European majors carry a persistent multiple gap (~7–8x
//       forward against ~12x for the US pair); CVX's premium to them is
//       reported for the record and never scored.
//     - XLE aux quote (Energy Select Sector SPDR — sector factor proxy).
//     - twin_valuation (CVX vs XOM trailing P/E) — ★ PERMANENTLY GATED:
//       premium_pct_reliable is hard FALSE. Both legs are trailing GAAP on
//       windfall-oil earnings with the same Q3'25 roll-off, and CVX's leg is
//       further depressed by the Hess purchase-accounting DD&A step-up (DD&A
//       guided $23–24B against $18–19B organic capex), which biases CVX's
//       trailing premium UP for reasons unrelated to value. The model scores
//       the FORWARD twin premium, LLM-sourced downstream, and only as a
//       secondary read.
//     - twin_relative (daily CVX − XOM spread) and cohort_relative (30d:
//       xom_spread_30d_pp, twin_dislocation_active = TRUE if < -4pp — the
//       signature tactical setup, oil-neutral by construction; SHEL/TTE 30d
//       carried as reference only)
//     - factor_flow.xle_vs_spy_30d_pp (energy sector bid: active >+2pp |
//       neutral ±2pp | absent <-2pp — wider than the ±1pp used for consumer
//       and materials factors because sector beta to oil swamps 1pp)
//     - tactical_extras: GEOPOLITICAL AIR-POCKET PRICE SCREEN — largest
//       single-session move in the last 5 sessions in EITHER direction, XLE on
//       that same date, the idiosyncratic residual, and a candidate flag at
//       |move| ≥ 4% off the Q3 print date. Classification (de-escalation /
//       escalation / Chevron asset) is LLM territory and lands in the strategy
//       model; in a dislocated-high regime a de-escalation drop is NOT a buy.
//     - New fetchCVXHistoricalReturns() (6 Alpaca calls: CVX, XOM, SHEL, TTE,
//       XLE, SPY — same budget as the MLM and UBER functions)
//   ★ OIL-PRICE REGIME — NUMERIC AND SELF-UPDATING. No human-maintained
//     constant. New fetchCVXCommodityDeck() pulls FRED Brent (DCOILBRENTEU)
//     and Henry Hub (DHHNGSP) daily history (2 FRED calls) and emits:
//       • oil_regime: spot Brent vs Chevron's $70 planning deck → anchored
//         (|dev| ≤ 20%) / transitional (≤ 40%) / dislocated (> 40%), plus
//         direction. Identical bands and boundary handling to
//         cvx-strategy.jsx v1 resolveOilRegime(). Missing Brent → transitional
//         with driver_missing TRUE (the house "missing driver → base triple"
//         convention), logged loudly. EIA's daily series lags about a week;
//         a reading older than 14 days is flagged stale.
//       • Normalization inputs: TTM average Brent and Henry Hub over the four
//         most recently REPORTED quarters, aligned to the window Chevron's
//         reported TTM free cash flow covers. A quarter counts as reported 31
//         days after it ends, which switches on 2026-10-31 for the 2026-10-30
//         print (the Finnhub-lags-the-filing convention v4.19 used for UBER).
//         Equal-weighted quarterly means, each needing 40+ daily observations,
//         or the TTM is null and the normalization downstream is partial.
//       • Henry Hub basis: FRED's daily SPOT, a proxy for the bid-week index
//         Chevron's sensitivity is struck on. Labelled in the output.
//     The normalization itself (adjusted FCF at the $70 / $3.50 deck) needs
//     LLM-sourced TTM adjusted FCF and downstream earnings, so it is computed
//     in score-engine, not here.
//   ★ STRUCTURAL CATEGORICALS emitted non-null (the MLM / UBER precedent):
//     gaap_pe_signal_status is always "null_signal_cycle_contaminated";
//     forward_pe_signal_status, revisions_signal_status and roce_spot_inflated
//     derive from the regime; q3_2025_in_ttm and share_count_base_clean derive
//     from the date via the same reported-quarter window — so the Hess
//     anniversary (shares issued 2025-07-18) and the Q3'25 roll-off clear on
//     their own, with nothing to maintain.
//
// v4.19 (October 2026): HOLDINGS SWAP — sold PBR.A (Petrobras preferred ADR /
// em_state_oil_dividend), bought UBER (Uber Technologies /
// marketplace_demand_aggregator). Still 14 scored holdings.
//   Removals:
//     - PBR.A removed from SYMBOLS. This also retires the open Alpaca 400: the
//       Stage 2b/2c fallbacks sent the class-share symbol (Finnhub form
//       "PBR-A") to Alpaca, which rejected it. UBER is a plain ticker on all
//       four vendors, so nothing inherits the error.
//     - ⚠ WTI (DCOILWTICO) and BRL/USD (DEXBZUS) are NOT removed from the FRED
//       stage, although PBR.A was their only scoring consumer. log-signals
//       writes both as CSV columns, and under signal-accuracy's exact-width
//       contract a column that silently empties is a worse outcome than two
//       extra FRED calls. Decision recorded 2026-10-27. score-engine keeps its
//       PBR.A branches for historical re-scoring; they stop receiving a row.
//   Additions for UBER (WEIGHTED cohort pattern, same as MLM):
//     - DASH, LYFT, GRAB aux quotes WITH metrics (consumer-marketplace cohort).
//       No true twin exists. DASH carries 50% as the only other scaled,
//       profitable US marketplace; LYFT (US mobility pure play) and GRAB
//       (mobility + delivery super-app, the closest business-model analog)
//       carry 25% each. Renormalized over whichever peers resolved.
//     - XLY aux quote (Consumer Discretionary SPDR — consumer factor proxy).
//       GICS puts UBER in Industrials (~2.6% of XLI), but it trades as a
//       consumer platform; XLI is CAT/GE/RTX-dominated and reads the wrong
//       factor for this name.
//     - cohort_valuation (UBER vs DASH/LYFT/GRAB weighted TRAILING P/E) —
//       ★ PERMANENTLY GATED: premium_pct_reliable is hard FALSE. Unlike MLM's
//       gate it does not key on the size of the discount, because legs on BOTH
//       sides are GAAP-contaminated by construction. See the UBER block.
//     - cohort_relative (peer_rotation_pp = UBER 30d − weighted cohort 30d;
//       peer_rotation_active = TRUE if < -6pp — between MLM's -5 and RDDT's
//       -8, matching beta 1.26; dash_spread_30d_pp carried separately)
//     - factor_flow.xly_vs_spy_30d_pp (consumer factor bid)
//     - tactical_extras: AV-headline-shock PRICE SCREEN — worst 1-day return in
//       the last 5 sessions, SPY on that session, and av_shock_candidate_active
//       (≤ -4%, not on a known Uber print date). Attribution to an AV headline
//       is LLM territory and lands in fundamentals.av_headline_shock_active.
//     - New fetchUBERHistoricalReturns() (6 Alpaca calls: UBER, DASH, LYFT,
//       GRAB, XLY, SPY — same budget as the MLM function)
//     - fundamentals v1 explicit-null fields matching the uber-strategy.jsx v1
//       contract: constant-currency bookings, the MOBILITY canary, trips and
//       MAPCs, Adj EBITDA % GB, segment OI, the owner-FCF block, basis-tagged
//       EV/EBITDA, AV pipeline, Delivery Hero acceptance, gross leverage, NET
//       share count.
//   ★ CONFIG SHIPS POPULATED — the v4.17 → v4.18 lesson applied up front.
//     UBER's regime driver is a categorical no API publishes: whether AV supply
//     is listing on Uber or routing around it. It is a human-maintained
//     constant from day one, logged loudly every run, with a staleness warning
//     after 90 days unreviewed. Same treatment for the Delivery Hero offer
//     state, which warns once the acceptance period (ends 2026-11-05) has
//     passed while the constant still reads "acceptance_period".
//     dh_basis_scored derives from it: "pro_forma_dh" only once the state is
//     "closed" (decision recorded 2026-10-27 — score standalone until
//     settlement; the LNA known-forward-event precedent deliberately NOT
//     followed, because DH has neither its clearances nor its financing).
//   ★ STRUCTURAL CATEGORICALS emitted non-null (the MLM reported_asp
//     precedent): gaap_pe_signal_status, revenue_signal_status and
//     roic_gaap_inflated are known properties of the current reporting period,
//     not missing fetches. tax_release_in_ttm is computed from the date: TRUE
//     through the Q3'26 print day (2026-11-04 — Finnhub's TTM lags the filing,
//     so the print-day run still carries the $4.9B release), FALSE after, with
//     no maintenance needed once it flips.
//
// v4.18 (August 2026): MLM FUNDING-REGIME CONFIG — closes a gap left by v4.17.
//   score-engine V8.4's computeMLMRegimeWeights() gates MLM's composite weights
//   on federal_authorization_status and state_dot_budget_trend, but v4.17
//   emitted both as null. The engine falls back to NEUTRAL on null, so the
//   scores were never wrong — but the gate was INERT: funded (25/40/35) and
//   unfunded (15/30/55) could never activate, no matter what Congress did.
//   Unlike every other regime gate in this file, MLM's driver is a CATEGORICAL
//   that no API publishes. MA/ISRG/RDDT all gate on numeric factor spreads this
//   file computes from Alpaca bars; there is no endpoint that returns "has the
//   surface transportation bill been reauthorized". So it is a human-set
//   constant, reviewed when the statute changes — roughly twice a year — which
//   is exactly what was proposed when the archetype was designed and then not
//   built. It is built now.
//   ⚠ THIS IS THE ONE VALUE IN THIS FILE THAT A HUMAN MUST MAINTAIN. Everything
//   else self-updates from an API. If IIJA lapses or is reauthorized and nobody
//   edits the constant below, MLM keeps scoring against a stale regime and
//   nothing will complain — so the file logs the current setting loudly on
//   every run, and warns when the expiry date has passed while the status still
//   reads short_term_extension or pending_no_action.
//
// v4.17 (August 2026): HOLDINGS SWAP — sold RDDT (Reddit), bought MLM
// (Martin Marietta Materials / reserve_moat_infrastructure_compounder).
// Still 14 scored holdings.
//   Removals:
//     - RDDT removed from SYMBOLS
//     - PINS, APP, XLC aux entries removed (RDDT-only; no other consumer)
//     - ⚠ META is NOT removed. It carries purpose "msft_cohort+rddt_cohort"
//       and is LOAD-BEARING for the MSFT mega-cap cohort. Deleting it with the
//       ads cohort would silently break MSFT cohort_valuation and
//       cohort_relative. Its purpose tag is narrowed back to "msft_cohort".
//   Additions for MLM (cohort pattern analogous to ISRG/RDDT):
//     - VMC, CRH, EXP aux quotes WITH metrics (US aggregates cohort P/E).
//       VMC is the only true like-for-like pure play and carries 50% of the
//       cohort weight; CRH and EXP carry 25% each as the breadth check.
//       ★ The cohort average here is WEIGHTED, unlike every prior cohort in
//         this file (which use simple means). Weights renormalize over
//         whichever peers actually resolved.
//     - XLB aux quote (Materials Select Sector SPDR — materials factor proxy)
//     - cohort_valuation (MLM vs VMC/CRH/EXP weighted TRAILING P/E)
//     - cohort_relative (peer_rotation_pp = MLM 30d − weighted cohort 30d;
//       rotation_active = TRUE if < -5pp. Threshold is TIGHTER than RDDT's -8
//       because MLM beta is 1.11, not 1.94 — a 5pp spread is real information
//       on this name. vmc_spread_30d_pp is carried SEPARATELY: the twin
//       comparison is the flagship tactical read, the 3-name cohort is breadth.)
//     - factor_flow.xlb_vs_spy_30d_pp (materials sector bid signal)
//     - New fetchMLMHistoricalReturns() (6 Alpaca calls: MLM, VMC, CRH, EXP,
//       XLB, SPY — same call budget as the RDDT function it replaces)
//     - fundamentals v1 explicit-null fields: the mix-adjusted organic pricing
//       block (THE moat metric), organic vs reported volume, cash gross profit
//       per ton, COGS/ton, end-market split, weather flag, the LNA pro-forma
//       block, federal authorization + state DOT categoricals, and NET share
//       count change (negative = buyback — MLM genuinely satisfies the
//       criterion, the inverse of RDDT's position)
//
//   ★★ NEW GATE — trailing_discount_artifact_suspected ★★
//   MLM's TTM window contains a large non-operating gain from the Quikrete
//   asset exchange: trailing P/E ~12.9x against a ~26.8x forward, and a TTM
//   profit margin (36.7%) that EXCEEDS gross margin (28.2%) — impossible from
//   operations. Finnhub aux metrics are trailing-basis, so the cohort premium
//   computed here reads roughly -50% versus the aggregates cohort and the
//   inherited RDDT zone logic would label that "COMPRESSED (BUY)". That is a
//   fabricated buy signal sourced entirely from an accounting gain.
//   Score-engine Guardrail A cannot help at this layer because it needs a
//   FORWARD P/E, which is LLM-sourced downstream and unavailable here.
//   So this file gates it itself: two aggregates producers with materially
//   identical business models do not trade at half each other's multiple, so a
//   trailing discount steeper than 35% vs a same-industry cohort is an artifact,
//   not an opportunity. When it fires, premium_pct is still emitted for the
//   record but premium_pct_reliable goes FALSE and the zone label becomes
//   ARTIFACT_SUSPECTED so nothing downstream can read it as a buy.
//
// v4.16 (August 2026): HOLDINGS SWAP — sold IBIT (spot BTC ETF), bought
// RDDT (Reddit / hypergrowth_platform_monetizer). Still 14 scored holdings.
//   Removals:
//     - IBIT removed from SYMBOLS (supersedes the v4.13 note below, which
//       recorded that IBIT remained as a standalone holding at that time)
//   Additions for RDDT (cohort pattern analogous to NOW/ISRG):
//     - PINS, APP aux quotes WITH metrics (digital-ads cohort P/E).
//       META was ALREADY in AUX_SYMBOLS for the MSFT mega-cap cohort and is
//       reused here — do not add a duplicate entry.
//     - XLC aux quote (Communication Services SPDR — ads factor proxy;
//       the regime-gate input for RDDT)
//     - cohort_valuation (RDDT vs META/PINS/APP avg TRAILING P/E)
//       * NOTE: unlike ISRG/NOW there is NO structural premium baseline here.
//         RDDT sits inside the cohort band. <-15% = compressed = buy;
//         -15% to +40% = normal; >+80% = rich.
//       * CAVEAT: this field is TRAILING P/E (all Finnhub aux metrics are).
//         The RDDT model reasons on FORWARD P/E, which the LLM sources
//         separately. Do not conflate the two.
//     - cohort_relative (cohort_rotation_pp = RDDT 30d - cohort avg 30d;
//       rotation_active = TRUE if < -8pp. Threshold is WIDER than ISRG's -6
//       because RDDT beta is 1.94 — a 6pp spread is noise on this name.)
//     - factor_flow.xlc_vs_spy_30d_pp (ads sector bid signal)
//     - fundamentals v1 explicit-null fields: ad_revenue_growth_yoy_pct (THE
//       ops metric), ARPU block (global/US/RoW/growth), DAUq/WAUq, the
//       logged-in/logged-out split (DISCONTINUED by the company from Q3 2026
//       — see dau_disclosure_status), margin/FCF block, guide range, EPS
//       revisions, NET share count change (never buyback yield), and the
//       search_referral / licensing / competitive_threat categoricals
//     - New fetchRDDTHistoricalReturns() (6 Alpaca calls: RDDT, META, PINS,
//       APP, XLC, SPY)
//   NOTE: RDDT listed March 2024. Own-history multiple averages cover a
//   PARTIAL WINDOW and own_history_window_partial is emitted as TRUE so the
//   downstream model discounts them. This is deliberate, not a data gap.
//
// v4.15 (July 2026): ALPACA FEED FALLBACK — keys without a SIP data
// entitlement return 403 on every feed=sip bars request (observed in prod
// 2026-07-08: all Stage 2b/2c/3c–3i calls failed). All bars calls now route
// through alpacaBarsFetch(): try feed=sip first (better closes when
// entitled), and on 403 retry the identical URL with feed=iex (free tier).
// One extra request on the failure path only; the downgrade is logged once
// per run. Self-healing: restoring the SIP entitlement silently restores
// sip-quality data with no code change.
// No npm dependencies beyond xlsx (for GSCPI parsing). Direct fetch() calls only.
// v4.1: RSP/SPY breadth data fetch for SPY positional layer
// v4.2: GSCPI (NY Fed Global Supply Chain Pressure Index) for AMKBY strategic layer
// v4.3: ETHA/IBIT alt-season ratio for ETHA positional layer
// v4.4: MXN/USD (FRED DEXMXUS) for KOF FX regime scoring
// v4.5: COPX auxiliary quote for GLNCY copper regime scoring
// v4.6: WTI crude (DCOILWTICO) + BRL/USD (DEXBZUS) for PBR.A oil/FX regime
// v4.7: CORN auxiliary quote for MOS agricultural demand regime
// v4.8: MU auxiliary quote for SMH DRAM cycle regime
// v4.9: LIN oligopoly_quality_compounder additions (APD/AIQUY peers, BBB OAS, ISM, fundamentals)
// v4.10: LIN v3 deep-upgrade fields (BBB OAS delta, QUAL factor flow, tactical extras, H2 layer scaffolding)
// v4.11: MSFT ai_infra_quality_compounder additions (GOOGL/META/AAPL cohort, rotation pressure)
// v4.12: HOLDINGS SWAP — added LHX (defense_prime_backlog_compounder) and TMO (life_sciences_quality_compounder);
//        retired MOS (cyclical fertilizer) and SPY (broad market core).
// v4.13: HOLDINGS SWAP — sold ETHA (ETH spot ETF), bought NOW (ServiceNow / ai_workflow_quality_compounder).
//        Removals:
//          - ETHA removed from SYMBOLS
//          - ETHA/IBIT alt-season attachment block removed (was ETHA positional only)
//          - ETHA/IBIT summary line removed
//          NOTE: IBIT remains in SYMBOLS (still scored as a standalone holding).
//        Additions for NOW (analogous to MSFT cohort pattern + premium-SaaS multiple math):
//          - CRM, WDAY, ADBE aux quotes WITH metrics (enterprise SaaS cohort P/E)
//          - IGV aux quote (iShares Expanded Tech-Software — software sector factor proxy)
//          - cohort_valuation (NOW vs CRM/WDAY/ADBE avg trailing P/E)
//            ★ NOTE: NOW carries 80-120% premium to CRM/WDAY/ADBE as the BASELINE
//              (higher growth + higher quality). Premium <60% = unusual discount = buy;
//              >150% = stretched. Direction of change > absolute level.
//          - cohort_relative (rotation_pressure_pp = NOW 30d − cohort avg 30d;
//            rotation_active = TRUE if < -5pp — capital rotating to higher-beta AI/SaaS
//            names = historically a buy setup, not a warning)
//          - factor_flow.igv_vs_spy_30d_pp (software sector bid signal — IGV outperforming
//            SPY by >1pp/30d = SaaS factor bid active)
//          - fundamentals v1 explicit-null fields: crpo_growth_pct, subscription_growth_pct,
//            op_margin_pct, fcf_margin_pct, large_deals_growth_pct, federal_growth_pct,
//            eps_revisions_30d_pct, eps_revisions_90d_pct, ev_sales_current,
//            now_assist_traction, ai_agent_platform_status
//          - New fetchNOWHistoricalReturns() (6 Alpaca calls: NOW, CRM, WDAY, ADBE, IGV, SPY)
// v4.14: HOLDINGS ADD — MA (payments_network_quality_compounder) and
//        ISRG (surgical_robotics_moat_compounder). 12 → 14 scored holdings.
//        Additions for MA (twin/duopoly pattern — V is the ONLY comparator):
//          - V aux quote WITH metrics (duopoly twin trailing P/E)
//          - twin_valuation (MA vs V trailing P/E premium)
//            ★ NOTE: MA normally carries a 10-20% premium to V (faster grower).
//              Premium <5% = compressed = buy; >25% = rich. Direction > level.
//          - twin_relative (daily MA−V return spread) + duopoly_relative
//            (30d: twin_spread_pp, dislocation flag, MA+V avg vs SPY →
//            disruption_fear_regime categorical — the V8.1 weight-gate input)
//          - fundamentals v1 explicit-null fields: cross_border_growth_pct (THE
//            ops metric), gdv_growth_pct, switched_txn_growth_pct, vas fields,
//            rebates_incentives_trend, op_margin_pct, eps_revisions, buyback,
//            stablecoin/disruption/regulation categoricals
//          - New fetchMAHistoricalReturns() (3 Alpaca calls: MA, V, SPY)
//        Additions for ISRG (cohort pattern analogous to NOW premium-multiple math):
//          - MDT, SYK, BSX aux quotes WITH metrics (devices cohort P/E)
//          - IHI aux quote (iShares U.S. Medical Devices — devices factor proxy;
//            the V8.1 weight-gate input for ISRG)
//          - cohort_valuation (ISRG vs MDT/SYK/BSX avg trailing P/E)
//            ★ NOTE: ISRG carries 60-120% premium to the cohort as the BASELINE
//              (category king, ~86% recurring annuity). Premium <60% = unusual
//              discount = buy; >150% = stretched. Absolute PE is never the signal.
//          - cohort_relative (cohort_rotation_pp = ISRG 30d − cohort avg 30d;
//            rotation_active = TRUE if < -6pp — fear rotation without procedure
//            evidence = historically a buy setup, not a warning)
//          - factor_flow.ihi_vs_spy_30d_pp (devices sector bid signal)
//          - fundamentals v1 explicit-null fields: procedure_growth_pct (THE ops
//            metric) + guide range, dv_placements/dv5_mix, ion fields, recurring
//            %, I&A growth, installed base, op_margin_pct, eps_revisions,
//            moat_status / instrument_transition_status categoricals
//          - New fetchISRGHistoricalReturns() (6 Alpaca calls: ISRG, MDT, SYK, BSX, IHI, SPY)

import { writeFileSync } from "fs";

const FK      = process.env.FK;         // Finnhub
const TD_KEY  = process.env.TD_KEY;     // TwelveData
const FRED_KEY = process.env.FRED_KEY;  // FRED

if (!FK)       console.warn("⚠ Missing FK — quote data unavailable");
if (!TD_KEY)   console.warn("⚠ Missing TD_KEY — technicals unavailable");
if (!FRED_KEY) console.warn("⚠ Missing FRED_KEY — macro data unavailable");

const SYMBOLS = [
  { symbol: "LHX",   finnhub: "LHX",   td: "LHX" },
  { symbol: "ASML",  finnhub: "ASML",  td: "ASML" },
  { symbol: "LIN",   finnhub: "LIN",   td: "LIN" },
  { symbol: "MSFT",  finnhub: "MSFT",  td: "MSFT" },
  { symbol: "JPM",   finnhub: "JPM",   td: "JPM" },    // ← v4.22 (SWAP — NOW's slot)
  { symbol: "TMO",   finnhub: "TMO",   td: "TMO" },
  { symbol: "CVX",   finnhub: "CVX",   td: "CVX" },
  { symbol: "GLNCY", finnhub: "GLNCY", td: "GLNCY" },
  { symbol: "MLM",   finnhub: "MLM",   td: "MLM" },
  { symbol: "KOF",   finnhub: "KOF",   td: "KOF" },
  { symbol: "UBER",  finnhub: "UBER",  td: "UBER" },
  { symbol: "AMKBY", finnhub: "AMKBY", td: "AMKBY" },
  { symbol: "MA",    finnhub: "MA",    td: "MA" },
  { symbol: "ISRG",  finnhub: "ISRG",  td: "ISRG" },
  { symbol: "NVDA",  finnhub: "NVDA",  td: "NVDA" },   // ← v4.21 (ADD — 15th holding)
];

// ── Auxiliary symbols (not scored, used as inputs to other holdings) ──
// needsMetrics: true → also fetch /stock/metric for P/E (used by peer/cohort valuation).
const AUX_SYMBOLS = [
  { symbol: "COPX",  finnhub: "COPX",  purpose: "glncy_copper" },
  { symbol: "APD",   finnhub: "APD",   purpose: "lin_peer",          needsMetrics: true },  // Air Products
  { symbol: "AIQUY", finnhub: "AIQUY", purpose: "lin_peer",          needsMetrics: true },  // Air Liquide ADR
  { symbol: "GOOGL", finnhub: "GOOGL", purpose: "msft_cohort",       needsMetrics: true },  // MSFT mega-cap cohort
  { symbol: "META",  finnhub: "META",  purpose: "msft_cohort",       needsMetrics: true },  // MSFT mega-cap cohort. ⚠ DO NOT REMOVE — was dual-use with the retired RDDT ads cohort; MSFT still depends on it.
  { symbol: "AAPL",  finnhub: "AAPL",  purpose: "msft_cohort",       needsMetrics: true },  // MSFT mega-cap cohort
  { symbol: "LMT",   finnhub: "LMT",   purpose: "lhx_cohort",        needsMetrics: true },  // Defense prime cohort
  { symbol: "NOC",   finnhub: "NOC",   purpose: "lhx_cohort",        needsMetrics: true },  // Defense prime cohort
  { symbol: "RTX",   finnhub: "RTX",   purpose: "lhx_cohort",        needsMetrics: true },  // Defense prime cohort
  { symbol: "GD",    finnhub: "GD",    purpose: "lhx_cohort",        needsMetrics: true },  // Defense prime cohort
  { symbol: "ITA",   finnhub: "ITA",   purpose: "lhx_defense_factor" },                     // iShares Aero & Defense ETF
  { symbol: "XBI",   finnhub: "XBI",   purpose: "tmo_biotech" },                            // SPDR Biotech (funding proxy)
  { symbol: "DHR",   finnhub: "DHR",   purpose: "tmo_peer",          needsMetrics: true },  // Danaher (bioprocessing peer)
  { symbol: "V",     finnhub: "V",     purpose: "ma_twin",           needsMetrics: true },  // Visa — MA duopoly twin (the ONLY comparator)
  { symbol: "MDT",   finnhub: "MDT",   purpose: "isrg_cohort",       needsMetrics: true },  // Medtronic (Hugo) — devices cohort
  { symbol: "SYK",   finnhub: "SYK",   purpose: "isrg_cohort",       needsMetrics: true },  // Stryker — devices cohort
  { symbol: "BSX",   finnhub: "BSX",   purpose: "isrg_cohort",       needsMetrics: true },  // Boston Scientific — devices cohort
  { symbol: "IHI",   finnhub: "IHI",   purpose: "isrg_devices_factor" },                    // iShares U.S. Medical Devices ETF
  { symbol: "VMC",   finnhub: "VMC",   purpose: "mlm_cohort",        needsMetrics: true },  // Vulcan Materials — the ONLY true like-for-like US aggregates pure play (50% cohort weight)
  { symbol: "CRH",   finnhub: "CRH",   purpose: "mlm_cohort",        needsMetrics: true },  // CRH plc — building materials breadth check (25%)
  { symbol: "EXP",   finnhub: "EXP",   purpose: "mlm_cohort",        needsMetrics: true },  // Eagle Materials — aggregates/cement breadth check (25%)
  { symbol: "XLB",   finnhub: "XLB",   purpose: "mlm_materials_factor" },                   // Materials Select Sector SPDR — materials factor proxy
  { symbol: "DASH",  finnhub: "DASH",  purpose: "uber_cohort",       needsMetrics: true },  // DoorDash — the only other scaled, profitable US marketplace (50% cohort weight)
  { symbol: "LYFT",  finnhub: "LYFT",  purpose: "uber_cohort",       needsMetrics: true },  // Lyft — US mobility pure play (25%)
  { symbol: "GRAB",  finnhub: "GRAB",  purpose: "uber_cohort",       needsMetrics: true },  // Grab — mobility + delivery super-app, closest business-model analog (25%)
  { symbol: "XLY",   finnhub: "XLY",   purpose: "uber_consumer_factor" },                   // Consumer Discretionary Select Sector SPDR — consumer factor proxy
  { symbol: "XOM",   finnhub: "XOM",   purpose: "cvx_twin",          needsMetrics: true },  // ExxonMobil — CVX twin (the only other US super-major; Stabroek partner)
  { symbol: "SHEL",  finnhub: "SHEL",  purpose: "cvx_reference",     needsMetrics: true },  // Shell ADR — structural-discount REFERENCE only, never scored
  { symbol: "TTE",   finnhub: "TTE",   purpose: "cvx_reference",     needsMetrics: true },  // TotalEnergies ADR — structural-discount REFERENCE only, never scored
  { symbol: "XLE",   finnhub: "XLE",   purpose: "cvx_energy_factor" },                      // Energy Select Sector SPDR — energy factor proxy
  { symbol: "AVGO",  finnhub: "AVGO",  purpose: "nvda_twin",         needsMetrics: true },  // Broadcom — NVDA twin on the AI-silicon multiple (the custom-ASIC alternative)
  { symbol: "AMD",   finnhub: "AMD",   purpose: "nvda_reference",    needsMetrics: true },  // AMD — merchant rival REFERENCE only, never scored
  { symbol: "TSM",   finnhub: "TSM",   purpose: "nvda_reference",    needsMetrics: true },  // TSMC ADR — sole leading-edge foundry, supplier REFERENCE only, never scored
  { symbol: "SMH",   finnhub: "SMH",   purpose: "nvda_ai_factor" },                         // VanEck Semiconductor ETF — AI/semis factor proxy
  { symbol: "BAC",   finnhub: "BAC",   purpose: "jpm_peer" },                               // Bank of America — JPM peer MEDIAN (deposit franchise). Quote only: the read is P/TBV from filings, not P/E
  { symbol: "WFC",   finnhub: "WFC",   purpose: "jpm_peer" },                               // Wells Fargo — JPM peer median (deposit franchise)
  { symbol: "C",     finnhub: "C",     purpose: "jpm_peer" },                               // Citigroup — JPM peer median (global payments / treasury)
  { symbol: "GS",    finnhub: "GS",    purpose: "jpm_peer" },                               // Goldman Sachs — JPM peer median (banking and markets)
  { symbol: "MS",    finnhub: "MS",    purpose: "jpm_peer" },                               // Morgan Stanley — JPM peer median (markets and wealth)
  { symbol: "KBWB",  finnhub: "KBWB",  purpose: "jpm_bank_factor" },                        // Invesco KBW Bank ETF — bank factor proxy
];

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function fetchJSON(url, label) {
  try {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`${resp.status} ${resp.statusText}`);
    return await resp.json();
  } catch (e) {
    console.error(`    [${label}] ${e.message}`);
    return null;
  }
}

// ─── DIVIDEND YIELD (v4.23) ──────────────────────────────────────────────────
// Pure — tested. Finnhub's indicated yield froze in August 2026; rebuild it
// from dividend per share ÷ today's price, and accept the result only when it
// sits near the indicated figure (the band rejects a per-share dividend quoted
// in a different currency from the price — ADRs). Anything else returns the
// indicated value untouched.
const DIV_YIELD_BAND_LOW  = 0.6;
const DIV_YIELD_BAND_HIGH = 1.6;
function resolveDividendYield(metrics, price) {
  const pos = v => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
  const raw = metrics?.dividendYieldIndicatedAnnual ?? null;
  const indicated = pos(raw);
  const dps = pos(metrics?.dividendPerShareTTM) ?? pos(metrics?.dividendPerShareAnnual);
  const keep = (note) => ({ value: raw, basis: raw == null ? "none" : "finnhub_indicated", note });
  if (indicated == null) return keep("no indicated yield to check a derived one against");
  if (dps == null) return keep("no dividend-per-share field in the response");
  if (pos(price) == null) return keep("no price");
  const derived = +(dps / price * 100).toFixed(5);
  const ratio = derived / indicated;
  if (ratio < DIV_YIELD_BAND_LOW || ratio > DIV_YIELD_BAND_HIGH) {
    return keep(`derived ${derived}% is ${ratio.toFixed(2)}x the indicated ${indicated}% — outside ${DIV_YIELD_BAND_LOW}-${DIV_YIELD_BAND_HIGH}x, units likely differ`);
  }
  return { value: derived, basis: "dps_over_price", note: `dividend/share ${dps} ÷ $${price} (indicated was ${indicated}%)` };
}

// ─── STAGE 1: FINNHUB QUOTES (60 calls/min — plenty for 15 symbols) ────────
// Each call returns: c (current), d (change $), dp (change %), h (high), l (low), o (open), pc (prev close)
// Plus we get basic financials from /stock/metric for PE, PB, div yield, 52w range, ROI, op margin.
async function fetchQuotes() {
  if (!FK) return {};
  const result = {};

  for (const sym of SYMBOLS) {
    console.log(`  [FH] ${sym.symbol}: quote + metrics...`);

    const q = await fetchJSON(
      `https://finnhub.io/api/v1/quote?symbol=${sym.finnhub}&token=${FK}`,
      `FH quote ${sym.symbol}`
    );

    const m = await fetchJSON(
      `https://finnhub.io/api/v1/stock/metric?symbol=${sym.finnhub}&metric=all&token=${FK}`,
      `FH metrics ${sym.symbol}`
    );

    const metrics = m?.metric || {};
    const price = q?.c ?? null;
    const w52h = metrics["52WeekHigh"] ?? null;
    const w52l = metrics["52WeekLow"] ?? null;
    const divYield = resolveDividendYield(metrics, price);   // v4.23

    result[sym.symbol] = {
      price: price,
      change_pct: q?.dp != null ? +q.dp.toFixed(2) : 0,
      change_dollar: q?.d ?? 0,
      open: q?.o ?? null,
      high: q?.h ?? null,
      low: q?.l ?? null,
      previous_close: q?.pc ?? null,
      week52_high: w52h,
      week52_low: w52l,
      week52_position_pct: (w52h && w52l && price)
        ? +((price - w52l) / (w52h - w52l) * 100).toFixed(1) : null,
      pe: metrics["peBasicExclExtraTTM"] ?? metrics["peTTM"] ?? null,
      pb: metrics["pbQuarterly"] ?? metrics["pbAnnual"] ?? null,
      dividend_yield: divYield.value,   // v4.23: dividend/share ÷ price when it checks out, else Finnhub's indicated yield
      beta: metrics["beta"] ?? null,
      market_cap: metrics["marketCapitalization"] ?? null,
      // Fundamentals (used primarily by LIN/LHX/TMO/MSFT/NOW strategic layers).
      // ROI is closest Finnhub proxy for ROCE (no direct ROCE field).
      roi: metrics["roiTTM"] ?? metrics["roiAnnual"] ?? null,
      operating_margin: metrics["operatingMarginTTM"] ?? metrics["operatingMarginAnnual"] ?? null,
    };

    const p = result[sym.symbol];
    console.log(`  [FH] ✓ ${sym.symbol}: $${p.price ?? "—"} (${p.change_pct >= 0 ? "+" : ""}${p.change_pct}%) 52w:${p.week52_position_pct ?? "—"}%`);
    if (divYield.basis !== "none") console.log(`  [FH-DIV] ${sym.symbol}: yield ${divYield.value}% (${divYield.basis}) — ${divYield.note}`);

    await sleep(1100); // Finnhub free = 60/min, so ~1 call/sec is safe
  }

  return result;
}

// ─── STAGE 1b: AUXILIARY QUOTES ─────────────────────────────────────────────
// Quote-only by default. Symbols with needsMetrics: true also fetch P/E
// (used by LIN peer valuation, MSFT cohort valuation, LHX cohort valuation,
// TMO peer valuation, NOW cohort valuation).
async function fetchAuxQuotes() {
  if (!FK) return {};
  const result = {};

  for (const sym of AUX_SYMBOLS) {
    const wantMetrics = sym.needsMetrics === true;
    console.log(`  [FH-AUX] ${sym.symbol} (${sym.purpose}): quote${wantMetrics ? " + metrics" : ""}...`);

    const q = await fetchJSON(
      `https://finnhub.io/api/v1/quote?symbol=${sym.finnhub}&token=${FK}`,
      `FH aux ${sym.symbol}`
    );

    if (q?.c) {
      result[sym.symbol] = {
        price: q.c,
        change_pct: q.dp != null ? +q.dp.toFixed(2) : 0,
        previous_close: q.pc ?? null,
      };

      if (wantMetrics) {
        await sleep(1100);
        const m = await fetchJSON(
          `https://finnhub.io/api/v1/stock/metric?symbol=${sym.finnhub}&metric=all&token=${FK}`,
          `FH aux-metrics ${sym.symbol}`
        );
        const metrics = m?.metric || {};
        result[sym.symbol].pe = metrics["peBasicExclExtraTTM"] ?? metrics["peTTM"] ?? null;
      }

      const peStr = result[sym.symbol].pe ? ` PE=${result[sym.symbol].pe}x` : "";
      console.log(`  [FH-AUX] ✓ ${sym.symbol}: $${q.c} (${q.dp >= 0 ? "+" : ""}${q.dp?.toFixed(2)}%)${peStr}`);
    } else {
      console.log(`  [FH-AUX] ✗ ${sym.symbol}: no quote returned`);
    }

    await sleep(1100);
  }

  return result;
}

// ─── STAGE 2: TWELVEDATA TECHNICALS ─────────────────────────────────────────
// Free tier: 8 calls/min. 3 calls per symbol (RSI + SMA50 + SMA200) = 45 total.
// Pacing: 8s between each set of 3, so ~8 calls/min.
async function fetchTechnicals(quotes) {
  if (!TD_KEY) return {};
  const result = {};

  for (let i = 0; i < SYMBOLS.length; i++) {
    const sym = SYMBOLS[i];
    console.log(`  [TD] ${sym.symbol} (${i+1}/${SYMBOLS.length}): RSI + SMA...`);
    const t = { rsi14: null, sma50: null, sma200: null, ma_signal: "unknown" };

    // RSI(14)
    const rsiData = await fetchJSON(
      `https://api.twelvedata.com/rsi?symbol=${sym.td}&interval=1day&time_period=14&outputsize=1&apikey=${TD_KEY}`,
      `TD RSI ${sym.symbol}`
    );
    if (rsiData?.values?.[0]?.rsi) {
      t.rsi14 = +parseFloat(rsiData.values[0].rsi).toFixed(2);
    }

    await sleep(8000);

    // SMA(50)
    const sma50Data = await fetchJSON(
      `https://api.twelvedata.com/sma?symbol=${sym.td}&interval=1day&time_period=50&outputsize=1&apikey=${TD_KEY}`,
      `TD SMA50 ${sym.symbol}`
    );
    if (sma50Data?.values?.[0]?.sma) {
      t.sma50 = +parseFloat(sma50Data.values[0].sma).toFixed(2);
    }

    await sleep(8000);

    // SMA(200)
    const sma200Data = await fetchJSON(
      `https://api.twelvedata.com/sma?symbol=${sym.td}&interval=1day&time_period=200&outputsize=1&apikey=${TD_KEY}`,
      `TD SMA200 ${sym.symbol}`
    );
    if (sma200Data?.values?.[0]?.sma) {
      t.sma200 = +parseFloat(sma200Data.values[0].sma).toFixed(2);
    }

    // Compute MA signal using Finnhub price
    const price = quotes[sym.symbol]?.price;
    if (price && t.sma50 && t.sma200) {
      if (price > t.sma50 && price > t.sma200 && t.sma50 > t.sma200) t.ma_signal = "above_both_golden";
      else if (price > t.sma50 && price > t.sma200) t.ma_signal = "above_both";
      else if (price > t.sma50) t.ma_signal = "above_50_below_200";
      else if (price > t.sma200) t.ma_signal = "above_200_below_50";
      else if (t.sma50 < t.sma200) t.ma_signal = "below_both_death";
      else t.ma_signal = "below_both";
    }

    console.log(`  [TD] ✓ ${sym.symbol}: RSI=${t.rsi14 ?? "—"}, SMA50=${t.sma50 ?? "—"}, SMA200=${t.sma200 ?? "—"}, MA=${t.ma_signal}`);
    result[sym.symbol] = t;

    if (i < SYMBOLS.length - 1) await sleep(8000);
  }

  return result;
}

// ─── STAGE 2b: ALPACA CANDLE FALLBACK ────────────────────────────────────────
// For symbols TwelveData can't handle, get historical bars from Alpaca and compute locally.
// Alpaca covers ALL US-exchange-listed securities including ADRs.
const ALPACA_KEY    = process.env.ALPK;
const ALPACA_SECRET = process.env.ALPS;

// v4.15: sip → iex fallback (see header). All Alpaca bars calls go through here.
let alpacaIexNoticeShown = false;
async function alpacaBarsFetch(url) {
  const headers = { "APCA-API-KEY-ID": ALPACA_KEY, "APCA-API-SECRET-KEY": ALPACA_SECRET };
  let resp = await fetch(url, { headers });
  if (resp.status === 403 && url.includes("feed=sip")) {
    if (!alpacaIexNoticeShown) {
      console.log("    [ALPACA] 403 on feed=sip — retrying with feed=iex (key has no SIP entitlement).");
      alpacaIexNoticeShown = true;
    }
    resp = await fetch(url.replace("feed=sip", "feed=iex"), { headers });
  }
  return resp;
}

function computeRSI(closes, period = 14) {
  if (closes.length < period + 1) return null;
  let gains = 0, losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gains += diff; else losses -= diff;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(diff, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-diff, 0)) / period;
  }
  if (avgLoss === 0) return 100;
  return +(100 - 100 / (1 + avgGain / avgLoss)).toFixed(2);
}

function computeSMA(closes, period) {
  if (closes.length < period) return null;
  const slice = closes.slice(-period);
  return +(slice.reduce((a, b) => a + b, 0) / period).toFixed(2);
}

async function fillTechnicalsFromAlpaca(technicals, quotes) {
  if (!ALPACA_KEY || !ALPACA_SECRET) {
    console.log("  [ALPACA] No keys — skipping candle fallback");
    return;
  }

  const gaps = SYMBOLS.filter(s => technicals[s.symbol]?.rsi14 == null);
  if (gaps.length === 0) { console.log("  [ALPACA] No gaps — all symbols have RSI"); return; }

  console.log(`  [ALPACA] Filling ${gaps.length} gaps: ${gaps.map(s => s.symbol).join(", ")}`);

  const end = new Date().toISOString().split("T")[0];
  const start = new Date(Date.now() - 86400000 * 365).toISOString().split("T")[0];

  for (const sym of gaps) {
    try {
      const resp = await alpacaBarsFetch(
        `https://data.alpaca.markets/v2/stocks/${encodeURIComponent(sym.finnhub)}/bars?timeframe=1Day&start=${start}&end=${end}&limit=300&adjustment=split&feed=sip`
      );

      if (!resp.ok) {
        console.log(`    ✗ ${sym.symbol}: Alpaca ${resp.status} ${resp.statusText}`);
        continue;
      }

      const data = await resp.json();
      const bars = data.bars || [];

      if (bars.length < 15) {
        console.log(`    ✗ ${sym.symbol}: only ${bars.length} bars (need 15+)`);
        continue;
      }

      const closes = bars.map(b => b.c);
      const rsi = computeRSI(closes);
      const sma50 = computeSMA(closes, 50);
      const sma200 = computeSMA(closes, 200);

      if (!technicals[sym.symbol]) technicals[sym.symbol] = { rsi14: null, sma50: null, sma200: null, ma_signal: "unknown" };
      const t = technicals[sym.symbol];

      if (rsi != null) t.rsi14 = rsi;
      if (sma50 != null && t.sma50 == null) t.sma50 = sma50;
      if (sma200 != null && t.sma200 == null) t.sma200 = sma200;

      const price = quotes[sym.symbol]?.price;
      if (price && t.sma50 && t.sma200) {
        if (price > t.sma50 && price > t.sma200 && t.sma50 > t.sma200) t.ma_signal = "above_both_golden";
        else if (price > t.sma50 && price > t.sma200) t.ma_signal = "above_both";
        else if (price > t.sma50) t.ma_signal = "above_50_below_200";
        else if (price > t.sma200) t.ma_signal = "above_200_below_50";
        else if (t.sma50 < t.sma200) t.ma_signal = "below_both_death";
        else t.ma_signal = "below_both";
      }

      console.log(`    ✓ ${sym.symbol}: RSI=${t.rsi14 ?? "—"}, SMA50=${t.sma50 ?? "—"}, SMA200=${t.sma200 ?? "—"}, MA=${t.ma_signal} [${bars.length} bars]`);
    } catch (e) {
      console.log(`    ✗ ${sym.symbol}: ${e.message}`);
    }

    await sleep(500);
  }
}

// ─── STAGE 2c: ALPACA 52-WEEK FIX ───────────────────────────────────────────
// Finnhub's 52w data is wrong for ADRs. Compute actual 52w high/low from Alpaca bars.
async function fix52WeekFromAlpaca(quotes) {
  if (!ALPACA_KEY || !ALPACA_SECRET) { console.log("  [ALPACA] No keys — skipping 52w fix"); return; }

  const suspects = SYMBOLS.filter(sym => {
    const q = quotes[sym.symbol];
    if (!q?.price || !q.week52_high || !q.week52_low) return true;
    const pct = ((q.price - q.week52_low) / (q.week52_high - q.week52_low)) * 100;
    return pct < -10 || pct > 110 || q.week52_low <= 0;
  });

  if (suspects.length === 0) { console.log("  [ALPACA 52W] All 52w data looks valid"); return; }
  console.log(`  [ALPACA 52W] Fixing ${suspects.length} symbols: ${suspects.map(s => s.symbol).join(", ")}`);

  const end = new Date().toISOString().split("T")[0];
  const start = new Date(Date.now() - 86400000 * 365).toISOString().split("T")[0];

  for (const sym of suspects) {
    try {
      const resp = await alpacaBarsFetch(
        `https://data.alpaca.markets/v2/stocks/${encodeURIComponent(sym.finnhub)}/bars?timeframe=1Day&start=${start}&end=${end}&limit=300&adjustment=split&feed=sip`
      );
      if (!resp.ok) { console.log(`    ✗ ${sym.symbol}: Alpaca ${resp.status}`); continue; }

      const data = await resp.json();
      const bars = data.bars || [];
      if (bars.length < 20) { console.log(`    ✗ ${sym.symbol}: only ${bars.length} bars`); continue; }

      const highs = bars.map(b => b.h);
      const lows = bars.map(b => b.l);
      const w52High = Math.max(...highs);
      const w52Low = Math.min(...lows);
      const price = quotes[sym.symbol]?.price;

      if (w52High > 0 && w52Low > 0 && price) {
        const pct = +((price - w52Low) / (w52High - w52Low) * 100).toFixed(1);
        quotes[sym.symbol].week52_high = +w52High.toFixed(2);
        quotes[sym.symbol].week52_low = +w52Low.toFixed(2);
        quotes[sym.symbol].week52_position_pct = pct;
        console.log(`    ✓ ${sym.symbol}: 52w H=$${w52High.toFixed(2)} L=$${w52Low.toFixed(2)} Position=${pct}% [${bars.length} bars]`);
      }
    } catch (e) {
      console.log(`    ✗ ${sym.symbol}: ${e.message}`);
    }
    await sleep(500);
  }
}

// ─── STAGE 3c: ALPACA HISTORICAL RETURNS (LIN v3 tactical extras + factor flow) ──
// Pulls daily closes for LIN, SPY, QUAL and computes:
//   - SPY 10-trading-day return → tactical_extras.spy_10d_drawdown_pct (negative if drawdown)
//   - LIN 10d return - SPY 10d return → tactical_extras.lin_vs_spy_10d_pp
//   - QUAL 30d return - SPY 30d return → factor_flow.qual_vs_spy_30d_pp
// 60 calendar days back gives ~42 trading days, comfortably above the 30+ needed.
// Note: SPY is no longer a scored holding as of v4.12, but it remains the market
// benchmark for factor-flow spreads and is still fetched directly from Alpaca here.
async function fetchLINHistoricalReturns() {
  if (!ALPACA_KEY || !ALPACA_SECRET) {
    console.log("  [ALPACA-LIN] No keys — skipping LIN historical returns");
    return null;
  }

  console.log("  [ALPACA-LIN] Fetching LIN/SPY/QUAL bars for v3 spreads...");
  const symbols = ["LIN", "SPY", "QUAL"];
  const closes = {};
  const end = new Date().toISOString().split("T")[0];
  const start = new Date(Date.now() - 86400000 * 60).toISOString().split("T")[0];

  for (const sym of symbols) {
    try {
      const resp = await alpacaBarsFetch(
        `https://data.alpaca.markets/v2/stocks/${sym}/bars?timeframe=1Day&start=${start}&end=${end}&limit=60&adjustment=split&feed=sip`
      );
      if (!resp.ok) { console.log(`    ✗ ${sym}: Alpaca ${resp.status}`); continue; }
      const data = await resp.json();
      const bars = data.bars || [];
      if (bars.length < 31) { console.log(`    ✗ ${sym}: only ${bars.length} bars (need 31+)`); continue; }
      closes[sym] = bars.map(b => b.c);
      console.log(`    ✓ ${sym}: ${bars.length} bars`);
    } catch (e) {
      console.log(`    ✗ ${sym}: ${e.message}`);
    }
    await sleep(500);
  }

  // Return over the last N trading days
  const retNDays = (arr, n) => {
    if (!arr || arr.length < n + 1) return null;
    const last = arr[arr.length - 1];
    const ago = arr[arr.length - 1 - n];
    if (!last || !ago) return null;
    return +(((last - ago) / ago) * 100).toFixed(3);
  };

  const linRet10 = retNDays(closes.LIN, 10);
  const spyRet10 = retNDays(closes.SPY, 10);
  const qualRet30 = retNDays(closes.QUAL, 30);
  const spyRet30 = retNDays(closes.SPY, 30);

  const result = {
    spy_10d_drawdown_pct: spyRet10,
    lin_vs_spy_10d_pp: (linRet10 != null && spyRet10 != null) ? +(linRet10 - spyRet10).toFixed(3) : null,
    qual_vs_spy_30d_pp: (qualRet30 != null && spyRet30 != null) ? +(qualRet30 - spyRet30).toFixed(3) : null,
    // For console / debug:
    _debug: { linRet10, spyRet10, qualRet30, spyRet30 },
  };

  console.log(`  [ALPACA-LIN] ✓ SPY 10d=${spyRet10 != null ? (spyRet10 >= 0 ? "+" : "") + spyRet10 + "%" : "—"} | LIN-SPY 10d=${result.lin_vs_spy_10d_pp != null ? (result.lin_vs_spy_10d_pp >= 0 ? "+" : "") + result.lin_vs_spy_10d_pp + "pp" : "—"} | QUAL-SPY 30d=${result.qual_vs_spy_30d_pp != null ? (result.qual_vs_spy_30d_pp >= 0 ? "+" : "") + result.qual_vs_spy_30d_pp + "pp" : "—"}`);
  return result;
}

// ─── STAGE 3d: ALPACA HISTORICAL RETURNS (MSFT cohort rotation pressure) ─────
// Pulls daily closes for MSFT + cohort (GOOGL, META, AAPL) and computes:
//   - MSFT 30d return
//   - Cohort avg 30d return (avg of GOOGL/META/AAPL where available)
//   - rotation_pressure_pp = MSFT 30d - cohort avg 30d
//   - rotation_pressure_active = TRUE if rotation_pressure_pp < -5
// This is the SIGNATURE MSFT tactical setup — capital rotating away from the
// highest-quality AI infra name into higher-beta AI names (NVDA/PLTR/AMD)
// historically a buy setup, not a warning.
async function fetchMSFTHistoricalReturns() {
  if (!ALPACA_KEY || !ALPACA_SECRET) {
    console.log("  [ALPACA-MSFT] No keys — skipping MSFT cohort returns");
    return null;
  }

  console.log("  [ALPACA-MSFT] Fetching MSFT/GOOGL/META/AAPL bars for cohort rotation...");
  const symbols = ["MSFT", "GOOGL", "META", "AAPL"];
  const closes = {};
  const end = new Date().toISOString().split("T")[0];
  const start = new Date(Date.now() - 86400000 * 60).toISOString().split("T")[0];

  for (const sym of symbols) {
    try {
      const resp = await alpacaBarsFetch(
        `https://data.alpaca.markets/v2/stocks/${sym}/bars?timeframe=1Day&start=${start}&end=${end}&limit=60&adjustment=split&feed=sip`
      );
      if (!resp.ok) { console.log(`    ✗ ${sym}: Alpaca ${resp.status}`); continue; }
      const data = await resp.json();
      const bars = data.bars || [];
      if (bars.length < 31) { console.log(`    ✗ ${sym}: only ${bars.length} bars (need 31+)`); continue; }
      closes[sym] = bars.map(b => b.c);
      console.log(`    ✓ ${sym}: ${bars.length} bars`);
    } catch (e) {
      console.log(`    ✗ ${sym}: ${e.message}`);
    }
    await sleep(500);
  }

  const retNDays = (arr, n) => {
    if (!arr || arr.length < n + 1) return null;
    const last = arr[arr.length - 1];
    const ago = arr[arr.length - 1 - n];
    if (!last || !ago) return null;
    return +(((last - ago) / ago) * 100).toFixed(3);
  };

  const msftRet30  = retNDays(closes.MSFT, 30);
  const googlRet30 = retNDays(closes.GOOGL, 30);
  const metaRet30  = retNDays(closes.META, 30);
  const aaplRet30  = retNDays(closes.AAPL, 30);

  const cohortRets = [googlRet30, metaRet30, aaplRet30].filter(r => r != null);
  const cohortAvg = cohortRets.length > 0
    ? +(cohortRets.reduce((a, b) => a + b, 0) / cohortRets.length).toFixed(3)
    : null;

  const rotationPp = (msftRet30 != null && cohortAvg != null)
    ? +(msftRet30 - cohortAvg).toFixed(3)
    : null;

  const result = {
    msft_30d_return_pct:        msftRet30,
    googl_30d_return_pct:       googlRet30,
    meta_30d_return_pct:        metaRet30,
    aapl_30d_return_pct:        aaplRet30,
    cohort_avg_30d_return_pct:  cohortAvg,
    rotation_pressure_pp:       rotationPp,
    rotation_pressure_active:   rotationPp != null && rotationPp < -5,
    cohort_count:               cohortRets.length,
  };

  const activeStr = result.rotation_pressure_active ? " [ACTIVE — buy setup]" : "";
  console.log(`  [ALPACA-MSFT] ✓ MSFT 30d=${msftRet30 != null ? (msftRet30 >= 0 ? "+" : "") + msftRet30 + "%" : "—"} | cohort avg=${cohortAvg != null ? (cohortAvg >= 0 ? "+" : "") + cohortAvg + "%" : "—"} | rotation Δ=${rotationPp != null ? (rotationPp >= 0 ? "+" : "") + rotationPp + "pp" : "—"}${activeStr}`);
  return result;
}

// ─── STAGE 3e: ALPACA HISTORICAL RETURNS (LHX defense-cohort rotation + ITA factor) ──
// Pulls daily closes for LHX + cohort (LMT, NOC, RTX, GD) + ITA + SPY and computes:
//   - LHX 30d return
//   - Cohort avg 30d return (avg of LMT/NOC/RTX/GD where available)
//   - cohort_rotation_pp = LHX 30d - cohort avg 30d
//   - cohort_rotation_active = TRUE if cohort_rotation_pp < -5 (LHX lagging primes)
//   - ita_vs_spy_30d_pp = ITA 30d - SPY 30d (defense sector factor flow)
// LHX is the smallest of the Big 5 primes; rotation INTO larger primes (out of LHX)
// historically a setup, not a warning. ITA > SPY = defense bid active = positional positive.
async function fetchLHXHistoricalReturns() {
  if (!ALPACA_KEY || !ALPACA_SECRET) {
    console.log("  [ALPACA-LHX] No keys — skipping LHX historical returns");
    return null;
  }

  console.log("  [ALPACA-LHX] Fetching LHX/LMT/NOC/RTX/GD/ITA/SPY bars for cohort rotation + defense factor...");
  const symbols = ["LHX", "LMT", "NOC", "RTX", "GD", "ITA", "SPY"];
  const closes = {};
  const end = new Date().toISOString().split("T")[0];
  const start = new Date(Date.now() - 86400000 * 60).toISOString().split("T")[0];

  for (const sym of symbols) {
    try {
      const resp = await alpacaBarsFetch(
        `https://data.alpaca.markets/v2/stocks/${sym}/bars?timeframe=1Day&start=${start}&end=${end}&limit=60&adjustment=split&feed=sip`
      );
      if (!resp.ok) { console.log(`    ✗ ${sym}: Alpaca ${resp.status}`); continue; }
      const data = await resp.json();
      const bars = data.bars || [];
      if (bars.length < 31) { console.log(`    ✗ ${sym}: only ${bars.length} bars (need 31+)`); continue; }
      closes[sym] = bars.map(b => b.c);
      console.log(`    ✓ ${sym}: ${bars.length} bars`);
    } catch (e) {
      console.log(`    ✗ ${sym}: ${e.message}`);
    }
    await sleep(500);
  }

  const retNDays = (arr, n) => {
    if (!arr || arr.length < n + 1) return null;
    const last = arr[arr.length - 1];
    const ago = arr[arr.length - 1 - n];
    if (!last || !ago) return null;
    return +(((last - ago) / ago) * 100).toFixed(3);
  };

  const lhxRet30 = retNDays(closes.LHX, 30);
  const lmtRet30 = retNDays(closes.LMT, 30);
  const nocRet30 = retNDays(closes.NOC, 30);
  const rtxRet30 = retNDays(closes.RTX, 30);
  const gdRet30  = retNDays(closes.GD,  30);
  const itaRet30 = retNDays(closes.ITA, 30);
  const spyRet30 = retNDays(closes.SPY, 30);

  const cohortRets = [lmtRet30, nocRet30, rtxRet30, gdRet30].filter(r => r != null);
  const cohortAvg = cohortRets.length > 0
    ? +(cohortRets.reduce((a, b) => a + b, 0) / cohortRets.length).toFixed(3)
    : null;

  const rotationPp = (lhxRet30 != null && cohortAvg != null)
    ? +(lhxRet30 - cohortAvg).toFixed(3)
    : null;

  const itaVsSpyPp = (itaRet30 != null && spyRet30 != null)
    ? +(itaRet30 - spyRet30).toFixed(3)
    : null;

  const result = {
    lhx_30d_return_pct:        lhxRet30,
    lmt_30d_return_pct:        lmtRet30,
    noc_30d_return_pct:        nocRet30,
    rtx_30d_return_pct:        rtxRet30,
    gd_30d_return_pct:         gdRet30,
    cohort_avg_30d_return_pct: cohortAvg,
    cohort_rotation_pp:        rotationPp,
    cohort_rotation_active:    rotationPp != null && rotationPp < -5,
    cohort_count:              cohortRets.length,
    ita_30d_return_pct:        itaRet30,
    spy_30d_return_pct:        spyRet30,
    ita_vs_spy_30d_pp:         itaVsSpyPp,
  };

  const activeStr = result.cohort_rotation_active ? " [ACTIVE — buy setup]" : "";
  const itaStr = itaVsSpyPp == null ? "—"
    : itaVsSpyPp > 1 ? `defense bid active (+${itaVsSpyPp}pp)`
    : itaVsSpyPp < -1 ? `defense lagging (${itaVsSpyPp}pp)`
    : "inline";
  console.log(`  [ALPACA-LHX] ✓ LHX 30d=${lhxRet30 != null ? (lhxRet30 >= 0 ? "+" : "") + lhxRet30 + "%" : "—"} | cohort avg=${cohortAvg != null ? (cohortAvg >= 0 ? "+" : "") + cohortAvg + "%" : "—"} | rotation Δ=${rotationPp != null ? (rotationPp >= 0 ? "+" : "") + rotationPp + "pp" : "—"}${activeStr} | ITA-SPY 30d: ${itaStr}`);
  return result;
}

// ─── STAGE 3f: ALPACA HISTORICAL RETURNS (TMO biotech overlay + DHR peer) ────
// Pulls daily closes for TMO, XBI, DHR over a 150-day window (covers 90d return).
// Computes:
//   - TMO 30d return
//   - XBI 30d return + 90d return (biotech funding sentiment, leads TMO bookings 2-3Q)
//   - DHR 30d return (bioprocessing peer sympathy)
//   - tmo_vs_dhr_30d_pp = TMO 30d - DHR 30d (peer rotation read)
async function fetchTMOHistoricalReturns() {
  if (!ALPACA_KEY || !ALPACA_SECRET) {
    console.log("  [ALPACA-TMO] No keys — skipping TMO historical returns");
    return null;
  }

  console.log("  [ALPACA-TMO] Fetching TMO/XBI/DHR bars (150d window for XBI 90d return)...");
  const symbols = ["TMO", "XBI", "DHR"];
  const closes = {};
  const end = new Date().toISOString().split("T")[0];
  const start = new Date(Date.now() - 86400000 * 150).toISOString().split("T")[0];

  for (const sym of symbols) {
    try {
      const resp = await alpacaBarsFetch(
        `https://data.alpaca.markets/v2/stocks/${sym}/bars?timeframe=1Day&start=${start}&end=${end}&limit=150&adjustment=split&feed=sip`
      );
      if (!resp.ok) { console.log(`    ✗ ${sym}: Alpaca ${resp.status}`); continue; }
      const data = await resp.json();
      const bars = data.bars || [];
      if (bars.length < 31) { console.log(`    ✗ ${sym}: only ${bars.length} bars (need 31+)`); continue; }
      closes[sym] = bars.map(b => b.c);
      console.log(`    ✓ ${sym}: ${bars.length} bars`);
    } catch (e) {
      console.log(`    ✗ ${sym}: ${e.message}`);
    }
    await sleep(500);
  }

  const retNDays = (arr, n) => {
    if (!arr || arr.length < n + 1) return null;
    const last = arr[arr.length - 1];
    const ago = arr[arr.length - 1 - n];
    if (!last || !ago) return null;
    return +(((last - ago) / ago) * 100).toFixed(3);
  };

  const tmoRet30 = retNDays(closes.TMO, 30);
  const xbiRet30 = retNDays(closes.XBI, 30);
  const xbiRet90 = retNDays(closes.XBI, 90);
  const dhrRet30 = retNDays(closes.DHR, 30);

  const tmoVsDhrPp = (tmoRet30 != null && dhrRet30 != null)
    ? +(tmoRet30 - dhrRet30).toFixed(3)
    : null;

  const result = {
    tmo_30d_return_pct: tmoRet30,
    xbi_30d_return_pct: xbiRet30,
    xbi_90d_return_pct: xbiRet90,
    dhr_30d_return_pct: dhrRet30,
    tmo_vs_dhr_30d_pp:  tmoVsDhrPp,
  };

  const xbi90Str = xbiRet90 == null ? "—"
    : xbiRet90 > 10 ? `biotech thawing (+${xbiRet90}%)`
    : xbiRet90 < -10 ? `funding frozen (${xbiRet90}%)`
    : `mixed (${xbiRet90 >= 0 ? "+" : ""}${xbiRet90}%)`;
  console.log(`  [ALPACA-TMO] ✓ TMO 30d=${tmoRet30 != null ? (tmoRet30 >= 0 ? "+" : "") + tmoRet30 + "%" : "—"} | XBI 30d=${xbiRet30 != null ? (xbiRet30 >= 0 ? "+" : "") + xbiRet30 + "%" : "—"} | XBI 90d: ${xbi90Str} | DHR 30d=${dhrRet30 != null ? (dhrRet30 >= 0 ? "+" : "") + dhrRet30 + "%" : "—"} | TMO-DHR Δ=${tmoVsDhrPp != null ? (tmoVsDhrPp >= 0 ? "+" : "") + tmoVsDhrPp + "pp" : "—"}`);
  return result;
}

// ─── STAGE 3h: MA TWIN/DUOPOLY HISTORICAL RETURNS (v4.14) ────────────────────
// Pulls daily closes for MA, V, SPY and computes:
//   • twin_spread_pp        = MA 30d − V 30d (twin dislocation read — duopoly
//                             twins rarely diverge; <-4pp without an MA-specific
//                             fundamental break = buy setup)
//   • duopoly_vs_spy_pp     = (MA+V avg 30d) − SPY 30d (disruption-fear gauge)
//   • disruption_fear_regime categorical — the V8.1 regime-gate input for MA:
//       acute <-8pp | elevated -8..-5pp | neutral -5..+3pp | absent >+3pp
async function fetchMAHistoricalReturns() {
  if (!ALPACA_KEY || !ALPACA_SECRET) {
    console.log("  [ALPACA-MA] No keys — skipping MA historical returns");
    return null;
  }

  console.log("  [ALPACA-MA] Fetching MA/V/SPY bars for twin spread + duopoly fear regime...");
  const symbols = ["MA", "V", "SPY"];
  const closes = {};
  const end = new Date().toISOString().split("T")[0];
  const start = new Date(Date.now() - 86400000 * 60).toISOString().split("T")[0];

  for (const sym of symbols) {
    try {
      const resp = await alpacaBarsFetch(
        `https://data.alpaca.markets/v2/stocks/${sym}/bars?timeframe=1Day&start=${start}&end=${end}&limit=60&adjustment=split&feed=sip`
      );
      if (!resp.ok) { console.log(`    ✗ ${sym}: Alpaca ${resp.status}`); continue; }
      const data = await resp.json();
      const bars = data.bars || [];
      if (bars.length < 31) { console.log(`    ✗ ${sym}: only ${bars.length} bars (need 31+)`); continue; }
      closes[sym] = bars.map(b => b.c);
      console.log(`    ✓ ${sym}: ${bars.length} bars`);
    } catch (e) {
      console.log(`    ✗ ${sym}: ${e.message}`);
    }
    await sleep(500);
  }

  const retNDays = (arr, n) => {
    if (!arr || arr.length < n + 1) return null;
    const last = arr[arr.length - 1];
    const ago = arr[arr.length - 1 - n];
    if (!last || !ago) return null;
    return +(((last - ago) / ago) * 100).toFixed(3);
  };

  const maRet30  = retNDays(closes.MA,  30);
  const vRet30   = retNDays(closes.V,   30);
  const spyRet30 = retNDays(closes.SPY, 30);

  const twinSpreadPp = (maRet30 != null && vRet30 != null)
    ? +(maRet30 - vRet30).toFixed(3)
    : null;

  const duopolyAvg = (maRet30 != null && vRet30 != null)
    ? +((maRet30 + vRet30) / 2).toFixed(3)
    : null;

  const duopolyVsSpyPp = (duopolyAvg != null && spyRet30 != null)
    ? +(duopolyAvg - spyRet30).toFixed(3)
    : null;

  const fearRegime = duopolyVsSpyPp == null ? null
    : duopolyVsSpyPp < -8 ? "acute"
    : duopolyVsSpyPp < -5 ? "elevated"
    : duopolyVsSpyPp <= 3 ? "neutral"
    : "absent";

  const result = {
    ma_30d_return_pct:          maRet30,
    v_30d_return_pct:           vRet30,
    spy_30d_return_pct:         spyRet30,
    twin_spread_pp:             twinSpreadPp,
    twin_dislocation_active:    twinSpreadPp != null && twinSpreadPp < -4,
    duopoly_avg_30d_return_pct: duopolyAvg,
    duopoly_vs_spy_pp:          duopolyVsSpyPp,
    disruption_fear_regime:     fearRegime,
  };

  const dislocStr = result.twin_dislocation_active ? " [DISLOCATION — buy setup]" : "";
  const regimeStr = fearRegime == null ? "—"
    : fearRegime === "acute" ? `ACUTE fear regime (${duopolyVsSpyPp}pp — buy setup)`
    : fearRegime === "elevated" ? `elevated fear (${duopolyVsSpyPp}pp)`
    : fearRegime === "absent" ? `fear absent (+${duopolyVsSpyPp}pp)`
    : "neutral";
  console.log(`  [ALPACA-MA] ✓ MA 30d=${maRet30 != null ? (maRet30 >= 0 ? "+" : "") + maRet30 + "%" : "—"} | V 30d=${vRet30 != null ? (vRet30 >= 0 ? "+" : "") + vRet30 + "%" : "—"} | twin Δ=${twinSpreadPp != null ? (twinSpreadPp >= 0 ? "+" : "") + twinSpreadPp + "pp" : "—"}${dislocStr} | duopoly-SPY: ${regimeStr}`);
  return result;
}

// ─── STAGE 3i: ISRG COHORT HISTORICAL RETURNS (v4.14) ────────────────────────
// Pulls daily closes for ISRG, MDT, SYK, BSX, IHI, SPY and computes:
//   • cohort_rotation_pp = ISRG 30d − MDT/SYK/BSX avg 30d (fear rotation read —
//     <-6pp without procedure-share evidence = historically a buy setup)
//   • ihi_vs_spy_30d_pp  = devices sector factor bid — the V8.1 regime-gate
//     input for ISRG (bid_active >+1pp | neutral ±1pp | bid_absent <-1pp)
async function fetchISRGHistoricalReturns() {
  if (!ALPACA_KEY || !ALPACA_SECRET) {
    console.log("  [ALPACA-ISRG] No keys — skipping ISRG historical returns");
    return null;
  }

  console.log("  [ALPACA-ISRG] Fetching ISRG/MDT/SYK/BSX/IHI/SPY bars for cohort rotation + devices factor...");
  const symbols = ["ISRG", "MDT", "SYK", "BSX", "IHI", "SPY"];
  const closes = {};
  const end = new Date().toISOString().split("T")[0];
  const start = new Date(Date.now() - 86400000 * 60).toISOString().split("T")[0];

  for (const sym of symbols) {
    try {
      const resp = await alpacaBarsFetch(
        `https://data.alpaca.markets/v2/stocks/${sym}/bars?timeframe=1Day&start=${start}&end=${end}&limit=60&adjustment=split&feed=sip`
      );
      if (!resp.ok) { console.log(`    ✗ ${sym}: Alpaca ${resp.status}`); continue; }
      const data = await resp.json();
      const bars = data.bars || [];
      if (bars.length < 31) { console.log(`    ✗ ${sym}: only ${bars.length} bars (need 31+)`); continue; }
      closes[sym] = bars.map(b => b.c);
      console.log(`    ✓ ${sym}: ${bars.length} bars`);
    } catch (e) {
      console.log(`    ✗ ${sym}: ${e.message}`);
    }
    await sleep(500);
  }

  const retNDays = (arr, n) => {
    if (!arr || arr.length < n + 1) return null;
    const last = arr[arr.length - 1];
    const ago = arr[arr.length - 1 - n];
    if (!last || !ago) return null;
    return +(((last - ago) / ago) * 100).toFixed(3);
  };

  const isrgRet30 = retNDays(closes.ISRG, 30);
  const mdtRet30  = retNDays(closes.MDT,  30);
  const sykRet30  = retNDays(closes.SYK,  30);
  const bsxRet30  = retNDays(closes.BSX,  30);
  const ihiRet30  = retNDays(closes.IHI,  30);
  const spyRet30  = retNDays(closes.SPY,  30);

  const cohortRets = [mdtRet30, sykRet30, bsxRet30].filter(r => r != null);
  const cohortAvg = cohortRets.length > 0
    ? +(cohortRets.reduce((a, b) => a + b, 0) / cohortRets.length).toFixed(3)
    : null;

  const rotationPp = (isrgRet30 != null && cohortAvg != null)
    ? +(isrgRet30 - cohortAvg).toFixed(3)
    : null;

  const ihiVsSpyPp = (ihiRet30 != null && spyRet30 != null)
    ? +(ihiRet30 - spyRet30).toFixed(3)
    : null;

  const result = {
    isrg_30d_return_pct:       isrgRet30,
    mdt_30d_return_pct:        mdtRet30,
    syk_30d_return_pct:        sykRet30,
    bsx_30d_return_pct:        bsxRet30,
    cohort_avg_30d_return_pct: cohortAvg,
    cohort_rotation_pp:        rotationPp,
    cohort_rotation_active:    rotationPp != null && rotationPp < -6,
    cohort_count:              cohortRets.length,
    ihi_30d_return_pct:        ihiRet30,
    spy_30d_return_pct:        spyRet30,
    ihi_vs_spy_30d_pp:         ihiVsSpyPp,
  };

  const activeStr = result.cohort_rotation_active ? " [ACTIVE — buy setup]" : "";
  const ihiStr = ihiVsSpyPp == null ? "—"
    : ihiVsSpyPp > 1 ? `devices bid active (+${ihiVsSpyPp}pp)`
    : ihiVsSpyPp < -1 ? `devices lagging (${ihiVsSpyPp}pp)`
    : "inline";
  console.log(`  [ALPACA-ISRG] ✓ ISRG 30d=${isrgRet30 != null ? (isrgRet30 >= 0 ? "+" : "") + isrgRet30 + "%" : "—"} | cohort avg=${cohortAvg != null ? (cohortAvg >= 0 ? "+" : "") + cohortAvg + "%" : "—"} | rotation Δ=${rotationPp != null ? (rotationPp >= 0 ? "+" : "") + rotationPp + "pp" : "—"}${activeStr} | IHI-SPY 30d: ${ihiStr}`);
  return result;
}

// ─── MLM PUBLIC-CONSTRUCTION-FUNDING REGIME (v4.18) ─────────────────────────
// Human-maintained. No API publishes this; review when the statute changes.
//
// MLM_FEDERAL_AUTHORIZATION_STATUS — one of:
//   "multiyear_enacted_at_or_above_iija"  -> engine regime "funded"   (25/40/35)
//   "multiyear_enacted_below_iija"        -> engine regime "unfunded" (15/30/55)
//   "short_term_extension"                -> engine regime "neutral"  (20/35/45)
//   "pending_no_action"                   -> engine regime "neutral"  (20/35/45)
//   "lapsed"                              -> engine regime "unfunded" (15/30/55)
//
// CALIBRATION: "short_term_extension" is the BASE CASE and maps to NEUTRAL, NOT
// to a contraction. Twelve extensions followed TEA-21's expiration and ten
// followed SAFETEA-LU's - short-term patches are the historical rule. Mapping
// the single most likely outcome to a downgrade would print a false trim for
// months. Only a multiyear bill enacted materially BELOW IIJA levels, or an
// outright lapse with no extension, is a genuine negative.
//
// Current setting rationale (August 2026): IIJA authorizations expire
// 2026-09-30. H.R. 8870 was ordered reported by House T&I in May 2026 but has
// not been enacted, and MLM management indicated on the Q2 call that a
// short-term extension appears likely. State DOT budgets in MLM's core markets
// are at historically elevated levels but are not accelerating further, so the
// secondary read is "stable" and does not move the regime off neutral.
const MLM_FEDERAL_AUTHORIZATION_STATUS = "short_term_extension";
const MLM_STATE_DOT_BUDGET_TREND       = "stable";   // accelerating | stable | contracting
const MLM_AUTHORIZATION_EXPIRY         = "2026-09-30";

function mlmFundingRegime() {
  const days = Math.round(
    (new Date(MLM_AUTHORIZATION_EXPIRY + "T00:00:00Z") - new Date()) / 86400000
  );
  const status = MLM_FEDERAL_AUTHORIZATION_STATUS;
  const trend = MLM_STATE_DOT_BUDGET_TREND;

  // Staleness guard. A human-maintained constant that nobody reviews is worse
  // than no constant at all, because it looks authoritative. If the expiry has
  // passed and the status still reads as an unresolved state, say so loudly.
  const unresolved = status === "short_term_extension" || status === "pending_no_action";
  if (days < 0 && unresolved) {
    console.log(`  [MLM-REGIME] STALE CONFIG: MLM_AUTHORIZATION_EXPIRY (${MLM_AUTHORIZATION_EXPIRY}) passed ${-days}d ago`);
    console.log(`  [MLM-REGIME]    but MLM_FEDERAL_AUTHORIZATION_STATUS still reads "${status}". Congress has acted or the`);
    console.log(`  [MLM-REGIME]    extension has been renewed - either way this constant needs a human review NOW.`);
    console.log(`  [MLM-REGIME]    MLM is scoring against a regime that may no longer exist.`);
  } else if (days >= 0 && days <= 30 && unresolved) {
    console.log(`  [MLM-REGIME] Authorization expires in ${days}d and status is still "${status}" - review shortly.`);
  }
  return { status, trend, days };
}

// ─── STAGE 3j: MLM AGGREGATES-COHORT HISTORICAL RETURNS (v4.17) ─────────────
// Pulls daily closes for MLM, VMC, CRH, EXP, XLB, SPY and computes:
//   • peer_rotation_pp   = MLM 30d − WEIGHTED cohort 30d (VMC .50 / CRH .25 /
//     EXP .25). <-5pp WITHOUT an organic-volume or mix-adjusted-pricing print
//     confirming weakness = buy setup.
//   • vmc_spread_30d_pp  = MLM 30d − VMC 30d, carried SEPARATELY. VMC is the
//     twin; the 3-name cohort is the breadth check. The twin read is the
//     flagship tactical signal and must not be diluted inside an average.
//   • xlb_vs_spy_30d_pp  = materials sector factor bid — the tactical overlay
//     for MLM (bid_active >+1pp | neutral ±1pp | bid_absent <-1pp)
// Threshold note: -5pp here vs RDDT's -8pp. MLM beta is 1.11, not 1.94, so a
// 5pp/30d divergence between the two dominant US aggregates franchises is real
// information rather than noise.
// ★ WEIGHTED average — unlike every other cohort in this file, which use simple
//   means. Weights renormalize over whichever peers actually resolved, so a
//   missing CRH leg does not silently reweight VMC to 67%.
const MLM_PEER_WEIGHTS = { VMC: 0.50, CRH: 0.25, EXP: 0.25 };

function mlmWeightedCohort(rets) {
  const avail = Object.keys(MLM_PEER_WEIGHTS).filter(
    k => rets[k] != null && Number.isFinite(rets[k])
  );
  if (avail.length === 0) return { avg: null, count: 0 };
  const wsum = avail.reduce((a, k) => a + MLM_PEER_WEIGHTS[k], 0);
  const acc = avail.reduce((a, k) => a + rets[k] * MLM_PEER_WEIGHTS[k], 0);
  return { avg: +(acc / wsum).toFixed(3), count: avail.length };
}

async function fetchMLMHistoricalReturns() {
  if (!ALPACA_KEY || !ALPACA_SECRET) {
    console.log("  [ALPACA-MLM] No keys — skipping MLM historical returns");
    return null;
  }

  console.log("  [ALPACA-MLM] Fetching MLM/VMC/CRH/EXP/XLB/SPY bars for aggregates-cohort rotation + materials factor...");
  const symbols = ["MLM", "VMC", "CRH", "EXP", "XLB", "SPY"];
  const closes = {};
  const end = new Date().toISOString().split("T")[0];
  const start = new Date(Date.now() - 86400000 * 60).toISOString().split("T")[0];

  for (const sym of symbols) {
    try {
      const resp = await alpacaBarsFetch(
        `https://data.alpaca.markets/v2/stocks/${sym}/bars?timeframe=1Day&start=${start}&end=${end}&limit=60&adjustment=split&feed=sip`
      );
      if (!resp.ok) { console.log(`    ✗ ${sym}: Alpaca ${resp.status}`); continue; }
      const data = await resp.json();
      const bars = data.bars || [];
      if (bars.length < 31) { console.log(`    ✗ ${sym}: only ${bars.length} bars (need 31+)`); continue; }
      closes[sym] = bars.map(b => b.c);
      console.log(`    ✓ ${sym}: ${bars.length} bars`);
    } catch (e) {
      console.log(`    ✗ ${sym}: ${e.message}`);
    }
    await sleep(500);
  }

  const retNDays = (arr, n) => {
    if (!arr || arr.length < n + 1) return null;
    const last = arr[arr.length - 1];
    const ago = arr[arr.length - 1 - n];
    if (!last || !ago) return null;
    return +(((last - ago) / ago) * 100).toFixed(3);
  };

  const mlmRet30 = retNDays(closes.MLM, 30);
  const vmcRet30 = retNDays(closes.VMC, 30);
  const crhRet30 = retNDays(closes.CRH, 30);
  const expRet30 = retNDays(closes.EXP, 30);
  const xlbRet30 = retNDays(closes.XLB, 30);
  const spyRet30 = retNDays(closes.SPY, 30);

  const { avg: cohortAvg, count: cohortCount } = mlmWeightedCohort({
    VMC: vmcRet30, CRH: crhRet30, EXP: expRet30,
  });

  const rotationPp = (mlmRet30 != null && cohortAvg != null)
    ? +(mlmRet30 - cohortAvg).toFixed(3)
    : null;

  // The twin read — deliberately NOT folded into the cohort average.
  const vmcSpreadPp = (mlmRet30 != null && vmcRet30 != null)
    ? +(mlmRet30 - vmcRet30).toFixed(3)
    : null;

  const xlbVsSpyPp = (xlbRet30 != null && spyRet30 != null)
    ? +(xlbRet30 - spyRet30).toFixed(3)
    : null;

  const result = {
    mlm_30d_return_pct:        mlmRet30,
    vmc_30d_return_pct:        vmcRet30,
    crh_30d_return_pct:        crhRet30,
    exp_30d_return_pct:        expRet30,
    cohort_avg_30d_return_pct: cohortAvg,
    cohort_weighting:          "VMC .50 / CRH .25 / EXP .25 (renormalized over available)",
    peer_rotation_pp:          rotationPp,
    peer_rotation_active:      rotationPp != null && rotationPp < -5,
    vmc_spread_30d_pp:         vmcSpreadPp,
    vmc_dislocation_active:    vmcSpreadPp != null && vmcSpreadPp < -5,
    cohort_count:              cohortCount,
    xlb_30d_return_pct:        xlbRet30,
    spy_30d_return_pct:        spyRet30,
    xlb_vs_spy_30d_pp:         xlbVsSpyPp,
  };

  const activeStr = result.peer_rotation_active ? " [ACTIVE — buy setup absent an organic-volume/pricing print]" : "";
  const twinStr = vmcSpreadPp == null ? "—"
    : `${vmcSpreadPp >= 0 ? "+" : ""}${vmcSpreadPp}pp${result.vmc_dislocation_active ? " [TWIN DISLOCATION]" : ""}`;
  const xlbStr = xlbVsSpyPp == null ? "—"
    : xlbVsSpyPp > 1 ? `materials bid active (+${xlbVsSpyPp}pp)`
    : xlbVsSpyPp < -1 ? `materials lagging (${xlbVsSpyPp}pp)`
    : "inline";
  console.log(`  [ALPACA-MLM] ✓ MLM 30d=${mlmRet30 != null ? (mlmRet30 >= 0 ? "+" : "") + mlmRet30 + "%" : "—"} | cohort avg=${cohortAvg != null ? (cohortAvg >= 0 ? "+" : "") + cohortAvg + "%" : "—"} (weighted, ${cohortCount}/3) | rotation Δ=${rotationPp != null ? (rotationPp >= 0 ? "+" : "") + rotationPp + "pp" : "—"}${activeStr} | vs VMC: ${twinStr} | XLB-SPY 30d: ${xlbStr}`);
  return result;
}

// ─── UBER AV-SUPPLY REGIME + DELIVERY HERO STATE (v4.19) ────────────────────
// Human-maintained. No API publishes either value; review on announcements.
//
// UBER_AV_SUPPLY_REGIME_STATE — one of:
//   "partners_adding_uber_supply"      -> engine regime "aggregating"       (25/40/35)
//   "leader_exiting_tail_aggregating"  -> engine regime "contested"         (20/35/45)
//   "pending_unknown"                  -> engine regime "contested"         (20/35/45)
//   "second_tier1_exiting"             -> engine regime "disintermediating" (15/30/55)
//   "exclusive_pipeline_slipping"      -> engine regime "disintermediating" (15/30/55)
// "Tier-1" = an operator running fully driverless, open-to-public service at
// scale (today: Waymo; Tesla partially; Zoox in Las Vegas; Baidu / WeRide /
// Pony.ai outside the US).
//
// CALIBRATION: the current state maps to CONTESTED, NOT to disintermediating.
// Waymo was on Uber in only three of its 15 metros — Phoenix (ended mid-2026),
// Austin and Atlanta (own app from January 2028; the current fleet stays on
// Uber through at least May 2028). The leader going direct was already the base
// case and is in the price, while Zoox, WeRide, Baidu, Nuro/Lucid, Rivian,
// VW/MOIA, Motional and Avride are adding or contracting Uber supply. What
// flips the regime is a SECOND tier-1 operator withdrawing or declining Uber
// supply in a metro where it runs driverless at scale, or Rivian / Lucid-Nuro
// missing a disclosed autonomy milestone.
//
// Review triggers — edit the state AND bump the reviewed date: any tier-1
// own-app launch or partnership exit; a new tier-1 operator going live on Uber
// in a major US metro (candidate: Zoox Las Vegas — announced, not live as of
// 2026-10-25); a Rivian or Lucid/Nuro milestone date; each Uber earnings call
// (next: 2026-11-04).
const UBER_AV_SUPPLY_REGIME_STATE  = "leader_exiting_tail_aggregating";
const UBER_AV_SUPPLY_LAST_REVIEWED = "2026-10-27";
const UBER_AV_SUPPLY_STALE_DAYS    = 90;

// UBER_DH_OFFER_STATE — one of:
//   "acceptance_period" | "threshold_met" | "regulatory_review" | "closed" | "lapsed"
// Scored STANDALONE until "closed" (decision 2026-10-27). Offer: EUR 41.50 cash;
// acceptance period 2026-08-27 → 2026-11-05 24:00 Frankfurt; minimum 50% + 1
// share including Uber's ~24.77% held stake; settlement expected H2 2027 after
// merger-control clearances. Update when the acceptance result is published.
// v4.24 — RESULT PUBLISHED 2026-11-27: about 87.13% of Delivery Hero's share
// capital after the additional acceptance period ended 2026-11-24 — threshold
// met, clearances outstanding, completion expected H2 2027.
const UBER_DH_OFFER_STATE    = "regulatory_review";
const UBER_DH_ACCEPTANCE_END = "2026-11-05";

// The Q3 2026 print removes Q3 2025 — and its $4.9B tax valuation-allowance
// release — from the trailing window. It is also the one print date the shock
// screen below excludes. Nothing to maintain after it passes: tax_release_in_ttm
// goes FALSE for good.
const UBER_Q3_2026_PRINT_DATE = "2026-11-04";

const UBER_AV_STATE_TO_REGIME = {
  partners_adding_uber_supply:     "aggregating",
  leader_exiting_tail_aggregating: "contested",
  pending_unknown:                 "contested",
  second_tier1_exiting:            "disintermediating",
  exclusive_pipeline_slipping:     "disintermediating",
};
const UBER_DH_STATES = ["acceptance_period", "threshold_met", "regulatory_review", "closed", "lapsed"];

function uberConfigRegime(now = new Date()) {
  const todayISO = now.toISOString().split("T")[0];
  const daysSince = d => Math.round(
    (new Date(todayISO + "T00:00:00Z") - new Date(d + "T00:00:00Z")) / 86400000
  );

  // A typo in a human-maintained constant would otherwise map silently to the
  // engine's CONTESTED fallback and look deliberate. Emit null and say so.
  let avState = UBER_AV_SUPPLY_REGIME_STATE;
  if (!Object.prototype.hasOwnProperty.call(UBER_AV_STATE_TO_REGIME, avState)) {
    console.log(`  [UBER-REGIME] ✗ INVALID CONFIG: UBER_AV_SUPPLY_REGIME_STATE = "${avState}" is not a recognized state — emitting null (engine falls back to CONTESTED). Fix the constant.`);
    avState = null;
  }
  const reviewedDaysAgo = daysSince(UBER_AV_SUPPLY_LAST_REVIEWED);
  if (reviewedDaysAgo > UBER_AV_SUPPLY_STALE_DAYS) {
    console.log(`  [UBER-REGIME] STALE CONFIG: AV supply state last reviewed ${UBER_AV_SUPPLY_LAST_REVIEWED} (${reviewedDaysAgo}d ago, limit ${UBER_AV_SUPPLY_STALE_DAYS}d).`);
    console.log(`  [UBER-REGIME]    UBER is scoring against an AV supply read nobody has checked in a quarter.`);
    console.log(`  [UBER-REGIME]    Review it and bump UBER_AV_SUPPLY_LAST_REVIEWED.`);
  }

  let dhState = UBER_DH_OFFER_STATE;
  if (!UBER_DH_STATES.includes(dhState)) {
    console.log(`  [UBER-DH] ✗ INVALID CONFIG: UBER_DH_OFFER_STATE = "${dhState}" is not a recognized state — emitting null. Fix the constant.`);
    dhState = null;
  }
  const daysPastAcceptance = daysSince(UBER_DH_ACCEPTANCE_END);
  if (dhState === "acceptance_period" && daysPastAcceptance > 0) {
    console.log(`  [UBER-DH] STALE CONFIG: the acceptance period ended ${UBER_DH_ACCEPTANCE_END} (${daysPastAcceptance}d ago) but UBER_DH_OFFER_STATE still reads "acceptance_period".`);
    console.log(`  [UBER-DH]    The result has been published — set threshold_met / regulatory_review / lapsed.`);
  }

  return {
    avState,
    regime: avState ? UBER_AV_STATE_TO_REGIME[avState] : "contested",
    reviewedDaysAgo,
    dhState,
    dhBasisScored: dhState === "closed" ? "pro_forma_dh" : "standalone",
    taxReleaseInTtm: todayISO <= UBER_Q3_2026_PRINT_DATE,
    daysToQ3Print: -daysSince(UBER_Q3_2026_PRINT_DATE),
  };
}

// ─── STAGE 3k: UBER MARKETPLACE-COHORT HISTORICAL RETURNS (v4.19) ───────────
// Pulls daily closes for UBER, DASH, LYFT, GRAB, XLY, SPY and computes:
//   • peer_rotation_pp   = UBER 30d − WEIGHTED cohort 30d (DASH .50 / LYFT .25
//     / GRAB .25). <-6pp WITHOUT an Uber operating print behind it = buy setup.
//   • dash_spread_30d_pp = UBER 30d − DASH 30d, carried SEPARATELY. DASH is the
//     heaviest-weighted peer, not a twin, so no dislocation flag rides on it.
//   • xly_vs_spy_30d_pp  = consumer factor bid (active >+1pp | neutral ±1pp |
//     absent <-1pp)
//   • AV-headline-shock PRICE SCREEN — worst single-session return in the last
//     5 sessions, SPY's return on that same session (aligned by DATE, not index),
//     and a candidate flag (≤ -4%, not on a known Uber print date). The screen
//     only establishes that the price event happened; whether it was an
//     AV-supply headline is attributed downstream by the LLM.
// Threshold note: -6pp sits between MLM's -5 (beta 1.11) and RDDT's -8 (beta
// 1.94), matching UBER's beta of 1.26.
// ★ WEIGHTED average, renormalized over available peers — same as MLM.
const UBER_PEER_WEIGHTS          = { DASH: 0.50, LYFT: 0.25, GRAB: 0.25 };
const UBER_SHOCK_MOVE_PCT        = -4;
const UBER_SHOCK_WINDOW_SESSIONS = 5;

function uberWeightedCohort(vals) {
  const avail = Object.keys(UBER_PEER_WEIGHTS).filter(
    k => vals[k] != null && Number.isFinite(vals[k])
  );
  if (avail.length === 0) return { avg: null, count: 0 };
  const wsum = avail.reduce((a, k) => a + UBER_PEER_WEIGHTS[k], 0);
  const acc = avail.reduce((a, k) => a + vals[k] * UBER_PEER_WEIGHTS[k], 0);
  return { avg: +(acc / wsum).toFixed(3), count: avail.length };
}

// Worst single-session return over the last `sessions` bars, plus SPY's return
// on the same calendar date. Pure function — kept separate so it can be tested.
function uberShockScreen(uberCloses, uberDates, spyCloses, spyDates, sessions = UBER_SHOCK_WINDOW_SESSIONS) {
  let worst = null, worstDate = null, spySameDay = null;
  if (uberCloses && uberDates && uberCloses.length > sessions) {
    for (let i = uberCloses.length - sessions; i < uberCloses.length; i++) {
      const prev = uberCloses[i - 1], cur = uberCloses[i];
      if (!prev || !cur) continue;
      const r = +(((cur - prev) / prev) * 100).toFixed(3);
      if (worst == null || r < worst) { worst = r; worstDate = uberDates[i] ?? null; }
    }
  }
  if (worstDate && spyCloses && spyDates) {
    const j = spyDates.indexOf(worstDate);
    if (j > 0 && spyCloses[j - 1] && spyCloses[j]) {
      spySameDay = +(((spyCloses[j] - spyCloses[j - 1]) / spyCloses[j - 1]) * 100).toFixed(3);
    }
  }
  const onKnownPrint = worstDate === UBER_Q3_2026_PRINT_DATE;
  return {
    worst_1d_return_5s_pct:    worst,
    worst_1d_date:             worstDate,
    spy_same_day_return_pct:   spySameDay,
    worst_1d_on_known_print:   onKnownPrint,
    av_shock_candidate_active: worst != null ? (worst <= UBER_SHOCK_MOVE_PCT && !onKnownPrint) : null,
  };
}

async function fetchUBERHistoricalReturns() {
  if (!ALPACA_KEY || !ALPACA_SECRET) {
    console.log("  [ALPACA-UBER] No keys — skipping UBER historical returns");
    return null;
  }

  console.log("  [ALPACA-UBER] Fetching UBER/DASH/LYFT/GRAB/XLY/SPY bars for marketplace-cohort rotation + consumer factor + AV-shock screen...");
  const symbols = ["UBER", "DASH", "LYFT", "GRAB", "XLY", "SPY"];
  const closes = {};
  const dates = {};
  const end = new Date().toISOString().split("T")[0];
  const start = new Date(Date.now() - 86400000 * 60).toISOString().split("T")[0];

  for (const sym of symbols) {
    try {
      const resp = await alpacaBarsFetch(
        `https://data.alpaca.markets/v2/stocks/${sym}/bars?timeframe=1Day&start=${start}&end=${end}&limit=60&adjustment=split&feed=sip`
      );
      if (!resp.ok) { console.log(`    ✗ ${sym}: Alpaca ${resp.status}`); continue; }
      const data = await resp.json();
      const bars = data.bars || [];
      if (bars.length < 31) { console.log(`    ✗ ${sym}: only ${bars.length} bars (need 31+)`); continue; }
      closes[sym] = bars.map(b => b.c);
      dates[sym] = bars.map(b => (b.t || "").slice(0, 10));
      console.log(`    ✓ ${sym}: ${bars.length} bars`);
    } catch (e) {
      console.log(`    ✗ ${sym}: ${e.message}`);
    }
    await sleep(500);
  }

  const retNDays = (arr, n) => {
    if (!arr || arr.length < n + 1) return null;
    const last = arr[arr.length - 1];
    const ago = arr[arr.length - 1 - n];
    if (!last || !ago) return null;
    return +(((last - ago) / ago) * 100).toFixed(3);
  };

  const uberRet30 = retNDays(closes.UBER, 30);
  const dashRet30 = retNDays(closes.DASH, 30);
  const lyftRet30 = retNDays(closes.LYFT, 30);
  const grabRet30 = retNDays(closes.GRAB, 30);
  const xlyRet30  = retNDays(closes.XLY,  30);
  const spyRet30  = retNDays(closes.SPY,  30);

  const { avg: cohortAvg, count: cohortCount } = uberWeightedCohort({
    DASH: dashRet30, LYFT: lyftRet30, GRAB: grabRet30,
  });

  const rotationPp = (uberRet30 != null && cohortAvg != null)
    ? +(uberRet30 - cohortAvg).toFixed(3)
    : null;

  const dashSpreadPp = (uberRet30 != null && dashRet30 != null)
    ? +(uberRet30 - dashRet30).toFixed(3)
    : null;

  const xlyVsSpyPp = (xlyRet30 != null && spyRet30 != null)
    ? +(xlyRet30 - spyRet30).toFixed(3)
    : null;

  const shock = uberShockScreen(closes.UBER, dates.UBER, closes.SPY, dates.SPY);

  const result = {
    uber_30d_return_pct:       uberRet30,
    dash_30d_return_pct:       dashRet30,
    lyft_30d_return_pct:       lyftRet30,
    grab_30d_return_pct:       grabRet30,
    cohort_avg_30d_return_pct: cohortAvg,
    cohort_weighting:          "DASH .50 / LYFT .25 / GRAB .25 (renormalized over available)",
    peer_rotation_pp:          rotationPp,
    peer_rotation_active:      rotationPp != null && rotationPp < -6,
    dash_spread_30d_pp:        dashSpreadPp,
    cohort_count:              cohortCount,
    xly_30d_return_pct:        xlyRet30,
    spy_30d_return_pct:        spyRet30,
    xly_vs_spy_30d_pp:         xlyVsSpyPp,
    ...shock,
  };

  const activeStr = result.peer_rotation_active ? " [ACTIVE — buy setup absent an Uber operating print]" : "";
  const dashStr = dashSpreadPp == null ? "—" : `${dashSpreadPp >= 0 ? "+" : ""}${dashSpreadPp}pp`;
  const xlyStr = xlyVsSpyPp == null ? "—"
    : xlyVsSpyPp > 1 ? `consumer bid active (+${xlyVsSpyPp}pp)`
    : xlyVsSpyPp < -1 ? `consumer lagging (${xlyVsSpyPp}pp)`
    : "inline";
  const shockStr = shock.worst_1d_return_5s_pct == null ? "—"
    : `worst 5s ${shock.worst_1d_return_5s_pct}% on ${shock.worst_1d_date} (SPY ${shock.spy_same_day_return_pct ?? "—"}%)${shock.av_shock_candidate_active ? " [SHOCK CANDIDATE — LLM to attribute]" : ""}${shock.worst_1d_on_known_print ? " [print day — excluded]" : ""}`;
  console.log(`  [ALPACA-UBER] ✓ UBER 30d=${uberRet30 != null ? (uberRet30 >= 0 ? "+" : "") + uberRet30 + "%" : "—"} | cohort avg=${cohortAvg != null ? (cohortAvg >= 0 ? "+" : "") + cohortAvg + "%" : "—"} (weighted, ${cohortCount}/3) | rotation Δ=${rotationPp != null ? (rotationPp >= 0 ? "+" : "") + rotationPp + "pp" : "—"}${activeStr} | vs DASH: ${dashStr} | XLY-SPY 30d: ${xlyStr} | ${shockStr}`);
  return result;
}

// ─── CVX OIL-PRICE REGIME + DECK NORMALIZATION INPUTS (v4.20) ───────────────
// Nothing here is human-maintained. The regime driver is FRED Brent; the
// reported-quarter window is computed from the date.
//
// Regime bands — identical to cvx-strategy.jsx v1 resolveOilRegime() and to the
// score-engine gate. Symmetric around Chevron's own $70 planning deck:
//   |deviation| ≤ 20%  ($56–$84)            → "anchored"     (25/40/35)
//   |deviation| ≤ 40%  ($42–$56 / $84–$98)  → "transitional" (20/35/45)
//   beyond ±40%        (<$42 / >$98)        → "dislocated"   (15/30/55)
// Missing Brent → "transitional" (the base triple) with driver_missing TRUE.
const CVX_DECK_BRENT              = 70;     // Chevron's planning price (Investor Day targets struck at $70)
const CVX_DECK_HENRY_HUB          = 3.50;   // v1 assumption — decision recorded 2026-10-27
const CVX_REGIME_ANCHORED_MAX     = 20;     // %
const CVX_REGIME_TRANSITIONAL_MAX = 40;     // %
const CVX_COMMODITY_STALE_DAYS    = 14;     // EIA daily spot lags ~1 week; >14d = flag
const CVX_REPORT_LAG_DAYS         = 31;     // a quarter counts as reported this many days after it ends
const CVX_MIN_OBS_PER_QUARTER     = 40;     // daily obs needed for a usable quarterly mean
const CVX_Q3_2026_PRINT_DATE      = "2026-10-30";  // excluded from the air-pocket screen
const CVX_HESS_CLOSE_DATE         = "2025-07-18";  // ~301M CVX shares issued

const cvxAddDaysISO = (iso, d) =>
  new Date(Date.parse(iso + "T00:00:00Z") + d * 86400000).toISOString().slice(0, 10);

function cvxOilRegime(brentSpot) {
  if (brentSpot == null || !(brentSpot > 0)) {
    return { oil_price_regime: "transitional", regime_direction: "none", deck_deviation_pct: null, driver_missing: true };
  }
  const dev = (brentSpot / CVX_DECK_BRENT - 1) * 100;
  const mag = Math.abs(dev);
  const key = mag <= CVX_REGIME_ANCHORED_MAX ? "anchored"
    : mag <= CVX_REGIME_TRANSITIONAL_MAX ? "transitional"
    : "dislocated";
  return {
    oil_price_regime:   key,
    regime_direction:   dev > 0 ? "high" : dev < 0 ? "low" : "none",
    deck_deviation_pct: +dev.toFixed(1),
    driver_missing:     false,
  };
}

// Calendar quarter-end dates strictly before the quarter containing todayISO,
// newest first.
function cvxQuarterEnds(todayISO, count) {
  const out = [];
  let y = +todayISO.slice(0, 4);
  let q = Math.floor((+todayISO.slice(5, 7) - 1) / 3);
  while (out.length < count) {
    q -= 1;
    if (q < 0) { q = 3; y -= 1; }
    const m = (q + 1) * 3;
    out.push(`${y}-${String(m).padStart(2, "0")}-${m === 3 || m === 12 ? 31 : 30}`);
  }
  return out;
}

const cvxQuarterStart = (qe) => `${qe.slice(0, 4)}-${String(+qe.slice(5, 7) - 2).padStart(2, "0")}-01`;

// Latest quarter whose results are treated as public: quarter end + 31 days.
// Chevron prints on the last business days of the following month (2026:
// Jan 30, May 1, Jul 31, Oct 30), so this switches on or one day after each
// print — immaterial for a four-quarter average, and it keeps the print-day
// run on the old window, matching Finnhub's lag behind the filing.
function cvxLastReportedQuarterEnd(todayISO) {
  for (const qe of cvxQuarterEnds(todayISO, 3)) {
    if (todayISO >= cvxAddDaysISO(qe, CVX_REPORT_LAG_DAYS)) return qe;
  }
  return null;
}

// The four reported quarters, oldest first.
function cvxTtmWindow(todayISO) {
  const last = cvxLastReportedQuarterEnd(todayISO);
  if (!last) return [];
  return cvxQuarterEnds(cvxAddDaysISO(last, 1), 4).reverse();
}

// Equal-weighted mean of quarterly means over the window. Pure — tested.
// obs: [{ date: "YYYY-MM-DD", value: number }] in any order.
function cvxTtmAverage(obs, window) {
  const quarters = window.map(qe => {
    const start = cvxQuarterStart(qe);
    const vals = obs.filter(o => o.date >= start && o.date <= qe).map(o => o.value);
    const avg = vals.length >= CVX_MIN_OBS_PER_QUARTER
      ? +(vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2)
      : null;
    return { quarter_end: qe, avg, n: vals.length };
  });
  const complete = quarters.length === 4 && quarters.every(q => q.avg != null);
  const ttm = complete ? +(quarters.reduce((a, q) => a + q.avg, 0) / 4).toFixed(2) : null;
  return { ttm_avg: ttm, complete, quarters };
}

// Share-count YoY is clean only when BOTH period ends follow the Hess close
// (Guardrail C). The current period end is the last reported quarter.
function cvxShareBaseClean(todayISO) {
  const last = cvxLastReportedQuarterEnd(todayISO);
  if (!last) return false;
  const prior = `${+last.slice(0, 4) - 1}${last.slice(4)}`;
  return prior > CVX_HESS_CLOSE_DATE && last > CVX_HESS_CLOSE_DATE;
}

// ─── STAGE 3l: CVX COMMODITY DECK (FRED Brent + Henry Hub history) ──────────
async function fetchCVXCommodityDeck(now = new Date()) {
  if (!FRED_KEY) {
    console.log("  [CVX-DECK] No FRED key — oil regime falls back to TRANSITIONAL (driver missing)");
    return null;
  }
  const todayISO = now.toISOString().split("T")[0];
  const start = cvxAddDaysISO(todayISO, -480);
  const window = cvxTtmWindow(todayISO);
  const out = {};

  for (const [key, seriesId] of [["brent", "DCOILBRENTEU"], ["henry_hub", "DHHNGSP"]]) {
    const data = await fetchJSON(
      `https://api.stlouisfed.org/fred/series/observations?series_id=${seriesId}&observation_start=${start}&api_key=${FRED_KEY}&file_type=json`,
      `FRED ${key} history`
    );
    const obs = (data?.observations || [])
      .filter(o => o.value && o.value !== ".")
      .map(o => ({ date: o.date, value: +parseFloat(o.value) }))
      .filter(o => Number.isFinite(o.value))
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const last = obs.length ? obs[obs.length - 1] : null;
    const ageDays = last
      ? Math.round((Date.parse(todayISO + "T00:00:00Z") - Date.parse(last.date + "T00:00:00Z")) / 86400000)
      : null;
    const ttm = cvxTtmAverage(obs, window);
    out[key] = {
      series_id: seriesId,
      spot: last ? +last.value.toFixed(2) : null,
      spot_date: last ? last.date : null,
      spot_age_days: ageDays,
      stale: ageDays != null && ageDays > CVX_COMMODITY_STALE_DAYS,
      ttm_avg: ttm.ttm_avg,
      ttm_complete: ttm.complete,
      ttm_quarters: ttm.quarters,
    };
    const qStr = ttm.quarters.map(q => `${q.quarter_end.slice(0, 7)}=${q.avg ?? "—"}(${q.n})`).join(" ");
    console.log(`  [CVX-DECK] ${key}: spot ${out[key].spot ?? "—"} (${out[key].spot_date ?? "—"}, ${ageDays ?? "—"}d old${out[key].stale ? " — STALE" : ""}) | TTM ${ttm.ttm_avg ?? "—"}${ttm.complete ? "" : " [INCOMPLETE]"} | ${qStr}`);
    await sleep(200);
  }

  out.window = window;
  out.last_reported_quarter_end = window.length ? window[window.length - 1] : null;
  if (out.brent?.spot == null) {
    console.log("  [CVX-DECK] ✗ No Brent reading — CVX regime falls back to TRANSITIONAL (base 20/35/45) with driver_missing TRUE");
  }
  return out;
}

// ─── STAGE 3m: CVX TWIN / REFERENCE HISTORICAL RETURNS (v4.20) ──────────────
// Pulls daily closes for CVX, XOM, SHEL, TTE, XLE, SPY and computes:
//   • xom_spread_30d_pp = CVX 30d − XOM 30d. XOM is the TWIN: same commodity,
//     same calendar, same US listing — so the spread is close to oil-neutral.
//     < -4pp with no Chevron-specific event = the signature tactical setup.
//   • european_avg_30d_return_pct (SHEL/TTE simple mean) — reference only.
//   • xle_vs_spy_30d_pp = energy sector factor bid (±2pp bands).
//   • GEOPOLITICAL AIR-POCKET PRICE SCREEN — largest single-session move in
//     EITHER direction over the last 5 sessions, XLE's return on that same date
//     (aligned by DATE, not index), the idiosyncratic residual, and a candidate
//     flag at |move| ≥ 4% off the known print date. The screen establishes that
//     a price event happened; its classification is downstream LLM work.
const CVX_TWIN_DISLOCATION_PP    = -4;
const CVX_AIR_POCKET_MOVE_PCT    = 4;
const CVX_AIR_POCKET_SESSIONS    = 5;

// Pure — tested.
function cvxAirPocketScreen(cvxCloses, cvxDates, xleCloses, xleDates, sessions = CVX_AIR_POCKET_SESSIONS) {
  let move = null, moveDate = null, xleSameDay = null;
  if (cvxCloses && cvxDates && cvxCloses.length > sessions) {
    for (let i = cvxCloses.length - sessions; i < cvxCloses.length; i++) {
      const prev = cvxCloses[i - 1], cur = cvxCloses[i];
      if (!prev || !cur) continue;
      const r = +(((cur - prev) / prev) * 100).toFixed(3);
      if (move == null || Math.abs(r) > Math.abs(move)) { move = r; moveDate = cvxDates[i] ?? null; }
    }
  }
  if (moveDate && xleCloses && xleDates) {
    const j = xleDates.indexOf(moveDate);
    if (j > 0 && xleCloses[j - 1] && xleCloses[j]) {
      xleSameDay = +(((xleCloses[j] - xleCloses[j - 1]) / xleCloses[j - 1]) * 100).toFixed(3);
    }
  }
  const onKnownPrint = moveDate === CVX_Q3_2026_PRINT_DATE;
  return {
    largest_1d_move_5s_pct:     move,
    largest_1d_date:            moveDate,
    largest_1d_direction:       move == null ? null : move < 0 ? "down" : "up",
    xle_same_day_return_pct:    xleSameDay,
    idiosyncratic_pp:           move != null && xleSameDay != null ? +(move - xleSameDay).toFixed(3) : null,
    largest_1d_on_known_print:  onKnownPrint,
    air_pocket_candidate_active: move != null ? (Math.abs(move) >= CVX_AIR_POCKET_MOVE_PCT && !onKnownPrint) : null,
  };
}

async function fetchCVXHistoricalReturns() {
  if (!ALPACA_KEY || !ALPACA_SECRET) {
    console.log("  [ALPACA-CVX] No keys — skipping CVX historical returns");
    return null;
  }

  console.log("  [ALPACA-CVX] Fetching CVX/XOM/SHEL/TTE/XLE/SPY bars for twin spread + energy factor + air-pocket screen...");
  const symbols = ["CVX", "XOM", "SHEL", "TTE", "XLE", "SPY"];
  const closes = {};
  const dates = {};
  const end = new Date().toISOString().split("T")[0];
  const start = new Date(Date.now() - 86400000 * 60).toISOString().split("T")[0];

  for (const sym of symbols) {
    try {
      const resp = await alpacaBarsFetch(
        `https://data.alpaca.markets/v2/stocks/${sym}/bars?timeframe=1Day&start=${start}&end=${end}&limit=60&adjustment=split&feed=sip`
      );
      if (!resp.ok) { console.log(`    ✗ ${sym}: Alpaca ${resp.status}`); continue; }
      const data = await resp.json();
      const bars = data.bars || [];
      if (bars.length < 31) { console.log(`    ✗ ${sym}: only ${bars.length} bars (need 31+)`); continue; }
      closes[sym] = bars.map(b => b.c);
      dates[sym] = bars.map(b => (b.t || "").slice(0, 10));
      console.log(`    ✓ ${sym}: ${bars.length} bars`);
    } catch (e) {
      console.log(`    ✗ ${sym}: ${e.message}`);
    }
    await sleep(500);
  }

  const retNDays = (arr, n) => {
    if (!arr || arr.length < n + 1) return null;
    const last = arr[arr.length - 1];
    const ago = arr[arr.length - 1 - n];
    if (!last || !ago) return null;
    return +(((last - ago) / ago) * 100).toFixed(3);
  };

  const cvxRet30  = retNDays(closes.CVX,  30);
  const xomRet30  = retNDays(closes.XOM,  30);
  const shelRet30 = retNDays(closes.SHEL, 30);
  const tteRet30  = retNDays(closes.TTE,  30);
  const xleRet30  = retNDays(closes.XLE,  30);
  const spyRet30  = retNDays(closes.SPY,  30);

  const xomSpreadPp = (cvxRet30 != null && xomRet30 != null)
    ? +(cvxRet30 - xomRet30).toFixed(3)
    : null;

  const euVals = [shelRet30, tteRet30].filter(v => v != null);
  const euAvg = euVals.length ? +(euVals.reduce((a, b) => a + b, 0) / euVals.length).toFixed(3) : null;

  const xleVsSpyPp = (xleRet30 != null && spyRet30 != null)
    ? +(xleRet30 - spyRet30).toFixed(3)
    : null;

  const pocket = cvxAirPocketScreen(closes.CVX, dates.CVX, closes.XLE, dates.XLE);

  const result = {
    cvx_30d_return_pct:          cvxRet30,
    xom_30d_return_pct:          xomRet30,
    shel_30d_return_pct:         shelRet30,
    tte_30d_return_pct:          tteRet30,
    xom_spread_30d_pp:           xomSpreadPp,
    twin_dislocation_active:     xomSpreadPp != null && xomSpreadPp < CVX_TWIN_DISLOCATION_PP,
    european_avg_30d_return_pct: euAvg,
    european_count:              euVals.length,
    xle_30d_return_pct:          xleRet30,
    spy_30d_return_pct:          spyRet30,
    xle_vs_spy_30d_pp:           xleVsSpyPp,
    energy_factor_bid:           xleVsSpyPp == null ? null : xleVsSpyPp > 2 ? "active" : xleVsSpyPp < -2 ? "absent" : "neutral",
    ...pocket,
  };

  const twinStr = xomSpreadPp == null ? "—"
    : `${xomSpreadPp >= 0 ? "+" : ""}${xomSpreadPp}pp${result.twin_dislocation_active ? " [TWIN DISLOCATION — buy setup absent a Chevron-specific event]" : ""}`;
  const xleStr = xleVsSpyPp == null ? "—" : `${xleVsSpyPp >= 0 ? "+" : ""}${xleVsSpyPp}pp (${result.energy_factor_bid})`;
  const pocketStr = pocket.largest_1d_move_5s_pct == null ? "—"
    : `largest 5s ${pocket.largest_1d_move_5s_pct}% on ${pocket.largest_1d_date} (XLE ${pocket.xle_same_day_return_pct ?? "—"}%)${pocket.air_pocket_candidate_active ? " [AIR-POCKET CANDIDATE — LLM to classify]" : ""}${pocket.largest_1d_on_known_print ? " [print day — excluded]" : ""}`;
  console.log(`  [ALPACA-CVX] ✓ CVX 30d=${cvxRet30 != null ? (cvxRet30 >= 0 ? "+" : "") + cvxRet30 + "%" : "—"} | vs XOM: ${twinStr} | Europe ref avg=${euAvg != null ? (euAvg >= 0 ? "+" : "") + euAvg + "%" : "—"} (${euVals.length}/2) | XLE-SPY 30d: ${xleStr} | ${pocketStr}`);
  return result;
}

// ─── NVDA AI-CAPEX CYCLE REGIME — PER-PRINT CONFIG (v4.21) ──────────────────
// Reviewed FOUR TIMES A YEAR, on known dates: the evening of each NVIDIA print.
// Both regime inputs are in the press release; no API publishes them. Update
// the four per-print numbers AND bump NVDA_GUIDE_AS_OF_PRINT to the print date
// AND set the next print / reaction dates. Until that edit lands, the run after
// the print emits the driver NULL (driver_stale TRUE) and the engine scores
// NVDA on the base triple — it does not keep scoring the old regime.
//
// Regime bands — identical to nvda-strategy.jsx v1 resolveCycleRegime() and to
// the score-engine gate:
//   guided_sequential_growth_pct > +10%  → "expansion"  (15/30/55)
//   0% ≤ … ≤ +10%                        → "moderation" (25/40/35)
//   < 0%                                  → "digestion"  (15/30/55)
// Missing or stale driver → null regime, driver_missing TRUE (base 20/35/45).
// v4.24: growth is measured on revenue PER WEEK. Set BOTH week counts at every
// print — 13 and 13 unless NVIDIA says a quarter "includes an additional
// week", in which case that side is 14 (and it becomes the 14 on the other
// side one print later).
const NVDA_LAST_REPORTED_QUARTER      = "Q3 FY27";
const NVDA_LAST_REPORTED_QUARTER_END  = "2026-10-25";
const NVDA_LAST_REPORTED_QUARTER_WEEKS = 13;     // v4.24 — weeks in the quarter just reported
const NVDA_LAST_REPORTED_REVENUE_BUSD = 115.84;  // press release 2026-11-17 ($115,844M)
const NVDA_PRIOR_GUIDE_MID_BUSD       = 108.0;   // the guide Q3 FY27 was measured against → beat +7.3%
const NVDA_NEXT_Q_GUIDE_MID_BUSD      = 130.0;   // Q4 FY27 guide, ±3% — a 14-WEEK quarter ("includes an additional week")
const NVDA_NEXT_Q_WEEKS               = 14;      // v4.24 — weeks in the guided quarter (Q4 FY27 ends 2027-01-31); 13 in a normal quarter
const NVDA_LAST_GROSS_MARGIN_PCT      = 74.9;    // Q3 FY27 non-GAAP (GAAP 74.8) — above the 74.0 it had guided
const NVDA_GROSS_MARGIN_GUIDE_PCT     = 71.5;    // Q4 FY27 guide 71.0–72.0, GAAP and non-GAAP — the second guide-down, below the 73 intact line
const NVDA_GUIDE_AS_OF_PRINT          = "2026-11-17";  // the print these numbers came from
const NVDA_NEXT_PRINT_DATE            = "2027-02-24";  // Q4 FY27 — ⚠ PLACEHOLDER: NOT announced by NVIDIA as of 2026-12-27 (see the v4.24 header). Replace when it is.
const NVDA_NEXT_PRINT_CONFIRMED       = false;         // v4.24 — set true once NVIDIA announces the date; the prompt line labels the date a placeholder until then
const NVDA_PRINT_REACTION_DATE        = "2027-02-25";  // first session after the placeholder print date — replace with it
const NVDA_BEAT_VS_GUIDE_AVG_PCT      = 8.0;     // running average beat over the 15-quarter streak
const NVDA_BEAT_INFLECTION_PCT        = 3.0;     // a beat under this (or a miss) = inflection flag
const NVDA_REGIME_EXPANSION_MIN_PCT   = 10;
const NVDA_REGIME_DIGESTION_MAX_PCT   = 0;
const NVDA_EARNINGS_WINDOW_DAYS       = 10;
const NVDA_GM_INTACT_PCT              = 73.0;    // ≥ intact · ≥ broken and < intact degraded · < broken broken
const NVDA_GM_BROKEN_PCT              = 70.0;

const nvdaAddDaysISO = (iso, d) =>
  new Date(Date.parse(iso + "T00:00:00Z") + d * 86400000).toISOString().slice(0, 10);
const nvdaDaysBetween = (aISO, bISO) =>
  Math.round((Date.parse(bISO + "T00:00:00Z") - Date.parse(aISO + "T00:00:00Z")) / 86400000);

// Pure — tested. Regime from the two per-print numbers; null on an invalid or
// stale config. "Stale" = the next print has happened (today > print date) and
// the guide still predates it.
function nvdaCycleRegime(todayISO, cfg = {}) {
  const last  = cfg.lastRevenue ?? NVDA_LAST_REPORTED_REVENUE_BUSD;
  const guide = cfg.nextGuide   ?? NVDA_NEXT_Q_GUIDE_MID_BUSD;
  const asOf  = cfg.asOfPrint   ?? NVDA_GUIDE_AS_OF_PRINT;
  const next  = cfg.nextPrint   ?? NVDA_NEXT_PRINT_DATE;
  // v4.24: weeks in each quarter — the comparison is revenue PER WEEK, so a
  // 14-week quarter on either side cannot fake an expansion or a digestion.
  const lastWeeks = cfg.lastWeeks ?? NVDA_LAST_REPORTED_QUARTER_WEEKS;
  const nextWeeks = cfg.nextWeeks ?? NVDA_NEXT_Q_WEEKS;
  const base = { guided_sequential_growth_pct: null, guided_sequential_growth_raw_pct: null, cycle_regime: null, regime_direction: "none", driver_missing: true, driver_stale: false, config_invalid: false };
  if (!(last > 0) || !(guide > 0) || !(lastWeeks > 0) || !(nextWeeks > 0)) return { ...base, config_invalid: true };
  if (todayISO > next && asOf < next) return { ...base, driver_stale: true };
  // (guide / last) × (lastWeeks / nextWeeks): with equal week counts the factor is exactly 1, so the result is v4.23's bit for bit.
  const g = +(((guide / last) * (lastWeeks / nextWeeks) - 1) * 100).toFixed(1);
  const raw = +((guide / last - 1) * 100).toFixed(1);   // unadjusted — reported beside the driver, never banded
  const key = g > NVDA_REGIME_EXPANSION_MIN_PCT ? "expansion"
    : g < NVDA_REGIME_DIGESTION_MAX_PCT ? "digestion"
    : "moderation";
  return {
    guided_sequential_growth_pct: g,
    guided_sequential_growth_raw_pct: raw,
    cycle_regime:     key,
    regime_direction: key === "expansion" ? "high" : key === "digestion" ? "low" : "none",
    driver_missing:   false,
    driver_stale:     false,
    config_invalid:   false,
  };
}

// Pure — tested. Gross-margin canary bands.
function nvdaMarginCanary(gmPct) {
  if (gmPct == null || !Number.isFinite(gmPct)) return null;
  if (gmPct >= NVDA_GM_INTACT_PCT) return "intact";
  if (gmPct >= NVDA_GM_BROKEN_PCT) return "degraded";
  return "broken";
}

// ─── STAGE 3n: NVDA TWIN / REFERENCE HISTORICAL RETURNS (v4.21) ─────────────
// Pulls daily closes for NVDA, AVGO, AMD, TSM, SMH, SPY and computes:
//   • smh_spread_30d_pp = NVDA 30d − SMH 30d. SMH is the FACTOR (NVDA is its
//     largest weight, so the spread is "NVDA vs the rest of the AI trade").
//     < -5pp with no NVDA-specific event = the signature tactical setup.
//   • avgo/amd/tsm 30d — reference only (twin, merchant rival, foundry).
//   • smh_vs_spy_30d_pp = AI/semis factor bid (±3pp bands).
//   • AI-CAPEX AIR-POCKET PRICE SCREEN — largest single-session move in EITHER
//     direction over the last 5 sessions, SMH's return on that same date
//     (aligned by DATE, not index), the idiosyncratic residual, and a candidate
//     flag at |move| ≥ 4% off the known REACTION date. The screen establishes
//     that a price event happened; its classification is downstream LLM work.
const NVDA_AI_TRADE_DISLOCATION_PP = -5;
const NVDA_AIR_POCKET_MOVE_PCT     = 4;
const NVDA_AIR_POCKET_SESSIONS     = 5;

// Pure — tested.
function nvdaAirPocketScreen(nvdaCloses, nvdaDates, smhCloses, smhDates, sessions = NVDA_AIR_POCKET_SESSIONS) {
  let move = null, moveDate = null, smhSameDay = null;
  if (nvdaCloses && nvdaDates && nvdaCloses.length > sessions) {
    for (let i = nvdaCloses.length - sessions; i < nvdaCloses.length; i++) {
      const prev = nvdaCloses[i - 1], cur = nvdaCloses[i];
      if (!prev || !cur) continue;
      const r = +(((cur - prev) / prev) * 100).toFixed(3);
      if (move == null || Math.abs(r) > Math.abs(move)) { move = r; moveDate = nvdaDates[i] ?? null; }
    }
  }
  if (moveDate && smhCloses && smhDates) {
    const j = smhDates.indexOf(moveDate);
    if (j > 0 && smhCloses[j - 1] && smhCloses[j]) {
      smhSameDay = +(((smhCloses[j] - smhCloses[j - 1]) / smhCloses[j - 1]) * 100).toFixed(3);
    }
  }
  const onKnownPrint = moveDate === NVDA_PRINT_REACTION_DATE;
  return {
    largest_1d_move_5s_pct:      move,
    largest_1d_date:             moveDate,
    largest_1d_direction:        move == null ? null : move < 0 ? "down" : "up",
    smh_same_day_return_pct:     smhSameDay,
    idiosyncratic_pp:            move != null && smhSameDay != null ? +(move - smhSameDay).toFixed(3) : null,
    largest_1d_on_known_print:   onKnownPrint,
    air_pocket_candidate_active: move != null ? (Math.abs(move) >= NVDA_AIR_POCKET_MOVE_PCT && !onKnownPrint) : null,
  };
}

async function fetchNVDAHistoricalReturns() {
  if (!ALPACA_KEY || !ALPACA_SECRET) {
    console.log("  [ALPACA-NVDA] No keys — skipping NVDA historical returns");
    return null;
  }

  console.log("  [ALPACA-NVDA] Fetching NVDA/AVGO/AMD/TSM/SMH/SPY bars for factor spread + AI bid + air-pocket screen...");
  const symbols = ["NVDA", "AVGO", "AMD", "TSM", "SMH", "SPY"];
  const closes = {};
  const dates = {};
  const end = new Date().toISOString().split("T")[0];
  const start = new Date(Date.now() - 86400000 * 60).toISOString().split("T")[0];

  for (const sym of symbols) {
    try {
      const resp = await alpacaBarsFetch(
        `https://data.alpaca.markets/v2/stocks/${sym}/bars?timeframe=1Day&start=${start}&end=${end}&limit=60&adjustment=split&feed=sip`
      );
      if (!resp.ok) { console.log(`    ✗ ${sym}: Alpaca ${resp.status}`); continue; }
      const data = await resp.json();
      const bars = data.bars || [];
      if (bars.length < 31) { console.log(`    ✗ ${sym}: only ${bars.length} bars (need 31+)`); continue; }
      closes[sym] = bars.map(b => b.c);
      dates[sym] = bars.map(b => (b.t || "").slice(0, 10));
      console.log(`    ✓ ${sym}: ${bars.length} bars`);
    } catch (e) {
      console.log(`    ✗ ${sym}: ${e.message}`);
    }
    await sleep(500);
  }

  const retNDays = (arr, n) => {
    if (!arr || arr.length < n + 1) return null;
    const last = arr[arr.length - 1];
    const ago = arr[arr.length - 1 - n];
    if (!last || !ago) return null;
    return +(((last - ago) / ago) * 100).toFixed(3);
  };

  const nvdaRet30 = retNDays(closes.NVDA, 30);
  const avgoRet30 = retNDays(closes.AVGO, 30);
  const amdRet30  = retNDays(closes.AMD,  30);
  const tsmRet30  = retNDays(closes.TSM,  30);
  const smhRet30  = retNDays(closes.SMH,  30);
  const spyRet30  = retNDays(closes.SPY,  30);

  const smhSpreadPp = (nvdaRet30 != null && smhRet30 != null)
    ? +(nvdaRet30 - smhRet30).toFixed(3)
    : null;

  const smhVsSpyPp = (smhRet30 != null && spyRet30 != null)
    ? +(smhRet30 - spyRet30).toFixed(3)
    : null;

  const pocket = nvdaAirPocketScreen(closes.NVDA, dates.NVDA, closes.SMH, dates.SMH);

  const result = {
    nvda_30d_return_pct:         nvdaRet30,
    avgo_30d_return_pct:         avgoRet30,
    amd_30d_return_pct:          amdRet30,
    tsm_30d_return_pct:          tsmRet30,
    smh_30d_return_pct:          smhRet30,
    spy_30d_return_pct:          spyRet30,
    smh_spread_30d_pp:           smhSpreadPp,
    ai_trade_dislocation_active: smhSpreadPp != null && smhSpreadPp < NVDA_AI_TRADE_DISLOCATION_PP,
    smh_vs_spy_30d_pp:           smhVsSpyPp,
    ai_factor_bid:               smhVsSpyPp == null ? null : smhVsSpyPp > 3 ? "active" : smhVsSpyPp < -3 ? "absent" : "neutral",
    ...pocket,
  };

  const factorStr = smhSpreadPp == null ? "—"
    : `${smhSpreadPp >= 0 ? "+" : ""}${smhSpreadPp}pp${result.ai_trade_dislocation_active ? " [AI-TRADE DISLOCATION — buy setup absent an NVDA-specific event]" : ""}`;
  const bidStr = smhVsSpyPp == null ? "—" : `${smhVsSpyPp >= 0 ? "+" : ""}${smhVsSpyPp}pp (${result.ai_factor_bid})`;
  const pocketStr = pocket.largest_1d_move_5s_pct == null ? "—"
    : `largest 5s ${pocket.largest_1d_move_5s_pct}% on ${pocket.largest_1d_date} (SMH ${pocket.smh_same_day_return_pct ?? "—"}%)${pocket.air_pocket_candidate_active ? " [AIR-POCKET CANDIDATE — LLM to classify]" : ""}${pocket.largest_1d_on_known_print ? " [print reaction day — excluded]" : ""}`;
  console.log(`  [ALPACA-NVDA] ✓ NVDA 30d=${nvdaRet30 != null ? (nvdaRet30 >= 0 ? "+" : "") + nvdaRet30 + "%" : "—"} | vs SMH: ${factorStr} | AVGO ${avgoRet30 ?? "—"}% AMD ${amdRet30 ?? "—"}% TSM ${tsmRet30 ?? "—"}% (ref) | SMH-SPY 30d: ${bidStr} | ${pocketStr}`);
  return result;
}

// ─── STAGE 3o: NVDA CAPEX COVERAGE (Finnhub as-reported XBRL — big-four TTM OCF + capex) ──
// The model's flagship strategic lens, computed from SEC filings so that it is
// never an LLM guess. Finnhub's /stock/financials-reported returns each 10-Q
// and 10-K cash-flow statement as filed. 10-Q statements are YEAR-TO-DATE, so:
//   TTM = latest YTD + prior fiscal year (10-K) − prior-year same-period YTD
// which is exact and needs no fiscal-calendar special cases (MSFT ends in
// June; the other three in December). Discrete quarters for the YoY read are
// the YTD less the prior YTD within the same fiscal year.
const NVDA_BIG4 = [
  { key: "msft",  finnhub: "MSFT"  },
  { key: "googl", finnhub: "GOOGL" },
  { key: "amzn",  finnhub: "AMZN"  },
  { key: "meta",  finnhub: "META"  },
];
const NVDA_XBRL_OCF_CONCEPTS = [
  "NetCashProvidedByUsedInOperatingActivities",
  "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations",
];
const NVDA_XBRL_CAPEX_CONCEPTS = [
  "PaymentsToAcquirePropertyPlantAndEquipment",
  "PaymentsToAcquireProductiveAssets",
  "PaymentsForCapitalImprovements",
];
const NVDA_XBRL_CAPEX_LABEL_RE = /(purchases?|additions?|acquisition) of property[, ]+(plant )?(and|&) equipment/i;
const NVDA_COVERAGE_BANDS_BUSD = { ocf: [15, 400], capex: [5, 500] };   // per company — outside = treated as missing
const NVDA_COVERAGE_SELF_FUNDED = 1.2;
const NVDA_COVERAGE_STRETCHED   = 1.0;
const NVDA_PERIOD_TOLERANCE_D   = 10;    // fiscal period ends drift a few days year to year
const NVDA_FILINGS_LOOKBACK_D   = 800;   // enough for the prior 10-K and the prior-year 10-Q under any fiscal calendar

const nvdaNormConcept = c => String(c || "").replace(/^(us-gaap|ifrs-full)[_:]/i, "").toLowerCase();
const nvdaYearBack = iso => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y - 1, m - 1, d)).toISOString().slice(0, 10);
};
const nvdaMonthsBack = (iso, n) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 - n, d)).toISOString().slice(0, 10);
};
const nvdaNear = (aISO, bISO, tol = NVDA_PERIOD_TOLERANCE_D) => Math.abs(nvdaDaysBetween(aISO, bISO)) <= tol;

// Pure — tested. Extracts one cash-flow concept from every filing in a Finnhub
// financials-reported payload → [{ form, startDate, endDate, filedDate, value }]
// sorted by endDate. `kind` is "ocf" | "capex". Capex is returned as a positive
// outflow regardless of presentation sign.
function nvdaExtractCashFlowSeries(payload, kind) {
  const concepts = (kind === "ocf" ? NVDA_XBRL_OCF_CONCEPTS : NVDA_XBRL_CAPEX_CONCEPTS).map(c => c.toLowerCase());
  const out = [];
  for (const f of payload?.data || []) {
    const form = f?.form;
    if (form !== "10-Q" && form !== "10-K") continue;
    const cf = f?.report?.cf || [];
    let hit = null;
    for (const c of concepts) {
      hit = cf.find(r => nvdaNormConcept(r.concept) === c && Number.isFinite(+r.value));
      if (hit) break;
    }
    if (!hit && kind === "capex") {
      hit = cf.find(r => NVDA_XBRL_CAPEX_LABEL_RE.test(String(r.label || "")) && Number.isFinite(+r.value));
    }
    if (!hit) continue;
    const v = +hit.value;
    out.push({
      form,
      startDate: String(f.startDate || "").slice(0, 10),
      endDate:   String(f.endDate   || "").slice(0, 10),
      filedDate: String(f.filedDate || "").slice(0, 10),
      value:     kind === "capex" ? Math.abs(v) : v,
      concept:   hit.concept,
    });
  }
  return out
    .filter(e => e.startDate && e.endDate)
    .sort((a, b) => (a.endDate < b.endDate ? -1 : a.endDate > b.endDate ? 1 : 0));
}

// Pure — tested. TTM from year-to-date filings. Returns the components so the
// arithmetic can be re-run from the JSON.
function nvdaTtmFromYtd(entries) {
  if (!entries || entries.length === 0) return { ttm: null, basis: null, reason: "no_entries", L: null, F: null, P: null };
  const L = entries[entries.length - 1];
  if (L.form === "10-K") return { ttm: L.value, basis: "fiscal_year", reason: null, L, F: null, P: null };
  const P = entries.find(e => e.form === "10-Q"
    && nvdaNear(e.endDate, nvdaYearBack(L.endDate))
    && nvdaNear(e.startDate, nvdaYearBack(L.startDate)));
  const F = entries.find(e => e.form === "10-K"
    && e.endDate < L.startDate
    && nvdaDaysBetween(e.endDate, L.startDate) <= NVDA_PERIOD_TOLERANCE_D);
  if (!P || !F) return { ttm: null, basis: null, reason: !P ? "no_prior_year_same_period" : "no_prior_fiscal_year", L, F: F ?? null, P: P ?? null };
  return { ttm: L.value + F.value - P.value, basis: "ytd_plus_prior_fy_less_prior_ytd", reason: null, L, F, P };
}

// Pure — tested. Discrete value for the quarter ending at entry E: its YTD less
// the YTD of the entry three months earlier in the same fiscal year. A first-
// quarter filing (period ≤ ~4 months) is already discrete.
function nvdaDiscreteQuarter(entries, E) {
  if (!E) return null;
  const months = Math.round(nvdaDaysBetween(E.startDate, E.endDate) / 30.44);
  if (months <= 4) return E.value;
  const prev = entries.find(e => e.endDate < E.endDate
    && nvdaNear(e.startDate, E.startDate)
    && nvdaNear(e.endDate, nvdaMonthsBack(E.endDate, 3)));
  return prev ? E.value - prev.value : null;
}

const nvdaInBand = (v, [lo, hi]) => v != null && Number.isFinite(v) && v >= lo && v <= hi;

async function fetchNVDACapexCoverage(now = new Date()) {
  if (!FK) {
    console.log("  [NVDA-COVERAGE] No Finnhub key — capex coverage unavailable (partial; cycle gate fails closed in expansion)");
    return null;
  }
  const todayISO = now.toISOString().split("T")[0];
  const from = nvdaAddDaysISO(todayISO, -NVDA_FILINGS_LOOKBACK_D);
  const out = { companies: {}, basis: "xbrl_cash_flow_statement_capex_excl_finance_leases", as_of: todayISO };

  for (const co of NVDA_BIG4) {
    console.log(`  [NVDA-COVERAGE] ${co.finnhub}: as-reported financials...`);
    const payload = await fetchJSON(
      `https://finnhub.io/api/v1/stock/financials-reported?symbol=${co.finnhub}&freq=quarterly&from=${from}&to=${todayISO}&token=${FK}`,
      `FH financials-reported ${co.finnhub}`
    );
    const ocfSeries   = nvdaExtractCashFlowSeries(payload, "ocf");
    const capexSeries = nvdaExtractCashFlowSeries(payload, "capex");
    const ocf   = nvdaTtmFromYtd(ocfSeries);
    const capex = nvdaTtmFromYtd(capexSeries);
    const toB = v => (v == null ? null : +(v / 1e9).toFixed(1));
    let ocfB = toB(ocf.ttm), capexB = toB(capex.ttm);
    const issues = [];
    if (ocf.ttm == null)   issues.push(`OCF: ${ocf.reason}`);
    if (capex.ttm == null) issues.push(`capex: ${capex.reason}`);
    if (ocfB != null && !nvdaInBand(ocfB, NVDA_COVERAGE_BANDS_BUSD.ocf))       { issues.push(`OCF $${ocfB}B implausible — treated as missing`); ocfB = null; }
    if (capexB != null && !nvdaInBand(capexB, NVDA_COVERAGE_BANDS_BUSD.capex)) { issues.push(`capex $${capexB}B implausible — treated as missing`); capexB = null; }

    // Discrete latest quarter and its prior-year twin, for the YoY read.
    const latestQ      = nvdaDiscreteQuarter(capexSeries, capex.L);
    const priorYearQ   = capex.P ? nvdaDiscreteQuarter(capexSeries, capex.P) : null;
    const latestQB     = toB(latestQ), priorYearQB = toB(priorYearQ);

    out.companies[co.key] = {
      ocf_ttm_busd:          ocfB,
      capex_ttm_busd:        capexB,
      fcf_ttm_busd:          ocfB != null && capexB != null ? +(ocfB - capexB).toFixed(1) : null,
      latest_period_end:     capex.L?.endDate ?? ocf.L?.endDate ?? null,
      latest_filed:          capex.L?.filedDate ?? ocf.L?.filedDate ?? null,
      latest_form:           capex.L?.form ?? ocf.L?.form ?? null,
      ttm_basis:             capex.basis ?? ocf.basis ?? null,
      capex_latest_q_busd:   latestQB,
      capex_prior_year_q_busd: priorYearQB,
      capex_q_yoy_pct:       latestQB != null && priorYearQB > 0 ? +((latestQB / priorYearQB - 1) * 100).toFixed(1) : null,
      components: {
        ocf:   { L: ocf.L   ? { end: ocf.L.endDate,   value_busd: toB(ocf.L.value) }   : null, F: ocf.F   ? { end: ocf.F.endDate,   value_busd: toB(ocf.F.value) }   : null, P: ocf.P   ? { end: ocf.P.endDate,   value_busd: toB(ocf.P.value) }   : null },
        capex: { L: capex.L ? { end: capex.L.endDate, value_busd: toB(capex.L.value) } : null, F: capex.F ? { end: capex.F.endDate, value_busd: toB(capex.F.value) } : null, P: capex.P ? { end: capex.P.endDate, value_busd: toB(capex.P.value) } : null },
      },
      issues,
    };
    const c = out.companies[co.key];
    console.log(`  [NVDA-COVERAGE] ${issues.length ? "⚠" : "✓"} ${co.finnhub}: OCF TTM $${c.ocf_ttm_busd ?? "—"}B | capex TTM $${c.capex_ttm_busd ?? "—"}B | FCF $${c.fcf_ttm_busd ?? "—"}B | latest ${c.latest_form ?? "—"} to ${c.latest_period_end ?? "—"} (filed ${c.latest_filed ?? "—"}) | Q capex $${c.capex_latest_q_busd ?? "—"}B vs $${c.capex_prior_year_q_busd ?? "—"}B (${c.capex_q_yoy_pct != null ? (c.capex_q_yoy_pct >= 0 ? "+" : "") + c.capex_q_yoy_pct + "%" : "—"})${issues.length ? " | " + issues.join("; ") : ""}`);
    await sleep(1100);
  }

  // Aggregate — partial if ANY company is missing either leg.
  let ocfSum = 0, capexSum = 0, partial = false;
  const negatives = [];
  for (const co of NVDA_BIG4) {
    const c = out.companies[co.key];
    if (c.ocf_ttm_busd == null || c.capex_ttm_busd == null) { partial = true; continue; }
    ocfSum += c.ocf_ttm_busd; capexSum += c.capex_ttm_busd;
    if (c.fcf_ttm_busd < 0) negatives.push(co.finnhub);
  }
  out.capex_coverage_ratio = capexSum > 0 ? +(ocfSum / capexSum).toFixed(2) : null;
  out.coverage_partial     = partial || out.capex_coverage_ratio == null;
  out.coverage_zone        = out.capex_coverage_ratio == null ? null
    : out.capex_coverage_ratio >= NVDA_COVERAGE_SELF_FUNDED ? "self_funded"
    : out.capex_coverage_ratio >= NVDA_COVERAGE_STRETCHED ? "stretched"
    : "debt_funded";
  out.big4_ocf_ttm_busd    = capexSum > 0 ? +ocfSum.toFixed(1) : null;
  out.big4_capex_ttm_busd  = capexSum > 0 ? +capexSum.toFixed(1) : null;
  out.big4_fcf_ttm_busd    = capexSum > 0 ? +(ocfSum - capexSum).toFixed(1) : null;
  out.big4_fcf_negative_names = negatives.length ? negatives.join(", ") : (partial ? null : "none");

  // Latest-quarter capex YoY, aggregated only when all four quarter-ends align.
  const ends = NVDA_BIG4.map(co => out.companies[co.key].latest_period_end).filter(Boolean);
  const aligned = ends.length === 4 && ends.every(e => nvdaNear(e, ends[0]));
  let lq = 0, pq = 0, yoyOk = aligned;
  for (const co of NVDA_BIG4) {
    const c = out.companies[co.key];
    if (c.capex_latest_q_busd == null || c.capex_prior_year_q_busd == null) { yoyOk = false; break; }
    lq += c.capex_latest_q_busd; pq += c.capex_prior_year_q_busd;
  }
  out.big4_capex_latest_q_busd     = yoyOk ? +lq.toFixed(1) : null;
  out.big4_capex_prior_year_q_busd = yoyOk ? +pq.toFixed(1) : null;
  out.big4_capex_growth_yoy_pct    = yoyOk && pq > 0 ? +((lq / pq - 1) * 100).toFixed(1) : null;
  out.big4_quarter_ends_aligned    = aligned;

  const ratioStr = out.capex_coverage_ratio == null ? "—" : `${out.capex_coverage_ratio}x (${out.coverage_zone})`;
  console.log(`  [NVDA-COVERAGE] ${out.coverage_partial ? "⚠ PARTIAL" : "✓ FULL"}: big-4 OCF $${out.big4_ocf_ttm_busd ?? "—"}B / capex $${out.big4_capex_ttm_busd ?? "—"}B = coverage ${ratioStr} | FCF $${out.big4_fcf_ttm_busd ?? "—"}B (negative: ${out.big4_fcf_negative_names ?? "—"}) | Q capex YoY ${out.big4_capex_growth_yoy_pct != null ? (out.big4_capex_growth_yoy_pct >= 0 ? "+" : "") + out.big4_capex_growth_yoy_pct + "%" : "— (quarter-ends " + (aligned ? "aligned, a leg missing" : "not aligned") + ")"}`);
  if (out.coverage_partial) {
    console.log(`  [NVDA-COVERAGE]    A partial read OVERSTATES coverage if the missing name is a cash burner. The engine's cycle gate fails CLOSED on partial in expansion — NVDA strategic is bounded at neutral on the buy side until all four resolve.`);
  }
  return out;
}

// ─── JPM (v4.22) — CREDIT REGIME · PEER-MEDIAN DISLOCATION · TANGIBLE BOOK ──
// Three sources, three stages. Bands, thresholds and boundary handling are
// identical to jpm-strategy.jsx v1 (resolveCreditRegime, resolvePeerDislocation,
// resolveTbv) — change them there and here together, or not at all.
const JPM_PEERS                 = ["BAC", "WFC", "C", "GS", "MS"];   // the benchmark is their MEDIAN — there is no twin
const JPM_PEER_MIN_COUNT        = 3;      // fewer usable peers → the median is null, never a guess
const JPM_REGIME_BENIGN_MAX_BP  = 300;    // HY OAS < 300bp → benign (25/40/35)
const JPM_REGIME_STRESS_MIN_BP  = 450;    // > 450bp → stress (15/30/55) ...
const JPM_REGIME_VELOCITY_BP    = 100;    // ... or a widening of ≥ 100bp ...
const JPM_REGIME_VELOCITY_DAYS  = 90;     // ... over 90 calendar days
const JPM_OAS_STALE_DAYS        = 7;      // ICE BofA publishes T+1; older than a week = flagged
const JPM_OAS_ANCHOR_SLACK_DAYS = 7;      // the 90-day anchor must sit within a week of its target date
const JPM_RETURN_SESSIONS       = 30;     // "30d" is 30 SESSIONS, the convention of every block in this file
const JPM_YEAR_SESSIONS         = 252;
const JPM_SPREAD_MIN_OBS        = 126;    // half a year of rolling spreads, or no trailing mean / SD
const JPM_PEER_Z_SETUP          = -1.5;   // drift-adjusted spread in trailing SDs: ≤ −1.5 = setup
const JPM_PEER_Z_STRONG         = -2.0;   // ≤ −2.0 = high-conviction setup
const JPM_PEER_ADJ_FALLBACK_PP  = 5;      // no SD → drift-adjusted spread ≤ −5pp is INDICATIVE only
const JPM_BANK_FACTOR_PP        = 2.0;    // KBWB − SPY 30d: active > +2 | neutral ±2 | absent < −2
const JPM_BARS_LOOKBACK_DAYS    = 430;    // calendar days: 252 rolling observations + the 30-session window + slack
const JPM_TBV_STALE_DAYS        = 125;    // period end older than this = a print has been missed
const JPM_PTBV_BAND             = [0.3, 6.0];       // outside = treated as missing (a mis-parsed tag cannot pose as a multiple)
const JPM_SHARES_BAND           = [0.1e9, 12e9];    // period-end common shares, all six banks sit well inside

const jpmAddDaysISO = (iso, d) =>
  new Date(Date.parse(iso + "T00:00:00Z") + d * 86400000).toISOString().split("T")[0];
const jpmDaysBetween = (aISO, bISO) =>
  Math.round((Date.parse(bISO + "T00:00:00Z") - Date.parse(aISO + "T00:00:00Z")) / 86400000);
const jpmInBand = (v, [lo, hi]) => v != null && Number.isFinite(v) && v >= lo && v <= hi;
const jpmMedian = xs => {
  const a = [...xs].sort((p, q) => p - q);
  const n = a.length;
  if (!n) return null;
  return n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2;
};
// Median of the usable values, or null below the minimum count.
const jpmPeerMedian = vals => {
  const a = vals.filter(v => v != null && Number.isFinite(v));
  return a.length >= JPM_PEER_MIN_COUNT ? { value: +jpmMedian(a).toFixed(3), n: a.length } : { value: null, n: a.length };
};

// ─── STAGE 3p: JPM CREDIT REGIME (FRED — ICE BofA US High Yield OAS history) ─
// The composite-weight driver. Numeric and self-updating — no human-maintained
// constant. Level in basis points, the change over 90 CALENDAR days measured
// from the latest observation (the velocity leg: a normal level arrived at fast
// is stress), and the 5-observation change for the tactical read. FRED publishes
// the series in PERCENT; everything here is converted to bp.
function jpmCreditRegime(oasBp, change90dBp) {
  if (oasBp == null || !Number.isFinite(oasBp) || !(oasBp > 0)) {
    return { credit_regime: null, regime_trigger: null, driver_missing: true };
  }
  const byLevel = oasBp > JPM_REGIME_STRESS_MIN_BP;
  const byVelocity = change90dBp != null && Number.isFinite(change90dBp) && change90dBp >= JPM_REGIME_VELOCITY_BP;
  if (byLevel || byVelocity) {
    return { credit_regime: "stress", regime_trigger: byLevel && byVelocity ? "both" : byLevel ? "level" : "velocity", driver_missing: false };
  }
  return { credit_regime: oasBp < JPM_REGIME_BENIGN_MAX_BP ? "benign" : "normal", regime_trigger: null, driver_missing: false };
}

// obs: [{ date, value (percent) }] ascending. The 90-day anchor is the latest
// observation on or before (last date − 90d); if the series has a hole there
// wider than the slack, the velocity leg is reported missing rather than
// measured against the wrong date.
function jpmOasHistory(obs, todayISO) {
  const last = obs.length ? obs[obs.length - 1] : null;
  if (!last) return null;
  const bp = v => Math.round(v * 100);
  const target = jpmAddDaysISO(last.date, -JPM_REGIME_VELOCITY_DAYS);
  let anchor = null;
  for (const o of obs) { if (o.date <= target) anchor = o; else break; }
  if (anchor && jpmDaysBetween(anchor.date, target) > JPM_OAS_ANCHOR_SLACK_DAYS) anchor = null;
  const fiveBack = obs.length >= 6 ? obs[obs.length - 6] : null;
  const ageDays = jpmDaysBetween(last.date, todayISO);
  return {
    hy_oas_bp:            bp(last.value),
    hy_oas_date:          last.date,
    hy_oas_age_days:      ageDays,
    hy_oas_stale:         ageDays > JPM_OAS_STALE_DAYS,
    hy_oas_5d_change_bp:  fiveBack ? bp(last.value) - bp(fiveBack.value) : null,
    hy_oas_90d_ago_bp:    anchor ? bp(anchor.value) : null,
    hy_oas_90d_ago_date:  anchor ? anchor.date : null,
    hy_oas_90d_change_bp: anchor ? bp(last.value) - bp(anchor.value) : null,
  };
}

async function fetchJPMCreditRegime(now = new Date()) {
  if (!FRED_KEY) {
    console.log("  [JPM-CREDIT] No FRED key — credit regime falls back to the base triple (driver missing)");
    return null;
  }
  const todayISO = now.toISOString().split("T")[0];
  const start = jpmAddDaysISO(todayISO, -140);
  const data = await fetchJSON(
    `https://api.stlouisfed.org/fred/series/observations?series_id=BAMLH0A0HYM2&observation_start=${start}&api_key=${FRED_KEY}&file_type=json`,
    "FRED hy_oas history"
  );
  const obs = (data?.observations || [])
    .filter(o => o.value && o.value !== ".")
    .map(o => ({ date: o.date, value: +parseFloat(o.value) }))
    .filter(o => Number.isFinite(o.value))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const h = jpmOasHistory(obs, todayISO);
  if (!h) {
    console.log("  [JPM-CREDIT] ✗ No HY OAS history — the level falls back to the macro stage's reading; the 90-day velocity leg is missing");
    return null;
  }
  const chg = h.hy_oas_90d_change_bp;
  console.log(`  [JPM-CREDIT] ✓ HY OAS ${h.hy_oas_bp}bp (${h.hy_oas_date}, ${h.hy_oas_age_days}d old${h.hy_oas_stale ? " — STALE" : ""}) | 90d ago ${h.hy_oas_90d_ago_bp ?? "—"}bp (${h.hy_oas_90d_ago_date ?? "no anchor"}) → Δ ${chg != null ? (chg >= 0 ? "+" : "") + chg + "bp" : "—"} | 5d Δ ${h.hy_oas_5d_change_bp != null ? (h.hy_oas_5d_change_bp >= 0 ? "+" : "") + h.hy_oas_5d_change_bp + "bp" : "—"}`);
  return h;
}

// ─── STAGE 3q: JPM PEER-MEDIAN HISTORICAL RETURNS (v4.22) ───────────────────
// A NEW pattern for this file: neither a twin (MA/V, MLM/VMC, CVX/XOM) nor a
// weighted cohort (MLM, UBER). No bank shares JPM's mix, so the benchmark is the
// MEDIAN of BAC / WFC / C / GS / MS — one peer's bad event cannot move it — and
// it needs 3 of the 5 or it is null.
//   • peer_spread_30d_pp = JPM 30d − peer-median 30d.
//   • ★ THE SPREAD DRIFTS. JPM has out-returned the group for years, so a raw
//     "lagging by Npp" rule is wrong on this name. The read is the spread less
//     its own trailing mean, in trailing standard deviations: a year of rolling
//     30-session spreads (date-aligned on JPM's calendar, the current
//     observation excluded from its own baseline) supplies both.
//     peer_spread_z ≤ −1.5 = setup, ≤ −2.0 = strong. The observations overlap,
//     so the SD is a scale for the level of the spread, not a significance test.
//   • Fewer than 126 rolling observations → no mean / SD. The drift is then
//     estimated as one-twelfth of the 1-year return spread and the read is
//     INDICATIVE only (drift-adjusted spread ≤ −5pp), labelled as such.
//   • kbwb_vs_spy_30d_pp = bank factor bid (±2pp bands).
// A sector-wide drawdown with no dislocation is beta, not a setup.
function jpmPeerStats(bars) {
  const r3 = v => (v == null || !Number.isFinite(v) ? null : +v.toFixed(3));
  const maps = {};
  for (const [sym, b] of Object.entries(bars || {})) {
    const m = new Map();
    (b?.dates || []).forEach((d, i) => m.set(d, b.closes[i]));
    maps[sym] = m;
  }
  const spine = bars?.JPM?.dates || [];
  const last = spine.length - 1;
  // Return over n sessions ending at spine index i, both closes read by DATE.
  const retAt = (sym, i, n) => {
    if (i < 0 || i - n < 0 || !maps[sym]) return null;
    const c1 = maps[sym].get(spine[i]);
    const c0 = maps[sym].get(spine[i - n]);
    return c1 > 0 && c0 > 0 ? (c1 / c0 - 1) * 100 : null;
  };

  const jpm30 = r3(retAt("JPM", last, JPM_RETURN_SESSIONS));
  const peers30 = {};
  for (const p of JPM_PEERS) peers30[p] = r3(retAt(p, last, JPM_RETURN_SESSIONS));
  const med30 = jpmPeerMedian(Object.values(peers30));
  const spreadPp = jpm30 != null && med30.value != null ? +(jpm30 - med30.value).toFixed(2) : null;

  // A year of rolling spreads, excluding the current observation.
  const history = [];
  for (let i = JPM_RETURN_SESSIONS; i < last; i++) {
    const j = retAt("JPM", i, JPM_RETURN_SESSIONS);
    if (j == null) continue;
    const ps = JPM_PEERS.map(p => retAt(p, i, JPM_RETURN_SESSIONS)).filter(v => v != null);
    if (ps.length < JPM_PEER_MIN_COUNT) continue;
    history.push(j - jpmMedian(ps));
  }
  const window = history.slice(-JPM_YEAR_SESSIONS);
  let meanPp = null, sdPp = null;
  if (window.length >= JPM_SPREAD_MIN_OBS) {
    const mean = window.reduce((s, v) => s + v, 0) / window.length;
    const variance = window.reduce((s, v) => s + (v - mean) ** 2, 0) / (window.length - 1);
    meanPp = +mean.toFixed(2);
    sdPp = +Math.sqrt(variance).toFixed(3);
  }

  const jpm1y = r3(retAt("JPM", last, JPM_YEAR_SESSIONS));
  const med1y = jpmPeerMedian(JPM_PEERS.map(p => r3(retAt(p, last, JPM_YEAR_SESSIONS))));

  let driftPp = meanPp, driftBasis = meanPp != null ? "trailing_mean" : null;
  if (driftPp == null && jpm1y != null && med1y.value != null) {
    driftPp = +((jpm1y - med1y.value) / 12).toFixed(2);
    driftBasis = "one_twelfth_of_1y_spread";
  }
  const adjPp = spreadPp != null && driftPp != null ? +(spreadPp - driftPp).toFixed(2) : null;
  const z = adjPp != null && sdPp != null && sdPp > 0 ? +(adjPp / sdPp).toFixed(2) : null;
  let active = false, strong = false, basis = null;
  if (z != null) {
    active = z <= JPM_PEER_Z_SETUP; strong = z <= JPM_PEER_Z_STRONG; basis = "z_score";
  } else if (adjPp != null) {
    active = adjPp <= -JPM_PEER_ADJ_FALLBACK_PP; basis = "drift_adjusted_fallback";
  }

  return {
    jpm_30d_return_pct:         jpm30,
    bac_30d_return_pct:         peers30.BAC,
    wfc_30d_return_pct:         peers30.WFC,
    c_30d_return_pct:           peers30.C,
    gs_30d_return_pct:          peers30.GS,
    ms_30d_return_pct:          peers30.MS,
    peer_median_30d_return_pct: med30.value,
    peers_available:            med30.n,
    peer_spread_30d_pp:         spreadPp,
    jpm_1y_return_pct:          jpm1y,
    peer_median_1y_return_pct:  med1y.value,
    peer_spread_mean_1y_pp:     meanPp,
    peer_spread_sd_1y_pp:       sdPp,
    peer_spread_obs:            window.length,
    peer_spread_drift_pp:       driftPp,
    peer_spread_drift_basis:    driftBasis,
    peer_spread_adj_pp:         adjPp,
    peer_spread_z:              z,
    peer_dislocation_basis:     basis,
    peer_dislocation_active:    active,
    peer_dislocation_strong:    strong,
  };
}

async function fetchJPMHistoricalReturns() {
  if (!ALPACA_KEY || !ALPACA_SECRET) {
    console.log("  [ALPACA-JPM] No keys — skipping JPM historical returns");
    return null;
  }

  console.log("  [ALPACA-JPM] Fetching JPM/BAC/WFC/C/GS/MS (1y) + KBWB/SPY bars for the peer-median dislocation + bank factor...");
  const end = new Date().toISOString().split("T")[0];
  const longStart  = new Date(Date.now() - 86400000 * JPM_BARS_LOOKBACK_DAYS).toISOString().split("T")[0];
  const shortStart = new Date(Date.now() - 86400000 * 60).toISOString().split("T")[0];
  const requests = [
    ...["JPM", ...JPM_PEERS].map(sym => ({ sym, start: longStart, limit: 1000 })),
    ...["KBWB", "SPY"].map(sym => ({ sym, start: shortStart, limit: 60 })),
  ];
  const bars = {};

  for (const { sym, start, limit } of requests) {
    try {
      const resp = await alpacaBarsFetch(
        `https://data.alpaca.markets/v2/stocks/${sym}/bars?timeframe=1Day&start=${start}&end=${end}&limit=${limit}&adjustment=split&feed=sip`
      );
      if (!resp.ok) { console.log(`    ✗ ${sym}: Alpaca ${resp.status}`); continue; }
      const data = await resp.json();
      const rows = data.bars || [];
      if (rows.length < 31) { console.log(`    ✗ ${sym}: only ${rows.length} bars (need 31+)`); continue; }
      bars[sym] = { dates: rows.map(b => (b.t || "").slice(0, 10)), closes: rows.map(b => b.c) };
      console.log(`    ✓ ${sym}: ${rows.length} bars`);
    } catch (e) {
      console.log(`    ✗ ${sym}: ${e.message}`);
    }
    await sleep(500);
  }

  const retNDays = (arr, n) => {
    if (!arr || arr.length < n + 1) return null;
    const last = arr[arr.length - 1];
    const ago = arr[arr.length - 1 - n];
    if (!last || !ago) return null;
    return +(((last - ago) / ago) * 100).toFixed(3);
  };

  const stats = jpmPeerStats(bars);
  const kbwbRet30 = retNDays(bars.KBWB?.closes, 30);
  const spyRet30  = retNDays(bars.SPY?.closes, 30);
  const kbwbVsSpyPp = (kbwbRet30 != null && spyRet30 != null) ? +(kbwbRet30 - spyRet30).toFixed(3) : null;

  const result = {
    ...stats,
    kbwb_30d_return_pct: kbwbRet30,
    spy_30d_return_pct:  spyRet30,
    kbwb_vs_spy_30d_pp:  kbwbVsSpyPp,
    bank_factor_bid:     kbwbVsSpyPp == null ? null : kbwbVsSpyPp > JPM_BANK_FACTOR_PP ? "active" : kbwbVsSpyPp < -JPM_BANK_FACTOR_PP ? "absent" : "neutral",
  };

  const sp = stats.peer_spread_30d_pp;
  const spreadStr = sp == null ? `— (${stats.peers_available}/5 peers)`
    : `${sp >= 0 ? "+" : ""}${sp}pp vs ${stats.peers_available}-peer median ${stats.peer_median_30d_return_pct}%`;
  const zStr = stats.peer_spread_z != null
    ? `z ${stats.peer_spread_z} (mean ${stats.peer_spread_mean_1y_pp}pp, SD ${stats.peer_spread_sd_1y_pp}pp, ${stats.peer_spread_obs} obs)${stats.peer_dislocation_strong ? " [STRONG DISLOCATION]" : stats.peer_dislocation_active ? " [DISLOCATION — setup absent a JPM-specific event]" : ""}`
    : stats.peer_spread_adj_pp != null
      ? `no SD (${stats.peer_spread_obs} obs) — drift-adjusted ${stats.peer_spread_adj_pp}pp on ${stats.peer_spread_drift_basis}${stats.peer_dislocation_active ? " [INDICATIVE dislocation]" : ""}`
      : "—";
  const bidStr = kbwbVsSpyPp == null ? "—" : `${kbwbVsSpyPp >= 0 ? "+" : ""}${kbwbVsSpyPp}pp (${result.bank_factor_bid})`;
  console.log(`  [ALPACA-JPM] ✓ JPM 30d=${stats.jpm_30d_return_pct != null ? (stats.jpm_30d_return_pct >= 0 ? "+" : "") + stats.jpm_30d_return_pct + "%" : "—"} | spread: ${spreadStr} | ${zStr} | KBWB−SPY: ${bidStr}`);
  return result;
}

// ─── STAGE 3r: TANGIBLE BOOK (SEC EDGAR XBRL company facts — JPM + 5 peers) ──
// The denominator the whole JPM model rests on, computed from the filings so
// that it is never an LLM guess (an LLM-sourced tangible book fails the return
// gate closed every day). One call per bank to data.sec.gov's companyfacts API:
//   tangible common equity = stockholders' equity − preferred stock − goodwill
//                            − other intangibles          (period-end, as tagged)
//   per share              = ÷ period-end common shares
// ★ ANCHOR RECONCILIATION. Each bank's own tangible book per share differs from
//   that arithmetic by a definitional item XBRL does not carry — JPM, BAC and
//   WFC add back deferred tax liabilities on goodwill and intangibles; GS
//   divides by basic shares including RSUs; C's tagged intangibles include
//   MSRs. So the arithmetic is run at the ANCHOR period (2026-09-30) and
//   compared with the figure each bank reported for it:
//     residual = reported per share × shares − tagged tangible common equity
//   |residual| within tolerance of tangible common equity (JPM 2%, peers 6% —
//   GS's share basis alone is ~4–5%) → RECONCILED, source "pipeline_edgar".
//   The residual is then carried in DOLLARS to the latest filed period, using
//   the SAME tags the anchor used — so the output equals the reported figure at
//   the anchor and rolls forward on filed components afterwards, on each bank's
//   own definition. Outside tolerance → "pipeline_edgar_unreconciled", the
//   reconciled per-share value is NULL (the raw arithmetic is kept for the
//   record), JPM's buy side fails closed downstream and a peer drops out of
//   the median. A wrong tag, a wrong CIK or a missed preferred line all land
//   here: none of them survives a 2–6% check.
//   The anchors validate the METHOD and need no per-print upkeep; the latest
//   period comes from EDGAR. Other intangibles are the one optional component:
//   small at every bank, and if untagged at the anchor they are absorbed by the
//   residual (and left out at the latest period too, for consistency).
// ★ SEC FAIR ACCESS. data.sec.gov refuses undeclared automated tools with 403.
//   The agent string comes from the RLD_USER_AGENT repository secret — the one
//   risk-language-diff.mjs has used since its v1.5 — which daily-signal.yml
//   must pass to this step. Without it every bank logs a 403, the block is
//   emitted null and JPM's strategic buy side stays closed. Six calls a run,
//   500ms apart, one retry on 429 / 5xx.
const JPM_SEC_USER_AGENT     = process.env.RLD_USER_AGENT || "drnick69-portfolio-signals research bot (https://github.com/drnick69/portfolio-signals)";
const JPM_SEC_UA_HAS_CONTACT = /\S+@\S+\.\S+/.test(JPM_SEC_USER_AGENT);
const JPM_SEC_FORMS          = new Set(["10-Q", "10-K", "10-Q/A", "10-K/A"]);
const JPM_TBV_ANCHOR_PERIOD_END = "2026-09-30";
// anchorTbvps = tangible book value per share as REPORTED by each bank for the
// anchor period (Q3 2026 releases). nameRe guards the CIK: the payload's
// entityName must match or the bank is dropped.
const JPM_BANKS = [
  { symbol: "JPM", cik: 19617,  nameRe: /jpmorgan chase/i,  anchorTbvps: 112.64, tolerancePct: 2 },
  { symbol: "BAC", cik: 70858,  nameRe: /bank of america/i, anchorTbvps: 29.14,  tolerancePct: 6 },
  { symbol: "WFC", cik: 72971,  nameRe: /wells fargo/i,     anchorTbvps: 44.46,  tolerancePct: 6 },
  { symbol: "C",   cik: 831001, nameRe: /citigroup/i,       anchorTbvps: 101.59, tolerancePct: 6 },
  { symbol: "GS",  cik: 886982, nameRe: /goldman sachs/i,   anchorTbvps: 372.64, tolerancePct: 6 },
  { symbol: "MS",  cik: 895421, nameRe: /morgan stanley/i,  anchorTbvps: 53.96,  tolerancePct: 6 },
];
// Candidate tags, in order of preference, as [taxonomy, tag].
const JPM_XBRL = {
  equity:         [["us-gaap", "StockholdersEquity"]],
  preferred:      [["us-gaap", "PreferredStockValue"], ["us-gaap", "PreferredStockValueOutstanding"], ["us-gaap", "PreferredStockIncludingAdditionalPaidInCapitalNetOfDiscount"]],
  goodwill:       [["us-gaap", "Goodwill"]],
  intangibles:    [["us-gaap", "IntangibleAssetsNetExcludingGoodwill"], ["us-gaap", "OtherIntangibleAssetsNet"], ["us-gaap", "FiniteLivedIntangibleAssetsNet"]],
  shares:         [["us-gaap", "CommonStockSharesOutstanding"]],
  sharesIssued:   [["us-gaap", "CommonStockSharesIssued"]],
  sharesTreasury: [["us-gaap", "TreasuryStockCommonShares"], ["us-gaap", "TreasuryStockShares"]],
  sharesCover:    [["dei", "EntityCommonStockSharesOutstanding"]],
};
const JPM_XBRL_DISCOVER_RE = /Intangible|Goodwill|PreferredStock|StockholdersEquity|SharesOutstanding|SharesIssued|TreasuryStock.*Shares/;

async function jpmSecFetchJSON(url, label) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    let retryable = true;
    try {
      const resp = await fetch(url, { headers: { "User-Agent": JPM_SEC_USER_AGENT, "Accept-Encoding": "gzip, deflate" } });
      if (resp.ok) return await resp.json();
      retryable = resp.status === 429 || resp.status >= 500;
      console.error(`    [${label}] ${resp.status} ${resp.statusText}${retryable && attempt === 1 ? " — retrying once" : ""}`);
    } catch (e) {
      console.error(`    [${label}] ${e.message}${attempt === 1 ? " — retrying once" : ""}`);
    }
    if (!retryable) return null;
    if (attempt === 1) await sleep(2000);
  }
  return null;
}

// The instant fact for one of the candidate tags at an exact period end, from a
// 10-Q / 10-K; when several filings carry it, the most recently filed wins.
function jpmXbrlFact(payload, candidates, unit, periodEnd) {
  for (const [tax, tag] of candidates) {
    const arr = payload?.facts?.[tax]?.[tag]?.units?.[unit];
    if (!Array.isArray(arr)) continue;
    const hits = arr.filter(f => f && f.end === periodEnd && !f.start && JPM_SEC_FORMS.has(f.form) && Number.isFinite(f.val));
    if (!hits.length) continue;
    hits.sort((a, b) => (a.filed < b.filed ? 1 : a.filed > b.filed ? -1 : 0));
    return { val: hits[0].val, pair: [tax, tag], tag: `${tax}:${tag}`, filed: hits[0].filed || null, form: hits[0].form };
  }
  return null;
}

// Period-end common shares. Preference: the tagged outstanding count; issued
// less treasury; the cover-page count (dated a few weeks after the period end —
// the nearest dated within 70 days). `basis` pins one method, so the latest
// period is always counted the way the anchor was.
function jpmSharesAt(payload, periodEnd, basis = null) {
  const methods = {
    outstanding: () => {
      const f = jpmXbrlFact(payload, JPM_XBRL.shares, "shares", periodEnd);
      return f ? { val: f.val, basis: "outstanding", tag: f.tag } : null;
    },
    issued_less_treasury: () => {
      const i = jpmXbrlFact(payload, JPM_XBRL.sharesIssued, "shares", periodEnd);
      const t = jpmXbrlFact(payload, JPM_XBRL.sharesTreasury, "shares", periodEnd);
      return i && t && i.val > t.val ? { val: i.val - t.val, basis: "issued_less_treasury", tag: `${i.tag} − ${t.tag}` } : null;
    },
    cover_page: () => {
      const [tax, tag] = JPM_XBRL.sharesCover[0];
      const limit = jpmAddDaysISO(periodEnd, 70);
      const hits = (payload?.facts?.[tax]?.[tag]?.units?.shares || [])
        .filter(f => f && f.end > periodEnd && f.end <= limit && JPM_SEC_FORMS.has(f.form) && Number.isFinite(f.val))
        .sort((a, b) => (a.end < b.end ? -1 : a.end > b.end ? 1 : 0));
      return hits.length ? { val: hits[0].val, basis: "cover_page", tag: `${tax}:${tag} @${hits[0].end}` } : null;
    },
  };
  if (basis) return methods[basis] ? methods[basis]() : null;
  return methods.outstanding() || methods.issued_less_treasury() || methods.cover_page();
}

// Tagged tangible common equity at one period end. With no recipe the tags are
// discovered from the candidate lists; with a recipe (the anchor's) every
// component must come from the same tag, or it is reported missing.
function jpmTceAt(payload, periodEnd, recipe = null) {
  const pick = key => jpmXbrlFact(payload, recipe ? (recipe[key] ? [recipe[key]] : []) : JPM_XBRL[key], "USD", periodEnd);
  const equity = pick("equity"), preferred = pick("preferred"), goodwill = pick("goodwill"), intangibles = pick("intangibles");
  const shares = jpmSharesAt(payload, periodEnd, recipe ? recipe.sharesBasis : null);
  const missing = [];
  if (!equity) missing.push("equity");
  if (!preferred) missing.push("preferred");
  if (!goodwill) missing.push("goodwill");
  if (recipe && recipe.intangibles && !intangibles) missing.push("intangibles");
  if (!shares) missing.push("shares");
  if (missing.length) return { ok: false, missing };
  const tce = equity.val - preferred.val - goodwill.val - (intangibles ? intangibles.val : 0);
  const filedDates = [equity, preferred, goodwill, intangibles].filter(Boolean).map(f => f.filed).filter(Boolean).sort();
  return {
    ok: true, missing, tce, equity, preferred, goodwill, intangibles, shares,
    filed: filedDates.length ? filedDates[filedDates.length - 1] : null,
    form: equity.form,
    recipe: { equity: equity.pair, preferred: preferred.pair, goodwill: goodwill.pair, intangibles: intangibles ? intangibles.pair : null, sharesBasis: shares.basis },
  };
}

// us-gaap tags with an instant fact at the period that look relevant — logged
// when a component cannot be found, so the fix is one candidate-list entry.
function jpmXbrlDiscover(payload, periodEnd) {
  const out = [];
  for (const [tag, node] of Object.entries(payload?.facts?.["us-gaap"] || {})) {
    if (!JPM_XBRL_DISCOVER_RE.test(tag)) continue;
    for (const [unit, arr] of Object.entries(node?.units || {})) {
      const hit = (arr || []).find(f => f && f.end === periodEnd && !f.start && Number.isFinite(f.val));
      if (hit) { out.push(`${tag}=${unit === "USD" ? (hit.val / 1e9).toFixed(1) + "B" : hit.val}`); break; }
    }
  }
  return out.slice(0, 30);
}

// One bank's tangible book from its companyfacts payload. Pure — no I/O.
function jpmTangibleBook(bank, payload, todayISO) {
  const A = JPM_TBV_ANCHOR_PERIOD_END;
  const fail = (reason, extra = {}) => ({
    symbol: bank.symbol, cik: bank.cik, entity_name: payload?.entityName ?? null,
    source: null, tbv_per_share: null, tbv_per_share_xbrl: null, period_end: null, reason, ...extra,
  });
  if (!payload?.facts) return fail("no_companyfacts");
  if (!payload.entityName || !bank.nameRe.test(payload.entityName)) return fail("identity_mismatch");

  const anchor = jpmTceAt(payload, A);
  if (!anchor.ok) return fail(`anchor_incomplete (${anchor.missing.join(", ")})`, { discovered: jpmXbrlDiscover(payload, A) });
  if (!jpmInBand(anchor.shares.val, JPM_SHARES_BAND) || !(anchor.tce > 0)) return fail("anchor_out_of_band", { discovered: jpmXbrlDiscover(payload, A) });

  const residual = bank.anchorTbvps * anchor.shares.val - anchor.tce;
  const residualPct = +((residual / anchor.tce) * 100).toFixed(2);
  const reconciled = Math.abs(residualPct) <= bank.tolerancePct;

  // Latest filed period after the anchor, on the anchor's recipe. A period
  // whose components are incomplete is skipped (and recorded), not guessed.
  const [eqTax, eqTag] = anchor.recipe.equity;
  const laterEnds = [...new Set((payload.facts?.[eqTax]?.[eqTag]?.units?.USD || [])
    .filter(f => f && !f.start && JPM_SEC_FORMS.has(f.form) && f.end > A)
    .map(f => f.end))].sort().reverse();
  let cur = anchor, periodEnd = A;
  const skipped = [];
  for (const E of laterEnds.slice(0, 3)) {
    const t = jpmTceAt(payload, E, anchor.recipe);
    if (t.ok && jpmInBand(t.shares.val, JPM_SHARES_BAND) && t.tce > 0) { cur = t; periodEnd = E; break; }
    skipped.push(`${E}: ${t.ok ? "out of band" : t.missing.join(", ")}`);
  }

  const b = v => +(v / 1e9).toFixed(3);
  const ageDays = jpmDaysBetween(periodEnd, todayISO);
  return {
    symbol: bank.symbol, cik: bank.cik, entity_name: payload.entityName,
    source: reconciled ? "pipeline_edgar" : "pipeline_edgar_unreconciled",
    tbv_per_share: reconciled ? +((cur.tce + residual) / cur.shares.val).toFixed(2) : null,
    tbv_per_share_xbrl: +(cur.tce / cur.shares.val).toFixed(2),
    period_end: periodEnd,
    period_is_anchor: periodEnd === A,
    age_days: ageDays,
    stale: ageDays > JPM_TBV_STALE_DAYS,
    filed: cur.filed,
    form: cur.form,
    common_equity_busd: b(cur.equity.val - cur.preferred.val),
    preferred_busd: b(cur.preferred.val),
    goodwill_busd: b(cur.goodwill.val),
    other_intangibles_busd: cur.intangibles ? b(cur.intangibles.val) : null,
    reconciling_residual_busd: reconciled ? b(residual) : null,
    common_shares_period_end_b: +(cur.shares.val / 1e9).toFixed(4),
    shares_basis: cur.shares.basis,
    tags: {
      equity: cur.equity.tag, preferred: cur.preferred.tag, goodwill: cur.goodwill.tag,
      intangibles: cur.intangibles ? cur.intangibles.tag : null, shares: cur.shares.tag,
    },
    anchor: {
      period_end: A,
      tbvps_reported: bank.anchorTbvps,
      tbvps_xbrl: +(anchor.tce / anchor.shares.val).toFixed(2),
      residual_busd: b(residual),
      residual_pct_of_tce: residualPct,
      tolerance_pct: bank.tolerancePct,
      reconciled,
    },
    skipped_periods: skipped,
    reason: reconciled ? null : "anchor_outside_tolerance",
    ...(reconciled && anchor.intangibles ? {} : { discovered: jpmXbrlDiscover(payload, A) }),
  };
}

async function fetchJPMTangibleBook(now = new Date()) {
  const todayISO = now.toISOString().split("T")[0];
  if (!JPM_SEC_UA_HAS_CONTACT) {
    console.log("  [JPM-TBV] ⚠ RLD_USER_AGENT is not set for this step — SEC refuses undeclared automated tools with HTTP 403.");
    console.log("  [JPM-TBV] ⚠ Pass the repository secret in daily-signal.yml (Fetch Market Data → env). Until then JPM's tangible book is null and its strategic buy side stays closed.");
  }
  const out = {};
  for (const bank of JPM_BANKS) {
    const payload = await jpmSecFetchJSON(
      `https://data.sec.gov/api/xbrl/companyfacts/CIK${String(bank.cik).padStart(10, "0")}.json`,
      `EDGAR companyfacts ${bank.symbol}`
    );
    const r = jpmTangibleBook(bank, payload, todayISO);
    out[bank.symbol] = r;
    if (r.source == null) {
      console.log(`  [JPM-TBV] ✗ ${bank.symbol}: ${r.reason}${r.entity_name ? ` (entity "${r.entity_name}")` : ""} — emitted null`);
    } else {
      const a = r.anchor;
      console.log(`  [JPM-TBV] ${r.source === "pipeline_edgar" ? "✓" : "✗"} ${bank.symbol}: ${r.tbv_per_share != null ? "$" + r.tbv_per_share : "—"} @${r.period_end} (${r.form}${r.filed ? " filed " + r.filed : ""}${r.stale ? ", STALE " + r.age_days + "d" : ""}) | CE ${r.common_equity_busd} − GW ${r.goodwill_busd} − OI ${r.other_intangibles_busd ?? "untagged"}${r.reconciling_residual_busd != null ? ` ${r.reconciling_residual_busd >= 0 ? "+" : "−"} residual ${Math.abs(r.reconciling_residual_busd)}` : ""} ($B) / ${r.common_shares_period_end_b}B sh [${r.shares_basis}] | anchor ${a.period_end}: XBRL $${a.tbvps_xbrl} vs reported $${a.tbvps_reported} → residual ${a.residual_pct_of_tce >= 0 ? "+" : ""}${a.residual_pct_of_tce}% of TCE (tol ${a.tolerance_pct}%) ${a.reconciled ? "RECONCILED" : "UNRECONCILED — per-share value withheld"}`);
      if (r.skipped_periods.length) console.log(`  [JPM-TBV]   ${bank.symbol} later periods skipped: ${r.skipped_periods.join(" | ")}`);
    }
    if (r.discovered?.length) console.log(`  [JPM-TBV]   ${bank.symbol} tags with a ${JPM_TBV_ANCHOR_PERIOD_END} fact: ${r.discovered.join(", ")}`);
    await sleep(500);
  }
  const okCount = Object.values(out).filter(r => r.source === "pipeline_edgar").length;
  console.log(`  [JPM-TBV] ${okCount}/${JPM_BANKS.length} reconciled${out.JPM?.source === "pipeline_edgar" ? "" : " — ✗ JPM NOT among them: the return gate fails the buy side CLOSED downstream"}`);
  return out;
}

// ─── STAGE 3: FRED MACRO ────────────────────────────────────────────────────
async function fetchMacro() {
  if (!FRED_KEY) return {};
  console.log("  [FRED] Fetching macro indicators...");

  const series = {
    dxy:      "DTWEXBGS",      // Trade-weighted broad USD index (renamed from dxy_proxy in v4.9)
    us10y:    "DGS10",
    us2y:     "DGS2",
    tips10y:  "DFII10",
    fed_funds: "FEDFUNDS",
    vix:      "VIXCLS",
    hy_oas:   "BAMLH0A0HYM2",
    mxn_usd:  "DEXMXUS",
    wti:      "DCOILWTICO",
    brl_usd:  "DEXBZUS",
    us_ism:   "NAPM",          // ISM Manufacturing PMI Composite — LIN global PMI
  };

  const result = {};
  for (const [key, seriesId] of Object.entries(series)) {
    const data = await fetchJSON(
      `https://api.stlouisfed.org/fred/series/observations?series_id=${seriesId}&sort_order=desc&limit=5&api_key=${FRED_KEY}&file_type=json`,
      `FRED ${key}`
    );
    const obs = data?.observations?.find(o => o.value && o.value !== ".");
    if (obs) result[key] = +parseFloat(obs.value).toFixed(4);
    await sleep(200);
  }

  if (result.us10y != null && result.us2y != null) {
    result.spread_2s10s = +((result.us10y - result.us2y) * 100).toFixed(0);
  }

  // ── V3: BBB OAS (BAMLC0A4CBBB) + 1m delta — leads LIN backlog 6-12mo ──
  // FRED returns percent (e.g. 1.45 = 145 bps); we store in bps to match field name.
  // limit=25 gets ~22 trading days = ~1 calendar month for delta computation.
  const bbbHist = await fetchJSON(
    `https://api.stlouisfed.org/fred/series/observations?series_id=BAMLC0A4CBBB&sort_order=desc&limit=25&api_key=${FRED_KEY}&file_type=json`,
    `FRED bbb_oas history`
  );
  const bbbObs = (bbbHist?.observations || []).filter(o => o.value && o.value !== ".");
  if (bbbObs.length >= 1) {
    const latestBps = Math.round(parseFloat(bbbObs[0].value) * 100);
    result.bbb_oas_bps = latestBps;
    if (bbbObs.length >= 22) {
      const monthAgoBps = Math.round(parseFloat(bbbObs[21].value) * 100);
      result.bbb_oas_1m_change_bps = latestBps - monthAgoBps;
    } else {
      result.bbb_oas_1m_change_bps = null;
    }
  }
  await sleep(200);

  console.log(`  [FRED] ✓ ${Object.keys(result).length} indicators: VIX=${result.vix ?? "—"}, 10Y=${result.us10y ?? "—"}, HY OAS=${result.hy_oas ?? "—"}, BBB OAS=${result.bbb_oas_bps ?? "—"}bps (1m Δ ${result.bbb_oas_1m_change_bps != null ? (result.bbb_oas_1m_change_bps >= 0 ? "+" : "") + result.bbb_oas_1m_change_bps : "—"}bps), MXN=${result.mxn_usd ?? "—"}, WTI=${result.wti ?? "—"}, BRL=${result.brl_usd ?? "—"}, DXY=${result.dxy ?? "—"}, ISM=${result.us_ism ?? "—"}`);
  return result;
}

// ─── STAGE 3b: NY FED GSCPI (Global Supply Chain Pressure Index) ────────────
// Monthly composite for AMKBY positional + strategic layers.
async function fetchGSCPI() {
  console.log("  [GSCPI] Fetching NY Fed Global Supply Chain Pressure Index...");
  try {
    const resp = await fetch(
      "https://www.newyorkfed.org/medialibrary/research/interactives/gscpi/downloads/gscpi_data.xlsx"
    );
    if (!resp.ok) throw new Error(`HTTP ${resp.status} ${resp.statusText}`);

    const buffer = Buffer.from(await resp.arrayBuffer());
    const XLSX = await import("xlsx");
    const wb = XLSX.read(buffer, { type: "buffer" });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(ws);

    if (!rows || rows.length === 0) throw new Error("Empty spreadsheet");

    const lastRow = rows[rows.length - 1];
    const keys = Object.keys(lastRow);
    const gscpiKey = keys.find(k => /gscpi/i.test(k)) || keys[keys.length - 1];
    const dateKey = keys.find(k => /date/i.test(k)) || keys[0];

    const value = parseFloat(lastRow[gscpiKey]);
    const dateRaw = lastRow[dateKey];

    if (isNaN(value)) throw new Error(`Could not parse GSCPI value from column "${gscpiKey}"`);

    let dateStr;
    if (typeof dateRaw === "number") {
      const excelEpoch = new Date(1899, 11, 30);
      const jsDate = new Date(excelEpoch.getTime() + dateRaw * 86400000);
      dateStr = jsDate.toISOString().split("T")[0];
    } else {
      dateStr = String(dateRaw);
    }

    const rounded = +value.toFixed(2);
    const regime = rounded > 1.5 ? "STRESSED" :
      rounded > 0.5 ? "ELEVATED" :
      rounded > -0.5 ? "NORMAL" :
      rounded > -1 ? "CALM" : "VERY CALM";

    console.log(`  [GSCPI] ✓ Latest: ${rounded} (${dateStr}) — ${regime}`);
    return { gscpi: rounded, gscpi_date: dateStr };
  } catch (e) {
    console.log(`  [GSCPI] ✗ Failed: ${e.message} — continuing without GSCPI`);
    return {};
  }
}

// ─── MAIN ─────────────────────────────────────────────────────────────────────
async function main() {
  console.log("Market Data Pre-Fetch v4.14");
  console.log("===========================");
  console.log(`Date: ${new Date().toISOString()}`);
  console.log(`APIs: Finnhub=${!!FK} TwelveData=${!!TD_KEY} FRED=${!!FRED_KEY} Alpaca=${!!ALPACA_KEY}\n`);

  // Stage 1: Quotes (Finnhub — ~15s)
  console.log("─── STAGE 1: QUOTES (Finnhub) ───");
  const quotes = await fetchQuotes();

  // Stage 1b: Auxiliary quotes
  console.log("\n─── STAGE 1b: AUXILIARY QUOTES (Finnhub) ───");
  const auxQuotes = await fetchAuxQuotes();

  // Stage 2: Technicals (TwelveData — ~6 min with rate limit pacing)
  console.log("\n─── STAGE 2: TECHNICALS (TwelveData) ───");
  const technicals = await fetchTechnicals(quotes);

  // Stage 2b: Fill gaps from Alpaca candles (for ADRs that TwelveData doesn't cover)
  console.log("\n─── STAGE 2b: ALPACA CANDLE FALLBACK ───");
  await fillTechnicalsFromAlpaca(technicals, quotes);

  // Stage 2c: Fix 52-week data from Alpaca (Finnhub gives garbage for ADRs)
  console.log("\n─── STAGE 2c: ALPACA 52-WEEK FIX ───");
  await fix52WeekFromAlpaca(quotes);

  // Stage 3: Macro (FRED — ~3s)
  console.log("\n─── STAGE 3: MACRO (FRED) ───");
  const macro = await fetchMacro();

  // Stage 3b: GSCPI (NY Fed — supply chain pressure for AMKBY)
  console.log("\n─── STAGE 3b: GSCPI (NY Fed) ───");
  const gscpiData = await fetchGSCPI();
  Object.assign(macro, gscpiData);

  // Stage 3c: LIN historical returns (Alpaca — v3 tactical extras + factor flow)
  console.log("\n─── STAGE 3c: LIN HISTORICAL RETURNS (Alpaca) ───");
  const linHistReturns = await fetchLINHistoricalReturns();

  // Stage 3d: MSFT cohort historical returns (Alpaca — rotation pressure)
  console.log("\n─── STAGE 3d: MSFT COHORT HISTORICAL RETURNS (Alpaca) ───");
  const msftHistReturns = await fetchMSFTHistoricalReturns();

  // Stage 3e: LHX cohort historical returns (Alpaca — defense rotation + ITA factor)
  console.log("\n─── STAGE 3e: LHX COHORT HISTORICAL RETURNS (Alpaca) ───");
  const lhxHistReturns = await fetchLHXHistoricalReturns();

  // Stage 3f: TMO historical returns (Alpaca — biotech overlay + DHR peer)
  console.log("\n─── STAGE 3f: TMO HISTORICAL RETURNS (Alpaca) ───");
  const tmoHistReturns = await fetchTMOHistoricalReturns();

  // Stage 3h: MA twin/duopoly historical returns (Alpaca — twin spread + fear regime)
  console.log("\n─── STAGE 3h: MA TWIN/DUOPOLY HISTORICAL RETURNS (Alpaca) ───");
  const maHistReturns = await fetchMAHistoricalReturns();

  // Stage 3i: ISRG cohort historical returns (Alpaca — devices rotation + IHI factor)
  console.log("\n─── STAGE 3i: ISRG COHORT HISTORICAL RETURNS (Alpaca) ───");
  const isrgHistReturns = await fetchISRGHistoricalReturns();

  // Stage 3j: MLM aggregates-cohort historical returns (Alpaca — peer rotation + VMC twin + XLB factor)
  console.log("\n─── STAGE 3j: MLM AGGREGATES-COHORT HISTORICAL RETURNS (Alpaca) ───");
  const mlmHistReturns = await fetchMLMHistoricalReturns();

  // Stage 3k: UBER marketplace-cohort historical returns (Alpaca — peer rotation + DASH spread + XLY factor + AV-shock screen)
  console.log("\n─── STAGE 3k: UBER MARKETPLACE-COHORT HISTORICAL RETURNS (Alpaca) ───");
  const uberHistReturns = await fetchUBERHistoricalReturns();

  // Stage 3l: CVX commodity deck (FRED — Brent + Henry Hub history: oil regime + TTM normalization inputs)
  console.log("\n─── STAGE 3l: CVX COMMODITY DECK (FRED Brent + Henry Hub) ───");
  const cvxDeck = await fetchCVXCommodityDeck();

  // Stage 3m: CVX twin/reference historical returns (Alpaca — XOM twin spread + XLE factor + air-pocket screen)
  console.log("\n─── STAGE 3m: CVX TWIN / REFERENCE HISTORICAL RETURNS (Alpaca) ───");
  const cvxHistReturns = await fetchCVXHistoricalReturns();

  // Stage 3n: NVDA twin/reference historical returns (Alpaca — SMH factor spread + AI bid + air-pocket screen)
  console.log("\n─── STAGE 3n: NVDA TWIN / REFERENCE HISTORICAL RETURNS (Alpaca) ───");
  const nvdaHistReturns = await fetchNVDAHistoricalReturns();

  // Stage 3o: NVDA capex coverage (Finnhub as-reported XBRL — big-four TTM OCF + capex)
  console.log("\n─── STAGE 3o: NVDA CAPEX COVERAGE (Finnhub as-reported financials) ───");
  const nvdaCoverage = await fetchNVDACapexCoverage();

  // Stage 3p: JPM credit regime (FRED — HY OAS history: level + 90-day velocity)
  console.log("\n─── STAGE 3p: JPM CREDIT REGIME (FRED HY OAS history) ───");
  const jpmCredit = await fetchJPMCreditRegime();

  // Stage 3q: JPM peer-median historical returns (Alpaca — drift-adjusted dislocation + KBWB factor)
  console.log("\n─── STAGE 3q: JPM PEER-MEDIAN HISTORICAL RETURNS (Alpaca) ───");
  const jpmHistReturns = await fetchJPMHistoricalReturns();

  // Stage 3r: tangible book (SEC EDGAR companyfacts — JPM + five peers, anchor-reconciled)
  console.log("\n─── STAGE 3r: TANGIBLE BOOK (SEC EDGAR companyfacts) ───");
  const jpmBook = await fetchJPMTangibleBook();

  // ─── ASSEMBLE + VALIDATE ────────────────────────────────────────────────────
  const output = {};
  const needsWebSearch = [];

  console.log("\n─── DATA QUALITY AUDIT ───");

  for (const sym of SYMBOLS) {
    const q = quotes[sym.symbol] || {};
    const t = technicals[sym.symbol] || {};
    const issues = [];

    // ── Price check ──
    const hasPrice = q.price != null && q.price > 0;
    if (!hasPrice) issues.push("NO PRICE");

    // ── 52-week validation ──
    let w52High = q.week52_high ?? null;
    let w52Low = q.week52_low ?? null;
    let w52Pct = null;
    let w52Valid = false;

    if (w52High && w52Low && hasPrice) {
      const rangePositive = w52Low > 0 && w52High > 0;
      const lowUnderHigh = w52Low < w52High;
      const priceReasonable = q.price >= w52Low * 0.85 && q.price <= w52High * 1.15;

      if (rangePositive && lowUnderHigh && priceReasonable) {
        w52Pct = +((q.price - w52Low) / (w52High - w52Low) * 100).toFixed(1);
        if (w52Pct >= -10 && w52Pct <= 110) {
          w52Valid = true;
        } else {
          issues.push(`52w%=${w52Pct} out of bounds`);
          w52High = null; w52Low = null; w52Pct = null;
        }
      } else {
        issues.push(`bad 52w: L=$${w52Low} H=$${w52High} P=$${q.price}`);
        w52High = null; w52Low = null;
      }
    } else if (hasPrice) {
      issues.push("no 52w data");
    }

    // ── RSI check ──
    const hasRSI = t.rsi14 != null && t.rsi14 >= 0 && t.rsi14 <= 100;
    if (!hasRSI) issues.push("no RSI");

    // ── SMA check ──
    let sma50 = t.sma50, sma200 = t.sma200, maSignal = t.ma_signal;
    if (sma50 && hasPrice) {
      if (sma50 > q.price * 5 || sma50 < q.price * 0.1) {
        issues.push(`SMA50=$${sma50} vs price=$${q.price} suspicious`);
        sma50 = null; maSignal = "unknown";
      }
    }
    if (sma200 && hasPrice) {
      if (sma200 > q.price * 5 || sma200 < q.price * 0.1) {
        issues.push(`SMA200=$${sma200} vs price=$${q.price} suspicious`);
        sma200 = null; maSignal = "unknown";
      }
    }
    const hasSMA = sma50 != null || sma200 != null;
    if (!hasSMA) issues.push("no SMA");

    // ── Route decision ──
    const insufficient = !hasPrice || (!w52Valid && !hasRSI) || (issues.length >= 4);
    if (insufficient) needsWebSearch.push(sym.symbol);

    const grade = issues.length === 0 ? "✓ FULL" : insufficient ? "✗ → WEB SEARCH" : `⚠ PARTIAL (${issues.length} issues)`;
    console.log(`  ${sym.symbol.padEnd(6)} ${grade}`);
    if (issues.length > 0) console.log(`         ${issues.join(" | ")}`);

    output[sym.symbol] = {
      symbol: sym.symbol,
      completeness: issues.length === 0 ? "full" : insufficient ? "insufficient" : "partial",
      issues,
      price: {
        current: hasPrice ? q.price : null,
        change_pct: q.change_pct ?? 0,
        previous_close: q.previous_close ?? null,
        week52_high: w52Valid ? w52High : null,
        week52_low: w52Valid ? w52Low : null,
        week52_position_pct: w52Valid ? w52Pct : null,
      },
      technicals: {
        rsi14: hasRSI ? t.rsi14 : null,
        sma50: sma50 ?? null,
        sma200: sma200 ?? null,
        ma_signal: maSignal ?? "unknown",
      },
      valuation: {
        trailingPE: q.pe ?? null,
        priceToBook: q.pb ?? null,
        dividendYield: q.dividend_yield ?? null,
        beta: q.beta ?? null,
        marketCap: q.market_cap ?? null,
      },
      // Fundamentals (per-symbol). ROI is closest Finnhub proxy for ROCE.
      // Score-engine branches that don't consume these ignore them.
      fundamentals: {
        roce_pct: q.roi ?? null,
        operating_margin_pct: q.operating_margin ?? null,
      },
      volume: {},
      type: sym.type || "equity",
    };
  }

  // ── Attach GLNCY/COPX ratio for copper regime detection ────────────────
  if (output.GLNCY && auxQuotes.COPX) {
    const glncyPrice = output.GLNCY.price?.current;
    const copxPrice = auxQuotes.COPX.price;
    const glncyChange = output.GLNCY.price?.change_pct;
    const copxChange = auxQuotes.COPX.change_pct;

    if (glncyPrice && copxPrice) {
      const ratio = +(glncyPrice / copxPrice).toFixed(6);
      const spread = (glncyChange != null && copxChange != null)
        ? +(glncyChange - copxChange).toFixed(3) : null;

      output.GLNCY.copper_regime = {
        glncy_copx_ratio: ratio,
        glncy_change_pct: glncyChange,
        copx_change_pct: copxChange,
        copx_price: copxPrice,
        relative_spread_pp: spread,
      };

      const copperStr = spread == null ? "—"
        : spread > 0.5 ? `GLNCY outperforming COPX by ${spread}pp (diversification premium)`
        : spread < -0.5 ? `COPX outperforming GLNCY by ${(-spread).toFixed(2)}pp (pure copper leading)`
        : "inline";
      console.log(`  GLNCY copper: GLNCY/COPX=${ratio} | COPX $${copxPrice} (${copxChange >= 0 ? "+" : ""}${copxChange}%) | ${copperStr}`);
    } else {
      console.log(`  GLNCY copper: skipped (missing price data)`);
    }
  }

  // ── LIN peer valuation (vs APD + AIQUY) ───────────────────────────────
  if (output.LIN) {
    const linPE = output.LIN.valuation?.trailingPE;
    const apdPE = auxQuotes.APD?.pe;
    const aiquyPE = auxQuotes.AIQUY?.pe;
    const peerPEs = [apdPE, aiquyPE].filter(p => p != null && p > 0);

    if (linPE && peerPEs.length > 0) {
      const peerAvg = peerPEs.reduce((a, b) => a + b, 0) / peerPEs.length;
      const premiumPct = +(((linPE - peerAvg) / peerAvg) * 100).toFixed(2);

      output.LIN.peer_valuation = {
        lin_pe: linPE,
        apd_pe: apdPE ?? null,
        ai_pa_pe: aiquyPE ?? null,
        peer_avg_pe: +peerAvg.toFixed(2),
        premium_pct: premiumPct,
        peer_count: peerPEs.length,
      };

      const zone = premiumPct < 5 ? "TIGHT (BUY)" : premiumPct < 15 ? "DESERVED PREMIUM" : premiumPct < 18 ? "STRETCHED" : "RICH (TRIM)";
      console.log(`  LIN peer-valuation: LIN ${linPE}x | APD ${apdPE ?? "—"}x | AIQUY ${aiquyPE ?? "—"}x | peer avg ${peerAvg.toFixed(1)}x | premium ${premiumPct >= 0 ? "+" : ""}${premiumPct}% (${zone})`);
    } else {
      const reason = !linPE ? "no LIN P/E" : "no peer P/E (APD/AIQUY unavailable)";
      console.log(`  LIN peer-valuation: skipped (${reason})`);
    }

    // ── LIN peer relative (daily return spread vs APD) ─────────────────
    const linChange = output.LIN.price?.change_pct;
    const apdChange = auxQuotes.APD?.change_pct;
    const apdPrice = auxQuotes.APD?.price;

    if (linChange != null && apdChange != null) {
      const spread = +(linChange - apdChange).toFixed(3);

      output.LIN.peer_relative = {
        lin_change_pct: linChange,
        apd_change_pct: apdChange,
        apd_price: apdPrice ?? null,
        relative_spread_pp: spread,
      };

      const peerStr = spread > 0.5 ? `LIN outperforming APD by ${spread}pp (quality premium extending)`
        : spread < -0.5 ? `APD outperforming LIN by ${(-spread).toFixed(2)}pp (LIN catch-up potential)`
        : "inline";
      console.log(`  LIN peer-relative: ${peerStr}`);
    } else {
      console.log(`  LIN peer-relative: skipped (no APD daily change)`);
    }

    const f = output.LIN.fundamentals;
    if (f.roce_pct != null || f.operating_margin_pct != null) {
      console.log(`  LIN fundamentals: ROCE(proxy/ROI)=${f.roce_pct ?? "—"}% | Op margin=${f.operating_margin_pct ?? "—"}%`);
    } else {
      console.log(`  LIN fundamentals: unavailable from Finnhub metrics`);
    }

    // ─── V3 LIN ATTACHMENTS ───────────────────────────────────────────────
    const aiquyChange = auxQuotes.AIQUY?.change_pct;
    const aiquyPrice = auxQuotes.AIQUY?.price;
    if (linChange != null && aiquyChange != null) {
      const spread = +(linChange - aiquyChange).toFixed(3);
      output.LIN.peer_relative_aipa = {
        lin_change_pct: linChange,
        aipa_change_pct: aiquyChange,
        aipa_price: aiquyPrice ?? null,
        relative_spread_pp: spread,
      };
      const dir = spread > 0.5 ? `LIN outperforming AI.PA by ${spread}pp`
        : spread < -0.5 ? `AI.PA outperforming LIN by ${(-spread).toFixed(2)}pp`
        : "inline";
      console.log(`  LIN peer-relative-aipa: ${dir}`);
    } else {
      console.log(`  LIN peer-relative-aipa: skipped (no AIQUY daily change)`);
    }

    output.LIN.tactical_extras = {
      iv_rv_ratio: null,
      spy_10d_drawdown_pct: linHistReturns?.spy_10d_drawdown_pct ?? null,
      lin_vs_spy_10d_pp:    linHistReturns?.lin_vs_spy_10d_pp ?? null,
    };

    output.LIN.factor_flow = {
      qual_vs_spy_30d_pp: linHistReturns?.qual_vs_spy_30d_pp ?? null,
    };

    output.LIN.fundamentals.asu_utilization_pct   = null;
    output.LIN.fundamentals.price_mix_ex_fx_pct   = null;
    output.LIN.fundamentals.eps_revisions_30d_pct = null;
    output.LIN.fundamentals.eps_revisions_90d_pct = null;

    if (output.LIN.peer_valuation) {
      output.LIN.peer_valuation.premium_6m_delta_pp = null;
    }

    output.LIN.h2_layer = {
      contracts_90d_usd_m: null,
      subsidy_regime:      null,
      lcoe_gap_usd_kg:     null,
      lcoe_gap_6m_delta:   null,
    };

    const v3Coverage = [
      output.LIN.peer_relative_aipa ? "AIPA" : null,
      output.LIN.tactical_extras?.spy_10d_drawdown_pct != null ? "tac" : null,
      output.LIN.factor_flow?.qual_vs_spy_30d_pp != null ? "QUAL" : null,
      macro.bbb_oas_bps != null ? "BBB" : null,
    ].filter(Boolean);
    console.log(`  LIN v3 sourced: ${v3Coverage.length > 0 ? v3Coverage.join(", ") : "(none)"} | pending external data: ASU util, price/mix ex-FX, EPS revs, peer P/E 6m Δ, H2 layer`);
  }

  // ── MSFT cohort valuation (vs GOOGL + META + AAPL) ────────────────────
  if (output.MSFT) {
    const msftPE = output.MSFT.valuation?.trailingPE;
    const googlPE = auxQuotes.GOOGL?.pe;
    const metaPE = auxQuotes.META?.pe;
    const aaplPE = auxQuotes.AAPL?.pe;
    const cohortPEs = [googlPE, metaPE, aaplPE].filter(p => p != null && p > 0);

    if (msftPE && cohortPEs.length > 0) {
      const cohortAvg = cohortPEs.reduce((a, b) => a + b, 0) / cohortPEs.length;
      const premiumPct = +(((msftPE - cohortAvg) / cohortAvg) * 100).toFixed(2);

      output.MSFT.cohort_valuation = {
        msft_pe: msftPE,
        googl_pe: googlPE ?? null,
        meta_pe: metaPE ?? null,
        aapl_pe: aaplPE ?? null,
        cohort_avg_pe: +cohortAvg.toFixed(2),
        premium_pct: premiumPct,
        cohort_count: cohortPEs.length,
      };

      const zone = premiumPct < -8 ? "DISCOUNT (BUY)" : premiumPct < 0 ? "BELOW COHORT" : premiumPct < 5 ? "IN-LINE" : premiumPct < 15 ? "DESERVED PREMIUM" : "RICH (TRIM)";
      console.log(`  MSFT cohort-valuation: MSFT ${msftPE}x | GOOGL ${googlPE ?? "—"}x | META ${metaPE ?? "—"}x | AAPL ${aaplPE ?? "—"}x | cohort avg ${cohortAvg.toFixed(1)}x | premium ${premiumPct >= 0 ? "+" : ""}${premiumPct}% (${zone})`);
    } else {
      const reason = !msftPE ? "no MSFT P/E" : "no cohort P/E (GOOGL/META/AAPL unavailable)";
      console.log(`  MSFT cohort-valuation: skipped (${reason})`);
    }

    if (msftHistReturns) {
      output.MSFT.cohort_relative = {
        msft_30d_return_pct:        msftHistReturns.msft_30d_return_pct,
        googl_30d_return_pct:       msftHistReturns.googl_30d_return_pct,
        meta_30d_return_pct:        msftHistReturns.meta_30d_return_pct,
        aapl_30d_return_pct:        msftHistReturns.aapl_30d_return_pct,
        cohort_avg_30d_return_pct:  msftHistReturns.cohort_avg_30d_return_pct,
        rotation_pressure_pp:       msftHistReturns.rotation_pressure_pp,
        rotation_pressure_active:   msftHistReturns.rotation_pressure_active,
        cohort_count:               msftHistReturns.cohort_count,
      };

      const rp = msftHistReturns.rotation_pressure_pp;
      const rpStr = rp == null ? "—"
        : msftHistReturns.rotation_pressure_active ? `MSFT lagging cohort by ${(-rp).toFixed(1)}pp/30d (ROTATION PRESSURE ACTIVE — buy setup)`
        : rp < 0 ? `MSFT lagging cohort by ${(-rp).toFixed(1)}pp/30d (mild)`
        : `MSFT leading cohort by ${rp.toFixed(1)}pp/30d`;
      console.log(`  MSFT cohort-relative: ${rpStr}`);
    } else {
      console.log(`  MSFT cohort-relative: skipped (no historical returns)`);
    }

    output.MSFT.factor_flow = {
      qual_vs_spy_30d_pp: linHistReturns?.qual_vs_spy_30d_pp ?? null,
    };

    output.MSFT.fundamentals.azure_growth_cc_pct    = null;
    output.MSFT.fundamentals.capex_ttm_usd_b        = null;
    output.MSFT.fundamentals.fcf_margin_pct         = null;
    output.MSFT.fundamentals.eps_revisions_30d_pct  = null;
    output.MSFT.fundamentals.eps_revisions_90d_pct  = null;

    const msftCoverage = [
      output.MSFT.cohort_valuation ? "cohort-PE" : null,
      output.MSFT.cohort_relative?.rotation_pressure_pp != null ? "rotation" : null,
      output.MSFT.factor_flow?.qual_vs_spy_30d_pp != null ? "QUAL" : null,
    ].filter(Boolean);
    console.log(`  MSFT v1 sourced: ${msftCoverage.length > 0 ? msftCoverage.join(", ") : "(none)"} | pending external data: Azure CC growth, capex TTM, FCF margin, EPS revs, forward PE`);
  }

  // ── v4.12: LHX cohort valuation (vs LMT + NOC + RTX + GD) ─────────────
  // Defense-prime quality compounder, analogous to MSFT's mega-cap cohort pattern.
  // Trailing P/E here from Finnhub free tier; forward PE surfaced by LLM via web search.
  // LHX historically trades at -5 to -15% discount to LMT/NOC/RTX/GD avg —
  // cohort compression is the central re-rating thesis.
  if (output.LHX) {
    const lhxPE = output.LHX.valuation?.trailingPE;
    const lmtPE = auxQuotes.LMT?.pe;
    const nocPE = auxQuotes.NOC?.pe;
    const rtxPE = auxQuotes.RTX?.pe;
    const gdPE  = auxQuotes.GD?.pe;
    const cohortPEs = [lmtPE, nocPE, rtxPE, gdPE].filter(p => p != null && p > 0);

    if (lhxPE && cohortPEs.length > 0) {
      const cohortAvg = cohortPEs.reduce((a, b) => a + b, 0) / cohortPEs.length;
      const premiumPct = +(((lhxPE - cohortAvg) / cohortAvg) * 100).toFixed(2);

      output.LHX.cohort_valuation = {
        lhx_pe: lhxPE,
        lmt_pe: lmtPE ?? null,
        noc_pe: nocPE ?? null,
        rtx_pe: rtxPE ?? null,
        gd_pe:  gdPE  ?? null,
        cohort_avg_pe: +cohortAvg.toFixed(2),
        premium_pct: premiumPct,
        cohort_count: cohortPEs.length,
      };

      const zone = premiumPct < -10 ? "WIDE DISCOUNT (BUY — above-norm)"
        : premiumPct < -5 ? "DISCOUNT (normal range)"
        : premiumPct < 0 ? "MILD DISCOUNT"
        : premiumPct < 5 ? "IN-LINE (rare for LHX)"
        : "PREMIUM (TRIM — rare)";
      console.log(`  LHX cohort-valuation: LHX ${lhxPE}x | LMT ${lmtPE ?? "—"}x | NOC ${nocPE ?? "—"}x | RTX ${rtxPE ?? "—"}x | GD ${gdPE ?? "—"}x | cohort avg ${cohortAvg.toFixed(1)}x | premium ${premiumPct >= 0 ? "+" : ""}${premiumPct}% (${zone})`);
    } else {
      const reason = !lhxPE ? "no LHX P/E" : "no cohort P/E (LMT/NOC/RTX/GD unavailable)";
      console.log(`  LHX cohort-valuation: skipped (${reason})`);
    }

    // ── LHX cohort-relative (rotation pressure: 30d return spread) ─────
    if (lhxHistReturns) {
      output.LHX.cohort_relative = {
        lhx_30d_return_pct:        lhxHistReturns.lhx_30d_return_pct,
        lmt_30d_return_pct:        lhxHistReturns.lmt_30d_return_pct,
        noc_30d_return_pct:        lhxHistReturns.noc_30d_return_pct,
        rtx_30d_return_pct:        lhxHistReturns.rtx_30d_return_pct,
        gd_30d_return_pct:         lhxHistReturns.gd_30d_return_pct,
        cohort_avg_30d_return_pct: lhxHistReturns.cohort_avg_30d_return_pct,
        cohort_rotation_pp:        lhxHistReturns.cohort_rotation_pp,
        cohort_rotation_active:    lhxHistReturns.cohort_rotation_active,
        cohort_count:              lhxHistReturns.cohort_count,
      };

      const rp = lhxHistReturns.cohort_rotation_pp;
      const rpStr = rp == null ? "—"
        : lhxHistReturns.cohort_rotation_active ? `LHX lagging cohort by ${(-rp).toFixed(1)}pp/30d (ROTATION ACTIVE — buy setup, capital flowing to larger primes)`
        : rp < 0 ? `LHX lagging cohort by ${(-rp).toFixed(1)}pp/30d (mild)`
        : `LHX leading cohort by ${rp.toFixed(1)}pp/30d`;
      console.log(`  LHX cohort-relative: ${rpStr}`);

      // factor_flow: ITA vs SPY 30d (defense sector bid)
      output.LHX.factor_flow = {
        ita_vs_spy_30d_pp: lhxHistReturns.ita_vs_spy_30d_pp,
        ita_30d_return_pct: lhxHistReturns.ita_30d_return_pct,
        spy_30d_return_pct: lhxHistReturns.spy_30d_return_pct,
      };
    } else {
      console.log(`  LHX cohort-relative: skipped (no historical returns)`);
      output.LHX.factor_flow = { ita_vs_spy_30d_pp: null, ita_30d_return_pct: null, spy_30d_return_pct: null };
    }

    // LHX fundamentals — explicit nulls for fields needing earnings disclosure.
    // LLM web-search prompt sources these as fallback fetch targets.
    output.LHX.fundamentals.book_to_bill           = null;  // earnings release / backlog disclosure
    output.LHX.fundamentals.backlog_growth_yoy_pct = null;  // earnings release / backlog disclosure
    output.LHX.fundamentals.op_margin_pct          = null;  // overrides the generic ROI/op-margin fields for LHX-specific scoring
    output.LHX.fundamentals.fcf_margin_pct         = null;  // 10-Q cash flow statement
    output.LHX.fundamentals.eps_revisions_30d_pct  = null;  // FactSet/Refinitiv consensus EPS delta 30d
    output.LHX.fundamentals.eps_revisions_90d_pct  = null;  // FactSet/Refinitiv consensus EPS delta 90d

    const lhxCoverage = [
      output.LHX.cohort_valuation ? "cohort-PE" : null,
      output.LHX.cohort_relative?.cohort_rotation_pp != null ? "rotation" : null,
      output.LHX.factor_flow?.ita_vs_spy_30d_pp != null ? "ITA" : null,
    ].filter(Boolean);
    console.log(`  LHX v1 sourced: ${lhxCoverage.length > 0 ? lhxCoverage.join(", ") : "(none)"} | pending external data: book-to-bill, backlog YoY, op margin, FCF margin, EPS revs, forward PE`);
  }

  // ── v4.12: TMO peer valuation + biotech overlay ─────────────────────
  // Life-sciences quality compounder, analogous to LIN's peer pattern (vs DHR)
  // overlaid with a biotech-funding sentiment proxy (XBI 30d/90d leads bookings 2-3Q).
  if (output.TMO) {
    const tmoPE = output.TMO.valuation?.trailingPE;
    const dhrPE = auxQuotes.DHR?.pe;

    if (tmoPE && dhrPE) {
      const premiumPct = +(((tmoPE - dhrPE) / dhrPE) * 100).toFixed(2);

      output.TMO.peer_valuation = {
        tmo_pe: tmoPE,
        dhr_pe: dhrPE,
        premium_pct: premiumPct,
      };

      const zone = premiumPct < -10 ? "DISCOUNT TO DHR (BUY)"
        : premiumPct < 0 ? "BELOW DHR"
        : premiumPct < 10 ? "IN-LINE WITH DHR"
        : "PREMIUM (TRIM)";
      console.log(`  TMO peer-valuation: TMO ${tmoPE}x | DHR ${dhrPE}x | premium ${premiumPct >= 0 ? "+" : ""}${premiumPct}% (${zone})`);
    } else {
      const reason = !tmoPE ? "no TMO P/E" : "no DHR P/E";
      console.log(`  TMO peer-valuation: skipped (${reason})`);
    }

    // ── TMO peer relative (daily return spread vs DHR) ──────────────
    const tmoChange = output.TMO.price?.change_pct;
    const dhrChange = auxQuotes.DHR?.change_pct;
    const dhrPrice = auxQuotes.DHR?.price;

    if (tmoChange != null && dhrChange != null) {
      const spread = +(tmoChange - dhrChange).toFixed(3);

      output.TMO.peer_relative = {
        tmo_change_pct: tmoChange,
        dhr_change_pct: dhrChange,
        dhr_price: dhrPrice ?? null,
        relative_spread_pp: spread,
      };

      const peerStr = spread > 0.5 ? `TMO outperforming DHR by ${spread}pp`
        : spread < -0.5 ? `DHR outperforming TMO by ${(-spread).toFixed(2)}pp (TMO catch-up potential)`
        : "inline";
      console.log(`  TMO peer-relative: ${peerStr}`);
    } else {
      console.log(`  TMO peer-relative: skipped (no DHR daily change)`);
    }

    // ── TMO biotech overlay (XBI 30d/90d + daily change) ────────────
    const xbiPrice = auxQuotes.XBI?.price;
    const xbiChange = auxQuotes.XBI?.change_pct;

    if (xbiPrice != null) {
      output.TMO.biotech_overlay = {
        xbi_price:          xbiPrice,
        xbi_change_pct:     xbiChange ?? null,
        xbi_30d_return_pct: tmoHistReturns?.xbi_30d_return_pct ?? null,
        xbi_90d_return_pct: tmoHistReturns?.xbi_90d_return_pct ?? null,
        // Sympathy detection: TMO and XBI both down meaningfully on the day
        // (score-engine uses this for tactical biotech-sympathy buy signal)
        sympathy_setup_active: (tmoChange != null && xbiChange != null && tmoChange < -1.5 && xbiChange < -1.5),
      };

      const fund = tmoHistReturns?.xbi_90d_return_pct;
      const fundStr = fund == null ? "—"
        : fund > 10 ? `funding thawing (+${fund}%)`
        : fund < -10 ? `funding frozen (${fund}%)`
        : `mixed (${fund >= 0 ? "+" : ""}${fund}%)`;
      console.log(`  TMO biotech-overlay: XBI $${xbiPrice} (${xbiChange >= 0 ? "+" : ""}${xbiChange}%) | 90d: ${fundStr}${output.TMO.biotech_overlay.sympathy_setup_active ? " | SYMPATHY SETUP ACTIVE" : ""}`);
    } else {
      console.log(`  TMO biotech-overlay: skipped (no XBI quote)`);
    }

    // ── TMO 30d return tactical extras + reused QUAL/SPY factor flow ──
    output.TMO.tactical_extras = {
      tmo_30d_return_pct: tmoHistReturns?.tmo_30d_return_pct ?? null,
      tmo_vs_dhr_30d_pp:  tmoHistReturns?.tmo_vs_dhr_30d_pp ?? null,
    };

    // factor_flow: QUAL vs SPY 30d — reused from LIN's fetch (market-wide quality bid)
    output.TMO.factor_flow = {
      qual_vs_spy_30d_pp: linHistReturns?.qual_vs_spy_30d_pp ?? null,
    };

    // TMO fundamentals — explicit nulls for fields needing earnings disclosure.
    output.TMO.fundamentals.organic_growth_pct      = null;  // earnings release (TMO segment)
    output.TMO.fundamentals.op_margin_pct           = null;  // overrides generic for TMO-specific scoring
    output.TMO.fundamentals.fcf_margin_pct          = null;  // 10-Q cash flow statement
    output.TMO.fundamentals.eps_revisions_30d_pct   = null;  // FactSet/Refinitiv 30d
    output.TMO.fundamentals.eps_revisions_90d_pct   = null;  // FactSet/Refinitiv 90d
    output.TMO.fundamentals.bioprocessing_phase     = null;  // categorical: destocking/bottoming/early_recovery/expansion/peak (LLM)

    const tmoCoverage = [
      output.TMO.peer_valuation ? "peer-PE" : null,
      output.TMO.biotech_overlay?.xbi_90d_return_pct != null ? "XBI-90d" : null,
      output.TMO.tactical_extras?.tmo_vs_dhr_30d_pp != null ? "DHR-30d" : null,
      output.TMO.factor_flow?.qual_vs_spy_30d_pp != null ? "QUAL" : null,
    ].filter(Boolean);
    console.log(`  TMO v1 sourced: ${tmoCoverage.length > 0 ? tmoCoverage.join(", ") : "(none)"} | pending external data: organic growth, bioprocessing phase, op/FCF margin, EPS revs, forward PE, peer commentary (Sartorius/Repligen)`);
  }

  // ── NEW v4.14: MA twin valuation + duopoly fear regime (vs V) ─────────
  // Payments-network quality compounder. The twin comparison is V ONLY —
  // the duopoly partner, NOT PayPal/fintech/AXP (closed-loop lender).
  // ★ NOTE: MA normally carries a 10-20% trailing-P/E premium to V (faster
  //   grower, larger VAS mix). Premium <5% = compressed = buy; >25% = rich.
  //   Direction of change > absolute level.
  if (output.MA) {
    const maPE = output.MA.valuation?.trailingPE;
    const vPE = auxQuotes.V?.pe;

    if (maPE && vPE) {
      const premiumPct = +(((maPE - vPE) / vPE) * 100).toFixed(2);

      output.MA.twin_valuation = {
        ma_pe: maPE,
        v_pe: vPE,
        premium_pct: premiumPct,
      };

      const zone = premiumPct < 0 ? "DISCOUNT TO V (BUY — rare)"
        : premiumPct < 5 ? "COMPRESSED (BUY)"
        : premiumPct < 10 ? "BELOW NORMAL PREMIUM (BUY-leaning)"
        : premiumPct < 20 ? "NORMAL PREMIUM"
        : premiumPct < 25 ? "ABOVE NORMAL PREMIUM"
        : "RICH (TRIM)";
      console.log(`  MA twin-valuation: MA ${maPE}x | V ${vPE}x | premium ${premiumPct >= 0 ? "+" : ""}${premiumPct}% (${zone})`);
    } else {
      const reason = !maPE ? "no MA P/E" : "no V P/E";
      console.log(`  MA twin-valuation: skipped (${reason})`);
    }

    // ── MA twin relative (daily return spread vs V) ────────────────────
    const maChange = output.MA.price?.change_pct;
    const vChange = auxQuotes.V?.change_pct;
    const vPrice = auxQuotes.V?.price;

    if (maChange != null && vChange != null) {
      const spread = +(maChange - vChange).toFixed(3);

      output.MA.twin_relative = {
        ma_change_pct: maChange,
        v_change_pct: vChange,
        v_price: vPrice ?? null,
        relative_spread_pp: spread,
      };

      const twinStr = spread > 0.5 ? `MA outperforming V by ${spread}pp`
        : spread < -0.5 ? `V outperforming MA by ${(-spread).toFixed(2)}pp (twin-divergence watch)`
        : "inline";
      console.log(`  MA twin-relative: ${twinStr}`);
    } else {
      console.log(`  MA twin-relative: skipped (no V daily change)`);
    }

    // ── MA duopoly relative (30d twin spread + fear regime — V8.1 gate input) ──
    if (maHistReturns) {
      output.MA.duopoly_relative = {
        ma_30d_return_pct:          maHistReturns.ma_30d_return_pct,
        v_30d_return_pct:           maHistReturns.v_30d_return_pct,
        spy_30d_return_pct:         maHistReturns.spy_30d_return_pct,
        twin_spread_pp:             maHistReturns.twin_spread_pp,
        twin_dislocation_active:    maHistReturns.twin_dislocation_active,
        duopoly_avg_30d_return_pct: maHistReturns.duopoly_avg_30d_return_pct,
        duopoly_vs_spy_pp:          maHistReturns.duopoly_vs_spy_pp,
        disruption_fear_regime:     maHistReturns.disruption_fear_regime,
      };

      const ts = maHistReturns.twin_spread_pp;
      const tsStr = ts == null ? "—"
        : maHistReturns.twin_dislocation_active ? `MA lagging V by ${(-ts).toFixed(1)}pp/30d (TWIN DISLOCATION ACTIVE — buy setup if no MA-specific break)`
        : ts < 0 ? `MA lagging V by ${(-ts).toFixed(1)}pp/30d (mild)`
        : `MA leading V by ${ts.toFixed(1)}pp/30d`;
      console.log(`  MA duopoly-relative: ${tsStr} | fear regime: ${(maHistReturns.disruption_fear_regime || "—").toUpperCase()}`);
    } else {
      console.log(`  MA duopoly-relative: skipped (no historical returns)`);
      output.MA.duopoly_relative = { ma_30d_return_pct: null, v_30d_return_pct: null, spy_30d_return_pct: null, twin_spread_pp: null, twin_dislocation_active: false, duopoly_avg_30d_return_pct: null, duopoly_vs_spy_pp: null, disruption_fear_regime: null };
    }

    // factor_flow: QUAL vs SPY 30d — reused from LIN's fetch (market-wide quality bid)
    output.MA.factor_flow = {
      qual_vs_spy_30d_pp: linHistReturns?.qual_vs_spy_30d_pp ?? null,
    };

    // MA fundamentals — explicit nulls for fields needing earnings disclosure.
    // LLM web-search prompt sources these as fallback fetch targets.
    output.MA.fundamentals.cross_border_growth_pct        = null;  // earnings release — THE ops metric
    output.MA.fundamentals.gdv_growth_pct                 = null;  // earnings release (gross dollar volume)
    output.MA.fundamentals.switched_txn_growth_pct        = null;  // earnings release (network share read)
    output.MA.fundamentals.vas_growth_pct                 = null;  // earnings release (value-added services net revenue)
    output.MA.fundamentals.vas_share_of_revenue_pct       = null;  // earnings release (~38% baseline)
    output.MA.fundamentals.rebates_incentives_trend       = null;  // categorical: outpacing_gross/in_line/lagging_gross (LLM)
    output.MA.fundamentals.op_margin_pct                  = null;  // adjusted op margin — overrides generic Finnhub field for MA scoring
    output.MA.fundamentals.eps_revisions_30d_pct          = null;  // FactSet/Refinitiv consensus EPS delta 30d
    output.MA.fundamentals.eps_revisions_90d_pct          = null;  // FactSet/Refinitiv consensus EPS delta 90d
    output.MA.fundamentals.buyback_share_reduction_yoy_pct = null; // 10-Q share count YoY (~-2.3% baseline)
    output.MA.fundamentals.stablecoin_strategy_execution  = null;  // categorical: leading/active/reactive/absent (LLM — BVNK, consortium, MTN)
    output.MA.fundamentals.disruption_narrative_phase     = null;  // categorical: narrative_peak/narrative_active/narrative_fading/resolved (LLM)
    output.MA.fundamentals.disruption_fundamental_evidence = null; // categorical: none/anecdotal/measurable/material (LLM)
    output.MA.fundamentals.interchange_regulation_status  = null;  // categorical: dormant/proposed_stalled/advancing/passed (LLM)

    const maCoverage = [
      output.MA.twin_valuation ? "twin-PE" : null,
      output.MA.duopoly_relative?.twin_spread_pp != null ? "twin-30d" : null,
      output.MA.duopoly_relative?.disruption_fear_regime != null ? "fear-regime" : null,
      output.MA.factor_flow?.qual_vs_spy_30d_pp != null ? "QUAL" : null,
    ].filter(Boolean);
    console.log(`  MA v1 sourced: ${maCoverage.length > 0 ? maCoverage.join(", ") : "(none)"} | pending external data: cross-border growth, GDV, switched txns, VAS, rebates trend, op margin, EPS revs, buyback, forward PE, stablecoin/disruption/regulation categoricals`);
  }

  // ── NEW v4.14: ISRG cohort valuation + devices factor (vs MDT/SYK/BSX) ──
  // Surgical-robotics moat compounder, analogous to NOW's premium-multiple
  // cohort pattern. Cohort is large-cap devices — NOT life-science tools
  // (TMO/DHR are a different category in this portfolio).
  // ★ CRITICAL: ISRG carries 60-120% premium to MDT/SYK/BSX as the BASELINE
  //   (category king, ~86% recurring annuity, two-decade moat). This is
  //   structural, not a warning. Absolute PE is never the signal.
  //   Premium <60% = unusual discount = buy; >150% = stretched.
  if (output.ISRG) {
    const isrgPE = output.ISRG.valuation?.trailingPE;
    const mdtPE = auxQuotes.MDT?.pe;
    const sykPE = auxQuotes.SYK?.pe;
    const bsxPE = auxQuotes.BSX?.pe;
    const cohortPEs = [mdtPE, sykPE, bsxPE].filter(p => p != null && p > 0);

    if (isrgPE && cohortPEs.length > 0) {
      const cohortAvg = cohortPEs.reduce((a, b) => a + b, 0) / cohortPEs.length;
      const premiumPct = +(((isrgPE - cohortAvg) / cohortAvg) * 100).toFixed(2);

      output.ISRG.cohort_valuation = {
        isrg_pe: isrgPE,
        mdt_pe: mdtPE ?? null,
        syk_pe: sykPE ?? null,
        bsx_pe: bsxPE ?? null,
        cohort_avg_pe: +cohortAvg.toFixed(2),
        premium_pct: premiumPct,
        cohort_count: cohortPEs.length,
      };

      const zone = premiumPct < 60 ? "UNUSUAL DISCOUNT (BUY)"
        : premiumPct < 90 ? "BELOW MID-PREMIUM (BUY-leaning)"
        : premiumPct < 120 ? "NORMAL PREMIUM"
        : premiumPct < 150 ? "ABOVE NORMAL PREMIUM"
        : "STRETCHED (TRIM)";
      console.log(`  ISRG cohort-valuation: ISRG ${isrgPE}x | MDT ${mdtPE ?? "—"}x | SYK ${sykPE ?? "—"}x | BSX ${bsxPE ?? "—"}x | cohort avg ${cohortAvg.toFixed(1)}x | premium ${premiumPct >= 0 ? "+" : ""}${premiumPct}% (${zone})`);
    } else {
      const reason = !isrgPE ? "no ISRG P/E" : "no cohort P/E (MDT/SYK/BSX unavailable)";
      console.log(`  ISRG cohort-valuation: skipped (${reason})`);
    }

    // ── ISRG cohort-relative (fear rotation: 30d return spread) ────────
    if (isrgHistReturns) {
      output.ISRG.cohort_relative = {
        isrg_30d_return_pct:       isrgHistReturns.isrg_30d_return_pct,
        mdt_30d_return_pct:        isrgHistReturns.mdt_30d_return_pct,
        syk_30d_return_pct:        isrgHistReturns.syk_30d_return_pct,
        bsx_30d_return_pct:        isrgHistReturns.bsx_30d_return_pct,
        cohort_avg_30d_return_pct: isrgHistReturns.cohort_avg_30d_return_pct,
        cohort_rotation_pp:        isrgHistReturns.cohort_rotation_pp,
        cohort_rotation_active:    isrgHistReturns.cohort_rotation_active,
        cohort_count:              isrgHistReturns.cohort_count,
      };

      const rp = isrgHistReturns.cohort_rotation_pp;
      const rpStr = rp == null ? "—"
        : isrgHistReturns.cohort_rotation_active ? `ISRG lagging cohort by ${(-rp).toFixed(1)}pp/30d (FEAR ROTATION ACTIVE — buy setup if no procedure-share evidence)`
        : rp < 0 ? `ISRG lagging cohort by ${(-rp).toFixed(1)}pp/30d (mild)`
        : `ISRG leading cohort by ${rp.toFixed(1)}pp/30d`;
      console.log(`  ISRG cohort-relative: ${rpStr}`);

      // factor_flow: IHI vs SPY 30d (devices sector bid — V8.1 gate input)
      output.ISRG.factor_flow = {
        ihi_vs_spy_30d_pp:  isrgHistReturns.ihi_vs_spy_30d_pp,
        ihi_30d_return_pct: isrgHistReturns.ihi_30d_return_pct,
        spy_30d_return_pct: isrgHistReturns.spy_30d_return_pct,
      };
    } else {
      console.log(`  ISRG cohort-relative: skipped (no historical returns)`);
      output.ISRG.factor_flow = { ihi_vs_spy_30d_pp: null, ihi_30d_return_pct: null, spy_30d_return_pct: null };
    }

    // ISRG fundamentals — explicit nulls for fields needing earnings disclosure.
    // LLM web-search prompt sources these as fallback fetch targets.
    output.ISRG.fundamentals.procedure_growth_pct       = null;  // earnings release — THE ops metric (total procedures YoY)
    output.ISRG.fundamentals.procedure_guide_low_pct    = null;  // current-year dV procedure guide low (2026: 13.5)
    output.ISRG.fundamentals.procedure_guide_high_pct   = null;  // current-year dV procedure guide high (2026: 15.5)
    output.ISRG.fundamentals.dv_placements_qtr          = null;  // earnings release (quarterly dV system placements)
    output.ISRG.fundamentals.dv5_mix_pct                = null;  // earnings release (dV5 share of placements)
    output.ISRG.fundamentals.ion_procedure_growth_pct   = null;  // earnings release (Ion second leg)
    output.ISRG.fundamentals.ion_installed_base         = null;  // earnings release
    output.ISRG.fundamentals.recurring_revenue_pct      = null;  // earnings release (~86% baseline; <84% = mix warning)
    output.ISRG.fundamentals.ia_revenue_growth_pct      = null;  // earnings release (instruments & accessories)
    output.ISRG.fundamentals.installed_base_total       = null;  // earnings release (~11,400 baseline)
    output.ISRG.fundamentals.installed_base_yoy_pct     = null;  // earnings release
    output.ISRG.fundamentals.op_margin_pct              = null;  // non-GAAP op margin — overrides generic Finnhub field for ISRG scoring
    output.ISRG.fundamentals.eps_revisions_30d_pct      = null;  // FactSet/Refinitiv consensus EPS delta 30d
    output.ISRG.fundamentals.eps_revisions_90d_pct      = null;  // FactSet/Refinitiv consensus EPS delta 90d
    output.ISRG.fundamentals.moat_status                = null;  // categorical: intact/probing/eroding/breached (LLM — Hugo/Ottava evidence)
    output.ISRG.fundamentals.instrument_transition_status = null; // categorical: unquantified_fear/quantified_manageable/quantified_material (LLM — 2027 lifespan change)

    const isrgCoverage = [
      output.ISRG.cohort_valuation ? "cohort-PE" : null,
      output.ISRG.cohort_relative?.cohort_rotation_pp != null ? "rotation" : null,
      output.ISRG.factor_flow?.ihi_vs_spy_30d_pp != null ? "IHI" : null,
    ].filter(Boolean);
    console.log(`  ISRG v1 sourced: ${isrgCoverage.length > 0 ? isrgCoverage.join(", ") : "(none)"} | pending external data: procedure growth + guide, dV placements/dV5 mix, Ion, recurring %, I&A growth, installed base, op margin, EPS revs, forward PE, moat/instrument-transition categoricals`);
  }

  // ─── MLM (v4.17) — aggregates-cohort valuation + rotation + materials factor ──
  // Cohort is US CONSTRUCTION AGGREGATES (VMC, CRH, EXP). NOT industrial gases
  // (LIN/APD/AIQUY are a different category in this portfolio).
  // ★ WEIGHTED cohort: VMC .50 / CRH .25 / EXP .25. VMC is the only true
  //   like-for-like pure play; the other two are the breadth check. Weights
  //   renormalize over whichever peers resolved.
  // ★ Zone band is TIGHTER than RDDT's: <-8% = discount; -8% to +10% = normal;
  //   >+18% = rich. Two aggregates franchises should track closely.
  //
  // ★★ CRITICAL — TRAILING-BASIS ARTIFACT GATE ★★
  //   All Finnhub aux metrics are TRAILING P/E. MLM's TTM window carries a
  //   large non-operating gain from the Quikrete asset exchange (trailing ~12.9x
  //   against a ~26.8x forward; TTM profit margin 36.7% EXCEEDS gross margin
  //   28.2%, which operations cannot produce). Left ungated, the premium below
  //   computes near -50% versus the cohort and the inherited zone logic would
  //   stamp it "COMPRESSED (BUY)" — a fabricated signal made of accounting.
  //   Score-engine Guardrail A cannot reach this layer: it keys on FORWARD P/E,
  //   which is LLM-sourced downstream. So the gate lives here. Two aggregates
  //   producers with materially identical business models do not trade at half
  //   each other's multiple; a trailing discount steeper than 35% against a
  //   same-industry cohort is an artifact, not an opportunity.
  if (output.MLM) {
    const mlmPE = output.MLM.valuation?.trailingPE;
    const vmcPE = auxQuotes.VMC?.pe;
    const crhPE = auxQuotes.CRH?.pe;
    const expPE = auxQuotes.EXP?.pe;
    const peerPEs = { VMC: vmcPE, CRH: crhPE, EXP: expPE };
    const { avg: cohortAvgPE, count: peCount } = mlmWeightedCohort(peerPEs);

    if (mlmPE && cohortAvgPE) {
      const premiumPct = +(((mlmPE - cohortAvgPE) / cohortAvgPE) * 100).toFixed(2);
      const artifactSuspected = premiumPct < -35;
      const vmcPremiumPct = (vmcPE && vmcPE > 0)
        ? +(((mlmPE - vmcPE) / vmcPE) * 100).toFixed(2)
        : null;

      output.MLM.cohort_valuation = {
        mlm_pe: mlmPE,
        vmc_pe: vmcPE ?? null,
        crh_pe: crhPE ?? null,
        exp_pe: expPE ?? null,
        cohort_avg_pe: cohortAvgPE,
        cohort_weighting: "VMC .50 / CRH .25 / EXP .25 (renormalized over available)",
        premium_pct: premiumPct,
        mlm_vs_vmc_pct: vmcPremiumPct,
        cohort_count: peCount,
        basis: "trailing",
        // ↓ The gate. FALSE means nothing downstream may read premium_pct as a
        //   valuation signal — the number is emitted for the record only.
        premium_pct_reliable: !artifactSuspected,
        trailing_discount_artifact_suspected: artifactSuspected,
      };

      const zone = artifactSuspected ? "ARTIFACT_SUSPECTED (NOT A BUY — trailing basis contaminated)"
        : premiumPct < -8 ? "DISCOUNT (BUY)"
        : premiumPct <= 10 ? "NORMAL BAND"
        : premiumPct <= 18 ? "ABOVE NORMAL BAND"
        : "RICH (TRIM)";
      console.log(`  MLM cohort-valuation: MLM ${mlmPE}x | VMC ${vmcPE ?? "—"}x | CRH ${crhPE ?? "—"}x | EXP ${expPE ?? "—"}x | weighted cohort ${cohortAvgPE}x | premium ${premiumPct >= 0 ? "+" : ""}${premiumPct}% (${zone}) [trailing basis]`);
      if (artifactSuspected) {
        console.log(`  MLM ⚠⚠ TRAILING-DISCOUNT ARTIFACT GATE FIRED — premium ${premiumPct}% vs same-industry cohort is not credible as valuation.`);
        console.log(`  MLM     Cause: TTM window carries the Quikrete divestiture gain. premium_pct_reliable=false; downstream MUST route to forward PE / EV/EBITDA.`);
      }
    } else {
      const reason = !mlmPE ? "no MLM P/E" : "no cohort P/E (VMC/CRH/EXP unavailable)";
      console.log(`  MLM cohort-valuation: skipped (${reason})`);
    }

    // ── MLM cohort-relative (aggregates rotation: 30d return spread) ────
    if (mlmHistReturns) {
      output.MLM.cohort_relative = {
        mlm_30d_return_pct:        mlmHistReturns.mlm_30d_return_pct,
        vmc_30d_return_pct:        mlmHistReturns.vmc_30d_return_pct,
        crh_30d_return_pct:        mlmHistReturns.crh_30d_return_pct,
        exp_30d_return_pct:        mlmHistReturns.exp_30d_return_pct,
        cohort_avg_30d_return_pct: mlmHistReturns.cohort_avg_30d_return_pct,
        cohort_weighting:          mlmHistReturns.cohort_weighting,
        peer_rotation_pp:          mlmHistReturns.peer_rotation_pp,
        peer_rotation_active:      mlmHistReturns.peer_rotation_active,
        vmc_spread_30d_pp:         mlmHistReturns.vmc_spread_30d_pp,
        vmc_dislocation_active:    mlmHistReturns.vmc_dislocation_active,
        cohort_count:              mlmHistReturns.cohort_count,
      };

      const rp = mlmHistReturns.peer_rotation_pp;
      const rpStr = rp == null ? "—"
        : mlmHistReturns.peer_rotation_active ? `MLM lagging aggregates cohort by ${(-rp).toFixed(1)}pp/30d (ROTATION ACTIVE — buy setup if no organic-volume/pricing print confirms it)`
        : rp < 0 ? `MLM lagging aggregates cohort by ${(-rp).toFixed(1)}pp/30d (mild)`
        : `MLM leading aggregates cohort by ${rp.toFixed(1)}pp/30d`;
      console.log(`  MLM cohort-relative: ${rpStr}`);

      const vs = mlmHistReturns.vmc_spread_30d_pp;
      if (vs != null) {
        console.log(`  MLM twin read: MLM vs VMC ${vs >= 0 ? "+" : ""}${vs}pp/30d${mlmHistReturns.vmc_dislocation_active ? " [TWIN DISLOCATION — the signature MLM setup]" : ""}`);
      }

      // factor_flow: XLB vs SPY 30d (materials sector bid)
      output.MLM.factor_flow = {
        xlb_vs_spy_30d_pp:  mlmHistReturns.xlb_vs_spy_30d_pp,
        xlb_30d_return_pct: mlmHistReturns.xlb_30d_return_pct,
        spy_30d_return_pct: mlmHistReturns.spy_30d_return_pct,
      };
    } else {
      console.log(`  MLM cohort-relative: skipped (no historical returns)`);
      output.MLM.factor_flow = { xlb_vs_spy_30d_pp: null, xlb_30d_return_pct: null, spy_30d_return_pct: null };
    }

    // MLM fundamentals — explicit nulls for fields needing earnings disclosure.
    // LLM web-search prompt sources these as fallback fetch targets.
    // Key names match the mlm-strategy.jsx v1 JSON contract exactly.

    // ⚠ PRICING — the moat, measured directly. mix_adjusted_organic_pricing_pct
    // is THE metric: aggregates have no exchange price, so the ability to raise
    // mix-adjusted organic price IS the local-monopoly test. Below 1% is the
    // cleanest single falsifier in this model.
    output.MLM.fundamentals.mix_adjusted_organic_pricing_pct = null;  // earnings release — THE moat metric
    output.MLM.fundamentals.organic_asp_growth_pct           = null;  // earnings release (organic ASP, mix NOT adjusted)
    output.MLM.fundamentals.reported_asp_usd                 = null;  // earnings release ($/ton) — CONTEXT ONLY
    output.MLM.fundamentals.reported_asp_growth_pct          = null;  // earnings release — CONTEXT ONLY
    // ⚠ REPORTED ASP IS A NULL SIGNAL during M&A integration. Q2 2026 printed
    // -2% reported against +3.7% organic mix-adjusted — the entire gap is
    // acquisition and geographic mix from the Quikrete and New Frontier assets.
    // Scoring the reported figure manufactures a pricing-power break that did
    // not happen. Emitted as a categorical, not null, because this is a known
    // structural property of the current period, not a missing fetch.
    output.MLM.fundamentals.reported_asp_signal_status       = "null_signal_mix_contaminated";

    // VOLUME — the cycle read. Separate from pricing and never conflated with it.
    output.MLM.fundamentals.organic_volume_growth_pct        = null;  // earnings release (organic shipments YoY)
    output.MLM.fundamentals.reported_volume_growth_pct       = null;  // earnings release (incl. acquisitions)
    output.MLM.fundamentals.total_tons_millions              = null;  // earnings release (aggregates shipments)

    // UNIT ECONOMICS — the industry's cleanest margin measure.
    output.MLM.fundamentals.cash_gross_profit_per_ton        = null;  // earnings release ($/ton)
    output.MLM.fundamentals.cogs_per_ton_growth_pct          = null;  // earnings release (incl. pass-through freight)
    output.MLM.fundamentals.cogs_per_ton_growth_ex_freight_pct = null; // earnings release (ex pass-through freight — the real cost read)
    output.MLM.fundamentals.energy_headwind                  = null;  // categorical: severe/moderate/neutral/tailwind
    output.MLM.fundamentals.ebitda_margin_pct                = null;  // earnings release (adjusted EBITDA margin)
    output.MLM.fundamentals.inventory_step_up_charge_musd    = null;  // non-cash purchase-accounting charge ($M) — strip before comparing

    // END MARKETS — scored separately; residential is the weak leg, heavy
    // nonres (data centers, power gen, warehouses) the strong one.
    output.MLM.fundamentals.infrastructure_demand            = null;  // categorical: strong/steady/softening
    output.MLM.fundamentals.heavy_nonres_demand              = null;  // categorical: strong/steady/softening
    output.MLM.fundamentals.residential_demand               = null;  // categorical: strong/steady/softening
    // ⚠ WEATHER IS NOISE, NOT SIGNAL. Aggregates is the most weather-contaminated
    // quarterly print in this book. Heavy Texas/Southeast rain suppressed Q2 2026
    // volumes and ran into July. The downstream prompt forbids reading a
    // weather-driven volume miss as demand destruction.
    output.MLM.fundamentals.weather_impact_flag              = null;  // categorical: material_headwind/modest/none/tailwind

    output.MLM.fundamentals.eps_revisions_30d_pct            = null;  // FactSet/Refinitiv consensus EPS delta 30d
    output.MLM.fundamentals.eps_revisions_90d_pct            = null;  // FactSet/Refinitiv consensus EPS delta 90d
    output.MLM.fundamentals.fy_revenue_guide_action          = null;  // categorical: raised/reaffirmed/cut
    output.MLM.fundamentals.fy_ebitda_guide_action           = null;  // categorical: raised/reaffirmed/cut

    // ── VALUATION (LLM-sourced; forward basis is NOT available from Finnhub) ──
    // ⚠ forward_pe is the load-bearing multiple for this name precisely because
    // trailing is contaminated. forward_pe_consensus_basis records whether
    // sell-side consensus includes LNA — if it cannot be established, the VMC
    // forward-PE comparison must route through EV/EBITDA instead.
    output.MLM.fundamentals.forward_pe                       = null;  // LLM-sourced (Finnhub aux metrics are trailing only)
    output.MLM.fundamentals.forward_pe_consensus_basis       = null;  // categorical: standalone/pro_forma/mixed_or_unknown
    output.MLM.fundamentals.ev_ebitda                        = null;  // LLM-sourced
    output.MLM.fundamentals.ev_ebitda_basis                  = null;  // categorical: standalone_trailing/standalone_forward/pro_forma_forward
    output.MLM.fundamentals.pro_forma_ev_ebitda              = null;  // LLM-sourced — BOTH legs forward or null
    output.MLM.fundamentals.pro_forma_basis_consistent       = null;  // boolean — mixed-basis multiples return null, never a number

    // ── FEDERAL FUNDING REGIME — the dominant macro binary for this name ──────
    // IIJA authorizations expire 2026-09-30. Without reauthorization, formula
    // programs revert to pre-IIJA baseline in FY2027 (~$28B/yr cut).
    // ⚠ CALIBRATION: "short_term_extension" is the NEUTRAL regime, not a
    // contraction. Twelve extensions followed TEA-21 and ten followed
    // SAFETEA-LU — patches are the historical rule, and the base case is not a
    // downgrade. This is a config-level categorical, not an API field.
    // v4.18: POPULATED from the human-maintained config above, not null.
    // These are the only MLM fields this file sets from a constant rather than
    // an API — see the MLM_FEDERAL_AUTHORIZATION_STATUS block for why, and for
    // the calibration note that short_term_extension is the BASE CASE.
    const mlmRegime = mlmFundingRegime();
    output.MLM.fundamentals.federal_authorization_status     = mlmRegime.status;
    output.MLM.fundamentals.days_to_authorization_expiry     = mlmRegime.days;
    output.MLM.fundamentals.state_dot_budget_trend           = mlmRegime.trend;
    const regimeLabel = mlmRegime.status === "multiyear_enacted_at_or_above_iija" ? "funded"
      : (mlmRegime.status === "multiyear_enacted_below_iija" || mlmRegime.status === "lapsed") ? "unfunded"
      : mlmRegime.trend === "accelerating" ? "funded"
      : mlmRegime.trend === "contracting" ? "unfunded"
      : "neutral";
    console.log(`  MLM funding regime: ${mlmRegime.status} + state DOT ${mlmRegime.trend} → engine regime "${regimeLabel}" | ${mlmRegime.days}d to authorization expiry (HUMAN-MAINTAINED CONSTANT — review when the statute changes)`);

    // ── LNA (Lhoist North America) — TREATED AS A KNOWN FORWARD EVENT ─────────
    // All regulatory approvals received 2026-08-05; $6.5B notes priced
    // 2026-08-12. The model scores PRO-FORMA from day one rather than waiting
    // for close. $13.5B EV ($7.0B cash + $6.5B stock), $786M LNA adj EBITDA for
    // TTM ended 2025-12-31, ~$85M run-rate synergies, ~3.7x combined net
    // leverage at close targeting sub-2.5x within 24 months.
    // ⚠ Leverage is scored against the GLIDEPATH, never the level.
    // ⚠ Synergies are credited at ZERO until disclosed as realized.
    // ⚠ If ma_integration_state becomes "terminated", every field above reverts
    //    to standalone basis and the model re-scores from scratch.
    output.MLM.fundamentals.ma_integration_state             = null;  // categorical: announced/approved_financed/integrating/closed/complete/terminated
    output.MLM.fundamentals.pro_forma_net_leverage           = null;  // x (combined net debt / combined adj EBITDA)
    output.MLM.fundamentals.delever_glidepath_status         = null;  // categorical: ahead/on_track/behind/not_yet_measurable
    output.MLM.fundamentals.lna_synergies_credited_musd      = null;  // $M — 0 until disclosed as realized

    // ⚠ NET share count change, NEGATIVE = buyback. This is the INVERSE of
    // RDDT's position: MLM is down ~1.1% YoY and genuinely satisfies the
    // portfolio's aggressive-buyback criterion. But $6.5B of stock
    // consideration against a ~$31.6B market cap is material issuance, so
    // pro_forma_share_count_change_pct books that now rather than being
    // surprised at close.
    output.MLM.fundamentals.share_count_change_yoy_pct       = null;  // NEGATIVE = buyback
    output.MLM.fundamentals.pro_forma_share_count_change_pct = null;  // includes LNA stock consideration

    output.MLM.fundamentals.reserve_tons_millions            = null;  // permitted reserves — the actual moat, slow-moving
    output.MLM.fundamentals.reserve_life_years               = null;  // years at current extraction rate
    output.MLM.fundamentals.roic_pct                         = null;  // see distortion flag below
    output.MLM.fundamentals.wacc_pct                         = null;
    // ⚠ ROIC (~6.7%) sits below WACC (~9.1%), but the denominator was just
    // inflated by acquisitions whose earnings are not yet in the numerator.
    // Emitted as TRUE (not null) because this is a known structural property of
    // the current period, not a missing fetch. Flag it; do not score it as a
    // quality break while integration is in progress.
    output.MLM.fundamentals.roic_denominator_distorted       = true;

    const mlmCoverage = [
      output.MLM.cohort_valuation ? (output.MLM.cohort_valuation.premium_pct_reliable ? "cohort-PE(trailing)" : "cohort-PE(trailing, GATED)") : null,
      output.MLM.cohort_relative?.peer_rotation_pp != null ? "rotation" : null,
      output.MLM.cohort_relative?.vmc_spread_30d_pp != null ? "VMC-twin" : null,
      output.MLM.factor_flow?.xlb_vs_spy_30d_pp != null ? "XLB" : null,
    ].filter(Boolean);
    console.log(`  MLM v1 sourced: ${mlmCoverage.length > 0 ? mlmCoverage.join(", ") : "(none)"} | pending external data: mix-adjusted organic pricing, organic/reported volume, cash GP per ton, COGS/ton, end-market split, weather flag, forward PE + EV/EBITDA (+ basis tags), federal authorization + state DOT, LNA pro-forma + glidepath, NET share count`);
    console.log(`  MLM ⚠ trailing P/E is DIVESTITURE-GAIN CONTAMINATED (Quikrete exchange in TTM) — downstream must score on forward PE / EV/EBITDA`);
    console.log(`  MLM ⚠ reported ASP is MIX-CONTAMINATED during integration — score mix-adjusted organic pricing only`);
  }

  // ─── UBER (v4.19) — marketplace-cohort valuation + rotation + consumer factor ──
  // Cohort is CONSUMER MARKETPLACES (DASH, LYFT, GRAB). NOT Waymo or Tesla —
  // those are AV-supply counterparties in this model, not peers — and NOT the
  // industrials UBER shares XLI with.
  // ★ WEIGHTED cohort: DASH .50 / LYFT .25 / GRAB .25, renormalized over
  //   whichever peers resolved. Non-positive P/Es are excluded before weighting.
  //
  // ★★ CRITICAL — TRAILING COHORT P/E IS PERMANENTLY GATED ★★
  //   Every leg is a GAAP trailing multiple, and legs on both sides are
  //   contaminated by construction:
  //     • UBER: TTM GAAP net income (~$9.58B) carries a $4.9B tax valuation-
  //       allowance release (rolls off at the 2026-11-04 print) AND equity-stake
  //       revaluation swings of roughly ±$1.5B every quarter (+1.5, -1.6, -1.5,
  //       +1.6 across the last four). The revaluations never roll off — they
  //       are permanent noise in GAAP EPS.
  //     • LYFT: trailing P/E ~2.3x on a tax-benefit artifact (net income far
  //       above negative operating income) — the same species.
  //   MLM's gate keys on the SIZE of the discount. This one cannot: the
  //   contamination runs in both directions, so no threshold separates signal
  //   from noise. premium_pct is emitted for the record only and
  //   premium_pct_reliable is hard FALSE. The forward-basis peer read is
  //   LLM-sourced downstream and is SECONDARY even there — it can confirm a
  //   strategic score, never carry one.
  if (output.UBER) {
    const uberPE = output.UBER.valuation?.trailingPE;
    const dashPE = auxQuotes.DASH?.pe;
    const lyftPE = auxQuotes.LYFT?.pe;
    const grabPE = auxQuotes.GRAB?.pe;
    const pos = v => (v != null && v > 0 ? v : null);
    const { avg: cohortAvgPE, count: peCount } = uberWeightedCohort({
      DASH: pos(dashPE), LYFT: pos(lyftPE), GRAB: pos(grabPE),
    });

    if (uberPE && uberPE > 0 && cohortAvgPE) {
      const premiumPct = +(((uberPE - cohortAvgPE) / cohortAvgPE) * 100).toFixed(2);
      const dashPremiumPct = pos(dashPE)
        ? +(((uberPE - dashPE) / dashPE) * 100).toFixed(2)
        : null;

      output.UBER.cohort_valuation = {
        uber_pe: uberPE,
        dash_pe: dashPE ?? null,
        lyft_pe: lyftPE ?? null,
        grab_pe: grabPE ?? null,
        cohort_avg_pe: cohortAvgPE,
        cohort_weighting: "DASH .50 / LYFT .25 / GRAB .25 (renormalized over available)",
        premium_pct: premiumPct,
        uber_vs_dash_pct: dashPremiumPct,
        cohort_count: peCount,
        basis: "trailing_gaap",
        // ↓ The gate. Hard FALSE: nothing downstream may read premium_pct as a
        //   valuation signal for this name — the number is the record only.
        premium_pct_reliable: false,
        unreliable_reason: "gaap_trailing_contaminated_both_legs",
      };

      console.log(`  UBER cohort-valuation: UBER ${uberPE}x | DASH ${dashPE ?? "—"}x | LYFT ${lyftPE ?? "—"}x | GRAB ${grabPE ?? "—"}x | weighted cohort ${cohortAvgPE}x | premium ${premiumPct >= 0 ? "+" : ""}${premiumPct}% (GATED — record only, GAAP trailing on both sides) [trailing basis]`);
    } else {
      const reason = !(uberPE && uberPE > 0) ? "no usable UBER P/E" : "no cohort P/E (DASH/LYFT/GRAB unavailable)";
      console.log(`  UBER cohort-valuation: skipped (${reason})`);
    }

    // ── UBER cohort-relative (marketplace rotation: 30d return spread) ──────
    if (uberHistReturns) {
      output.UBER.cohort_relative = {
        uber_30d_return_pct:       uberHistReturns.uber_30d_return_pct,
        dash_30d_return_pct:       uberHistReturns.dash_30d_return_pct,
        lyft_30d_return_pct:       uberHistReturns.lyft_30d_return_pct,
        grab_30d_return_pct:       uberHistReturns.grab_30d_return_pct,
        cohort_avg_30d_return_pct: uberHistReturns.cohort_avg_30d_return_pct,
        cohort_weighting:          uberHistReturns.cohort_weighting,
        peer_rotation_pp:          uberHistReturns.peer_rotation_pp,
        peer_rotation_active:      uberHistReturns.peer_rotation_active,
        dash_spread_30d_pp:        uberHistReturns.dash_spread_30d_pp,
        cohort_count:              uberHistReturns.cohort_count,
      };

      const rp = uberHistReturns.peer_rotation_pp;
      const rpStr = rp == null ? "—"
        : uberHistReturns.peer_rotation_active ? `UBER lagging marketplace cohort by ${(-rp).toFixed(1)}pp/30d (ROTATION ACTIVE — buy setup if no Uber operating print confirms it)`
        : rp < 0 ? `UBER lagging marketplace cohort by ${(-rp).toFixed(1)}pp/30d (mild)`
        : `UBER leading marketplace cohort by ${rp.toFixed(1)}pp/30d`;
      console.log(`  UBER cohort-relative: ${rpStr}`);

      // factor_flow: XLY vs SPY 30d (consumer factor bid)
      output.UBER.factor_flow = {
        xly_vs_spy_30d_pp:  uberHistReturns.xly_vs_spy_30d_pp,
        xly_30d_return_pct: uberHistReturns.xly_30d_return_pct,
        spy_30d_return_pct: uberHistReturns.spy_30d_return_pct,
      };

      // tactical_extras: the AV-headline-shock PRICE screen (attribution is LLM)
      output.UBER.tactical_extras = {
        worst_1d_return_5s_pct:    uberHistReturns.worst_1d_return_5s_pct,
        worst_1d_date:             uberHistReturns.worst_1d_date,
        spy_same_day_return_pct:   uberHistReturns.spy_same_day_return_pct,
        worst_1d_on_known_print:   uberHistReturns.worst_1d_on_known_print,
        av_shock_candidate_active: uberHistReturns.av_shock_candidate_active,
      };
      if (uberHistReturns.av_shock_candidate_active) {
        console.log(`  UBER AV-shock screen: ${uberHistReturns.worst_1d_return_5s_pct}% on ${uberHistReturns.worst_1d_date} (SPY ${uberHistReturns.spy_same_day_return_pct ?? "—"}%) — CANDIDATE; downstream must attribute it before it counts as the signature setup`);
      }
    } else {
      console.log(`  UBER cohort-relative: skipped (no historical returns)`);
      output.UBER.factor_flow = { xly_vs_spy_30d_pp: null, xly_30d_return_pct: null, spy_30d_return_pct: null };
      output.UBER.tactical_extras = {
        worst_1d_return_5s_pct: null, worst_1d_date: null, spy_same_day_return_pct: null,
        worst_1d_on_known_print: null, av_shock_candidate_active: null,
      };
    }

    // UBER fundamentals — explicit nulls for fields needing earnings disclosure
    // or consensus data. LLM web-search prompt sources these as fallback fetch
    // targets. Key names match the uber-strategy.jsx v1 JSON contract exactly.
    const uberCfg = uberConfigRegime();

    // ── DEMAND ENGINE — constant currency is the operating truth ─────────────
    output.UBER.fundamentals.gross_bookings_growth_cc_pct       = null;  // earnings release (Q2'26: +22%)
    output.UBER.fundamentals.gross_bookings_growth_reported_pct = null;  // earnings release — context (Q2'26: +24%)
    // ⚠ THE CANARY. Mobility GB cc growth below 12% while Delivery holds is the
    // AV-disintermediation signature and the cleanest falsifier in this model.
    output.UBER.fundamentals.mobility_gb_growth_cc_pct          = null;  // earnings release (Q2'26: +20%)
    output.UBER.fundamentals.delivery_gb_growth_cc_pct          = null;  // earnings release (Q2'26: +25%)
    output.UBER.fundamentals.trips_growth_pct                   = null;  // earnings release (Q2'26: +18%)
    output.UBER.fundamentals.mapcs_millions                     = null;  // earnings release (Q2'26: 208)
    output.UBER.fundamentals.mapcs_growth_pct                   = null;  // earnings release (Q2'26: +16%)

    // ── MARGIN — Adj EBITDA on BOOKINGS, not on revenue ──────────────────────
    output.UBER.fundamentals.adj_ebitda_musd                    = null;  // earnings release (Q2'26: 2,819)
    output.UBER.fundamentals.adj_ebitda_pct_gb                  = null;  // earnings release (Q2'26: 4.9 vs 4.5)
    output.UBER.fundamentals.mobility_segment_oi_growth_pct     = null;  // earnings release (Q2'26: +28%)
    output.UBER.fundamentals.delivery_segment_oi_growth_pct     = null;  // earnings release (Q2'26: +38%)
    output.UBER.fundamentals.driver_incentive_pressure          = null;  // categorical: elevated/normal/easing (LLM)

    // ── REVENUE — CONTEXT ONLY ───────────────────────────────────────────────
    output.UBER.fundamentals.reported_revenue_growth_pct        = null;  // earnings release — NOT scored
    output.UBER.fundamentals.business_model_drag_pp             = null;  // earnings release (Q2'26: 8pp)
    // ⚠ REPORTED REVENUE IS A NULL SIGNAL while business-model changes are
    // disclosed: Q2'26 revenue growth lost 8pp to them, and Mobility revenue
    // rose 1% on Mobility bookings up 22%. Emitted as a categorical, not null —
    // a known property of the period (the MLM reported_asp precedent).
    output.UBER.fundamentals.revenue_signal_status              = "null_signal_business_model_contaminated";

    output.UBER.fundamentals.eps_revisions_30d_pct              = null;  // FactSet/Refinitiv consensus EPS delta 30d
    output.UBER.fundamentals.eps_revisions_90d_pct              = null;  // FactSet/Refinitiv consensus EPS delta 90d
    output.UBER.fundamentals.guide_vs_consensus                 = null;  // categorical: above/inline/below

    // ── VALUATION (LLM-sourced; forward and adjusted bases are not available
    // from Finnhub, whose aux metrics are GAAP trailing only) ─────────────────
    // ⚠ GAAP trailing P/E is NEVER scored for this name (Guardrail A) — tax
    // release plus permanent equity-revaluation noise. Structural, non-null.
    output.UBER.fundamentals.gaap_pe_signal_status              = "null_signal_gaap_contaminated";
    output.UBER.fundamentals.tax_release_in_ttm                 = uberCfg.taxReleaseInTtm;  // computed from the date (see config)
    output.UBER.fundamentals.forward_pe_non_gaap                = null;  // LLM-sourced
    output.UBER.fundamentals.non_gaap_eps_sbc_treatment         = null;  // categorical: sbc_deducted/sbc_excluded/unknown
    output.UBER.fundamentals.ev_adj_ebitda                      = null;  // LLM-sourced — Adj EBITDA EXCLUDES SBC
    output.UBER.fundamentals.ev_adj_ebitda_basis                = null;  // categorical: adjusted_sbc_excluded_trailing/_forward
    output.UBER.fundamentals.ev_adj_ebitda_less_sbc             = null;  // LLM-sourced — same EV over (Adj EBITDA − SBC)
    output.UBER.fundamentals.ev_gaap_ebitda                     = null;  // LLM-sourced — NEVER compared against an adjusted figure
    // ⚠ OWNER FCF — the flagship strategic lens. Headline FCF excludes SBC
    // (~$1.94B TTM); owner FCF = FCF − SBC, yield on market cap.
    output.UBER.fundamentals.fcf_ttm_busd                       = null;  // $B
    output.UBER.fundamentals.sbc_ttm_busd                       = null;  // $B
    output.UBER.fundamentals.owner_fcf_yield_pct                = null;  // %

    // ── AV SUPPLY REGIME — the structural driver. v4.19: POPULATED from the
    // human-maintained config above, not null. ──────────────────────────────────
    output.UBER.fundamentals.av_supply_regime_state             = uberCfg.avState;
    output.UBER.fundamentals.tier1_operators_direct_only        = null;  // LLM — count
    output.UBER.fundamentals.tier1_operators_on_uber            = null;  // LLM — count
    output.UBER.fundamentals.exclusive_pipeline_status          = null;  // categorical: on_track/slipping/not_yet_measurable (Rivian, Lucid/Nuro)
    output.UBER.fundamentals.av_headline_shock_active           = null;  // LLM attribution of tactical_extras.av_shock_candidate_active

    // ── DELIVERY HERO — PENDING, scored STANDALONE until closed ──────────────
    // ⚠ Leverage is scored against the stated <2x gross ceiling, not the level.
    // ⚠ No synergies credited — none are quantified in the offer materials.
    output.UBER.fundamentals.dh_offer_state                     = uberCfg.dhState;
    output.UBER.fundamentals.dh_basis_scored                    = uberCfg.dhBasisScored;
    output.UBER.fundamentals.dh_acceptance_pct                  = null;  // published acceptance level
    output.UBER.fundamentals.gross_leverage                     = null;  // x — gross debt / Adj EBITDA

    // ⚠ NET share count change, NEGATIVE = buyback. Scored on the count, never
    // on gross dollars — repurchase pace slowed sharply as capital went to the
    // Delivery Hero stake while the count kept falling.
    output.UBER.fundamentals.share_count_change_yoy_pct         = null;  // NEGATIVE = buyback (2026-10: -2.28%)
    output.UBER.fundamentals.buyback_pace                       = null;  // categorical: accelerating/steady/slowing
    output.UBER.fundamentals.insider_buying_recent              = null;  // boolean — open-market buys, last 90 days
    output.UBER.fundamentals.roic_pct                           = null;
    // ⚠ ROIC (~19% GAAP) inherits Guardrail A's contamination in the numerator.
    // Emitted TRUE (not null): the revaluation noise is structural, not a gap.
    output.UBER.fundamentals.roic_gaap_inflated                 = true;

    console.log(`  UBER AV supply regime: ${uberCfg.avState ?? "INVALID"} → engine regime "${uberCfg.regime}" | last reviewed ${UBER_AV_SUPPLY_LAST_REVIEWED} (${uberCfg.reviewedDaysAgo}d ago) (HUMAN-MAINTAINED CONSTANT — review on AV announcements and each print)`);
    console.log(`  UBER Delivery Hero: ${uberCfg.dhState ?? "INVALID"} → scored ${uberCfg.dhBasisScored} | acceptance period ends ${UBER_DH_ACCEPTANCE_END} (HUMAN-MAINTAINED CONSTANT)`);

    const uberCoverage = [
      output.UBER.cohort_valuation ? "cohort-PE(trailing, GATED)" : null,
      output.UBER.cohort_relative?.peer_rotation_pp != null ? "rotation" : null,
      output.UBER.cohort_relative?.dash_spread_30d_pp != null ? "DASH-spread" : null,
      output.UBER.factor_flow?.xly_vs_spy_30d_pp != null ? "XLY" : null,
      output.UBER.tactical_extras?.worst_1d_return_5s_pct != null ? "AV-shock-screen" : null,
    ].filter(Boolean);
    console.log(`  UBER v1 sourced: ${uberCoverage.length > 0 ? uberCoverage.join(", ") : "(none)"} | pending external data: constant-currency bookings + Mobility canary, trips/MAPCs, Adj EBITDA % GB, segment OI, incentive pressure, forward PE + EV/Adj EBITDA (+ basis tags), owner FCF, AV pipeline + shock attribution, DH acceptance, gross leverage, NET share count`);
    console.log(`  UBER ⚠ GAAP trailing P/E is TAX-RELEASE + REVALUATION CONTAMINATED — never scored; downstream routes to owner FCF / non-GAAP forward PE / EV/Adj EBITDA`);
    if (uberCfg.taxReleaseInTtm) {
      console.log(`  UBER ⚠ CALENDAR TRAP: the $4.9B tax release leaves the TTM at the ${UBER_Q3_2026_PRINT_DATE} print (${uberCfg.daysToQ3Print}d) — trailing P/E will roughly double with no change in the business`);
    }
    console.log(`  UBER ⚠ reported revenue is BUSINESS-MODEL CONTAMINATED — score constant-currency bookings only`);
  }

  // ─── CVX (v4.20) — oil regime + twin valuation + twin/energy relative ─────
  // TWIN is XOM. SHEL/TTE are a structural-discount REFERENCE, never a cohort
  // average CVX is scored against. XLE is the sector factor.
  //
  // ★★ CRITICAL — TRAILING TWIN P/E IS PERMANENTLY GATED ★★
  //   Both legs are trailing GAAP on windfall-oil earnings with the same Q3'25
  //   roll-off on the same date, and CVX's leg is further depressed by the Hess
  //   purchase-accounting DD&A step-up, which biases its trailing premium UP
  //   for reasons unrelated to value. premium_pct is emitted for the record and
  //   premium_pct_reliable is hard FALSE. The model's twin read is FORWARD P/E,
  //   LLM-sourced, and secondary even there.
  if (output.CVX) {
    const todayISO = new Date().toISOString().split("T")[0];

    // ── Oil-price regime (the composite-weight driver) ──────────────────────
    const brentSpot = cvxDeck?.brent?.spot ?? null;
    const regime = cvxOilRegime(brentSpot);
    const wti = macro.wti ?? null;
    output.CVX.oil_regime = {
      brent_spot:          brentSpot,
      brent_spot_date:     cvxDeck?.brent?.spot_date ?? null,
      brent_spot_stale:    cvxDeck?.brent?.stale ?? null,
      brent_source:        "FRED DCOILBRENTEU (EIA daily spot, ~1 week lag)",
      deck_brent:          CVX_DECK_BRENT,
      deck_deviation_pct:  regime.deck_deviation_pct,
      oil_price_regime:    regime.oil_price_regime,
      regime_direction:    regime.regime_direction,
      driver_missing:      regime.driver_missing,
      wti_spot:            wti,
      brent_wti_spread:    brentSpot != null && wti != null ? +(brentSpot - wti).toFixed(2) : null,
      henry_hub_spot:      cvxDeck?.henry_hub?.spot ?? null,
      henry_hub_spot_date: cvxDeck?.henry_hub?.spot_date ?? null,
    };
    if (regime.driver_missing) {
      console.log(`  CVX oil regime: ✗ NO BRENT — TRANSITIONAL fallback (base 20/35/45), driver_missing TRUE`);
    } else {
      console.log(`  CVX oil regime: Brent $${brentSpot} (${output.CVX.oil_regime.brent_spot_date}${output.CVX.oil_regime.brent_spot_stale ? ", STALE" : ""}) vs $${CVX_DECK_BRENT} deck = ${regime.deck_deviation_pct >= 0 ? "+" : ""}${regime.deck_deviation_pct}% → ${regime.oil_price_regime.toUpperCase()}${regime.oil_price_regime !== "anchored" ? `-${regime.regime_direction.toUpperCase()}` : ""} | Brent–WTI ${output.CVX.oil_regime.brent_wti_spread ?? "—"}`);
    }

    // ── Twin valuation (trailing — GATED, record only) ──────────────────────
    const cvxPE = output.CVX.valuation?.trailingPE;
    const xomPE = auxQuotes.XOM?.pe;
    const shelPE = auxQuotes.SHEL?.pe;
    const ttePE = auxQuotes.TTE?.pe;
    const pos = v => (v != null && v > 0 ? v : null);
    if (pos(cvxPE) && pos(xomPE)) {
      const premiumPct = +(((cvxPE - xomPE) / xomPE) * 100).toFixed(2);
      const euVals = [pos(shelPE), pos(ttePE)].filter(v => v != null);
      const euAvg = euVals.length ? +(euVals.reduce((a, b) => a + b, 0) / euVals.length).toFixed(2) : null;
      output.CVX.twin_valuation = {
        cvx_pe: cvxPE,
        xom_pe: xomPE,
        premium_pct: premiumPct,
        basis: "trailing_gaap",
        // ↓ The gate. Hard FALSE: nothing downstream may read premium_pct as a
        //   valuation signal for this name — the number is the record only.
        premium_pct_reliable: false,
        unreliable_reason: "trailing_gaap_windfall_and_hess_dda_step_up",
        reference_shel_pe: shelPE ?? null,
        reference_tte_pe: ttePE ?? null,
        reference_european_avg_pe: euAvg,
        reference_note: "structural-discount reference only — never scored",
      };
      console.log(`  CVX twin-valuation: CVX ${cvxPE}x | XOM ${xomPE}x | premium ${premiumPct >= 0 ? "+" : ""}${premiumPct}% (GATED — record only, trailing GAAP) | Europe ref ${euAvg ?? "—"}x [trailing basis]`);
    } else {
      const reason = !pos(cvxPE) ? "no usable CVX P/E" : "no usable XOM P/E";
      console.log(`  CVX twin-valuation: skipped (${reason})`);
    }

    // ── Twin relative (daily CVX − XOM spread) ──────────────────────────────
    const cvxChange = output.CVX.price?.change_pct;
    const xomChange = auxQuotes.XOM?.change_pct;
    if (cvxChange != null && xomChange != null) {
      const spread = +(cvxChange - xomChange).toFixed(3);
      output.CVX.twin_relative = {
        cvx_change_pct: cvxChange,
        xom_change_pct: xomChange,
        xom_price: auxQuotes.XOM?.price ?? null,
        relative_spread_pp: spread,
      };
      const twinStr = spread > 0.5 ? `CVX outperforming XOM by ${spread}pp`
        : spread < -0.5 ? `XOM outperforming CVX by ${(-spread).toFixed(2)}pp (twin-divergence watch)`
        : "inline";
      console.log(`  CVX twin-relative: ${twinStr}`);
    } else {
      console.log(`  CVX twin-relative: skipped (no XOM daily change)`);
    }

    // ── 30d twin spread, European reference, energy factor, air-pocket screen ──
    if (cvxHistReturns) {
      output.CVX.cohort_relative = {
        cvx_30d_return_pct:          cvxHistReturns.cvx_30d_return_pct,
        xom_30d_return_pct:          cvxHistReturns.xom_30d_return_pct,
        shel_30d_return_pct:         cvxHistReturns.shel_30d_return_pct,
        tte_30d_return_pct:          cvxHistReturns.tte_30d_return_pct,
        xom_spread_30d_pp:           cvxHistReturns.xom_spread_30d_pp,
        twin_dislocation_active:     cvxHistReturns.twin_dislocation_active,
        european_avg_30d_return_pct: cvxHistReturns.european_avg_30d_return_pct,
        european_count:              cvxHistReturns.european_count,
      };
      output.CVX.factor_flow = {
        xle_vs_spy_30d_pp:  cvxHistReturns.xle_vs_spy_30d_pp,
        xle_30d_return_pct: cvxHistReturns.xle_30d_return_pct,
        spy_30d_return_pct: cvxHistReturns.spy_30d_return_pct,
        energy_factor_bid:  cvxHistReturns.energy_factor_bid,
      };
      output.CVX.tactical_extras = {
        largest_1d_move_5s_pct:      cvxHistReturns.largest_1d_move_5s_pct,
        largest_1d_date:             cvxHistReturns.largest_1d_date,
        largest_1d_direction:        cvxHistReturns.largest_1d_direction,
        xle_same_day_return_pct:     cvxHistReturns.xle_same_day_return_pct,
        idiosyncratic_pp:            cvxHistReturns.idiosyncratic_pp,
        largest_1d_on_known_print:   cvxHistReturns.largest_1d_on_known_print,
        air_pocket_candidate_active: cvxHistReturns.air_pocket_candidate_active,
      };

      const ts = cvxHistReturns.xom_spread_30d_pp;
      const tsStr = ts == null ? "—"
        : cvxHistReturns.twin_dislocation_active ? `CVX lagging XOM by ${(-ts).toFixed(1)}pp/30d (TWIN DISLOCATION ACTIVE — buy setup if no Chevron-specific event)`
        : ts < 0 ? `CVX lagging XOM by ${(-ts).toFixed(1)}pp/30d (mild)`
        : `CVX leading XOM by ${ts.toFixed(1)}pp/30d`;
      console.log(`  CVX twin 30d: ${tsStr}`);
      if (cvxHistReturns.air_pocket_candidate_active) {
        console.log(`  CVX air-pocket screen: ${cvxHistReturns.largest_1d_move_5s_pct}% on ${cvxHistReturns.largest_1d_date} (XLE ${cvxHistReturns.xle_same_day_return_pct ?? "—"}%) — CANDIDATE; downstream must classify it, and a de-escalation drop in a dislocated-high regime is NOT a buy`);
      }
    } else {
      console.log(`  CVX twin 30d: skipped (no historical returns)`);
      output.CVX.cohort_relative = {
        cvx_30d_return_pct: null, xom_30d_return_pct: null, shel_30d_return_pct: null, tte_30d_return_pct: null,
        xom_spread_30d_pp: null, twin_dislocation_active: false, european_avg_30d_return_pct: null, european_count: 0,
      };
      output.CVX.factor_flow = { xle_vs_spy_30d_pp: null, xle_30d_return_pct: null, spy_30d_return_pct: null, energy_factor_bid: null };
      output.CVX.tactical_extras = {
        largest_1d_move_5s_pct: null, largest_1d_date: null, largest_1d_direction: null, xle_same_day_return_pct: null,
        idiosyncratic_pp: null, largest_1d_on_known_print: null, air_pocket_candidate_active: null,
      };
    }

    // CVX fundamentals — explicit nulls for fields needing earnings disclosure
    // or consensus data. LLM web-search prompt sources these as fallback fetch
    // targets. Key names match the cvx-strategy.jsx v1 JSON contract exactly.
    const ttmWindow = cvxDeck?.window ?? cvxTtmWindow(todayISO);
    const anchored = regime.oil_price_regime === "anchored";
    const mcapM = output.CVX.valuation?.marketCap;

    // ── OIL REGIME + NORMALIZATION INPUTS (computed, non-null when FRED answers) ──
    output.CVX.fundamentals.brent_spot                    = brentSpot;
    output.CVX.fundamentals.deck_deviation_pct            = regime.deck_deviation_pct;
    output.CVX.fundamentals.oil_price_regime              = regime.oil_price_regime;
    output.CVX.fundamentals.regime_direction              = regime.regime_direction;
    output.CVX.fundamentals.brent_ttm_avg                 = cvxDeck?.brent?.ttm_avg ?? null;
    output.CVX.fundamentals.henry_hub_ttm_avg             = cvxDeck?.henry_hub?.ttm_avg ?? null;
    output.CVX.fundamentals.henry_hub_basis               = "fred_daily_spot_proxy_for_bid_week";
    output.CVX.fundamentals.ttm_window                    = ttmWindow;
    output.CVX.fundamentals.market_cap_busd               = mcapM != null ? +(mcapM / 1000).toFixed(1) : null;  // Finnhub reports $M
    // ⚠ The deck normalization (adjusted FCF at $70 Brent / $3.50 Henry Hub,
    // downstream vs mid-cycle) needs the two LLM-sourced inputs below and is
    // computed in score-engine, not here.
    output.CVX.fundamentals.adj_fcf_ttm_busd              = null;  // earnings releases — TTM adjusted FCF (Q2'26 TTM ≈ 30.7)
    output.CVX.fundamentals.downstream_earnings_ttm_busd  = null;  // earnings releases — TTM downstream earnings

    // ── POSITIONAL — production vs guide, TCO canary, cash, capital discipline ──
    output.CVX.fundamentals.production_mboed              = null;  // earnings release (Q2'26: 4,070)
    output.CVX.fundamentals.production_vs_guide           = null;  // categorical: above/within/below FY26 3,980–4,100
    output.CVX.fundamentals.production_growth_yoy_pct     = null;  // CONTEXT ONLY — Hess anniversary
    // ⚠ THE CANARY. TCO is ~$6B of Chevron-share FCF at $70 and exits via CPC.
    output.CVX.fundamentals.tco_canary_status             = null;  // categorical: intact/degraded/broken (LLM)
    output.CVX.fundamentals.cpc_export_status             = null;  // categorical: flowing/intermittent/suspended (LLM)
    output.CVX.fundamentals.guyana_status                 = null;  // categorical: on_track/slipping
    output.CVX.fundamentals.cffo_ex_wc_ttm_busd           = null;  // earnings releases (Q2'26 TTM ≈ 45.8)
    output.CVX.fundamentals.capex_ttm_busd                = null;  // earnings releases (Q2'26 TTM ≈ 18.3)
    output.CVX.fundamentals.capex_vs_guide                = null;  // categorical: low_end/mid/high_end/above ($18–19B)
    output.CVX.fundamentals.timing_effects_last_q_busd    = null;  // earnings release / interim 8-K
    output.CVX.fundamentals.working_capital_last_q_busd   = null;  // earnings release
    output.CVX.fundamentals.quarterly_eps_signal_status   = null;  // categorical — LLM, per quarter (material timing/WC → null signal)
    output.CVX.fundamentals.crack_environment             = null;  // categorical: windfall/normal/weak
    output.CVX.fundamentals.next_q_buyback_guide_low_busd = null;  // earnings call (prior guide 2.5)
    output.CVX.fundamentals.next_q_buyback_guide_high_busd = null; // earnings call (prior guide 3.0)
    output.CVX.fundamentals.buyback_guide_trend           = null;  // categorical: raised/held/cut
    output.CVX.fundamentals.eps_revisions_30d_pct         = null;
    output.CVX.fundamentals.eps_revisions_90d_pct         = null;
    // ⚠ Revisions track the strip in a commodity name. Structural, regime-derived.
    output.CVX.fundamentals.revisions_signal_status       = anchored ? "execution" : "commodity_driven";

    // ── STRATEGIC — spot multiples gated; structural categoricals non-null ──
    // ⚠ GAAP trailing P/E is NEVER scored (Guardrail A). Structural, non-null.
    output.CVX.fundamentals.gaap_pe_signal_status         = "null_signal_cycle_contaminated";
    output.CVX.fundamentals.q3_2025_in_ttm                = ttmWindow.includes("2025-09-30");  // computed from the date
    output.CVX.fundamentals.forward_pe_consensus          = null;  // LLM-sourced
    output.CVX.fundamentals.forward_pe_signal_status      = anchored ? "clean" : "spot_contaminated";
    output.CVX.fundamentals.xom_fwd_pe                    = null;  // LLM-sourced — the forward twin read
    output.CVX.fundamentals.breakeven_status              = null;  // categorical: inside/drifting/breach vs <$50
    output.CVX.fundamentals.net_debt_ratio_pct            = null;  // earnings release (Q2'26: 13.1)
    output.CVX.fundamentals.hesm_deconsolidation_state    = null;  // categorical: pending/closed/closed_in_ttm
    output.CVX.fundamentals.net_debt_ratio_ex_deconsolidation_pct = null;
    // ⚠ NET period-end share count, NEGATIVE = buyback (Guardrail C). Clean
    // only when both period ends follow the 2025-07-18 Hess close.
    output.CVX.fundamentals.share_count_change_yoy_pct    = null;  // LLM — period-end counts only
    output.CVX.fundamentals.share_count_base_clean        = cvxShareBaseClean(todayISO);  // computed from the date
    output.CVX.fundamentals.buyback_ttm_busd              = null;  // (Q2'26 TTM ≈ 11.2)
    output.CVX.fundamentals.buyback_vs_range              = null;  // categorical: below/within/above $10–20B
    output.CVX.fundamentals.insider_net_selling_90d       = null;  // boolean
    // ⚠ ROCE (Finnhub ROI proxy above, and Chevron's own 21.4% Q2'26) is
    // spot-inflated while Brent sits far above the deck. Structural.
    output.CVX.fundamentals.roce_spot_inflated            = !anchored && regime.regime_direction === "high";

    const q3In = output.CVX.fundamentals.q3_2025_in_ttm;
    console.log(`  CVX deck inputs: TTM window ${ttmWindow.length ? `${ttmWindow[0]} → ${ttmWindow[ttmWindow.length - 1]}` : "—"} | Brent TTM ${output.CVX.fundamentals.brent_ttm_avg ?? "—"} | Henry Hub TTM ${output.CVX.fundamentals.henry_hub_ttm_avg ?? "—"} (spot proxy) | mcap $${output.CVX.fundamentals.market_cap_busd ?? "—"}B`);
    const cvxCoverage = [
      !regime.driver_missing ? "oil-regime" : null,
      output.CVX.fundamentals.brent_ttm_avg != null ? "Brent-TTM" : null,
      output.CVX.fundamentals.henry_hub_ttm_avg != null ? "HH-TTM" : null,
      output.CVX.twin_valuation ? "twin-PE(trailing, GATED)" : null,
      output.CVX.cohort_relative?.xom_spread_30d_pp != null ? "XOM-spread" : null,
      output.CVX.factor_flow?.xle_vs_spy_30d_pp != null ? "XLE" : null,
      output.CVX.tactical_extras?.largest_1d_move_5s_pct != null ? "air-pocket-screen" : null,
    ].filter(Boolean);
    console.log(`  CVX v1 sourced: ${cvxCoverage.length > 0 ? cvxCoverage.join(", ") : "(none)"} | pending external data: TTM adjusted FCF + downstream earnings (normalization), production vs guide, TCO/CPC canary, CFFO ex-WC, capex vs guide, timing + working capital, buyback guide, forward twin PE, breakeven, net debt ex-HESM, period-end share count`);
    console.log(`  CVX ⚠ GAAP trailing P/E and consensus forward P/E are WINDFALL-CONTAMINATED — never scored; downstream routes to normalized FCF at the $${CVX_DECK_BRENT} / $${CVX_DECK_HENRY_HUB.toFixed(2)} deck`);
    if (q3In) {
      console.log(`  CVX ⚠ CALENDAR TRAP: Q3'25 ($1.82 GAAP on $69 Brent) leaves the TTM after the ${CVX_Q3_2026_PRINT_DATE} print — trailing P/E falls from ~22x toward ~17x with no change in the business`);
    }
    if (!output.CVX.fundamentals.share_count_base_clean) {
      console.log(`  CVX ⚠ HESS ANNIVERSARY: latest period-end share count YoY crosses the ${CVX_HESS_CLOSE_DATE} close (~301M shares issued) — base NOT clean; report, do not score`);
    }
  }

  // ─── NVDA (v4.21) — cycle regime + capex coverage + twin valuation + factor relative ──
  // TWIN is AVGO. AMD/TSM are a REFERENCE, never a cohort average NVDA is scored
  // against. SMH is the factor. The big-four coverage ratio is the strategic lens.
  //
  // ★★ CRITICAL — TRAILING TWIN P/E IS PERMANENTLY GATED ★★
  //   NVDA's trailing GAAP EPS carries gains on equity securities (the marks on
  //   its own customer stakes — ~11% of GAAP net income in Q1–Q2 FY27) and
  //   AVGO's carries VMware acquisition amortization. One leg is inflated, the
  //   other depressed, for reasons unrelated to value. premium_pct is emitted for
  //   the record and premium_pct_reliable is hard FALSE. The model's twin read is
  //   FORWARD P/E, LLM-sourced, and secondary even there.
  if (output.NVDA) {
    const todayISO = new Date().toISOString().split("T")[0];

    // ── Capex cycle regime (the composite-weight driver — per-print config) ──
    const regime = nvdaCycleRegime(todayISO);
    const daysToPrint = nvdaDaysBetween(todayISO, NVDA_NEXT_PRINT_DATE);
    output.NVDA.cycle_regime = {
      guided_sequential_growth_pct: regime.guided_sequential_growth_pct,       // v4.24: PER WEEK
      guided_sequential_growth_raw_pct: regime.guided_sequential_growth_raw_pct, // v4.24: unadjusted, context only
      last_reported_quarter_weeks:  NVDA_LAST_REPORTED_QUARTER_WEEKS,
      next_quarter_weeks:           NVDA_NEXT_Q_WEEKS,
      next_print_confirmed:         NVDA_NEXT_PRINT_CONFIRMED,
      cycle_regime:                 regime.cycle_regime,
      regime_direction:             regime.regime_direction,
      driver_missing:               regime.driver_missing,
      driver_stale:                 regime.driver_stale,
      config_invalid:               regime.config_invalid,
      last_reported_quarter:        NVDA_LAST_REPORTED_QUARTER,
      last_reported_quarter_end:    NVDA_LAST_REPORTED_QUARTER_END,
      last_reported_revenue_busd:   NVDA_LAST_REPORTED_REVENUE_BUSD,
      next_q_guide_midpoint_busd:   NVDA_NEXT_Q_GUIDE_MID_BUSD,
      guide_as_of_print:            NVDA_GUIDE_AS_OF_PRINT,
      next_print_date:              NVDA_NEXT_PRINT_DATE,
      days_to_earnings:             daysToPrint,
      earnings_window_active:       daysToPrint >= -1 && daysToPrint <= NVDA_EARNINGS_WINDOW_DAYS,
      driver_source:                "per_print_config (press release; reviewed 4x/yr on print dates)",
    };
    if (regime.config_invalid) {
      console.log(`  NVDA cycle regime: ✗ INVALID CONFIG — NVDA_LAST_REPORTED_REVENUE_BUSD / NVDA_NEXT_Q_GUIDE_MID_BUSD and both week counts must be > 0. Emitting null (engine falls back to the base triple). Fix the constants.`);
    } else if (regime.driver_stale) {
      console.log(`  NVDA cycle regime: ✗ STALE CONFIG — the ${NVDA_NEXT_PRINT_DATE} print has passed (${-daysToPrint}d ago) but NVDA_GUIDE_AS_OF_PRINT still reads ${NVDA_GUIDE_AS_OF_PRINT}.`);
      console.log(`  NVDA    Emitting the driver NULL — NVDA scores on the base triple (20/35/45) until the four per-print numbers, the as-of date and the next print / reaction dates are updated. It does NOT keep scoring the old regime.`);
    } else {
      console.log(`  NVDA cycle regime: guide $${NVDA_NEXT_Q_GUIDE_MID_BUSD}B vs last reported $${NVDA_LAST_REPORTED_REVENUE_BUSD}B (${NVDA_LAST_REPORTED_QUARTER}) = ${regime.guided_sequential_growth_pct >= 0 ? "+" : ""}${regime.guided_sequential_growth_pct}% sequential → ${regime.cycle_regime.toUpperCase()} | next print ${NVDA_NEXT_PRINT_DATE} (${daysToPrint}d)${output.NVDA.cycle_regime.earnings_window_active ? " — EARNINGS WINDOW ACTIVE, half-size tactical" : ""} [per week: ${NVDA_NEXT_Q_WEEKS} wks guided vs ${NVDA_LAST_REPORTED_QUARTER_WEEKS} reported; unadjusted ${regime.guided_sequential_growth_raw_pct >= 0 ? "+" : ""}${regime.guided_sequential_growth_raw_pct}%]`);
    }

    // ── Capex coverage (the strategic lens — computed from SEC filings) ─────
    if (nvdaCoverage) {
      output.NVDA.capex_coverage = {
        capex_coverage_ratio:         nvdaCoverage.capex_coverage_ratio,
        coverage_partial:             nvdaCoverage.coverage_partial,
        coverage_zone:                nvdaCoverage.coverage_zone,
        big4_ocf_ttm_busd:            nvdaCoverage.big4_ocf_ttm_busd,
        big4_capex_ttm_busd:          nvdaCoverage.big4_capex_ttm_busd,
        big4_fcf_ttm_busd:            nvdaCoverage.big4_fcf_ttm_busd,
        big4_fcf_negative_names:      nvdaCoverage.big4_fcf_negative_names,
        big4_capex_latest_q_busd:     nvdaCoverage.big4_capex_latest_q_busd,
        big4_capex_prior_year_q_busd: nvdaCoverage.big4_capex_prior_year_q_busd,
        big4_capex_growth_yoy_pct:    nvdaCoverage.big4_capex_growth_yoy_pct,
        big4_quarter_ends_aligned:    nvdaCoverage.big4_quarter_ends_aligned,
        basis:                        nvdaCoverage.basis,
        companies:                    nvdaCoverage.companies,
      };
    } else {
      output.NVDA.capex_coverage = {
        capex_coverage_ratio: null, coverage_partial: true, coverage_zone: null,
        big4_ocf_ttm_busd: null, big4_capex_ttm_busd: null, big4_fcf_ttm_busd: null, big4_fcf_negative_names: null,
        big4_capex_latest_q_busd: null, big4_capex_prior_year_q_busd: null, big4_capex_growth_yoy_pct: null, big4_quarter_ends_aligned: null,
        basis: "unavailable", companies: {},
      };
      console.log(`  NVDA capex coverage: ✗ unavailable — partial; the cycle gate fails CLOSED in expansion`);
    }

    // ── Twin valuation (trailing — GATED, record only) ──────────────────────
    const nvdaPE = output.NVDA.valuation?.trailingPE;
    const avgoPE = auxQuotes.AVGO?.pe;
    const amdPE  = auxQuotes.AMD?.pe;
    const tsmPE  = auxQuotes.TSM?.pe;
    const pos = v => (v != null && v > 0 ? v : null);
    if (pos(nvdaPE) && pos(avgoPE)) {
      const premiumPct = +(((nvdaPE - avgoPE) / avgoPE) * 100).toFixed(2);
      output.NVDA.twin_valuation = {
        nvda_pe: nvdaPE,
        avgo_pe: avgoPE,
        premium_pct: premiumPct,
        basis: "trailing_gaap",
        // ↓ The gate. Hard FALSE: nothing downstream may read premium_pct as a
        //   valuation signal for this name — the number is the record only.
        premium_pct_reliable: false,
        unreliable_reason: "nvda_equity_gains_and_avgo_acquisition_amortization",
        reference_amd_pe: amdPE ?? null,
        reference_tsm_pe: tsmPE ?? null,
        reference_note: "merchant rival + foundry reference only — never scored",
      };
      console.log(`  NVDA twin-valuation: NVDA ${nvdaPE}x | AVGO ${avgoPE}x | premium ${premiumPct >= 0 ? "+" : ""}${premiumPct}% (GATED — record only, trailing GAAP) | AMD ${amdPE ?? "—"}x TSM ${tsmPE ?? "—"}x [trailing basis, reference]`);
    } else {
      const reason = !pos(nvdaPE) ? "no usable NVDA P/E" : "no usable AVGO P/E";
      console.log(`  NVDA twin-valuation: skipped (${reason})`);
    }

    // ── Twin relative (daily NVDA − AVGO spread) ────────────────────────────
    const nvdaChange = output.NVDA.price?.change_pct;
    const avgoChange = auxQuotes.AVGO?.change_pct;
    if (nvdaChange != null && avgoChange != null) {
      const spread = +(nvdaChange - avgoChange).toFixed(3);
      output.NVDA.twin_relative = {
        nvda_change_pct: nvdaChange,
        avgo_change_pct: avgoChange,
        avgo_price: auxQuotes.AVGO?.price ?? null,
        relative_spread_pp: spread,
      };
      const twinStr = spread > 0.5 ? `NVDA outperforming AVGO by ${spread}pp`
        : spread < -0.5 ? `AVGO outperforming NVDA by ${(-spread).toFixed(2)}pp (custom-silicon rotation watch)`
        : "inline";
      console.log(`  NVDA twin-relative: ${twinStr}`);
    } else {
      console.log(`  NVDA twin-relative: skipped (no AVGO daily change)`);
    }

    // ── 30d factor spread, reference returns, AI bid, air-pocket screen ─────
    if (nvdaHistReturns) {
      output.NVDA.cohort_relative = {
        nvda_30d_return_pct:         nvdaHistReturns.nvda_30d_return_pct,
        avgo_30d_return_pct:         nvdaHistReturns.avgo_30d_return_pct,
        amd_30d_return_pct:          nvdaHistReturns.amd_30d_return_pct,
        tsm_30d_return_pct:          nvdaHistReturns.tsm_30d_return_pct,
        smh_spread_30d_pp:           nvdaHistReturns.smh_spread_30d_pp,
        ai_trade_dislocation_active: nvdaHistReturns.ai_trade_dislocation_active,
      };
      output.NVDA.factor_flow = {
        smh_vs_spy_30d_pp:  nvdaHistReturns.smh_vs_spy_30d_pp,
        smh_30d_return_pct: nvdaHistReturns.smh_30d_return_pct,
        spy_30d_return_pct: nvdaHistReturns.spy_30d_return_pct,
        ai_factor_bid:      nvdaHistReturns.ai_factor_bid,
      };
      output.NVDA.tactical_extras = {
        largest_1d_move_5s_pct:      nvdaHistReturns.largest_1d_move_5s_pct,
        largest_1d_date:             nvdaHistReturns.largest_1d_date,
        largest_1d_direction:        nvdaHistReturns.largest_1d_direction,
        smh_same_day_return_pct:     nvdaHistReturns.smh_same_day_return_pct,
        idiosyncratic_pp:            nvdaHistReturns.idiosyncratic_pp,
        largest_1d_on_known_print:   nvdaHistReturns.largest_1d_on_known_print,
        air_pocket_candidate_active: nvdaHistReturns.air_pocket_candidate_active,
      };

      const fs = nvdaHistReturns.smh_spread_30d_pp;
      const fsStr = fs == null ? "—"
        : nvdaHistReturns.ai_trade_dislocation_active ? `NVDA lagging SMH by ${(-fs).toFixed(1)}pp/30d (AI-TRADE DISLOCATION ACTIVE — buy setup if no NVDA-specific event)`
        : fs < 0 ? `NVDA lagging SMH by ${(-fs).toFixed(1)}pp/30d (mild)`
        : `NVDA leading SMH by ${fs.toFixed(1)}pp/30d`;
      console.log(`  NVDA factor 30d: ${fsStr}`);
      if (nvdaHistReturns.air_pocket_candidate_active) {
        console.log(`  NVDA air-pocket screen: ${nvdaHistReturns.largest_1d_move_5s_pct}% on ${nvdaHistReturns.largest_1d_date} (SMH ${nvdaHistReturns.smh_same_day_return_pct ?? "—"}%) — CANDIDATE; downstream must classify it, and a funding_anxiety drop with coverage below 1.0 is NOT a buy`);
      }
    } else {
      console.log(`  NVDA factor 30d: skipped (no historical returns)`);
      output.NVDA.cohort_relative = {
        nvda_30d_return_pct: null, avgo_30d_return_pct: null, amd_30d_return_pct: null, tsm_30d_return_pct: null,
        smh_spread_30d_pp: null, ai_trade_dislocation_active: false,
      };
      output.NVDA.factor_flow = { smh_vs_spy_30d_pp: null, smh_30d_return_pct: null, spy_30d_return_pct: null, ai_factor_bid: null };
      output.NVDA.tactical_extras = {
        largest_1d_move_5s_pct: null, largest_1d_date: null, largest_1d_direction: null, smh_same_day_return_pct: null,
        idiosyncratic_pp: null, largest_1d_on_known_print: null, air_pocket_candidate_active: null,
      };
    }

    // NVDA fundamentals — explicit nulls for fields needing earnings disclosure
    // or consensus data. LLM web-search prompt sources these as fallback fetch
    // targets. Key names match the nvda-strategy.jsx v1 JSON contract exactly.
    const expansionOrDigestion = regime.cycle_regime === "expansion" || regime.cycle_regime === "digestion";
    const mcapM = output.NVDA.valuation?.marketCap;
    const beatPct = NVDA_PRIOR_GUIDE_MID_BUSD > 0 ? +((NVDA_LAST_REPORTED_REVENUE_BUSD / NVDA_PRIOR_GUIDE_MID_BUSD - 1) * 100).toFixed(1) : null;
    const gmCanary = nvdaMarginCanary(NVDA_LAST_GROSS_MARGIN_PCT);

    // ── CYCLE REGIME + COVERAGE INPUTS (computed, non-null when sources answer) ──
    output.NVDA.fundamentals.guided_sequential_growth_pct = regime.guided_sequential_growth_pct;
    output.NVDA.fundamentals.cycle_regime                 = regime.cycle_regime;
    output.NVDA.fundamentals.regime_direction             = regime.regime_direction;
    output.NVDA.fundamentals.next_q_guide_midpoint_busd   = NVDA_NEXT_Q_GUIDE_MID_BUSD;
    output.NVDA.fundamentals.revenue_last_q_busd          = NVDA_LAST_REPORTED_REVENUE_BUSD;
    output.NVDA.fundamentals.market_cap_busd              = mcapM != null ? +(mcapM / 1000).toFixed(1) : null;  // Finnhub reports $M
    for (const co of NVDA_BIG4) {
      output.NVDA.fundamentals[`${co.key}_ocf_ttm_busd`]   = nvdaCoverage?.companies?.[co.key]?.ocf_ttm_busd ?? null;
      output.NVDA.fundamentals[`${co.key}_capex_ttm_busd`] = nvdaCoverage?.companies?.[co.key]?.capex_ttm_busd ?? null;
    }
    output.NVDA.fundamentals.capex_coverage_ratio         = nvdaCoverage?.capex_coverage_ratio ?? null;
    output.NVDA.fundamentals.coverage_partial             = nvdaCoverage?.coverage_partial ?? true;
    output.NVDA.fundamentals.coverage_zone                = nvdaCoverage?.coverage_zone ?? null;
    output.NVDA.fundamentals.big4_fcf_ttm_busd            = nvdaCoverage?.big4_fcf_ttm_busd ?? null;
    output.NVDA.fundamentals.big4_fcf_negative_names      = nvdaCoverage?.big4_fcf_negative_names ?? null;
    output.NVDA.fundamentals.big4_capex_growth_yoy_pct    = nvdaCoverage?.big4_capex_growth_yoy_pct ?? null;

    // ── POSITIONAL — canaries, beat, mix, cash conversion, share capture ────
    // ⚠ CANARY ONE. From the per-print config; the LLM refreshes on print day.
    output.NVDA.fundamentals.gross_margin_pct             = NVDA_LAST_GROSS_MARGIN_PCT;
    output.NVDA.fundamentals.gross_margin_guide_pct       = NVDA_GROSS_MARGIN_GUIDE_PCT;
    output.NVDA.fundamentals.gross_margin_canary          = gmCanary;       // computed: intact / degraded / broken
    // ⚠ CANARY TWO. Guides are not XBRL — LLM-sourced categorical.
    output.NVDA.fundamentals.capex_guide_trajectory       = null;  // categorical: raised/held/cut (LLM, from the four latest calls)
    output.NVDA.fundamentals.beat_vs_guide_pct            = beatPct;        // computed from the per-print config
    output.NVDA.fundamentals.beat_vs_guide_avg_pct        = NVDA_BEAT_VS_GUIDE_AVG_PCT;
    output.NVDA.fundamentals.beat_inflection_flag         = beatPct != null ? beatPct < NVDA_BEAT_INFLECTION_PCT : null;
    output.NVDA.fundamentals.dc_revenue_last_q_busd       = null;  // earnings release (Q2 FY27: 89.0)
    output.NVDA.fundamentals.dc_revenue_growth_yoy_pct    = null;  // earnings release (Q2 FY27: +117) — share_capture_pp needs this
    output.NVDA.fundamentals.hyperscale_revenue_busd      = null;  // earnings release (Q2 FY27: 48.7)
    output.NVDA.fundamentals.acie_revenue_busd            = null;  // earnings release (Q2 FY27: 40.3)
    output.NVDA.fundamentals.networking_revenue_busd      = null;  // earnings release / CFO commentary
    output.NVDA.fundamentals.rubin_share_pct              = null;  // CFO commentary (guided ~20 for Q3 FY27)
    output.NVDA.fundamentals.rubin_status                 = null;  // categorical: on_track/slipping
    output.NVDA.fundamentals.inventory_busd               = null;  // 10-Q (Q2 FY27: 32)
    output.NVDA.fundamentals.dso_days                     = null;  // 10-Q (Q2 FY27: 60)
    output.NVDA.fundamentals.dso_trend                    = null;  // categorical: rising/stable/falling
    output.NVDA.fundamentals.quarterly_fcf_signal_status  = null;  // categorical — LLM, per quarter (ramp working capital → null signal)
    output.NVDA.fundamentals.receivables_canary_active    = null;  // boolean — two quarters of receivables outgrowing revenue
    output.NVDA.fundamentals.supply_status                = null;  // categorical: constrained/easing/loose (HBM, CoWoS)
    output.NVDA.fundamentals.share_capture_pp             = null;  // computed downstream = dc_revenue_growth_yoy_pct − big4_capex_growth_yoy_pct
    output.NVDA.fundamentals.accelerator_share_pct        = null;  // best estimate (80–85 in 2026)
    output.NVDA.fundamentals.china_dc_revenue_last_q_busd = null;  // earnings release — ZERO assumed in every guide since Q1 FY27
    output.NVDA.fundamentals.china_headline_class         = null;  // categorical: upside_option/enforcement_legal/none
    output.NVDA.fundamentals.financed_demand_share_pct    = null;  // best estimate — revenue from customers NVDA has invested in or financed
    output.NVDA.fundamentals.eps_revisions_30d_pct        = null;
    output.NVDA.fundamentals.eps_revisions_90d_pct        = null;
    // ⚠ Revisions track the cycle. Structural, regime-derived.
    output.NVDA.fundamentals.revisions_signal_status      = regime.cycle_regime === "moderation" ? "execution" : "cycle_driven";

    // ── STRATEGIC — peak multiples gated; structural categoricals non-null ──
    // ⚠ GAAP trailing P/E is contaminated by equity-securities gains (Guardrail
    // A). Structural default for the current reporting period; the engine may
    // clear it on LLM evidence that TTM gains fell below 5% of GAAP net income.
    output.NVDA.fundamentals.gaap_pe_signal_status        = "null_signal_equity_gains_contaminated";
    output.NVDA.fundamentals.equity_gains_ttm_busd        = null;  // 10-Q/10-K notes (Q1 FY27 15.9 + Q2 FY27 ~5.7 + prior two quarters)
    output.NVDA.fundamentals.gaap_net_income_ttm_busd     = null;  // 10-Q/10-K
    output.NVDA.fundamentals.clean_trailing_pe            = null;  // computed downstream from the two above
    output.NVDA.fundamentals.fy1_eps_consensus            = null;  // consensus (FY27 ≈ 9.31)
    output.NVDA.fundamentals.fy2_eps_consensus            = null;  // consensus (FY28 ≈ 15.91)
    output.NVDA.fundamentals.forward_peg                  = null;  // computed downstream = fwd PE FY2 / FY2 growth %
    output.NVDA.fundamentals.forward_pe_signal_status     = expansionOrDigestion ? "cycle_gated" : "clean";
    output.NVDA.fundamentals.avgo_fwd_pe                  = null;  // LLM-sourced — the forward twin read
    output.NVDA.fundamentals.fcf_ttm_busd                 = null;  // 10-Q/10-K (through Q2 FY27 ≈ 127)
    output.NVDA.fundamentals.buyback_ttm_busd             = null;  // 10-Q/10-K
    output.NVDA.fundamentals.buyback_authorization_remaining_busd = null;  // (≈ 235 through FY2028 after the $150B addition)
    output.NVDA.fundamentals.diluted_shares_m             = null;  // 10-Q (Q2 FY27: 24,285)
    // ⚠ Diluted share count YoY, NEGATIVE = buyback.
    output.NVDA.fundamentals.share_count_change_yoy_pct   = null;
    output.NVDA.fundamentals.insider_net_selling_90d      = null;  // boolean
    output.NVDA.fundamentals.insider_plan_based           = null;  // boolean — Huang sells under 10b5-1 plans
    output.NVDA.fundamentals.taiwan_headline_class        = null;  // categorical: duration_changing/nvda_asset/noise/none
    output.NVDA.fundamentals.cycle_gate_active            = null;  // computed in score-engine (fails closed on partial coverage in expansion)
    output.NVDA.fundamentals.cycle_gate_side              = null;

    const nvdaCoverageList = [
      !regime.driver_missing ? "cycle-regime" : null,
      output.NVDA.fundamentals.capex_coverage_ratio != null ? (output.NVDA.fundamentals.coverage_partial ? "coverage(PARTIAL)" : "coverage") : null,
      output.NVDA.fundamentals.big4_capex_growth_yoy_pct != null ? "big4-capex-YoY" : null,
      gmCanary ? "GM-canary" : null,
      beatPct != null ? "beat-vs-guide" : null,
      output.NVDA.twin_valuation ? "twin-PE(trailing, GATED)" : null,
      output.NVDA.cohort_relative?.smh_spread_30d_pp != null ? "SMH-spread" : null,
      output.NVDA.factor_flow?.smh_vs_spy_30d_pp != null ? "SMH-SPY" : null,
      output.NVDA.tactical_extras?.largest_1d_move_5s_pct != null ? "air-pocket-screen" : null,
    ].filter(Boolean);
    console.log(`  NVDA canaries: GM ${NVDA_LAST_GROSS_MARGIN_PCT}% (${gmCanary?.toUpperCase() ?? "—"}; guide ${NVDA_GROSS_MARGIN_GUIDE_PCT}%) | beat vs guide ${beatPct != null ? (beatPct >= 0 ? "+" : "") + beatPct + "%" : "—"} (avg ${NVDA_BEAT_VS_GUIDE_AVG_PCT}%${output.NVDA.fundamentals.beat_inflection_flag ? " — INFLECTION FLAG" : ""}) | mcap $${output.NVDA.fundamentals.market_cap_busd ?? "—"}B`);
    console.log(`  NVDA v1 sourced: ${nvdaCoverageList.length > 0 ? nvdaCoverageList.join(", ") : "(none)"} | pending external data: Data Center growth + Hyperscale/ACIE split (share capture), capex-guide trajectory, Rubin share, inventory + DSO, equity gains + GAAP NI (clean trailing PE), FY1/FY2 consensus (forward PEG), forward twin PE, TTM FCF, buybacks + diluted share count, financed demand, China, Taiwan classification`);
    console.log(`  NVDA ⚠ GAAP trailing P/E is EQUITY-GAINS CONTAMINATED and the FY2 forward P/E is a PEAK-CYCLE number — neither scored on its own; downstream routes to the capex coverage ratio through the cycle gate`);
    if (output.NVDA.cycle_regime.earnings_window_active) {
      console.log(`  NVDA ⚠ EARNINGS WINDOW: the next print is ${NVDA_NEXT_PRINT_DATE} after the close (${daysToPrint}d) — halve tactical conviction; the new guide resets the cycle regime first (per week), then gross margin vs ${NVDA_GROSS_MARGIN_GUIDE_PCT}%, then coverage on the hyperscalers' latest filings`);
    }
  }

  // ─── JPM (v4.22) — credit regime + tangible book + peer-median valuation / dislocation ──
  // The benchmark is the MEDIAN of BAC / WFC / C / GS / MS — never one bank, and
  // null below three. KBWB is the factor. Tangible book comes from SEC filings.
  //
  // ★★ WHAT IS AND IS NOT SCORED HERE ★★
  //   Nothing is scored here. This block emits price-to-tangible-book on a
  //   VERIFIED tangible book (the input to the implied-ROTCE lens), the premium
  //   to the peer median, the drift-adjusted dislocation and the credit regime.
  //   The implied ROTCE itself, the premium ZONE (it is conditioned on the ROTCE
  //   lead and on the regime — a premium that widens because peers collapsed is
  //   flight to quality, not richness) and the return gate are score-engine's.
  if (output.JPM) {
    // ── Credit regime (the composite-weight driver — numeric, from FRED) ─────
    // Level from the history pull; if that failed, the macro stage's reading
    // (percent → bp) keeps the level leg alive and only velocity goes missing.
    const oasBp = jpmCredit?.hy_oas_bp ?? (macro.hy_oas != null ? Math.round(macro.hy_oas * 100) : null);
    const oasChg90 = jpmCredit?.hy_oas_90d_change_bp ?? null;
    const regime = jpmCreditRegime(oasBp, oasChg90);
    output.JPM.credit_regime = {
      hy_oas_bp:            oasBp,
      hy_oas_date:          jpmCredit?.hy_oas_date ?? null,
      hy_oas_stale:         jpmCredit?.hy_oas_stale ?? null,
      hy_oas_5d_change_bp:  jpmCredit?.hy_oas_5d_change_bp ?? null,
      hy_oas_90d_ago_bp:    jpmCredit?.hy_oas_90d_ago_bp ?? null,
      hy_oas_90d_ago_date:  jpmCredit?.hy_oas_90d_ago_date ?? null,
      hy_oas_90d_change_bp: oasChg90,
      credit_regime:        regime.credit_regime,
      regime_trigger:       regime.regime_trigger,
      driver_missing:       regime.driver_missing,
      velocity_missing:     !regime.driver_missing && oasChg90 == null,
      level_source:         jpmCredit ? "fred_history" : oasBp != null ? "fred_macro_stage_level_only" : null,
      driver_source:        "FRED BAMLH0A0HYM2 (ICE BofA US High Yield OAS)",
    };
    if (regime.driver_missing) {
      console.log(`  JPM credit regime: ✗ NO HY OAS — driver missing; JPM scores on the base triple (20/35/45)`);
    } else {
      console.log(`  JPM credit regime: HY OAS ${oasBp}bp, 90d Δ ${oasChg90 != null ? (oasChg90 >= 0 ? "+" : "") + oasChg90 + "bp" : "— (velocity leg MISSING — level only)"} → ${regime.credit_regime.toUpperCase()}${regime.regime_trigger ? ` (trigger: ${regime.regime_trigger})` : ""} | bands <${JPM_REGIME_BENIGN_MAX_BP} benign · ${JPM_REGIME_BENIGN_MAX_BP}–${JPM_REGIME_STRESS_MIN_BP} normal · >${JPM_REGIME_STRESS_MIN_BP} or +${JPM_REGIME_VELOCITY_BP}bp/${JPM_REGIME_VELOCITY_DAYS}d stress`);
    }

    // ── Tangible book (the flagship lens input — computed from SEC filings) ──
    // price_to_tbv is emitted only on a reconciled, in-band tangible book.
    const pTbvOf = (px, book) => {
      if (!(px > 0) || book?.source !== "pipeline_edgar" || !(book.tbv_per_share > 0)) return null;
      const v = +(px / book.tbv_per_share).toFixed(3);
      return jpmInBand(v, JPM_PTBV_BAND) ? v : null;
    };
    const jpmTb = jpmBook?.JPM ?? null;
    const jpmPTbv = pTbvOf(output.JPM.price?.current, jpmTb);
    const tbvVerified = jpmTb?.source === "pipeline_edgar" && jpmTb.stale === false && jpmPTbv != null;
    output.JPM.tangible_book = {
      ...(jpmTb ?? { symbol: "JPM", source: null, tbv_per_share: null, tbv_per_share_xbrl: null, period_end: null, reason: "edgar_unavailable" }),
      price_to_tbv: jpmPTbv,
      verified:     tbvVerified,
    };
    if (!tbvVerified) {
      console.log(`  JPM tangible book: ✗ NOT VERIFIED (${jpmTb?.reason ?? (jpmTb?.stale ? "stale period" : jpmTb ? "P/TBV out of band or no price" : "EDGAR unavailable")}) — the return gate fails the buy side CLOSED until it is`);
    } else {
      console.log(`  JPM tangible book: $${jpmTb.tbv_per_share} @${jpmTb.period_end} (${jpmTb.source}, ${jpmTb.age_days}d old) → P/TBV ${jpmPTbv}x`);
    }

    // ── Peer-median P/TBV (strategic, secondary — premium only; zone downstream) ──
    const peerBooks = {};
    const peerPTbv = {};
    for (const p of JPM_PEERS) {
      const book = jpmBook?.[p] ?? null;
      const usable = book?.source === "pipeline_edgar" && book.stale === false;
      peerPTbv[p] = usable ? pTbvOf(auxQuotes[p]?.price, book) : null;
      peerBooks[p] = {
        price:         auxQuotes[p]?.price ?? null,
        tbv_per_share: book?.tbv_per_share ?? null,
        period_end:    book?.period_end ?? null,
        source:        book?.source ?? null,
        stale:         book?.stale ?? null,
        p_tbv:         peerPTbv[p],
      };
    }
    const medPTbv = jpmPeerMedian(Object.values(peerPTbv));
    const premiumPct = jpmPTbv != null && medPTbv.value != null && medPTbv.value > 0
      ? +((jpmPTbv / medPTbv.value - 1) * 100).toFixed(1)
      : null;
    output.JPM.cohort_valuation = {
      jpm_p_tbv:                  jpmPTbv,
      bac_p_tbv:                  peerPTbv.BAC,
      wfc_p_tbv:                  peerPTbv.WFC,
      c_p_tbv:                    peerPTbv.C,
      gs_p_tbv:                   peerPTbv.GS,
      ms_p_tbv:                   peerPTbv.MS,
      peer_median_p_tbv:          medPTbv.value,
      peers_available:            medPTbv.n,
      premium_to_peer_median_pct: premiumPct,
      basis:                      "price / tangible book per share (SEC EDGAR, anchor-reconciled to each bank's reported figure); median of BAC/WFC/C/GS/MS, min 3",
      peers:                      peerBooks,
    };
    console.log(`  JPM peer P/TBV: ${medPTbv.value != null ? `JPM ${jpmPTbv ?? "—"}x vs ${medPTbv.n}-peer median ${medPTbv.value}x${premiumPct != null ? ` = ${premiumPct >= 0 ? "+" : ""}${premiumPct}% premium` : ""} (${JPM_PEERS.map(p => `${p} ${peerPTbv[p] ?? "—"}`).join(" | ")}) — zone is engine territory (ROTCE lead + regime)` : `skipped (${medPTbv.n}/5 peers usable — need ${JPM_PEER_MIN_COUNT})`}`);

    // ── Peer-median dislocation + bank factor ───────────────────────────────
    if (jpmHistReturns) {
      output.JPM.cohort_relative = {
        jpm_30d_return_pct:         jpmHistReturns.jpm_30d_return_pct,
        bac_30d_return_pct:         jpmHistReturns.bac_30d_return_pct,
        wfc_30d_return_pct:         jpmHistReturns.wfc_30d_return_pct,
        c_30d_return_pct:           jpmHistReturns.c_30d_return_pct,
        gs_30d_return_pct:          jpmHistReturns.gs_30d_return_pct,
        ms_30d_return_pct:          jpmHistReturns.ms_30d_return_pct,
        peer_median_30d_return_pct: jpmHistReturns.peer_median_30d_return_pct,
        peers_available:            jpmHistReturns.peers_available,
        peer_spread_30d_pp:         jpmHistReturns.peer_spread_30d_pp,
        jpm_1y_return_pct:          jpmHistReturns.jpm_1y_return_pct,
        peer_median_1y_return_pct:  jpmHistReturns.peer_median_1y_return_pct,
        peer_spread_mean_1y_pp:     jpmHistReturns.peer_spread_mean_1y_pp,
        peer_spread_sd_1y_pp:       jpmHistReturns.peer_spread_sd_1y_pp,
        peer_spread_obs:            jpmHistReturns.peer_spread_obs,
        peer_spread_drift_pp:       jpmHistReturns.peer_spread_drift_pp,
        peer_spread_drift_basis:    jpmHistReturns.peer_spread_drift_basis,
        peer_spread_adj_pp:         jpmHistReturns.peer_spread_adj_pp,
        peer_spread_z:              jpmHistReturns.peer_spread_z,
        peer_dislocation_basis:     jpmHistReturns.peer_dislocation_basis,
        peer_dislocation_active:    jpmHistReturns.peer_dislocation_active,
        peer_dislocation_strong:    jpmHistReturns.peer_dislocation_strong,
      };
      output.JPM.factor_flow = {
        kbwb_vs_spy_30d_pp:  jpmHistReturns.kbwb_vs_spy_30d_pp,
        kbwb_30d_return_pct: jpmHistReturns.kbwb_30d_return_pct,
        spy_30d_return_pct:  jpmHistReturns.spy_30d_return_pct,
        bank_factor_bid:     jpmHistReturns.bank_factor_bid,
      };
    } else {
      console.log(`  JPM cohort-relative: skipped (no historical returns)`);
      output.JPM.cohort_relative = {
        jpm_30d_return_pct: null, bac_30d_return_pct: null, wfc_30d_return_pct: null, c_30d_return_pct: null, gs_30d_return_pct: null, ms_30d_return_pct: null,
        peer_median_30d_return_pct: null, peers_available: 0, peer_spread_30d_pp: null, jpm_1y_return_pct: null, peer_median_1y_return_pct: null,
        peer_spread_mean_1y_pp: null, peer_spread_sd_1y_pp: null, peer_spread_obs: 0, peer_spread_drift_pp: null, peer_spread_drift_basis: null,
        peer_spread_adj_pp: null, peer_spread_z: null, peer_dislocation_basis: null, peer_dislocation_active: false, peer_dislocation_strong: false,
      };
      output.JPM.factor_flow = { kbwb_vs_spy_30d_pp: null, kbwb_30d_return_pct: null, spy_30d_return_pct: null, bank_factor_bid: null };
    }

    // JPM fundamentals — computed fields first, then explicit nulls for fields
    // needing earnings disclosure or consensus data. LLM web-search prompt
    // sources these as fallback fetch targets. Key names match the
    // jpm-strategy.jsx v1 JSON contract exactly.
    const mcapM = output.JPM.valuation?.marketCap;

    // ── CREDIT REGIME (computed, non-null when FRED answers) ────────────────
    output.JPM.fundamentals.hy_oas_bp                  = oasBp;
    output.JPM.fundamentals.hy_oas_5d_change_bp        = jpmCredit?.hy_oas_5d_change_bp ?? null;
    output.JPM.fundamentals.hy_oas_90d_change_bp       = oasChg90;
    output.JPM.fundamentals.hy_oas_90d_anchor          = jpmCredit?.hy_oas_90d_ago_date ? `${jpmCredit.hy_oas_90d_ago_date}: ${jpmCredit.hy_oas_90d_ago_bp}bp` : null;
    output.JPM.fundamentals.credit_regime              = regime.credit_regime;
    output.JPM.fundamentals.regime_trigger             = regime.regime_trigger;
    output.JPM.fundamentals.two_ten_spread_bp          = macro.spread_2s10s ?? null;
    output.JPM.fundamentals.ten_year_yield_pct         = macro.us10y ?? null;
    output.JPM.fundamentals.market_cap_busd            = mcapM != null ? +(mcapM / 1000).toFixed(1) : null;  // Finnhub reports $M

    // ── TANGIBLE BOOK (computed from SEC filings; null when unreconciled) ───
    // ⚠ tbv_per_share is the PIPELINE figure. tbv_per_share_reported stays the
    // LLM's (the earnings release) — the engine prefers this one when
    // tbv_source reads "pipeline_edgar".
    // ⚠ The components reach these contract fields ONLY when reconciled. An
    // unreconciled set left here would re-derive a per-share value downstream
    // and pass as verified; it stays in tangible_book, for the record only.
    const tbOk = jpmTb?.source === "pipeline_edgar";
    output.JPM.fundamentals.tbv_per_share              = jpmTb?.tbv_per_share ?? null;
    output.JPM.fundamentals.tbv_source                 = jpmTb?.source ?? null;        // pipeline_edgar | pipeline_edgar_unreconciled | null
    output.JPM.fundamentals.tbv_period_end             = jpmTb?.period_end ?? null;
    output.JPM.fundamentals.tbv_verified               = tbvVerified;
    output.JPM.fundamentals.common_equity_busd         = tbOk ? jpmTb.common_equity_busd : null;
    output.JPM.fundamentals.goodwill_busd              = tbOk ? jpmTb.goodwill_busd : null;
    output.JPM.fundamentals.other_intangibles_busd     = tbOk ? jpmTb.other_intangibles_busd : null;
    // ⚠ The anchor reconciling residual — for JPM, the deferred-tax-liability
    // add-back its tangible common equity definition carries (≈ +1% of TCE).
    output.JPM.fundamentals.intangibles_dtl_busd       = tbOk ? jpmTb.reconciling_residual_busd : null;
    output.JPM.fundamentals.common_shares_period_end_b = tbOk ? jpmTb.common_shares_period_end_b : null;
    output.JPM.fundamentals.price_to_tbv               = jpmPTbv;
    output.JPM.fundamentals.bac_p_tbv                  = peerPTbv.BAC;
    output.JPM.fundamentals.wfc_p_tbv                  = peerPTbv.WFC;
    output.JPM.fundamentals.c_p_tbv                    = peerPTbv.C;
    output.JPM.fundamentals.gs_p_tbv                   = peerPTbv.GS;
    output.JPM.fundamentals.ms_p_tbv                   = peerPTbv.MS;
    output.JPM.fundamentals.peer_median_p_tbv          = medPTbv.value;
    output.JPM.fundamentals.premium_to_peer_median_pct = premiumPct;
    output.JPM.fundamentals.tbv_per_share_reported     = null;  // earnings release (Q3 2026: 112.64) — LLM cross-check
    output.JPM.fundamentals.tbv_growth_yoy_pct         = null;  // earnings release (Q3 2026: +7)
    output.JPM.fundamentals.implied_rotce_pct          = null;  // computed in score-engine = P/TBV × (COE − g) + g
    output.JPM.fundamentals.implied_rotce_zone         = null;  // computed in score-engine
    output.JPM.fundamentals.premium_zone               = null;  // computed in score-engine (needs the ROTCE lead and the regime)

    // ── POSITIONAL — jaws, canaries, capital, revisions (LLM-sourced) ───────
    // ⚠ GUARDRAIL B: total NII is reported and never scored — NII ex-Markets only.
    output.JPM.fundamentals.revenue_managed_last_q_busd       = null;  // earnings release (Q3 2026: 50.9)
    output.JPM.fundamentals.revenue_growth_yoy_pct            = null;  // earnings release (Q3 2026: +8)
    output.JPM.fundamentals.expense_last_q_busd               = null;  // earnings release (Q3 2026: 27.3)
    output.JPM.fundamentals.expense_growth_yoy_pct            = null;  // earnings release (Q3 2026: +12)
    output.JPM.fundamentals.jaws_actual_pp                    = null;  // computed downstream = revenue growth − expense growth
    output.JPM.fundamentals.nii_total_last_q_busd             = null;  // earnings release (Q3 2026: 27.1) — NOT scored
    output.JPM.fundamentals.nii_ex_markets_last_q_busd        = null;  // earnings release (Q3 2026: 24.7)
    output.JPM.fundamentals.nii_ex_markets_growth_yoy_pct     = null;  // earnings release (Q3 2026: +6)
    output.JPM.fundamentals.nii_ex_markets_next_q_guide_busd  = null;  // CFO guide (Q4 2026: ~25.5)
    output.JPM.fundamentals.nii_ex_markets_next_fy_guide_busd = null;  // CFO guide (2027: ~107)
    output.JPM.fundamentals.nii_guide_trend                   = null;  // categorical: raised/held/cut
    output.JPM.fundamentals.expense_fy_guide_busd             = null;  // CFO guide (2026 adjusted: ~108.6)
    output.JPM.fundamentals.expense_next_fy_guide_low_busd    = null;  // CFO guide (2027: 116)
    output.JPM.fundamentals.expense_next_fy_guide_high_busd   = null;  // CFO guide (2027: 117)
    output.JPM.fundamentals.expense_guide_trend               = null;  // categorical: raised/held/cut
    output.JPM.fundamentals.guided_nii_growth_pct             = null;  // computed downstream
    output.JPM.fundamentals.guided_expense_growth_pct         = null;  // computed downstream
    output.JPM.fundamentals.jaws_guided_pp                    = null;  // computed downstream
    // ⚠ GUARDRAIL D: negative jaws are penalized only while core ROTCE erodes.
    output.JPM.fundamentals.investment_spend_gate             = null;  // categorical: franchise_intact/returns_eroding
    // ⚠ CANARY ONE. Card net charge-offs against the full-year guide.
    output.JPM.fundamentals.card_nco_rate_pct                 = null;  // earnings release (Q3 2026: 2.91)
    output.JPM.fundamentals.card_nco_guide_pct                = null;  // CFO guide (FY2026: ~3.2)
    output.JPM.fundamentals.card_canary                       = null;  // computed downstream: intact/degraded/broken
    output.JPM.fundamentals.provision_last_q_busd             = null;  // earnings release (Q3 2026: 2.7)
    output.JPM.fundamentals.nco_last_q_busd                   = null;  // earnings release (Q3 2026: 2.2)
    output.JPM.fundamentals.reserve_build_last_q_busd         = null;  // earnings release — NEGATIVE = release
    // ⚠ GUARDRAIL E: a build is classified before it is read.
    output.JPM.fundamentals.reserve_build_class               = null;  // categorical: growth/macro_prudence/specific_credit/release/none
    output.JPM.fundamentals.deposits_growth_yoy_pct           = null;
    output.JPM.fundamentals.deposit_cost_trend                = null;  // categorical: rising/stable/falling
    // ⚠ CANARY TWO. CET1 buffer over JPM's STATED requirement — never the sector headline (Guardrail C).
    output.JPM.fundamentals.cet1_ratio_pct                    = null;  // earnings release (Q3 2026: 13.9 standardized)
    output.JPM.fundamentals.cet1_requirement_pct              = null;  // 10-Q (11.5 through 2027-09-30)
    output.JPM.fundamentals.cet1_buffer_bp                    = null;  // computed downstream
    output.JPM.fundamentals.buffer_canary                     = null;  // computed downstream: intact/degraded/broken
    output.JPM.fundamentals.rwa_change_qoq_busd               = null;
    output.JPM.fundamentals.rwa_growth_driver                 = null;  // categorical: organic_lending/markets/rule_change/mixed
    output.JPM.fundamentals.cet1_change_class                 = null;  // categorical: organic_deployment/distribution/rule_change/losses
    output.JPM.fundamentals.net_repurchases_last_q_busd       = null;  // earnings release (Q3 2026: 0.664)
    output.JPM.fundamentals.net_repurchases_prior_q_busd      = null;  // earnings release (Q2 2026: 6.2)
    output.JPM.fundamentals.buyback_pace                      = null;  // categorical: accelerating/steady/slowing/paused
    output.JPM.fundamentals.excess_capital_busd               = null;  // CFO commentary (~30)
    output.JPM.fundamentals.ib_fees_growth_yoy_pct            = null;  // reported, never extrapolated
    output.JPM.fundamentals.markets_revenue_growth_yoy_pct    = null;  // reported, never extrapolated
    // ⚠ GUARDRAIL A: reported EPS carries significant items — core is scored.
    output.JPM.fundamentals.significant_items_last_q_busd     = null;
    output.JPM.fundamentals.reported_eps_last_q               = null;
    output.JPM.fundamentals.core_eps_last_q                   = null;
    output.JPM.fundamentals.eps_revisions_30d_pct             = null;
    output.JPM.fundamentals.eps_revisions_60d_pct             = null;
    output.JPM.fundamentals.eps_revisions_90d_pct             = null;
    output.JPM.fundamentals.revisions_driver                  = null;  // categorical: expense_guide/nii/markets/credit/mixed
    output.JPM.fundamentals.next_earnings_date                = null;  // company IR — confirm, never a third-party calendar alone
    // ⚠ GUARDRAIL G: "JPMorgan says…" research headlines are not JPM news.
    output.JPM.fundamentals.headline_class                    = null;  // categorical: sector_macro/guidance/credit_event/cyber_legal/sell_side_name

    // ── STRATEGIC — returns, core earnings, capital rules (LLM-sourced) ─────
    output.JPM.fundamentals.reported_rotce_last_q_pct         = null;  // earnings release (Q3 2026: 20)
    output.JPM.fundamentals.core_rotce_last_q_pct             = null;  // earnings release, ex significant items (Q3 2026: 21)
    output.JPM.fundamentals.core_rotce_ttm_pct                = null;  // four quarters, ex significant items
    output.JPM.fundamentals.core_rotce_yoy_change_pp          = null;
    output.JPM.fundamentals.bac_rotce_pct                     = null;  // peer releases — the ROTCE lead conditions the premium zone
    output.JPM.fundamentals.wfc_rotce_pct                     = null;
    output.JPM.fundamentals.c_rotce_pct                       = null;
    output.JPM.fundamentals.gs_rotce_pct                      = null;
    output.JPM.fundamentals.ms_rotce_pct                      = null;
    output.JPM.fundamentals.rotce_lead_pp                     = null;  // computed downstream = JPM core ROTCE − peer median
    output.JPM.fundamentals.reported_eps_ttm                  = null;
    output.JPM.fundamentals.significant_items_ttm_per_share   = null;  // gains positive, charges negative
    output.JPM.fundamentals.core_eps_ttm                      = null;  // computed downstream from the two above
    output.JPM.fundamentals.core_trailing_pe                  = null;  // computed downstream
    output.JPM.fundamentals.reported_pe_signal_status         = null;  // computed downstream: null_signal_significant_items/clean
    output.JPM.fundamentals.fy1_eps_consensus                 = null;
    output.JPM.fundamentals.fy2_eps_consensus                 = null;
    output.JPM.fundamentals.forward_pe_fy1                    = null;
    output.JPM.fundamentals.forward_pe_fy2                    = null;
    output.JPM.fundamentals.gsib_surcharge_pct                = null;  // 10-Q (4.5 current)
    output.JPM.fundamentals.gsib_surcharge_2028_pct           = null;  // JPM's own figure under the final rule — pending
    output.JPM.fundamentals.cet1_requirement_2028_pct         = null;
    output.JPM.fundamentals.capital_rule_status               = null;  // categorical: proposed/final_pending_company_estimate/final_quantified
    output.JPM.fundamentals.buyback_ttm_busd                  = null;
    output.JPM.fundamentals.buyback_authorization_remaining_busd = null;  // of the $50B program effective 2026-07-01
    // ⚠ Net share count YoY, NEGATIVE = buyback.
    output.JPM.fundamentals.share_count_change_yoy_pct        = null;
    output.JPM.fundamentals.dividend_quarterly                = null;  // (1.65 from Q3 2026)
    output.JPM.fundamentals.payout_ratio_core_pct             = null;
    output.JPM.fundamentals.insider_net_selling_90d           = null;  // boolean
    output.JPM.fundamentals.insider_plan_based                = null;  // boolean
    // ⚠ GUARDRAIL F: succession is a falsifier watch, never a score input.
    output.JPM.fundamentals.succession_status                 = null;  // categorical: stable/transition_announced/transition_complete
    output.JPM.fundamentals.franchise_impaired                = null;  // computed in score-engine (CET1 buffer < 100bp or core ROTCE < COE)
    output.JPM.fundamentals.return_gate_active                = null;  // computed in score-engine (buy side fails closed on an unverified tangible book)
    output.JPM.fundamentals.return_gate_side                  = null;

    const jpmCoverageList = [
      !regime.driver_missing ? (oasChg90 != null ? "credit-regime" : "credit-regime(LEVEL ONLY)") : null,
      tbvVerified ? "tangible-book(EDGAR)" : null,
      medPTbv.value != null ? `peer-P/TBV(${medPTbv.n}/5)` : null,
      output.JPM.cohort_relative?.peer_spread_30d_pp != null ? "peer-spread" : null,
      output.JPM.cohort_relative?.peer_spread_z != null ? "z-score" : output.JPM.cohort_relative?.peer_spread_adj_pp != null ? "drift-adjusted(INDICATIVE)" : null,
      output.JPM.factor_flow?.kbwb_vs_spy_30d_pp != null ? "KBWB-SPY" : null,
    ].filter(Boolean);
    console.log(`  JPM v1 sourced: ${jpmCoverageList.length > 0 ? jpmCoverageList.join(", ") : "(none)"} | pending external data: core ROTCE (JPM + peers), NII ex-Markets and expense guides, card NCO, CET1 vs requirement, net repurchases, significant items, FY1/FY2 EPS, capital-rule quantification`);
    console.log(`  JPM ⚠ Reported trailing P/E carries SIGNIFICANT ITEMS and total NII carries MARKETS funding — neither is scored; downstream routes to implied ROTCE on the verified tangible book`);
  }

  output._macro = macro;
  output._meta = {
    needsWebSearch,
    timestamp: new Date().toISOString(),
    sources: { quotes: "finnhub", technicals: "twelvedata", macro: "fred", gscpi: "nyfed", aux: "finnhub" },
    aux_symbols: Object.keys(auxQuotes),
  };

  // ─── SUMMARY ──────────────────────────────────────────────────────────────
  const fullCount = SYMBOLS.filter(s => (output[s.symbol].issues || []).length === 0).length;
  const partialCount = SYMBOLS.filter(s => (output[s.symbol].issues || []).length > 0 && !needsWebSearch.includes(s.symbol)).length;

  console.log(`\n═══════════════════════════════════`);
  console.log(`  Full data:      ${fullCount}/${SYMBOLS.length}`);
  console.log(`  Partial (ok):   ${partialCount}/${SYMBOLS.length}`);
  console.log(`  → Web search:   ${needsWebSearch.length}/${SYMBOLS.length}`);
  if (needsWebSearch.length > 0) {
    console.log(`    Symbols: ${needsWebSearch.join(", ")}`);
  }
  console.log(`  Macro:          ${Object.keys(macro).length} indicators`);
  console.log(`  GSCPI:          ${macro.gscpi != null ? `${macro.gscpi} (${macro.gscpi_date})` : "unavailable"}`);
  console.log(`  GLNCY/COPX:     ${output.GLNCY?.copper_regime ? `ratio=${output.GLNCY.copper_regime.glncy_copx_ratio}, COPX $${output.GLNCY.copper_regime.copx_price}` : "unavailable"}`);
  console.log(`  LIN peer P/E:   ${output.LIN?.peer_valuation ? `LIN ${output.LIN.peer_valuation.lin_pe}x vs ${output.LIN.peer_valuation.peer_count}-peer avg ${output.LIN.peer_valuation.peer_avg_pe}x = ${output.LIN.peer_valuation.premium_pct}% premium` : "unavailable"}`);
  console.log(`  LIN v3 BBB OAS: ${macro.bbb_oas_bps != null ? `${macro.bbb_oas_bps}bps (1m Δ ${macro.bbb_oas_1m_change_bps != null ? (macro.bbb_oas_1m_change_bps >= 0 ? "+" : "") + macro.bbb_oas_1m_change_bps + "bps" : "—"})` : "unavailable"}`);
  console.log(`  LIN v3 returns: ${linHistReturns ? `SPY 10d=${linHistReturns.spy_10d_drawdown_pct}%, LIN-SPY 10d=${linHistReturns.lin_vs_spy_10d_pp}pp, QUAL-SPY 30d=${linHistReturns.qual_vs_spy_30d_pp}pp` : "unavailable"}`);
  console.log(`  LIN AI.PA:      ${output.LIN?.peer_relative_aipa ? `spread=${output.LIN.peer_relative_aipa.relative_spread_pp}pp` : "unavailable"}`);
  console.log(`  MSFT cohort PE: ${output.MSFT?.cohort_valuation ? `MSFT ${output.MSFT.cohort_valuation.msft_pe}x vs ${output.MSFT.cohort_valuation.cohort_count}-name cohort avg ${output.MSFT.cohort_valuation.cohort_avg_pe}x = ${output.MSFT.cohort_valuation.premium_pct}% premium` : "unavailable"}`);
  console.log(`  MSFT rotation:  ${output.MSFT?.cohort_relative ? `MSFT 30d=${output.MSFT.cohort_relative.msft_30d_return_pct}%, cohort=${output.MSFT.cohort_relative.cohort_avg_30d_return_pct}%, Δ=${output.MSFT.cohort_relative.rotation_pressure_pp}pp${output.MSFT.cohort_relative.rotation_pressure_active ? " [ACTIVE]" : ""}` : "unavailable"}`);
  console.log(`  LHX cohort PE:  ${output.LHX?.cohort_valuation ? `LHX ${output.LHX.cohort_valuation.lhx_pe}x vs ${output.LHX.cohort_valuation.cohort_count}-name cohort avg ${output.LHX.cohort_valuation.cohort_avg_pe}x = ${output.LHX.cohort_valuation.premium_pct}% premium` : "unavailable"}`);
  console.log(`  LHX rotation:   ${output.LHX?.cohort_relative ? `LHX 30d=${output.LHX.cohort_relative.lhx_30d_return_pct}%, cohort=${output.LHX.cohort_relative.cohort_avg_30d_return_pct}%, Δ=${output.LHX.cohort_relative.cohort_rotation_pp}pp${output.LHX.cohort_relative.cohort_rotation_active ? " [ACTIVE]" : ""}` : "unavailable"}`);
  console.log(`  LHX ITA-SPY:    ${output.LHX?.factor_flow?.ita_vs_spy_30d_pp != null ? `${output.LHX.factor_flow.ita_vs_spy_30d_pp >= 0 ? "+" : ""}${output.LHX.factor_flow.ita_vs_spy_30d_pp}pp` : "unavailable"}`);
  console.log(`  TMO peer P/E:   ${output.TMO?.peer_valuation ? `TMO ${output.TMO.peer_valuation.tmo_pe}x vs DHR ${output.TMO.peer_valuation.dhr_pe}x = ${output.TMO.peer_valuation.premium_pct}% premium` : "unavailable"}`);
  console.log(`  TMO biotech:    ${output.TMO?.biotech_overlay ? `XBI 30d=${output.TMO.biotech_overlay.xbi_30d_return_pct}%, 90d=${output.TMO.biotech_overlay.xbi_90d_return_pct}%${output.TMO.biotech_overlay.sympathy_setup_active ? " [SYMPATHY ACTIVE]" : ""}` : "unavailable"}`);
  console.log(`  TMO-DHR 30d:    ${output.TMO?.tactical_extras?.tmo_vs_dhr_30d_pp != null ? `${output.TMO.tactical_extras.tmo_vs_dhr_30d_pp >= 0 ? "+" : ""}${output.TMO.tactical_extras.tmo_vs_dhr_30d_pp}pp` : "unavailable"}`);
  console.log(`  MA twin PE:     ${output.MA?.twin_valuation ? `MA ${output.MA.twin_valuation.ma_pe}x vs V ${output.MA.twin_valuation.v_pe}x = ${output.MA.twin_valuation.premium_pct}% premium` : "unavailable"}`);
  console.log(`  MA duopoly:     ${output.MA?.duopoly_relative?.duopoly_vs_spy_pp != null ? `twin Δ=${output.MA.duopoly_relative.twin_spread_pp}pp${output.MA.duopoly_relative.twin_dislocation_active ? " [DISLOCATION]" : ""}, duopoly-SPY=${output.MA.duopoly_relative.duopoly_vs_spy_pp}pp (${output.MA.duopoly_relative.disruption_fear_regime})` : "unavailable"}`);
  console.log(`  ISRG cohort PE: ${output.ISRG?.cohort_valuation ? `ISRG ${output.ISRG.cohort_valuation.isrg_pe}x vs ${output.ISRG.cohort_valuation.cohort_count}-name cohort avg ${output.ISRG.cohort_valuation.cohort_avg_pe}x = ${output.ISRG.cohort_valuation.premium_pct}% premium` : "unavailable"}`);
  console.log(`  ISRG rotation:  ${output.ISRG?.cohort_relative ? `ISRG 30d=${output.ISRG.cohort_relative.isrg_30d_return_pct}%, cohort=${output.ISRG.cohort_relative.cohort_avg_30d_return_pct}%, Δ=${output.ISRG.cohort_relative.cohort_rotation_pp}pp${output.ISRG.cohort_relative.cohort_rotation_active ? " [ACTIVE]" : ""}` : "unavailable"}`);
  console.log(`  ISRG IHI-SPY:   ${output.ISRG?.factor_flow?.ihi_vs_spy_30d_pp != null ? `${output.ISRG.factor_flow.ihi_vs_spy_30d_pp >= 0 ? "+" : ""}${output.ISRG.factor_flow.ihi_vs_spy_30d_pp}pp` : "unavailable"}`);
  console.log(`  MLM cohort PE:  ${output.MLM?.cohort_valuation ? `MLM ${output.MLM.cohort_valuation.mlm_pe}x vs ${output.MLM.cohort_valuation.cohort_count}-name weighted aggregates cohort avg ${output.MLM.cohort_valuation.cohort_avg_pe}x = ${output.MLM.cohort_valuation.premium_pct}% premium [trailing]${output.MLM.cohort_valuation.trailing_discount_artifact_suspected ? " ⚠ ARTIFACT GATED — NOT A BUY" : ""}` : "unavailable"}`);
  console.log(`  MLM rotation:   ${output.MLM?.cohort_relative ? `MLM 30d=${output.MLM.cohort_relative.mlm_30d_return_pct}%, cohort=${output.MLM.cohort_relative.cohort_avg_30d_return_pct}%, Δ=${output.MLM.cohort_relative.peer_rotation_pp}pp${output.MLM.cohort_relative.peer_rotation_active ? " [ACTIVE]" : ""}` : "unavailable"}`);
  console.log(`  MLM vs VMC:     ${output.MLM?.cohort_relative?.vmc_spread_30d_pp != null ? `${output.MLM.cohort_relative.vmc_spread_30d_pp >= 0 ? "+" : ""}${output.MLM.cohort_relative.vmc_spread_30d_pp}pp/30d${output.MLM.cohort_relative.vmc_dislocation_active ? " [TWIN DISLOCATION]" : ""}` : "unavailable"}`);
  console.log(`  MLM XLB-SPY:    ${output.MLM?.factor_flow?.xlb_vs_spy_30d_pp != null ? `${output.MLM.factor_flow.xlb_vs_spy_30d_pp >= 0 ? "+" : ""}${output.MLM.factor_flow.xlb_vs_spy_30d_pp}pp` : "unavailable"}`);
  console.log(`  UBER cohort PE: ${output.UBER?.cohort_valuation ? `UBER ${output.UBER.cohort_valuation.uber_pe}x vs ${output.UBER.cohort_valuation.cohort_count}-name weighted marketplace cohort avg ${output.UBER.cohort_valuation.cohort_avg_pe}x = ${output.UBER.cohort_valuation.premium_pct}% premium [trailing GAAP] ⚠ GATED — record only` : "unavailable"}`);
  console.log(`  UBER rotation:  ${output.UBER?.cohort_relative ? `UBER 30d=${output.UBER.cohort_relative.uber_30d_return_pct}%, cohort=${output.UBER.cohort_relative.cohort_avg_30d_return_pct}%, Δ=${output.UBER.cohort_relative.peer_rotation_pp}pp${output.UBER.cohort_relative.peer_rotation_active ? " [ACTIVE]" : ""}` : "unavailable"}`);
  console.log(`  UBER vs DASH:   ${output.UBER?.cohort_relative?.dash_spread_30d_pp != null ? `${output.UBER.cohort_relative.dash_spread_30d_pp >= 0 ? "+" : ""}${output.UBER.cohort_relative.dash_spread_30d_pp}pp/30d` : "unavailable"}`);
  console.log(`  UBER XLY-SPY:   ${output.UBER?.factor_flow?.xly_vs_spy_30d_pp != null ? `${output.UBER.factor_flow.xly_vs_spy_30d_pp >= 0 ? "+" : ""}${output.UBER.factor_flow.xly_vs_spy_30d_pp}pp` : "unavailable"}`);
  console.log(`  UBER AV shock:  ${output.UBER?.tactical_extras?.worst_1d_return_5s_pct != null ? `worst 5s ${output.UBER.tactical_extras.worst_1d_return_5s_pct}% on ${output.UBER.tactical_extras.worst_1d_date}${output.UBER.tactical_extras.av_shock_candidate_active ? " [CANDIDATE]" : ""}` : "unavailable"}`);
  console.log(`  UBER config:    AV ${output.UBER?.fundamentals?.av_supply_regime_state ?? "—"} → ${UBER_AV_STATE_TO_REGIME[output.UBER?.fundamentals?.av_supply_regime_state] ?? "contested"} | DH ${output.UBER?.fundamentals?.dh_offer_state ?? "—"} (scored ${output.UBER?.fundamentals?.dh_basis_scored ?? "—"}) | tax release in TTM: ${output.UBER?.fundamentals?.tax_release_in_ttm ?? "—"}`);
  console.log(`  CVX oil regime: ${output.CVX?.oil_regime ? (output.CVX.oil_regime.driver_missing ? "NO BRENT — transitional fallback" : `Brent $${output.CVX.oil_regime.brent_spot} vs $${output.CVX.oil_regime.deck_brent} deck = ${output.CVX.oil_regime.deck_deviation_pct >= 0 ? "+" : ""}${output.CVX.oil_regime.deck_deviation_pct}% → ${output.CVX.oil_regime.oil_price_regime}${output.CVX.oil_regime.oil_price_regime !== "anchored" ? `-${output.CVX.oil_regime.regime_direction}` : ""}${output.CVX.oil_regime.brent_spot_stale ? " (STALE)" : ""}`) : "unavailable"}`);
  console.log(`  CVX deck TTM:   ${output.CVX?.fundamentals ? `Brent ${output.CVX.fundamentals.brent_ttm_avg ?? "—"} | HH ${output.CVX.fundamentals.henry_hub_ttm_avg ?? "—"} | window ends ${(output.CVX.fundamentals.ttm_window || []).slice(-1)[0] ?? "—"} | Q3'25 in TTM: ${output.CVX.fundamentals.q3_2025_in_ttm} | share base clean: ${output.CVX.fundamentals.share_count_base_clean}` : "unavailable"}`);
  console.log(`  CVX twin PE:    ${output.CVX?.twin_valuation ? `CVX ${output.CVX.twin_valuation.cvx_pe}x vs XOM ${output.CVX.twin_valuation.xom_pe}x = ${output.CVX.twin_valuation.premium_pct}% premium [trailing GAAP] ⚠ GATED — record only` : "unavailable"}`);
  console.log(`  CVX vs XOM:     ${output.CVX?.cohort_relative?.xom_spread_30d_pp != null ? `${output.CVX.cohort_relative.xom_spread_30d_pp >= 0 ? "+" : ""}${output.CVX.cohort_relative.xom_spread_30d_pp}pp/30d${output.CVX.cohort_relative.twin_dislocation_active ? " [TWIN DISLOCATION]" : ""}` : "unavailable"}`);
  console.log(`  CVX XLE-SPY:    ${output.CVX?.factor_flow?.xle_vs_spy_30d_pp != null ? `${output.CVX.factor_flow.xle_vs_spy_30d_pp >= 0 ? "+" : ""}${output.CVX.factor_flow.xle_vs_spy_30d_pp}pp (${output.CVX.factor_flow.energy_factor_bid})` : "unavailable"}`);
  console.log(`  CVX air pocket: ${output.CVX?.tactical_extras?.largest_1d_move_5s_pct != null ? `largest 5s ${output.CVX.tactical_extras.largest_1d_move_5s_pct}% on ${output.CVX.tactical_extras.largest_1d_date}${output.CVX.tactical_extras.air_pocket_candidate_active ? " [CANDIDATE]" : ""}` : "unavailable"}`);
  console.log(`  NVDA regime:    ${output.NVDA?.cycle_regime ? (output.NVDA.cycle_regime.driver_missing ? (output.NVDA.cycle_regime.driver_stale ? "STALE CONFIG — base triple" : "NO DRIVER — base triple") : `guide $${output.NVDA.cycle_regime.next_q_guide_midpoint_busd}B vs $${output.NVDA.cycle_regime.last_reported_revenue_busd}B = ${output.NVDA.cycle_regime.guided_sequential_growth_pct >= 0 ? "+" : ""}${output.NVDA.cycle_regime.guided_sequential_growth_pct}% → ${output.NVDA.cycle_regime.cycle_regime}`) + ` | print ${output.NVDA.cycle_regime.next_print_date} (${output.NVDA.cycle_regime.days_to_earnings}d)${output.NVDA.cycle_regime.earnings_window_active ? " [WINDOW]" : ""}` : "unavailable"}`);
  console.log(`  NVDA coverage:  ${output.NVDA?.capex_coverage?.capex_coverage_ratio != null ? `${output.NVDA.capex_coverage.capex_coverage_ratio}x (${output.NVDA.capex_coverage.coverage_zone})${output.NVDA.capex_coverage.coverage_partial ? " ⚠ PARTIAL" : ""} | big-4 FCF $${output.NVDA.capex_coverage.big4_fcf_ttm_busd}B (neg: ${output.NVDA.capex_coverage.big4_fcf_negative_names ?? "—"}) | Q capex YoY ${output.NVDA.capex_coverage.big4_capex_growth_yoy_pct != null ? (output.NVDA.capex_coverage.big4_capex_growth_yoy_pct >= 0 ? "+" : "") + output.NVDA.capex_coverage.big4_capex_growth_yoy_pct + "%" : "—"}` : "unavailable (PARTIAL — gate fails closed)"}`);
  console.log(`  NVDA canaries:  ${output.NVDA?.fundamentals ? `GM ${output.NVDA.fundamentals.gross_margin_pct ?? "—"}% (${output.NVDA.fundamentals.gross_margin_canary ?? "—"}; guide ${output.NVDA.fundamentals.gross_margin_guide_pct ?? "—"}%) | beat ${output.NVDA.fundamentals.beat_vs_guide_pct != null ? (output.NVDA.fundamentals.beat_vs_guide_pct >= 0 ? "+" : "") + output.NVDA.fundamentals.beat_vs_guide_pct + "%" : "—"}${output.NVDA.fundamentals.beat_inflection_flag ? " [INFLECTION]" : ""}` : "unavailable"}`);
  console.log(`  NVDA twin PE:   ${output.NVDA?.twin_valuation ? `NVDA ${output.NVDA.twin_valuation.nvda_pe}x vs AVGO ${output.NVDA.twin_valuation.avgo_pe}x = ${output.NVDA.twin_valuation.premium_pct}% premium [trailing GAAP] ⚠ GATED — record only` : "unavailable"}`);
  console.log(`  NVDA vs SMH:    ${output.NVDA?.cohort_relative?.smh_spread_30d_pp != null ? `${output.NVDA.cohort_relative.smh_spread_30d_pp >= 0 ? "+" : ""}${output.NVDA.cohort_relative.smh_spread_30d_pp}pp/30d${output.NVDA.cohort_relative.ai_trade_dislocation_active ? " [AI-TRADE DISLOCATION]" : ""}` : "unavailable"}`);
  console.log(`  NVDA SMH-SPY:   ${output.NVDA?.factor_flow?.smh_vs_spy_30d_pp != null ? `${output.NVDA.factor_flow.smh_vs_spy_30d_pp >= 0 ? "+" : ""}${output.NVDA.factor_flow.smh_vs_spy_30d_pp}pp (${output.NVDA.factor_flow.ai_factor_bid})` : "unavailable"}`);
  console.log(`  NVDA air pocket: ${output.NVDA?.tactical_extras?.largest_1d_move_5s_pct != null ? `largest 5s ${output.NVDA.tactical_extras.largest_1d_move_5s_pct}% on ${output.NVDA.tactical_extras.largest_1d_date}${output.NVDA.tactical_extras.air_pocket_candidate_active ? " [CANDIDATE]" : ""}` : "unavailable"}`);
  console.log(`  JPM regime:     ${output.JPM?.credit_regime ? (output.JPM.credit_regime.driver_missing ? "NO HY OAS — base triple" : `HY OAS ${output.JPM.credit_regime.hy_oas_bp}bp, 90d Δ ${output.JPM.credit_regime.hy_oas_90d_change_bp != null ? (output.JPM.credit_regime.hy_oas_90d_change_bp >= 0 ? "+" : "") + output.JPM.credit_regime.hy_oas_90d_change_bp + "bp" : "—"} → ${output.JPM.credit_regime.credit_regime.toUpperCase()}${output.JPM.credit_regime.regime_trigger ? ` (${output.JPM.credit_regime.regime_trigger})` : ""}`) : "unavailable"}`);
  console.log(`  JPM tang. book: ${output.JPM?.tangible_book?.verified ? `$${output.JPM.tangible_book.tbv_per_share} @${output.JPM.tangible_book.period_end} → P/TBV ${output.JPM.tangible_book.price_to_tbv}x (EDGAR, reconciled)` : output.JPM?.tangible_book ? `NOT VERIFIED (${output.JPM.tangible_book.reason ?? "stale or out of band"}) — buy side fails closed downstream` : "unavailable"}`);
  console.log(`  JPM peer P/TBV: ${output.JPM?.cohort_valuation?.peer_median_p_tbv != null ? `${output.JPM.cohort_valuation.peers_available}-peer median ${output.JPM.cohort_valuation.peer_median_p_tbv}x${output.JPM.cohort_valuation.premium_to_peer_median_pct != null ? ` → premium ${output.JPM.cohort_valuation.premium_to_peer_median_pct >= 0 ? "+" : ""}${output.JPM.cohort_valuation.premium_to_peer_median_pct}%` : ""}` : "unavailable"}`);
  console.log(`  JPM vs peers:   ${output.JPM?.cohort_relative?.peer_spread_30d_pp != null ? `30d spread ${output.JPM.cohort_relative.peer_spread_30d_pp >= 0 ? "+" : ""}${output.JPM.cohort_relative.peer_spread_30d_pp}pp vs ${output.JPM.cohort_relative.peers_available}-peer median, ${output.JPM.cohort_relative.peer_spread_z != null ? `z ${output.JPM.cohort_relative.peer_spread_z}` : `no z (${output.JPM.cohort_relative.peer_dislocation_basis ?? "no drift"})`}${output.JPM.cohort_relative.peer_dislocation_strong ? " [STRONG DISLOCATION]" : output.JPM.cohort_relative.peer_dislocation_active ? " [DISLOCATION]" : ""}` : "unavailable"}`);
  console.log(`  JPM KBWB-SPY:   ${output.JPM?.factor_flow?.kbwb_vs_spy_30d_pp != null ? `${output.JPM.factor_flow.kbwb_vs_spy_30d_pp >= 0 ? "+" : ""}${output.JPM.factor_flow.kbwb_vs_spy_30d_pp}pp (${output.JPM.factor_flow.bank_factor_bid})` : "unavailable"}`);
  console.log(`  Aux quotes:     ${Object.keys(auxQuotes).length} symbols (${Object.keys(auxQuotes).join(", ")})`);
  console.log(`═══════════════════════════════════`);

  writeFileSync("/tmp/market-data.json", JSON.stringify(output, null, 2));
  console.log("✓ Written to /tmp/market-data.json");
}

main().catch(e => { console.error("Fatal:", e); process.exit(1); });
