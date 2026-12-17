// score-engine.mjs — Deterministic scoring rules for quantitative inputs.
// Produces repeatable scores from the same data every time.
// The LLM handles qualitative interpretation; this handles the math.
//
// Architecture:
//   deterministic_score (this file) blends with llm_score (from Claude)
//   at per-timeframe weights — see BLEND_WEIGHTS / BLEND_WEIGHTS_BY_ARCHETYPE in blendScores().
//
// Each layer (tactical/positional/strategic) gets a deterministic sub-score
// that the LLM score is blended with at the layer level.
//
// Holding-specific scoring paths:
//   - CYCLICAL archetypes (GLNCY, AMKBY, PBR.A): inverted P/E (high PE = trough = buy)
//   - MOMENTUM_STORE_OF_VALUE (IBIT): softened RSI + wider daily bands,
//     inverted 52w + 200DMA-extension positional, phase-modified strategic
//   - SECULAR_GROWTH_MONOPOLY (ASML): dampened high-RSI, inverted 52w,
//     above_both_golden = 0, dampened trailing P/E, P/B and yield ignored
//   - DIVIDEND_COMPOUNDER (ENB): heavily dampened RSI (yield stock barely moves),
//     inverted 52w, yield-spread-vs-10Y as primary positional signal,
//     enhanced real yield + rate regime strategic scoring, P/B skipped
//   - CYCLICAL_TRADE_BELLWETHER (AMKBY): shipping-specific PE thresholds (more
//     extreme cycles), enhanced P/B (asset-heavy fleet), dampened MA golden cross,
//     dampened 52w at highs, GSCPI + HY OAS as strategic overlays
//   - HIGH_BETA_CRYPTO (ETHA): wider RSI/daily bands than IBIT (1.3-1.5x vol),
//     inverted 52w + 200DMA extension (no phase amplification), ETHA/IBIT alt-season
//     ratio as positional signal, all valuation skipped, enhanced macro sensitivity
//     [NOTE: archetype retained for backward compatibility — ETHA sold v4.13/v7.6]
//   - EM_DIVIDEND_GROWTH (KOF): dampened RSI (consumer staples barely move),
//     mildly inverted 52w, MXN/USD as FX regime signal, narrowed PE bands,
//     enhanced dividend yield scoring
//   - DIVERSIFIED_COMMODITY_TRADER (GLNCY): slightly dampened RSI, dampened MA/52w,
//     COPX ratio as copper regime, GSCPI + HY OAS as commodity demand proxies,
//     PE with higher floor (trading arm), enhanced P/B
//   - EM_STATE_OIL_DIVIDEND (PBR.A): slightly dampened RSI (volatile but oil-anchored),
//     WTI as primary commodity signal, BRL/USD as FX regime, enhanced dividend yield
//     bands (8-15%+ range), PE inverted (oil producer), P/B for reserves value
//   - OLIGOPOLY_QUALITY_COMPOUNDER (LIN) — V3: tightened RSI 35/70, compounder MA +
//     inverted 52w, peer P/E premium vs APD/AI.PA primary + 6M delta, narrowed yield
//     band, ROCE + op-margin durability, ASU utilization, price/mix ex-FX, BBB OAS,
//     EPS revisions, geo-weighted PMI composite, triangulated peer-relative, IV/RV,
//     QUAL factor flow, growth-scare, H2 layer concretized. Regime-conditional
//     composite weights gated by global PMI (>55 expansion / 48-55 neutral / <48 contraction).
//   - AI_INFRA_QUALITY_COMPOUNDER (MSFT) — V1: tightened RSI 40/65, compounder MA +
//     inverted 52w, drawdown-from-52w-high primary tactical (>12% setup, >20% strong),
//     cohort rotation vs GOOGL/META/AAPL avg 30d (BUY setup when MSFT lags), QUAL
//     factor flow, cohort P/E premium primary strategic, TIPS + DXY overlays.
//     V8.1: composite weights regime-conditional on real rate (fed funds − 10Y
//     TIPS): <0.5% accommodative 25/40/35 · 0.5–2% neutral 20/35/45 · >2%
//     restrictive 15/30/55.
//   - DEFENSE_PRIME_BACKLOG_COMPOUNDER (LHX) — V1: tightened RSI 40/70, compounder
//     MA + inverted 52w, drawdown-from-52w-high primary tactical (>10% setup, >18%
//     strong), cohort rotation vs LMT/NOC/RTX/GD avg 30d (BUY setup when LHX lags
//     larger primes), ITA vs SPY 30d factor flow (defense sector bid), cohort P/E
//     premium primary strategic (LHX historically -5 to -15% discount, compression
//     thesis), book-to-bill + backlog YoY + op/FCF margin + EPS revs positional
//     (null-safe — LLM sources via web search), dividend yield (aristocrat-track),
//     TIPS + VIX overlays. V8.1: composite weights regime-conditional on ITA vs
//     SPY 30d factor flow: >+1pp bid_active 25/45/30 · ±1pp neutral 20/40/40 ·
//     <−1pp bid_absent 15/35/50.
//   - LIFE_SCIENCES_QUALITY_COMPOUNDER (TMO) — V1: tightened RSI 35/70, compounder
//     MA + inverted 52w, drawdown-from-52w-high primary tactical (>15% setup, >25%
//     strong), biotech sympathy setup (TMO+XBI both down = collateral buy), DHR
//     peer relative (daily + 30d), peer P/E vs DHR primary strategic (mirrors LIN's
//     peer_valuation), XBI 90d biotech overlay positional (funding leads bookings
//     2-3Q), QUAL factor flow (reused from LIN), organic growth + bioprocessing
//     phase + op/FCF margin + EPS revs positional (null-safe — LLM sources),
//     TIPS + DXY + VIX overlays. V8.1: composite weights regime-conditional on
//     XBI 90d return: >+10% thawing 25/40/35 · ±10% neutral 20/35/45 · <−10%
//     frozen 15/30/55.
//   - AI_WORKFLOW_QUALITY_COMPOUNDER (NOW) — V1: tightened RSI 40/65, compounder MA +
//     inverted 52w, drawdown-from-52w-high primary tactical (>12% setup, >20% strong),
//     cohort rotation vs CRM/WDAY/ADBE avg 30d (BUY setup when NOW lags higher-beta
//     AI/SaaS), IGV vs SPY 30d factor flow (software sector bid), cohort P/E premium
//     primary strategic with NOW-SPECIFIC BANDS — NOW carries 80-120% premium to
//     cohort as BASELINE (higher growth + higher quality, structural), so <60% =
//     unusual discount = buy, >150% = stretched. cRPO growth (THE ops metric) +
//     subscription growth + $1M+ deals + federal contract growth + op/FCF margin
//     positional (null-safe — LLM sources). TIPS + DXY + VIX overlays.
//     V8.1: composite weights regime-conditional on real rate — see below.
//   - PAYMENTS_NETWORK_QUALITY_COMPOUNDER (MA) — V1: tightened RSI 40/65, compounder
//     MA-trend + inverted 52w, drawdown-from-52w-high primary tactical (>12% setup,
//     >20% strong), twin dislocation vs V 30d (duopoly twins rarely diverge — MA
//     lagging V by >4pp without an MA-specific break = buy setup), duopoly (MA+V avg)
//     vs SPY 30d fear-regime read (narrative-driven duopoly weakness = buy setup),
//     QUAL factor flow, twin P/E premium vs V primary strategic with MA-SPECIFIC
//     BANDS — MA carries 10-20% premium to V as BASELINE (faster grower, larger VAS
//     mix), so <5% = compressed = buy, >25% = rich. Cross-border volume growth (THE
//     ops metric) + GDV + switched txns + VAS + rebates discipline + buyback pace +
//     stablecoin/disruption/regulation categoricals positional/strategic (null-safe —
//     LLM sources). Interchange regulation "passed" and disruption evidence
//     "material" are deterministic thesis-break penalties. TIPS + DXY + VIX overlays
//     (DXY weighted heavier — ~2/3 international revenue). V8.2: composite weights
//     regime-conditional on duopoly vs SPY 30d — see below.
//   - SURGICAL_ROBOTICS_MOAT_COMPOUNDER (ISRG) — V1: RSI bands 38/68 (beta ~1.7 —
//     slightly wider than the low-vol compounders), compounder MA-trend + inverted
//     52w, drawdown-from-52w-high primary tactical (>15% setup, >25% strong, ladder
//     extended to >35%), cohort fear-rotation vs MDT/SYK/BSX avg 30d (BUY setup when
//     ISRG lags on competition/instrument headlines without procedure evidence), IHI
//     vs SPY 30d factor flow (devices sector bid), cohort P/E premium primary
//     strategic with ISRG-SPECIFIC BANDS — ISRG carries 60-120% premium to cohort as
//     BASELINE (category king, ~86% recurring annuity), so <60% = unusual discount =
//     buy, >150% = stretched; absolute PE is NEVER the signal. Procedure growth (THE
//     ops metric, guide 13.5-15.5%) + dV placements/dV5 mix + Ion + recurring % +
//     I&A + installed base + op margin positional (null-safe — LLM sources).
//     moat_status "eroding"/"breached" and instrument_transition_status
//     "quantified_material" are deterministic thesis-break penalties;
//     "quantified_manageable" is a relief-catalyst buy. TIPS + VIX + DXY overlays.
//     V8.2: composite weights regime-conditional on IHI vs SPY 30d — see below.
//
// V8.1 (June 2026): regime-conditional composite weights extended from LIN to the
// V1 compounders, mirroring the LIN V3 three-state pattern (±5pp shifts off each
// archetype's static base; missing driver data → static base + "neutral" + null):
//   - MSFT + NOW gated on real rate (fed funds − 10Y TIPS): <0.5% accommodative
//     25/40/35 · 0.5–2% neutral 20/35/45 · >2% restrictive 15/30/55.
//   - LHX gated on ITA vs SPY 30d factor flow: >+1pp bid_active 25/45/30 ·
//     ±1pp neutral 20/40/40 · <−1pp bid_absent 15/35/50.
//   - TMO gated on XBI 90d return: >+10% thawing 25/40/35 · ±10% neutral
//     20/35/45 · <−10% frozen 15/30/55.
//   Blend weights (det/llm per layer) deliberately untouched — held until accuracy
//   data justifies changes. New return fields regimeDriver (numeric) + regimeBasis
//   (string) are additive; regimePmi keeps its LIN-only meaning for contract
//   stability. Layer scoring logic unchanged.
//
// V8.2 (July 2026): HOLDINGS ADD — MA (payments_network_quality_compounder) and
// ISRG (surgical_robotics_moat_compounder). 12 → 14 scored holdings. Two new
// archetype branches per layer + two new V8.1-pattern regime gates (same
// three-state structure, same ±5pp shifts off each 20/35/45 base; missing
// driver data → static base + "neutral" + null driver):
//   - MA gated on duopoly (MA+V avg) vs SPY 30d relative strength: >+3pp
//     fear_receding 25/40/35 · −5..+3pp neutral 20/35/45 · <−5pp fear_regime
//     15/30/55 (fear regime = strategic/valuation anchor dominates — the
//     narrative-cycle drawdown IS the thesis).
//   - ISRG gated on IHI vs SPY 30d factor flow: >+1pp bid_active 25/40/35 ·
//     ±1pp neutral 20/35/45 · <−1pp bid_absent 15/30/55.
//   Neither added to CYCLICAL_ARCHETYPES (both compounders — standard/premium
//   PE logic; ISRG explicitly requires high-multiple tolerance, NOW-style).
//   Blend weights untouched (both archetypes use defaults). Existing layer
//   scoring logic unchanged — additions only.

//
// V8.3 (August 2026): HOLDINGS SWAP — sold IBIT (momentum_store_of_value),
// bought RDDT (hypergrowth_platform_monetizer). Still 14 scored holdings.
// One new archetype branch per layer + one new regime gate on the V8.1 pattern.
//   - HYPERGROWTH_PLATFORM_MONETIZER (RDDT) — V1: widest bands in the book
//     (beta 1.94) — RSI 32/72, daily-move noise floor ±4%, drawdown ladder
//     scaled to 60% (setup >25%, strong >40%) rather than the compounders' 40%.
//     Ads-cohort rotation vs META/PINS/APP at a −8pp threshold (NOT ISRG's −6pp:
//     6pp is inside this name's noise band). Positional runs on ad revenue
//     growth (THE ops metric), ARPU expansion, DAUq, EBITDA/FCF margin and SBC
//     trend. Strategic runs on ads-cohort P/E, search-referral status,
//     licensing state, NET share count and competitive threat.
//     Regime gate: XLC vs SPY 30d factor flow — >+1pp bid_active 30/35/35 ·
//     ±1pp neutral 25/35/40 · <−1pp bid_absent 20/30/50.
//   TWO CALIBRATION GUARDRAILS ARE LOAD-BEARING HERE — both would otherwise pin
//   strategic near −100 every single run:
//     (a) PEG ARTIFACT GATE. RDDT forward PEG sits near 0.09 because EPS is
//         inflecting off a near-zero base. Any forward_peg < 0.4 scores ZERO
//         and is annotated as an artifact. It is not a 10x margin of safety.
//     (b) PARTIAL-WINDOW DAMPING. RDDT listed March 2024, so own-history
//         multiple anchors span ~2.4 years across the crossing into GAAP
//         profitability. P/S-vs-own-history contributions are HALVED relative
//         to what the ISRG/NOW own-history pattern would assign, and any
//         absolute-PE fallback uses deliberately wide, humble bands.
//   Dilution is scored on NET share count change (positive = dilution), never
//   on buyback yield: RDDT repurchased $235M in Q2 2026 while share count still
//   rose ~2.8%. Not added to CYCLICAL_ARCHETYPES — high trailing P/E here does
//   NOT signal trough earnings (that inversion is for GLNCY/AMKBY/PBR.A only).
//   Blend weights untouched (archetype uses defaults). IBIT's
//   momentum_store_of_value branches are RETAINED as dead code for historical
//   re-scoring, exactly as high_beta_crypto (ETHA) was after v7.6.

// V8.4 (August 2026): HOLDINGS SWAP — sold RDDT (hypergrowth_platform_monetizer),
// bought MLM (reserve_moat_infrastructure_compounder). Still 14 scored holdings.
// One new archetype branch per layer + one new regime gate.
//   - RESERVE_MOAT_INFRASTRUCTURE_COMPOUNDER (MLM) — V1: LIN-class bands
//     (beta 1.11, NOT RDDT's 1.94) — RSI 38/70, daily-move noise floor ±2%,
//     drawdown ladder scaled to 35% (setup >15%, strong >25%). Aggregates-cohort
//     rotation vs VMC/CRH/EXP at a −5pp threshold (TIGHTER than RDDT's −8pp:
//     on a beta-1.11 name a 5pp/30d divergence is information, not noise) —
//     and this MUST stay aligned with fetch-market-data v4.17, which sets
//     peer_rotation_active on the same −5pp boundary.
//     The VMC twin spread is scored SEPARATELY from the cohort average, on the
//     MA/V duopoly-twin pattern: MLM and VMC are the two dominant US aggregates
//     franchises and rarely diverge for non-operating reasons.
//     Positional runs on MIX-ADJUSTED ORGANIC PRICING (THE moat metric),
//     organic volume, cash gross profit per ton, COGS/ton ex-freight, the
//     end-market split and a weather gate. Strategic runs on forward PE +
//     EV/EBITDA, the VMC twin premium, federal authorization status, the LNA
//     pro-forma glidepath and NET share count.
//     Regime gate: PUBLIC CONSTRUCTION FUNDING (federal surface-transportation
//     authorization status, with state DOT budget trend as secondary read) —
//     funded 25/40/35 · neutral 20/35/45 · unfunded 15/30/55. The weight triple
//     is deliberately COPIED FROM LIN rather than invented: MLM is the same
//     species of asset (capital-intensive quality industrial with oligopoly
//     pricing) and a triple with calibration history beats one without.
//     ⚠ CALIBRATION: "short_term_extension" maps to NEUTRAL, not contraction.
//     Twelve extensions followed TEA-21 and ten followed SAFETEA-LU — patches
//     are the historical rule, and mapping the single most likely outcome to a
//     contraction would print a false trim for months.
//   THREE CALIBRATION GUARDRAILS ARE LOAD-BEARING HERE:
//     (a) DIVESTITURE-GAIN PE GATE. MLM's trailing P/E sits near 12.9x against
//         a ~26.8x forward because the TTM window carries a large non-operating
//         gain from the Quikrete asset exchange (TTM profit margin 36.7%
//         EXCEEDS gross margin 28.2% — impossible from operations). Trailing
//         P/E is scored ZERO whenever trailing < 0.6 × forward, and the
//         cohort-premium branch additionally honours premium_pct_reliable from
//         fetch v4.17. Without both, strategic pins near −100 on an accounting
//         artifact. This is the structural INVERSE of RDDT's PEG gate — same
//         architectural slot, opposite mechanism.
//     (b) ACQUISITION-ACCOUNTING DAMPING. Reported aggregates ASP is
//         mix-contaminated during integration (Q2'26: −2% reported vs +3.7%
//         organic mix-adjusted) and is NEVER scored — the engine keys on
//         mix_adjusted_organic_pricing_pct only. Leverage is scored against the
//         stated 3.7x→sub-2.5x/24-month GLIDEPATH, never the level. ROIC is
//         flagged denominator-distorted rather than scored as a quality break.
//     (c) WEATHER GATE. Aggregates is the most weather-contaminated quarterly
//         print in the book. A negative organic-volume reading accompanied by
//         weather_impact_flag = "material_headwind" has its penalty REMOVED,
//         not merely reduced. Rain is not demand destruction.
//   Dilution is scored on NET share count change with the sign convention
//   INVERTED relative to RDDT: negative = buyback. MLM is down ~1.1% YoY and
//   genuinely satisfies the portfolio's buyback criterion — but $6.5B of LNA
//   stock consideration against a ~$31.6B market cap is material issuance, so
//   pro_forma_share_count_change_pct is scored alongside it.
//   Dividend yield is NOT scored at all (0.64% — this is not ENB/LIN/KOF).
//   NOT added to CYCLICAL_ARCHETYPES — aggregates have no exchange price and no
//   commodity cycle to trough against; the GLNCY/AMKBY/PBR.A P/E inversion does
//   NOT apply. Blend weights untouched (archetype uses defaults).
//   RDDT's hypergrowth_platform_monetizer branches are RETAINED as dead code
//   for historical re-scoring, exactly as momentum_store_of_value (IBIT) was
//   after V8.3 and high_beta_crypto (ETHA) after v7.6.

// V8.5 (October 2026): HOLDINGS SWAP — sold PBR.A (em_state_oil_dividend),
// bought UBER (marketplace_demand_aggregator). Still 14 scored holdings.
// One new archetype branch per layer + one new categorical regime gate.
//   - MARKETPLACE_DEMAND_AGGREGATOR (UBER) — V1: bands between MLM and RDDT
//     (beta 1.26) — RSI 35/70, daily-move noise floor ±2.5%, drawdown ladder
//     scaled to 50% (setup >18%, strong >30%). Marketplace-cohort rotation vs
//     DASH/LYFT/GRAB (weighted .50/.25/.25) at a −6pp threshold — and this
//     MUST stay aligned with fetch-market-data v4.19, which sets
//     peer_rotation_active on the same −6pp boundary. The DASH spread is
//     REPORTED, NOT SCORED: DASH is the heaviest cohort weight, not a twin, so
//     scoring it again would double-count. The signature tactical setup is the
//     AV-HEADLINE SHOCK — fetch v4.19's price screen (≤ −4% session in the last
//     5, not a print day) scored lightly as an unattributed candidate and fully
//     only once fundamentals.av_headline_shock_active confirms it.
//     Positional runs on constant-currency gross bookings, the MOBILITY CANARY
//     (Mobility GB cc growth — below 12% while Delivery holds is the
//     AV-disintermediation signature and the thesis-level falsifier), trips,
//     Adj EBITDA as % of bookings, Mobility segment OI, incentive pressure,
//     guide vs consensus and EPS revisions. The MA map and 52w ladder are
//     DAMPENED (RDDT-style map, −35 floor): below-both on this name may be the
//     market pricing a live structural falsifier, not a fear cycle.
//     Strategic runs on SBC-adjusted OWNER FCF YIELD (the flagship), non-GAAP
//     forward PE, basis-tagged EV / Adj EBITDA, the AV supply state, the
//     exclusive pipeline, Delivery Hero state, gross leverage vs the stated
//     <2x ceiling and NET share count.
//     Regime gate: AV SUPPLY (human-maintained categorical from fetch v4.19) —
//     aggregating 25/40/35 · contested 20/35/45 · disintermediating 15/30/55.
//     The triple is LIN/MLM's, reused for its calibration history.
//     ⚠ CALIBRATION: "leader_exiting_tail_aggregating" — Waymo going direct
//     while the tail of AV operators signs on — maps to CONTESTED and scores
//     ZERO. The leader exiting was the base case and is in the price.
//   FIVE CALIBRATION GUARDRAILS ARE LOAD-BEARING HERE:
//     (a) GAAP EARNINGS GATE. TTM GAAP net income carries a $4.9B tax
//         valuation-allowance release (rolls off at the 2026-11-04 print) and
//         ±$1.5B quarterly equity revaluations that never roll off. Trailing
//         P/E is NEVER scored — not by threshold, not after the roll-off — and
//         the cohort premium honours premium_pct_reliable (hard FALSE from fetch
//         v4.19). ⚠ The roll-off roughly doubles trailing P/E overnight; the
//         gate is what keeps that from reading as a re-rating.
//     (b) REVENUE NULL SIGNAL. Business-model changes cut Q2'26 revenue growth
//         by 8pp; revenue is surfaced as a NOTE only. (b') BASIS ASSERTION:
//         EV / Adj EBITDA is scored only when tagged adjusted_sbc_excluded_*;
//         EV / GAAP EBITDA and EV / (Adj − SBC) are notes, never compared.
//     (c) OWNER-FCF RULE. Yield is scored after SBC; buybacks on NET share
//         count, never gross dollars.
//     (d) DELIVERY HERO scored standalone until closed; leverage against the
//         stated <2x gross ceiling, not the level; no synergies credited.
//     (e) VALUE-TRAP GATE. av_supply_regime "disintermediating" AND Mobility
//         GB cc < 12% (or unknown — FAILS CLOSED) → strategic floored at 0.
//         Enforced twice: on the deterministic strategic score here, and on
//         the BLENDED strategic score in blendScores(), because the LLM carries
//         70% of that layer and a deterministic-only cap would leak. The
//         blendScores() change is flag-driven (value_trap_gate_active on the
//         deterministic strategic result) and is a no-op for every other
//         archetype — no other branch sets the flag.
//   Dividend yield is a NON-FIELD (no dividend). NOT added to
//   CYCLICAL_ARCHETYPES — the PBR.A inverted-PE logic this slot used to carry
//   does NOT apply; the post-roll-off jump in trailing P/E is accounting, not a
//   cycle. Blend weights untouched (archetype uses defaults).
//   regimeDriver is null for UBER: the gate is categorical with no numeric
//   driver (regimeBasis "av_supply_regime_state" carries the provenance).
//   PBR.A's em_state_oil_dividend branches are RETAINED as dead code for
//   historical re-scoring, exactly as RDDT's were after V8.4, IBIT's after
//   V8.3 and ETHA's after v7.6. em_state_oil_dividend stays in
//   CYCLICAL_ARCHETYPES for the same reason.

// V8.6 (October 2026): HOLDINGS SWAP — sold ENB (dividend_compounder), bought
// CVX (integrated_major_capital_returner). Still 14 scored holdings. BUILT ON
// V8.5 (PBR.A → UBER): both swaps live in this file, so V8.6 supersedes V8.5 —
// deploy this one, not both. One new archetype branch per layer + the first
// NUMERIC price-level regime gate since V8.1's factor spreads.
//   - INTEGRATED_MAJOR_CAPITAL_RETURNER (CVX) — V1. A capital-return franchise
//     (capex + dividend breakeven < $50 Brent through 2030, $10–20B/yr buybacks
//     at $60–80, a 39-year dividend streak) bolted to a commodity that sets the
//     level of every reported number. Scored at CHEVRON'S OWN $70 BRENT
//     PLANNING DECK, never at spot.
//     Tactical: RSI 35/70, ±2% daily noise floor, drawdown ladder (setup >12%,
//     strong >20% — 2026 realized a 21.5% oil-driven drawdown on a 0.52 beta).
//     The signature setup is the XOM TWIN DISLOCATION (CVX lagging XOM by
//     >4pp/30d — MUST match fetch-market-data v4.20's twin_dislocation_active
//     boundary), oil-neutral by construction. ★ REGIME-AWARE: in a
//     DISLOCATED-HIGH regime, drawdowns, down days and down air pockets are
//     the windfall premium unwinding — information, not oversold — and score
//     ZERO (precedent: 2026-04-01, −4.6% on Iranian de-escalation headlines,
//     the worst day of a −21.5% unwind from 03-27 to 07-01 as Brent fell from
//     ~$118 to ~$72). RSI >70 with price >10% over SMA50 in that regime is a
//     trim lean. The air-pocket screen (|move| ≥ 4%, XLE-aligned) is scored
//     only where its classification is unambiguous from price alone.
//     Positional: dampened MA map and 52w ladder (a trend break in an oil
//     major usually IS the commodity); production vs the FY26 guide (never
//     YoY — Hess anniversary), the TCO/CPC CANARY (~$6B of Chevron-share FCF
//     at $70 exits via one pipeline to a Black Sea terminal: "broken" is a
//     thesis-level penalty), capex vs guide and the $21B ceiling, the
//     next-quarter buyback guide, and EPS revisions scored ONLY in an anchored
//     regime (elsewhere they track the strip).
//     Strategic: NORMALIZED adjusted FCF at the $70 Brent / $3.50 Henry Hub
//     deck (Chevron's FY26 sensitivities: ~$0.60B per $1 Brent, ~$0.70B per $1
//     HH; downstream measured against a $3.0B/yr mid-cycle — v1 assumptions
//     recorded 2026-10-27), the PRICE-IMPLIED BRENT at a 6% yield, the forward
//     twin premium vs XOM (secondary), breakeven vs $50, NET period-end share
//     count on a clean post-Hess base, and net debt ex-HESM deconsolidation.
//     Regime gate: OIL PRICE — spot Brent vs the $70 deck, |dev| ≤ 20%
//     anchored 25/40/35 · ≤ 40% transitional 20/35/45 · beyond dislocated
//     15/30/55. Identical bands to cvx-strategy.jsx v1 and fetch v4.20.
//     regimeDriver is the numeric deviation (%); regime carries the direction
//     ("dislocated_high", "transitional_low", plain "anchored").
//   FIVE CALIBRATION GUARDRAILS ARE LOAD-BEARING HERE:
//     (a) WINDFALL NORMALIZATION. Trailing GAAP P/E and consensus forward P/E
//         are NEVER scored — in either direction, and NOT via the cyclical
//         inversion (CVX is deliberately NOT in CYCLICAL_ARCHETYPES; explicit
//         deck normalization supersedes it). ⚠ The 2026-10-30 print rolls Q3'25
//         ($1.82 GAAP on $69 Brent) out of the TTM: trailing P/E falls ~22x →
//         ~17x with no change in the business. The trailing twin premium vs XOM
//         honours premium_pct_reliable (hard FALSE from fetch v4.20).
//     (b) TIMING + WORKING CAPITAL. Single-quarter EPS and headline CFFO are
//         contaminated (Q1'26 CFFO $2.5B vs $7.1B ex-WC). Only TTM ex-WC and
//         adjusted FCF feed the normalization. DD&A ($23–24B) above organic
//         capex ($18–19B) means earnings understate cash — FCF is the anchor.
//     (c) HESS ANNIVERSARY. Share count is scored ONLY when fetch v4.20 reports
//         share_count_base_clean (both period ends after 2025-07-18); production
//         is scored vs guide, never YoY.
//     (d) BALANCE-SHEET OPTICS. Leverage is read EX-deconsolidation: the HESM
//         exit removes ~$3.7B of debt with no cash generated.
//     (e) CYCLE-POSITION GATE. DISLOCATED-HIGH (Brent > $98): strategic may not
//         sit on the BUY side unless the normalized FCF yield is ≥ 6% on a FULL
//         normalization — FAILS CLOSED on null or partial. DISLOCATED-LOW
//         (Brent < $42): strategic may not sit on the TRIM side unless that
//         yield is < 4% — the framework's trough-entry rule made mechanical.
//         Enforced twice, as UBER's value-trap gate is: on the deterministic
//         score here and on the BLENDED score in blendScores(), flag-driven
//         (cycle_gate_side on the deterministic strategic result). ⚠ The
//         normalization inputs (TTM adjusted FCF, TTM downstream earnings) are
//         LLM-sourced and null in the engine's fetch-only data today, so while
//         Brent sits above $98 the gate holds strategic at or above zero every
//         day. That is the designed fail-closed behaviour, not a bug.
//   Dividend yield is REPORTED, NOT SCORED — ENB's spread-vs-10Y logic is
//   explicitly not inherited. Blend weights untouched (archetype uses
//   defaults). ENB's dividend_compounder branches are RETAINED as dead code
//   for historical re-scoring, exactly as PBR.A's were after V8.5.

// V8.7 (October 2026): HOLDINGS ADD — NVDA (ai_compute_platform_cycle_leader).
// 14 → 15 scored holdings. An ADD, not a swap (the V8.2 MA/ISRG precedent):
// nothing retires, no slot's logic transfers, no branch becomes dead code.
// BUILT ON V8.6 (ENB → CVX): every prior swap lives in this file, so V8.7
// supersedes V8.6 — deploy this one, not both. One new archetype branch per
// layer + a NUMERIC cycle regime gate whose driver is a per-print config
// constant (fetch v4.21) rather than an API series.
//   - AI_COMPUTE_PLATFORM_CYCLE_LEADER (NVDA) — V1. A platform franchise
//     (CUDA / NVLink / the full-stack rack, 80–85% accelerator share, 75%
//     gross margins, ~$235B of buyback capacity) that is nonetheless a
//     CYCLICAL DRESSED AS A COMPOUNDER: every reported number sits on a capex
//     cycle funded by four customers' cash flows — and, since the October 2026
//     prints, by their debt. Scored against THE CUSTOMERS' CAPACITY TO FUND
//     THE CYCLE, never against its own peak-cycle earnings.
//     Tactical: RSI 35/70, ±2.5% daily noise floor (beta ~2.1 — bands sit
//     between UBER's and RDDT's), drawdown ladder scaled to 40% (setup >15%,
//     strong >25%; routine pullbacks run 15–20%, April 2025 reached −37%).
//     The signature setup is the AI-TRADE DISLOCATION (NVDA lagging SMH by
//     >5pp/30d — MUST match fetch v4.21's ai_trade_dislocation_active
//     boundary): rotation within the trade, not a thesis change. ★ COVERAGE-
//     AWARE: while the big-four coverage ratio is below 1.0 or unknown, a
//     drawdown is funding anxiety being priced — the mechanism that produces
//     digestion — and scores at HALF amplitude (not zero, as CVX's windfall
//     unwind does: nine of twelve ≥20% NVDA dips since 2010 were higher a year
//     on). Near highs in that state is a mild trim lean. The air-pocket screen
//     (|move| ≥ 4%, SMH-aligned) scores only where price alone classifies it:
//     a sector-wide drop is a light buy with coverage ≥ 1.0 and information
//     without it; an NVDA-specific drop (≥3pp worse than SMH) is never bought
//     blind.
//     Positional: dampened MA map and 52w ladder (RDDT/UBER-style, −35 floor —
//     a trend break here may be the market pricing digestion, a live
//     structural falsifier); the two CANARIES — gross margin vs the 74% guide
//     (≥73 intact · 70–73 degraded · <70 broken = thesis-level, pricing power
//     failing) and the aggregate hyperscaler capex-guide TRAJECTORY (one cut =
//     trim, two = thesis-level); beat magnitude vs NVIDIA's own guide midpoint
//     (14 straight; <3% or a miss = inflection flag); SHARE CAPTURE (Data
//     Center YoY growth minus big-four capex YoY growth — two quarters
//     negative = share loss to custom silicon / AMD); the receivables canary;
//     Rubin ramp status; and EPS revisions scored ONLY in a MODERATION regime
//     (elsewhere they are the cycle talking).
//     Strategic: the CAPEX COVERAGE RATIO — big-four TTM operating cash flow
//     over TTM capex, computed from SEC filings by fetch v4.21 (≥1.2
//     self-funded · 1.0–1.2 stretched · <1.0 debt-funded) — as the flagship;
//     forward PEG on FY2 consensus read THROUGH the cycle gate; CLEAN trailing
//     P/E (GAAP EPS ex equity-securities gains) as context; the forward twin
//     premium vs AVGO (secondary); financed-demand share; diluted share count;
//     Taiwan headline classification; accelerator share.
//     Regime gate: CAPEX CYCLE — guided_sequential_growth_pct (next-quarter
//     revenue guide midpoint / last reported quarter − 1): > +10% expansion
//     15/30/55 · 0–10% moderation 25/40/35 · < 0% digestion 15/30/55; missing
//     or STALE driver → base 20/35/45 (regime "base" / "base_stale"). Identical
//     bands to nvda-strategy.jsx v1 and fetch v4.21. ★ Note the shape: BOTH
//     extremes upweight strategic (unlike every prior three-state gate, which
//     is monotonic). In expansion the prints carry no information (14 straight
//     beats) and the honest question is cycle DURATION; in digestion reported
//     numbers collapse and the honest question is what the stock discounts
//     through the trough. Moderation is where the inflection is decided IN
//     the prints, so near-term layers carry it. regimeDriver is the numeric
//     growth (%); the driver is a per-print constant, so fetch's driver_stale
//     flag is honoured here: a stale guide never scores EXPANSION for weeks
//     after a guide-down.
//   SEVEN CALIBRATION GUARDRAILS ARE LOAD-BEARING HERE:
//     (a) PEAK-MULTIPLE TRAP + GAAP CONTAMINATION. Trailing GAAP P/E is NEVER
//         scored — GAAP EPS carries gains on equity securities (the marks on
//         NVIDIA's own customer stakes: $15.9B Q1 FY27, ~$5.7B Q2 FY27, ~11%
//         of GAAP net income) — and the trailing twin premium vs AVGO honours
//         premium_pct_reliable (hard FALSE from fetch v4.21). A CLEAN trailing
//         P/E (ex-gains) is computed when the LLM supplies the inputs and
//         scored lightly as context (~30x today, not 26.8x). The 13–14x FY2
//         forward P/E is a PEAK-CYCLE number and is never scored on its own:
//         forward PEG is read only through the cycle gate. Non-GAAP has
//         included SBC since Q1 FY27 — nothing is added back twice.
//     (b) CASH-CONVERSION NULL. Single-quarter FCF is a null signal during a
//         product ramp (Q2 FY27 OCF $24.1B on $59.7B of net income; inventory
//         $32B ahead of Vera Rubin; DSO 60). TTM FCF and the DSO TREND score;
//         two quarters of receivables outgrowing revenue is a canary and DOES
//         score.
//     (c) VENDOR-FINANCED DEMAND. Revenue from customers NVIDIA has invested
//         in or financed carries a quality discount (financed_demand_share_pct
//         above 15% is a strategic headwind); the equity marks are never a
//         positive; the $100B OpenAI LOI — never signed — is never credited.
//     (d) CHINA IS AN OPTION. Zero in every guide since Q1 FY27. Revenue that
//         appears is a small positional positive; enforcement/legal headlines
//         are notes.
//     (e) CYCLE-POSITION GATE. EXPANSION: strategic may not sit on the BUY side
//         unless the coverage ratio is ≥ 1.0 on a FULL four-company read AND
//         forward PEG ≤ 1.0 AND gross margin ≥ 70% — FAILS CLOSED on null or
//         partial coverage (a three-company ratio that drops Amazon, TTM FCF
//         −$42.4B, OVERSTATES coverage). DIGESTION: strategic may not sit on
//         the TRIM side unless the franchise is impaired (gross margin < 60% or
//         forward PEG > 2.5) — the framework's trough-entry rule made
//         mechanical; a trailing-P/E spike on collapsing earnings is not a
//         sell. Enforced twice, as CVX's gate is: on the deterministic score
//         here and on the BLENDED score in blendScores(), via the same
//         cycle_gate_active / cycle_gate_side flags (the blendScores() clamp
//         is already archetype-agnostic — no change there beyond the comment).
//         ⚠ Forward PEG is LLM-sourced and null in the engine's fetch-only
//         data today, so while the regime reads EXPANSION the gate holds
//         strategic at or above zero every day. Designed fail-closed
//         behaviour, as with CVX's normalization.
//     (f) CONCENTRATION + CUSTOM SILICON. Share capture is the competitive
//         read; accelerator share below 75% (the 80–85% band breached) is a
//         strategic headwind. Hyperscale is 55% of Data Center revenue.
//     (g) TAIWAN / SUPPLY. Cross-strait headlines are scored by CLASS
//         (duration_changing = strategic headwind and said so; nvda_asset =
//         assessed; noise = zero), never on sight. Shared tail with ASML —
//         sized upstream, not here.
//   Dividend yield (~0.5%) is a NON-SIGNAL. NOT added to CYCLICAL_ARCHETYPES —
//   the GLNCY/AMKBY inversion does not apply in expansion, and in digestion the
//   cycle gate handles the trough explicitly. Blend weights untouched
//   (archetype uses defaults). regimeBasis "guided_sequential_growth_pct".

// V8.8 (December 2026): HOLDINGS SWAP — sold NOW (ai_workflow_quality_compounder),
// bought JPM (fortress_franchise_capital_compounder). Still 15 scored holdings.
// BUILT ON V8.7 (NVDA add): every prior swap and add lives in this file, so
// V8.8 supersedes V8.7 — deploy this one, not both. One new archetype branch
// per layer + a NUMERIC credit-cycle regime gate whose driver has TWO legs
// (level and velocity), both self-updating from FRED via fetch v4.22.
//   - FORTRESS_FRANCHISE_CAPITAL_COMPOUNDER (JPM) — V1. A deposit and payments
//     franchise whose real product is RETURN ON TANGIBLE EQUITY: a 17%
//     through-the-cycle target, 20%+ today. Scored on WHAT RETURN THE PRICE
//     DISCOUNTS, never on the multiple of an earnings number.
//     Tactical: RSI 35/70, ±1.5% daily noise floor (beta ~1.03), drawdown
//     ladder (setup >12%, strong >20%). The signature setup is the PEER-MEDIAN
//     DISLOCATION. ★ No twin and no weighted cohort — no bank shares JPM's mix —
//     so the benchmark is the MEDIAN of BAC / WFC / C / GS / MS (null below
//     three). ★ And the spread DRIFTS: JPM has out-returned the group for
//     years, so every other branch's "lagging by Npp" test is wrong here. The
//     read is the 30-session spread less its own trailing mean, in trailing
//     SDs (fetch v4.22): z ≤ −1.5 setup, ≤ −2.0 strong — MUST match fetch's
//     peer_dislocation_active / _strong boundaries. Without an SD it degrades
//     to an indicative half-weight read; with no drift at all the raw spread
//     is NOT scored. A −3% session is a HEADLINE MOVE scored by class
//     (LLM-sourced): sector_macro is a buy with the canaries unbroken,
//     guidance is information, credit_event / cyber_legal are assessed and
//     never bought on sight. KBWB vs SPY is the factor (±2pp).
//     Positional: CVX's dampened MA map and 52w ladder (a trend break in a
//     bank is usually the credit cycle or the curve); NII EX-MARKETS against
//     its guide; the JAWS through the investment-spend gate; the two CANARIES —
//     card net charge-offs vs the full-year guide (≤ +25bp intact · ≤ +50bp
//     degraded · beyond broken = thesis-level) and the CET1 buffer over JPM's
//     STATED requirement (≥150bp intact · 100–150 degraded · <100 broken);
//     net repurchase pace as the catalyst; EPS revisions.
//     Strategic: IMPLIED ROTCE = P/TBV × (COE − g) + g at COE 10% / g 5% — the
//     flagship: ≤15% strong buy · ≤17% (the through-the-cycle target, 2.40x)
//     buy · ≤18.5% lean buy · above the core ROTCE the franchise earns = rich ·
//     else fair. Scored ONLY on a VERIFIED tangible book (fetch v4.22's SEC
//     EDGAR figure, anchor-reconciled). Secondary: the P/TBV premium to the
//     peer median, conditioned on the ROTCE lead and the regime; forward P/E
//     as context; JPM's own quantified capital requirement; net share count.
//     Regime gate: CREDIT CYCLE — ICE BofA US High Yield OAS: < 300bp benign
//     25/40/35 · 300–450 normal 20/35/45 · > 450bp OR ≥ +100bp over 90 days
//     stress 15/30/55; missing → base 20/35/45. Identical bands to
//     jpm-strategy.jsx v1 and fetch v4.22. Monotonic (the LIN shape).
//     regimeDriver is the level in bp; regime carries the stress trigger
//     ("stress_level" / "stress_velocity" / "stress_both"); regimeBasis
//     "hy_oas_bp".
//   SEVEN CALIBRATION GUARDRAILS ARE LOAD-BEARING HERE:
//     (A) SIGNIFICANT ITEMS. Reported trailing P/E is NEVER scored — reported
//         EPS carries one-offs in both directions (a $4.6B Visa gain in Q2
//         2026, securities losses in Q3). Core figures only.
//     (B) MARKETS-NII TRAP. Total NII is reported and never scored; Markets
//         NII is trading funding that nets against Markets revenue. NII
//         ex-Markets only.
//     (C) CAPITAL OPTICS. A CET1 decline is CLASSIFIED — RWA growth from
//         lending is deployment, only losses are deterioration — and capital
//         rules are read on JPM's OWN quantified requirement: sector relief is
//         not JPM relief.
//     (D) INVESTMENT-SPEND ASYMMETRY. Negative jaws, a raised expense guide and
//         the EPS cuts that follow are penalized ONLY when core ROTCE has
//         eroded below 18.5%. Unknown ROTCE → not penalized, and said so.
//     (E) PRUDENCE ≠ DETERIORATION. A reserve build is CLASSIFIED; only a
//         specific credit problem scores.
//     (F) SUCCESSION is a falsifier watch — noted, never scored.
//     (G) SELL-SIDE NAME TRAP. "JPMorgan says…" research, fund and conference
//         headlines are not JPM news. Enforced in the prompt and in Claire;
//         here a move whose only headline is of that class scores as
//         unclassified.
//   ★ RETURN GATE — two-sided, FAILS CLOSED on the buy side. Identical to
//     jpm-strategy.jsx v1 evaluateReturnGate():
//       no_buy  — implied ROTCE null, or tangible book unverified / stale:
//                 strategic may not sit on the buy side.
//       no_trim — STRESS regime with the franchise intact (CET1 buffer ≥ 100bp
//                 and core ROTCE ≥ COE, or unknown) and the price not
//                 VERIFIABLY discounting more than the bank earns: strategic
//                 may not sit on the trim side. This is what makes the stress
//                 triple's 55% strategic weight safe.
//       neutral — both: pinned at 0.
//     Enforced twice, as CVX's and NVDA's gates are, and on the SAME
//     cycle_gate_active / cycle_gate_side flags — so log-signals' existing
//     columns carry it. blendScores() gains ONE case, "neutral"; the clamp is
//     otherwise unchanged. ⚠ Core ROTCE is LLM-sourced and null in the
//     engine's fetch-only data, so on a normal day the deterministic half can
//     read strong buy / buy / lean buy / fair but never RICH — the trim read
//     of the flagship lens is carried by the LLM half — and in a stress regime
//     the gate holds strategic at or below zero every day. Designed behaviour.
//   Dividend yield is REPORTED, NOT SCORED. NOT added to CYCLICAL_ARCHETYPES.
//   Blend weights untouched (archetype uses defaults). NOW's
//   ai_workflow_quality_compounder branches are RETAINED as dead code for
//   historical re-scoring, exactly as ENB's and PBR.A's were; the shared
//   real-rate regime dispatch it had with MSFT is unchanged.

// ─── CYCLICAL ARCHETYPE DETECTION ───────────────────────────────────────────
// MOS removed in v7.5 (cyclical_commodity no longer used).
const CYCLICAL_ARCHETYPES = new Set([
  "diversified_commodity_trader",
  "cyclical_trade_bellwether",
  "em_state_oil_dividend",
]);

// ─── HALVING CYCLE PHASE DETECTION (IBIT) ───────────────────────────────────
function getHalvingPhase() {
  const halvingDate = new Date("2024-04-20");
  const now = new Date();
  const monthsSince = (now.getFullYear() - halvingDate.getFullYear()) * 12
                    + (now.getMonth() - halvingDate.getMonth());

  if (monthsSince < 12) return { phase: "early_expansion", months: monthsSince };
  if (monthsSince < 18) return { phase: "mid_expansion", months: monthsSince };
  if (monthsSince < 30) return { phase: "extended_expansion", months: monthsSince };
  return { phase: "post_expansion", months: monthsSince };
}

// ─── LIN REGIME-CONDITIONAL WEIGHTS (V3) ────────────────────────────────────
// Composite weights gated by global PMI composite (geo-weighted 40/30/30).
function computeLINRegimeWeights(macro) {
  const us = macro?.us_ism;
  const eu = macro?.eu_pmi;
  const cn = macro?.china_pmi;
  const pmis = [[us, 0.40], [eu, 0.30], [cn, 0.30]].filter(([v]) => v != null);
  if (pmis.length === 0) {
    return { weights: { t: 0.20, p: 0.35, s: 0.45 }, regime: "neutral", pmi: null };
  }
  const totalW = pmis.reduce((a, [, w]) => a + w, 0);
  const wAvg = pmis.reduce((a, [v, w]) => a + v * w, 0) / totalW;
  if (wAvg >= 55) return { weights: { t: 0.25, p: 0.40, s: 0.35 }, regime: "expansion",   pmi: wAvg };
  if (wAvg < 48)  return { weights: { t: 0.15, p: 0.30, s: 0.55 }, regime: "contraction", pmi: wAvg };
  return            { weights: { t: 0.20, p: 0.35, s: 0.45 }, regime: "neutral",     pmi: wAvg };
}

// ─── V8.1 REGIME-CONDITIONAL WEIGHTS — MSFT/NOW/LHX/TMO ─────────────────────
// Extends the LIN V3 pattern to the V1 compounders: same three-state structure,
// same ±5pp shift magnitude off each archetype's static base. Missing driver
// data → static base + "neutral" + null driver (matches LIN fallback behavior).
// Blend weights (det/llm per layer) deliberately untouched in V8.1.

// MSFT + NOW: real-rate regime (fed funds − 10Y TIPS). Long-duration cash-flow
// sensitivity per archetype guidance: >2% restrictive = rate-driven multiple
// compression (valuation anchor dominates → strategic up), <0.5% accommodative =
// multiple-expansion tailwind (momentum/cycle layers carry more signal).
function computeRealRateRegimeWeights(macro) {
  const ff = macro?.fed_funds;
  const tips = macro?.tips10y;
  if (ff == null || tips == null) {
    return { weights: { t: 0.20, p: 0.35, s: 0.45 }, regime: "neutral", driver: null };
  }
  const rr = +(ff - tips).toFixed(2);
  if (rr < 0.5) return { weights: { t: 0.25, p: 0.40, s: 0.35 }, regime: "accommodative", driver: rr };
  if (rr > 2.0) return { weights: { t: 0.15, p: 0.30, s: 0.55 }, regime: "restrictive",   driver: rr };
  return            { weights: { t: 0.20, p: 0.35, s: 0.45 }, regime: "neutral",       driver: rr };
}

// LHX: defense factor-flow regime (ITA vs SPY 30d, pp). >+1pp = defense bid
// active (flow/momentum layers carry signal), <−1pp = bid absent (sector out of
// favor — discount-compression thesis dominates → strategic anchor). Base 20/40/40.
function computeLHXRegimeWeights(data) {
  const i = data?.factor_flow?.ita_vs_spy_30d_pp;
  if (i == null) {
    return { weights: { t: 0.20, p: 0.40, s: 0.40 }, regime: "neutral", driver: null };
  }
  if (i > 1)  return { weights: { t: 0.25, p: 0.45, s: 0.30 }, regime: "bid_active", driver: i };
  if (i < -1) return { weights: { t: 0.15, p: 0.35, s: 0.50 }, regime: "bid_absent", driver: i };
  return          { weights: { t: 0.20, p: 0.40, s: 0.40 }, regime: "neutral",     driver: i };
}

// TMO: biotech funding regime (XBI 90d return — leads TMO bookings 2-3Q per
// archetype guidance). >+10% thawing = recovery underway (cycle layers carry
// signal), <−10% frozen = cycle-trough valuation thesis dominates. Base 20/35/45.
function computeTMORegimeWeights(data) {
  const x = data?.biotech_overlay?.xbi_90d_return_pct;
  if (x == null) {
    return { weights: { t: 0.20, p: 0.35, s: 0.45 }, regime: "neutral", driver: null };
  }
  if (x > 10)  return { weights: { t: 0.25, p: 0.40, s: 0.35 }, regime: "thawing", driver: x };
  if (x < -10) return { weights: { t: 0.15, p: 0.30, s: 0.55 }, regime: "frozen",  driver: x };
  return           { weights: { t: 0.20, p: 0.35, s: 0.45 }, regime: "neutral", driver: x };
}

// V8.2 — MA: duopoly fear-regime gate (MA+V avg 30d vs SPY, pp). <−5pp = the
// networks are being sold on disruption headlines (stablecoin/interchange) —
// valuation anchor dominates because the narrative-cycle drawdown IS the thesis
// (strategic up). >+3pp = fear receding / re-rating underway (flow/cycle layers
// carry more signal). Base 20/35/45.
function computeMARegimeWeights(data) {
  const d = data?.duopoly_relative?.duopoly_vs_spy_pp;
  if (d == null) {
    return { weights: { t: 0.20, p: 0.35, s: 0.45 }, regime: "neutral", driver: null };
  }
  if (d > 3)  return { weights: { t: 0.25, p: 0.40, s: 0.35 }, regime: "fear_receding", driver: d };
  if (d < -5) return { weights: { t: 0.15, p: 0.30, s: 0.55 }, regime: "fear_regime",   driver: d };
  return          { weights: { t: 0.20, p: 0.35, s: 0.45 }, regime: "neutral",       driver: d };
}

// V8.2 — ISRG: devices factor-flow gate (IHI vs SPY 30d, pp — mirrors the LHX
// ITA gate). >+1pp = devices bid active (flow/momentum layers carry signal),
// <−1pp = sector out of favor — own-history multiple-compression thesis
// dominates (strategic anchor). Base 20/35/45.
function computeISRGRegimeWeights(data) {
  const i = data?.factor_flow?.ihi_vs_spy_30d_pp;
  if (i == null) {
    return { weights: { t: 0.20, p: 0.35, s: 0.45 }, regime: "neutral", driver: null };
  }
  if (i > 1)  return { weights: { t: 0.25, p: 0.40, s: 0.35 }, regime: "bid_active", driver: i };
  if (i < -1) return { weights: { t: 0.15, p: 0.30, s: 0.55 }, regime: "bid_absent", driver: i };
  return          { weights: { t: 0.20, p: 0.35, s: 0.45 }, regime: "neutral",     driver: i };
}

// ─── RDDT REGIME-CONDITIONAL WEIGHTS (V8.3) ─────────────────────────────────
// Gated on XLC vs SPY 30d (ads sector factor bid). Same three-state V8.1
// structure as LHX/ISRG, but off a 25/35/40 base rather than 20/35/45.
// Base rationale: tactical carries MORE than the compounders because beta 1.94
// makes dislocation genuinely tradeable; strategic carries LESS than ISRG/NOW
// because RDDT's own-history valuation anchors are a partial window (listed
// March 2024) and cannot bear a 45% weight honestly.
function computeRDDTRegimeWeights(data) {
  const x = data?.factor_flow?.xlc_vs_spy_30d_pp;
  if (x == null) {
    return { weights: { t: 0.25, p: 0.35, s: 0.40 }, regime: "neutral", driver: null };
  }
  if (x > 1)  return { weights: { t: 0.30, p: 0.35, s: 0.35 }, regime: "bid_active", driver: x };
  if (x < -1) return { weights: { t: 0.20, p: 0.30, s: 0.50 }, regime: "bid_absent", driver: x };
  return          { weights: { t: 0.25, p: 0.35, s: 0.40 }, regime: "neutral",     driver: x };
}

// ─── MLM REGIME-CONDITIONAL WEIGHTS (V8.4) ──────────────────────────────────
// Gated on the PUBLIC CONSTRUCTION FUNDING regime rather than a factor-flow
// spread — the first categorical-driven gate in this file. Roughly a third of
// MLM's aggregates demand traces to public infrastructure, so federal
// surface-transportation authorization is the dominant swing factor on tonnage.
// Weight triple is LIN's, deliberately (see V8.4 header note).
//
// ⚠ "short_term_extension" is the NEUTRAL state, not a contraction. Twelve
// extensions followed TEA-21's expiration and ten followed SAFETEA-LU's;
// patches are the rule. The base case is not a downgrade.
//
// State DOT budget trend acts only as a TIE-BREAKER on an indeterminate federal
// read. It cannot override an explicit federal signal in either direction — a
// multiyear bill below IIJA levels is not rescued by strong state budgets.
const MLM_AUTHORIZATION_REGIME = {
  multiyear_enacted_at_or_above_iija: "funded",
  multiyear_enacted_below_iija:       "unfunded",
  short_term_extension:               "neutral",
  pending_no_action:                  "neutral",
  lapsed:                             "unfunded",
};

const MLM_REGIME_TRIPLES = {
  funded:   { t: 0.25, p: 0.40, s: 0.35 },
  neutral:  { t: 0.20, p: 0.35, s: 0.45 },
  unfunded: { t: 0.15, p: 0.30, s: 0.55 },
};

// Post-close damping: LNA serves steel, environmental and agricultural end
// markets, so roughly a quarter of pro-forma EBITDA sits OUTSIDE the highway
// funding channel — and lime is structurally more defensive than aggregates
// (management's Woodville plant saw volumes fall ~7% through the financial
// crisis against a ~37% collapse in US aggregates). Once the deal closes the
// funding regime governs less of the business, so its weight swing is pulled
// 25% back toward neutral.
const MLM_REGIME_DAMPING = 0.75;

function computeMLMRegimeWeights(data) {
  // fetch-market-data v4.17 writes these under fundamentals; the LLM payload
  // carries them under strategic. Accept either so the engine works on both
  // the market-data path and a re-score from a logged signal row.
  const f = data?.fundamentals || {};
  const st = data?.strategic || {};
  const auth = f.federal_authorization_status ?? st.federal_authorization_status ?? null;
  const dot = f.state_dot_budget_trend ?? st.state_dot_budget_trend ?? null;
  const state = f.ma_integration_state ?? st.ma_integration_state ?? null;
  const driver = f.days_to_authorization_expiry ?? st.days_to_authorization_expiry ?? null;

  let key = MLM_AUTHORIZATION_REGIME[auth] ?? null;
  if (key === "neutral" || key == null) {
    if (dot === "accelerating") key = "funded";
    else if (dot === "contracting") key = "unfunded";
    else key = "neutral";
  }

  let w = MLM_REGIME_TRIPLES[key] ?? MLM_REGIME_TRIPLES.neutral;

  // Damping applies only once the transaction has actually closed. "terminated"
  // deliberately does NOT damp — a dead deal means the standalone
  // infrastructure exposure is fully intact.
  if (state === "closed" || state === "complete") {
    const n = MLM_REGIME_TRIPLES.neutral;
    const blend = (v, base) => base + (v - base) * MLM_REGIME_DAMPING;
    const t = blend(w.t, n.t), p = blend(w.p, n.p), s = blend(w.s, n.s);
    const tot = t + p + s;
    w = { t: t / tot, p: p / tot, s: s / tot };
    return { weights: w, regime: key + "_damped", driver };
  }

  return { weights: w, regime: key, driver };
}

// ─── UBER REGIME-CONDITIONAL WEIGHTS (V8.5) ─────────────────────────────────
// Gated on the AV SUPPLY regime — the second categorical-driven gate in this
// file after MLM. The driver is whether autonomous-vehicle supply is listing ON
// Uber's network or routing AROUND it; fetch-market-data v4.19 emits it from a
// human-maintained constant. Weight triple is LIN/MLM's, deliberately.
//
// Swing direction follows the MA fear-regime logic: when supply is AGGREGATING
// onto Uber, near-term operating prints carry the signal (tactical/positional
// up); when it is DISINTERMEDIATING, the question becomes terminal value and
// the strategic anchor carries it — which is exactly why Guardrail (e) floors
// that anchor at zero when the Mobility canary has broken.
//
// ⚠ "leader_exiting_tail_aggregating" is the CONTESTED state, not a
// downgrade. Waymo was on Uber in only three of its 15 metros. The regime
// flips on a SECOND tier-1 exit or Uber's exclusive pipeline slipping.
const UBER_AV_SUPPLY_REGIME = {
  partners_adding_uber_supply:     "aggregating",
  leader_exiting_tail_aggregating: "contested",
  pending_unknown:                 "contested",
  second_tier1_exiting:            "disintermediating",
  exclusive_pipeline_slipping:     "disintermediating",
};

const UBER_REGIME_TRIPLES = {
  aggregating:       { t: 0.25, p: 0.40, s: 0.35 },
  contested:         { t: 0.20, p: 0.35, s: 0.45 },
  disintermediating: { t: 0.15, p: 0.30, s: 0.55 },
};

// Same dual-path read as MLM: fetch writes the state under fundamentals, the
// LLM/hub payload carries it under strategic. Unknown or missing → contested.
function resolveUBERRegime(data) {
  const f = data?.fundamentals || {};
  const st = data?.strategic || {};
  const state = f.av_supply_regime_state ?? st.av_supply_regime_state ?? null;
  return { state, key: UBER_AV_SUPPLY_REGIME[state] ?? "contested" };
}

function computeUBERRegimeWeights(data) {
  const { key } = resolveUBERRegime(data);
  // No numeric driver exists for a categorical gate; regimeBasis carries it.
  // No post-close damping (contrast MLM/LNA) — Delivery Hero's EBITDA is not
  // disclosed, so any damping constant would be invented. Revisit at close.
  return { weights: UBER_REGIME_TRIPLES[key], regime: key, driver: null };
}

// Guardrail (e) predicate — identical to isValueTrapGateActive() in
// uber-strategy.jsx v1; keep the two in sync if either moves. FAILS CLOSED:
// under a disintermediating regime an unknown canary counts as broken.
const UBER_CANARY_FLOOR = 12;
function isUBERValueTrapGateActive(data) {
  if (resolveUBERRegime(data).key !== "disintermediating") return false;
  const canary = data?.fundamentals?.mobility_gb_growth_cc_pct ?? data?.positional?.mobility_gb_growth_cc_pct ?? null;
  if (canary == null) return true;
  return canary < UBER_CANARY_FLOOR;
}

// ─── CVX REGIME-CONDITIONAL WEIGHTS + DECK NORMALIZATION (V8.6) ─────────────
// Gated on the OIL PRICE regime — spot Brent against Chevron's own $70
// planning deck. Numeric and self-updating (fetch-market-data v4.20 reads FRED
// Brent); no human-maintained constant. Bands are IDENTICAL to cvx-strategy.jsx
// v1 resolveOilRegime() and fetch v4.20 cvxOilRegime() — keep all three in sync.
//
// Swing direction: near the deck (ANCHORED) reported prints reflect execution,
// so near-term layers carry signal; far from it in EITHER direction
// (DISLOCATED) the prints are mostly the commodity and only the normalized
// strategic anchor is honest — which is why Guardrail (e) stops that anchor
// reading spot.
const CVX_DECK_BRENT              = 70;
const CVX_DECK_HENRY_HUB          = 3.50;   // v1 assumption — decision recorded 2026-10-27
const CVX_BRENT_SENS_BUSD         = 0.60;   // after-tax earnings AND cash flow per $1/bbl (FY26 guidance)
const CVX_HH_SENS_BUSD            = 0.70;   // per $1/MMBtu Henry Hub (FY26 guidance)
const CVX_DOWNSTREAM_MID_BUSD     = 3.0;    // v1 assumption — mid-cycle downstream earnings per year
const CVX_REGIME_ANCHORED_MAX     = 20;     // %
const CVX_REGIME_TRANSITIONAL_MAX = 40;     // %
const CVX_NORM_YIELD_BUY          = 6.0;    // % — the yield the cycle gate demands before a windfall buy
const CVX_NORM_YIELD_TRIM         = 4.0;    // % — the yield below which a trough trim is earned

const CVX_REGIME_TRIPLES = {
  anchored:     { t: 0.25, p: 0.40, s: 0.35 },
  transitional: { t: 0.20, p: 0.35, s: 0.45 },
  dislocated:   { t: 0.15, p: 0.30, s: 0.55 },
};

// Reads Brent from fetch v4.20's oil_regime block first, then fundamentals,
// then a strategic block (re-score from a logged/LLM payload). Recomputes the
// band from the number rather than trusting an upstream label.
function resolveCVXRegime(data) {
  const b = data?.oil_regime?.brent_spot ?? data?.fundamentals?.brent_spot ?? data?.strategic?.brent_spot ?? null;
  if (b == null || !(b > 0)) return { key: "transitional", direction: "none", deviationPct: null, brent: null };
  const dev = (b / CVX_DECK_BRENT - 1) * 100;
  const mag = Math.abs(dev);
  const key = mag <= CVX_REGIME_ANCHORED_MAX ? "anchored"
    : mag <= CVX_REGIME_TRANSITIONAL_MAX ? "transitional"
    : "dislocated";
  return { key, direction: dev > 0 ? "high" : dev < 0 ? "low" : "none", deviationPct: +dev.toFixed(1), brent: b };
}

function computeCVXRegimeWeights(data) {
  const r = resolveCVXRegime(data);
  const regime = r.key !== "anchored" && r.direction !== "none" ? `${r.key}_${r.direction}` : r.key;
  return { weights: CVX_REGIME_TRIPLES[r.key], regime, driver: r.deviationPct };
}

// Guardrail (a) — normalized adjusted FCF at the deck. Identical arithmetic to
// cvx-strategy.jsx v1 computeNormalizedFcf(). Symmetric: a TTM below the deck
// ADDS back. partial = TRUE when Henry Hub or downstream is missing — in a
// crack windfall a crude-only figure OVERSTATES normalized FCF.
function computeCVXNormalization(data) {
  const f = data?.fundamentals || {};
  const st = data?.strategic || {};
  const pick = k => f[k] ?? st[k] ?? null;
  const fcf = pick("adj_fcf_ttm_busd");
  const brent = pick("brent_ttm_avg");
  const hh = pick("henry_hub_ttm_avg");
  const ds = pick("downstream_earnings_ttm_busd");
  const mcap = pick("market_cap_busd");
  if (fcf == null || brent == null) return { fcf: null, yieldPct: null, impliedBrent: null, partial: true };
  let v = fcf - (brent - CVX_DECK_BRENT) * CVX_BRENT_SENS_BUSD;
  let partial = false;
  if (hh != null) v -= (hh - CVX_DECK_HENRY_HUB) * CVX_HH_SENS_BUSD; else partial = true;
  if (ds != null) v -= ds - CVX_DOWNSTREAM_MID_BUSD; else partial = true;
  v = +v.toFixed(2);   // round first, as the JSX does, so yield and implied Brent match it exactly
  const yieldPct = mcap != null && mcap > 0 ? +((v / mcap) * 100).toFixed(2) : null;
  const impliedBrent = mcap != null && mcap > 0
    ? +(CVX_DECK_BRENT + ((CVX_NORM_YIELD_BUY / 100) * mcap - v) / CVX_BRENT_SENS_BUSD).toFixed(1)
    : null;
  return { fcf: v, yieldPct, impliedBrent, partial };
}

// Guardrail (e) predicate — identical to evaluateCycleGate() in
// cvx-strategy.jsx v1; keep the two in sync if either moves.
// Returns { active, side } with side "no_buy" (floor at 0) or "no_trim" (cap at 0).
function evaluateCVXCycleGate(data) {
  const r = resolveCVXRegime(data);
  if (r.key !== "dislocated") return { active: false, side: null };
  const n = computeCVXNormalization(data);
  if (r.direction === "high") {
    const earnedBuy = n.yieldPct != null && !n.partial && n.yieldPct >= CVX_NORM_YIELD_BUY;
    return { active: !earnedBuy, side: "no_buy" };
  }
  if (r.direction === "low") {
    const earnedTrim = n.yieldPct != null && n.yieldPct < CVX_NORM_YIELD_TRIM;
    return { active: !earnedTrim, side: "no_trim" };
  }
  return { active: false, side: null };
}

// ─── NVDA REGIME-CONDITIONAL WEIGHTS + CAPEX COVERAGE + CYCLE GATE (V8.7) ───
// Gated on the AI CAPEX CYCLE — the sequential revenue growth NVIDIA itself
// guides to (next-quarter guide midpoint / last reported quarter − 1). The
// driver is a per-print constant in fetch-market-data v4.21 (no API publishes
// a guide), emitted with driver_missing / driver_stale flags that this engine
// honours. Bands are IDENTICAL to nvda-strategy.jsx v1 resolveCycleRegime()
// and fetch v4.21 nvdaCycleRegime() — keep all three in sync.
//
// Swing direction — NON-MONOTONIC, unlike every prior gate: both extremes
// upweight strategic. In EXPANSION every quarter beats and the prints carry
// little information, so the honest question is strategic (what the price
// discounts about cycle DURATION — answered by the customers' cash flow). In
// DIGESTION reported numbers collapse and trailing multiples spike, and the
// honest question is again strategic (what the stock discounts through the
// trough). MODERATION is where the inflection is being decided IN the prints
// (beat magnitude, gross margin, the capex-guide trajectory, DSO), so near-term
// layers carry it. Guardrail (e) is what makes upweighting strategic at either
// extreme safe: strategic itself may not read the spot multiple.
const NVDA_REGIME_EXPANSION_MIN_PCT = 10;     // guided sequential growth, %
const NVDA_REGIME_DIGESTION_MAX_PCT = 0;
const NVDA_COVERAGE_SELF_FUNDED     = 1.2;    // big-4 TTM OCF / TTM capex
const NVDA_COVERAGE_STRETCHED       = 1.0;    // below = debt-funded — the digestion precondition
const NVDA_PEG_BUY                  = 1.0;    // forward PEG on FY2 consensus — necessary, not sufficient, for a buy
const NVDA_PEG_FAIR                 = 1.5;
const NVDA_PEG_TRIM                 = 2.5;    // also the franchise-impairment threshold in the digestion gate
const NVDA_GM_INTACT_PCT            = 73.0;   // canary bands — identical to fetch v4.21
const NVDA_GM_BROKEN_PCT            = 70.0;
const NVDA_FRANCHISE_GM_FLOOR_PCT   = 60.0;   // digestion gate: trim allowed only below this (or PEG > 2.5)
const NVDA_EQUITY_GAINS_NULL_PCT    = 5;      // equity-securities gains > this % of GAAP NI → GAAP P/E is a null signal
const NVDA_BIG4_KEYS                = ["msft", "googl", "amzn", "meta"];

const NVDA_REGIME_TRIPLES = {
  expansion:  { t: 0.15, p: 0.30, s: 0.55 },
  moderation: { t: 0.25, p: 0.40, s: 0.35 },
  digestion:  { t: 0.15, p: 0.30, s: 0.55 },
  base:       { t: 0.20, p: 0.35, s: 0.45 },   // driver missing or stale
};

// Reads fetch v4.21's cycle_regime block first (an OBJECT on the market-data
// path — on the LLM payload path strategic.cycle_regime is a string label and
// is ignored here), then fundamentals, strategic, positional. Recomputes the
// band from the number rather than trusting an upstream label. A stale or
// missing driver → base, flagged.
function resolveNVDARegime(data) {
  const blk = data?.cycle_regime && typeof data.cycle_regime === "object" ? data.cycle_regime : null;
  if (blk && blk.driver_missing === true) {
    return { key: "base", direction: "none", growthPct: null, stale: blk.driver_stale === true };
  }
  const g = blk?.guided_sequential_growth_pct
    ?? data?.fundamentals?.guided_sequential_growth_pct
    ?? data?.strategic?.guided_sequential_growth_pct
    ?? data?.positional?.guided_sequential_growth_pct
    ?? null;
  if (g == null || !Number.isFinite(g)) return { key: "base", direction: "none", growthPct: null, stale: false };
  const key = g > NVDA_REGIME_EXPANSION_MIN_PCT ? "expansion"
    : g < NVDA_REGIME_DIGESTION_MAX_PCT ? "digestion"
    : "moderation";
  return { key, direction: key === "expansion" ? "high" : key === "digestion" ? "low" : "none", growthPct: +g.toFixed(1), stale: false };
}

function computeNVDARegimeWeights(data) {
  const r = resolveNVDARegime(data);
  const regime = r.key === "base" && r.stale ? "base_stale" : r.key;
  return { weights: NVDA_REGIME_TRIPLES[r.key] ?? NVDA_REGIME_TRIPLES.base, regime, driver: r.growthPct };
}

// The flagship strategic lens — identical arithmetic to nvda-strategy.jsx v1
// computeCapexCoverage(). Reads fetch v4.21's capex_coverage.companies block
// first, then the eight flat fundamentals keys, then a strategic block (re-score
// from a logged/LLM payload). partial = TRUE when ANY of the four is missing —
// a three-company ratio that drops a cash burner OVERSTATES coverage, so partial
// results fail the cycle gate closed. Falls back to a reported ratio only when
// the inputs are absent, and marks that read partial.
function computeNVDACoverage(data) {
  const co = data?.capex_coverage?.companies || {};
  const f = data?.fundamentals || {};
  const st = data?.strategic || {};
  let ocf = 0, capex = 0, partial = false;
  const negatives = [];
  for (const k of NVDA_BIG4_KEYS) {
    const o = co[k]?.ocf_ttm_busd   ?? f[`${k}_ocf_ttm_busd`]   ?? st[`${k}_ocf_ttm_busd`]   ?? null;
    const c = co[k]?.capex_ttm_busd ?? f[`${k}_capex_ttm_busd`] ?? st[`${k}_capex_ttm_busd`] ?? null;
    if (o == null || c == null || !(c > 0)) { partial = true; continue; }
    ocf += o; capex += c;
    if (o - c < 0) negatives.push(k.toUpperCase());
  }
  let ratio = capex > 0 ? +(ocf / capex).toFixed(2) : null;
  if (ratio == null) {
    const reported = data?.capex_coverage?.capex_coverage_ratio ?? f.capex_coverage_ratio ?? st.capex_coverage_ratio ?? null;
    if (reported != null) { ratio = reported; partial = true; }
  }
  const zone = ratio == null ? null
    : ratio >= NVDA_COVERAGE_SELF_FUNDED ? "self_funded"
    : ratio >= NVDA_COVERAGE_STRETCHED ? "stretched"
    : "debt_funded";
  return { ratio, partial, zone, ocfBusd: capex > 0 ? +ocf.toFixed(1) : null, capexBusd: capex > 0 ? +capex.toFixed(1) : null, negatives };
}

// Forward PEG on FY2 consensus — reported directly when present, else computed
// from price and the two consensus EPS figures (all LLM-sourced).
function computeNVDAForwardPeg(data) {
  const f = data?.fundamentals || {};
  const st = data?.strategic || {};
  const pick = k => f[k] ?? st[k] ?? null;
  const reported = pick("forward_peg");
  if (reported != null && Number.isFinite(reported)) return { peg: +reported.toFixed(2), fwdPe2: pick("forward_pe_fy2"), growthPct: pick("fy2_eps_growth_pct"), source: "reported" };
  const px = data?.price?.current, fy1 = pick("fy1_eps_consensus"), fy2 = pick("fy2_eps_consensus");
  if (px == null || !(fy1 > 0) || !(fy2 > 0)) return { peg: null, fwdPe2: null, growthPct: null, source: null };
  const growthPct = +((fy2 / fy1 - 1) * 100).toFixed(1);
  if (!(growthPct > 0)) return { peg: null, fwdPe2: +(px / fy2).toFixed(1), growthPct, source: "computed" };
  const fwdPe2 = +(px / fy2).toFixed(1);
  return { peg: +(fwdPe2 / growthPct).toFixed(2), fwdPe2, growthPct, source: "computed" };
}

// Guardrail (a) — clean trailing P/E: GAAP EPS less TTM equity-securities gains
// per diluted share. Identical to nvda-strategy.jsx v1 computeCleanTrailingPe().
function computeNVDACleanTrailingPe(data) {
  const f = data?.fundamentals || {};
  const st = data?.strategic || {};
  const pick = k => f[k] ?? st[k] ?? null;
  const px = data?.price?.current, eps = pick("gaap_eps_ttm"), gains = pick("equity_gains_ttm_busd"), sharesM = pick("diluted_shares_m");
  if (px == null || eps == null || gains == null || sharesM == null || !(sharesM > 0)) return null;
  const clean = eps - gains / (sharesM / 1000);
  return clean > 0 ? +(px / clean).toFixed(1) : null;
}

function nvdaGaapPeContaminated(data) {
  const f = data?.fundamentals || {};
  const st = data?.strategic || {};
  const gains = f.equity_gains_ttm_busd ?? st.equity_gains_ttm_busd ?? null;
  const ni = f.gaap_net_income_ttm_busd ?? st.gaap_net_income_ttm_busd ?? null;
  if (gains == null || ni == null || !(ni > 0)) return true;         // unknown → contaminated
  return (gains / ni) * 100 > NVDA_EQUITY_GAINS_NULL_PCT;
}

function nvdaMarginCanary(gmPct) {
  if (gmPct == null || !Number.isFinite(gmPct)) return null;
  if (gmPct >= NVDA_GM_INTACT_PCT) return "intact";
  if (gmPct >= NVDA_GM_BROKEN_PCT) return "degraded";
  return "broken";
}

function nvdaGrossMargin(data) {
  return data?.fundamentals?.gross_margin_pct ?? data?.positional?.gross_margin_pct ?? null;
}

// Guardrail (e) predicate — identical to evaluateCycleGate() in
// nvda-strategy.jsx v1; keep the two in sync if either moves.
// Returns { active, side } with side "no_buy" (floor at 0) or "no_trim" (cap at 0).
function evaluateNVDACycleGate(data) {
  const r = resolveNVDARegime(data);
  if (r.key === "expansion") {
    const cov = computeNVDACoverage(data);
    const { peg } = computeNVDAForwardPeg(data);
    const gm = nvdaGrossMargin(data);
    const earnedBuy = cov.ratio != null && !cov.partial && cov.ratio >= NVDA_COVERAGE_STRETCHED
      && peg != null && peg <= NVDA_PEG_BUY
      && gm != null && gm >= NVDA_GM_BROKEN_PCT;
    return { active: !earnedBuy, side: "no_buy" };
  }
  if (r.key === "digestion") {
    const { peg } = computeNVDAForwardPeg(data);
    const gm = nvdaGrossMargin(data);
    const franchiseImpaired = (gm != null && gm < NVDA_FRANCHISE_GM_FLOOR_PCT) || (peg != null && peg > NVDA_PEG_TRIM);
    return { active: !franchiseImpaired, side: "no_trim" };
  }
  return { active: false, side: null };
}

// ─── V8.8 — JPM: CREDIT REGIME · IMPLIED ROTCE · PEER MEDIAN · RETURN GATE ───
// The composite-weight driver is the CREDIT CYCLE: ICE BofA US High Yield OAS,
// level AND 90-day velocity, both from fetch-market-data v4.22 (FRED). Numeric
// and self-updating — no per-print constant. Bands are IDENTICAL to
// jpm-strategy.jsx v1 resolveCreditRegime() and fetch v4.22 jpmCreditRegime() —
// keep all three in sync.
//
// Swing direction — monotonic, the LIN shape. BENIGN: the prints carry the
// information (NII ex-Markets against guide, the jaws, card losses, buyback
// pace), so the near-term layers are upweighted and valuation is the ceiling.
// STRESS: every reported number is the cycle talking (provisions, marks, a
// sector de-rating) and the honest question is what the price discounts about
// through-the-cycle returns, so strategic is upweighted. The STRESS SIDE OF THE
// RETURN GATE is what makes that safe: upweighting strategic in a panic is only
// sound if strategic cannot be argued into a trim by a flight-to-quality
// premium or a provisioning quarter.
const JPM_REGIME_BENIGN_MAX_BP     = 300;    // HY OAS < 300bp → benign
const JPM_REGIME_STRESS_MIN_BP     = 450;    // > 450bp → stress ...
const JPM_REGIME_VELOCITY_BP       = 100;    // ... or a widening of ≥ 100bp over 90 calendar days
const JPM_COE_PCT                  = 10;     // cost of equity — config constant
const JPM_GROWTH_PCT               = 5;      // perpetuity growth in the justified-P/TBV identity
const JPM_ROTCE_TARGET_PCT         = 17;     // management's through-the-cycle target = the BUY line (2.40x)
const JPM_ROTCE_STRONG_BUY_PCT     = 15;     // implied ≤ 15% (2.00x) = strong buy
const JPM_LEAN_BUY_BAND_PP         = 1.5;    // 17–18.5% implied = lean buy
const JPM_TBV_TOLERANCE_PCT        = 2;      // reported per share must reconcile to components within 2%
const JPM_TBV_STALE_DAYS           = 125;    // period end older than this = a print has been missed
const JPM_PTBV_BAND                = [0.3, 6.0];   // identical to fetch v4.22 — a P/TBV outside it is a data error, not a multiple
const JPM_PEER_KEYS                = ["bac", "wfc", "c", "gs", "ms"];   // the benchmark is their MEDIAN
const JPM_PEER_MIN_COUNT           = 3;      // fewer usable peers → the median is null
const JPM_PEER_Z_SETUP             = -1.5;   // MUST match fetch v4.22's peer_dislocation_active boundary
const JPM_PEER_Z_STRONG            = -2.0;
const JPM_PEER_ADJ_FALLBACK_PP     = 5;      // no trailing SD → drift-adjusted spread ≤ −5pp, INDICATIVE only
const JPM_PREMIUM_COMPRESSED_PCT   = 25;     // P/TBV premium to the peer median — v1 calibration ASSUMPTION
const JPM_PREMIUM_STRETCHED_PCT    = 50;     //   (two LSEG anchors); refine once the pipeline has built the history
const JPM_ROTCE_LEAD_FLOOR_PP      = 3;      // compression counts only with the ROTCE lead intact
const JPM_ROTCE_EROSION_FLOOR_PCT  = 18.5;   // Guardrail D: negative jaws penalized only below this core ROTCE
const JPM_CARD_NCO_DEGRADED_PP     = 0.25;   // canary one: card NCO above guide by > 25bp
const JPM_CARD_NCO_BROKEN_PP       = 0.50;   //   > 50bp = broken
const JPM_BUFFER_COMFORT_BP        = 150;    // canary two: CET1 buffer over JPM's STATED requirement
const JPM_BUFFER_FLOOR_BP          = 100;    //   < 100bp = broken; also the franchise-impairment line in the gate
const JPM_SIG_ITEMS_NULL_PCT       = 3;      // Guardrail A: |TTM significant items| > 3% of reported EPS → reported P/E is null
const JPM_FWD_PE_10Y_AVG           = 12.9;   // 10-year average forward P/E (LSEG, December 2025) — context only
const JPM_BANK_FACTOR_PP           = 2.0;    // KBWB − SPY 30d bands, identical to fetch v4.22

const JPM_REGIME_TRIPLES = {
  benign: { t: 0.25, p: 0.40, s: 0.35 },
  normal: { t: 0.20, p: 0.35, s: 0.45 },
  stress: { t: 0.15, p: 0.30, s: 0.55 },
  base:   { t: 0.20, p: 0.35, s: 0.45 },   // driver missing
};

const jpmFinite = v => v != null && Number.isFinite(v);
const jpmMedian = xs => {
  const a = [...xs].sort((p, q) => p - q);
  const n = a.length;
  if (!n) return null;
  return n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2;
};
const jpmPeerMedian = vals => {
  const a = vals.filter(jpmFinite);
  return a.length >= JPM_PEER_MIN_COUNT ? { value: +jpmMedian(a).toFixed(3), n: a.length } : { value: null, n: a.length };
};

// Reads fetch v4.22's credit_regime block first (an OBJECT on the market-data
// path — on the LLM payload path strategic.credit_regime is a string label and
// is ignored here), then fundamentals, strategic, tactical, and last the macro
// stage's level (percent; no velocity). Recomputes the band from the numbers
// rather than trusting an upstream label. FRED publishes percent: a level under
// 30 is read as percent and converted, and the change with it. Missing → base.
function resolveJPMRegime(data, macro) {
  const blk = data?.credit_regime && typeof data.credit_regime === "object" ? data.credit_regime : null;
  const f = data?.fundamentals || {}, st = data?.strategic || {}, ta = data?.tactical || {};
  let raw = blk?.hy_oas_bp ?? f.hy_oas_bp ?? st.hy_oas_bp ?? ta.hy_oas_bp ?? null;
  let levelOnly = false;
  if (!jpmFinite(raw) && jpmFinite(macro?.hy_oas)) { raw = macro.hy_oas; levelOnly = true; }
  if (!jpmFinite(raw) || !(raw > 0)) return { key: "base", trigger: null, oasBp: null, change90dBp: null };
  const pctUnits = raw < 30;
  const oasBp = Math.round(pctUnits ? raw * 100 : raw);
  const rawChg = levelOnly ? null : (blk?.hy_oas_90d_change_bp ?? f.hy_oas_90d_change_bp ?? st.hy_oas_90d_change_bp ?? null);
  const change90dBp = jpmFinite(rawChg) ? Math.round(pctUnits ? rawChg * 100 : rawChg) : null;
  const byLevel = oasBp > JPM_REGIME_STRESS_MIN_BP;
  const byVelocity = change90dBp != null && change90dBp >= JPM_REGIME_VELOCITY_BP;
  if (byLevel || byVelocity) {
    return { key: "stress", trigger: byLevel && byVelocity ? "both" : byLevel ? "level" : "velocity", oasBp, change90dBp };
  }
  return { key: oasBp < JPM_REGIME_BENIGN_MAX_BP ? "benign" : "normal", trigger: null, oasBp, change90dBp };
}

function computeJPMRegimeWeights(data, macro) {
  const r = resolveJPMRegime(data, macro);
  const regime = r.key === "stress" ? `stress_${r.trigger}` : r.key;
  return { weights: JPM_REGIME_TRIPLES[r.key] ?? JPM_REGIME_TRIPLES.base, regime, driver: r.oasBp };
}

function jpmRegimeTag(r) {
  if (r.key === "base") return "BASE (HY OAS missing)";
  const chg = r.change90dBp != null ? `, 90d Δ ${r.change90dBp >= 0 ? "+" : ""}${r.change90dBp}bp` : ", 90d Δ unknown";
  return `${r.key.toUpperCase()}${r.trigger ? ` by ${r.trigger}` : ""} — HY OAS ${r.oasBp}bp${chg}`;
}

// ─── TANGIBLE BOOK (the denominator the whole JPM model rests on) ───────────
// Identical in effect to jpm-strategy.jsx v1 resolveTbv(), extended for the
// pipeline's fields. Precedence:
//   1. fetch v4.22's tangible_book block / fundamentals.tbv_per_share with
//      source "pipeline_edgar" — computed from SEC filings and reconciled to
//      the reported figure at the anchor period. VERIFIED.
//   2. A company-reported per-share value (LLM-sourced) that reconciles to its
//      own components within 2%. VERIFIED unless the source is an estimate.
//   3. Components alone — verified unless the source is an estimate OR the
//      pipeline flagged the set "pipeline_edgar_unreconciled" (fetch withholds
//      those components; this is the belt to that pair of braces).
//   4. A bare reported number — UNVERIFIED.
// A period end older than 125 days is stale and unverifies everything.
function computeJPMTbvFromComponents(c) {
  const e = c?.commonEquityBusd, g = c?.goodwillBusd, i = c?.otherIntangiblesBusd, s = c?.sharesB;
  if (e == null || g == null || i == null || s == null || !(s > 0)) return null;
  const tce = e - g - i + (c?.intangiblesDtlBusd ?? 0);
  if (!(tce > 0)) return null;
  return +(tce / s).toFixed(2);
}

function resolveJPMTbv(data, nowMs = Date.now()) {
  const tb = data?.tangible_book && typeof data.tangible_book === "object" ? data.tangible_book : null;
  const f = data?.fundamentals || {}, st = data?.strategic || {};
  const pick = k => f[k] ?? st[k] ?? null;
  const source = tb?.source ?? pick("tbv_source");
  const pipeline = tb?.tbv_per_share ?? f.tbv_per_share ?? null;
  const reported = pick("tbv_per_share_reported");
  const computed = computeJPMTbvFromComponents({
    commonEquityBusd: pick("common_equity_busd"),
    goodwillBusd: pick("goodwill_busd"),
    otherIntangiblesBusd: pick("other_intangibles_busd"),
    intangiblesDtlBusd: pick("intangibles_dtl_busd"),
    sharesB: pick("common_shares_period_end_b"),
  });
  const periodEnd = tb?.period_end ?? pick("tbv_period_end");
  const t = periodEnd ? Date.parse(periodEnd) : NaN;
  const ageDays = Number.isFinite(t) ? Math.floor((nowMs - t) / 86400000) : null;
  const stale = ageDays == null || ageDays > JPM_TBV_STALE_DAYS;

  let value = null, verified = false, basis = null;
  if (source === "pipeline_edgar" && (pipeline ?? computed ?? reported) != null) {
    value = pipeline ?? computed ?? reported; verified = true; basis = "pipeline_edgar";
  } else if (computed != null && reported != null) {
    const devPct = Math.abs(computed / reported - 1) * 100;
    value = reported;
    verified = devPct <= JPM_TBV_TOLERANCE_PCT && source !== "estimate";
    basis = verified ? "reconciled" : "unreconciled";
  } else if (computed != null) {
    value = computed; verified = source !== "estimate" && source !== "pipeline_edgar_unreconciled"; basis = "computed";
  } else if (reported != null) {
    value = reported; verified = false; basis = "reported_only";
  }
  return { value, verified: verified && !stale, stale, ageDays, basis, source: source ?? null, periodEnd: periodEnd ?? null };
}

// ─── IMPLIED ROTCE (the flagship lens) ──────────────────────────────────────
// justified P/TBV = (ROTCE − g) / (COE − g)  ⇒  implied ROTCE = P/TBV × (COE − g) + g.
// At COE 10 / g 5: 2.00x ⇔ 15%, 2.40x ⇔ 17%, 3.20x ⇔ 21%. Percent, not decimal.
// Identical arithmetic and zone order to jpm-strategy.jsx v1 resolveImplied().
const jpmImpliedRotce = (pTbv, coePct = JPM_COE_PCT) =>
  jpmFinite(pTbv) && coePct > JPM_GROWTH_PCT ? +(pTbv * (coePct - JPM_GROWTH_PCT) + JPM_GROWTH_PCT).toFixed(2) : null;
const jpmJustifiedPTbv = rotcePct =>
  jpmFinite(rotcePct) ? +((rotcePct - JPM_GROWTH_PCT) / (JPM_COE_PCT - JPM_GROWTH_PCT)).toFixed(3) : null;

function jpmCoreRotceTtm(data) {
  return data?.fundamentals?.core_rotce_ttm_pct ?? data?.strategic?.core_rotce_ttm_pct ?? null;
}

function resolveJPMImplied(data, nowMs = Date.now()) {
  const f = data?.fundamentals || {}, st = data?.strategic || {};
  const px = data?.price?.current ?? null;
  const tbv = resolveJPMTbv(data, nowMs);
  let pTbv = px != null && tbv.value != null && tbv.value > 0 ? +(px / tbv.value).toFixed(3) : null;
  let partial = !tbv.verified;
  if (pTbv == null) {
    const reportedPTbv = f.price_to_tbv ?? st.price_to_tbv ?? null;
    if (jpmFinite(reportedPTbv)) { pTbv = reportedPTbv; partial = true; }
  }
  // Plausibility band (fetch v4.22 applies the same one before it emits a
  // P/TBV; this engine recomputes the ratio, so it re-applies it): outside the
  // band the read is kept for the record and treated as unverified.
  if (pTbv != null && !(pTbv >= JPM_PTBV_BAND[0] && pTbv <= JPM_PTBV_BAND[1])) partial = true;
  const impliedPct = jpmImpliedRotce(pTbv);
  const coreRotceTtmPct = jpmCoreRotceTtm(data);
  let zone = null;
  if (impliedPct != null) {
    if (impliedPct <= JPM_ROTCE_STRONG_BUY_PCT) zone = "strong_buy";
    else if (impliedPct <= JPM_ROTCE_TARGET_PCT) zone = "buy";
    else if (coreRotceTtmPct != null && impliedPct > coreRotceTtmPct) zone = "rich";
    else if (impliedPct <= JPM_ROTCE_TARGET_PCT + JPM_LEAN_BUY_BAND_PP) zone = "lean_buy";
    else zone = "fair";
  }
  const buyPTbv = jpmJustifiedPTbv(JPM_ROTCE_TARGET_PCT), trimPTbv = jpmJustifiedPTbv(coreRotceTtmPct);
  return {
    pTbv, impliedPct, partial, tbv, zone, coreRotceTtmPct,
    impliedLowCoePct: jpmImpliedRotce(pTbv, JPM_COE_PCT - 1),
    impliedHighCoePct: jpmImpliedRotce(pTbv, JPM_COE_PCT + 1),
    buyLinePrice: tbv.value != null ? +(buyPTbv * tbv.value).toFixed(2) : null,
    trimLinePrice: tbv.value != null && trimPTbv != null ? +(trimPTbv * tbv.value).toFixed(2) : null,
  };
}

// ─── PREMIUM TO THE PEER MEDIAN (strategic, secondary) ──────────────────────
// Recomputed from the P/TBVs, not read off an upstream label. Zone is
// conditioned on the ROTCE lead (JPM core ROTCE − peer-median ROTCE; LLM-sourced)
// and on the regime — identical to jpm-strategy.jsx v1 resolvePremium():
//   compressed + lead intact → buy bias · compressed, lead unknown → unconfirmed
//   compressed because the lead shrank → the market is right, no signal
//   stretched outside stress → small trim bias · stretched IN stress → flight
//   to quality, not richness.
function resolveJPMPremium(data, macro, nowMs = Date.now()) {
  const cv = data?.cohort_valuation || {}, f = data?.fundamentals || {}, st = data?.strategic || {};
  const pick = k => cv[k] ?? f[k] ?? st[k] ?? null;
  const impl = resolveJPMImplied(data, nowMs);
  const med = jpmPeerMedian(JPM_PEER_KEYS.map(k => pick(`${k}_p_tbv`)));
  const premiumPct = impl.pTbv != null && med.value != null && med.value > 0 ? +((impl.pTbv / med.value - 1) * 100).toFixed(1) : null;
  const rMed = jpmPeerMedian(JPM_PEER_KEYS.map(k => f[`${k}_rotce_pct`] ?? st[`${k}_rotce_pct`] ?? null));
  const jpmRotce = jpmCoreRotceTtm(data) ?? f.core_rotce_last_q_pct ?? st.core_rotce_last_q_pct ?? null;
  const rotceLeadPp = jpmRotce != null && rMed.value != null ? +(jpmRotce - rMed.value).toFixed(1) : null;
  const regime = resolveJPMRegime(data, macro);
  let zone = null;
  if (premiumPct != null) {
    if (premiumPct < JPM_PREMIUM_COMPRESSED_PCT) {
      zone = rotceLeadPp == null ? "compressed_unconfirmed" : rotceLeadPp >= JPM_ROTCE_LEAD_FLOOR_PP ? "compressed" : "earned_compression";
    } else if (premiumPct > JPM_PREMIUM_STRETCHED_PCT) {
      zone = regime.key === "stress" ? "flight_to_quality" : "stretched";
    } else {
      zone = "normal";
    }
  }
  return { premiumPct, peerMedianPTbv: med.value, peersUsed: med.n, rotceLeadPp, rotcePeersUsed: rMed.n, zone };
}

// ─── PEER-MEDIAN DISLOCATION (the tactical signature) ───────────────────────
// spread = JPM 30d − peer-median 30d, less its own trailing mean, in trailing
// SDs — fetch v4.22 supplies both from a year of rolling spreads. Recomputed
// here from the emitted fields (identical to jpm-strategy.jsx v1
// resolvePeerDislocation()): z ≤ −1.5 setup, ≤ −2.0 strong. Without an SD the
// drift is one-twelfth of the 1-year return spread and the read is INDICATIVE.
function resolveJPMPeerDislocation(data) {
  const cr = data?.cohort_relative || {}, ta = data?.tactical || {};
  const pick = k => cr[k] ?? ta[k] ?? null;
  const jpm = pick("jpm_30d_return_pct");
  const med = jpmPeerMedian(JPM_PEER_KEYS.map(k => pick(`${k}_30d_return_pct`)));
  const none = { spreadPp: null, driftPp: null, driftBasis: null, adjSpreadPp: null, z: null, basis: null, active: false, strong: false, peersUsed: med.n, peerMedianPct: med.value };
  if (!jpmFinite(jpm) || med.value == null) return none;
  const spreadPp = +(jpm - med.value).toFixed(2);
  let driftPp = pick("peer_spread_mean_1y_pp");
  let driftBasis = driftPp != null ? "trailing_mean" : null;
  const jpm1y = pick("jpm_1y_return_pct"), med1y = pick("peer_median_1y_return_pct");
  if (driftPp == null && jpm1y != null && med1y != null) {
    driftPp = +((jpm1y - med1y) / 12).toFixed(2);
    driftBasis = "one_twelfth_of_1y_spread";
  }
  const sdPp = pick("peer_spread_sd_1y_pp");
  const adjSpreadPp = driftPp != null ? +(spreadPp - driftPp).toFixed(2) : null;
  const z = adjSpreadPp != null && sdPp != null && sdPp > 0 ? +(adjSpreadPp / sdPp).toFixed(2) : null;
  let active = false, strong = false, basis = null;
  if (z != null) {
    active = z <= JPM_PEER_Z_SETUP; strong = z <= JPM_PEER_Z_STRONG; basis = "z_score";
  } else if (adjSpreadPp != null) {
    active = adjSpreadPp <= -JPM_PEER_ADJ_FALLBACK_PP; basis = "drift_adjusted_fallback";
  }
  return { spreadPp, driftPp, driftBasis, adjSpreadPp, z, basis, active, strong, peersUsed: med.n, peerMedianPct: med.value };
}

// ─── CANARIES (card losses · CET1 buffer) ───────────────────────────────────
// Computed from the numbers when they are present; an upstream label is used
// only when they are not. All LLM-sourced — null in the engine's fetch-only data.
function jpmCardCanary(data) {
  const f = data?.fundamentals || {}, p = data?.positional || {};
  const nco = f.card_nco_rate_pct ?? p.card_nco_rate_pct ?? null;
  const guide = f.card_nco_guide_pct ?? p.card_nco_guide_pct ?? null;
  if (nco == null || guide == null) return { state: f.card_canary ?? p.card_canary ?? null, nco, guide };
  const d = nco - guide;
  return { state: d <= JPM_CARD_NCO_DEGRADED_PP ? "intact" : d <= JPM_CARD_NCO_BROKEN_PP ? "degraded" : "broken", nco, guide };
}

// Guardrail C: the buffer is over JPM's STATED requirement, never a sector headline.
function jpmCet1Buffer(data) {
  const f = data?.fundamentals || {}, st = data?.strategic || {}, p = data?.positional || {};
  const r = f.cet1_ratio_pct ?? st.cet1_ratio_pct ?? p.cet1_ratio_pct ?? null;
  const q = f.cet1_requirement_pct ?? st.cet1_requirement_pct ?? p.cet1_requirement_pct ?? null;
  if (r != null && q != null) return Math.round((r - q) * 100);
  return f.cet1_buffer_bp ?? st.cet1_buffer_bp ?? p.cet1_buffer_bp ?? null;
}

function jpmBufferCanary(data) {
  const bp = jpmCet1Buffer(data);
  if (bp == null) return { state: data?.fundamentals?.buffer_canary ?? data?.positional?.buffer_canary ?? null, bufferBp: null };
  return { state: bp >= JPM_BUFFER_COMFORT_BP ? "intact" : bp >= JPM_BUFFER_FLOOR_BP ? "degraded" : "broken", bufferBp: bp };
}

// Guardrail D — jaws = revenue growth − expense growth (pp). Negative jaws are
// penalized ONLY when core ROTCE has eroded below 18.5%; unknown ROTCE → not
// penalized, and said so. Identical to jpm-strategy.jsx v1 investmentSpendGate().
function jpmInvestmentSpendGate(data) {
  const f = data?.fundamentals || {}, p = data?.positional || {}, st = data?.strategic || {};
  const pick = k => f[k] ?? p[k] ?? null;
  const jaws = (a, b) => (a == null || b == null ? null : +(a - b).toFixed(1));
  const actual = pick("jaws_actual_pp") ?? jaws(pick("revenue_growth_yoy_pct"), pick("expense_growth_yoy_pct"));
  const guided = pick("jaws_guided_pp") ?? jaws(pick("guided_nii_growth_pct"), pick("guided_expense_growth_pct"));
  const core = jpmCoreRotceTtm(data) ?? f.core_rotce_last_q_pct ?? st.core_rotce_last_q_pct ?? null;
  const seen = [actual, guided].filter(v => v != null);
  if (!seen.length) return { actualPp: actual, guidedPp: guided, penalize: false, state: null, core };
  if (Math.min(...seen) >= 0) return { actualPp: actual, guidedPp: guided, penalize: false, state: "positive_jaws", core };
  if (core == null) return { actualPp: actual, guidedPp: guided, penalize: false, state: "negative_jaws_rotce_unknown", core };
  const eroding = core < JPM_ROTCE_EROSION_FLOOR_PCT;
  return { actualPp: actual, guidedPp: guided, penalize: eroding, state: eroding ? "returns_eroding" : "franchise_intact", core };
}

// Guardrail A — reported trailing P/E is a null signal while net significant
// items exceed 3% of reported TTM EPS, or cannot be established.
function jpmReportedPeContaminated(data) {
  const f = data?.fundamentals || {}, st = data?.strategic || {};
  const eps = f.reported_eps_ttm ?? st.reported_eps_ttm ?? null;
  const items = f.significant_items_ttm_per_share ?? st.significant_items_ttm_per_share ?? null;
  if (eps == null || items == null || !(eps > 0)) return true;          // unknown → contaminated
  return (Math.abs(items) / eps) * 100 > JPM_SIG_ITEMS_NULL_PCT;
}

// Stress-side release: the franchise is impaired when the CET1 buffer is under
// 100bp or core ROTCE has fallen below the cost of equity.
function jpmFranchiseImpaired(data) {
  const buffer = jpmCet1Buffer(data);
  const core = jpmCoreRotceTtm(data);
  return (buffer != null && buffer < JPM_BUFFER_FLOOR_BP) || (core != null && core < JPM_COE_PCT);
}

// ─── RETURN GATE — identical to evaluateReturnGate() in jpm-strategy.jsx v1 ──
// Returns { active, side, reason }.
//   "no_buy"  — implied ROTCE null, or tangible book unverified / stale. FAILS
//               CLOSED: strategic may not sit on the buy side.
//   "no_trim" — STRESS regime, franchise intact, and the price not verifiably
//               discounting more than the bank earns: strategic may not sit on
//               the trim side.
//   "neutral" — both hold: strategic is pinned at 0.
function evaluateJPMReturnGate(data, macro, nowMs = Date.now()) {
  const impl = resolveJPMImplied(data, nowMs);
  const regime = resolveJPMRegime(data, macro);
  const noBuy = impl.impliedPct == null || impl.partial;
  const absoluteRich = !impl.partial && impl.impliedPct != null && impl.coreRotceTtmPct != null && impl.impliedPct > impl.coreRotceTtmPct;
  const noTrim = regime.key === "stress" && !jpmFranchiseImpaired(data) && !absoluteRich;
  const buyReason = impl.impliedPct == null ? "implied_rotce_null" : impl.tbv.stale ? "tbv_stale" : "tbv_unverified";
  if (noBuy && noTrim) return { active: true, side: "neutral", reason: `${buyReason}+stress_franchise_intact` };
  if (noBuy) return { active: true, side: "no_buy", reason: buyReason };
  if (noTrim) return { active: true, side: "no_trim", reason: "stress_franchise_intact" };
  return { active: false, side: null, reason: null };
}

// ─── DRAWDOWN-FROM-HIGH HELPER (MSFT/LHX/TMO/NOW compounder primary signal) ──
// Compounder drawdowns are buys, not warnings.
function computeDrawdownFromHigh(data) {
  const cur = data?.price?.current;
  const hi = data?.price?.week52_high;
  if (cur == null || hi == null || hi <= 0) return null;
  return +(((cur - hi) / hi) * 100).toFixed(2);
}

// ─── TACTICAL LAYER (short-term mean reversion) ─────────────────────────────
export function scoreTactical(data, macro) {
  let score = 0;
  const notes = [];

  const archetype = data._archetype || "";
  const isIBIT = archetype === "momentum_store_of_value";
  const isASML = archetype === "secular_growth_monopoly";
  const isENB = archetype === "dividend_compounder";                        // (RETAINED — dead code since V8.6, historical re-scoring)
  const isETHA = archetype === "high_beta_crypto";
  const isKOF = archetype === "em_dividend_growth";
  const isGLNCY = archetype === "diversified_commodity_trader";
  const isPBRA = archetype === "em_state_oil_dividend";                     // (RETAINED — dead code since V8.5, historical re-scoring)
  const isLIN = archetype === "oligopoly_quality_compounder";
  const isMSFT = archetype === "ai_infra_quality_compounder";
  const isLHX = archetype === "defense_prime_backlog_compounder";
  const isTMO = archetype === "life_sciences_quality_compounder";
  const isNOW = archetype === "ai_workflow_quality_compounder";            // ← V7.6 (RETAINED — dead code since V8.8, historical re-scoring)
  const isMA = archetype === "payments_network_quality_compounder";        // ← V8.2
  const isISRG = archetype === "surgical_robotics_moat_compounder";        // ← V8.2
  const isRDDT = archetype === "hypergrowth_platform_monetizer";           // ← V8.3 (RETAINED — dead code, historical re-scoring)
  const isMLM = archetype === "reserve_moat_infrastructure_compounder";     // ← V8.4
  const isUBER = archetype === "marketplace_demand_aggregator";             // ← V8.5
  const isCVX = archetype === "integrated_major_capital_returner";          // ← V8.6
  const isNVDA = archetype === "ai_compute_platform_cycle_leader";          // ← V8.7
  const isJPM = archetype === "fortress_franchise_capital_compounder";      // ← V8.8
  const rsi = data.technicals?.rsi14;
  const vix = macro?.vix;

  // ─── IBIT-SPECIFIC: SOFTENED RSI + WIDER BANDS ───────────────────────────
  if (isIBIT) {
    if (rsi != null) {
      if (rsi < 20)      { score += -60; notes.push(`RSI ${rsi}: BTC severely oversold — high-conviction buy`); }
      else if (rsi < 25) { score += -45; notes.push(`RSI ${rsi}: BTC deeply oversold`); }
      else if (rsi < 30) { score += -35; notes.push(`RSI ${rsi}: BTC oversold`); }
      else if (rsi < 35) { score += -18; notes.push(`RSI ${rsi}: BTC mildly oversold`); }
      else if (rsi < 45) { score += -5;  notes.push(`RSI ${rsi}: BTC slightly soft`); }
      else if (rsi <= 65) { score += 0;  notes.push(`RSI ${rsi}: BTC neutral/trending`); }
      else if (rsi < 70) { score += 5;   notes.push(`RSI ${rsi}: BTC trending up — momentum healthy`); }
      else if (rsi < 75) { score += 10;  notes.push(`RSI ${rsi}: BTC strong momentum — not yet overbought`); }
      else if (rsi < 80) { score += 18;  notes.push(`RSI ${rsi}: BTC overbought — watch for exhaustion`); }
      else if (rsi < 85) { score += 30;  notes.push(`RSI ${rsi}: BTC extended — trim bias`); }
      else               { score += 45;  notes.push(`RSI ${rsi}: BTC extreme — parabolic exhaustion risk`); }
    }
    const chg = data.price?.change_pct;
    if (chg != null) {
      if (chg < -8)       { score += -18; notes.push(`BTC daily ${chg}%: capitulation-style decline`); }
      else if (chg < -5)  { score += -10; notes.push(`BTC daily ${chg}%: sharp decline`); }
      else if (chg < -3)  { score += -5;  notes.push(`BTC daily ${chg}%: notable decline`); }
      else if (chg > 8)   { score += 15;  notes.push(`BTC daily +${chg}%: parabolic spike`); }
      else if (chg > 5)   { score += 8;   notes.push(`BTC daily +${chg}%: sharp rally`); }
      else if (chg > 3)   { score += 3;   notes.push(`BTC daily +${chg}%: notable rally`); }
    }
    return { score: clamp(score), notes };
  }

  // ─── ASML-SPECIFIC: COMPOUNDER RSI + BIG-DROP-AS-ALPHA ───────────────────
  if (isASML) {
    if (rsi != null) {
      if (rsi < 20)      { score += -55; notes.push(`RSI ${rsi}: ASML severe oversold — rare compounder opportunity`); }
      else if (rsi < 25) { score += -42; notes.push(`RSI ${rsi}: ASML deeply oversold — compounder on sale`); }
      else if (rsi < 30) { score += -28; notes.push(`RSI ${rsi}: ASML oversold`); }
      else if (rsi < 35) { score += -12; notes.push(`RSI ${rsi}: ASML mildly oversold`); }
      else if (rsi < 45) { score += -3;  notes.push(`RSI ${rsi}: ASML slight softness`); }
      else if (rsi <= 65) { score += 0;  notes.push(`RSI ${rsi}: ASML normal trending range`); }
      else if (rsi < 70) { score += 3;   notes.push(`RSI ${rsi}: ASML normal uptrend momentum`); }
      else if (rsi < 75) { score += 8;   notes.push(`RSI ${rsi}: ASML healthy momentum — not a trim signal`); }
      else if (rsi < 80) { score += 15;  notes.push(`RSI ${rsi}: ASML extended momentum`); }
      else if (rsi < 85) { score += 25;  notes.push(`RSI ${rsi}: ASML overbought — watch for pause`); }
      else               { score += 40;  notes.push(`RSI ${rsi}: ASML extreme — trim bias`); }
    }
    const chg = data.price?.change_pct;
    if (chg != null) {
      if (chg < -7)      { score += -22; notes.push(`ASML daily ${chg}%: rare big drop — aggressive buy`); }
      else if (chg < -5) { score += -14; notes.push(`ASML daily ${chg}%: sharp drop — buy opportunity`); }
      else if (chg < -3) { score += -7;  notes.push(`ASML daily ${chg}%: notable drop`); }
      else if (chg > 5)  { score += 8;   notes.push(`ASML daily +${chg}%: sharp rally`); }
      else if (chg > 3)  { score += 3;   notes.push(`ASML daily +${chg}%: notable rally`); }
    }
    return { score: clamp(score), notes };
  }

  // ─── ENB-SPECIFIC: YIELD STOCK — BARELY MOVES ────────────────────────────
  if (isENB) {
    if (rsi != null) {
      if (rsi < 20)      { score += -40; notes.push(`RSI ${rsi}: ENB severely oversold — very rare`); }
      else if (rsi < 25) { score += -25; notes.push(`RSI ${rsi}: ENB deeply oversold`); }
      else if (rsi < 30) { score += -12; notes.push(`RSI ${rsi}: ENB oversold`); }
      else if (rsi < 35) { score += -5;  notes.push(`RSI ${rsi}: ENB mildly soft`); }
      else if (rsi <= 70) { score += 0;  notes.push(`RSI ${rsi}: ENB normal range`); }
      else if (rsi < 75) { score += 3;   notes.push(`RSI ${rsi}: ENB mildly warm`); }
      else if (rsi < 80) { score += 8;   notes.push(`RSI ${rsi}: ENB warm — rate cut rally?`); }
      else               { score += 18;  notes.push(`RSI ${rsi}: ENB overbought — unusual`); }
    }
    const chg = data.price?.change_pct;
    if (chg != null) {
      if (chg < -4)      { score += -20; notes.push(`ENB daily ${chg}%: sharp drop — rate overreaction buy?`); }
      else if (chg < -2) { score += -10; notes.push(`ENB daily ${chg}%: notable decline — unusual for ENB`); }
      else if (chg < -1.5){ score += -4; notes.push(`ENB daily ${chg}%: mild softness`); }
      else if (chg > 3)  { score += 8;   notes.push(`ENB daily +${chg}%: sharp rally — unusual`); }
      else if (chg > 2)  { score += 3;   notes.push(`ENB daily +${chg}%: notable rally`); }
    }
    return { score: clamp(score), notes };
  }

  // ─── ETHA-SPECIFIC: WIDER BANDS THAN IBIT ────────────────────────────────
  if (isETHA) {
    if (rsi != null) {
      if (rsi < 15)      { score += -65; notes.push(`RSI ${rsi}: ETH severely oversold — capitulation`); }
      else if (rsi < 20) { score += -55; notes.push(`RSI ${rsi}: ETH deeply oversold`); }
      else if (rsi < 25) { score += -40; notes.push(`RSI ${rsi}: ETH oversold`); }
      else if (rsi < 30) { score += -25; notes.push(`RSI ${rsi}: ETH mildly oversold`); }
      else if (rsi < 40) { score += -8;  notes.push(`RSI ${rsi}: ETH slightly soft`); }
      else if (rsi <= 65) { score += 0;  notes.push(`RSI ${rsi}: ETH neutral/trending`); }
      else if (rsi < 70) { score += 3;   notes.push(`RSI ${rsi}: ETH trending up — healthy`); }
      else if (rsi < 75) { score += 5;   notes.push(`RSI ${rsi}: ETH strong momentum`); }
      else if (rsi < 80) { score += 10;  notes.push(`RSI ${rsi}: ETH momentum — not yet overbought`); }
      else if (rsi < 85) { score += 22;  notes.push(`RSI ${rsi}: ETH overbought — trim bias`); }
      else if (rsi < 90) { score += 35;  notes.push(`RSI ${rsi}: ETH deeply overbought`); }
      else               { score += 50;  notes.push(`RSI ${rsi}: ETH extreme — parabolic exhaustion`); }
    }
    const chg = data.price?.change_pct;
    if (chg != null) {
      if (chg < -12)      { score += -22; notes.push(`ETH daily ${chg}%: capitulation-style decline`); }
      else if (chg < -8)  { score += -14; notes.push(`ETH daily ${chg}%: sharp decline`); }
      else if (chg < -5)  { score += -8;  notes.push(`ETH daily ${chg}%: notable decline`); }
      else if (chg < -3)  { score += -3;  notes.push(`ETH daily ${chg}%: mild decline`); }
      else if (chg > 12)  { score += 18;  notes.push(`ETH daily +${chg}%: parabolic spike`); }
      else if (chg > 8)   { score += 10;  notes.push(`ETH daily +${chg}%: sharp rally`); }
      else if (chg > 5)   { score += 5;   notes.push(`ETH daily +${chg}%: notable rally`); }
      else if (chg > 3)   { score += 2;   notes.push(`ETH daily +${chg}%: mild rally`); }
    }
    return { score: clamp(score), notes };
  }

  // ─── KOF: CONSUMER STAPLES — LOW VOL ─────────────────────────────────────
  if (isKOF) {
    if (rsi != null) {
      if (rsi < 20)      { score += -45; notes.push(`RSI ${rsi}: KOF severely oversold — very rare`); }
      else if (rsi < 25) { score += -30; notes.push(`RSI ${rsi}: KOF deeply oversold`); }
      else if (rsi < 30) { score += -18; notes.push(`RSI ${rsi}: KOF oversold`); }
      else if (rsi < 35) { score += -8;  notes.push(`RSI ${rsi}: KOF mildly soft`); }
      else if (rsi <= 65) { score += 0;  notes.push(`RSI ${rsi}: KOF normal range`); }
      else if (rsi < 70) { score += 5;   notes.push(`RSI ${rsi}: KOF mildly warm`); }
      else if (rsi < 75) { score += 12;  notes.push(`RSI ${rsi}: KOF overbought`); }
      else if (rsi < 80) { score += 22;  notes.push(`RSI ${rsi}: KOF extended`); }
      else               { score += 35;  notes.push(`RSI ${rsi}: KOF extreme — unusual for staples`); }
    }
    const chg = data.price?.change_pct;
    if (chg != null) {
      if (chg < -5)      { score += -15; notes.push(`KOF daily ${chg}%: sharp drop — rare for consumer staples`); }
      else if (chg < -3) { score += -8;  notes.push(`KOF daily ${chg}%: notable decline`); }
      else if (chg < -2) { score += -3;  notes.push(`KOF daily ${chg}%: mild softness`); }
      else if (chg > 5)  { score += 10;  notes.push(`KOF daily +${chg}%: sharp rally — unusual`); }
      else if (chg > 3)  { score += 5;   notes.push(`KOF daily +${chg}%: notable rally`); }
    }
    return { score: clamp(score), notes };
  }

  // ─── GLNCY: DIVERSIFIED COMMODITY ────────────────────────────────────────
  if (isGLNCY) {
    if (rsi != null) {
      if (rsi < 20)      { score += -55; notes.push(`RSI ${rsi}: GLNCY severely oversold`); }
      else if (rsi < 25) { score += -40; notes.push(`RSI ${rsi}: GLNCY deeply oversold`); }
      else if (rsi < 30) { score += -28; notes.push(`RSI ${rsi}: GLNCY oversold`); }
      else if (rsi < 35) { score += -15; notes.push(`RSI ${rsi}: GLNCY mildly oversold`); }
      else if (rsi < 40) { score += -5;  notes.push(`RSI ${rsi}: GLNCY approaching oversold`); }
      else if (rsi <= 62) { score += 0;  notes.push(`RSI ${rsi}: GLNCY neutral`); }
      else if (rsi < 68) { score += 8;   notes.push(`RSI ${rsi}: GLNCY mildly overbought`); }
      else if (rsi < 75) { score += 20;  notes.push(`RSI ${rsi}: GLNCY overbought`); }
      else if (rsi < 80) { score += 35;  notes.push(`RSI ${rsi}: GLNCY deeply overbought`); }
      else               { score += 50;  notes.push(`RSI ${rsi}: GLNCY extreme`); }
    }
    const chg = data.price?.change_pct;
    if (chg != null) {
      if (chg < -6)      { score += -15; notes.push(`GLNCY daily ${chg}%: sharp decline`); }
      else if (chg < -3) { score += -8;  notes.push(`GLNCY daily ${chg}%: notable decline`); }
      else if (chg > 6)  { score += 12;  notes.push(`GLNCY daily +${chg}%: sharp rally`); }
      else if (chg > 3)  { score += 6;   notes.push(`GLNCY daily +${chg}%: notable rally`); }
    }
    return { score: clamp(score), notes };
  }

  // ─── PBR.A: EM OIL ───────────────────────────────────────────────────────
  if (isPBRA) {
    if (rsi != null) {
      if (rsi < 20)      { score += -55; notes.push(`RSI ${rsi}: PBR.A severely oversold`); }
      else if (rsi < 25) { score += -40; notes.push(`RSI ${rsi}: PBR.A deeply oversold`); }
      else if (rsi < 30) { score += -28; notes.push(`RSI ${rsi}: PBR.A oversold`); }
      else if (rsi < 35) { score += -15; notes.push(`RSI ${rsi}: PBR.A mildly oversold`); }
      else if (rsi < 40) { score += -5;  notes.push(`RSI ${rsi}: PBR.A approaching oversold`); }
      else if (rsi <= 62) { score += 0;  notes.push(`RSI ${rsi}: PBR.A neutral`); }
      else if (rsi < 68) { score += 8;   notes.push(`RSI ${rsi}: PBR.A mildly overbought`); }
      else if (rsi < 75) { score += 20;  notes.push(`RSI ${rsi}: PBR.A overbought`); }
      else if (rsi < 80) { score += 35;  notes.push(`RSI ${rsi}: PBR.A deeply overbought`); }
      else               { score += 50;  notes.push(`RSI ${rsi}: PBR.A extreme`); }
    }
    const chg = data.price?.change_pct;
    if (chg != null) {
      if (chg < -8)      { score += -18; notes.push(`PBR.A daily ${chg}%: capitulation (political?)`); }
      else if (chg < -5) { score += -12; notes.push(`PBR.A daily ${chg}%: sharp decline`); }
      else if (chg < -3) { score += -6;  notes.push(`PBR.A daily ${chg}%: notable decline`); }
      else if (chg > 8)  { score += 15;  notes.push(`PBR.A daily +${chg}%: sharp rally`); }
      else if (chg > 5)  { score += 8;   notes.push(`PBR.A daily +${chg}%: notable rally`); }
      else if (chg > 3)  { score += 4;   notes.push(`PBR.A daily +${chg}%: mild rally`); }
    }
    return { score: clamp(score), notes };
  }

  // ─── LIN-SPECIFIC (V3): QUALITY COMPOUNDER ──────────────────────────────
  if (isLIN) {
    if (rsi != null) {
      if (rsi < 20)      { score += -55; notes.push(`RSI ${rsi}: LIN severe oversold — rare quality compounder opportunity`); }
      else if (rsi < 25) { score += -42; notes.push(`RSI ${rsi}: LIN deeply oversold — compounder on sale`); }
      else if (rsi < 30) { score += -28; notes.push(`RSI ${rsi}: LIN oversold`); }
      else if (rsi < 35) { score += -15; notes.push(`RSI ${rsi}: LIN mildly oversold (tightened band)`); }
      else if (rsi < 45) { score += -3;  notes.push(`RSI ${rsi}: LIN slight softness`); }
      else if (rsi <= 65) { score += 0;  notes.push(`RSI ${rsi}: LIN normal trending range`); }
      else if (rsi < 70) { score += 5;   notes.push(`RSI ${rsi}: LIN healthy momentum`); }
      else if (rsi < 75) { score += 15;  notes.push(`RSI ${rsi}: LIN overbought (tightened — low vol)`); }
      else if (rsi < 80) { score += 25;  notes.push(`RSI ${rsi}: LIN deeply overbought`); }
      else if (rsi < 85) { score += 35;  notes.push(`RSI ${rsi}: LIN extreme — trim bias`); }
      else               { score += 50;  notes.push(`RSI ${rsi}: LIN parabolic — very rare`); }
    }
    const chg = data.price?.change_pct;
    if (chg != null) {
      if (chg < -5)      { score += -15; notes.push(`LIN daily ${chg}%: rare big drop — aggressive buy`); }
      else if (chg < -3) { score += -8;  notes.push(`LIN daily ${chg}%: sharp drop — buy opportunity`); }
      else if (chg < -2) { score += -3;  notes.push(`LIN daily ${chg}%: notable for low-vol compounder`); }
      else if (chg > 5)  { score += 10;  notes.push(`LIN daily +${chg}%: rare sharp rally`); }
      else if (chg > 3)  { score += 5;   notes.push(`LIN daily +${chg}%: notable rally`); }
      else if (chg > 2)  { score += 2;   notes.push(`LIN daily +${chg}%: notable for low-vol`); }
    }

    if (data.peer_relative_aipa) {
      const sp = data.peer_relative_aipa.relative_spread_pp;
      if (sp != null) {
        if (sp < -3)      { score += -3; notes.push(`AI.PA outperforming LIN by ${(-sp).toFixed(2)}pp (1m) — triangulation supports buy`); }
        else if (sp < -1) { score += -1; }
        else if (sp > 3)  { score += 2;  notes.push(`LIN outperforming AI.PA by ${sp}pp — quality premium`); }
      }
    }

    if (data.tactical_extras?.iv_rv_ratio != null) {
      const r = data.tactical_extras.iv_rv_ratio;
      if (r < 0.85)      { score += -4; notes.push(`IV/RV ${r.toFixed(2)}: deeply compressed — catalyst hunt setup`); }
      else if (r < 0.90) { score += -2; notes.push(`IV/RV ${r.toFixed(2)}: compressed`); }
      else if (r > 1.20) { score += 2;  notes.push(`IV/RV ${r.toFixed(2)}: elevated — vol-crush risk`); }
    }

    if (data.factor_flow?.qual_vs_spy_30d_pp != null) {
      const q = data.factor_flow.qual_vs_spy_30d_pp;
      if (q > 2)       { score += -3; notes.push(`QUAL +${q.toFixed(1)}pp vs SPY (30d): strong quality bid — LIN benefits`); }
      else if (q > 1)  { score += -1; notes.push(`QUAL +${q.toFixed(1)}pp vs SPY (30d): quality bid active`); }
      else if (q < -2) { score += 3;  notes.push(`QUAL ${q.toFixed(1)}pp vs SPY (30d): quality factor under pressure`); }
      else if (q < -1) { score += 1;  }
    }

    let growthScareApplied = false;
    if (data.tactical_extras?.spy_10d_drawdown_pct != null && data.tactical_extras?.lin_vs_spy_10d_pp != null) {
      const dd = data.tactical_extras.spy_10d_drawdown_pct;
      const linOver = data.tactical_extras.lin_vs_spy_10d_pp;
      if (dd < -5 && linOver > 1) {
        score += -8;
        notes.push(`Growth-scare confirmed: SPY ${dd.toFixed(1)}% / 10d + LIN +${linOver.toFixed(1)}pp — defensive bid active`);
        growthScareApplied = true;
      } else if (dd < -3 && linOver > 0.5) {
        score += -3;
        notes.push(`Mild growth-scare setup: SPY ${dd.toFixed(1)}% / 10d, LIN +${linOver.toFixed(1)}pp`);
        growthScareApplied = true;
      }
    }
    if (!growthScareApplied && vix != null && chg != null && vix > 25 && chg < -2) {
      score += -5;
      notes.push(`Growth-scare proxy: VIX ${vix} + LIN ${chg}% — defensive quality bid will return`);
    }

    return { score: clamp(score), notes };
  }

  // ─── MSFT-SPECIFIC (V1): AI INFRA QUALITY COMPOUNDER ─────────────────────
  if (isMSFT) {
    if (rsi != null) {
      if (rsi < 20)      { score += -55; notes.push(`RSI ${rsi}: MSFT severe oversold — rare quality compounder opportunity`); }
      else if (rsi < 25) { score += -42; notes.push(`RSI ${rsi}: MSFT deeply oversold — compounder on sale`); }
      else if (rsi < 30) { score += -28; notes.push(`RSI ${rsi}: MSFT oversold`); }
      else if (rsi < 35) { score += -15; notes.push(`RSI ${rsi}: MSFT mildly oversold (tightened band)`); }
      else if (rsi < 40) { score += -8;  notes.push(`RSI ${rsi}: MSFT approaching oversold`); }
      else if (rsi <= 60) { score += 0;  notes.push(`RSI ${rsi}: MSFT normal trending range`); }
      else if (rsi < 65) { score += 3;   notes.push(`RSI ${rsi}: MSFT healthy momentum`); }
      else if (rsi < 70) { score += 12;  notes.push(`RSI ${rsi}: MSFT overbought (tightened — quality compounder)`); }
      else if (rsi < 75) { score += 22;  notes.push(`RSI ${rsi}: MSFT extended`); }
      else if (rsi < 80) { score += 32;  notes.push(`RSI ${rsi}: MSFT deeply overbought`); }
      else               { score += 45;  notes.push(`RSI ${rsi}: MSFT extreme — trim bias`); }
    }

    const dd = computeDrawdownFromHigh(data);
    if (dd != null) {
      const ddMag = Math.abs(dd);
      if (ddMag > 25)       { score += -25; notes.push(`MSFT drawdown ${dd.toFixed(1)}%: extreme — rare compounder buy`); }
      else if (ddMag > 20)  { score += -18; notes.push(`MSFT drawdown ${dd.toFixed(1)}%: deep — high-conviction buy setup`); }
      else if (ddMag > 15)  { score += -12; notes.push(`MSFT drawdown ${dd.toFixed(1)}%: meaningful — compounder buy interest`); }
      else if (ddMag > 12)  { score += -8;  notes.push(`MSFT drawdown ${dd.toFixed(1)}%: setup territory`); }
      else if (ddMag > 8)   { score += -3;  notes.push(`MSFT drawdown ${dd.toFixed(1)}%: mild`); }
      else if (ddMag < 2)   { score += 3;   notes.push(`MSFT at/near 52w highs — normal compounder`); }
    }

    const chg = data.price?.change_pct;
    if (chg != null) {
      if (chg < -5)      { score += -15; notes.push(`MSFT daily ${chg}%: rare big drop — aggressive buy`); }
      else if (chg < -3) { score += -8;  notes.push(`MSFT daily ${chg}%: sharp drop`); }
      else if (chg < -2) { score += -3;  notes.push(`MSFT daily ${chg}%: notable for low-vol compounder`); }
      else if (chg > 5)  { score += 10;  notes.push(`MSFT daily +${chg}%: rare sharp rally`); }
      else if (chg > 3)  { score += 5;   notes.push(`MSFT daily +${chg}%: notable rally`); }
      else if (chg > 2)  { score += 2;   notes.push(`MSFT daily +${chg}%: notable for low-vol`); }
    }

    if (data.cohort_relative) {
      const rp = data.cohort_relative.rotation_pressure_pp;
      const active = data.cohort_relative.rotation_pressure_active;
      if (rp != null) {
        if (active && rp < -10)     { score += -12; notes.push(`Rotation pressure ACTIVE: MSFT lagging cohort by ${(-rp).toFixed(1)}pp/30d — strong buy setup (capital chasing higher-beta AI)`); }
        else if (active && rp < -7) { score += -8;  notes.push(`Rotation pressure ACTIVE: MSFT lagging cohort by ${(-rp).toFixed(1)}pp/30d — buy setup`); }
        else if (active)            { score += -5;  notes.push(`Rotation pressure ACTIVE: MSFT lagging cohort by ${(-rp).toFixed(1)}pp/30d`); }
        else if (rp < -2)           { score += -2;  notes.push(`MSFT mildly lagging cohort (${rp.toFixed(1)}pp/30d)`); }
        else if (rp > 5)            { score += 4;   notes.push(`MSFT outperforming cohort by ${rp.toFixed(1)}pp/30d — quality leadership`); }
      }
    }

    if (data.factor_flow?.qual_vs_spy_30d_pp != null) {
      const q = data.factor_flow.qual_vs_spy_30d_pp;
      if (q > 2)       { score += -3; notes.push(`QUAL +${q.toFixed(1)}pp vs SPY (30d): strong quality bid — MSFT benefits`); }
      else if (q > 1)  { score += -1; notes.push(`QUAL +${q.toFixed(1)}pp vs SPY (30d): quality bid active`); }
      else if (q < -2) { score += 3;  notes.push(`QUAL ${q.toFixed(1)}pp vs SPY (30d): quality factor under pressure`); }
      else if (q < -1) { score += 1;  }
    }

    if (vix != null && chg != null) {
      if (vix > 35 && chg < -2) {
        score += -8; notes.push(`VIX ${vix} + MSFT ${chg}%: broad fear collateral — quality bid will return`);
      } else if (vix > 25 && chg < -1.5) {
        score += -4; notes.push(`VIX ${vix} + MSFT ${chg}%: elevated fear pressure on compounder`);
      }
    }

    return { score: clamp(score), notes };
  }

  // ─── LHX-SPECIFIC (V7.5): DEFENSE PRIME BACKLOG COMPOUNDER ───────────────
  if (isLHX) {
    // RSI tightened bands 40/70 (compounder, similar to MSFT)
    if (rsi != null) {
      if (rsi < 20)      { score += -55; notes.push(`RSI ${rsi}: LHX severe oversold — rare defense compounder opportunity`); }
      else if (rsi < 25) { score += -42; notes.push(`RSI ${rsi}: LHX deeply oversold`); }
      else if (rsi < 30) { score += -28; notes.push(`RSI ${rsi}: LHX oversold`); }
      else if (rsi < 35) { score += -15; notes.push(`RSI ${rsi}: LHX mildly oversold (tightened band)`); }
      else if (rsi < 40) { score += -8;  notes.push(`RSI ${rsi}: LHX approaching oversold`); }
      else if (rsi <= 65) { score += 0;  notes.push(`RSI ${rsi}: LHX normal trending range`); }
      else if (rsi < 70) { score += 5;   notes.push(`RSI ${rsi}: LHX healthy momentum`); }
      else if (rsi < 75) { score += 15;  notes.push(`RSI ${rsi}: LHX overbought (tightened — defense compounder)`); }
      else if (rsi < 80) { score += 25;  notes.push(`RSI ${rsi}: LHX deeply overbought`); }
      else               { score += 40;  notes.push(`RSI ${rsi}: LHX extreme — trim bias`); }
    }

    // Drawdown-from-52w-high — primary tactical signal (>10% setup, >18% strong)
    const dd = computeDrawdownFromHigh(data);
    if (dd != null) {
      const ddMag = Math.abs(dd);
      if (ddMag > 25)       { score += -22; notes.push(`LHX drawdown ${dd.toFixed(1)}%: extreme — rare conviction buy`); }
      else if (ddMag > 18)  { score += -15; notes.push(`LHX drawdown ${dd.toFixed(1)}%: deep — high-conviction setup`); }
      else if (ddMag > 10)  { score += -8;  notes.push(`LHX drawdown ${dd.toFixed(1)}%: setup territory`); }
      else if (ddMag > 5)   { score += -3;  notes.push(`LHX drawdown ${dd.toFixed(1)}%: mild`); }
      else if (ddMag < 2)   { score += 2;   notes.push(`LHX at/near 52w highs — normal compounder`); }
    }

    const chg = data.price?.change_pct;
    if (chg != null) {
      if (chg < -5)      { score += -15; notes.push(`LHX daily ${chg}%: rare big drop — aggressive buy`); }
      else if (chg < -3) { score += -8;  notes.push(`LHX daily ${chg}%: sharp drop`); }
      else if (chg < -2) { score += -3;  notes.push(`LHX daily ${chg}%: notable for low-vol compounder`); }
      else if (chg > 5)  { score += 10;  notes.push(`LHX daily +${chg}%: rare sharp rally`); }
      else if (chg > 3)  { score += 5;   notes.push(`LHX daily +${chg}%: notable rally`); }
      else if (chg > 2)  { score += 2;   notes.push(`LHX daily +${chg}%: notable for low-vol`); }
    }

    // Cohort rotation pressure — signature LHX tactical setup (mirrors MSFT pattern).
    // Capital flowing from LHX to larger primes (LMT/RTX/NOC/GD) is historically a BUY setup.
    if (data.cohort_relative) {
      const rp = data.cohort_relative.cohort_rotation_pp;
      const active = data.cohort_relative.cohort_rotation_active;
      if (rp != null) {
        if (active && rp < -10)     { score += -12; notes.push(`Cohort rotation ACTIVE: LHX lagging by ${(-rp).toFixed(1)}pp/30d — strong buy setup (capital flowing to larger primes)`); }
        else if (active && rp < -7) { score += -8;  notes.push(`Cohort rotation ACTIVE: LHX lagging by ${(-rp).toFixed(1)}pp/30d — buy setup`); }
        else if (active)            { score += -5;  notes.push(`Cohort rotation ACTIVE: LHX lagging by ${(-rp).toFixed(1)}pp/30d`); }
        else if (rp < -2)           { score += -2;  notes.push(`LHX mildly lagging cohort (${rp.toFixed(1)}pp/30d)`); }
        else if (rp > 5)            { score += 4;   notes.push(`LHX outperforming cohort by ${rp.toFixed(1)}pp/30d — leadership`); }
      }
    }

    // VIX overlay — defense compounder as collateral damage in broad fear
    if (vix != null && chg != null) {
      if (vix > 35 && chg < -2) {
        score += -8; notes.push(`VIX ${vix} + LHX ${chg}%: broad fear collateral — defense bid will return`);
      } else if (vix > 25 && chg < -1.5) {
        score += -4; notes.push(`VIX ${vix} + LHX ${chg}%: elevated fear pressure on compounder`);
      }
    }

    return { score: clamp(score), notes };
  }

  // ─── TMO-SPECIFIC (V7.5): LIFE SCIENCES QUALITY COMPOUNDER ───────────────
  if (isTMO) {
    // RSI tightened bands 35/70 (compounder, like LIN)
    if (rsi != null) {
      if (rsi < 20)      { score += -55; notes.push(`RSI ${rsi}: TMO severe oversold — rare life-sciences compounder opportunity`); }
      else if (rsi < 25) { score += -42; notes.push(`RSI ${rsi}: TMO deeply oversold`); }
      else if (rsi < 30) { score += -28; notes.push(`RSI ${rsi}: TMO oversold`); }
      else if (rsi < 35) { score += -15; notes.push(`RSI ${rsi}: TMO mildly oversold (tightened band)`); }
      else if (rsi < 45) { score += -3;  notes.push(`RSI ${rsi}: TMO slight softness`); }
      else if (rsi <= 65) { score += 0;  notes.push(`RSI ${rsi}: TMO normal trending range`); }
      else if (rsi < 70) { score += 5;   notes.push(`RSI ${rsi}: TMO healthy momentum`); }
      else if (rsi < 75) { score += 15;  notes.push(`RSI ${rsi}: TMO overbought (tightened — low vol)`); }
      else if (rsi < 80) { score += 25;  notes.push(`RSI ${rsi}: TMO deeply overbought`); }
      else               { score += 40;  notes.push(`RSI ${rsi}: TMO extreme — trim bias`); }
    }

    // Drawdown-from-52w-high — primary tactical signal (wider bands: >15% setup, >25% strong)
    const dd = computeDrawdownFromHigh(data);
    if (dd != null) {
      const ddMag = Math.abs(dd);
      if (ddMag > 30)       { score += -25; notes.push(`TMO drawdown ${dd.toFixed(1)}%: extreme — rare conviction buy`); }
      else if (ddMag > 25)  { score += -18; notes.push(`TMO drawdown ${dd.toFixed(1)}%: deep — strong conviction setup`); }
      else if (ddMag > 15)  { score += -12; notes.push(`TMO drawdown ${dd.toFixed(1)}%: meaningful setup territory`); }
      else if (ddMag > 8)   { score += -5;  notes.push(`TMO drawdown ${dd.toFixed(1)}%: mild`); }
      else if (ddMag < 2)   { score += 2;   notes.push(`TMO at/near 52w highs — normal compounder`); }
    }

    const chg = data.price?.change_pct;
    if (chg != null) {
      if (chg < -5)      { score += -15; notes.push(`TMO daily ${chg}%: rare big drop — aggressive buy`); }
      else if (chg < -3) { score += -8;  notes.push(`TMO daily ${chg}%: sharp drop`); }
      else if (chg < -2) { score += -3;  notes.push(`TMO daily ${chg}%: notable for low-vol compounder`); }
      else if (chg > 5)  { score += 10;  notes.push(`TMO daily +${chg}%: rare sharp rally`); }
      else if (chg > 3)  { score += 5;   notes.push(`TMO daily +${chg}%: notable rally`); }
      else if (chg > 2)  { score += 2;   notes.push(`TMO daily +${chg}%: notable for low-vol`); }
    }

    // Biotech sympathy setup — signature TMO tactical signal.
    // TMO + XBI both down meaningfully = capital indiscriminately selling, TMO collateral.
    if (data.biotech_overlay?.sympathy_setup_active) {
      const xbiChg = data.biotech_overlay.xbi_change_pct;
      score += -8; notes.push(`Biotech sympathy ACTIVE: TMO ${chg}% + XBI ${xbiChg}% — collateral damage, buy setup`);
    }

    // TMO vs DHR daily relative — peer sympathy read
    if (data.peer_relative?.relative_spread_pp != null) {
      const sp = data.peer_relative.relative_spread_pp;
      if (sp < -3)       { score += -4; notes.push(`DHR outperforming TMO by ${(-sp).toFixed(2)}pp (daily) — catch-up potential`); }
      else if (sp < -1)  { score += -2; }
      else if (sp > 3)   { score += 3;  notes.push(`TMO outperforming DHR by ${sp}pp — quality leadership`); }
    }

    // VIX overlay — quality compounder as collateral damage in broad fear
    if (vix != null && chg != null) {
      if (vix > 35 && chg < -2) {
        score += -8; notes.push(`VIX ${vix} + TMO ${chg}%: broad fear collateral — quality bid will return`);
      } else if (vix > 25 && chg < -1.5) {
        score += -4; notes.push(`VIX ${vix} + TMO ${chg}%: elevated fear pressure on compounder`);
      }
    }

    return { score: clamp(score), notes };
  }

  // ─── NOW-SPECIFIC (V7.6): AI WORKFLOW QUALITY COMPOUNDER ─────────────────
  // Tightened RSI 40/65 (compounder), drawdown-from-high primary signal,
  // SaaS cohort rotation vs CRM/WDAY/ADBE, IGV software factor flow.
  if (isNOW) {
    if (rsi != null) {
      if (rsi < 20)      { score += -55; notes.push(`RSI ${rsi}: NOW severe oversold — rare workflow compounder opportunity`); }
      else if (rsi < 25) { score += -42; notes.push(`RSI ${rsi}: NOW deeply oversold — compounder on sale`); }
      else if (rsi < 30) { score += -28; notes.push(`RSI ${rsi}: NOW oversold`); }
      else if (rsi < 35) { score += -15; notes.push(`RSI ${rsi}: NOW mildly oversold (tightened band)`); }
      else if (rsi < 40) { score += -8;  notes.push(`RSI ${rsi}: NOW approaching oversold`); }
      else if (rsi <= 60) { score += 0;  notes.push(`RSI ${rsi}: NOW normal trending range`); }
      else if (rsi < 65) { score += 3;   notes.push(`RSI ${rsi}: NOW healthy momentum`); }
      else if (rsi < 70) { score += 12;  notes.push(`RSI ${rsi}: NOW overbought (tightened — quality compounder)`); }
      else if (rsi < 75) { score += 22;  notes.push(`RSI ${rsi}: NOW extended`); }
      else if (rsi < 80) { score += 32;  notes.push(`RSI ${rsi}: NOW deeply overbought`); }
      else               { score += 45;  notes.push(`RSI ${rsi}: NOW extreme — trim bias`); }
    }

    // Drawdown-from-52w-high — primary tactical signal (>12% setup, >20% strong)
    const dd = computeDrawdownFromHigh(data);
    if (dd != null) {
      const ddMag = Math.abs(dd);
      if (ddMag > 25)       { score += -25; notes.push(`NOW drawdown ${dd.toFixed(1)}%: extreme — rare compounder buy`); }
      else if (ddMag > 20)  { score += -18; notes.push(`NOW drawdown ${dd.toFixed(1)}%: deep — high-conviction buy setup`); }
      else if (ddMag > 15)  { score += -12; notes.push(`NOW drawdown ${dd.toFixed(1)}%: meaningful — compounder buy interest`); }
      else if (ddMag > 12)  { score += -8;  notes.push(`NOW drawdown ${dd.toFixed(1)}%: setup territory`); }
      else if (ddMag > 8)   { score += -3;  notes.push(`NOW drawdown ${dd.toFixed(1)}%: mild`); }
      else if (ddMag < 2)   { score += 3;   notes.push(`NOW at/near 52w highs — normal compounder`); }
    }

    const chg = data.price?.change_pct;
    if (chg != null) {
      if (chg < -5)      { score += -15; notes.push(`NOW daily ${chg}%: rare big drop — aggressive buy`); }
      else if (chg < -3) { score += -8;  notes.push(`NOW daily ${chg}%: sharp drop`); }
      else if (chg < -2) { score += -3;  notes.push(`NOW daily ${chg}%: notable for premium SaaS compounder`); }
      else if (chg > 5)  { score += 10;  notes.push(`NOW daily +${chg}%: rare sharp rally`); }
      else if (chg > 3)  { score += 5;   notes.push(`NOW daily +${chg}%: notable rally`); }
      else if (chg > 2)  { score += 2;   notes.push(`NOW daily +${chg}%: notable rally`); }
    }

    // SaaS cohort rotation pressure — signature NOW tactical setup.
    // Capital rotating to higher-beta AI/SaaS from highest-quality workflow franchise
    // = historically a buy setup, not a warning.
    if (data.cohort_relative) {
      const rp = data.cohort_relative.rotation_pressure_pp;
      const active = data.cohort_relative.rotation_pressure_active;
      if (rp != null) {
        if (active && rp < -10)     { score += -12; notes.push(`Rotation pressure ACTIVE: NOW lagging SaaS cohort by ${(-rp).toFixed(1)}pp/30d — strong buy setup (capital chasing higher-beta AI/SaaS)`); }
        else if (active && rp < -7) { score += -8;  notes.push(`Rotation pressure ACTIVE: NOW lagging cohort by ${(-rp).toFixed(1)}pp/30d — buy setup`); }
        else if (active)            { score += -5;  notes.push(`Rotation pressure ACTIVE: NOW lagging cohort by ${(-rp).toFixed(1)}pp/30d`); }
        else if (rp < -2)           { score += -2;  notes.push(`NOW mildly lagging cohort (${rp.toFixed(1)}pp/30d)`); }
        else if (rp > 5)            { score += 4;   notes.push(`NOW outperforming cohort by ${rp.toFixed(1)}pp/30d — quality leadership`); }
      }
    }

    // VIX overlay — premium SaaS compounder as collateral damage in broad fear
    if (vix != null && chg != null) {
      if (vix > 35 && chg < -2) {
        score += -8; notes.push(`VIX ${vix} + NOW ${chg}%: broad fear collateral — quality bid will return`);
      } else if (vix > 25 && chg < -1.5) {
        score += -4; notes.push(`VIX ${vix} + NOW ${chg}%: elevated fear pressure on compounder`);
      }
    }

    return { score: clamp(score), notes };
  }

  // ─── MA-SPECIFIC (V8.2): PAYMENTS NETWORK QUALITY COMPOUNDER ─────────────
  if (isMA) {
    // RSI tightened bands 40/65 (low-vol compounder, MSFT-style)
    if (rsi != null) {
      if (rsi < 20)      { score += -55; notes.push(`RSI ${rsi}: Mastercard severe oversold — rare rails-compounder opportunity`); }
      else if (rsi < 25) { score += -42; notes.push(`RSI ${rsi}: Mastercard deeply oversold — compounder on sale`); }
      else if (rsi < 30) { score += -28; notes.push(`RSI ${rsi}: Mastercard oversold`); }
      else if (rsi < 35) { score += -15; notes.push(`RSI ${rsi}: Mastercard mildly oversold (tightened band)`); }
      else if (rsi < 40) { score += -8;  notes.push(`RSI ${rsi}: Mastercard approaching oversold`); }
      else if (rsi <= 60) { score += 0;  notes.push(`RSI ${rsi}: Mastercard normal trending range`); }
      else if (rsi < 65) { score += 3;   notes.push(`RSI ${rsi}: Mastercard healthy momentum`); }
      else if (rsi < 70) { score += 12;  notes.push(`RSI ${rsi}: Mastercard overbought (tightened — quality compounder)`); }
      else if (rsi < 75) { score += 22;  notes.push(`RSI ${rsi}: Mastercard extended`); }
      else if (rsi < 80) { score += 32;  notes.push(`RSI ${rsi}: Mastercard deeply overbought`); }
      else               { score += 45;  notes.push(`RSI ${rsi}: Mastercard extreme — trim bias`); }
    }

    // Drawdown-from-52w-high — primary tactical signal (>12% setup, >20% strong).
    // Narrative-cycle drawdowns (stablecoin/interchange fear) are the entry for a
    // beta-0.83 compounder whose volumes don't move with headlines.
    const dd = computeDrawdownFromHigh(data);
    if (dd != null) {
      const ddMag = Math.abs(dd);
      if (ddMag > 25)       { score += -25; notes.push(`Mastercard drawdown ${dd.toFixed(1)}%: extreme — rare compounder buy`); }
      else if (ddMag > 20)  { score += -18; notes.push(`Mastercard drawdown ${dd.toFixed(1)}%: deep — high-conviction buy setup`); }
      else if (ddMag > 15)  { score += -12; notes.push(`Mastercard drawdown ${dd.toFixed(1)}%: meaningful — compounder buy interest`); }
      else if (ddMag > 12)  { score += -8;  notes.push(`Mastercard drawdown ${dd.toFixed(1)}%: setup territory`); }
      else if (ddMag > 8)   { score += -3;  notes.push(`Mastercard drawdown ${dd.toFixed(1)}%: mild`); }
      else if (ddMag < 2)   { score += 3;   notes.push(`Mastercard at/near 52w highs — normal compounder`); }
    }

    const chg = data.price?.change_pct;
    if (chg != null) {
      if (chg < -5)      { score += -15; notes.push(`Mastercard daily ${chg}%: rare big drop — aggressive buy`); }
      else if (chg < -3) { score += -8;  notes.push(`Mastercard daily ${chg}%: sharp drop`); }
      else if (chg < -2) { score += -3;  notes.push(`Mastercard daily ${chg}%: notable for low-vol compounder`); }
      else if (chg > 5)  { score += 10;  notes.push(`Mastercard daily +${chg}%: rare sharp rally`); }
      else if (chg > 3)  { score += 5;   notes.push(`Mastercard daily +${chg}%: notable rally`); }
      else if (chg > 2)  { score += 2;   notes.push(`Mastercard daily +${chg}%: notable for low-vol`); }
    }

    // Twin dislocation vs V (30d) — signature MA tactical setup #1.
    // Duopoly twins rarely diverge; MA lagging V without an MA-specific
    // fundamental break = buy setup, not a warning.
    if (data.duopoly_relative) {
      const ts = data.duopoly_relative.twin_spread_pp;
      const active = data.duopoly_relative.twin_dislocation_active;
      if (ts != null) {
        if (active && ts < -8)      { score += -12; notes.push(`Twin dislocation ACTIVE: Mastercard lagging V by ${(-ts).toFixed(1)}pp/30d — strong buy setup (twins rarely diverge)`); }
        else if (active && ts < -6) { score += -8;  notes.push(`Twin dislocation ACTIVE: Mastercard lagging V by ${(-ts).toFixed(1)}pp/30d — buy setup`); }
        else if (active)            { score += -5;  notes.push(`Twin dislocation ACTIVE: Mastercard lagging V by ${(-ts).toFixed(1)}pp/30d`); }
        else if (ts < -2)           { score += -2;  notes.push(`Mastercard mildly lagging V (${ts.toFixed(1)}pp/30d)`); }
        else if (ts > 4)            { score += 4;   notes.push(`Mastercard leading V by ${ts.toFixed(1)}pp/30d — faster-grower premium extending`); }
      }

      // Duopoly fear regime vs SPY (30d) — signature MA tactical setup #2.
      // Both networks sold on disruption headlines with volumes intact = the setup.
      const fr = data.duopoly_relative.disruption_fear_regime;
      const dv = data.duopoly_relative.duopoly_vs_spy_pp;
      if (fr === "acute")         { score += -10; notes.push(`Duopoly fear regime ACUTE (MA+V ${dv != null ? dv.toFixed(1) : "—"}pp vs SPY/30d): networks sold on headlines — buy setup`); }
      else if (fr === "elevated") { score += -6;  notes.push(`Duopoly fear regime ELEVATED (MA+V ${dv != null ? dv.toFixed(1) : "—"}pp vs SPY/30d)`); }
      else if (fr === "absent")   { score += 3;   notes.push(`Duopoly fear absent (MA+V ${dv != null ? "+" + dv.toFixed(1) : "—"}pp vs SPY/30d) — re-rating underway`); }
    }

    // QUAL factor flow — market-wide quality bid (MA benefits as a quality compounder)
    if (data.factor_flow?.qual_vs_spy_30d_pp != null) {
      const q = data.factor_flow.qual_vs_spy_30d_pp;
      if (q > 2)       { score += -3; notes.push(`QUAL +${q.toFixed(1)}pp vs SPY (30d): strong quality bid — Mastercard benefits`); }
      else if (q > 1)  { score += -1; notes.push(`QUAL +${q.toFixed(1)}pp vs SPY (30d): quality bid active`); }
      else if (q < -2) { score += 3;  notes.push(`QUAL ${q.toFixed(1)}pp vs SPY (30d): quality factor under pressure`); }
      else if (q < -1) { score += 1;  }
    }

    // VIX overlay — low-beta compounder as collateral damage in broad fear
    if (vix != null && chg != null) {
      if (vix > 35 && chg < -2) {
        score += -8; notes.push(`VIX ${vix} + Mastercard ${chg}%: broad fear collateral — quality bid will return`);
      } else if (vix > 25 && chg < -1.5) {
        score += -4; notes.push(`VIX ${vix} + Mastercard ${chg}%: elevated fear pressure on compounder`);
      }
    }

    return { score: clamp(score), notes };
  }

  // ─── ISRG-SPECIFIC (V8.2): SURGICAL ROBOTICS MOAT COMPOUNDER ─────────────
  if (isISRG) {
    // RSI bands 38/68 — beta ~1.7, slightly wider than the low-vol compounders
    if (rsi != null) {
      if (rsi < 20)      { score += -55; notes.push(`RSI ${rsi}: ISRG severe oversold — rare category-king opportunity`); }
      else if (rsi < 25) { score += -42; notes.push(`RSI ${rsi}: ISRG deeply oversold — moat compounder on sale`); }
      else if (rsi < 30) { score += -30; notes.push(`RSI ${rsi}: ISRG oversold`); }
      else if (rsi < 34) { score += -18; notes.push(`RSI ${rsi}: ISRG mildly oversold`); }
      else if (rsi < 38) { score += -10; notes.push(`RSI ${rsi}: ISRG approaching oversold`); }
      else if (rsi <= 62) { score += 0;  notes.push(`RSI ${rsi}: ISRG normal trending range`); }
      else if (rsi < 68) { score += 5;   notes.push(`RSI ${rsi}: ISRG healthy momentum (wider band — beta ~1.7)`); }
      else if (rsi < 72) { score += 14;  notes.push(`RSI ${rsi}: ISRG overbought`); }
      else if (rsi < 76) { score += 24;  notes.push(`RSI ${rsi}: ISRG extended`); }
      else if (rsi < 80) { score += 34;  notes.push(`RSI ${rsi}: ISRG deeply overbought`); }
      else               { score += 45;  notes.push(`RSI ${rsi}: ISRG extreme — trim bias`); }
    }

    // Drawdown-from-52w-high — primary tactical signal (>15% setup, >25% strong).
    // Fear-cycle drawdowns (2027 instrument transition / Hugo-Ottava narrative)
    // on a beta-1.7 category king are where the alpha lives. Ladder extended to
    // >35% for the wider trading range.
    const dd = computeDrawdownFromHigh(data);
    if (dd != null) {
      const ddMag = Math.abs(dd);
      if (ddMag > 35)       { score += -28; notes.push(`ISRG drawdown ${dd.toFixed(1)}%: extreme — rare category-king buy`); }
      else if (ddMag > 25)  { score += -20; notes.push(`ISRG drawdown ${dd.toFixed(1)}%: deep — high-conviction buy setup`); }
      else if (ddMag > 20)  { score += -14; notes.push(`ISRG drawdown ${dd.toFixed(1)}%: meaningful — moat compounder buy interest`); }
      else if (ddMag > 15)  { score += -10; notes.push(`ISRG drawdown ${dd.toFixed(1)}%: setup territory`); }
      else if (ddMag > 10)  { score += -4;  notes.push(`ISRG drawdown ${dd.toFixed(1)}%: mild`); }
      else if (ddMag < 2)   { score += 3;   notes.push(`ISRG at/near 52w highs — normal compounder`); }
    }

    const chg = data.price?.change_pct;
    if (chg != null) {
      if (chg < -6)        { score += -14; notes.push(`ISRG daily ${chg}%: capitulation-style drop — aggressive buy`); }
      else if (chg < -4)   { score += -8;  notes.push(`ISRG daily ${chg}%: sharp drop`); }
      else if (chg < -2.5) { score += -3;  notes.push(`ISRG daily ${chg}%: notable decline`); }
      else if (chg > 6)    { score += 10;  notes.push(`ISRG daily +${chg}%: sharp rally`); }
      else if (chg > 4)    { score += 5;   notes.push(`ISRG daily +${chg}%: notable rally`); }
      else if (chg > 2.5)  { score += 2;   notes.push(`ISRG daily +${chg}%: notable rally`); }
    }

    // Cohort fear rotation vs MDT/SYK/BSX — signature ISRG tactical setup.
    // ISRG sold on competition/instrument headlines while the devices cohort
    // holds = fear rotation, historically a buy setup absent procedure evidence.
    if (data.cohort_relative) {
      const rp = data.cohort_relative.cohort_rotation_pp;
      const active = data.cohort_relative.cohort_rotation_active;
      if (rp != null) {
        if (active && rp < -12)     { score += -12; notes.push(`Fear rotation ACTIVE: ISRG lagging devices cohort by ${(-rp).toFixed(1)}pp/30d — strong buy setup (narrative selling, check procedure evidence)`); }
        else if (active && rp < -9) { score += -8;  notes.push(`Fear rotation ACTIVE: ISRG lagging cohort by ${(-rp).toFixed(1)}pp/30d — buy setup`); }
        else if (active)            { score += -5;  notes.push(`Fear rotation ACTIVE: ISRG lagging cohort by ${(-rp).toFixed(1)}pp/30d`); }
        else if (rp < -3)           { score += -2;  notes.push(`ISRG mildly lagging devices cohort (${rp.toFixed(1)}pp/30d)`); }
        else if (rp > 6)            { score += 4;   notes.push(`ISRG outperforming cohort by ${rp.toFixed(1)}pp/30d — category-king leadership`); }
      }
    }

    // VIX overlay — high-beta quality name takes outsized collateral damage in broad fear
    if (vix != null && chg != null) {
      if (vix > 35 && chg < -3) {
        score += -8; notes.push(`VIX ${vix} + ISRG ${chg}%: broad fear collateral on beta-1.7 quality — bid will return`);
      } else if (vix > 25 && chg < -2) {
        score += -4; notes.push(`VIX ${vix} + ISRG ${chg}%: elevated fear pressure`);
      }
    }

    return { score: clamp(score), notes };
  }

  if (isRDDT) {
    // RSI bands 32/72 — WIDEST IN THE BOOK. Beta 1.94, short interest ~9%.
    // RSI 29 on RDDT is not RSI 29 on LIN; equity-standard oversold logic
    // would fire constantly on this name.
    if (rsi != null) {
      if (rsi < 18)       { score += -55; notes.push(`RSI ${rsi}: RDDT extreme oversold — rare washout`); }
      else if (rsi < 22)  { score += -45; notes.push(`RSI ${rsi}: RDDT deeply oversold`); }
      else if (rsi < 26)  { score += -35; notes.push(`RSI ${rsi}: RDDT oversold`); }
      else if (rsi < 29)  { score += -25; notes.push(`RSI ${rsi}: RDDT meaningfully oversold`); }
      else if (rsi < 32)  { score += -15; notes.push(`RSI ${rsi}: RDDT approaching oversold (beta-1.94 band)`); }
      else if (rsi <= 62) { score += 0;   notes.push(`RSI ${rsi}: RDDT normal trending range`); }
      else if (rsi < 72)  { score += 5;   notes.push(`RSI ${rsi}: RDDT healthy momentum (wide band — beta 1.94)`); }
      else if (rsi < 76)  { score += 14;  notes.push(`RSI ${rsi}: RDDT overbought`); }
      else if (rsi < 80)  { score += 26;  notes.push(`RSI ${rsi}: RDDT extended`); }
      else if (rsi < 85)  { score += 38;  notes.push(`RSI ${rsi}: RDDT deeply overbought`); }
      else                { score += 48;  notes.push(`RSI ${rsi}: RDDT extreme — trim bias`); }
    }

    // Drawdown-from-52w-high — primary tactical signal, ladder scaled to 60%
    // rather than the compounders' 40%. RDDT's post-IPO range is genuinely
    // this wide (52w $119-$283), so a 25% drawdown is a setup, not an event.
    const dd = computeDrawdownFromHigh(data);
    if (dd != null) {
      const ddMag = Math.abs(dd);
      if (ddMag > 50)      { score += -30; notes.push(`RDDT drawdown ${dd.toFixed(1)}%: extreme — max tactical conviction IF ad growth intact`); }
      else if (ddMag > 40) { score += -24; notes.push(`RDDT drawdown ${dd.toFixed(1)}%: deep — high-conviction setup`); }
      else if (ddMag > 32) { score += -16; notes.push(`RDDT drawdown ${dd.toFixed(1)}%: meaningful`); }
      else if (ddMag > 25) { score += -10; notes.push(`RDDT drawdown ${dd.toFixed(1)}%: setup territory`); }
      else if (ddMag > 15) { score += -4;  notes.push(`RDDT drawdown ${dd.toFixed(1)}%: mild (routine for beta 1.94)`); }
      else if (ddMag < 3)  { score += 3;   notes.push(`RDDT at/near 52w highs`); }
    }

    // Daily move — noise floor is ±4%. A 3% day on RDDT is nothing; the Q2'26
    // print moved it ~21% intraday.
    const chg = data.price?.change_pct;
    if (chg != null) {
      if (chg < -12)       { score += -18; notes.push(`RDDT daily ${chg}%: capitulation/event-driven collapse — check whether ad growth actually broke`); }
      else if (chg < -8)   { score += -12; notes.push(`RDDT daily ${chg}%: severe drop`); }
      else if (chg < -6)   { score += -7;  notes.push(`RDDT daily ${chg}%: sharp drop`); }
      else if (chg < -4)   { score += -3;  notes.push(`RDDT daily ${chg}%: notable decline`); }
      else if (chg > 12)   { score += 14;  notes.push(`RDDT daily +${chg}%: parabolic spike`); }
      else if (chg > 8)    { score += 9;   notes.push(`RDDT daily +${chg}%: sharp rally`); }
      else if (chg > 6)    { score += 5;   notes.push(`RDDT daily +${chg}%: strong rally`); }
      else if (chg > 4)    { score += 2;   notes.push(`RDDT daily +${chg}%: notable rally`); }
      else                 { notes.push(`RDDT daily ${chg}%: inside the ±4% noise band for this beta`); }
    }

    // Ads-cohort rotation vs META/PINS/APP — the signature RDDT tactical setup.
    // RDDT sold on referral/narrative headlines while the ad complex holds =
    // rotation, historically a buy setup ABSENT an ad-revenue print confirming
    // the weakness. Threshold -8pp (fetch v4.16), wider than ISRG's -6pp.
    if (data.cohort_relative) {
      const rp = data.cohort_relative.cohort_rotation_pp;
      const active = data.cohort_relative.cohort_rotation_active;
      if (rp != null) {
        if (active && rp < -18)      { score += -12; notes.push(`Ads rotation ACTIVE: RDDT lagging META/PINS/APP by ${(-rp).toFixed(1)}pp/30d — strong buy setup (verify ad revenue growth before sizing)`); }
        else if (active && rp < -12) { score += -8;  notes.push(`Ads rotation ACTIVE: RDDT lagging cohort by ${(-rp).toFixed(1)}pp/30d — buy setup`); }
        else if (active)             { score += -5;  notes.push(`Ads rotation ACTIVE: RDDT lagging cohort by ${(-rp).toFixed(1)}pp/30d`); }
        else if (rp < -4)            { score += -2;  notes.push(`RDDT mildly lagging ads cohort (${rp.toFixed(1)}pp/30d)`); }
        else if (rp > 8)             { score += 4;   notes.push(`RDDT outperforming ads cohort by ${rp.toFixed(1)}pp/30d`); }
      }
    }

    // VIX overlay — beta 1.94 takes amplified collateral damage in broad fear
    if (vix != null && chg != null) {
      if (vix > 35 && chg < -5) {
        score += -8; notes.push(`VIX ${vix} + RDDT ${chg}%: broad fear amplified by beta 1.94 — dislocation, not information`);
      } else if (vix > 25 && chg < -3) {
        score += -4; notes.push(`VIX ${vix} + RDDT ${chg}%: elevated fear pressure`);
      }
    }

    return { score: clamp(score), notes };
  }

  // ─── MLM TACTICAL (V8.4): LIN-CLASS BANDS + VMC TWIN + AGGREGATES ROTATION ──
  if (isMLM) {
    // RSI 38/70 — beta 1.11 puts MLM in the LIN/ISRG band, NOT RDDT's 32/72.
    // Importing the high-beta ladder here would refuse to call anything
    // oversold until the stock had already halved.
    if (rsi != null) {
      if (rsi < 22)       { score += -55; notes.push(`RSI ${rsi}: MLM extreme oversold — rare washout`); }
      else if (rsi < 27)  { score += -44; notes.push(`RSI ${rsi}: MLM deeply oversold`); }
      else if (rsi < 32)  { score += -32; notes.push(`RSI ${rsi}: MLM oversold`); }
      else if (rsi < 36)  { score += -20; notes.push(`RSI ${rsi}: MLM meaningfully oversold`); }
      else if (rsi < 38)  { score += -12; notes.push(`RSI ${rsi}: MLM approaching oversold (beta-1.11 band)`); }
      else if (rsi <= 60) { score += 0;   notes.push(`RSI ${rsi}: MLM normal trending range`); }
      else if (rsi < 70)  { score += 5;   notes.push(`RSI ${rsi}: MLM healthy momentum`); }
      else if (rsi < 75)  { score += 16;  notes.push(`RSI ${rsi}: MLM overbought`); }
      else if (rsi < 80)  { score += 28;  notes.push(`RSI ${rsi}: MLM extended`); }
      else                { score += 42;  notes.push(`RSI ${rsi}: MLM extreme — trim bias`); }
    }

    // Drawdown ladder scaled to 35% (vs RDDT's 60%). A 25% drawdown in a
    // quarry business is a genuine event; in RDDT it was a Tuesday.
    const dd = computeDrawdownFromHigh(data);
    if (dd != null) {
      const ddMag = Math.abs(dd);
      if (ddMag > 30)      { score += -30; notes.push(`MLM drawdown ${dd.toFixed(1)}%: extreme — max tactical conviction IF mix-adjusted pricing intact`); }
      else if (ddMag > 25) { score += -24; notes.push(`MLM drawdown ${dd.toFixed(1)}%: deep — high-conviction setup`); }
      else if (ddMag > 20) { score += -16; notes.push(`MLM drawdown ${dd.toFixed(1)}%: meaningful`); }
      else if (ddMag > 15) { score += -10; notes.push(`MLM drawdown ${dd.toFixed(1)}%: setup territory`); }
      else if (ddMag > 8)  { score += -4;  notes.push(`MLM drawdown ${dd.toFixed(1)}%: mild`); }
      else if (ddMag < 3)  { score += 3;   notes.push(`MLM at/near 52w highs`); }
    }

    // Daily move — noise floor ±2%. Half RDDT's, double a pure low-vol
    // compounder's: MLM carries real single-name event risk (it fell ~5% on
    // the Q2'26 print) without RDDT's baseline volatility.
    const chg = data.price?.change_pct;
    if (chg != null) {
      if (chg < -7)        { score += -18; notes.push(`MLM daily ${chg}%: capitulation/event-driven — check whether PRICING actually broke, not just volume`); }
      else if (chg < -5)   { score += -12; notes.push(`MLM daily ${chg}%: severe drop`); }
      else if (chg < -3.5) { score += -7;  notes.push(`MLM daily ${chg}%: sharp drop`); }
      else if (chg < -2)   { score += -3;  notes.push(`MLM daily ${chg}%: notable decline`); }
      else if (chg > 7)    { score += 14;  notes.push(`MLM daily +${chg}%: parabolic spike`); }
      else if (chg > 5)    { score += 9;   notes.push(`MLM daily +${chg}%: sharp rally`); }
      else if (chg > 3.5)  { score += 5;   notes.push(`MLM daily +${chg}%: strong rally`); }
      else if (chg > 2)    { score += 2;   notes.push(`MLM daily +${chg}%: notable rally`); }
      else                 { notes.push(`MLM daily ${chg}%: inside the ±2% noise band for this beta`); }
    }

    // ★ VMC TWIN DISLOCATION — the signature MLM tactical setup, scored on the
    // MA/V duopoly-twin pattern rather than folded into the cohort average.
    // MLM and VMC are the two dominant US aggregates franchises with materially
    // identical business models. They do not diverge for non-operating reasons.
    // Scored BEFORE the 3-name cohort so the twin read carries the weight.
    if (data.cohort_relative?.vmc_spread_30d_pp != null) {
      const vs = data.cohort_relative.vmc_spread_30d_pp;
      const active = data.cohort_relative.vmc_dislocation_active;
      if (active && vs < -15)      { score += -14; notes.push(`VMC twin dislocation: MLM lagging VMC by ${(-vs).toFixed(1)}pp/30d — strong buy setup (verify mix-adjusted pricing before sizing)`); }
      else if (active && vs < -10) { score += -10; notes.push(`VMC twin dislocation: MLM lagging VMC by ${(-vs).toFixed(1)}pp/30d — buy setup`); }
      else if (active)             { score += -6;  notes.push(`VMC twin dislocation: MLM lagging VMC by ${(-vs).toFixed(1)}pp/30d`); }
      else if (vs < -2)            { score += -2;  notes.push(`MLM mildly lagging VMC (${vs.toFixed(1)}pp/30d)`); }
      else if (vs > 8)             { score += 4;   notes.push(`MLM outperforming VMC by ${vs.toFixed(1)}pp/30d`); }
    }

    // Aggregates-cohort rotation vs VMC/CRH/EXP (weighted). Threshold −5pp —
    // MUST match fetch-market-data v4.17's peer_rotation_active boundary, or
    // the engine and the fetch layer disagree about when rotation is live.
    if (data.cohort_relative?.peer_rotation_pp != null) {
      const rp = data.cohort_relative.peer_rotation_pp;
      const active = data.cohort_relative.peer_rotation_active;
      if (active && rp < -12)      { score += -10; notes.push(`Aggregates rotation ACTIVE: MLM lagging cohort by ${(-rp).toFixed(1)}pp/30d — strong buy setup`); }
      else if (active && rp < -8)  { score += -7;  notes.push(`Aggregates rotation ACTIVE: MLM lagging cohort by ${(-rp).toFixed(1)}pp/30d — buy setup`); }
      else if (active)             { score += -4;  notes.push(`Aggregates rotation ACTIVE: MLM lagging cohort by ${(-rp).toFixed(1)}pp/30d`); }
      else if (rp < -2)            { score += -2;  notes.push(`MLM mildly lagging aggregates cohort (${rp.toFixed(1)}pp/30d)`); }
      else if (rp > 6)             { score += 3;   notes.push(`MLM outperforming aggregates cohort by ${rp.toFixed(1)}pp/30d`); }
    }

    // XLB vs SPY 30d — materials sector factor bid
    if (data.factor_flow?.xlb_vs_spy_30d_pp != null) {
      const x = data.factor_flow.xlb_vs_spy_30d_pp;
      if (x > 2)       { score += -3; notes.push(`XLB +${x.toFixed(1)}pp vs SPY (30d): strong materials bid`); }
      else if (x > 1)  { score += -1; notes.push(`XLB +${x.toFixed(1)}pp vs SPY (30d): materials bid active`); }
      else if (x < -2) { score += 3;  notes.push(`XLB ${x.toFixed(1)}pp vs SPY (30d): materials complex lagging — sector pressure`); }
      else if (x < -1) { score += 1;  }
    }

    // VIX overlay — modest. Beta 1.11 does not take RDDT-scale collateral
    // damage, so the amplitudes here are roughly half.
    if (vix != null && chg != null) {
      if (vix > 35 && chg < -3) {
        score += -6; notes.push(`VIX ${vix} + MLM ${chg}%: broad fear — dislocation, not information`);
      } else if (vix > 25 && chg < -2) {
        score += -3; notes.push(`VIX ${vix} + MLM ${chg}%: elevated fear pressure`);
      }
    }

    return { score: clamp(score), notes };
  }

  // ─── UBER TACTICAL (V8.5): BETA-1.26 BANDS + AV-SHOCK SCREEN + MARKETPLACE ROTATION ──
  if (isUBER) {
    // RSI 35/70 — beta 1.26 sits between MLM (1.11, 38/70) and RDDT (1.94,
    // 32/72). Borrowing either neighbour's ladder mis-calls this name.
    if (rsi != null) {
      if (rsi < 20)       { score += -55; notes.push(`RSI ${rsi}: UBER extreme oversold — rare washout`); }
      else if (rsi < 25)  { score += -44; notes.push(`RSI ${rsi}: UBER deeply oversold`); }
      else if (rsi < 30)  { score += -32; notes.push(`RSI ${rsi}: UBER oversold`); }
      else if (rsi < 33)  { score += -20; notes.push(`RSI ${rsi}: UBER meaningfully oversold`); }
      else if (rsi < 35)  { score += -12; notes.push(`RSI ${rsi}: UBER approaching oversold (beta-1.26 band)`); }
      else if (rsi <= 60) { score += 0;   notes.push(`RSI ${rsi}: UBER normal trending range`); }
      else if (rsi < 70)  { score += 5;   notes.push(`RSI ${rsi}: UBER healthy momentum`); }
      else if (rsi < 75)  { score += 15;  notes.push(`RSI ${rsi}: UBER overbought`); }
      else if (rsi < 80)  { score += 27;  notes.push(`RSI ${rsi}: UBER extended`); }
      else                { score += 40;  notes.push(`RSI ${rsi}: UBER extreme — trim bias`); }
    }

    // Drawdown ladder scaled to 50% (MLM 35%, RDDT 60%). AV headlines produce
    // genuine 30%+ drawdowns in this name while its operating prints still
    // beat, so the strong rung sits at 30%, not MLM's 25%.
    const dd = computeDrawdownFromHigh(data);
    if (dd != null) {
      const ddMag = Math.abs(dd);
      if (ddMag > 40)      { score += -30; notes.push(`UBER drawdown ${dd.toFixed(1)}%: extreme — max tactical conviction IF the Mobility canary holds`); }
      else if (ddMag > 30) { score += -24; notes.push(`UBER drawdown ${dd.toFixed(1)}%: deep — high-conviction setup`); }
      else if (ddMag > 25) { score += -16; notes.push(`UBER drawdown ${dd.toFixed(1)}%: meaningful`); }
      else if (ddMag > 18) { score += -10; notes.push(`UBER drawdown ${dd.toFixed(1)}%: setup territory`); }
      else if (ddMag > 10) { score += -4;  notes.push(`UBER drawdown ${dd.toFixed(1)}%: mild`); }
      else if (ddMag < 3)  { score += 3;   notes.push(`UBER at/near 52w highs`); }
    }

    // Daily move — noise floor ±2.5%.
    const chg = data.price?.change_pct;
    if (chg != null) {
      if (chg < -8)        { score += -18; notes.push(`UBER daily ${chg}%: capitulation/event-driven — check whether it is an AV-supply headline or an operating print`); }
      else if (chg < -6)   { score += -12; notes.push(`UBER daily ${chg}%: severe drop`); }
      else if (chg < -4)   { score += -7;  notes.push(`UBER daily ${chg}%: sharp drop`); }
      else if (chg < -2.5) { score += -3;  notes.push(`UBER daily ${chg}%: notable decline`); }
      else if (chg > 8)    { score += 14;  notes.push(`UBER daily +${chg}%: parabolic spike`); }
      else if (chg > 6)    { score += 9;   notes.push(`UBER daily +${chg}%: sharp rally`); }
      else if (chg > 4)    { score += 5;   notes.push(`UBER daily +${chg}%: strong rally`); }
      else if (chg > 2.5)  { score += 2;   notes.push(`UBER daily +${chg}%: notable rally`); }
      else                 { notes.push(`UBER daily ${chg}%: inside the ±2.5% noise band for this beta`); }
    }

    // ★ AV-HEADLINE SHOCK — the signature UBER tactical setup: a sharp down day
    // on a competitor's robotaxi news with no Uber operating print behind it.
    // fetch v4.19 only establishes the PRICE event; attribution is LLM work and
    // lands in fundamentals.av_headline_shock_active. Unattributed candidates
    // score lightly, and less again when SPY fell hard the same session (a
    // market-wide day is not an AV headline).
    const tx = data.tactical_extras;
    const confirmed = data.fundamentals?.av_headline_shock_active;
    if (tx?.av_shock_candidate_active === true) {
      const w = tx.worst_1d_return_5s_pct, d = tx.worst_1d_date, spy = tx.spy_same_day_return_pct;
      const spyStr = spy != null ? `, SPY ${spy}%` : "";
      if (confirmed === true)          { score += -12; notes.push(`AV-HEADLINE SHOCK CONFIRMED: ${w}% on ${d}${spyStr} — narrative shock with no operating print, the signature buy setup`); }
      else if (confirmed === false)    { score += 0;   notes.push(`Shock screen ${w}% on ${d}${spyStr}: attributed to something OTHER than an AV-supply headline — not the setup`); }
      else if (spy != null && spy <= -2.5) { score += -3; notes.push(`Shock candidate ${w}% on ${d}${spyStr}: market-wide session — likely not idiosyncratic; unattributed`); }
      else                             { score += -6;  notes.push(`Shock candidate ${w}% on ${d}${spyStr}: unattributed — scored lightly until an AV headline is confirmed`); }
    } else if (tx?.worst_1d_on_known_print === true) {
      notes.push(`Worst session in the last 5 (${tx.worst_1d_return_5s_pct}% on ${tx.worst_1d_date}) was an Uber print day — operating information, excluded from the shock screen`);
    }

    // Marketplace-cohort rotation vs DASH/LYFT/GRAB (weighted). Threshold −6pp —
    // MUST match fetch-market-data v4.19's peer_rotation_active boundary.
    if (data.cohort_relative?.peer_rotation_pp != null) {
      const rp = data.cohort_relative.peer_rotation_pp;
      const active = data.cohort_relative.peer_rotation_active;
      if (active && rp < -14)      { score += -10; notes.push(`Marketplace rotation ACTIVE: UBER lagging cohort by ${(-rp).toFixed(1)}pp/30d — strong buy setup absent an operating print`); }
      else if (active && rp < -10) { score += -7;  notes.push(`Marketplace rotation ACTIVE: UBER lagging cohort by ${(-rp).toFixed(1)}pp/30d — buy setup`); }
      else if (active)             { score += -4;  notes.push(`Marketplace rotation ACTIVE: UBER lagging cohort by ${(-rp).toFixed(1)}pp/30d`); }
      else if (rp < -2)            { score += -2;  notes.push(`UBER mildly lagging marketplace cohort (${rp.toFixed(1)}pp/30d)`); }
      else if (rp > 8)             { score += 3;   notes.push(`UBER outperforming marketplace cohort by ${rp.toFixed(1)}pp/30d`); }
    }
    // DASH spread — REPORTED, NOT SCORED. DASH already carries 50% of the cohort
    // average above; it is not a twin, so scoring it again would double-count.
    if (data.cohort_relative?.dash_spread_30d_pp != null) {
      const ds = data.cohort_relative.dash_spread_30d_pp;
      notes.push(`UBER vs DASH ${ds >= 0 ? "+" : ""}${ds.toFixed(1)}pp/30d (context — not scored; DASH is already 50% of the cohort read)`);
    }

    // XLY vs SPY 30d — consumer factor bid (GICS says Industrials; the tape says consumer)
    if (data.factor_flow?.xly_vs_spy_30d_pp != null) {
      const x = data.factor_flow.xly_vs_spy_30d_pp;
      if (x > 2)       { score += -3; notes.push(`XLY +${x.toFixed(1)}pp vs SPY (30d): strong consumer bid`); }
      else if (x > 1)  { score += -1; notes.push(`XLY +${x.toFixed(1)}pp vs SPY (30d): consumer bid active`); }
      else if (x < -2) { score += 3;  notes.push(`XLY ${x.toFixed(1)}pp vs SPY (30d): consumer complex lagging — sector pressure`); }
      else if (x < -1) { score += 1;  }
    }

    // VIX overlay — between MLM's and RDDT's amplitudes for beta 1.26.
    if (vix != null && chg != null) {
      if (vix > 35 && chg < -3) {
        score += -7; notes.push(`VIX ${vix} + UBER ${chg}%: broad fear — collateral damage, not information`);
      } else if (vix > 25 && chg < -2.5) {
        score += -3; notes.push(`VIX ${vix} + UBER ${chg}%: elevated fear pressure`);
      }
    }

    return { score: clamp(score), notes };
  }

  // ─── CVX TACTICAL (V8.6): REGIME-AWARE BANDS + XOM TWIN + AIR-POCKET SCREEN ──
  if (isCVX) {
    const reg = resolveCVXRegime(data);
    const windfall = reg.key === "dislocated" && reg.direction === "high";
    const regTag = reg.key === "anchored" || reg.direction === "none" ? reg.key.toUpperCase() : `${reg.key.toUpperCase()}-${reg.direction.toUpperCase()}`;

    // RSI 35/70. Five-year beta is 0.52 but 2026 volatility is the oil war's,
    // so the ladder sits with the compounders, not with ENB's flattened one.
    if (rsi != null) {
      if (rsi < 20)       { score += -50; notes.push(`RSI ${rsi}: CVX extreme oversold — rare washout`); }
      else if (rsi < 25)  { score += -40; notes.push(`RSI ${rsi}: CVX deeply oversold`); }
      else if (rsi < 30)  { score += -28; notes.push(`RSI ${rsi}: CVX oversold`); }
      else if (rsi < 35)  { score += -14; notes.push(`RSI ${rsi}: CVX approaching oversold`); }
      else if (rsi <= 60) { score += 0;   notes.push(`RSI ${rsi}: CVX normal range`); }
      else if (rsi < 70)  { score += 4;   notes.push(`RSI ${rsi}: CVX healthy momentum`); }
      else if (rsi < 75)  { score += 12;  notes.push(`RSI ${rsi}: CVX overbought`); }
      else if (rsi < 80)  { score += 22;  notes.push(`RSI ${rsi}: CVX extended`); }
      else                { score += 35;  notes.push(`RSI ${rsi}: CVX extreme — trim bias`); }
    }

    // Drawdown ladder (0–35% scale; setup >12%, strong >20%). ★ In a
    // DISLOCATED-HIGH regime a drawdown is the windfall premium unwinding and
    // scores ZERO — buying the 2026-04-01 air pocket bought the top of a −21.5%
    // unwind. Near highs in that regime is a mild trim lean.
    const dd = computeDrawdownFromHigh(data);
    if (dd != null) {
      const ddMag = Math.abs(dd);
      if (windfall) {
        if (ddMag < 3)  { score += 4; notes.push(`CVX at/near 52w highs (${dd.toFixed(1)}%) on windfall oil [${regTag}] — mild trim lean`); }
        else            { notes.push(`CVX drawdown ${dd.toFixed(1)}% [${regTag}]: premium unwinding, not oversold — scored ZERO`); }
      } else {
        if (ddMag > 30)      { score += -26; notes.push(`CVX drawdown ${dd.toFixed(1)}%: extreme — max tactical conviction IF the TCO canary holds`); }
        else if (ddMag > 20) { score += -20; notes.push(`CVX drawdown ${dd.toFixed(1)}%: deep — high-conviction setup`); }
        else if (ddMag > 15) { score += -12; notes.push(`CVX drawdown ${dd.toFixed(1)}%: meaningful`); }
        else if (ddMag > 12) { score += -8;  notes.push(`CVX drawdown ${dd.toFixed(1)}%: setup territory`); }
        else if (ddMag > 6)  { score += -3;  notes.push(`CVX drawdown ${dd.toFixed(1)}%: mild`); }
        else if (ddMag < 3)  { score += 2;   notes.push(`CVX at/near 52w highs`); }
      }
    }

    // Daily move — noise floor ±2%. Down days in a windfall regime are
    // information (the premium unwinding), so only the up side scores there.
    const chg = data.price?.change_pct;
    if (chg != null) {
      if (chg < -2 && windfall) {
        notes.push(`CVX daily ${chg}% [${regTag}]: windfall premium unwinding — information, not oversold; scored ZERO`);
      }
      else if (chg < -6)   { score += -12; notes.push(`CVX daily ${chg}%: severe drop — check for a Chevron-asset event (CPC, Leviathan, Partitioned Zone) before buying it`); }
      else if (chg < -4)   { score += -7;  notes.push(`CVX daily ${chg}%: sharp drop`); }
      else if (chg < -2)   { score += -3;  notes.push(`CVX daily ${chg}%: notable decline`); }
      else if (chg > 6)    { score += 9;   notes.push(`CVX daily +${chg}%: sharp spike`); }
      else if (chg > 4)    { score += 5;   notes.push(`CVX daily +${chg}%: strong rally`); }
      else if (chg > 2)    { score += 2;   notes.push(`CVX daily +${chg}%: notable rally`); }
      else                 { notes.push(`CVX daily ${chg}%: inside the ±2% noise band`); }
    }

    // ★ XOM TWIN DISLOCATION — the signature CVX tactical setup. Same commodity,
    // same calendar, same listing: the 30d spread is close to oil-neutral, so
    // it stays live in every regime. Threshold −4pp MUST match fetch v4.20's
    // twin_dislocation_active boundary.
    if (data.cohort_relative?.xom_spread_30d_pp != null) {
      const ts = data.cohort_relative.xom_spread_30d_pp;
      const active = data.cohort_relative.twin_dislocation_active === true;
      if (active && ts < -10)     { score += -10; notes.push(`XOM TWIN DISLOCATION: CVX lagging XOM by ${(-ts).toFixed(1)}pp/30d — strong buy setup absent a Chevron-specific event`); }
      else if (active && ts < -7) { score += -7;  notes.push(`XOM TWIN DISLOCATION: CVX lagging XOM by ${(-ts).toFixed(1)}pp/30d — buy setup`); }
      else if (active)            { score += -5;  notes.push(`XOM TWIN DISLOCATION: CVX lagging XOM by ${(-ts).toFixed(1)}pp/30d`); }
      else if (ts < -2)           { score += -2;  notes.push(`CVX mildly lagging XOM (${ts.toFixed(1)}pp/30d)`); }
      else if (ts > 6)            { score += 3;   notes.push(`CVX outrunning XOM by ${ts.toFixed(1)}pp/30d — twin stretched the other way`); }
    }

    // GEOPOLITICAL AIR-POCKET SCREEN (fetch v4.20). Price alone cannot classify
    // a headline, so only the unambiguous cases score: a sector-wide down
    // session (CVX within 2pp of XLE) is an oil/macro air pocket — zero in a
    // windfall regime, a light sympathy buy elsewhere. A Chevron-specific drop
    // (≥3pp worse than XLE) may be an asset event and is NOT bought blind. An
    // escalation spike in a windfall regime extends the windfall — mild trim.
    const tx = data.tactical_extras;
    if (tx?.air_pocket_candidate_active === true) {
      const mv = tx.largest_1d_move_5s_pct, d = tx.largest_1d_date, idio = tx.idiosyncratic_pp;
      const xleStr = tx.xle_same_day_return_pct != null ? `, XLE ${tx.xle_same_day_return_pct}%` : "";
      if (mv < 0) {
        if (idio != null && idio <= -3)          { notes.push(`Air pocket ${mv}% on ${d}${xleStr}: CHEVRON-SPECIFIC (${idio}pp vs XLE) — possible asset event (CPC/Leviathan/PZ); not bought blind`); }
        else if (windfall)                       { notes.push(`Air pocket ${mv}% on ${d}${xleStr}: sector-wide [${regTag}] — premium unwinding, scored ZERO`); }
        else if (idio != null && Math.abs(idio) < 2) { score += -4; notes.push(`Air pocket ${mv}% on ${d}${xleStr}: sector-wide sympathy — light buy`); }
        else                                     { score += -2; notes.push(`Air pocket ${mv}% on ${d}${xleStr}: unclassified — scored lightly`); }
      } else {
        if (windfall) { score += 3; notes.push(`Spike +${mv}% on ${d}${xleStr} [${regTag}]: extends the windfall — mild trim lean`); }
        else          { notes.push(`Spike +${mv}% on ${d}${xleStr}: noted`); }
      }
    } else if (tx?.largest_1d_on_known_print === true) {
      notes.push(`Largest session in the last 5 (${tx.largest_1d_move_5s_pct}% on ${tx.largest_1d_date}) was the Q3 print — operating information, excluded from the air-pocket screen`);
    }

    // Overextension in a windfall regime — the JSX rule: RSI >70 AND >10% over SMA50.
    const sma50 = data.technicals?.sma50, px = data.price?.current;
    if (windfall && rsi != null && rsi > 70 && sma50 && px) {
      const ext = ((px - sma50) / sma50) * 100;
      if (ext > 10) { score += 6; notes.push(`CVX ${ext.toFixed(1)}% over SMA50 with RSI ${rsi} on windfall oil — overextension trim lean`); }
    }

    // XLE vs SPY 30d — sector factor. In a windfall regime a strong energy bid
    // IS the windfall trade, not a tailwind.
    if (data.factor_flow?.xle_vs_spy_30d_pp != null) {
      const x = data.factor_flow.xle_vs_spy_30d_pp;
      if (x > 2 && windfall)  { notes.push(`XLE +${x.toFixed(1)}pp vs SPY (30d) [${regTag}]: the windfall trade itself — not scored as a tailwind`); }
      else if (x > 2)         { score += -2; notes.push(`XLE +${x.toFixed(1)}pp vs SPY (30d): energy bid active`); }
      else if (x < -2)        { score += 2;  notes.push(`XLE ${x.toFixed(1)}pp vs SPY (30d): energy complex lagging — sector pressure`); }
    }

    // VIX overlay — broad fear as collateral damage, outside the windfall regime.
    if (vix != null && chg != null && !windfall) {
      if (vix > 35 && chg < -3)        { score += -6; notes.push(`VIX ${vix} + CVX ${chg}%: broad fear — collateral damage, not information`); }
      else if (vix > 25 && chg < -2)   { score += -3; notes.push(`VIX ${vix} + CVX ${chg}%: elevated fear pressure`); }
    }

    return { score: clamp(score), notes };
  }

  // ─── NVDA TACTICAL (V8.7): COVERAGE-AWARE BANDS + SMH FACTOR DISLOCATION + AIR-POCKET SCREEN ──
  if (isNVDA) {
    const reg = resolveNVDARegime(data);
    const cov = computeNVDACoverage(data);
    // "Funding anxiety" state: the regime says expansion but the customers'
    // coverage is below 1.0 or cannot be established. Drawdowns and down days
    // in this state are the digestion mechanism being priced — scored at half
    // amplitude, not zero (unlike CVX's windfall unwind, nine of twelve ≥20%
    // NVDA dips since 2010 were higher a year on).
    const covOk = cov.ratio != null && !cov.partial && cov.ratio >= NVDA_COVERAGE_STRETCHED;
    const anxiety = reg.key === "expansion" && !covOk;
    const covTag = cov.ratio == null ? "coverage ?" : `coverage ${cov.ratio}x${cov.partial ? " (partial)" : ""}`;
    const regTag = `${reg.key.toUpperCase()}${reg.growthPct != null ? ` ${reg.growthPct >= 0 ? "+" : ""}${reg.growthPct}%` : ""}, ${covTag}`;
    const damp = v => Math.round(v / 2);

    // RSI 35/70. Beta ~2.1 — bands between UBER's (1.26) and RDDT's (1.94),
    // amplitudes with the compounders.
    if (rsi != null) {
      if (rsi < 20)       { score += -50; notes.push(`RSI ${rsi}: NVDA extreme oversold — rare washout`); }
      else if (rsi < 25)  { score += -40; notes.push(`RSI ${rsi}: NVDA deeply oversold`); }
      else if (rsi < 30)  { score += -28; notes.push(`RSI ${rsi}: NVDA oversold`); }
      else if (rsi < 35)  { score += -14; notes.push(`RSI ${rsi}: NVDA approaching oversold`); }
      else if (rsi <= 60) { score += 0;   notes.push(`RSI ${rsi}: NVDA normal range`); }
      else if (rsi < 70)  { score += 4;   notes.push(`RSI ${rsi}: NVDA healthy momentum`); }
      else if (rsi < 75)  { score += 12;  notes.push(`RSI ${rsi}: NVDA overbought`); }
      else if (rsi < 80)  { score += 22;  notes.push(`RSI ${rsi}: NVDA extended`); }
      else                { score += 35;  notes.push(`RSI ${rsi}: NVDA extreme — trim bias`); }
    }

    // Drawdown ladder (0–40% scale; setup >15%, strong >25%). ★ Half amplitude
    // in the funding-anxiety state; near highs in that state is a mild trim lean.
    const dd = computeDrawdownFromHigh(data);
    if (dd != null) {
      const ddMag = Math.abs(dd);
      let v = 0, label = "";
      if (ddMag > 35)      { v = -26; label = "extreme — max tactical conviction IF both canaries hold"; }
      else if (ddMag > 25) { v = -20; label = "deep — high-conviction setup"; }
      else if (ddMag > 20) { v = -14; label = "meaningful"; }
      else if (ddMag > 15) { v = -9;  label = "setup territory"; }
      else if (ddMag > 8)  { v = -3;  label = "mild"; }
      if (v !== 0) {
        if (anxiety) { score += damp(v); notes.push(`NVDA drawdown ${dd.toFixed(1)}% [${regTag}]: ${label} — funding anxiety being priced, scored at HALF amplitude (${damp(v)})`); }
        else         { score += v;       notes.push(`NVDA drawdown ${dd.toFixed(1)}%: ${label}`); }
      } else if (ddMag < 3) {
        if (anxiety) { score += 4; notes.push(`NVDA at/near 52w highs (${dd.toFixed(1)}%) with the customers' coverage below 1.0 or unknown [${regTag}] — mild trim lean`); }
        else         { score += 2; notes.push(`NVDA at/near 52w highs`); }
      }
    }

    // Daily move — noise floor ±2.5%. Down days in the anxiety state are half-scored.
    const chg = data.price?.change_pct;
    if (chg != null) {
      let v = 0, label = "";
      if (chg < -8)        { v = -12; label = "severe drop — check for an NVDA-specific event (DOJ, export enforcement, a lost socket) before buying it"; }
      else if (chg < -5)   { v = -7;  label = "sharp drop"; }
      else if (chg < -2.5) { v = -3;  label = "notable decline"; }
      else if (chg > 8)    { v = 9;   label = "sharp spike"; }
      else if (chg > 5)    { v = 5;   label = "strong rally"; }
      else if (chg > 2.5)  { v = 2;   label = "notable rally"; }
      if (v < 0 && anxiety) { score += damp(v); notes.push(`NVDA daily ${chg}% [${regTag}]: ${label} — half amplitude (${damp(v)})`); }
      else if (v !== 0)     { score += v; notes.push(`NVDA daily ${chg >= 0 ? "+" : ""}${chg}%: ${label}`); }
      else                  { notes.push(`NVDA daily ${chg}%: inside the ±2.5% noise band`); }
    }

    // ★ AI-TRADE DISLOCATION — the signature NVDA tactical setup. SMH is the
    // factor (NVDA is its largest weight), so the 30d spread is "NVDA vs the rest
    // of the AI trade" and stays live in every regime. Threshold −5pp MUST match
    // fetch v4.21's ai_trade_dislocation_active boundary.
    if (data.cohort_relative?.smh_spread_30d_pp != null) {
      const fs = data.cohort_relative.smh_spread_30d_pp;
      const active = data.cohort_relative.ai_trade_dislocation_active === true;
      if (active && fs < -12)     { score += -10; notes.push(`AI-TRADE DISLOCATION: NVDA lagging SMH by ${(-fs).toFixed(1)}pp/30d — strong buy setup absent an NVDA-specific event`); }
      else if (active && fs < -8) { score += -7;  notes.push(`AI-TRADE DISLOCATION: NVDA lagging SMH by ${(-fs).toFixed(1)}pp/30d — buy setup`); }
      else if (active)            { score += -5;  notes.push(`AI-TRADE DISLOCATION: NVDA lagging SMH by ${(-fs).toFixed(1)}pp/30d`); }
      else if (fs < -2)           { score += -2;  notes.push(`NVDA mildly lagging SMH (${fs.toFixed(1)}pp/30d)`); }
      else if (fs > 8)            { score += 3;   notes.push(`NVDA outrunning SMH by ${fs.toFixed(1)}pp/30d — leading its own factor, stretched`); }
    }

    // AI-CAPEX AIR-POCKET SCREEN (fetch v4.21). Price alone cannot classify a
    // headline (guide_cut / funding_anxiety / nvda_specific / macro_rates), so
    // only the unambiguous cases score: a sector-wide down session (NVDA within
    // 2pp of SMH) is a light buy when coverage is ≥ 1.0 and INFORMATION when it
    // is not — a drop on the hyperscalers' negative FCF with coverage below 1.0
    // is the digestion mechanism, not oversold. An NVDA-specific drop (≥3pp
    // worse than SMH) is NOT bought blind. An up spike in the anxiety state is
    // a mild trim lean.
    const tx = data.tactical_extras;
    if (tx?.air_pocket_candidate_active === true) {
      const mv = tx.largest_1d_move_5s_pct, d = tx.largest_1d_date, idio = tx.idiosyncratic_pp;
      const smhStr = tx.smh_same_day_return_pct != null ? `, SMH ${tx.smh_same_day_return_pct}%` : "";
      if (mv < 0) {
        if (idio != null && idio <= -3)              { notes.push(`Air pocket ${mv}% on ${d}${smhStr}: NVDA-SPECIFIC (${idio}pp vs SMH) — possible DOJ / export / socket event; not bought blind`); }
        else if (anxiety)                            { notes.push(`Air pocket ${mv}% on ${d}${smhStr}: sector-wide [${regTag}] — funding anxiety priced across the trade; information, scored ZERO`); }
        else if (idio != null && Math.abs(idio) < 2) { score += -4; notes.push(`Air pocket ${mv}% on ${d}${smhStr}: sector-wide sympathy with coverage intact — light buy`); }
        else                                         { score += -2; notes.push(`Air pocket ${mv}% on ${d}${smhStr}: unclassified — scored lightly`); }
      } else {
        if (anxiety) { score += 2; notes.push(`Spike +${mv}% on ${d}${smhStr} [${regTag}]: rally on debt-funded capex — mild trim lean`); }
        else         { notes.push(`Spike +${mv}% on ${d}${smhStr}: noted`); }
      }
    } else if (tx?.largest_1d_on_known_print === true) {
      notes.push(`Largest session in the last 5 (${tx.largest_1d_move_5s_pct}% on ${tx.largest_1d_date}) was the post-print reaction day — operating information, excluded from the air-pocket screen`);
    }

    // Overextension in expansion — the JSX rule: RSI >70 AND >12% over SMA50.
    const sma50 = data.technicals?.sma50, px = data.price?.current;
    if (reg.key === "expansion" && rsi != null && rsi > 70 && sma50 && px) {
      const ext = ((px - sma50) / sma50) * 100;
      if (ext > 12) { score += 6; notes.push(`NVDA ${ext.toFixed(1)}% over SMA50 with RSI ${rsi} in expansion — overextension trim lean`); }
    }

    // SMH vs SPY 30d — the AI/semis factor. In expansion a strong bid IS the
    // AI trade itself, not a tailwind; its absence is rotation out of the trade.
    if (data.factor_flow?.smh_vs_spy_30d_pp != null) {
      const x = data.factor_flow.smh_vs_spy_30d_pp;
      if (x > 3 && reg.key === "expansion") { notes.push(`SMH +${x.toFixed(1)}pp vs SPY (30d) [${reg.key.toUpperCase()}]: the AI trade itself — not scored as a tailwind`); }
      else if (x > 3)                       { score += -2; notes.push(`SMH +${x.toFixed(1)}pp vs SPY (30d): AI bid active`); }
      else if (x < -3)                      { score += 2;  notes.push(`SMH ${x.toFixed(1)}pp vs SPY (30d): rotation out of the AI trade — factor pressure`); }
    }

    // VIX overlay — broad fear is collateral damage only when the customers can
    // still fund the cycle; otherwise the fear may be about exactly that.
    if (vix != null && chg != null) {
      if (covOk) {
        if (vix > 35 && chg < -3)      { score += -6; notes.push(`VIX ${vix} + NVDA ${chg}% with coverage ≥ 1.0: broad fear — collateral damage, not information`); }
        else if (vix > 25 && chg < -2) { score += -3; notes.push(`VIX ${vix} + NVDA ${chg}%: elevated fear pressure`); }
      } else if (vix > 25 && chg < -2) {
        notes.push(`VIX ${vix} + NVDA ${chg}% [${covTag}]: fear may be about the capex cycle itself — not bought on VIX alone`);
      }
    }

    // Earnings window — the LLM half halves tactical conviction inside ±10 days
    // (every holding's convention); the engine notes it. NVDA also gaps on its
    // customers' prints, which the LLM tracks as a secondary window.
    const er = data.cycle_regime && typeof data.cycle_regime === "object" ? data.cycle_regime : null;
    if (er?.earnings_window_active === true) {
      notes.push(`EARNINGS WINDOW ACTIVE (${er.next_print_date ?? "next print"} in ${er.days_to_earnings ?? "?"}d, after the close) — binary event; LLM half-sizes tactical conviction`);
    }

    return { score: clamp(score), notes };
  }

  // ─── JPM TACTICAL (V8.8): BETA-1.0 BANDS + PEER-MEDIAN DISLOCATION + CLASSIFIED HEADLINE MOVES ──
  if (isJPM) {
    const reg = resolveJPMRegime(data, macro);
    const regTag = jpmRegimeTag(reg);
    const card = jpmCardCanary(data), buf = jpmBufferCanary(data);
    const canaryBroken = card.state === "broken" || buf.state === "broken";

    // RSI 35/70. Beta ~1.03 — the compounders' amplitudes on CVX's bands.
    if (rsi != null) {
      if (rsi < 20)       { score += -50; notes.push(`RSI ${rsi}: JPM extreme oversold — rare washout`); }
      else if (rsi < 25)  { score += -40; notes.push(`RSI ${rsi}: JPM deeply oversold`); }
      else if (rsi < 30)  { score += -28; notes.push(`RSI ${rsi}: JPM oversold`); }
      else if (rsi < 35)  { score += -14; notes.push(`RSI ${rsi}: JPM approaching oversold`); }
      else if (rsi <= 60) { score += 0;   notes.push(`RSI ${rsi}: JPM normal range`); }
      else if (rsi < 70)  { score += 4;   notes.push(`RSI ${rsi}: JPM healthy momentum`); }
      else if (rsi < 75)  { score += 12;  notes.push(`RSI ${rsi}: JPM overbought`); }
      else if (rsi < 80)  { score += 22;  notes.push(`RSI ${rsi}: JPM extended`); }
      else                { score += 35;  notes.push(`RSI ${rsi}: JPM extreme — trim bias`); }
    }

    // Drawdown ladder (setup >12%, strong >20%). A sector-wide drawdown is BETA:
    // it scores, at a compounder's amplitude, but it is not the signature setup —
    // the dislocation below is.
    const dd = computeDrawdownFromHigh(data);
    if (dd != null) {
      const ddMag = Math.abs(dd);
      if (ddMag > 30)      { score += -24; notes.push(`JPM drawdown ${dd.toFixed(1)}%: extreme — 2020 / 2022 territory; max tactical conviction IF both canaries hold`); }
      else if (ddMag > 20) { score += -18; notes.push(`JPM drawdown ${dd.toFixed(1)}%: deep — high-conviction setup`); }
      else if (ddMag > 12) { score += -10; notes.push(`JPM drawdown ${dd.toFixed(1)}%: setup territory`); }
      else if (ddMag > 6)  { score += -3;  notes.push(`JPM drawdown ${dd.toFixed(1)}%: mild`); }
      else if (ddMag < 3)  { score += 2;   notes.push(`JPM at/near 52w highs`); }
    }

    // Daily move — noise floor ±1.5%. ★ A session of −3% or worse is a HEADLINE
    // MOVE and is scored by CLASS (LLM-sourced; null in the engine's fetch-only
    // data): sector_macro is a buy setup with both canaries unbroken; guidance
    // is information; credit_event and cyber_legal are assessed, never bought
    // on sight; sell_side_name (★ Guardrail G) means the story was a JPMorgan
    // research call, fund or conference — not about JPM the stock — so the move
    // is unexplained by it. Unclassified scores lightly.
    const chg = data.price?.change_pct;
    const klass = data.fundamentals?.headline_class ?? data.tactical?.headline_class ?? null;
    if (chg != null) {
      if (chg <= -3) {
        const sev = chg < -6 ? " (severe)" : "";
        if (klass === "sector_macro" && !canaryBroken) { const v = chg < -6 ? -8 : -5; score += v; notes.push(`JPM daily ${chg}%${sev}: HEADLINE MOVE classed SECTOR / MACRO with the canaries unbroken — buy setup (${v})`); }
        else if (klass === "sector_macro")             { notes.push(`JPM daily ${chg}%${sev}: sector / macro move, but a canary is BROKEN — the franchise is the question; scored ZERO`); }
        else if (klass === "guidance")                 { notes.push(`JPM daily ${chg}%${sev}: HEADLINE MOVE classed GUIDANCE (an NII or expense guide changed) — information, not oversold; scored ZERO`); }
        else if (klass === "credit_event" || klass === "cyber_legal") { notes.push(`JPM daily ${chg}%${sev}: HEADLINE MOVE classed ${klass.toUpperCase()} — assess the exposure; never bought on sight. Scored ZERO`); }
        else                                           { score += -2; notes.push(`JPM daily ${chg}%${sev}: headline-size move${klass === "sell_side_name" ? " — the only headline found was a JPMorgan RESEARCH / fund story, which is not about JPM (Guardrail G)" : ", unclassified"} — scored lightly (−2)`); }
      }
      else if (chg < -1.5) { score += -2; notes.push(`JPM daily ${chg}%: notable decline`); }
      else if (chg > 6)    { score += 7;  notes.push(`JPM daily +${chg}%: sharp spike`); }
      else if (chg > 3)    { score += 4;  notes.push(`JPM daily +${chg}%: strong rally`); }
      else if (chg > 1.5)  { score += 1;  notes.push(`JPM daily +${chg}%: notable rally`); }
      else                 { notes.push(`JPM daily ${chg}%: inside the ±1.5% noise band`); }
    }

    // ★ PEER-MEDIAN DISLOCATION — the signature JPM tactical setup. There is no
    // twin: the benchmark is the MEDIAN of BAC / WFC / C / GS / MS, and because
    // JPM's spread to it DRIFTS positive, the read is the spread less its own
    // trailing mean, in trailing SDs. Thresholds −1.5 / −2.0 MUST match fetch
    // v4.22's peer_dislocation_active / _strong boundaries.
    const pd = resolveJPMPeerDislocation(data);
    if (pd.spreadPp == null) {
      if (data.cohort_relative || data.tactical) notes.push(`Peer-median spread unavailable (${pd.peersUsed}/5 peers — need ${JPM_PEER_MIN_COUNT}): no dislocation read`);
    } else if (pd.basis === "z_score") {
      const s = `JPM ${pd.spreadPp >= 0 ? "+" : ""}${pd.spreadPp}pp vs the ${pd.peersUsed}-peer median (30d), ${pd.adjSpreadPp >= 0 ? "+" : ""}${pd.adjSpreadPp}pp against its own trend = z ${pd.z}`;
      if (pd.strong)        { score += -12; notes.push(`PEER-MEDIAN DISLOCATION (STRONG): ${s} — high-conviction setup absent a JPM-specific event`); }
      else if (pd.active)   { score += -8;  notes.push(`PEER-MEDIAN DISLOCATION: ${s} — buy setup absent a JPM-specific event`); }
      else if (pd.z <= -1)  { score += -2;  notes.push(`${s}: mildly below its own trend`); }
      else if (pd.z >= 2)   { score += 4;   notes.push(`${s}: outrunning its own trend — stretched`); }
      else                  { notes.push(`${s}: no dislocation — a sector move with JPM in line is beta, not a setup`); }
    } else if (pd.basis === "drift_adjusted_fallback") {
      const s = `JPM ${pd.spreadPp >= 0 ? "+" : ""}${pd.spreadPp}pp vs the ${pd.peersUsed}-peer median (30d), drift-adjusted ${pd.adjSpreadPp >= 0 ? "+" : ""}${pd.adjSpreadPp}pp (no trailing SD — drift from one-twelfth of the 1y spread)`;
      if (pd.active) { score += -4; notes.push(`PEER-MEDIAN DISLOCATION (INDICATIVE): ${s} — half weight`); }
      else           { notes.push(`${s}: no dislocation (indicative read)`); }
    } else {
      notes.push(`JPM ${pd.spreadPp >= 0 ? "+" : ""}${pd.spreadPp}pp vs the ${pd.peersUsed}-peer median (30d): no trailing drift available — the raw spread is NOT scored (it drifts positive by construction)`);
    }

    // KBWB vs SPY 30d — the bank factor.
    const kb = data.factor_flow?.kbwb_vs_spy_30d_pp ?? data.tactical?.kbwb_vs_spy_30d_pp ?? null;
    if (kb != null) {
      if (kb > JPM_BANK_FACTOR_PP)       { score += -2; notes.push(`KBWB +${kb.toFixed(1)}pp vs SPY (30d): bank bid active`); }
      else if (kb < -JPM_BANK_FACTOR_PP) { score += 2;  notes.push(`KBWB ${kb.toFixed(1)}pp vs SPY (30d): rotation out of banks — factor pressure`); }
    }

    // VIX overlay — in broad fear JPM is the flight-to-quality bank, provided
    // neither canary is broken.
    if (vix != null && chg != null) {
      if (canaryBroken && vix > 25 && chg < -2) { notes.push(`VIX ${vix} + JPM ${chg}% with a canary BROKEN: not bought on VIX alone`); }
      else if (vix > 35 && chg < -3)            { score += -6; notes.push(`VIX ${vix} + JPM ${chg}%: broad fear — collateral damage on the fortress balance sheet`); }
      else if (vix > 25 && chg < -2)            { score += -3; notes.push(`VIX ${vix} + JPM ${chg}%: elevated fear pressure`); }
    }

    if (reg.key === "stress") notes.push(`Credit regime ${regTag}: tactical carries 15% — the strategic layer and its return gate decide`);
    else if (reg.key === "base") notes.push(`Credit regime driver missing — base triple`);

    // Earnings window — the LLM half halves tactical conviction inside 10 days
    // (every holding's convention); the engine notes it when the flag is present.
    const ew = data.fundamentals?.earnings_window_active ?? data.tactical?.earnings_window_active ?? null;
    if (ew === true) notes.push(`EARNINGS WINDOW ACTIVE — binary event; LLM half-sizes tactical conviction (peer prints land the same week)`);

    return { score: clamp(score), notes };
  }

  // ─── GENERIC TACTICAL (fallback — currently no consumers as all archetypes have dedicated paths) ──
  if (rsi != null) {
    if (rsi < 20)      { score += -60; notes.push(`RSI ${rsi}: severely oversold`); }
    else if (rsi < 25) { score += -45; notes.push(`RSI ${rsi}: deeply oversold`); }
    else if (rsi < 30) { score += -35; notes.push(`RSI ${rsi}: oversold`); }
    else if (rsi < 35) { score += -20; notes.push(`RSI ${rsi}: mildly oversold`); }
    else if (rsi < 40) { score += -10; notes.push(`RSI ${rsi}: approaching oversold`); }
    else if (rsi <= 60) { score += 0;  notes.push(`RSI ${rsi}: neutral`); }
    else if (rsi < 65) { score += 10;  notes.push(`RSI ${rsi}: approaching overbought`); }
    else if (rsi < 70) { score += 20;  notes.push(`RSI ${rsi}: mildly overbought`); }
    else if (rsi < 75) { score += 35;  notes.push(`RSI ${rsi}: overbought`); }
    else if (rsi < 80) { score += 45;  notes.push(`RSI ${rsi}: deeply overbought`); }
    else               { score += 60;  notes.push(`RSI ${rsi}: severely overbought`); }
  }

  const chg = data.price?.change_pct;
  if (chg != null) {
    if (chg < -5)      { score += -15; notes.push(`Daily ${chg}%: sharp decline`); }
    else if (chg < -3) { score += -8;  notes.push(`Daily ${chg}%: notable decline`); }
    else if (chg > 5)  { score += 15;  notes.push(`Daily +${chg}%: sharp rally`); }
    else if (chg > 3)  { score += 8;   notes.push(`Daily +${chg}%: notable rally`); }
  }

  return { score: clamp(score), notes };
}

// ─── POSITIONAL LAYER (intermediate trend) ──────────────────────────────────
export function scorePositional(data, macro) {
  let score = 0;
  const notes = [];

  const archetype = data._archetype || "";
  const isIBIT = archetype === "momentum_store_of_value";
  const isASML = archetype === "secular_growth_monopoly";
  const isENB = archetype === "dividend_compounder";                        // (RETAINED — dead code since V8.6, historical re-scoring)
  const isAMKBY = archetype === "cyclical_trade_bellwether";
  const isETHA = archetype === "high_beta_crypto";
  const isKOF = archetype === "em_dividend_growth";
  const isGLNCY = archetype === "diversified_commodity_trader";
  const isPBRA = archetype === "em_state_oil_dividend";                     // (RETAINED — dead code since V8.5, historical re-scoring)
  const isLIN = archetype === "oligopoly_quality_compounder";
  const isMSFT = archetype === "ai_infra_quality_compounder";
  const isLHX = archetype === "defense_prime_backlog_compounder";
  const isTMO = archetype === "life_sciences_quality_compounder";
  const isNOW = archetype === "ai_workflow_quality_compounder";            // ← V7.6 (RETAINED — dead code since V8.8, historical re-scoring)
  const isMA = archetype === "payments_network_quality_compounder";        // ← V8.2
  const isISRG = archetype === "surgical_robotics_moat_compounder";        // ← V8.2
  const isRDDT = archetype === "hypergrowth_platform_monetizer";           // ← V8.3 (RETAINED — dead code, historical re-scoring)
  const isMLM = archetype === "reserve_moat_infrastructure_compounder";     // ← V8.4
  const isUBER = archetype === "marketplace_demand_aggregator";             // ← V8.5
  const isCVX = archetype === "integrated_major_capital_returner";          // ← V8.6
  const isNVDA = archetype === "ai_compute_platform_cycle_leader";          // ← V8.7
  const isJPM = archetype === "fortress_franchise_capital_compounder";      // ← V8.8

  const ma = data.technicals?.ma_signal;
  if (ma) {
    if (isIBIT) {
      const m = { "above_both_golden": 0, "above_both": 0, "above_50_below_200": -5, "above_200_below_50": -8, "below_both": -20, "below_both_death": -30 };
      if (m[ma] != null) { score += m[ma]; notes.push(`IBIT MA: ${ma} (${m[ma] !== 0 ? (m[ma] > 0 ? "+" : "") + m[ma] : "bull regime — neutral"})`); }
    } else if (isASML) {
      const m = { "above_both_golden": 0, "above_both": 0, "above_50_below_200": -10, "above_200_below_50": -5, "below_both": -25, "below_both_death": -40 };
      if (m[ma] != null) { score += m[ma]; notes.push(`ASML MA: ${ma} (${m[ma] !== 0 ? (m[ma] > 0 ? "+" : "") + m[ma] : "normal compounder trend"})`); }
    } else if (isENB) {
      const m = { "above_both_golden": 0, "above_both": 0, "above_50_below_200": -8, "above_200_below_50": -3, "below_both": -20, "below_both_death": -30 };
      if (m[ma] != null) { score += m[ma]; notes.push(`ENB MA: ${ma} (${m[ma] !== 0 ? (m[ma] > 0 ? "+" : "") + m[ma] : "normal yield compounder trend"})`); }
    } else if (isAMKBY) {
      const m = { "above_both_golden": 8, "above_both": 5, "above_50_below_200": -5, "above_200_below_50": 3, "below_both": -12, "below_both_death": -18 };
      if (m[ma] != null) { score += m[ma]; notes.push(`AMKBY MA: ${ma} (${m[ma] > 0 ? "+" : ""}${m[ma]})`); }
    } else if (isETHA) {
      const m = { "above_both_golden": 0, "above_both": 0, "above_50_below_200": -5, "above_200_below_50": -8, "below_both": -18, "below_both_death": -28 };
      if (m[ma] != null) { score += m[ma]; notes.push(`ETHA MA: ${ma} (${m[ma] !== 0 ? (m[ma] > 0 ? "+" : "") + m[ma] : "bull regime — neutral"})`); }
    } else if (isKOF) {
      const m = { "above_both_golden": 3, "above_both": 0, "above_50_below_200": -5, "above_200_below_50": 3, "below_both": -15, "below_both_death": -22 };
      if (m[ma] != null) { score += m[ma]; notes.push(`KOF MA: ${ma} (${m[ma] !== 0 ? (m[ma] > 0 ? "+" : "") + m[ma] : "normal"})`); }
    } else if (isGLNCY) {
      const m = { "above_both_golden": 8, "above_both": 5, "above_50_below_200": -5, "above_200_below_50": 3, "below_both": -12, "below_both_death": -20 };
      if (m[ma] != null) { score += m[ma]; notes.push(`GLNCY MA: ${ma} (${m[ma] > 0 ? "+" : ""}${m[ma]})`); }
    } else if (isPBRA) {
      const m = { "above_both_golden": 8, "above_both": 5, "above_50_below_200": -5, "above_200_below_50": 3, "below_both": -12, "below_both_death": -20 };
      if (m[ma] != null) { score += m[ma]; notes.push(`PBR.A MA: ${ma} (${m[ma] > 0 ? "+" : ""}${m[ma]})`); }
    } else if (isLIN) {
      const m = { "above_both_golden": 0, "above_both": 0, "above_50_below_200": -10, "above_200_below_50": -5, "below_both": -25, "below_both_death": -40 };
      if (m[ma] != null) { score += m[ma]; notes.push(`LIN MA: ${ma} (${m[ma] !== 0 ? (m[ma] > 0 ? "+" : "") + m[ma] : "normal compounder trend"})`); }
    } else if (isMSFT) {
      const m = { "above_both_golden": 0, "above_both": 0, "above_50_below_200": -10, "above_200_below_50": -5, "below_both": -25, "below_both_death": -40 };
      if (m[ma] != null) { score += m[ma]; notes.push(`MSFT MA: ${ma} (${m[ma] !== 0 ? (m[ma] > 0 ? "+" : "") + m[ma] : "normal compounder trend"})`); }
    } else if (isLHX) {
      const m = { "above_both_golden": 0, "above_both": 0, "above_50_below_200": -10, "above_200_below_50": -5, "below_both": -25, "below_both_death": -40 };
      if (m[ma] != null) { score += m[ma]; notes.push(`LHX MA: ${ma} (${m[ma] !== 0 ? (m[ma] > 0 ? "+" : "") + m[ma] : "normal compounder trend"})`); }
    } else if (isTMO) {
      const m = { "above_both_golden": 0, "above_both": 0, "above_50_below_200": -10, "above_200_below_50": -5, "below_both": -25, "below_both_death": -40 };
      if (m[ma] != null) { score += m[ma]; notes.push(`TMO MA: ${ma} (${m[ma] !== 0 ? (m[ma] > 0 ? "+" : "") + m[ma] : "normal compounder trend"})`); }
    } else if (isNOW) {
      const m = { "above_both_golden": 0, "above_both": 0, "above_50_below_200": -10, "above_200_below_50": -5, "below_both": -25, "below_both_death": -40 };
      if (m[ma] != null) { score += m[ma]; notes.push(`NOW MA: ${ma} (${m[ma] !== 0 ? (m[ma] > 0 ? "+" : "") + m[ma] : "normal compounder trend"})`); }
    } else if (isMA) {
      const m = { "above_both_golden": 0, "above_both": 0, "above_50_below_200": -10, "above_200_below_50": -5, "below_both": -25, "below_both_death": -40 };
      if (m[ma] != null) { score += m[ma]; notes.push(`Mastercard trend: ${ma} (${m[ma] !== 0 ? (m[ma] > 0 ? "+" : "") + m[ma] : "normal compounder trend"})`); }
    } else if (isISRG) {
      const m = { "above_both_golden": 0, "above_both": 0, "above_50_below_200": -10, "above_200_below_50": -5, "below_both": -25, "below_both_death": -40 };
      if (m[ma] != null) { score += m[ma]; notes.push(`ISRG MA: ${ma} (${m[ma] !== 0 ? (m[ma] > 0 ? "+" : "") + m[ma] : "normal compounder trend"})`); }
    } else if (isRDDT) {
      // Dampened vs the compounder map: for RDDT, below-both may be the market
      // correctly pricing a live structural falsifier (referral decay), not a
      // fear cycle on a proven annuity. Buy the trend break less aggressively.
      const m = { "above_both_golden": 0, "above_both": 0, "above_50_below_200": -7, "above_200_below_50": -4, "below_both": -18, "below_both_death": -28 };
      if (m[ma] != null) { score += m[ma]; notes.push(`RDDT MA: ${ma} (${m[ma] !== 0 ? (m[ma] > 0 ? "+" : "") + m[ma] : "normal trend"})`); }
    } else if (isMLM) {
      // Full compounder map. Unlike RDDT there is no live structural falsifier
      // that a trend break might be correctly pricing — a quarry's reserve base
      // does not decay because the stock fell below its 200DMA. Trend weakness
      // in a local monopoly is a fear cycle, so buy it at compounder amplitude.
      const m = { "above_both_golden": 0, "above_both": 0, "above_50_below_200": -10, "above_200_below_50": -5, "below_both": -25, "below_both_death": -40 };
      if (m[ma] != null) { score += m[ma]; notes.push(`MLM MA: ${ma} (${m[ma] !== 0 ? (m[ma] > 0 ? "+" : "") + m[ma] : "normal compounder trend"})`); }
    } else if (isUBER) {
      // RDDT's dampened map, not MLM's full compounder map. A quarry's reserve
      // base does not decay when the stock breaks its 200DMA; Uber's Mobility
      // economics CAN, if the trend break is the market pricing AV supply
      // routing around the network. Buy the break, but at reduced amplitude —
      // the Mobility canary in the fundamentals block is the arbiter.
      const m = { "above_both_golden": 0, "above_both": 0, "above_50_below_200": -7, "above_200_below_50": -4, "below_both": -18, "below_both_death": -28 };
      if (m[ma] != null) { score += m[ma]; notes.push(`UBER MA: ${ma} (${m[ma] !== 0 ? (m[ma] > 0 ? "+" : "") + m[ma] : "normal trend"})`); }
    } else if (isCVX) {
      // Dampened map. A trend break in an oil major usually IS the commodity
      // moving, not a fear cycle on a compounder — and above-both on windfall
      // oil is not strength the franchise earned. Buy the break at reduced
      // amplitude; the TCO canary and the normalization decide conviction.
      const m = { "above_both_golden": 0, "above_both": 0, "above_50_below_200": -6, "above_200_below_50": -3, "below_both": -15, "below_both_death": -22 };
      if (m[ma] != null) { score += m[ma]; notes.push(`CVX MA: ${ma} (${m[ma] !== 0 ? (m[ma] > 0 ? "+" : "") + m[ma] : "normal trend"})`); }
    } else if (isNVDA) {
      // RDDT/UBER's dampened map, not the compounders' full one. A trend break
      // here may be the market correctly pricing DIGESTION — a live structural
      // falsifier — rather than a fear cycle on a proven annuity. Buy the break
      // at reduced amplitude; the two canaries and the coverage ratio decide.
      const m = { "above_both_golden": 0, "above_both": 0, "above_50_below_200": -7, "above_200_below_50": -4, "below_both": -18, "below_both_death": -28 };
      if (m[ma] != null) { score += m[ma]; notes.push(`NVDA MA: ${ma} (${m[ma] !== 0 ? (m[ma] > 0 ? "+" : "") + m[ma] : "normal trend"})`); }
    } else if (isJPM) {
      // CVX's dampened map, not the compounders' full one. A trend break in a
      // bank is usually the credit cycle or the curve moving — which may be
      // information — rather than a fear cycle on an annuity. Buy the break at
      // reduced amplitude; the two canaries and the return gate decide.
      const m = { "above_both_golden": 0, "above_both": 0, "above_50_below_200": -6, "above_200_below_50": -3, "below_both": -15, "below_both_death": -22 };
      if (m[ma] != null) { score += m[ma]; notes.push(`JPM MA: ${ma} (${m[ma] !== 0 ? (m[ma] > 0 ? "+" : "") + m[ma] : "normal trend"})`); }
    } else {
      const m = { "above_both_golden": 15, "above_both": 10, "above_50_below_200": -5, "above_200_below_50": 5, "below_both": -10, "below_both_death": -15 };
      if (m[ma] != null) { score += m[ma]; notes.push(`MA: ${ma} (${m[ma] > 0 ? "+" : ""}${m[ma]})`); }
    }
  }

  // 52-week position — ARCHETYPE AWARE
  const w52 = data.price?.week52_position_pct;
  if (w52 != null) {
    if (isIBIT) {
      if (w52 > 95)      { score += 0;   notes.push(`IBIT 52w: ${w52}% — at highs, mid-cycle momentum`); }
      else if (w52 > 85) { score += 0;   notes.push(`IBIT 52w: ${w52}% — near highs, healthy trend`); }
      else if (w52 > 60) { score += -3;  notes.push(`IBIT 52w: ${w52}% — upper range, neutral`); }
      else if (w52 > 40) { score += -10; notes.push(`IBIT 52w: ${w52}% — mid range, mild buy`); }
      else if (w52 > 25) { score += -20; notes.push(`IBIT 52w: ${w52}% — lower range, buy`); }
      else if (w52 > 10) { score += -35; notes.push(`IBIT 52w: ${w52}% — significant drawdown, strong buy`); }
      else               { score += -50; notes.push(`IBIT 52w: ${w52}% — deep drawdown, max conviction buy`); }
    } else if (isASML) {
      if (w52 > 95)      { score += 0;   notes.push(`ASML 52w: ${w52}% — at highs, normal for compounder`); }
      else if (w52 > 85) { score += 0;   notes.push(`ASML 52w: ${w52}% — normal trading range`); }
      else if (w52 > 70) { score += -3;  notes.push(`ASML 52w: ${w52}% — mild pullback`); }
      else if (w52 > 50) { score += -12; notes.push(`ASML 52w: ${w52}% — meaningful pullback, buy interest`); }
      else if (w52 > 30) { score += -28; notes.push(`ASML 52w: ${w52}% — real drawdown, compounder on sale`); }
      else if (w52 > 15) { score += -45; notes.push(`ASML 52w: ${w52}% — major drawdown, high-conviction buy (rare)`); }
      else               { score += -60; notes.push(`ASML 52w: ${w52}% — catastrophic drawdown — max conviction (very rare)`); }
    } else if (isENB) {
      if (w52 > 95)      { score += 0;   notes.push(`ENB 52w: ${w52}% — at highs, yield compressed — normal`); }
      else if (w52 > 85) { score += 0;   notes.push(`ENB 52w: ${w52}% — near highs, healthy`); }
      else if (w52 > 70) { score += -3;  notes.push(`ENB 52w: ${w52}% — mild pullback, yield expanding`); }
      else if (w52 > 50) { score += -10; notes.push(`ENB 52w: ${w52}% — pullback, attractive yield territory`); }
      else if (w52 > 30) { score += -22; notes.push(`ENB 52w: ${w52}% — significant drawdown, high yield buy`); }
      else if (w52 > 15) { score += -35; notes.push(`ENB 52w: ${w52}% — major drawdown, strong buy (rare)`); }
      else               { score += -45; notes.push(`ENB 52w: ${w52}% — distressed — max conviction buy`); }
    } else if (isAMKBY) {
      if (w52 > 95)      { score += 15;  notes.push(`AMKBY 52w: ${w52}% — near highs, possible late-cycle`); }
      else if (w52 > 85) { score += 8;   notes.push(`AMKBY 52w: ${w52}% — upper range`); }
      else if (w52 > 70) { score += 3;   notes.push(`AMKBY 52w: ${w52}% — above mid`); }
      else if (w52 > 50) { score += 0;   notes.push(`AMKBY 52w: ${w52}% — mid range`); }
      else if (w52 > 30) { score += -8;  notes.push(`AMKBY 52w: ${w52}% — below mid, cyclical opportunity`); }
      else if (w52 > 15) { score += -20; notes.push(`AMKBY 52w: ${w52}% — lower range, freight trough buy`); }
      else if (w52 > 5)  { score += -30; notes.push(`AMKBY 52w: ${w52}% — near lows, deep cyclical buy`); }
      else               { score += -35; notes.push(`AMKBY 52w: ${w52}% — extreme low, max conviction`); }
    } else if (isETHA) {
      if (w52 > 95)      { score += 0;   notes.push(`ETHA 52w: ${w52}% — at highs, momentum positive`); }
      else if (w52 > 85) { score += 0;   notes.push(`ETHA 52w: ${w52}% — near highs, healthy trend`); }
      else if (w52 > 60) { score += -3;  notes.push(`ETHA 52w: ${w52}% — upper range`); }
      else if (w52 > 40) { score += -12; notes.push(`ETHA 52w: ${w52}% — mid range, buy interest`); }
      else if (w52 > 25) { score += -25; notes.push(`ETHA 52w: ${w52}% — lower range, buy`); }
      else if (w52 > 10) { score += -40; notes.push(`ETHA 52w: ${w52}% — significant drawdown, strong buy`); }
      else               { score += -55; notes.push(`ETHA 52w: ${w52}% — deep drawdown, max conviction`); }
    } else if (isKOF) {
      if (w52 > 95)      { score += 0;   notes.push(`KOF 52w: ${w52}% — at highs, normal for compounder`); }
      else if (w52 > 85) { score += 0;   notes.push(`KOF 52w: ${w52}% — near highs, healthy`); }
      else if (w52 > 70) { score += -3;  notes.push(`KOF 52w: ${w52}% — mild pullback`); }
      else if (w52 > 50) { score += -8;  notes.push(`KOF 52w: ${w52}% — pullback, buy interest`); }
      else if (w52 > 30) { score += -18; notes.push(`KOF 52w: ${w52}% — significant drawdown, buy`); }
      else if (w52 > 15) { score += -28; notes.push(`KOF 52w: ${w52}% — major drawdown (rare for staples)`); }
      else               { score += -38; notes.push(`KOF 52w: ${w52}% — distressed — max conviction`); }
    } else if (isGLNCY) {
      if (w52 > 95)      { score += 12;  notes.push(`GLNCY 52w: ${w52}% — near highs, possible late-cycle`); }
      else if (w52 > 85) { score += 6;   notes.push(`GLNCY 52w: ${w52}% — upper range`); }
      else if (w52 > 70) { score += 2;   notes.push(`GLNCY 52w: ${w52}% — above mid`); }
      else if (w52 > 50) { score += 0;   notes.push(`GLNCY 52w: ${w52}% — mid range`); }
      else if (w52 > 30) { score += -8;  notes.push(`GLNCY 52w: ${w52}% — below mid, commodity opportunity`); }
      else if (w52 > 15) { score += -18; notes.push(`GLNCY 52w: ${w52}% — lower range, commodity trough buy`); }
      else if (w52 > 5)  { score += -28; notes.push(`GLNCY 52w: ${w52}% — near lows, deep commodity buy`); }
      else               { score += -35; notes.push(`GLNCY 52w: ${w52}% — extreme low, max conviction`); }
    } else if (isPBRA) {
      if (w52 > 95)      { score += 15;  notes.push(`PBR.A 52w: ${w52}% — near highs, political/cycle risk`); }
      else if (w52 > 85) { score += 8;   notes.push(`PBR.A 52w: ${w52}% — upper range`); }
      else if (w52 > 70) { score += 3;   notes.push(`PBR.A 52w: ${w52}% — above mid`); }
      else if (w52 > 50) { score += 0;   notes.push(`PBR.A 52w: ${w52}% — mid range`); }
      else if (w52 > 30) { score += -10; notes.push(`PBR.A 52w: ${w52}% — below mid, opportunity`); }
      else if (w52 > 15) { score += -22; notes.push(`PBR.A 52w: ${w52}% — lower range, oil trough buy`); }
      else if (w52 > 5)  { score += -32; notes.push(`PBR.A 52w: ${w52}% — near lows, deep buy`); }
      else               { score += -40; notes.push(`PBR.A 52w: ${w52}% — extreme low, max conviction`); }
    } else if (isLIN) {
      if (w52 > 95)      { score += 0;   notes.push(`LIN 52w: ${w52}% — at highs, normal for compounder`); }
      else if (w52 > 85) { score += 0;   notes.push(`LIN 52w: ${w52}% — near highs, healthy`); }
      else if (w52 > 70) { score += -3;  notes.push(`LIN 52w: ${w52}% — mild pullback`); }
      else if (w52 > 50) { score += -10; notes.push(`LIN 52w: ${w52}% — meaningful pullback, buy interest`); }
      else if (w52 > 30) { score += -22; notes.push(`LIN 52w: ${w52}% — real drawdown, compounder on sale`); }
      else if (w52 > 15) { score += -38; notes.push(`LIN 52w: ${w52}% — major drawdown, high-conviction buy (rare)`); }
      else               { score += -50; notes.push(`LIN 52w: ${w52}% — catastrophic drawdown — max conviction`); }
    } else if (isMSFT) {
      if (w52 > 95)      { score += 0;   notes.push(`MSFT 52w: ${w52}% — at highs, normal for compounder`); }
      else if (w52 > 85) { score += 0;   notes.push(`MSFT 52w: ${w52}% — near highs, healthy`); }
      else if (w52 > 70) { score += -3;  notes.push(`MSFT 52w: ${w52}% — mild pullback`); }
      else if (w52 > 50) { score += -10; notes.push(`MSFT 52w: ${w52}% — meaningful pullback, buy interest`); }
      else if (w52 > 30) { score += -22; notes.push(`MSFT 52w: ${w52}% — real drawdown, compounder on sale`); }
      else if (w52 > 15) { score += -38; notes.push(`MSFT 52w: ${w52}% — major drawdown, high-conviction buy (rare)`); }
      else               { score += -50; notes.push(`MSFT 52w: ${w52}% — catastrophic drawdown — max conviction`); }
    } else if (isLHX) {
      if (w52 > 95)      { score += 0;   notes.push(`LHX 52w: ${w52}% — at highs, normal for compounder`); }
      else if (w52 > 85) { score += 0;   notes.push(`LHX 52w: ${w52}% — near highs, healthy`); }
      else if (w52 > 70) { score += -3;  notes.push(`LHX 52w: ${w52}% — mild pullback`); }
      else if (w52 > 50) { score += -10; notes.push(`LHX 52w: ${w52}% — meaningful pullback, buy interest`); }
      else if (w52 > 30) { score += -22; notes.push(`LHX 52w: ${w52}% — real drawdown, compounder on sale`); }
      else if (w52 > 15) { score += -38; notes.push(`LHX 52w: ${w52}% — major drawdown, high-conviction buy (rare)`); }
      else               { score += -50; notes.push(`LHX 52w: ${w52}% — catastrophic drawdown — max conviction`); }
    } else if (isTMO) {
      if (w52 > 95)      { score += 0;   notes.push(`TMO 52w: ${w52}% — at highs, normal for compounder`); }
      else if (w52 > 85) { score += 0;   notes.push(`TMO 52w: ${w52}% — near highs, healthy`); }
      else if (w52 > 70) { score += -3;  notes.push(`TMO 52w: ${w52}% — mild pullback`); }
      else if (w52 > 50) { score += -10; notes.push(`TMO 52w: ${w52}% — meaningful pullback, buy interest`); }
      else if (w52 > 30) { score += -22; notes.push(`TMO 52w: ${w52}% — real drawdown, compounder on sale`); }
      else if (w52 > 15) { score += -38; notes.push(`TMO 52w: ${w52}% — major drawdown, high-conviction buy (rare)`); }
      else               { score += -50; notes.push(`TMO 52w: ${w52}% — catastrophic drawdown — max conviction`); }
    } else if (isNOW) {
      if (w52 > 95)      { score += 0;   notes.push(`NOW 52w: ${w52}% — at highs, normal for compounder`); }
      else if (w52 > 85) { score += 0;   notes.push(`NOW 52w: ${w52}% — near highs, healthy`); }
      else if (w52 > 70) { score += -3;  notes.push(`NOW 52w: ${w52}% — mild pullback`); }
      else if (w52 > 50) { score += -10; notes.push(`NOW 52w: ${w52}% — meaningful pullback, buy interest`); }
      else if (w52 > 30) { score += -22; notes.push(`NOW 52w: ${w52}% — real drawdown, compounder on sale`); }
      else if (w52 > 15) { score += -38; notes.push(`NOW 52w: ${w52}% — major drawdown, high-conviction buy (rare)`); }
      else               { score += -50; notes.push(`NOW 52w: ${w52}% — catastrophic drawdown — max conviction`); }
    } else if (isMA) {
      if (w52 > 95)      { score += 0;   notes.push(`Mastercard 52w: ${w52}% — at highs, normal for compounder`); }
      else if (w52 > 85) { score += 0;   notes.push(`Mastercard 52w: ${w52}% — near highs, healthy`); }
      else if (w52 > 70) { score += -3;  notes.push(`Mastercard 52w: ${w52}% — mild pullback`); }
      else if (w52 > 50) { score += -10; notes.push(`Mastercard 52w: ${w52}% — meaningful pullback, buy interest`); }
      else if (w52 > 30) { score += -22; notes.push(`Mastercard 52w: ${w52}% — real drawdown, compounder on sale`); }
      else if (w52 > 15) { score += -38; notes.push(`Mastercard 52w: ${w52}% — major drawdown, high-conviction buy (rare)`); }
      else               { score += -50; notes.push(`Mastercard 52w: ${w52}% — catastrophic drawdown — max conviction`); }
    } else if (isISRG) {
      if (w52 > 95)      { score += 0;   notes.push(`ISRG 52w: ${w52}% — at highs, normal for compounder`); }
      else if (w52 > 85) { score += 0;   notes.push(`ISRG 52w: ${w52}% — near highs, healthy`); }
      else if (w52 > 70) { score += -3;  notes.push(`ISRG 52w: ${w52}% — mild pullback`); }
      else if (w52 > 50) { score += -10; notes.push(`ISRG 52w: ${w52}% — meaningful pullback, buy interest`); }
      else if (w52 > 30) { score += -22; notes.push(`ISRG 52w: ${w52}% — real drawdown, category king on sale`); }
      else if (w52 > 15) { score += -38; notes.push(`ISRG 52w: ${w52}% — major drawdown, high-conviction buy (rare)`); }
      else               { score += -50; notes.push(`ISRG 52w: ${w52}% — catastrophic drawdown — max conviction`); }
    } else if (isRDDT) {
      // Deliberately SHALLOWER than the compounder ladder (floor -30 vs -50).
      // A compounder near 52w lows is almost always a fear cycle; RDDT near
      // 52w lows may be the referral falsifier landing. Do not auto-assign
      // max conviction to price weakness on a name with a live thesis risk —
      // the strategic layer checks search_referral_status before that.
      if (w52 > 95)      { score += 0;   notes.push(`RDDT 52w: ${w52}% — at highs`); }
      else if (w52 > 85) { score += 0;   notes.push(`RDDT 52w: ${w52}% — near highs`); }
      else if (w52 > 70) { score += -2;  notes.push(`RDDT 52w: ${w52}% — mild pullback`); }
      else if (w52 > 50) { score += -7;  notes.push(`RDDT 52w: ${w52}% — meaningful pullback`); }
      else if (w52 > 30) { score += -14; notes.push(`RDDT 52w: ${w52}% — real drawdown, buy interest if ad growth intact`); }
      else if (w52 > 15) { score += -22; notes.push(`RDDT 52w: ${w52}% — major drawdown — verify the thesis is not breaking`); }
      else               { score += -30; notes.push(`RDDT 52w: ${w52}% — deep drawdown — check referral status and ad growth before conviction`); }
    } else if (isMLM) {
      // FULL compounder ladder (floor -50), unlike RDDT's shallow -30. MLM near
      // 52w lows is a construction-cycle or funding-headline fear cycle, not a
      // moat breaking — the reserve position is unchanged by the news flow.
      // The one genuine falsifier (mix-adjusted pricing < 1%) is checked in the
      // fundamentals block below, so price weakness can be bought at full size.
      if (w52 > 95)      { score += 0;   notes.push(`MLM 52w: ${w52}% — at highs, normal for compounder`); }
      else if (w52 > 85) { score += 0;   notes.push(`MLM 52w: ${w52}% — near highs, healthy`); }
      else if (w52 > 70) { score += -3;  notes.push(`MLM 52w: ${w52}% — mild pullback`); }
      else if (w52 > 50) { score += -10; notes.push(`MLM 52w: ${w52}% — meaningful pullback, buy interest`); }
      else if (w52 > 30) { score += -22; notes.push(`MLM 52w: ${w52}% — real drawdown, reserve moat on sale`); }
      else if (w52 > 15) { score += -38; notes.push(`MLM 52w: ${w52}% — major drawdown, high-conviction buy (rare)`); }
      else               { score += -50; notes.push(`MLM 52w: ${w52}% — catastrophic drawdown — max conviction`); }
    } else if (isUBER) {
      // Between RDDT's −30 floor and the compounders' −50: UBER near 52w lows
      // is usually an AV-narrative cycle on intact bookings, but it COULD be
      // the disintermediation falsifier landing. Price weakness alone does not
      // earn max conviction — the Mobility canary below has to agree.
      if (w52 > 95)      { score += 0;   notes.push(`UBER 52w: ${w52}% — at highs`); }
      else if (w52 > 85) { score += 0;   notes.push(`UBER 52w: ${w52}% — near highs`); }
      else if (w52 > 70) { score += -2;  notes.push(`UBER 52w: ${w52}% — mild pullback`); }
      else if (w52 > 50) { score += -8;  notes.push(`UBER 52w: ${w52}% — meaningful pullback`); }
      else if (w52 > 30) { score += -16; notes.push(`UBER 52w: ${w52}% — real drawdown, buy interest if bookings intact`); }
      else if (w52 > 15) { score += -26; notes.push(`UBER 52w: ${w52}% — major drawdown — verify the Mobility canary`); }
      else               { score += -35; notes.push(`UBER 52w: ${w52}% — at/near lows — the canary, not the price, decides conviction`); }
    } else if (isCVX) {
      // Regime-aware top rung: at 52w highs on WINDFALL oil (dislocated-high)
      // is a mild trim lean; at highs near the deck it is a normal compounder
      // reading. Lower rungs dampened vs the compounders (−30 floor): a 52w low
      // in an oil major can be the commodity, which the normalization owns.
      const reg52 = resolveCVXRegime(data);
      const windfall52 = reg52.key === "dislocated" && reg52.direction === "high";
      if (w52 > 95)      { score += windfall52 ? 4 : 0; notes.push(`CVX 52w: ${w52}% — at highs${windfall52 ? " on windfall oil — mild trim lean" : ""}`); }
      else if (w52 > 85) { score += 0;   notes.push(`CVX 52w: ${w52}% — near highs`); }
      else if (w52 > 70) { score += -2;  notes.push(`CVX 52w: ${w52}% — mild pullback`); }
      else if (w52 > 50) { score += -6;  notes.push(`CVX 52w: ${w52}% — meaningful pullback`); }
      else if (w52 > 30) { score += -14; notes.push(`CVX 52w: ${w52}% — real drawdown, buy interest if the TCO canary holds`); }
      else if (w52 > 15) { score += -22; notes.push(`CVX 52w: ${w52}% — major drawdown — verify the canary and the normalization`); }
      else               { score += -30; notes.push(`CVX 52w: ${w52}% — at/near lows — trough entries are the framework's buy signal; the deck, not the price, decides`); }
    } else if (isNVDA) {
      // UBER's ladder (−35 floor). Coverage-aware top rung: at 52w highs while
      // the customers are debt-funding the cycle (expansion, coverage < 1.0 or
      // unknown) is a mild trim lean; at highs with coverage intact is a normal
      // reading. A 52w low here can be digestion being priced — the canaries
      // and the coverage ratio, not the price, decide conviction.
      const reg52 = resolveNVDARegime(data);
      const cov52 = computeNVDACoverage(data);
      const anxiety52 = reg52.key === "expansion" && !(cov52.ratio != null && !cov52.partial && cov52.ratio >= NVDA_COVERAGE_STRETCHED);
      if (w52 > 95)      { score += anxiety52 ? 4 : 0; notes.push(`NVDA 52w: ${w52}% — at highs${anxiety52 ? " on debt-funded capex — mild trim lean" : ""}`); }
      else if (w52 > 85) { score += 0;   notes.push(`NVDA 52w: ${w52}% — near highs`); }
      else if (w52 > 70) { score += -2;  notes.push(`NVDA 52w: ${w52}% — mild pullback`); }
      else if (w52 > 50) { score += -8;  notes.push(`NVDA 52w: ${w52}% — meaningful pullback`); }
      else if (w52 > 30) { score += -16; notes.push(`NVDA 52w: ${w52}% — real drawdown, buy interest if the canaries hold`); }
      else if (w52 > 15) { score += -26; notes.push(`NVDA 52w: ${w52}% — major drawdown — verify gross margin and the capex-guide trajectory`); }
      else               { score += -35; notes.push(`NVDA 52w: ${w52}% — at/near lows — trough entries are the framework's buy signal IF the franchise is intact; the gate, not the price, decides`); }
    } else if (isJPM) {
      // CVX's dampened ladder (−30 floor). A 52w low in a bank can be the
      // credit cycle being priced; the canaries, not the price, decide
      // conviction — and in STRESS the strategic layer carries the read.
      if (w52 > 95)      { score += 0;   notes.push(`JPM 52w: ${w52}% — at highs`); }
      else if (w52 > 85) { score += 0;   notes.push(`JPM 52w: ${w52}% — near highs`); }
      else if (w52 > 70) { score += -2;  notes.push(`JPM 52w: ${w52}% — mild pullback`); }
      else if (w52 > 50) { score += -6;  notes.push(`JPM 52w: ${w52}% — meaningful pullback`); }
      else if (w52 > 30) { score += -14; notes.push(`JPM 52w: ${w52}% — real drawdown, buy interest if the canaries hold`); }
      else if (w52 > 15) { score += -22; notes.push(`JPM 52w: ${w52}% — major drawdown — verify card losses and the CET1 buffer`); }
      else               { score += -30; notes.push(`JPM 52w: ${w52}% — at/near lows — the franchise gets cheap in a panic; the return gate, not the price, decides`); }
    } else {
      if (w52 < 5)       { score += -30; notes.push(`52w: ${w52}% — extreme low`); }
      else if (w52 < 10) { score += -20; notes.push(`52w: ${w52}% — near lows`); }
      else if (w52 < 20) { score += -12; notes.push(`52w: ${w52}% — lower quartile`); }
      else if (w52 < 35) { score += -5;  notes.push(`52w: ${w52}% — below mid`); }
      else if (w52 <= 65) { score += 0;  notes.push(`52w: ${w52}% — mid range`); }
      else if (w52 < 80) { score += 5;   notes.push(`52w: ${w52}% — above mid`); }
      else if (w52 < 90) { score += 12;  notes.push(`52w: ${w52}% — upper quartile`); }
      else if (w52 < 95) { score += 20;  notes.push(`52w: ${w52}% — near highs`); }
      else               { score += 30;  notes.push(`52w: ${w52}% — extreme high`); }
    }
  }

  // Price distance from SMA
  const price = data.price?.current;
  const sma50 = data.technicals?.sma50;
  const sma200 = data.technicals?.sma200;

  if (isIBIT && price && sma200) {
    const pctFrom200 = ((price - sma200) / sma200) * 100;
    const phaseInfo = getHalvingPhase();
    const phase = phaseInfo.phase;

    if (pctFrom200 < -30) {
      const base = -40;
      const bonus = phase === "extended_expansion" ? -10 : phase === "post_expansion" ? -15 : 0;
      score += base + bonus;
      notes.push(`BTC ${pctFrom200.toFixed(1)}% below 200DMA — deep drawdown${bonus ? ` [${phase} amplifies: ${bonus}]` : ""}`);
    } else if (pctFrom200 < -15) {
      const base = -25;
      const bonus = phase === "extended_expansion" ? -8 : phase === "post_expansion" ? -12 : 0;
      score += base + bonus;
      notes.push(`BTC ${pctFrom200.toFixed(1)}% below 200DMA — correction${bonus ? ` [${phase}: ${bonus}]` : ""}`);
    } else if (pctFrom200 < -5) {
      score += -12; notes.push(`BTC ${pctFrom200.toFixed(1)}% below 200DMA — testing regime`);
    }
    else if (pctFrom200 < 30) {
      if (pctFrom200 > 10 && pctFrom200 < 30) {
        score += -3; notes.push(`BTC ${pctFrom200.toFixed(1)}% above 200DMA — trending bull regime`);
      } else {
        notes.push(`BTC ${pctFrom200.toFixed(1)}% above 200DMA — regime healthy`);
      }
    }
    else if (pctFrom200 < 60) {
      const base = 8;
      const bonus = phase === "extended_expansion" ? 7 : phase === "post_expansion" ? 12 : 0;
      score += base + bonus;
      notes.push(`BTC ${pctFrom200.toFixed(1)}% above 200DMA — extended${bonus ? ` [${phase} amplifies: +${bonus}]` : ""}`);
    } else if (pctFrom200 < 100) {
      const base = 20;
      const bonus = phase === "extended_expansion" ? 10 : phase === "post_expansion" ? 18 : 3;
      score += base + bonus;
      notes.push(`BTC ${pctFrom200.toFixed(1)}% above 200DMA — parabolic extension [${phase}: +${bonus}]`);
    } else {
      const base = 30;
      const bonus = phase === "extended_expansion" ? 15 : phase === "post_expansion" ? 25 : 5;
      score += base + bonus;
      notes.push(`BTC >2x 200DMA — extreme extension [${phase}: +${bonus}]`);
    }
    notes.push(`Halving cycle: month ${phaseInfo.months}, phase=${phase}`);
  }
  else if (isETHA && price && sma200) {
    const pctFrom200 = ((price - sma200) / sma200) * 100;
    if (pctFrom200 < -40)      { score += -50; notes.push(`ETH ${pctFrom200.toFixed(1)}% below 200DMA — extreme drawdown, max buy`); }
    else if (pctFrom200 < -25) { score += -35; notes.push(`ETH ${pctFrom200.toFixed(1)}% below 200DMA — deep correction, strong buy`); }
    else if (pctFrom200 < -10) { score += -18; notes.push(`ETH ${pctFrom200.toFixed(1)}% below 200DMA — correction, buy`); }
    else if (pctFrom200 < -5)  { score += -8;  notes.push(`ETH ${pctFrom200.toFixed(1)}% below 200DMA — testing regime`); }
    else if (pctFrom200 < 30)  {
      if (pctFrom200 > 10) { score += -3; notes.push(`ETH ${pctFrom200.toFixed(1)}% above 200DMA — trending bull regime`); }
      else { notes.push(`ETH ${pctFrom200.toFixed(1)}% vs 200DMA — regime healthy`); }
    }
    else if (pctFrom200 < 60)  { score += 10;  notes.push(`ETH ${pctFrom200.toFixed(1)}% above 200DMA — extended`); }
    else if (pctFrom200 < 100) { score += 22;  notes.push(`ETH ${pctFrom200.toFixed(1)}% above 200DMA — parabolic extension`); }
    else                       { score += 35;  notes.push(`ETH >2x 200DMA — extreme extension`); }
  }
  else if (price && sma50) {
    const pctFromSMA = ((price - sma50) / sma50) * 100;
    if (isASML) {
      if (pctFromSMA < -12)      { score += -15; notes.push(`ASML ${pctFromSMA.toFixed(1)}% below SMA50 — stretched down, strong buy`); }
      else if (pctFromSMA < -6)  { score += -8;  notes.push(`ASML ${pctFromSMA.toFixed(1)}% below SMA50 — pullback`); }
      else if (pctFromSMA > 18)  { score += 6;   notes.push(`ASML ${pctFromSMA.toFixed(1)}% above SMA50 — extended`); }
      else if (pctFromSMA > 10)  { score += 2;   notes.push(`ASML ${pctFromSMA.toFixed(1)}% above SMA50 — trending up`); }
    } else if (isENB) {
      if (pctFromSMA < -8)       { score += -12; notes.push(`ENB ${pctFromSMA.toFixed(1)}% below SMA50 — stretched down`); }
      else if (pctFromSMA < -4)  { score += -5;  notes.push(`ENB ${pctFromSMA.toFixed(1)}% below SMA50`); }
      else if (pctFromSMA > 8)   { score += 5;   notes.push(`ENB ${pctFromSMA.toFixed(1)}% above SMA50 — extended`); }
      else if (pctFromSMA > 5)   { score += 2;   }
    } else if (isLIN) {
      if (pctFromSMA < -10)      { score += -15; notes.push(`LIN ${pctFromSMA.toFixed(1)}% below SMA50 — stretched down, strong buy`); }
      else if (pctFromSMA < -5)  { score += -8;  notes.push(`LIN ${pctFromSMA.toFixed(1)}% below SMA50 — pullback`); }
      else if (pctFromSMA > 15)  { score += 6;   notes.push(`LIN ${pctFromSMA.toFixed(1)}% above SMA50 — extended`); }
      else if (pctFromSMA > 8)   { score += 2;   notes.push(`LIN ${pctFromSMA.toFixed(1)}% above SMA50 — trending up`); }
    } else if (isMSFT) {
      if (pctFromSMA < -10)      { score += -15; notes.push(`MSFT ${pctFromSMA.toFixed(1)}% below SMA50 — stretched down, strong buy`); }
      else if (pctFromSMA < -5)  { score += -8;  notes.push(`MSFT ${pctFromSMA.toFixed(1)}% below SMA50 — pullback`); }
      else if (pctFromSMA > 15)  { score += 6;   notes.push(`MSFT ${pctFromSMA.toFixed(1)}% above SMA50 — extended`); }
      else if (pctFromSMA > 8)   { score += 2;   notes.push(`MSFT ${pctFromSMA.toFixed(1)}% above SMA50 — trending up`); }
    } else if (isLHX) {
      if (pctFromSMA < -10)      { score += -15; notes.push(`LHX ${pctFromSMA.toFixed(1)}% below SMA50 — stretched down, strong buy`); }
      else if (pctFromSMA < -5)  { score += -8;  notes.push(`LHX ${pctFromSMA.toFixed(1)}% below SMA50 — pullback`); }
      else if (pctFromSMA > 15)  { score += 6;   notes.push(`LHX ${pctFromSMA.toFixed(1)}% above SMA50 — extended`); }
      else if (pctFromSMA > 8)   { score += 2;   notes.push(`LHX ${pctFromSMA.toFixed(1)}% above SMA50 — trending up`); }
    } else if (isTMO) {
      if (pctFromSMA < -10)      { score += -15; notes.push(`TMO ${pctFromSMA.toFixed(1)}% below SMA50 — stretched down, strong buy`); }
      else if (pctFromSMA < -5)  { score += -8;  notes.push(`TMO ${pctFromSMA.toFixed(1)}% below SMA50 — pullback`); }
      else if (pctFromSMA > 15)  { score += 6;   notes.push(`TMO ${pctFromSMA.toFixed(1)}% above SMA50 — extended`); }
      else if (pctFromSMA > 8)   { score += 2;   notes.push(`TMO ${pctFromSMA.toFixed(1)}% above SMA50 — trending up`); }
    } else if (isNOW) {
      if (pctFromSMA < -10)      { score += -15; notes.push(`NOW ${pctFromSMA.toFixed(1)}% below SMA50 — stretched down, strong buy`); }
      else if (pctFromSMA < -5)  { score += -8;  notes.push(`NOW ${pctFromSMA.toFixed(1)}% below SMA50 — pullback`); }
      else if (pctFromSMA > 15)  { score += 6;   notes.push(`NOW ${pctFromSMA.toFixed(1)}% above SMA50 — extended`); }
      else if (pctFromSMA > 8)   { score += 2;   notes.push(`NOW ${pctFromSMA.toFixed(1)}% above SMA50 — trending up`); }
    } else if (isMA) {
      if (pctFromSMA < -10)      { score += -15; notes.push(`Mastercard ${pctFromSMA.toFixed(1)}% below SMA50 — stretched down, strong buy`); }
      else if (pctFromSMA < -4)  { score += -8;  notes.push(`Mastercard ${pctFromSMA.toFixed(1)}% below SMA50 — pullback (low-vol compounder)`); }
      else if (pctFromSMA > 15)  { score += 6;   notes.push(`Mastercard ${pctFromSMA.toFixed(1)}% above SMA50 — extended`); }
      else if (pctFromSMA > 8)   { score += 2;   notes.push(`Mastercard ${pctFromSMA.toFixed(1)}% above SMA50 — trending up`); }
    } else if (isISRG) {
      if (pctFromSMA < -12)      { score += -15; notes.push(`ISRG ${pctFromSMA.toFixed(1)}% below SMA50 — stretched down, strong buy`); }
      else if (pctFromSMA < -5)  { score += -8;  notes.push(`ISRG ${pctFromSMA.toFixed(1)}% below SMA50 — pullback`); }
      else if (pctFromSMA > 18)  { score += 6;   notes.push(`ISRG ${pctFromSMA.toFixed(1)}% above SMA50 — extended (beta ~1.7 band)`); }
      else if (pctFromSMA > 10)  { score += 2;   notes.push(`ISRG ${pctFromSMA.toFixed(1)}% above SMA50 — trending up`); }
    } else if (isRDDT) {
      // Beta-1.94 bands: -20/-12/-6 down, +25/+15 up. RDDT sat ~20% below
      // SMA50 after the Q2 print without that being an extreme reading.
      if (pctFromSMA < -20)      { score += -15; notes.push(`RDDT ${pctFromSMA.toFixed(1)}% below SMA50 — stretched down`); }
      else if (pctFromSMA < -12) { score += -8;  notes.push(`RDDT ${pctFromSMA.toFixed(1)}% below SMA50 — meaningful pullback`); }
      else if (pctFromSMA < -6)  { score += -3;  notes.push(`RDDT ${pctFromSMA.toFixed(1)}% below SMA50 — pullback`); }
      else if (pctFromSMA > 25)  { score += 6;   notes.push(`RDDT ${pctFromSMA.toFixed(1)}% above SMA50 — extended (beta-1.94 band)`); }
      else if (pctFromSMA > 15)  { score += 2;   notes.push(`RDDT ${pctFromSMA.toFixed(1)}% above SMA50 — trending up`); }
    } else if (isMLM) {
      // Beta-1.11 bands: -12/-6 down, +14/+8 up. MLM sat ~7% below SMA50 after
      // the Q2'26 print, which on these bands is a genuine pullback reading.
      if (pctFromSMA < -12)      { score += -15; notes.push(`MLM ${pctFromSMA.toFixed(1)}% below SMA50 — stretched down, strong buy`); }
      else if (pctFromSMA < -6)  { score += -8;  notes.push(`MLM ${pctFromSMA.toFixed(1)}% below SMA50 — pullback`); }
      else if (pctFromSMA > 14)  { score += 6;   notes.push(`MLM ${pctFromSMA.toFixed(1)}% above SMA50 — extended`); }
      else if (pctFromSMA > 8)   { score += 2;   notes.push(`MLM ${pctFromSMA.toFixed(1)}% above SMA50 — trending up`); }
    } else if (isUBER) {
      // Beta-1.26 bands: −15/−8/−4 down, +18/+10 up — between MLM's −12/−6 and
      // RDDT's −20/−12/−6.
      if (pctFromSMA < -15)      { score += -15; notes.push(`UBER ${pctFromSMA.toFixed(1)}% below SMA50 — stretched down, strong buy`); }
      else if (pctFromSMA < -8)  { score += -8;  notes.push(`UBER ${pctFromSMA.toFixed(1)}% below SMA50 — meaningful pullback`); }
      else if (pctFromSMA < -4)  { score += -3;  notes.push(`UBER ${pctFromSMA.toFixed(1)}% below SMA50 — pullback`); }
      else if (pctFromSMA > 18)  { score += 6;   notes.push(`UBER ${pctFromSMA.toFixed(1)}% above SMA50 — extended (beta-1.26 band)`); }
      else if (pctFromSMA > 10)  { score += 2;   notes.push(`UBER ${pctFromSMA.toFixed(1)}% above SMA50 — trending up`); }
    } else if (isCVX) {
      // −15/−8/−4 down, +15/+8 up — oil-war volatility on a low-beta name.
      if (pctFromSMA < -15)      { score += -12; notes.push(`CVX ${pctFromSMA.toFixed(1)}% below SMA50 — stretched down`); }
      else if (pctFromSMA < -8)  { score += -6;  notes.push(`CVX ${pctFromSMA.toFixed(1)}% below SMA50 — meaningful pullback`); }
      else if (pctFromSMA < -4)  { score += -2;  notes.push(`CVX ${pctFromSMA.toFixed(1)}% below SMA50 — pullback`); }
      else if (pctFromSMA > 15)  { score += 6;   notes.push(`CVX ${pctFromSMA.toFixed(1)}% above SMA50 — extended`); }
      else if (pctFromSMA > 8)   { score += 2;   notes.push(`CVX ${pctFromSMA.toFixed(1)}% above SMA50 — trending up`); }
    } else if (isNVDA) {
      // Beta-2.1 bands: −20/−12/−6 down, +20/+12 up — wider than RDDT's.
      if (pctFromSMA < -20)      { score += -15; notes.push(`NVDA ${pctFromSMA.toFixed(1)}% below SMA50 — stretched down, strong buy`); }
      else if (pctFromSMA < -12) { score += -8;  notes.push(`NVDA ${pctFromSMA.toFixed(1)}% below SMA50 — meaningful pullback`); }
      else if (pctFromSMA < -6)  { score += -3;  notes.push(`NVDA ${pctFromSMA.toFixed(1)}% below SMA50 — pullback`); }
      else if (pctFromSMA > 20)  { score += 6;   notes.push(`NVDA ${pctFromSMA.toFixed(1)}% above SMA50 — extended (beta-2.1 band)`); }
      else if (pctFromSMA > 12)  { score += 2;   notes.push(`NVDA ${pctFromSMA.toFixed(1)}% above SMA50 — trending up`); }
    } else if (isJPM) {
      // Beta-1.0 bands: −12/−6/−3 down, +12/+7 up (6% below SMA50 is oversold on this name).
      if (pctFromSMA < -12)      { score += -12; notes.push(`JPM ${pctFromSMA.toFixed(1)}% below SMA50 — stretched down`); }
      else if (pctFromSMA < -6)  { score += -6;  notes.push(`JPM ${pctFromSMA.toFixed(1)}% below SMA50 — oversold for this name`); }
      else if (pctFromSMA < -3)  { score += -2;  notes.push(`JPM ${pctFromSMA.toFixed(1)}% below SMA50 — pullback`); }
      else if (pctFromSMA > 12)  { score += 6;   notes.push(`JPM ${pctFromSMA.toFixed(1)}% above SMA50 — extended`); }
      else if (pctFromSMA > 7)   { score += 2;   notes.push(`JPM ${pctFromSMA.toFixed(1)}% above SMA50 — trending up`); }
    } else {
      if (pctFromSMA < -15)      { score += -10; notes.push(`${pctFromSMA.toFixed(1)}% below SMA50`); }
      else if (pctFromSMA < -8)  { score += -5;  }
      else if (pctFromSMA > 15)  { score += 10;  notes.push(`${pctFromSMA.toFixed(1)}% above SMA50`); }
      else if (pctFromSMA > 8)   { score += 5;   }
    }
  }

  if (isENB && macro?.us10y != null) {
    const divYield = data.valuation?.dividendYield;
    if (divYield != null && divYield > 0) {
      const spreadPct = divYield - macro.us10y;
      const spreadBps = Math.round(spreadPct * 100);
      if (spreadBps > 400)      { score += -25; notes.push(`ENB yield spread: ${spreadBps}bps over 10Y — deep value, historically strong buy`); }
      else if (spreadBps > 300) { score += -15; notes.push(`ENB yield spread: ${spreadBps}bps over 10Y — attractive`); }
      else if (spreadBps > 200) { score += -5;  notes.push(`ENB yield spread: ${spreadBps}bps over 10Y — fair`); }
      else if (spreadBps > 150) { score += 0;   notes.push(`ENB yield spread: ${spreadBps}bps over 10Y — normal`); }
      else if (spreadBps > 100) { score += 8;   notes.push(`ENB yield spread: ${spreadBps}bps over 10Y — getting rich`); }
      else if (spreadBps > 50)  { score += 15;  notes.push(`ENB yield spread: ${spreadBps}bps over 10Y — expensive`); }
      else                      { score += 22;  notes.push(`ENB yield spread: ${spreadBps}bps over 10Y — historically expensive`); }
    }
  }

  if (isAMKBY && macro?.gscpi != null) {
    const g = macro.gscpi;
    if (g > 2.0)       { score += 5;   notes.push(`GSCPI ${g}: crisis-level pressure — rates high but trade disrupted`); }
    else if (g > 1.0)  { score += 0;   notes.push(`GSCPI ${g}: elevated pressure — freight revenue tailwind`); }
    else if (g > 0.3)  { score += -3;  notes.push(`GSCPI ${g}: mildly above average — healthy shipping demand`); }
    else if (g > -0.3) { score += 0;   notes.push(`GSCPI ${g}: normal supply chain conditions`); }
    else if (g > -1.0) { score += 5;   notes.push(`GSCPI ${g}: below average — calm shipping, rate pressure`); }
    else               { score += 10;  notes.push(`GSCPI ${g}: very calm — freight trough territory`); }
  }

  if (isETHA && data.alt_season) {
    const spread = data.alt_season.relative_spread_pp;
    if (spread != null) {
      if (spread > 3)        { score += -8; notes.push(`ETHA outperforming IBIT by ${spread}pp — strong alt-season rotation`); }
      else if (spread > 1)   { score += -4; notes.push(`ETHA outperforming IBIT by ${spread}pp — alt rotation`); }
      else if (spread > 0.3) { score += -2; notes.push(`ETHA mildly outperforming IBIT (${spread}pp)`); }
      else if (spread < -3)  { score += 8;  notes.push(`IBIT outperforming ETHA by ${(-spread).toFixed(2)}pp — BTC dominance, ETH headwind`); }
      else if (spread < -1)  { score += 4;  notes.push(`IBIT outperforming ETHA by ${(-spread).toFixed(2)}pp — BTC dominance`); }
      else                   { notes.push(`ETHA/IBIT spread: ${spread}pp — inline`); }
    }
  }

  if (isGLNCY && data.copper_regime) {
    const spread = data.copper_regime.relative_spread_pp;
    if (spread != null) {
      if (spread > 3)        { score += -5; notes.push(`GLNCY outperforming COPX by ${spread}pp — diversification premium`); }
      else if (spread > 1)   { score += -2; notes.push(`GLNCY mildly outperforming COPX (${spread}pp)`); }
      else if (spread < -3)  { score += -8; notes.push(`COPX outperforming GLNCY by ${(-spread).toFixed(2)}pp — copper surging, GLNCY catch-up potential`); }
      else if (spread < -1)  { score += -3; notes.push(`COPX mildly outperforming GLNCY (${(-spread).toFixed(2)}pp)`); }
      else                   { notes.push(`GLNCY/COPX spread: ${spread}pp — inline`); }
    }
  }

  if (isGLNCY && macro?.hy_oas != null) {
    const oas = macro.hy_oas;
    if (oas < 300)      { score += -5; notes.push(`HY OAS ${oas}bps: tight — healthy commodity demand`); }
    else if (oas < 400) { score += 0;  notes.push(`HY OAS ${oas}bps: normal`); }
    else if (oas < 500) { score += 5;  notes.push(`HY OAS ${oas}bps: widening — commodity demand risk`); }
    else if (oas < 700) { score += 12; notes.push(`HY OAS ${oas}bps: stressed — commodity headwind`); }
    else                { score += 20; notes.push(`HY OAS ${oas}bps: crisis — industrial demand collapse`); }
  }

  if (isGLNCY && macro?.gscpi != null) {
    const g = macro.gscpi;
    if (g > 2.0)       { score += 3;   notes.push(`GSCPI ${g}: supply chain stress — commodity disruption`); }
    else if (g > 0.5)  { score += -3;  notes.push(`GSCPI ${g}: elevated — healthy industrial demand`); }
    else if (g > -0.5) { score += 0;   notes.push(`GSCPI ${g}: normal`); }
    else if (g > -1.0) { score += 3;   notes.push(`GSCPI ${g}: below average — industrial softness`); }
    else               { score += 8;   notes.push(`GSCPI ${g}: very calm — commodity demand trough`); }
  }

  if (isPBRA && macro?.wti != null) {
    const wti = macro.wti;
    if (wti > 90)       { score += -8; notes.push(`WTI $${wti}: strong oil — PBR.A revenue tailwind`); }
    else if (wti > 80)  { score += -5; notes.push(`WTI $${wti}: healthy oil price`); }
    else if (wti > 70)  { score += -2; notes.push(`WTI $${wti}: supportive`); }
    else if (wti > 60)  { score += 0;  notes.push(`WTI $${wti}: normal range`); }
    else if (wti > 50)  { score += 8;  notes.push(`WTI $${wti}: soft oil — PBR.A margin pressure`); }
    else if (wti > 40)  { score += 15; notes.push(`WTI $${wti}: weak oil — PBR.A headwind`); }
    else                { score += 22; notes.push(`WTI $${wti}: oil crisis — PBR.A under severe pressure`); }
  }

  // ─── LIN-SPECIFIC POSITIONAL ADD-ONS (V3) ────────────────────────────────
  if (isLIN && data.peer_relative) {
    const spread = data.peer_relative.relative_spread_pp;
    if (spread != null) {
      if (spread > 3)       { score += 3;  notes.push(`LIN outperforming APD by ${spread}pp (1m) — quality premium extending`); }
      else if (spread > 1)  { score += 1;  notes.push(`LIN mildly outperforming APD (${spread}pp)`); }
      else if (spread < -3) { score += -5; notes.push(`APD outperforming LIN by ${(-spread).toFixed(2)}pp — LIN catch-up potential`); }
      else if (spread < -1) { score += -2; notes.push(`APD mildly outperforming LIN (${(-spread).toFixed(2)}pp)`); }
      else                  { notes.push(`LIN/APD spread: ${spread}pp — inline`); }
    }
  }

  if (isLIN && data.peer_relative_aipa) {
    const spread = data.peer_relative_aipa.relative_spread_pp;
    if (spread != null) {
      if (spread > 3)       { score += 2;  notes.push(`LIN outperforming AI.PA by ${spread}pp (1m) — leading both peers`); }
      else if (spread > 1)  { score += 1;  }
      else if (spread < -3) { score += -3; notes.push(`AI.PA outperforming LIN by ${(-spread).toFixed(2)}pp — triangulation supports buy`); }
      else if (spread < -1) { score += -1; }
    }
  }

  if (isLIN && data.fundamentals?.asu_utilization_pct != null) {
    const u = data.fundamentals.asu_utilization_pct;
    if (u > 90)      { score += -8; notes.push(`ASU util ${u.toFixed(1)}%: very tight — strong pricing power`); }
    else if (u > 85) { score += -5; notes.push(`ASU util ${u.toFixed(1)}%: tight — pricing power`); }
    else if (u > 80) { score += -2; notes.push(`ASU util ${u.toFixed(1)}%: healthy utilization`); }
    else if (u > 75) { score += 0;  notes.push(`ASU util ${u.toFixed(1)}%: normal range`); }
    else if (u > 70) { score += 4;  notes.push(`ASU util ${u.toFixed(1)}%: loose — margin compression risk`); }
    else             { score += 8;  notes.push(`ASU util ${u.toFixed(1)}%: significant slack — margin pressure`); }
  }

  if (isLIN && data.fundamentals?.price_mix_ex_fx_pct != null) {
    const px = data.fundamentals.price_mix_ex_fx_pct;
    if (px > 3)       { score += -6; notes.push(`Price/mix ex-FX +${px.toFixed(1)}%: strong moat — pricing power durable`); }
    else if (px > 2)  { score += -4; notes.push(`Price/mix ex-FX +${px.toFixed(1)}%: moat working`); }
    else if (px > 1)  { score += -1; notes.push(`Price/mix ex-FX +${px.toFixed(1)}%: positive`); }
    else if (px > 0)  { score += 1;  notes.push(`Price/mix ex-FX +${px.toFixed(1)}%: weak`); }
    else if (px > -1) { score += 5;  notes.push(`Price/mix ex-FX ${px.toFixed(1)}%: flat-to-negative — moat eroding?`); }
    else              { score += 10; notes.push(`Price/mix ex-FX ${px.toFixed(1)}%: negative — moat erosion warning`); }
  }

  if (isLIN && macro?.bbb_oas_bps != null) {
    const oas = macro.bbb_oas_bps;
    if (oas < 100)      { score += -3; notes.push(`BBB OAS ${oas}bps: tight — capital allocation tailwind`); }
    else if (oas < 130) { score += -1; notes.push(`BBB OAS ${oas}bps: tight-normal`); }
    else if (oas < 160) { score += 0;  notes.push(`BBB OAS ${oas}bps: normal`); }
    else if (oas < 200) { score += 4;  notes.push(`BBB OAS ${oas}bps: widening — project sanctioning risk`); }
    else                { score += 8;  notes.push(`BBB OAS ${oas}bps: wide — backlog headwind 6-12mo`); }

    const change = macro.bbb_oas_1m_change_bps;
    if (change != null) {
      if (change > 30)       { score += 3;  notes.push(`BBB OAS +${change}bps/1m: rapidly widening — sanctioning slows`); }
      else if (change > 15)  { score += 2;  notes.push(`BBB OAS +${change}bps/1m: widening`); }
      else if (change < -20) { score += -2; notes.push(`BBB OAS ${change}bps/1m: tightening — capital cost falling`); }
    }
  }

  if (isLIN && data.fundamentals?.eps_revisions_90d_pct != null) {
    const rev = data.fundamentals.eps_revisions_90d_pct;
    if (rev > 3)       { score += -6; notes.push(`EPS revs +${rev.toFixed(1)}% (90d): strong upward — positional tailwind`); }
    else if (rev > 1)  { score += -3; notes.push(`EPS revs +${rev.toFixed(1)}% (90d): upward`); }
    else if (rev > -1) { score += 0;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): stable`); }
    else if (rev > -3) { score += 4;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): downward — positional headwind`); }
    else               { score += 8;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): sharply downward — caution`); }
  }
  if (isLIN && data.fundamentals?.eps_revisions_30d_pct != null) {
    const r30 = data.fundamentals.eps_revisions_30d_pct;
    if (r30 > 1.5)       { score += -2; }
    else if (r30 < -1.5) { score += 2;  }
  }

  if (isLIN) {
    const us = macro?.us_ism;
    const eu = macro?.eu_pmi;
    const cn = macro?.china_pmi;
    const pmis = [[us, 0.40], [eu, 0.30], [cn, 0.30]].filter(([v]) => v != null);
    if (pmis.length > 0) {
      const totalW = pmis.reduce((a, [, w]) => a + w, 0);
      const wAvg = pmis.reduce((a, [v, w]) => a + v * w, 0) / totalW;
      const wAvgFmt = wAvg.toFixed(1);
      if (wAvg > 53)      { score += -3; notes.push(`Geo-wgt PMI ${wAvgFmt} (n=${pmis.length}, 40/30/30): broad expansion — industrial gas tailwind`); }
      else if (wAvg > 51) { score += -1; notes.push(`Geo-wgt PMI ${wAvgFmt}: mild expansion`); }
      else if (wAvg > 49) { score += 0;  notes.push(`Geo-wgt PMI ${wAvgFmt}: neutral`); }
      else if (wAvg > 47) { score += 3;  notes.push(`Geo-wgt PMI ${wAvgFmt}: mild contraction — modest headwind`); }
      else                { score += 6;  notes.push(`Geo-wgt PMI ${wAvgFmt}: broad contraction — demand headwind`); }
    }
  }

  // ─── MSFT-SPECIFIC POSITIONAL ADD-ONS (V1) ───────────────────────────────
  if (isMSFT && data.fundamentals?.azure_growth_cc_pct != null) {
    const a = data.fundamentals.azure_growth_cc_pct;
    if (a > 30)      { score += -8; notes.push(`Azure CC growth ${a.toFixed(1)}%: accelerating — AI thesis confirmation`); }
    else if (a > 28) { score += -5; notes.push(`Azure CC growth ${a.toFixed(1)}%: strong acceleration`); }
    else if (a > 25) { score += -2; notes.push(`Azure CC growth ${a.toFixed(1)}%: healthy`); }
    else if (a > 22) { score += 0;  notes.push(`Azure CC growth ${a.toFixed(1)}%: in normal range`); }
    else if (a > 18) { score += 4;  notes.push(`Azure CC growth ${a.toFixed(1)}%: maturing — watch deceleration`); }
    else if (a > 15) { score += 8;  notes.push(`Azure CC growth ${a.toFixed(1)}%: decelerating — thesis-risk territory`); }
    else             { score += 14; notes.push(`Azure CC growth ${a.toFixed(1)}%: weak — thesis impairment`); }
  }

  if (isMSFT && data.fundamentals?.operating_margin_pct != null) {
    const om = data.fundamentals.operating_margin_pct;
    if (om > 46)      { score += -3; notes.push(`MSFT op margin ${om}%: peer-best execution`); }
    else if (om > 44) { score += -1; notes.push(`MSFT op margin ${om}%: best-in-class`); }
    else if (om > 42) { score += 0;  notes.push(`MSFT op margin ${om}%: normal`); }
    else if (om > 40) { score += 3;  notes.push(`MSFT op margin ${om}%: compressing (capex absorption?)`); }
    else              { score += 7;  notes.push(`MSFT op margin ${om}%: significant compression`); }
  }

  if (isMSFT && data.fundamentals?.fcf_margin_pct != null) {
    const fm = data.fundamentals.fcf_margin_pct;
    if (fm > 30)      { score += -3; notes.push(`MSFT FCF margin ${fm.toFixed(1)}%: pre-AI-capex normal`); }
    else if (fm > 28) { score += -1; notes.push(`MSFT FCF margin ${fm.toFixed(1)}%: healthy`); }
    else if (fm > 25) { score += 0;  notes.push(`MSFT FCF margin ${fm.toFixed(1)}%: capex absorbing`); }
    else if (fm > 22) { score += 3;  notes.push(`MSFT FCF margin ${fm.toFixed(1)}%: compressing — capex pressure`); }
    else              { score += 7;  notes.push(`MSFT FCF margin ${fm.toFixed(1)}%: sharp compression — watch`); }
  }

  if (isMSFT && data.fundamentals?.capex_yoy_growth_pct != null) {
    const cx = data.fundamentals.capex_yoy_growth_pct;
    if (cx > 80)      { score += 3;  notes.push(`Capex +${cx.toFixed(0)}% YoY: peak intensity — margin pressure but moat building`); }
    else if (cx > 50) { score += 1;  notes.push(`Capex +${cx.toFixed(0)}% YoY: high — AI cycle peak`); }
    else if (cx > 25) { score += 0;  notes.push(`Capex +${cx.toFixed(0)}% YoY: expansion phase`); }
    else if (cx > 10) { score += -1; notes.push(`Capex +${cx.toFixed(0)}% YoY: moderating — FCF recovery`); }
    else if (cx > 0)  { score += -3; notes.push(`Capex +${cx.toFixed(0)}% YoY: peak passing — FCF normalizing`); }
    else              { score += -5; notes.push(`Capex ${cx.toFixed(0)}% YoY: contracting — thesis impairment OR efficient build`); }
  }

  if (isMSFT && data.fundamentals?.eps_revisions_90d_pct != null) {
    const rev = data.fundamentals.eps_revisions_90d_pct;
    if (rev > 3)       { score += -6; notes.push(`EPS revs +${rev.toFixed(1)}% (90d): strong upward — positional tailwind`); }
    else if (rev > 1)  { score += -3; notes.push(`EPS revs +${rev.toFixed(1)}% (90d): upward`); }
    else if (rev > -1) { score += 0;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): stable`); }
    else if (rev > -3) { score += 4;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): downward — positional headwind`); }
    else               { score += 8;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): sharply downward — caution`); }
  }
  if (isMSFT && data.fundamentals?.eps_revisions_30d_pct != null) {
    const r30 = data.fundamentals.eps_revisions_30d_pct;
    if (r30 > 1.5)       { score += -2; }
    else if (r30 < -1.5) { score += 2;  }
  }

  // ─── LHX-SPECIFIC POSITIONAL ADD-ONS (V7.5) ──────────────────────────────
  // ITA defense sector factor flow — defense bid mechanical
  if (isLHX && data.factor_flow?.ita_vs_spy_30d_pp != null) {
    const i = data.factor_flow.ita_vs_spy_30d_pp;
    if (i > 2)       { score += -5; notes.push(`ITA +${i.toFixed(1)}pp vs SPY (30d): strong defense bid — LHX tailwind`); }
    else if (i > 1)  { score += -2; notes.push(`ITA +${i.toFixed(1)}pp vs SPY (30d): defense bid active`); }
    else if (i < -2) { score += 3;  notes.push(`ITA ${i.toFixed(1)}pp vs SPY (30d): defense sector lagging`); }
    else if (i < -1) { score += 1;  }
  }

  // Book-to-bill (fundamentals null-safe — LLM sources via web search)
  if (isLHX && data.fundamentals?.book_to_bill != null) {
    const bb = data.fundamentals.book_to_bill;
    if (bb > 1.15)      { score += -10; notes.push(`LHX B/B ${bb.toFixed(2)}: strongly accelerating — backlog expanding`); }
    else if (bb > 1.10) { score += -7;  notes.push(`LHX B/B ${bb.toFixed(2)}: accelerating — positional buy`); }
    else if (bb > 1.00) { score += -3;  notes.push(`LHX B/B ${bb.toFixed(2)}: healthy — replacing revenue`); }
    else if (bb > 0.95) { score += 3;   notes.push(`LHX B/B ${bb.toFixed(2)}: stable but no growth`); }
    else if (bb > 0.90) { score += 8;   notes.push(`LHX B/B ${bb.toFixed(2)}: backlog shrinking — thesis risk`); }
    else                { score += 15;  notes.push(`LHX B/B ${bb.toFixed(2)}: backlog erosion — caution`); }
  }

  // Backlog YoY growth
  if (isLHX && data.fundamentals?.backlog_growth_yoy_pct != null) {
    const bg = data.fundamentals.backlog_growth_yoy_pct;
    if (bg > 12)      { score += -8; notes.push(`Backlog YoY +${bg.toFixed(1)}%: strong expansion`); }
    else if (bg > 8)  { score += -5; notes.push(`Backlog YoY +${bg.toFixed(1)}%: expansion`); }
    else if (bg > 3)  { score += -2; notes.push(`Backlog YoY +${bg.toFixed(1)}%: healthy`); }
    else if (bg > 0)  { score += 0;  notes.push(`Backlog YoY +${bg.toFixed(1)}%: stable`); }
    else if (bg > -5) { score += 5;  notes.push(`Backlog YoY ${bg.toFixed(1)}%: erosion`); }
    else              { score += 10; notes.push(`Backlog YoY ${bg.toFixed(1)}%: significant decline`); }
  }

  // Op margin (defense prime norm 14-17%)
  if (isLHX && data.fundamentals?.op_margin_pct != null) {
    const om = data.fundamentals.op_margin_pct;
    if (om > 17)      { score += -3; notes.push(`LHX op margin ${om.toFixed(1)}%: strong execution`); }
    else if (om > 15) { score += -1; notes.push(`LHX op margin ${om.toFixed(1)}%: healthy`); }
    else if (om > 13) { score += 2;  notes.push(`LHX op margin ${om.toFixed(1)}%: compressing`); }
    else              { score += 6;  notes.push(`LHX op margin ${om.toFixed(1)}%: under pressure`); }
  }

  // FCF margin
  if (isLHX && data.fundamentals?.fcf_margin_pct != null) {
    const fcf = data.fundamentals.fcf_margin_pct;
    if (fcf > 13)      { score += -3; notes.push(`LHX FCF margin ${fcf.toFixed(1)}%: strong`); }
    else if (fcf > 10) { score += -1; notes.push(`LHX FCF margin ${fcf.toFixed(1)}%: healthy`); }
    else if (fcf > 8)  { score += 2;  notes.push(`LHX FCF margin ${fcf.toFixed(1)}%: working capital absorbing`); }
    else               { score += 6;  notes.push(`LHX FCF margin ${fcf.toFixed(1)}%: compressed`); }
  }

  // EPS revisions
  if (isLHX && data.fundamentals?.eps_revisions_90d_pct != null) {
    const rev = data.fundamentals.eps_revisions_90d_pct;
    if (rev > 3)       { score += -6; notes.push(`EPS revs +${rev.toFixed(1)}% (90d): strong upward — positional tailwind`); }
    else if (rev > 1)  { score += -3; notes.push(`EPS revs +${rev.toFixed(1)}% (90d): upward`); }
    else if (rev > -1) { score += 0;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): stable`); }
    else if (rev > -3) { score += 4;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): downward — positional headwind`); }
    else               { score += 8;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): sharply downward — caution`); }
  }
  if (isLHX && data.fundamentals?.eps_revisions_30d_pct != null) {
    const r30 = data.fundamentals.eps_revisions_30d_pct;
    if (r30 > 1.5)       { score += -2; }
    else if (r30 < -1.5) { score += 2;  }
  }

  // ─── TMO-SPECIFIC POSITIONAL ADD-ONS (V7.5) ──────────────────────────────
  // QUAL factor flow — quality bid mechanical (same data as LIN/MSFT)
  if (isTMO && data.factor_flow?.qual_vs_spy_30d_pp != null) {
    const q = data.factor_flow.qual_vs_spy_30d_pp;
    if (q > 2)       { score += -3; notes.push(`QUAL +${q.toFixed(1)}pp vs SPY (30d): strong quality bid — TMO benefits`); }
    else if (q > 1)  { score += -1; notes.push(`QUAL +${q.toFixed(1)}pp vs SPY (30d): quality bid active`); }
    else if (q < -2) { score += 3;  notes.push(`QUAL ${q.toFixed(1)}pp vs SPY (30d): quality factor under pressure`); }
    else if (q < -1) { score += 1;  }
  }

  // XBI 90d biotech funding lead indicator (leads TMO bookings 2-3Q)
  if (isTMO && data.biotech_overlay?.xbi_90d_return_pct != null) {
    const x = data.biotech_overlay.xbi_90d_return_pct;
    if (x > 20)       { score += -10; notes.push(`XBI 90d +${x.toFixed(1)}%: strong biotech funding thaw — TMO bookings tailwind ahead`); }
    else if (x > 10)  { score += -6;  notes.push(`XBI 90d +${x.toFixed(1)}%: biotech thawing — tailwind ahead`); }
    else if (x > 0)   { score += -2;  notes.push(`XBI 90d +${x.toFixed(1)}%: mild biotech recovery`); }
    else if (x > -10) { score += 3;   notes.push(`XBI 90d ${x.toFixed(1)}%: biotech soft — bookings headwind ahead`); }
    else if (x > -20) { score += 7;   notes.push(`XBI 90d ${x.toFixed(1)}%: biotech funding frozen — significant headwind`); }
    else              { score += 12;  notes.push(`XBI 90d ${x.toFixed(1)}%: severe biotech retrenchment`); }
  }

  // TMO vs DHR 30d spread (peer triangulation)
  if (isTMO && data.tactical_extras?.tmo_vs_dhr_30d_pp != null) {
    const sp = data.tactical_extras.tmo_vs_dhr_30d_pp;
    if (sp > 3)       { score += 2;  notes.push(`TMO outperforming DHR by ${sp}pp (30d) — quality leadership`); }
    else if (sp > 1)  { score += 1;  }
    else if (sp < -3) { score += -4; notes.push(`DHR outperforming TMO by ${(-sp).toFixed(2)}pp (30d) — catch-up potential`); }
    else if (sp < -1) { score += -2; }
  }

  // Organic growth (THE central operational metric — null-safe, LLM sources)
  if (isTMO && data.fundamentals?.organic_growth_pct != null) {
    const og = data.fundamentals.organic_growth_pct;
    if (og > 8)       { score += -8; notes.push(`Organic growth +${og.toFixed(1)}%: strong acceleration — cycle confirmation`); }
    else if (og > 5)  { score += -5; notes.push(`Organic growth +${og.toFixed(1)}%: healthy expansion`); }
    else if (og > 3)  { score += -2; notes.push(`Organic growth +${og.toFixed(1)}%: early recovery`); }
    else if (og > 1)  { score += 0;  notes.push(`Organic growth +${og.toFixed(1)}%: trough/bottoming`); }
    else if (og > -2) { score += 3;  notes.push(`Organic growth ${og.toFixed(1)}%: flat-to-contracting`); }
    else              { score += 6;  notes.push(`Organic growth ${og.toFixed(1)}%: contraction`); }
  }

  // Bioprocessing phase (categorical — late-trough buy bias, peak trim bias)
  if (isTMO && data.fundamentals?.bioprocessing_phase) {
    const bp = String(data.fundamentals.bioprocessing_phase).toLowerCase();
    if (bp === "early_recovery")  { score += -8; notes.push(`Bioproc phase: EARLY_RECOVERY — cycle confirmation buy`); }
    else if (bp === "bottoming")  { score += -5; notes.push(`Bioproc phase: BOTTOMING — late-trough setup`); }
    else if (bp === "destocking") { score += -3; notes.push(`Bioproc phase: DESTOCKING — late-trough contrarian`); }
    else if (bp === "expansion")  { score += 2;  notes.push(`Bioproc phase: EXPANSION — mid-cycle`); }
    else if (bp === "peak")       { score += 8;  notes.push(`Bioproc phase: PEAK — trim bias`); }
  }

  // Op margin (TMO peak ~24-26%)
  if (isTMO && data.fundamentals?.op_margin_pct != null) {
    const om = data.fundamentals.op_margin_pct;
    if (om > 25)      { score += -3; notes.push(`TMO op margin ${om.toFixed(1)}%: peak execution`); }
    else if (om > 23) { score += -1; notes.push(`TMO op margin ${om.toFixed(1)}%: healthy`); }
    else if (om > 21) { score += 2;  notes.push(`TMO op margin ${om.toFixed(1)}%: compressing`); }
    else              { score += 6;  notes.push(`TMO op margin ${om.toFixed(1)}%: significant compression`); }
  }

  // FCF margin
  if (isTMO && data.fundamentals?.fcf_margin_pct != null) {
    const fcf = data.fundamentals.fcf_margin_pct;
    if (fcf > 19)      { score += -3; notes.push(`TMO FCF margin ${fcf.toFixed(1)}%: strong`); }
    else if (fcf > 16) { score += -1; notes.push(`TMO FCF margin ${fcf.toFixed(1)}%: pre-cycle healthy`); }
    else if (fcf > 13) { score += 2;  notes.push(`TMO FCF margin ${fcf.toFixed(1)}%: working capital absorbing`); }
    else               { score += 6;  notes.push(`TMO FCF margin ${fcf.toFixed(1)}%: significant compression`); }
  }

  // EPS revisions
  if (isTMO && data.fundamentals?.eps_revisions_90d_pct != null) {
    const rev = data.fundamentals.eps_revisions_90d_pct;
    if (rev > 3)       { score += -6; notes.push(`EPS revs +${rev.toFixed(1)}% (90d): strong upward — positional tailwind`); }
    else if (rev > 1)  { score += -3; notes.push(`EPS revs +${rev.toFixed(1)}% (90d): upward`); }
    else if (rev > -1) { score += 0;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): stable`); }
    else if (rev > -3) { score += 4;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): downward — positional headwind`); }
    else               { score += 8;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): sharply downward — caution`); }
  }
  if (isTMO && data.fundamentals?.eps_revisions_30d_pct != null) {
    const r30 = data.fundamentals.eps_revisions_30d_pct;
    if (r30 > 1.5)       { score += -2; }
    else if (r30 < -1.5) { score += 2;  }
  }

  // ─── NOW-SPECIFIC POSITIONAL ADD-ONS (V7.6) ──────────────────────────────
  // IGV software sector factor flow — software bid mechanical
  if (isNOW && data.factor_flow?.igv_vs_spy_30d_pp != null) {
    const i = data.factor_flow.igv_vs_spy_30d_pp;
    if (i > 2)       { score += -5; notes.push(`IGV +${i.toFixed(1)}pp vs SPY (30d): strong software bid — NOW tailwind`); }
    else if (i > 1)  { score += -2; notes.push(`IGV +${i.toFixed(1)}pp vs SPY (30d): software bid active`); }
    else if (i < -2) { score += 3;  notes.push(`IGV ${i.toFixed(1)}pp vs SPY (30d): software sector lagging`); }
    else if (i < -1) { score += 1;  }
  }

  // cRPO growth — THE central operational metric for SaaS subscription health.
  // Leading indicator of next 12 months subscription revenue.
  if (isNOW && data.fundamentals?.crpo_growth_pct != null) {
    const c = data.fundamentals.crpo_growth_pct;
    if (c > 25)      { score += -10; notes.push(`cRPO growth +${c.toFixed(1)}%: strong acceleration — subscription thesis confirmation`); }
    else if (c > 22) { score += -7;  notes.push(`cRPO growth +${c.toFixed(1)}%: accelerating`); }
    else if (c > 20) { score += -4;  notes.push(`cRPO growth +${c.toFixed(1)}%: healthy expansion`); }
    else if (c > 18) { score += 0;   notes.push(`cRPO growth +${c.toFixed(1)}%: in healthy range`); }
    else if (c > 16) { score += 3;   notes.push(`cRPO growth +${c.toFixed(1)}%: maturing — watch deceleration`); }
    else if (c > 14) { score += 6;   notes.push(`cRPO growth +${c.toFixed(1)}%: decelerating — caution`); }
    else             { score += 12;  notes.push(`cRPO growth +${c.toFixed(1)}%: thesis-risk territory`); }
  }

  // Subscription revenue growth
  if (isNOW && data.fundamentals?.subscription_growth_pct != null) {
    const s = data.fundamentals.subscription_growth_pct;
    if (s > 24)      { score += -5; notes.push(`Subs growth +${s.toFixed(1)}%: strong acceleration`); }
    else if (s > 22) { score += -3; notes.push(`Subs growth +${s.toFixed(1)}%: healthy expansion`); }
    else if (s > 20) { score += -1; notes.push(`Subs growth +${s.toFixed(1)}%: healthy`); }
    else if (s > 18) { score += 0;  notes.push(`Subs growth +${s.toFixed(1)}%: normal range`); }
    else if (s > 16) { score += 3;  notes.push(`Subs growth +${s.toFixed(1)}%: decelerating`); }
    else             { score += 7;  notes.push(`Subs growth +${s.toFixed(1)}%: weak`); }
  }

  // $1M+ ACV deal count YoY growth — enterprise traction read
  if (isNOW && data.fundamentals?.large_deals_growth_pct != null) {
    const ld = data.fundamentals.large_deals_growth_pct;
    if (ld > 40)      { score += -6; notes.push(`$1M+ deals +${ld.toFixed(0)}% YoY: enterprise traction strong`); }
    else if (ld > 30) { score += -3; notes.push(`$1M+ deals +${ld.toFixed(0)}% YoY: accelerating`); }
    else if (ld > 20) { score += -1; notes.push(`$1M+ deals +${ld.toFixed(0)}% YoY: healthy`); }
    else if (ld > 10) { score += 2;  notes.push(`$1M+ deals +${ld.toFixed(0)}% YoY: slowing`); }
    else if (ld > 0)  { score += 5;  notes.push(`$1M+ deals +${ld.toFixed(0)}% YoY: enterprise softness`); }
    else              { score += 10; notes.push(`$1M+ deals ${ld.toFixed(0)}% YoY: contraction — enterprise budget cuts`); }
  }

  // Federal/Government revenue growth — structural secular tailwind
  if (isNOW && data.fundamentals?.federal_growth_pct != null) {
    const fg = data.fundamentals.federal_growth_pct;
    if (fg > 30)      { score += -5; notes.push(`Federal growth +${fg.toFixed(1)}%: secular tailwind active`); }
    else if (fg > 25) { score += -3; notes.push(`Federal growth +${fg.toFixed(1)}%: strong tailwind`); }
    else if (fg > 15) { score += -1; notes.push(`Federal growth +${fg.toFixed(1)}%: healthy`); }
    else if (fg > 10) { score += 0;  notes.push(`Federal growth +${fg.toFixed(1)}%: normal`); }
    else if (fg > 0)  { score += 3;  notes.push(`Federal growth +${fg.toFixed(1)}%: budget/political overhang`); }
    else              { score += 7;  notes.push(`Federal growth ${fg.toFixed(1)}%: significant overhang`); }
  }

  // Op margin (NOW non-GAAP target ~30%)
  if (isNOW && data.fundamentals?.op_margin_pct != null) {
    const om = data.fundamentals.op_margin_pct;
    if (om > 32)      { score += -3; notes.push(`NOW op margin ${om.toFixed(1)}%: peak execution`); }
    else if (om > 30) { score += -1; notes.push(`NOW op margin ${om.toFixed(1)}%: healthy`); }
    else if (om > 28) { score += 0;  notes.push(`NOW op margin ${om.toFixed(1)}%: normal`); }
    else if (om > 26) { score += 3;  notes.push(`NOW op margin ${om.toFixed(1)}%: compressing (AI cost absorption?)`); }
    else              { score += 7;  notes.push(`NOW op margin ${om.toFixed(1)}%: significant compression`); }
  }

  // FCF margin (NOW historically 32%+)
  if (isNOW && data.fundamentals?.fcf_margin_pct != null) {
    const fcf = data.fundamentals.fcf_margin_pct;
    if (fcf > 34)      { score += -3; notes.push(`NOW FCF margin ${fcf.toFixed(1)}%: strong`); }
    else if (fcf > 32) { score += -1; notes.push(`NOW FCF margin ${fcf.toFixed(1)}%: healthy`); }
    else if (fcf > 30) { score += 0;  notes.push(`NOW FCF margin ${fcf.toFixed(1)}%: normal`); }
    else if (fcf > 28) { score += 2;  notes.push(`NOW FCF margin ${fcf.toFixed(1)}%: compressing`); }
    else               { score += 5;  notes.push(`NOW FCF margin ${fcf.toFixed(1)}%: significant compression`); }
  }

  // Now Assist traction (categorical — AI monetization read)
  if (isNOW && data.fundamentals?.now_assist_traction) {
    const na = String(data.fundamentals.now_assist_traction).toLowerCase();
    if (na === "strong")        { score += -5; notes.push(`Now Assist traction: STRONG — Pro Plus AI monetization confirming`); }
    else if (na === "moderate") { score += -2; notes.push(`Now Assist traction: moderate`); }
    else if (na === "early")    { score += 1;  notes.push(`Now Assist traction: early stages`); }
    else if (na === "unclear")  { score += 4;  notes.push(`Now Assist traction: unclear — AI monetization watch`); }
  }

  // AI Agent Platform status (categorical — thesis-level structural variable)
  if (isNOW && data.fundamentals?.ai_agent_platform_status) {
    const ap = String(data.fundamentals.ai_agent_platform_status).toLowerCase();
    if (ap === "structural_moat") { score += -3; notes.push(`AI Agent Platform: STRUCTURAL MOAT — workflow agentic AI thesis intact`); }
    else if (ap === "stable")     { score += 0;  notes.push(`AI Agent Platform: stable`); }
    else if (ap === "uncertain")  { score += 4;  notes.push(`AI Agent Platform: uncertain — watch`); }
    else if (ap === "deteriorating") { score += 15; notes.push(`AI Agent Platform: DETERIORATING — thesis impairment risk`); }
  }

  // EPS revisions
  if (isNOW && data.fundamentals?.eps_revisions_90d_pct != null) {
    const rev = data.fundamentals.eps_revisions_90d_pct;
    if (rev > 3)       { score += -6; notes.push(`EPS revs +${rev.toFixed(1)}% (90d): strong upward — positional tailwind`); }
    else if (rev > 1)  { score += -3; notes.push(`EPS revs +${rev.toFixed(1)}% (90d): upward`); }
    else if (rev > -1) { score += 0;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): stable`); }
    else if (rev > -3) { score += 4;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): downward — positional headwind`); }
    else               { score += 8;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): sharply downward — caution`); }
  }
  if (isNOW && data.fundamentals?.eps_revisions_30d_pct != null) {
    const r30 = data.fundamentals.eps_revisions_30d_pct;
    if (r30 > 1.5)       { score += -2; }
    else if (r30 < -1.5) { score += 2;  }
  }

  // ─── MA POSITIONAL (V8.2): VOLUMES + VAS + REBATES + BUYBACK ──────────────
  // Cross-border volume growth — THE central operational metric for MA.
  // Highest-yield volume, cleanest read on travel/consumer health, and the
  // fundamental truth the disruption narrative must eventually answer to.
  if (isMA && data.fundamentals?.cross_border_growth_pct != null) {
    const cb = data.fundamentals.cross_border_growth_pct;
    if (cb > 15)      { score += -10; notes.push(`Cross-border +${cb.toFixed(1)}%: accelerating — volumes refute the disruption narrative`); }
    else if (cb > 12) { score += -7;  notes.push(`Cross-border +${cb.toFixed(1)}%: strong`); }
    else if (cb > 10) { score += -4;  notes.push(`Cross-border +${cb.toFixed(1)}%: healthy`); }
    else if (cb > 8)  { score += 0;   notes.push(`Cross-border +${cb.toFixed(1)}%: normal range`); }
    else if (cb > 6)  { score += 4;   notes.push(`Cross-border +${cb.toFixed(1)}%: moderating — watch travel/spend cycle`); }
    else              { score += 10;  notes.push(`Cross-border +${cb.toFixed(1)}%: weak — spend cycle rolling, thesis-risk (a REAL warning, unlike headlines)`); }
  }

  // Gross dollar volume growth — consumer health confirmation
  if (isMA && data.fundamentals?.gdv_growth_pct != null) {
    const g = data.fundamentals.gdv_growth_pct;
    if (g > 10)      { score += -4; notes.push(`GDV +${g.toFixed(1)}%: strong consumer`); }
    else if (g > 8)  { score += -2; notes.push(`GDV +${g.toFixed(1)}%: healthy`); }
    else if (g > 6)  { score += 0;  notes.push(`GDV +${g.toFixed(1)}%: normal`); }
    else if (g > 5)  { score += 2;  notes.push(`GDV +${g.toFixed(1)}%: softening`); }
    else             { score += 6;  notes.push(`GDV +${g.toFixed(1)}%: consumer weakening`); }
  }

  // Switched transactions growth — network share read (actual erosion vs narrative)
  if (isMA && data.fundamentals?.switched_txn_growth_pct != null) {
    const st = data.fundamentals.switched_txn_growth_pct;
    if (st > 10)     { score += -3; notes.push(`Switched txns +${st.toFixed(1)}%: network share intact`); }
    else if (st > 8) { score += -1; notes.push(`Switched txns +${st.toFixed(1)}%: healthy`); }
    else if (st > 6) { score += 0;  notes.push(`Switched txns +${st.toFixed(1)}%: normal`); }
    else             { score += 6;  notes.push(`Switched txns +${st.toFixed(1)}%: share/volume warning — check for actual displacement`); }
  }

  // Value-added services growth — the ~38%-of-revenue leg the disruption bears ignore
  if (isMA && data.fundamentals?.vas_growth_pct != null) {
    const v = data.fundamentals.vas_growth_pct;
    if (v > 22)      { score += -6; notes.push(`VAS +${v.toFixed(1)}%: compounding leg firing — diversification thesis confirming`); }
    else if (v > 20) { score += -4; notes.push(`VAS +${v.toFixed(1)}%: strong`); }
    else if (v > 15) { score += -1; notes.push(`VAS +${v.toFixed(1)}%: healthy`); }
    else if (v > 12) { score += 0;  notes.push(`VAS +${v.toFixed(1)}%: normal`); }
    else             { score += 5;  notes.push(`VAS +${v.toFixed(1)}%: diversification thesis stalling`); }
  }

  // Rebates & incentives discipline — pricing power read
  if (isMA && data.fundamentals?.rebates_incentives_trend) {
    const rt = String(data.fundamentals.rebates_incentives_trend).toLowerCase();
    if (rt === "lagging_gross")        { score += -3; notes.push(`Rebates lagging gross revenue: pricing power intact`); }
    else if (rt === "in_line")         { score += 0;  notes.push(`Rebates in line with gross revenue: normal`); }
    else if (rt === "outpacing_gross") { score += 6;  notes.push(`Rebates OUTPACING gross revenue: pricing pressure — issuer bargaining power rising`); }
  }

  // Adjusted op margin (MA ~58-60% peer-best baseline)
  if (isMA && data.fundamentals?.op_margin_pct != null) {
    const om = data.fundamentals.op_margin_pct;
    if (om > 60)      { score += -3; notes.push(`Mastercard op margin ${om.toFixed(1)}%: peak execution`); }
    else if (om > 58) { score += -1; notes.push(`Mastercard op margin ${om.toFixed(1)}%: peer-best`); }
    else if (om > 56) { score += 0;  notes.push(`Mastercard op margin ${om.toFixed(1)}%: normal`); }
    else if (om > 54) { score += 2;  notes.push(`Mastercard op margin ${om.toFixed(1)}%: compressing (rebate/investment pressure)`); }
    else              { score += 6;  notes.push(`Mastercard op margin ${om.toFixed(1)}%: significant compression`); }
  }

  // Buyback pace — ~2.3%/yr share retirement is the compounding baseline
  if (isMA && data.fundamentals?.buyback_share_reduction_yoy_pct != null) {
    const bb = data.fundamentals.buyback_share_reduction_yoy_pct;
    if (bb <= -2.5)     { score += -3; notes.push(`Buyback ${bb.toFixed(1)}% shares YoY: aggressive retirement`); }
    else if (bb <= -2)  { score += -2; notes.push(`Buyback ${bb.toFixed(1)}% shares YoY: on pace`); }
    else if (bb <= -1)  { score += 0;  notes.push(`Buyback ${bb.toFixed(1)}% shares YoY: steady`); }
    else                { score += 2;  notes.push(`Buyback ${bb.toFixed(1)}% shares YoY: pace slowing — watch`); }
  }

  // Stablecoin strategy execution (categorical — offense vs defense read)
  if (isMA && data.fundamentals?.stablecoin_strategy_execution) {
    const se = String(data.fundamentals.stablecoin_strategy_execution).toLowerCase();
    if (se === "leading")       { score += -4; notes.push(`Stablecoin execution: LEADING — BVNK/consortium/MTN playing offense`); }
    else if (se === "active")   { score += -2; notes.push(`Stablecoin execution: active`); }
    else if (se === "reactive") { score += 3;  notes.push(`Stablecoin execution: reactive — playing defense`); }
    else if (se === "absent")   { score += 7;  notes.push(`Stablecoin execution: ABSENT — disruption response missing`); }
  }

  // EPS revisions
  if (isMA && data.fundamentals?.eps_revisions_90d_pct != null) {
    const rev = data.fundamentals.eps_revisions_90d_pct;
    if (rev > 3)       { score += -6; notes.push(`EPS revs +${rev.toFixed(1)}% (90d): strong upward — positional tailwind`); }
    else if (rev > 1)  { score += -3; notes.push(`EPS revs +${rev.toFixed(1)}% (90d): upward`); }
    else if (rev > -1) { score += 0;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): stable`); }
    else if (rev > -3) { score += 4;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): downward — positional headwind`); }
    else               { score += 8;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): sharply downward — caution`); }
  }
  if (isMA && data.fundamentals?.eps_revisions_30d_pct != null) {
    const r30 = data.fundamentals.eps_revisions_30d_pct;
    if (r30 > 1.5)       { score += -2; }
    else if (r30 < -1.5) { score += 2;  }
  }

  // ─── ISRG POSITIONAL (V8.2): PROCEDURES + DV5 + ION + ANNUITY ─────────────
  // IHI vs SPY 30d — devices sector factor bid
  if (isISRG && data.factor_flow?.ihi_vs_spy_30d_pp != null) {
    const i = data.factor_flow.ihi_vs_spy_30d_pp;
    if (i > 2)       { score += -5; notes.push(`IHI +${i.toFixed(1)}pp vs SPY (30d): strong devices bid — ISRG tailwind`); }
    else if (i > 1)  { score += -2; notes.push(`IHI +${i.toFixed(1)}pp vs SPY (30d): devices bid active`); }
    else if (i < -2) { score += 3;  notes.push(`IHI ${i.toFixed(1)}pp vs SPY (30d): devices sector lagging`); }
    else if (i < -1) { score += 1;  }
  }

  // Total procedure growth — THE central operational metric for ISRG.
  // The annuity's heartbeat and the cleanest competitive-erosion read.
  // 2026 dV guide 13.5-15.5%; <12% is the erosion tripwire (pair with
  // moat_status in strategic before treating as genuine erosion).
  if (isISRG && data.fundamentals?.procedure_growth_pct != null) {
    const pg = data.fundamentals.procedure_growth_pct;
    if (pg > 17)        { score += -10; notes.push(`Procedures +${pg.toFixed(1)}%: beating guide — annuity thesis confirmation, competition narrative refuted`); }
    else if (pg > 16)   { score += -7;  notes.push(`Procedures +${pg.toFixed(1)}%: above guide`); }
    else if (pg > 15)   { score += -4;  notes.push(`Procedures +${pg.toFixed(1)}%: upper guide range`); }
    else if (pg >= 13.5) { score += 0;  notes.push(`Procedures +${pg.toFixed(1)}%: in guide (13.5-15.5%)`); }
    else if (pg >= 12.5) { score += 4;  notes.push(`Procedures +${pg.toFixed(1)}%: below guide low — watch`); }
    else if (pg >= 12)   { score += 7;  notes.push(`Procedures +${pg.toFixed(1)}%: approaching erosion tripwire`); }
    else                 { score += 14; notes.push(`Procedures +${pg.toFixed(1)}%: EROSION TRIPWIRE (<12%) — check moat_status for competitor share evidence before concluding`); }
  }

  // dV system placements + dV5 upgrade-cycle mix
  if (isISRG && data.fundamentals?.dv_placements_qtr != null) {
    const dp = data.fundamentals.dv_placements_qtr;
    if (dp > 430)      { score += -3; notes.push(`dV placements ${dp}/qtr: capital cycle firing`); }
    else if (dp > 400) { score += -2; notes.push(`dV placements ${dp}/qtr: strong`); }
    else if (dp > 350) { score += 0;  notes.push(`dV placements ${dp}/qtr: normal`); }
    else if (dp > 300) { score += 2;  notes.push(`dV placements ${dp}/qtr: softening`); }
    else               { score += 5;  notes.push(`dV placements ${dp}/qtr: weak capital cycle`); }
  }
  if (isISRG && data.fundamentals?.dv5_mix_pct != null) {
    const dm = data.fundamentals.dv5_mix_pct;
    if (dm > 55)      { score += -3; notes.push(`dV5 mix ${dm.toFixed(0)}%: upgrade cycle firing`); }
    else if (dm > 50) { score += -2; notes.push(`dV5 mix ${dm.toFixed(0)}%: healthy upgrade demand`); }
    else if (dm > 40) { score += 0;  notes.push(`dV5 mix ${dm.toFixed(0)}%: normal`); }
    else              { score += 2;  notes.push(`dV5 mix ${dm.toFixed(0)}%: upgrade cycle slow`); }
  }

  // Ion — the second growth leg
  if (isISRG && data.fundamentals?.ion_procedure_growth_pct != null) {
    const ig = data.fundamentals.ion_procedure_growth_pct;
    if (ig > 35)      { score += -4; notes.push(`Ion procedures +${ig.toFixed(1)}%: second leg compounding`); }
    else if (ig > 30) { score += -3; notes.push(`Ion procedures +${ig.toFixed(1)}%: strong`); }
    else if (ig > 20) { score += -1; notes.push(`Ion procedures +${ig.toFixed(1)}%: healthy`); }
    else if (ig > 15) { score += 0;  notes.push(`Ion procedures +${ig.toFixed(1)}%: normal`); }
    else              { score += 3;  notes.push(`Ion procedures +${ig.toFixed(1)}%: second leg slowing`); }
  }

  // Recurring revenue share — the razor/blade annuity mix (~86% baseline)
  if (isISRG && data.fundamentals?.recurring_revenue_pct != null) {
    const rr = data.fundamentals.recurring_revenue_pct;
    if (rr >= 87)      { score += -3; notes.push(`Recurring ${rr.toFixed(0)}% of revenue: annuity mix strengthening`); }
    else if (rr >= 86) { score += -2; notes.push(`Recurring ${rr.toFixed(0)}% of revenue: baseline annuity intact`); }
    else if (rr >= 85) { score += 0;  notes.push(`Recurring ${rr.toFixed(0)}% of revenue: normal`); }
    else if (rr >= 84) { score += 2;  notes.push(`Recurring ${rr.toFixed(0)}% of revenue: mix softening`); }
    else               { score += 6;  notes.push(`Recurring ${rr.toFixed(0)}% of revenue: MIX WARNING (<84%) — annuity deteriorating`); }
  }

  // Instruments & accessories revenue growth — annuity health confirmation
  if (isISRG && data.fundamentals?.ia_revenue_growth_pct != null) {
    const ia = data.fundamentals.ia_revenue_growth_pct;
    if (ia > 18)      { score += -4; notes.push(`I&A revenue +${ia.toFixed(1)}%: annuity compounding`); }
    else if (ia > 15) { score += -2; notes.push(`I&A revenue +${ia.toFixed(1)}%: healthy`); }
    else if (ia > 12) { score += 0;  notes.push(`I&A revenue +${ia.toFixed(1)}%: normal`); }
    else if (ia > 10) { score += 2;  notes.push(`I&A revenue +${ia.toFixed(1)}%: slowing — early instrument-transition read?`); }
    else              { score += 5;  notes.push(`I&A revenue +${ia.toFixed(1)}%: weak — annuity pressure`); }
  }

  // Installed base growth — footprint compounding (~11,400 systems baseline)
  if (isISRG && data.fundamentals?.installed_base_yoy_pct != null) {
    const ib = data.fundamentals.installed_base_yoy_pct;
    if (ib > 12)      { score += -2; notes.push(`Installed base +${ib.toFixed(1)}% YoY: footprint compounding`); }
    else if (ib > 10) { score += -1; notes.push(`Installed base +${ib.toFixed(1)}% YoY: strong`); }
    else if (ib > 7)  { score += 0;  notes.push(`Installed base +${ib.toFixed(1)}% YoY: normal`); }
    else              { score += 2;  notes.push(`Installed base +${ib.toFixed(1)}% YoY: slowing`); }
  }

  // Non-GAAP op margin (ISRG ~37% baseline)
  if (isISRG && data.fundamentals?.op_margin_pct != null) {
    const om = data.fundamentals.op_margin_pct;
    if (om > 38)      { score += -3; notes.push(`ISRG op margin ${om.toFixed(1)}%: peak execution`); }
    else if (om > 36) { score += -1; notes.push(`ISRG op margin ${om.toFixed(1)}%: peer-best`); }
    else if (om > 34) { score += 0;  notes.push(`ISRG op margin ${om.toFixed(1)}%: normal`); }
    else if (om > 32) { score += 2;  notes.push(`ISRG op margin ${om.toFixed(1)}%: compressing (pricing/mix/tariff pressure)`); }
    else              { score += 6;  notes.push(`ISRG op margin ${om.toFixed(1)}%: significant compression`); }
  }

  // EPS revisions (ISRG trim threshold −2 per archetype config)
  if (isISRG && data.fundamentals?.eps_revisions_90d_pct != null) {
    const rev = data.fundamentals.eps_revisions_90d_pct;
    if (rev > 3)       { score += -6; notes.push(`EPS revs +${rev.toFixed(1)}% (90d): strong upward — positional tailwind`); }
    else if (rev > 1)  { score += -3; notes.push(`EPS revs +${rev.toFixed(1)}% (90d): upward`); }
    else if (rev > -2) { score += 0;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): stable`); }
    else if (rev > -4) { score += 4;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): downward — positional headwind`); }
    else               { score += 8;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): sharply downward — caution`); }
  }
  if (isISRG && data.fundamentals?.eps_revisions_30d_pct != null) {
    const r30 = data.fundamentals.eps_revisions_30d_pct;
    if (r30 > 1.5)     { score += -2; }
    else if (r30 < -2) { score += 2;  }
  }

  // ─── RDDT POSITIONAL (V8.3): AD GROWTH + ARPU + AUDIENCE + LEVERAGE ───────
  // XLC vs SPY 30d — ads sector factor bid
  if (isRDDT && data.factor_flow?.xlc_vs_spy_30d_pp != null) {
    const x = data.factor_flow.xlc_vs_spy_30d_pp;
    if (x > 2)       { score += -5; notes.push(`XLC +${x.toFixed(1)}pp vs SPY (30d): strong ads bid — RDDT tailwind`); }
    else if (x > 1)  { score += -2; notes.push(`XLC +${x.toFixed(1)}pp vs SPY (30d): ads bid active`); }
    else if (x < -2) { score += 3;  notes.push(`XLC ${x.toFixed(1)}pp vs SPY (30d): ads complex lagging`); }
    else if (x < -1) { score += 1;  }
  }

  // Advertising revenue growth — THE central operational metric for RDDT.
  // Eight consecutive quarters above 60% through Q2'26 (64% ad growth).
  // Deceleration off a larger base is EXPECTED; below 35% is the tripwire
  // where the referral bear case is actually landing rather than merely feared.
  if (isRDDT && data.fundamentals?.ad_revenue_growth_yoy_pct != null) {
    const ag = data.fundamentals.ad_revenue_growth_yoy_pct;
    if (ag > 65)       { score += -10; notes.push(`Ad revenue +${ag.toFixed(1)}%: accelerating — referral narrative refuted by the print`); }
    else if (ag > 55)  { score += -7;  notes.push(`Ad revenue +${ag.toFixed(1)}%: strong — engine intact`); }
    else if (ag > 45)  { score += -3;  notes.push(`Ad revenue +${ag.toFixed(1)}%: healthy deceleration off a larger base`); }
    else if (ag >= 35) { score += 0;   notes.push(`Ad revenue +${ag.toFixed(1)}%: moderating — expected, not alarming`); }
    else if (ag >= 30) { score += 5;   notes.push(`Ad revenue +${ag.toFixed(1)}%: approaching the deceleration tripwire`); }
    else               { score += 14;  notes.push(`Ad revenue +${ag.toFixed(1)}%: DECELERATION TRIPWIRE (<35%) — the bear case is landing, not merely feared`); }
  }

  // ARPU expansion — monetization density is the growth engine, since the
  // audience is already built. Stalling ARPU breaks the thesis faster than
  // stalling users would.
  if (isRDDT && data.fundamentals?.arpu_growth_yoy_pct != null) {
    const ar = data.fundamentals.arpu_growth_yoy_pct;
    if (ar > 35)       { score += -6; notes.push(`ARPU +${ar.toFixed(1)}%: monetization ramp firing`); }
    else if (ar > 30)  { score += -4; notes.push(`ARPU +${ar.toFixed(1)}%: strong ramp`); }
    else if (ar > 20)  { score += -1; notes.push(`ARPU +${ar.toFixed(1)}%: healthy`); }
    else if (ar >= 15) { score += 0;  notes.push(`ARPU +${ar.toFixed(1)}%: normal`); }
    else               { score += 8;  notes.push(`ARPU +${ar.toFixed(1)}%: RAMP STALLING (<15%) — the monetization thesis is the thesis`); }
  }

  // International ARPU gap — US vs RoW. A WIDE gap is runway, not weakness.
  if (isRDDT && data.fundamentals?.arpu_us != null && data.fundamentals?.arpu_row != null && data.fundamentals.arpu_row > 0) {
    const gap = data.fundamentals.arpu_us / data.fundamentals.arpu_row;
    if (gap > 4.5)      { score += -3; notes.push(`Intl ARPU gap ${gap.toFixed(1)}x (US $${data.fundamentals.arpu_us} vs RoW $${data.fundamentals.arpu_row}): long monetization runway intact`); }
    else if (gap > 3.5) { score += -1; notes.push(`Intl ARPU gap ${gap.toFixed(1)}x: runway intact`); }
    else                { score += 0;  notes.push(`Intl ARPU gap ${gap.toFixed(1)}x: narrowing — runway partly harvested`); }
  }

  // DAUq growth — audience. Contested variable: logged-out DAU is SEO-driven.
  if (isRDDT && data.fundamentals?.dauq_growth_yoy_pct != null) {
    const dg = data.fundamentals.dauq_growth_yoy_pct;
    if (dg > 18)      { score += -3; notes.push(`DAUq +${dg.toFixed(1)}%: audience compounding`); }
    else if (dg > 15) { score += -2; notes.push(`DAUq +${dg.toFixed(1)}%: strong`); }
    else if (dg > 10) { score += 0;  notes.push(`DAUq +${dg.toFixed(1)}%: normal`); }
    else if (dg >= 8) { score += 2;  notes.push(`DAUq +${dg.toFixed(1)}%: slowing`); }
    else              { score += 6;  notes.push(`DAUq +${dg.toFixed(1)}%: weak (<8%) — audience problem, check referral status`); }
  }

  // ⚠ Logged-out DAU: Reddit DISCONTINUED the logged-in/logged-out split from
  // Q3 2026. This block only fires on historical rows that still carry it, and
  // is deliberately NOT backfilled — the pipeline emits null rather than an
  // estimate. Reduced observability on the single most thesis-relevant metric
  // is itself information, surfaced as a note when the split is unavailable.
  if (isRDDT) {
    if (data.fundamentals?.logged_out_dau_growth_pct != null) {
      const lo = data.fundamentals.logged_out_dau_growth_pct;
      if (lo > 20)      { score += -3; notes.push(`Logged-out DAU +${lo.toFixed(1)}%: SEO funnel healthy`); }
      else if (lo > 10) { score += -1; notes.push(`Logged-out DAU +${lo.toFixed(1)}%: funnel intact`); }
      else if (lo >= 0) { score += 3;  notes.push(`Logged-out DAU +${lo.toFixed(1)}%: funnel flattening — referral pressure visible`); }
      else              { score += 10; notes.push(`Logged-out DAU ${lo.toFixed(1)}%: DECLINING — the Google-referral falsifier in the data`); }
    } else if (data.fundamentals?.dau_disclosure_status === "aggregate_only") {
      notes.push(`Logged-in/out DAU split: DISCONTINUED by the company (Q3 2026+) — cleanest referral read withdrawn; not estimated`);
    }
  }

  // Adjusted EBITDA margin — operating leverage landing (43% in Q2'26)
  if (isRDDT && data.fundamentals?.ebitda_margin_pct != null) {
    const em = data.fundamentals.ebitda_margin_pct;
    if (em > 45)      { score += -4; notes.push(`Adj EBITDA margin ${em.toFixed(1)}%: leverage compounding`); }
    else if (em > 42) { score += -2; notes.push(`Adj EBITDA margin ${em.toFixed(1)}%: strong`); }
    else if (em > 36) { score += 0;  notes.push(`Adj EBITDA margin ${em.toFixed(1)}%: normal`); }
    else if (em > 32) { score += 2;  notes.push(`Adj EBITDA margin ${em.toFixed(1)}%: compressing`); }
    else              { score += 6;  notes.push(`Adj EBITDA margin ${em.toFixed(1)}%: leverage reversing`); }
  }

  // FCF margin — cash conversion on a 90%+ gross margin, near-zero-capex model
  if (isRDDT && data.fundamentals?.fcf_margin_pct != null) {
    const fm = data.fundamentals.fcf_margin_pct;
    if (fm > 32)      { score += -3; notes.push(`FCF margin ${fm.toFixed(1)}%: cash conversion excellent`); }
    else if (fm > 28) { score += -2; notes.push(`FCF margin ${fm.toFixed(1)}%: strong`); }
    else if (fm > 20) { score += 0;  notes.push(`FCF margin ${fm.toFixed(1)}%: normal`); }
    else              { score += 3;  notes.push(`FCF margin ${fm.toFixed(1)}%: soft cash conversion`); }
  }

  // Next-quarter guide implied growth
  if (isRDDT && data.fundamentals?.guide_implied_growth_pct != null) {
    const gg = data.fundamentals.guide_implied_growth_pct;
    if (gg > 50)       { score += -4; notes.push(`Guide implies +${gg.toFixed(1)}% YoY: raise territory`); }
    else if (gg > 45)  { score += -2; notes.push(`Guide implies +${gg.toFixed(1)}% YoY: strong`); }
    else if (gg >= 40) { score += 0;  notes.push(`Guide implies +${gg.toFixed(1)}% YoY: in line`); }
    else if (gg >= 35) { score += 3;  notes.push(`Guide implies +${gg.toFixed(1)}% YoY: soft`); }
    else               { score += 6;  notes.push(`Guide implies +${gg.toFixed(1)}% YoY: guide-down territory`); }
  }

  // Stock-based comp trend — this is the DILUTION SOURCE for RDDT, tracked
  // positionally so the strategic dilution score has a leading indicator.
  if (isRDDT && data.fundamentals?.sbc_trend) {
    const sb = String(data.fundamentals.sbc_trend).toLowerCase();
    if (sb === "falling")     { score += -2; notes.push(`SBC trend falling — dilution pressure easing`); }
    else if (sb === "rising") { score += 2;  notes.push(`SBC trend rising — dilution pressure building (guided higher for Q3'26)`); }
  }

  // EPS revisions (RDDT thresholds +2 / -4 per archetype config — wider than
  // the compounders because consensus swings hard on a 60%-growth name)
  if (isRDDT && data.fundamentals?.eps_revisions_90d_pct != null) {
    const rev = data.fundamentals.eps_revisions_90d_pct;
    if (rev > 6)       { score += -6; notes.push(`EPS revs +${rev.toFixed(1)}% (90d): strong upward — positional tailwind`); }
    else if (rev > 2)  { score += -3; notes.push(`EPS revs +${rev.toFixed(1)}% (90d): upward`); }
    else if (rev > -4) { score += 0;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): stable`); }
    else if (rev > -8) { score += 4;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): downward — positional headwind`); }
    else               { score += 8;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): sharply downward — caution`); }
  }
  if (isRDDT && data.fundamentals?.eps_revisions_30d_pct != null) {
    const r30 = data.fundamentals.eps_revisions_30d_pct;
    if (r30 > 3)       { score += -2; }
    else if (r30 < -4) { score += 2;  }
  }

  // ─── MLM POSITIONAL (V8.4): PRICING + VOLUME + UNIT MARGIN + END MARKETS ───
  // ★ ARCHITECTURAL RULE FOR THIS ARCHETYPE: pricing and volume are SEPARATE
  //   signals with separate drivers and are never conflated. Pricing is
  //   structural, near-unconditional, and historically RISES in recessions
  //   because a local monopoly does not evaporate when demand softens. Volume
  //   is cyclical and policy-driven. A quarter with weak volume and intact
  //   pricing is a CYCLE datapoint. A quarter with intact volume and broken
  //   pricing is a THESIS datapoint. The score weights them accordingly.

  // XLB vs SPY 30d — materials sector factor bid
  if (isMLM && data.factor_flow?.xlb_vs_spy_30d_pp != null) {
    const x = data.factor_flow.xlb_vs_spy_30d_pp;
    if (x > 2)       { score += -5; notes.push(`XLB +${x.toFixed(1)}pp vs SPY (30d): strong materials bid — MLM tailwind`); }
    else if (x > 1)  { score += -2; notes.push(`XLB +${x.toFixed(1)}pp vs SPY (30d): materials bid active`); }
    else if (x < -2) { score += 3;  notes.push(`XLB ${x.toFixed(1)}pp vs SPY (30d): materials complex lagging`); }
    else if (x < -1) { score += 1;  }
  }

  // ★★ MIX-ADJUSTED ORGANIC PRICING — THE moat, measured directly, and the
  // single highest-weighted operational input in this archetype. Aggregates
  // have no exchange price anywhere in the world, so the ability to raise
  // mix-adjusted organic price IS the local-monopoly test. Below 1% is the
  // cleanest falsifier in the whole model and carries a thesis-level penalty.
  if (isMLM && data.fundamentals?.mix_adjusted_organic_pricing_pct != null) {
    const px = data.fundamentals.mix_adjusted_organic_pricing_pct;
    if (px > 5)        { score += -12; notes.push(`Mix-adjusted organic pricing +${px.toFixed(1)}%: moat compounding above trend`); }
    else if (px > 4)   { score += -9;  notes.push(`Mix-adjusted organic pricing +${px.toFixed(1)}%: strong — moat fully intact`); }
    else if (px > 2.5) { score += -4;  notes.push(`Mix-adjusted organic pricing +${px.toFixed(1)}%: healthy structural pricing`); }
    else if (px >= 1)  { score += 4;   notes.push(`Mix-adjusted organic pricing +${px.toFixed(1)}%: softening — below the mid-single-digit structural norm`); }
    else if (px >= 0)  { score += 18;  notes.push(`Mix-adjusted organic pricing +${px.toFixed(1)}%: PRICING POWER BREAK (<1%) — the moat is the pricing. THESIS-LEVEL.`); }
    else               { score += 28;  notes.push(`Mix-adjusted organic pricing ${px.toFixed(1)}%: NEGATIVE REAL PRICING — a local monopoly cutting price is a broken thesis, not a cycle`); }
  }

  // ⚠ REPORTED ASP IS DELIBERATELY NOT SCORED — Guardrail (b). It is
  // mix-contaminated during integration: Q2'26 printed -2% reported against
  // +3.7% organic mix-adjusted, the entire gap being acquisition and geographic
  // mix from the Quikrete and New Frontier assets. Scoring it manufactures a
  // pricing-power break that did not happen. Surfaced as a NOTE only.
  if (isMLM && data.fundamentals?.reported_asp_signal_status === "null_signal_mix_contaminated") {
    const rasp = data.fundamentals?.reported_asp_growth_pct;
    notes.push(`Reported ASP${rasp != null ? ` ${rasp >= 0 ? "+" : ""}${rasp.toFixed(1)}%` : ""}: NOT SCORED — mix-contaminated during M&A integration; mix-adjusted organic pricing is the signal`);
  }

  // ORGANIC VOLUME — the cycle read. ★ WEATHER GATE (Guardrail c) applies:
  // aggregates is the most weather-contaminated quarterly print in this book,
  // and a rain-suppressed quarter is not demand destruction. When
  // weather_impact_flag is "material_headwind" the penalty on a negative
  // reading is REMOVED entirely rather than merely reduced — a half-penalty
  // would still leak a false trim into the composite every wet quarter.
  if (isMLM && data.fundamentals?.organic_volume_growth_pct != null) {
    const ov = data.fundamentals.organic_volume_growth_pct;
    const weatherHit = data.fundamentals?.weather_impact_flag === "material_headwind";
    if (ov > 5)        { score += -8; notes.push(`Organic volume +${ov.toFixed(1)}%: cycle firing`); }
    else if (ov > 3)   { score += -5; notes.push(`Organic volume +${ov.toFixed(1)}%: strong`); }
    else if (ov > 1)   { score += -2; notes.push(`Organic volume +${ov.toFixed(1)}%: steady`); }
    else if (ov >= -2) { score += 0;  notes.push(`Organic volume ${ov >= 0 ? "+" : ""}${ov.toFixed(1)}%: flat — inside the normal band`); }
    else if (weatherHit) {
      score += 0;
      notes.push(`Organic volume ${ov.toFixed(1)}%: NEGATIVE but WEATHER-GATED (material headwind) — penalty removed. Rain is not demand destruction; check pricing instead.`);
    }
    else if (ov >= -5) { score += 6;  notes.push(`Organic volume ${ov.toFixed(1)}%: contracting with no weather explanation — cycle rolling`); }
    else               { score += 12; notes.push(`Organic volume ${ov.toFixed(1)}%: sharply contracting with no weather explanation`); }
  }

  // Aggregates cash gross profit per ton — the industry's cleanest unit-economics
  // measure, and the number that proves price is outrunning cost.
  if (isMLM && data.fundamentals?.cash_gross_profit_per_ton != null) {
    const gp = data.fundamentals.cash_gross_profit_per_ton;
    if (gp > 13)      { score += -7; notes.push(`Cash gross profit $${gp.toFixed(2)}/ton: unit economics compounding`); }
    else if (gp > 11) { score += -4; notes.push(`Cash gross profit $${gp.toFixed(2)}/ton: strong`); }
    else if (gp > 9)  { score += 0;  notes.push(`Cash gross profit $${gp.toFixed(2)}/ton: normal`); }
    else if (gp > 7)  { score += 5;  notes.push(`Cash gross profit $${gp.toFixed(2)}/ton: cost side winning`); }
    else              { score += 10; notes.push(`Cash gross profit $${gp.toFixed(2)}/ton: unit margin impaired`); }
  }

  // COGS per ton EX pass-through freight — the real cost read. Including
  // freight muddies it, since freight is a pass-through that inflates both
  // sides of the ledger.
  // ★ The price-minus-cost SPREAD is the margin read, not either leg alone. On a
  // per-ton basis ANY positive spread expands gross margin, so the bands must
  // credit sub-2pp spreads: Q2'26 printed +3.7% price against +2.1% cost — a
  // 1.6pp spread — and adjusted cash gross profit still rose 15%. An earlier
  // draft gated "margin expanding" at >2pp and refused to credit exactly that
  // quarter. Absolute COGS is the FALLBACK only, used when pricing is null.
  if (isMLM && data.fundamentals?.cogs_per_ton_growth_ex_freight_pct != null) {
    const cg = data.fundamentals.cogs_per_ton_growth_ex_freight_pct;
    const px = data.fundamentals?.mix_adjusted_organic_pricing_pct;
    if (px != null) {
      const sp = px - cg;
      if (sp > 2.5)     { score += -7; notes.push(`Pricing +${px.toFixed(1)}% vs COGS/ton ex-freight +${cg.toFixed(1)}%: price outrunning cost by ${sp.toFixed(1)}pp — margin expanding hard`); }
      else if (sp > 1)  { score += -5; notes.push(`Pricing +${px.toFixed(1)}% vs COGS/ton ex-freight +${cg.toFixed(1)}%: price outrunning cost by ${sp.toFixed(1)}pp — margin expanding`); }
      else if (sp > 0)  { score += -2; notes.push(`Pricing +${px.toFixed(1)}% vs COGS/ton ex-freight +${cg.toFixed(1)}%: price marginally ahead by ${sp.toFixed(1)}pp — margin stable to slightly up`); }
      else if (sp > -1) { score += 2;  notes.push(`Pricing +${px.toFixed(1)}% vs COGS/ton ex-freight +${cg.toFixed(1)}%: cost matching price (${sp.toFixed(1)}pp) — margin flat to slightly down`); }
      else              { score += 6;  notes.push(`Pricing +${px.toFixed(1)}% vs COGS/ton ex-freight +${cg.toFixed(1)}%: cost outrunning price by ${(-sp).toFixed(1)}pp — margin compressing`); }
    }
    else if (cg < 3)    { score += -2; notes.push(`COGS/ton ex-freight +${cg.toFixed(1)}%: cost discipline holding (pricing unavailable — spread not computable)`); }
    else if (cg > 5)    { score += 4;  notes.push(`COGS/ton ex-freight +${cg.toFixed(1)}%: cost inflation elevated (pricing unavailable — spread not computable)`); }
  }

  // Energy — the current margin culprit. Diesel is the swing input.
  if (isMLM && data.fundamentals?.energy_headwind) {
    const eh = String(data.fundamentals.energy_headwind).toLowerCase();
    if (eh === "tailwind")       { score += -4; notes.push(`Energy: TAILWIND — cost relief flowing to unit margin`); }
    else if (eh === "neutral")   { score += 0;  notes.push(`Energy: neutral`); }
    else if (eh === "moderate")  { score += 3;  notes.push(`Energy: moderate headwind — transitory input cost, not a moat issue`); }
    else if (eh === "severe")    { score += 6;  notes.push(`Energy: SEVERE headwind — margin pressure, but check whether pricing is still compounding`); }
  }

  // Adjusted EBITDA margin. The inventory step-up is a non-cash purchase-
  // accounting artifact and is annotated so the margin is not read as
  // operational deterioration.
  if (isMLM && data.fundamentals?.ebitda_margin_pct != null) {
    const em = data.fundamentals.ebitda_margin_pct;
    if (em > 35)      { score += -5; notes.push(`Adj EBITDA margin ${em.toFixed(1)}%: leverage compounding`); }
    else if (em > 33) { score += -3; notes.push(`Adj EBITDA margin ${em.toFixed(1)}%: strong`); }
    else if (em > 30) { score += 0;  notes.push(`Adj EBITDA margin ${em.toFixed(1)}%: normal`); }
    else if (em > 28) { score += 3;  notes.push(`Adj EBITDA margin ${em.toFixed(1)}%: compressing`); }
    else              { score += 7;  notes.push(`Adj EBITDA margin ${em.toFixed(1)}%: leverage reversing`); }
    const st = data.fundamentals?.inventory_step_up_charge_musd;
    if (st != null && st > 0) {
      notes.push(`⚠ Margin includes a $${st}M NON-CASH inventory step-up (purchase accounting) — strip before comparing to prior-year`);
    }
  }

  // End markets, scored separately. Infrastructure and heavy nonres (data
  // centers, power gen, warehouses) are the strong legs; residential is the
  // weak one and is weighted lightly — it is the smallest share of demand.
  if (isMLM && data.fundamentals?.infrastructure_demand) {
    const d = String(data.fundamentals.infrastructure_demand).toLowerCase();
    if (d === "strong")         { score += -5; notes.push(`Infrastructure demand: STRONG — the largest end market pulling`); }
    else if (d === "softening") { score += 5;  notes.push(`Infrastructure demand: SOFTENING — check federal authorization status`); }
  }
  if (isMLM && data.fundamentals?.heavy_nonres_demand) {
    const d = String(data.fundamentals.heavy_nonres_demand).toLowerCase();
    if (d === "strong")         { score += -4; notes.push(`Heavy nonres demand: STRONG — data centers/power gen/warehouses pulling`); }
    else if (d === "softening") { score += 4;  notes.push(`Heavy nonres demand: SOFTENING`); }
  }
  if (isMLM && data.fundamentals?.residential_demand) {
    const d = String(data.fundamentals.residential_demand).toLowerCase();
    if (d === "strong")         { score += -2; notes.push(`Residential demand: STRONG`); }
    else if (d === "softening") { score += 2;  notes.push(`Residential demand: SOFTENING — smallest of the three legs, weighted lightly`); }
  }

  // Guidance actions
  if (isMLM && data.fundamentals?.fy_revenue_guide_action) {
    const g = String(data.fundamentals.fy_revenue_guide_action).toLowerCase();
    if (g === "raised")   { score += -4; notes.push(`FY revenue guide: RAISED`); }
    else if (g === "cut") { score += 6;  notes.push(`FY revenue guide: CUT`); }
  }
  if (isMLM && data.fundamentals?.fy_ebitda_guide_action) {
    const g = String(data.fundamentals.fy_ebitda_guide_action).toLowerCase();
    if (g === "raised")        { score += -5; notes.push(`FY adj EBITDA guide: RAISED`); }
    else if (g === "reaffirmed") { score += 0; notes.push(`FY adj EBITDA guide: reaffirmed (conservative energy assumptions can hold this flat while revenue rises)`); }
    else if (g === "cut")      { score += 8;  notes.push(`FY adj EBITDA guide: CUT`); }
  }

  // EPS revisions — LIN-class thresholds (+1 / -2), tighter than RDDT's
  // +2/-4: consensus does not swing as hard on a 10%-growth industrial.
  if (isMLM && data.fundamentals?.eps_revisions_90d_pct != null) {
    const rev = data.fundamentals.eps_revisions_90d_pct;
    if (rev > 3)       { score += -6; notes.push(`EPS revs +${rev.toFixed(1)}% (90d): strong upward — positional tailwind`); }
    else if (rev > 1)  { score += -3; notes.push(`EPS revs +${rev.toFixed(1)}% (90d): upward`); }
    else if (rev > -2) { score += 0;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): stable`); }
    else if (rev > -5) { score += 4;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): downward — positional headwind`); }
    else               { score += 8;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): sharply downward — caution`); }
  }
  if (isMLM && data.fundamentals?.eps_revisions_30d_pct != null) {
    const r30 = data.fundamentals.eps_revisions_30d_pct;
    if (r30 > 2)       { score += -2; }
    else if (r30 < -2) { score += 2;  }
  }

  // ─── UBER POSITIONAL (V8.5): BOOKINGS + MOBILITY CANARY + MARGIN ON BOOKINGS ──
  // ★ ARCHITECTURAL RULE FOR THIS ARCHETYPE: operating momentum and AV supply
  //   structure are SEPARATE signals on separate clocks. Bookings, trips and
  //   margin print quarterly; AV supply changes on announcements that may not
  //   touch reported numbers for years. The one place they meet is the
  //   MOBILITY CANARY: Mobility bookings decelerating while Delivery holds is
  //   the specific fingerprint of supply routing around the network.
  //   All fundamentals below are null-safe (LLM-sourced — fetch emits nulls).

  // XLY vs SPY 30d — consumer factor bid
  if (isUBER && data.factor_flow?.xly_vs_spy_30d_pp != null) {
    const x = data.factor_flow.xly_vs_spy_30d_pp;
    if (x > 2)       { score += -4; notes.push(`XLY +${x.toFixed(1)}pp vs SPY (30d): strong consumer bid — UBER tailwind`); }
    else if (x > 1)  { score += -2; notes.push(`XLY +${x.toFixed(1)}pp vs SPY (30d): consumer bid active`); }
    else if (x < -2) { score += 3;  notes.push(`XLY ${x.toFixed(1)}pp vs SPY (30d): consumer complex lagging`); }
    else if (x < -1) { score += 1;  }
  }

  // Constant-currency gross bookings — the demand engine.
  if (isUBER && data.fundamentals?.gross_bookings_growth_cc_pct != null) {
    const gb = data.fundamentals.gross_bookings_growth_cc_pct;
    if (gb > 22)       { score += -8; notes.push(`Gross bookings +${gb.toFixed(1)}% cc: flywheel accelerating`); }
    else if (gb > 20)  { score += -6; notes.push(`Gross bookings +${gb.toFixed(1)}% cc: flywheel firing`); }
    else if (gb >= 15) { score += -2; notes.push(`Gross bookings +${gb.toFixed(1)}% cc: healthy`); }
    else if (gb >= 12) { score += 3;  notes.push(`Gross bookings +${gb.toFixed(1)}% cc: decelerating`); }
    else               { score += 8;  notes.push(`Gross bookings +${gb.toFixed(1)}% cc: demand engine weak`); }
  }

  // ★★ THE MOBILITY CANARY — the highest-weighted operational input in this
  // archetype and the cleanest falsifier in the model. Below 12% while Delivery
  // holds is the AV-disintermediation signature and carries a thesis-level
  // penalty. Below 12% with Delivery ALSO weak is a broad demand slowdown — real,
  // but a cycle datapoint, not the structural one. Delivery unknown is treated
  // as holding: the canary does not get the benefit of the doubt.
  if (isUBER && data.fundamentals?.mobility_gb_growth_cc_pct != null) {
    const mob = data.fundamentals.mobility_gb_growth_cc_pct;
    const del = data.fundamentals?.delivery_gb_growth_cc_pct;
    if (mob > 18)       { score += -6; notes.push(`Mobility bookings +${mob.toFixed(1)}% cc: CANARY INTACT — no visible AV leakage`); }
    else if (mob >= 12) { score += 2;  notes.push(`Mobility bookings +${mob.toFixed(1)}% cc: canary softening — watch, not yet a break`); }
    else if (del == null || del >= 12) {
      score += 20;
      notes.push(`Mobility bookings +${mob.toFixed(1)}% cc while Delivery ${del != null ? `+${del.toFixed(1)}%` : "unknown"}: CANARY BROKEN — the AV-disintermediation signature. THESIS-LEVEL.`);
    }
    else { score += 10; notes.push(`Mobility +${mob.toFixed(1)}% and Delivery +${del.toFixed(1)}% cc both below 12%: broad demand slowdown — a cycle read, not the AV signature`); }
  }

  if (isUBER && data.fundamentals?.trips_growth_pct != null) {
    const tg = data.fundamentals.trips_growth_pct;
    if (tg > 15)      { score += -3; notes.push(`Trips +${tg.toFixed(1)}%: engagement compounding`); }
    else if (tg < 10) { score += 4;  notes.push(`Trips +${tg.toFixed(1)}%: engagement slowing`); }
  }

  // Adj EBITDA as % of GROSS BOOKINGS — the margin read. Not % of revenue:
  // business-model changes move revenue without moving the economics.
  if (isUBER && data.fundamentals?.adj_ebitda_pct_gb != null) {
    const m = data.fundamentals.adj_ebitda_pct_gb;
    if (m > 5.0)       { score += -6; notes.push(`Adj EBITDA ${m.toFixed(1)}% of GB: operating leverage compounding`); }
    else if (m > 4.6)  { score += -3; notes.push(`Adj EBITDA ${m.toFixed(1)}% of GB: leverage intact`); }
    else if (m >= 4.3) { score += 0;  notes.push(`Adj EBITDA ${m.toFixed(1)}% of GB: flat`); }
    else               { score += 8;  notes.push(`Adj EBITDA ${m.toFixed(1)}% of GB: MARGIN REVERSAL — incentives, AV economics or mix eating leverage`); }
  }

  // Mobility segment OI — the profit pool AV supply would route around.
  if (isUBER && data.fundamentals?.mobility_segment_oi_growth_pct != null) {
    const so = data.fundamentals.mobility_segment_oi_growth_pct;
    if (so > 20)      { score += -3; notes.push(`Mobility segment OI +${so.toFixed(1)}%: profit pool expanding`); }
    else if (so < 5)  { score += 5;  notes.push(`Mobility segment OI ${so >= 0 ? "+" : ""}${so.toFixed(1)}%: profit pool stalling`); }
  }

  // ⚠ REPORTED REVENUE IS DELIBERATELY NOT SCORED — Guardrail (b). Business-
  // model changes cut Q2'26 revenue growth by 8pp and Mobility revenue rose 1%
  // on Mobility bookings up 22%. Surfaced as a NOTE only.
  if (isUBER && data.fundamentals?.revenue_signal_status === "null_signal_business_model_contaminated") {
    const rg = data.fundamentals?.reported_revenue_growth_pct;
    const bd = data.fundamentals?.business_model_drag_pp;
    notes.push(`Reported revenue${rg != null ? ` ${rg >= 0 ? "+" : ""}${rg.toFixed(1)}%` : ""}${bd != null ? ` (business-model drag ${bd.toFixed(1)}pp)` : ""}: NOT SCORED — constant-currency bookings are the signal`);
  }

  // Driver/courier incentive intensity — the near-term margin swing factor.
  if (isUBER && data.fundamentals?.driver_incentive_pressure) {
    const ip = String(data.fundamentals.driver_incentive_pressure).toLowerCase();
    if (ip === "elevated")    { score += 3;  notes.push(`Incentive pressure: ELEVATED — modest headwind; structural only if it persists two quarters`); }
    else if (ip === "easing") { score += -2; notes.push(`Incentive pressure: easing`); }
  }

  if (isUBER && data.fundamentals?.guide_vs_consensus) {
    const g = String(data.fundamentals.guide_vs_consensus).toLowerCase();
    if (g === "above")      { score += -4; notes.push(`Next-quarter guide: ABOVE consensus`); }
    else if (g === "below") { score += 4;  notes.push(`Next-quarter guide: BELOW consensus`); }
  }

  // EPS revisions — +2/−2 bands (between MLM's +1/−2 and RDDT's +2/−4).
  if (isUBER && data.fundamentals?.eps_revisions_90d_pct != null) {
    const rev = data.fundamentals.eps_revisions_90d_pct;
    if (rev > 4)       { score += -6; notes.push(`EPS revs +${rev.toFixed(1)}% (90d): strong upward — positional tailwind`); }
    else if (rev > 2)  { score += -3; notes.push(`EPS revs +${rev.toFixed(1)}% (90d): upward`); }
    else if (rev > -2) { score += 0;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): stable`); }
    else if (rev > -5) { score += 4;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): downward — positional headwind`); }
    else               { score += 8;  notes.push(`EPS revs ${rev.toFixed(1)}% (90d): sharply downward — caution`); }
  }
  if (isUBER && data.fundamentals?.eps_revisions_30d_pct != null) {
    const r30 = data.fundamentals.eps_revisions_30d_pct;
    if (r30 > 2)       { score += -2; }
    else if (r30 < -2) { score += 2;  }
  }

  // ─── CVX POSITIONAL (V8.6): PRODUCTION VS GUIDE + TCO CANARY + CAPITAL DISCIPLINE ──
  // ★ ARCHITECTURAL RULE FOR THIS ARCHETYPE: execution and the commodity are
  //   separate signals. Production, cost-out and capex are Chevron's; realized
  //   prices, cracks and revisions are the strip's. Only the first set scores
  //   here, and revisions only when the oil regime is ANCHORED.
  //   All fundamentals below are null-safe (LLM-sourced — fetch v4.20 emits nulls).
  if (isCVX) {
    const regP = resolveCVXRegime(data);
    const windfallP = regP.key === "dislocated" && regP.direction === "high";
    const fP = data.fundamentals || {};

    // XLE vs SPY 30d — sector factor (not a tailwind while it IS the windfall trade)
    if (data.factor_flow?.xle_vs_spy_30d_pp != null) {
      const x = data.factor_flow.xle_vs_spy_30d_pp;
      if (x > 2 && !windfallP)  { score += -2; notes.push(`XLE +${x.toFixed(1)}pp vs SPY (30d): energy bid — CVX tailwind`); }
      else if (x < -2)          { score += 2;  notes.push(`XLE ${x.toFixed(1)}pp vs SPY (30d): energy complex lagging`); }
    }

    // Production vs the FY26 guide (3,980–4,100 MBOED). ★ Guardrail (c): YoY is
    // context only — the Hess anniversary collapses it mechanically at Q3'26.
    if (fP.production_vs_guide) {
      const pg = String(fP.production_vs_guide).toLowerCase();
      if (pg === "above")       { score += -5; notes.push(`Production ABOVE the FY26 3,980–4,100 MBOED guide`); }
      else if (pg === "within") { score += -2; notes.push(`Production within the FY26 guide`); }
      else if (pg === "below")  { score += 8;  notes.push(`Production BELOW the FY26 guide ex-disruptions — execution miss`); }
    }
    if (fP.production_growth_yoy_pct != null) {
      notes.push(`Production YoY ${fP.production_growth_yoy_pct >= 0 ? "+" : ""}${fP.production_growth_yoy_pct.toFixed(1)}%: CONTEXT ONLY — Hess anniversary, not scored`);
    }

    // ★★ THE TCO / CPC CANARY — the highest-weighted operational input in this
    // archetype. TCO is ~$6B of Chevron-share FCF at $70 Brent (roughly a
    // quarter of normalized FCF) and exits through one pipeline to a terminal
    // near Novorossiysk. "broken" is a thesis-level penalty.
    if (fP.tco_canary_status) {
      const tc = String(fP.tco_canary_status).toLowerCase();
      if (tc === "intact")        { score += -3; notes.push(`TCO canary INTACT — CPC flowing, Tengiz at/near capacity`); }
      else if (tc === "degraded") { score += 6;  notes.push(`TCO canary DEGRADED — intermittent CPC suspensions or TCO downtime`); }
      else if (tc === "broken")   { score += 18; notes.push(`TCO canary BROKEN — CPC suspended >2 weeks or TCO materially curtailed. ~A quarter of normalized FCF at risk. THESIS-LEVEL.`); }
    }
    if (fP.cpc_export_status) {
      notes.push(`CPC exports: ${String(fP.cpc_export_status).toUpperCase()} (folded into the canary — not scored twice)`);
    }
    if (fP.guyana_status === "slipping") {
      score += 4; notes.push(`Guyana FPSO timing SLIPPING — growth leg delayed`);
    }

    // Capital discipline — capex vs the $18–19B FY26 guide and the $21B ceiling.
    if (fP.capex_vs_guide) {
      const cg = String(fP.capex_vs_guide).toLowerCase();
      if (cg === "low_end")       { score += -2; notes.push(`Capex tracking the LOW END of $18–19B — discipline intact`); }
      else if (cg === "high_end") { score += 2;  notes.push(`Capex tracking the high end of guide`); }
      else if (cg === "above")    { score += 8;  notes.push(`Capex ABOVE guide — the capital-discipline claim is slipping`); }
    }

    // Next-quarter buyback guide — whether the windfall reaches shareholders.
    if (fP.buyback_guide_trend) {
      const bt = String(fP.buyback_guide_trend).toLowerCase();
      const brentHot = regP.brent != null && regP.brent > 80;
      if (bt === "raised")    { score += -6; notes.push(`Buyback guide RAISED — windfall reaching shareholders, not just the balance sheet`); }
      else if (bt === "held") { notes.push(`Buyback guide held${brentHot ? " with Brent above $80 — windfall going to the balance sheet (accretive, not a signal)" : ""}`); }
      else if (bt === "cut")  { score += brentHot ? 8 : 4; notes.push(`Buyback guide CUT${brentHot ? " with Brent above $80 — the capital-return franchise is not converting" : ""}`); }
    }

    // ★ Guardrail (b) — single-quarter EPS is timing/working-capital contaminated.
    if (fP.quarterly_eps_signal_status === "null_signal_timing_contaminated") {
      notes.push(`Quarterly EPS: NULL SIGNAL — timing effects / working capital material this quarter`);
    }
    if (fP.crack_environment === "windfall") {
      notes.push(`Refining cracks: WINDFALL — feeds the strategic normalization, not a positional buy`);
    }

    // EPS revisions — scored ONLY in an anchored regime; elsewhere they track the strip.
    const revStatus = fP.revisions_signal_status ?? (regP.key === "anchored" ? "execution" : "commodity_driven");
    if (fP.eps_revisions_90d_pct != null) {
      const r90 = fP.eps_revisions_90d_pct;
      if (revStatus === "execution") {
        if (r90 > 3)       { score += -3; notes.push(`EPS revisions +${r90.toFixed(1)}% (90d): upward, execution-driven`); }
        else if (r90 < -3) { score += 3;  notes.push(`EPS revisions ${r90.toFixed(1)}% (90d): downward, execution-driven`); }
      } else {
        notes.push(`EPS revisions ${r90 >= 0 ? "+" : ""}${r90.toFixed(1)}% (90d): COMMODITY-DRIVEN [${regP.key}] — not scored`);
      }
    }

    if (windfallP) {
      notes.push(`Oil regime DISLOCATED-HIGH (Brent ${regP.deviationPct >= 0 ? "+" : ""}${regP.deviationPct}% vs the $70 deck): positional reads execution only`);
    }
  }

  // ─── NVDA POSITIONAL (V8.7): TWO CANARIES + BEAT VS GUIDE + SHARE CAPTURE + CASH CONVERSION ──
  // ★ ARCHITECTURAL RULE FOR THIS ARCHETYPE: the prints carry little information
  //   in expansion (14 straight beats), so positional scores the SECOND
  //   DERIVATIVE — gross margin vs guide, the customers' capex-guide trajectory,
  //   beat magnitude, share capture, receivables — and revisions only in a
  //   MODERATION regime (elsewhere they are the cycle talking).
  //   gross_margin_pct / beat_vs_guide_pct / big4_capex_growth_yoy_pct come from
  //   fetch v4.21 (per-print config and SEC filings); the rest is LLM-sourced and
  //   null-safe.
  if (isNVDA) {
    const regP = resolveNVDARegime(data);
    const covP = computeNVDACoverage(data);
    const anxietyP = regP.key === "expansion" && !(covP.ratio != null && !covP.partial && covP.ratio >= NVDA_COVERAGE_STRETCHED);
    const fP = data.fundamentals || {};
    const pP = data.positional || {};
    const pick = k => fP[k] ?? pP[k] ?? null;

    // SMH vs SPY 30d — factor (not a tailwind while it IS the AI trade in expansion)
    if (data.factor_flow?.smh_vs_spy_30d_pp != null) {
      const x = data.factor_flow.smh_vs_spy_30d_pp;
      if (x > 3 && regP.key !== "expansion") { score += -2; notes.push(`SMH +${x.toFixed(1)}pp vs SPY (30d): AI bid — NVDA tailwind`); }
      else if (x < -3)                       { score += 2;  notes.push(`SMH ${x.toFixed(1)}pp vs SPY (30d): rotation out of the AI trade`); }
    }

    // ★★ CANARY ONE — GROSS MARGIN vs the guide. Memory scarcity is the live
    // pressure (75.0% → 74.0% guide, the first guide-down of the cycle).
    // "broken" (<70%) is pricing power failing — thesis-level.
    const gm = nvdaGrossMargin(data);
    const gmCanary = pick("gross_margin_canary") ?? nvdaMarginCanary(gm);
    const gmGuide = pick("gross_margin_guide_pct");
    if (gmCanary) {
      const gmStr = gm != null ? ` ${gm.toFixed(1)}%` : "";
      if (gmCanary === "intact")        { score += -3; notes.push(`Gross margin canary INTACT${gmStr} (≥73%)`); }
      else if (gmCanary === "degraded") { score += 6;  notes.push(`Gross margin canary DEGRADED${gmStr} (70–73%) — memory scarcity eating the platform premium`); }
      else if (gmCanary === "broken")   { score += 18; notes.push(`Gross margin canary BROKEN${gmStr} (<70%) — pricing power failing. THESIS-LEVEL.`); }
    }
    if (gm != null && gmGuide != null && gm - gmGuide >= 1) {
      notes.push(`Gross margin guide ${gmGuide.toFixed(1)}% vs last actual ${gm.toFixed(1)}%: a GUIDE-DOWN of ${(gm - gmGuide).toFixed(1)}pp — folded into the canary, not scored twice`);
    }

    // ★★ CANARY TWO — the aggregate hyperscaler CAPEX-GUIDE TRAJECTORY (LLM
    // categorical from the four latest calls). One cut = trim; two = thesis-level.
    const traj = pick("capex_guide_trajectory");
    if (traj) {
      const t = String(traj).toLowerCase();
      if (t === "raised")    { score += -6; notes.push(`Hyperscaler capex guides RAISED${gmCanary === "intact" ? " with gross margin intact" : ""} — the cycle extending on the customers' own numbers`); }
      else if (t === "held") { notes.push(`Hyperscaler capex guides HELD${anxietyP ? " while coverage sits below 1.0 — the spend is being debt-funded (information, not a signal)" : ""}`); }
      else if (t === "cut")  { score += 8;  notes.push(`A hyperscaler CUT its capex guide — positional trim; a second cut is THESIS-LEVEL`); }
    }

    // Beat magnitude vs NVIDIA's own guide midpoint — the second derivative.
    const beat = pick("beat_vs_guide_pct");
    const beatAvg = pick("beat_vs_guide_avg_pct") ?? 8.1;
    const inflect = pick("beat_inflection_flag");
    if (beat != null) {
      if (inflect === true)     { score += 6;  notes.push(`Beat vs guide ${beat >= 0 ? "+" : ""}${beat.toFixed(1)}% (avg ${beatAvg}%): INFLECTION FLAG — the beat streak is narrowing to nothing${beat < 0 ? " (a MISS)" : ""}`); }
      else if (beat > beatAvg)  { score += -3; notes.push(`Beat vs guide +${beat.toFixed(1)}% (avg ${beatAvg}%): re-widening — demand outrunning supply`); }
      else                      { notes.push(`Beat vs guide +${beat.toFixed(1)}% (avg ${beatAvg}%): narrowing but above the 3% inflection line`); }
    }

    // Rubin ramp — the mix read (guided ~20% of Data Center for Q3 FY27).
    const rubin = pick("rubin_status");
    if (rubin === "slipping")    { score += 4; notes.push(`Vera Rubin ramp SLIPPING — the mix shift that carries FY28 is late`); }
    else if (rubin === "on_track" && pick("rubin_share_pct") != null) { notes.push(`Vera Rubin ${pick("rubin_share_pct")}% of Data Center, on track`); }

    // ★ Guardrail (b) — cash conversion. Single-quarter FCF is null during the
    // ramp; the receivables canary is the scored read.
    if (pick("quarterly_fcf_signal_status") === "null_signal_ramp_working_capital") {
      notes.push(`Quarterly FCF: NULL SIGNAL — inventory / receivables building ahead of Rubin; TTM FCF and the DSO trend carry the read`);
    }
    if (pick("receivables_canary_active") === true) {
      score += 6; notes.push(`RECEIVABLES CANARY: receivables outgrowing revenue two quarters running — stretched or vendor-financed customers`);
    } else if (pick("dso_trend") === "rising") {
      notes.push(`DSO rising${pick("dso_days") != null ? ` (${pick("dso_days")}d)` : ""} — one quarter; the canary needs two`);
    }

    // ★ Guardrail (f) — SHARE CAPTURE: NVDA Data Center YoY growth minus the
    // big-four's capex YoY growth (the latter computed from filings in fetch
    // v4.21). Two quarters negative = share loss to custom silicon / AMD.
    const dcG = pick("dc_revenue_growth_yoy_pct");
    const cxG = pick("big4_capex_growth_yoy_pct") ?? data.capex_coverage?.big4_capex_growth_yoy_pct ?? null;
    const scReported = pick("share_capture_pp");
    const sc = dcG != null && cxG != null ? +(dcG - cxG).toFixed(1) : scReported;
    const negQ = pick("share_capture_negative_quarters");
    if (sc != null) {
      if (sc < 0 && negQ != null && negQ >= 2) { score += 8; notes.push(`Share capture ${sc.toFixed(1)}pp, ${negQ} quarters negative — NVIDIA losing share of its customers' spend to custom silicon / AMD`); }
      else if (sc < 0)                        { score += 4; notes.push(`Share capture ${sc.toFixed(1)}pp: Data Center growing slower than the customers' capex — one quarter; two is a share-loss flag`); }
      else if (sc > 10)                       { score += -3; notes.push(`Share capture +${sc.toFixed(1)}pp: NVIDIA taking a growing share of customer capex`); }
      else                                    { notes.push(`Share capture +${sc.toFixed(1)}pp: holding share`); }
    }

    // Supply — memory / CoWoS. Feeds the gross-margin canary; not scored twice.
    if (pick("supply_status") === "constrained") {
      notes.push(`Supply CONSTRAINED (HBM / CoWoS) — the margin pressure is already in canary one`);
    }

    // ★ Guardrail (d) — China is an option. Revenue that appears is a small positive.
    const china = pick("china_dc_revenue_last_q_busd");
    if (china != null && china > 0) { score += -2; notes.push(`China Data Center revenue $${china}B recognized — the option exercised; zero was in the guide`); }
    if (pick("china_headline_class") === "enforcement_legal") {
      notes.push(`China headline: ENFORCEMENT / LEGAL (Megaspeed, Blackwell-loophole, smuggling) — reported, not a positional signal`);
    }

    // Financed demand — strategic owns the discount; positional notes it.
    const fin = pick("financed_demand_share_pct");
    if (fin != null && fin > 15) notes.push(`Financed-demand share ${fin.toFixed(0)}% of revenue — quality discount applied in strategic`);

    // EPS revisions — scored ONLY in a moderation regime; elsewhere they are the cycle.
    const revStatus = pick("revisions_signal_status") ?? (regP.key === "moderation" ? "execution" : "cycle_driven");
    if (pick("eps_revisions_90d_pct") != null) {
      const r90 = pick("eps_revisions_90d_pct");
      if (revStatus === "execution") {
        if (r90 > 3)       { score += -3; notes.push(`EPS revisions +${r90.toFixed(1)}% (90d): upward, execution-driven [moderation]`); }
        else if (r90 < -3) { score += 3;  notes.push(`EPS revisions ${r90.toFixed(1)}% (90d): downward, execution-driven [moderation]`); }
      } else {
        notes.push(`EPS revisions ${r90 >= 0 ? "+" : ""}${r90.toFixed(1)}% (90d): CYCLE-DRIVEN [${regP.key}] — not scored`);
      }
    }

    if (anxietyP) {
      notes.push(`Cycle regime EXPANSION${regP.growthPct != null ? ` (guided +${regP.growthPct}% sequential)` : ""} with coverage ${covP.ratio ?? "?"}x${covP.partial ? " (partial)" : ""}: positional reads the canaries only`);
    } else if (regP.key === "base") {
      notes.push(`Cycle regime driver ${regP.stale ? "STALE (guide predates the last print)" : "missing"} — base triple; positional reads the canaries only`);
    }
  }

  // ─── JPM POSITIONAL (V8.8): JAWS + TWO CANARIES + CAPITAL DEPLOYMENT, EVERY MOVE CLASSIFIED ──
  // ★ ARCHITECTURAL RULE FOR THIS ARCHETYPE: a bank's headline numbers mislead
  //   in both directions, so nothing here is read on sight. NII is scored
  //   EX-MARKETS only (B); expense growth is scored only through the jaws and
  //   only when returns are eroding (D); a CET1 decline and a reserve build are
  //   CLASSIFIED before they count (C, E); Markets and IB fees are reported and
  //   never extrapolated; reported EPS is not scored (A).
  //   Everything below is LLM-sourced and null-safe — the engine's fetch-only
  //   data carries the factor read and the regime, not the prints.
  if (isJPM) {
    const regP = resolveJPMRegime(data, macro);
    const fP = data.fundamentals || {};
    const pP = data.positional || {};
    const pick = k => fP[k] ?? pP[k] ?? null;

    // KBWB vs SPY 30d — the bank factor.
    if (data.factor_flow?.kbwb_vs_spy_30d_pp != null) {
      const x = data.factor_flow.kbwb_vs_spy_30d_pp;
      if (x > JPM_BANK_FACTOR_PP)       { score += -2; notes.push(`KBWB +${x.toFixed(1)}pp vs SPY (30d): bank bid — JPM tailwind`); }
      else if (x < -JPM_BANK_FACTOR_PP) { score += 2;  notes.push(`KBWB ${x.toFixed(1)}pp vs SPY (30d): rotation out of banks`); }
    }

    // ★ GUARDRAIL B — NII EX-MARKETS only. Markets NII is trading funding that
    // nets against Markets revenue; total NII is reported and never scored.
    const niiTrend = pick("nii_guide_trend");
    if (niiTrend) {
      const t = String(niiTrend).toLowerCase();
      if (t === "raised")    { score += -5; notes.push(`NII ex-Markets guide RAISED — the core earnings read improving`); }
      else if (t === "held") { notes.push(`NII ex-Markets guide HELD`); }
      else if (t === "cut")  { score += 8;  notes.push(`NII ex-Markets guide CUT — the deposit franchise repricing against the bank`); }
    }
    const niiX = pick("nii_ex_markets_growth_yoy_pct");
    if (niiX != null) {
      if (niiX > 5)      { score += -2; notes.push(`NII ex-Markets +${niiX.toFixed(1)}% YoY: growing`); }
      else if (niiX < 0) { score += 4;  notes.push(`NII ex-Markets ${niiX.toFixed(1)}% YoY: contracting`); }
      else               { notes.push(`NII ex-Markets +${niiX.toFixed(1)}% YoY: flat to modest`); }
    }
    if (pick("nii_total_last_q_busd") != null) notes.push(`Total NII $${pick("nii_total_last_q_busd")}B: includes Markets funding — reported, NOT SCORED (Guardrail B)`);

    // ★ GUARDRAIL D — THE JAWS, through the investment-spend gate. JPM always
    // guides expense up; spending while earning 20% is the franchise working.
    // Negative jaws are penalized only when core ROTCE has eroded below 18.5%.
    const sg = jpmInvestmentSpendGate(data);
    if (sg.state) {
      const jStr = [sg.actualPp != null ? `actual ${sg.actualPp >= 0 ? "+" : ""}${sg.actualPp}pp` : null, sg.guidedPp != null ? `guided ${sg.guidedPp >= 0 ? "+" : ""}${sg.guidedPp}pp` : null].filter(Boolean).join(", ");
      if (sg.state === "positive_jaws")        { score += -3; notes.push(`Jaws ${jStr}: positive operating leverage`); }
      else if (sg.state === "returns_eroding") { score += 8;  notes.push(`Jaws ${jStr} with core ROTCE ${sg.core}% BELOW ${JPM_ROTCE_EROSION_FLOOR_PCT}% — investment spend no longer covered by returns. Penalized (Guardrail D).`); }
      else if (sg.state === "franchise_intact") { notes.push(`Jaws ${jStr} with core ROTCE ${sg.core}% ≥ ${JPM_ROTCE_EROSION_FLOOR_PCT}%: investment spend at above-target returns — NOT penalized (Guardrail D)`); }
      else                                     { notes.push(`Jaws ${jStr}, core ROTCE unknown — NOT penalized until returns are shown to be eroding (Guardrail D)`); }
    }
    const expTrend = pick("expense_guide_trend");
    if (expTrend && String(expTrend).toLowerCase() === "raised") notes.push(`Expense guide RAISED: read only through the jaws above — never scored on its own`);

    // ★★ CANARY ONE — card net charge-offs against the full-year guide.
    const card = jpmCardCanary(data);
    if (card.state) {
      const cStr = card.nco != null && card.guide != null ? ` ${card.nco.toFixed(2)}% vs ~${card.guide.toFixed(1)}% guide` : "";
      if (card.state === "intact")        { score += -3; notes.push(`Card NCO canary INTACT${cStr}`); }
      else if (card.state === "degraded") { score += 6;  notes.push(`Card NCO canary DEGRADED${cStr} (>25bp over guide) — confirm over two quarters; Q1/Q2 run seasonally high`); }
      else if (card.state === "broken")   { score += 16; notes.push(`Card NCO canary BROKEN${cStr} (>50bp over guide) — consumer credit turning. THESIS-LEVEL.`); }
    }

    // ★★ CANARY TWO — CET1 buffer over JPM's STATED requirement (Guardrail C:
    // never a sector headline about capital relief).
    const buf = jpmBufferCanary(data);
    if (buf.state) {
      const bStr = buf.bufferBp != null ? ` ${buf.bufferBp}bp over requirement` : "";
      if (buf.state === "intact")        { score += -2; notes.push(`CET1 buffer canary INTACT${bStr} (≥${JPM_BUFFER_COMFORT_BP}bp)`); }
      else if (buf.state === "degraded") { score += 5;  notes.push(`CET1 buffer canary DEGRADED${bStr} (${JPM_BUFFER_FLOOR_BP}–${JPM_BUFFER_COMFORT_BP}bp) — deployment capacity narrowing`); }
      else if (buf.state === "broken")   { score += 14; notes.push(`CET1 buffer canary BROKEN${bStr} (<${JPM_BUFFER_FLOOR_BP}bp) — the fortress is not one. THESIS-LEVEL.`); }
    }

    // ★ GUARDRAIL C — a CET1 decline is CLASSIFIED. RWA growth from lending is
    // deployment; only losses are deterioration.
    const cetClass = pick("cet1_change_class");
    if (cetClass === "losses")       { score += 6; notes.push(`CET1 change classed LOSSES — capital consumed by credit or marks. Deterioration.`); }
    else if (cetClass)               { notes.push(`CET1 change classed ${String(cetClass).toUpperCase()} — not deterioration (Guardrail C)`); }

    // ★ GUARDRAIL E — a reserve build is CLASSIFIED. Prudence is a franchise
    // signal; only a specific credit problem is deterioration.
    const resClass = pick("reserve_build_class");
    if (resClass === "specific_credit") { score += 6; notes.push(`Reserve build classed SPECIFIC CREDIT — a named exposure, not prudence. Deterioration.`); }
    else if (resClass && resClass !== "none") { notes.push(`Reserve ${resClass === "release" ? "RELEASE" : `build classed ${String(resClass).toUpperCase()}`} — not scored as deterioration (Guardrail E)`); }

    // Capital deployment — the catalyst. A pause with the buffer comfortable is
    // the catalyst absent; a pause with the buffer narrowing is prudence.
    const pace = pick("buyback_pace");
    if (pace) {
      const p = String(pace).toLowerCase();
      if (p === "accelerating")  { score += -4; notes.push(`Net repurchases ACCELERATING — excess capital being returned`); }
      else if (p === "steady")   { notes.push(`Net repurchases steady`); }
      else if (p === "slowing")  { score += 1;  notes.push(`Net repurchases slowing`); }
      else if (p === "paused")   {
        if (buf.state === "degraded" || buf.state === "broken") notes.push(`Net repurchases PAUSED with the CET1 buffer ${buf.state} — prudence, not scored twice`);
        else { score += 3; notes.push(`Net repurchases PAUSED${pick("excess_capital_busd") != null ? ` with ~$${pick("excess_capital_busd")}B of stated excess capital` : ""} — the deployment catalyst is absent`); }
      }
    }

    // EPS revisions — a cut driven by a raised EXPENSE guide is Guardrail D
    // again: not scored while the franchise earns above 18.5%.
    const r90 = pick("eps_revisions_90d_pct");
    if (r90 != null) {
      const driver = pick("revisions_driver");
      if (driver === "expense_guide" && r90 < 0 && sg.state !== "returns_eroding") {
        notes.push(`EPS revisions ${r90.toFixed(1)}% (90d): driven by the expense guide — investment spend, NOT scored (Guardrail D)`);
      } else if (r90 > 3)  { score += -3; notes.push(`EPS revisions +${r90.toFixed(1)}% (90d): upward`); }
      else if (r90 < -3)   { score += 3;  notes.push(`EPS revisions ${r90.toFixed(1)}% (90d): downward${driver ? ` (${driver})` : ""}`); }
    }

    // Markets and IB fees — reported, never extrapolated.
    const mk = pick("markets_revenue_growth_yoy_pct"), ib = pick("ib_fees_growth_yoy_pct");
    if (mk != null || ib != null) notes.push(`Markets ${mk != null ? `${mk >= 0 ? "+" : ""}${mk}%` : "—"} / IB fees ${ib != null ? `${ib >= 0 ? "+" : ""}${ib}%` : "—"} YoY: reported, never extrapolated — not scored`);

    // ★ GUARDRAIL A — significant items.
    const sig = pick("significant_items_last_q_busd");
    if (sig != null && sig !== 0) notes.push(`Significant items $${sig}B last quarter: reported EPS not scored — core only (Guardrail A)`);

    if (regP.key === "stress")     notes.push(`Credit regime ${jpmRegimeTag(regP)}: the prints are the cycle talking — positional carries 30%`);
    else if (regP.key === "base")  notes.push(`Credit regime driver missing — base triple`);
  }

  return { score: clamp(score), notes };
}

// ─── STRATEGIC LAYER (long-term valuation) ──────────────────────────────────
export function scoreStrategic(data, macro) {
  let score = 0;
  const notes = [];

  const archetype = data._archetype || "";
  const isCyclical = CYCLICAL_ARCHETYPES.has(archetype);
  const isIBIT = archetype === "momentum_store_of_value";
  const isASML = archetype === "secular_growth_monopoly";
  const isENB = archetype === "dividend_compounder";                        // (RETAINED — dead code since V8.6, historical re-scoring)
  const isAMKBY = archetype === "cyclical_trade_bellwether";
  const isETHA = archetype === "high_beta_crypto";
  const isKOF = archetype === "em_dividend_growth";
  const isGLNCY = archetype === "diversified_commodity_trader";
  const isPBRA = archetype === "em_state_oil_dividend";                     // (RETAINED — dead code since V8.5, historical re-scoring)
  const isLIN = archetype === "oligopoly_quality_compounder";
  const isMSFT = archetype === "ai_infra_quality_compounder";
  const isLHX = archetype === "defense_prime_backlog_compounder";
  const isTMO = archetype === "life_sciences_quality_compounder";
  const isNOW = archetype === "ai_workflow_quality_compounder";            // ← V7.6 (RETAINED — dead code since V8.8, historical re-scoring)
  const isMA = archetype === "payments_network_quality_compounder";        // ← V8.2
  const isISRG = archetype === "surgical_robotics_moat_compounder";        // ← V8.2
  const isRDDT = archetype === "hypergrowth_platform_monetizer";           // ← V8.3 (RETAINED — dead code, historical re-scoring)
  const isMLM = archetype === "reserve_moat_infrastructure_compounder";     // ← V8.4
  const isUBER = archetype === "marketplace_demand_aggregator";             // ← V8.5
  const isCVX = archetype === "integrated_major_capital_returner";          // ← V8.6
  const isNVDA = archetype === "ai_compute_platform_cycle_leader";          // ← V8.7
  const isJPM = archetype === "fortress_franchise_capital_compounder";      // ← V8.8

  if (isIBIT) {
    const phaseInfo = getHalvingPhase();
    const phase = phaseInfo.phase;
    if (phase === "early_expansion")        { score += 0; notes.push(`Cycle: month ${phaseInfo.months} (${phase}) — no phase bias`); }
    else if (phase === "mid_expansion")     { score += 0; notes.push(`Cycle: month ${phaseInfo.months} (${phase}) — no phase bias`); }
    else if (phase === "extended_expansion") { score += 3; notes.push(`Cycle: month ${phaseInfo.months} (${phase}) — mild maturity tilt`); }
    else                                    { score += 5; notes.push(`Cycle: month ${phaseInfo.months} (${phase}) — maturity tilt`); }

    const vix = macro?.vix;
    if (vix != null) {
      if (vix > 40)      { score += -10; notes.push(`VIX ${vix}: macro panic — BTC contrarian buy`); }
      else if (vix > 30) { score += -5;  notes.push(`VIX ${vix}: macro fear — BTC buy bias`); }
      else if (vix < 12) { score += 3;   notes.push(`VIX ${vix}: extreme complacency — marginal caution`); }
    }
    const tips = macro?.tips10y;
    if (tips != null) {
      if (tips < 0)        { score += -5; notes.push(`TIPS ${tips}%: accommodative — BTC tailwind`); }
      else if (tips > 2.5) { score += 3;  notes.push(`TIPS ${tips}%: restrictive — mild BTC headwind`); }
    }
    return { score: clamp(score), notes };
  }

  if (isENB) {
    const pe = data.valuation?.trailingPE;
    if (pe != null && pe > 0) {
      if (pe < 14)       { score += -10; notes.push(`ENB P/E ${pe.toFixed(1)}x: cheap for infrastructure`); }
      else if (pe < 18)  { score += -5;  notes.push(`ENB P/E ${pe.toFixed(1)}x: below normal`); }
      else if (pe <= 24) { score += 0;   notes.push(`ENB P/E ${pe.toFixed(1)}x: normal range`); }
      else if (pe < 28)  { score += 3;   notes.push(`ENB P/E ${pe.toFixed(1)}x: slightly rich`); }
      else               { score += 8;   notes.push(`ENB P/E ${pe.toFixed(1)}x: rich for infrastructure`); }
    }
    const dy = data.valuation?.dividendYield;
    if (dy != null && dy > 0) {
      if (dy > 8)        { score += -15; notes.push(`ENB yield ${dy}%: very high — deeply discounted`); }
      else if (dy > 7.5) { score += -10; notes.push(`ENB yield ${dy}%: high — historically attractive`); }
      else if (dy > 7)   { score += -5;  notes.push(`ENB yield ${dy}%: above average`); }
      else if (dy > 6)   { score += 0;   notes.push(`ENB yield ${dy}%: normal range`); }
      else if (dy > 5.5) { score += 3;   notes.push(`ENB yield ${dy}%: below average — getting rich`); }
      else if (dy > 5)   { score += 8;   notes.push(`ENB yield ${dy}%: low — yield compression`); }
      else               { score += 12;  notes.push(`ENB yield ${dy}%: historically low — expensive`); }
    }
    const tips = macro?.tips10y;
    if (tips != null) {
      if (tips > 3)        { score += 10;  notes.push(`TIPS ${tips}%: very restrictive — strong headwind for yield stocks`); }
      else if (tips > 2.5) { score += 6;   notes.push(`TIPS ${tips}%: restrictive — yield stock headwind`); }
      else if (tips > 2)   { score += 3;   notes.push(`TIPS ${tips}%: mildly restrictive`); }
      else if (tips < 0)   { score += -10; notes.push(`TIPS ${tips}%: accommodative — yield stocks shine`); }
      else if (tips < 0.5) { score += -5;  notes.push(`TIPS ${tips}%: very low real rates — ENB yield attractive`); }
      else if (tips < 1)   { score += -3;  notes.push(`TIPS ${tips}%: low real rates`); }
    }
    if (macro?.spread_2s10s != null) {
      const spread = macro.spread_2s10s;
      if (spread > 100)      { score += -5; notes.push(`2s10s +${spread}bps: steep curve — rate cut regime, ENB tailwind`); }
      else if (spread > 50)  { score += -3; notes.push(`2s10s +${spread}bps: steepening — mildly positive for ENB`); }
      else if (spread > -30) { score += 0;  notes.push(`2s10s ${spread}bps: normal range`); }
      else if (spread > -75) { score += 5;  notes.push(`2s10s ${spread}bps: inverted — rate risk headwind`); }
      else                   { score += 8;  notes.push(`2s10s ${spread}bps: deeply inverted — yield stocks under pressure`); }
    }
    const vix = macro?.vix;
    if (vix != null) {
      if (vix > 35)      { score += -5; notes.push(`VIX ${vix}: panic — ENB defensive quality, mild buy`); }
      else if (vix > 25) { score += -2; notes.push(`VIX ${vix}: elevated fear — ENB as safe haven`); }
    }
    return { score: clamp(score), notes };
  }

  if (isAMKBY) {
    const pe = data.valuation?.trailingPE;
    if (pe != null && pe > 0) {
      if (pe > 100)     { score += -25; notes.push(`AMKBY P/E ${pe.toFixed(0)}x: deep trough — shipping buy`); }
      else if (pe > 50) { score += -18; notes.push(`AMKBY P/E ${pe.toFixed(0)}x: trough earnings — cyclical buy`); }
      else if (pe > 25) { score += -8;  notes.push(`AMKBY P/E ${pe.toFixed(0)}x: below-trend — recovery territory`); }
      else if (pe > 12) { score += 0;   notes.push(`AMKBY P/E ${pe.toFixed(0)}x: mid-cycle`); }
      else if (pe > 6)  { score += 10;  notes.push(`AMKBY P/E ${pe.toFixed(0)}x: above-trend — peak risk`); }
      else if (pe > 3)  { score += 18;  notes.push(`AMKBY P/E ${pe.toFixed(0)}x: peak earnings — shipping trim`); }
      else              { score += 25;  notes.push(`AMKBY P/E ${pe.toFixed(0)}x: super-peak — max trim`); }
    }
    const pb = data.valuation?.priceToBook;
    if (pb != null && pb > 0) {
      if (pb < 0.5)      { score += -20; notes.push(`AMKBY P/B ${pb.toFixed(2)}: near scrap value — strong buy`); }
      else if (pb < 0.7) { score += -15; notes.push(`AMKBY P/B ${pb.toFixed(2)}: below replacement cost — buy`); }
      else if (pb < 0.9) { score += -8;  notes.push(`AMKBY P/B ${pb.toFixed(2)}: below book — value territory`); }
      else if (pb < 1.2) { score += -3;  notes.push(`AMKBY P/B ${pb.toFixed(2)}: near book`); }
      else if (pb < 1.8) { score += 0;   notes.push(`AMKBY P/B ${pb.toFixed(2)}: normal`); }
      else if (pb < 2.5) { score += 5;   notes.push(`AMKBY P/B ${pb.toFixed(2)}: above book — cycle pricing in`); }
      else               { score += 10;  notes.push(`AMKBY P/B ${pb.toFixed(2)}: premium — late cycle risk`); }
    }
    const dy = data.valuation?.dividendYield;
    if (dy != null && dy > 0) {
      if (dy > 8)      { score += -8; notes.push(`AMKBY yield ${dy}%: very high — cyclical trough?`); }
      else if (dy > 5) { score += -4; notes.push(`AMKBY yield ${dy}%: attractive`); }
      else if (dy > 3) { score += -2; notes.push(`AMKBY yield ${dy}%: moderate`); }
    }
    if (macro?.hy_oas != null) {
      const oas = macro.hy_oas;
      if (oas < 300)      { score += -3; notes.push(`HY OAS ${oas}bps: tight — healthy trade environment`); }
      else if (oas < 400) { score += 0;  notes.push(`HY OAS ${oas}bps: normal`); }
      else if (oas < 500) { score += 5;  notes.push(`HY OAS ${oas}bps: widening — trade contraction risk`); }
      else if (oas < 700) { score += 10; notes.push(`HY OAS ${oas}bps: stressed — trade headwind`); }
      else                { score += 15; notes.push(`HY OAS ${oas}bps: crisis — shipping demand at risk`); }
    }
    if (macro?.gscpi != null) {
      const g = macro.gscpi;
      if (g > 2.5)       { score += 5;   notes.push(`GSCPI ${g}: extreme disruption — rate surge unsustainable?`); }
      else if (g > 1.5)  { score += 3;   notes.push(`GSCPI ${g}: stressed — high rates but disruption risk`); }
      else if (g > 0.5)  { score += 0;   notes.push(`GSCPI ${g}: above average — healthy freight demand`); }
      else if (g > -0.5) { score += 0;   notes.push(`GSCPI ${g}: normal`); }
      else if (g > -1.0) { score += -3;  notes.push(`GSCPI ${g}: below average — freight weakness`); }
      else               { score += -8;  notes.push(`GSCPI ${g}: deeply negative — freight trough, contrarian buy?`); }
    }
    const vix = macro?.vix;
    if (vix != null) {
      if (vix > 35)      { score += -5; notes.push(`VIX ${vix}: panic — global trade fear, contrarian buy`); }
      else if (vix > 25) { score += -2; notes.push(`VIX ${vix}: elevated fear`); }
      else if (vix < 12) { score += 3;  notes.push(`VIX ${vix}: complacency`); }
    }
    return { score: clamp(score), notes };
  }

  if (isETHA) {
    const vix = macro?.vix;
    if (vix != null) {
      if (vix > 40)      { score += -12; notes.push(`VIX ${vix}: panic — ETH contrarian buy (high-beta)`); }
      else if (vix > 30) { score += -8;  notes.push(`VIX ${vix}: high fear — ETH buy bias`); }
      else if (vix > 25) { score += -3;  notes.push(`VIX ${vix}: elevated fear`); }
      else if (vix < 12) { score += 5;   notes.push(`VIX ${vix}: extreme complacency — ETH vulnerable`); }
      else if (vix < 14) { score += 3;   notes.push(`VIX ${vix}: low vol complacency`); }
    }
    const tips = macro?.tips10y;
    if (tips != null) {
      if (tips > 2.5)      { score += 6;  notes.push(`TIPS ${tips}%: restrictive — ETH headwind`); }
      else if (tips > 2)   { score += 3;  notes.push(`TIPS ${tips}%: mildly restrictive`); }
      else if (tips < 0)   { score += -8; notes.push(`TIPS ${tips}%: accommodative — ETH tailwind`); }
      else if (tips < 0.5) { score += -4; notes.push(`TIPS ${tips}%: low real rates — risk assets favored`); }
    }
    if (macro?.hy_oas != null) {
      const oas = macro.hy_oas;
      if (oas < 300)      { score += -5; notes.push(`HY OAS ${oas}bps: tight — risk-on, ETH tailwind`); }
      else if (oas < 400) { score += 0;  notes.push(`HY OAS ${oas}bps: normal`); }
      else if (oas < 500) { score += 8;  notes.push(`HY OAS ${oas}bps: widening — ETH headwind`); }
      else if (oas < 700) { score += 15; notes.push(`HY OAS ${oas}bps: stressed — ETH at risk`); }
      else                { score += 22; notes.push(`HY OAS ${oas}bps: crisis — ETH high-beta pain`); }
    }
    return { score: clamp(score), notes };
  }

  if (isKOF) {
    const pe = data.valuation?.trailingPE;
    if (pe != null && pe > 0) {
      if (pe < 10)       { score += -15; notes.push(`KOF P/E ${pe.toFixed(1)}x: deep value — rare for staples`); }
      else if (pe < 13)  { score += -8;  notes.push(`KOF P/E ${pe.toFixed(1)}x: value territory`); }
      else if (pe < 15)  { score += -3;  notes.push(`KOF P/E ${pe.toFixed(1)}x: below normal`); }
      else if (pe <= 22) { score += 0;   notes.push(`KOF P/E ${pe.toFixed(1)}x: normal LatAm bottler range`); }
      else if (pe < 26)  { score += 5;   notes.push(`KOF P/E ${pe.toFixed(1)}x: slightly rich`); }
      else if (pe < 30)  { score += 10;  notes.push(`KOF P/E ${pe.toFixed(1)}x: rich`); }
      else               { score += 15;  notes.push(`KOF P/E ${pe.toFixed(1)}x: expensive for staples`); }
    }
    const pb = data.valuation?.priceToBook;
    if (pb != null && pb > 0) {
      if (pb < 1.5)      { score += -5;  notes.push(`KOF P/B ${pb.toFixed(2)}: below book — unusual for staples`); }
      else if (pb < 2.5) { score += -2;  notes.push(`KOF P/B ${pb.toFixed(2)}: reasonable`); }
      else if (pb < 4)   { score += 0;   notes.push(`KOF P/B ${pb.toFixed(2)}: normal`); }
      else if (pb < 6)   { score += 3;   notes.push(`KOF P/B ${pb.toFixed(2)}: above average`); }
      else               { score += 6;   notes.push(`KOF P/B ${pb.toFixed(2)}: premium`); }
    }
    const dy = data.valuation?.dividendYield;
    if (dy != null && dy > 0) {
      if (dy > 5)        { score += -8;  notes.push(`KOF yield ${dy}%: very high — stock is cheap`); }
      else if (dy > 4)   { score += -5;  notes.push(`KOF yield ${dy}%: above average — attractive`); }
      else if (dy > 3)   { score += -2;  notes.push(`KOF yield ${dy}%: normal range`); }
      else if (dy > 2)   { score += 0;   notes.push(`KOF yield ${dy}%: normal`); }
      else if (dy > 1.5) { score += 3;   notes.push(`KOF yield ${dy}%: compressed — stock is rich`); }
      else               { score += 6;   notes.push(`KOF yield ${dy}%: very low — expensive`); }
    }
    if (macro?.mxn_usd != null) {
      const mxn = macro.mxn_usd;
      if (mxn < 16)        { score += -10; notes.push(`MXN/USD ${mxn}: very strong peso — KOF tailwind`); }
      else if (mxn < 17)   { score += -5;  notes.push(`MXN/USD ${mxn}: strong peso — KOF positive`); }
      else if (mxn < 18.5) { score += 0;   notes.push(`MXN/USD ${mxn}: normal range`); }
      else if (mxn < 20)   { score += 5;   notes.push(`MXN/USD ${mxn}: weakening peso — KOF headwind`); }
      else if (mxn < 22)   { score += 10;  notes.push(`MXN/USD ${mxn}: weak peso — KOF FX drag`); }
      else                 { score += 15;  notes.push(`MXN/USD ${mxn}: peso crisis — severe KOF headwind`); }
    }
    const vix = macro?.vix;
    if (vix != null) {
      if (vix > 35)      { score += -5; notes.push(`VIX ${vix}: panic — KOF defensive quality`); }
      else if (vix > 25) { score += -2; notes.push(`VIX ${vix}: elevated — staples as safe haven`); }
      else if (vix < 12) { score += 2;  notes.push(`VIX ${vix}: complacency`); }
    }
    const tips = macro?.tips10y;
    if (tips != null) {
      if (tips > 2.5)    { score += 3;  notes.push(`TIPS ${tips}%: restrictive — mild headwind`); }
      else if (tips < 0) { score += -3; notes.push(`TIPS ${tips}%: accommodative`); }
    }
    return { score: clamp(score), notes };
  }

  if (isGLNCY) {
    const pe = data.valuation?.trailingPE;
    if (pe != null && pe > 0) {
      if (pe > 80)      { score += -22; notes.push(`GLNCY P/E ${pe.toFixed(0)}x: deep trough — commodity buy`); }
      else if (pe > 40) { score += -15; notes.push(`GLNCY P/E ${pe.toFixed(0)}x: trough earnings — cyclical buy`); }
      else if (pe > 20) { score += -5;  notes.push(`GLNCY P/E ${pe.toFixed(0)}x: below-trend`); }
      else if (pe > 10) { score += 0;   notes.push(`GLNCY P/E ${pe.toFixed(0)}x: mid-cycle`); }
      else if (pe > 6)  { score += 10;  notes.push(`GLNCY P/E ${pe.toFixed(0)}x: above-trend — peak risk`); }
      else if (pe > 3)  { score += 18;  notes.push(`GLNCY P/E ${pe.toFixed(0)}x: peak earnings — trim`); }
      else              { score += 22;  notes.push(`GLNCY P/E ${pe.toFixed(0)}x: super-peak — max trim`); }
    }
    const pb = data.valuation?.priceToBook;
    if (pb != null && pb > 0) {
      if (pb < 0.6)      { score += -15; notes.push(`GLNCY P/B ${pb.toFixed(2)}: well below replacement — strong buy`); }
      else if (pb < 0.8) { score += -10; notes.push(`GLNCY P/B ${pb.toFixed(2)}: below replacement cost — buy`); }
      else if (pb < 1.0) { score += -5;  notes.push(`GLNCY P/B ${pb.toFixed(2)}: below book`); }
      else if (pb < 1.5) { score += 0;   notes.push(`GLNCY P/B ${pb.toFixed(2)}: near book — normal`); }
      else if (pb < 2.5) { score += 3;   notes.push(`GLNCY P/B ${pb.toFixed(2)}: above book`); }
      else               { score += 8;   notes.push(`GLNCY P/B ${pb.toFixed(2)}: premium — late cycle`); }
    }
    const dy = data.valuation?.dividendYield;
    if (dy != null && dy > 0) {
      if (dy > 8)      { score += -8; notes.push(`GLNCY yield ${dy}%: very high — trough pricing?`); }
      else if (dy > 5) { score += -4; notes.push(`GLNCY yield ${dy}%: attractive`); }
      else if (dy > 3) { score += -2; notes.push(`GLNCY yield ${dy}%: moderate`); }
    }
    if (macro?.hy_oas != null) {
      const oas = macro.hy_oas;
      if (oas < 300)      { score += -3; notes.push(`HY OAS ${oas}bps: tight — healthy industrial demand`); }
      else if (oas < 400) { score += 0;  notes.push(`HY OAS ${oas}bps: normal`); }
      else if (oas < 500) { score += 5;  notes.push(`HY OAS ${oas}bps: widening — demand risk`); }
      else if (oas < 700) { score += 10; notes.push(`HY OAS ${oas}bps: stressed — commodity headwind`); }
      else                { score += 15; notes.push(`HY OAS ${oas}bps: crisis — industrial collapse`); }
    }
    if (macro?.gscpi != null) {
      const g = macro.gscpi;
      if (g > 2.0)       { score += 3;   notes.push(`GSCPI ${g}: extreme disruption — mixed for diversified miner`); }
      else if (g > 0.5)  { score += 0;   notes.push(`GSCPI ${g}: above average — healthy commodity demand`); }
      else if (g > -0.5) { score += 0;   notes.push(`GSCPI ${g}: normal`); }
      else if (g > -1.0) { score += -3;  notes.push(`GSCPI ${g}: below average — commodity softness`); }
      else               { score += -6;  notes.push(`GSCPI ${g}: deeply negative — commodity trough`); }
    }
    const vix = macro?.vix;
    if (vix != null) {
      if (vix > 35)      { score += -5; notes.push(`VIX ${vix}: panic — commodity contrarian buy`); }
      else if (vix > 25) { score += -2; notes.push(`VIX ${vix}: elevated fear`); }
      else if (vix < 12) { score += 3;  notes.push(`VIX ${vix}: complacency`); }
    }
    const tips = macro?.tips10y;
    if (tips != null) {
      if (tips > 2.5)    { score += 3;  notes.push(`TIPS ${tips}%: restrictive`); }
      else if (tips < 0) { score += -3; notes.push(`TIPS ${tips}%: accommodative — commodity tailwind`); }
    }
    return { score: clamp(score), notes };
  }

  if (isPBRA) {
    const pe = data.valuation?.trailingPE;
    if (pe != null && pe > 0) {
      if (pe > 50)      { score += -20; notes.push(`PBR.A P/E ${pe.toFixed(0)}x: trough — oil cycle buy`); }
      else if (pe > 30) { score += -12; notes.push(`PBR.A P/E ${pe.toFixed(0)}x: depressed earnings`); }
      else if (pe > 15) { score += -3;  notes.push(`PBR.A P/E ${pe.toFixed(0)}x: below-trend`); }
      else if (pe > 8)  { score += 0;   notes.push(`PBR.A P/E ${pe.toFixed(0)}x: mid-cycle`); }
      else if (pe > 5)  { score += 8;   notes.push(`PBR.A P/E ${pe.toFixed(0)}x: above-trend — peak risk`); }
      else if (pe > 3)  { score += 15;  notes.push(`PBR.A P/E ${pe.toFixed(0)}x: peak earnings — trim`); }
      else              { score += 22;  notes.push(`PBR.A P/E ${pe.toFixed(0)}x: super-peak — max trim`); }
    }
    const pb = data.valuation?.priceToBook;
    if (pb != null && pb > 0) {
      if (pb < 0.6)      { score += -12; notes.push(`PBR.A P/B ${pb.toFixed(2)}: well below book — reserves undervalued`); }
      else if (pb < 0.8) { score += -8;  notes.push(`PBR.A P/B ${pb.toFixed(2)}: below book — value`); }
      else if (pb < 1.2) { score += -3;  notes.push(`PBR.A P/B ${pb.toFixed(2)}: near book`); }
      else if (pb < 2.0) { score += 0;   notes.push(`PBR.A P/B ${pb.toFixed(2)}: normal`); }
      else if (pb < 3.0) { score += 3;   notes.push(`PBR.A P/B ${pb.toFixed(2)}: above book`); }
      else               { score += 8;   notes.push(`PBR.A P/B ${pb.toFixed(2)}: premium — late cycle`); }
    }
    const dy = data.valuation?.dividendYield;
    if (dy != null && dy > 0) {
      if (dy > 18)      { score += -15; notes.push(`PBR.A yield ${dy}%: extreme — cut priced in or deeply cheap`); }
      else if (dy > 14) { score += -10; notes.push(`PBR.A yield ${dy}%: very high — historically attractive`); }
      else if (dy > 10) { score += -5;  notes.push(`PBR.A yield ${dy}%: above normal — attractive`); }
      else if (dy > 7)  { score += 0;   notes.push(`PBR.A yield ${dy}%: normal range`); }
      else if (dy > 5)  { score += 5;   notes.push(`PBR.A yield ${dy}%: below normal — getting rich`); }
      else              { score += 10;  notes.push(`PBR.A yield ${dy}%: low — stock is expensive`); }
    }
    if (macro?.wti != null) {
      const wti = macro.wti;
      if (wti > 90)      { score += -8; notes.push(`WTI $${wti}: strong oil — PBR.A tailwind`); }
      else if (wti > 75) { score += -3; notes.push(`WTI $${wti}: supportive`); }
      else if (wti > 60) { score += 0;  notes.push(`WTI $${wti}: normal`); }
      else if (wti > 50) { score += 5;  notes.push(`WTI $${wti}: soft — margin compression`); }
      else if (wti > 40) { score += 12; notes.push(`WTI $${wti}: weak — PBR.A earnings at risk`); }
      else               { score += 20; notes.push(`WTI $${wti}: oil crash — PBR.A under pressure`); }
    }
    if (macro?.brl_usd != null) {
      const brl = macro.brl_usd;
      if (brl < 4.5)      { score += -5; notes.push(`BRL/USD ${brl}: strong real — PBR.A ADR positive`); }
      else if (brl < 5.0) { score += -2; notes.push(`BRL/USD ${brl}: reasonably strong`); }
      else if (brl < 5.5) { score += 0;  notes.push(`BRL/USD ${brl}: normal range`); }
      else if (brl < 6.0) { score += 3;  notes.push(`BRL/USD ${brl}: weakening — mild headwind`); }
      else if (brl < 7.0) { score += 8;  notes.push(`BRL/USD ${brl}: weak real — FX drag`); }
      else                { score += 12; notes.push(`BRL/USD ${brl}: BRL crisis — significant headwind`); }
    }
    const vix = macro?.vix;
    if (vix != null) {
      if (vix > 35)      { score += -5; notes.push(`VIX ${vix}: panic — PBR.A contrarian buy`); }
      else if (vix > 25) { score += -2; notes.push(`VIX ${vix}: elevated fear`); }
      else if (vix < 12) { score += 3;  notes.push(`VIX ${vix}: complacency`); }
    }
    return { score: clamp(score), notes };
  }

  // ─── LIN STRATEGIC (V3) ──────────────────────────────────────────────────
  if (isLIN) {
    if (data.peer_valuation && data.peer_valuation.premium_pct != null) {
      const prem = data.peer_valuation.premium_pct;
      if (prem < -5)       { score += -30; notes.push(`LIN P/E ${prem.toFixed(1)}% vs peers: discount — exceptional quality buy (very rare)`); }
      else if (prem < 0)   { score += -22; notes.push(`LIN P/E ${prem.toFixed(1)}% vs peers: at parity — rare opportunity`); }
      else if (prem < 5)   { score += -15; notes.push(`LIN P/E +${prem.toFixed(1)}% vs peers: tight premium — buy`); }
      else if (prem < 10)  { score += -7;  notes.push(`LIN P/E +${prem.toFixed(1)}% vs peers: below normal premium`); }
      else if (prem <= 15) { score += 0;   notes.push(`LIN P/E +${prem.toFixed(1)}% vs peers: deserved premium (normal)`); }
      else if (prem < 18)  { score += 3;   notes.push(`LIN P/E +${prem.toFixed(1)}% vs peers: stretched`); }
      else if (prem < 22)  { score += 10;  notes.push(`LIN P/E +${prem.toFixed(1)}% vs peers: rich premium — trim bias`); }
      else                 { score += 18;  notes.push(`LIN P/E +${prem.toFixed(1)}% vs peers: extreme premium — trim`); }
    } else {
      const pe = data.valuation?.trailingPE;
      if (pe != null && pe > 0) {
        if (pe < 22)       { score += -10; notes.push(`LIN P/E ${pe.toFixed(1)}x: cheap (peer data unavailable)`); }
        else if (pe < 26)  { score += -5;  notes.push(`LIN P/E ${pe.toFixed(1)}x: below normal compounder range`); }
        else if (pe <= 32) { score += 0;   notes.push(`LIN P/E ${pe.toFixed(1)}x: normal compounder range`); }
        else if (pe < 36)  { score += 5;   notes.push(`LIN P/E ${pe.toFixed(1)}x: rich`); }
        else               { score += 12;  notes.push(`LIN P/E ${pe.toFixed(1)}x: extreme`); }
      }
    }

    if (data.peer_valuation?.premium_6m_delta_pp != null) {
      const d = data.peer_valuation.premium_6m_delta_pp;
      if (d < -5)      { score += -10; notes.push(`Premium 6M Δ ${d.toFixed(1)}pp: rapidly compressing — strong buy bias (direction wins)`); }
      else if (d < -3) { score += -6;  notes.push(`Premium 6M Δ ${d.toFixed(1)}pp: compressing — buy bias`); }
      else if (d < -1) { score += -2;  notes.push(`Premium 6M Δ ${d.toFixed(1)}pp: mildly compressing`); }
      else if (d <= 1) { score += 0;   notes.push(`Premium 6M Δ ${d.toFixed(1)}pp: stable`); }
      else if (d <= 3) { score += 2;   notes.push(`Premium 6M Δ +${d.toFixed(1)}pp: mildly expanding`); }
      else if (d <= 5) { score += 6;   notes.push(`Premium 6M Δ +${d.toFixed(1)}pp: expanding — trim bias`); }
      else             { score += 10;  notes.push(`Premium 6M Δ +${d.toFixed(1)}pp: rapidly expanding — strong trim bias`); }
    }

    const dy = data.valuation?.dividendYield;
    if (dy != null && dy > 0) {
      if (dy > 1.9)      { score += -10; notes.push(`LIN yield ${dy}%: top of historical range — aristocrat-grade buy`); }
      else if (dy > 1.7) { score += -5;  notes.push(`LIN yield ${dy}%: above normal — attractive`); }
      else if (dy > 1.3) { score += 0;   notes.push(`LIN yield ${dy}%: normal range`); }
      else if (dy > 1.1) { score += 3;   notes.push(`LIN yield ${dy}%: slightly stretched`); }
      else               { score += 8;   notes.push(`LIN yield ${dy}%: stretched — yield compression`); }
    }

    if (data.fundamentals?.roce_pct != null) {
      const roce = data.fundamentals.roce_pct;
      if (roce > 28)      { score += -5; notes.push(`LIN ROCE ${roce}%: exceptional — moat strengthening`); }
      else if (roce > 25) { score += 0;  notes.push(`LIN ROCE ${roce}%: best-in-class normal`); }
      else if (roce > 22) { score += 3;  notes.push(`LIN ROCE ${roce}%: slipping below historical`); }
      else if (roce > 20) { score += 6;  notes.push(`LIN ROCE ${roce}%: concerning for LIN`); }
      else                { score += 12; notes.push(`LIN ROCE ${roce}%: moat erosion risk`); }
    }

    if (data.fundamentals?.operating_margin_pct != null) {
      const om = data.fundamentals.operating_margin_pct;
      if (om > 32)      { score += -2; notes.push(`LIN op margin ${om}%: peak pricing power`); }
      else if (om > 30) { score += 0;  notes.push(`LIN op margin ${om}%: best-in-class`); }
      else if (om > 28) { score += 3;  notes.push(`LIN op margin ${om}%: compressing`); }
      else              { score += 8;  notes.push(`LIN op margin ${om}%: significant compression`); }
    }

    if (data.h2_layer?.contracts_90d_usd_m != null) {
      const c = data.h2_layer.contracts_90d_usd_m;
      if (c > 1000)     { score += -8; notes.push(`H2 contracts $${c.toFixed(0)}M (90d): exceptional — H2 thesis activating`); }
      else if (c > 500) { score += -5; notes.push(`H2 contracts $${c.toFixed(0)}M (90d): strong pipeline`); }
      else if (c > 250) { score += -2; notes.push(`H2 contracts $${c.toFixed(0)}M (90d): healthy`); }
      else if (c > 100) { score += 0;  notes.push(`H2 contracts $${c.toFixed(0)}M (90d): normal`); }
      else if (c > 50)  { score += 3;  notes.push(`H2 contracts $${c.toFixed(0)}M (90d): slow pipeline`); }
      else              { score += 6;  notes.push(`H2 contracts $${c.toFixed(0)}M (90d): pipeline weakening`); }
    }

    if (data.h2_layer?.subsidy_regime) {
      const r = data.h2_layer.subsidy_regime;
      if (r === "strengthening")  { score += -4; notes.push(`H2 subsidy regime: strengthening — 45V/EU H2 Bank/JP-KR supportive`); }
      else if (r === "weakening") { score += 5;  notes.push(`H2 subsidy regime: weakening — policy headwind`); }
      else                        { notes.push(`H2 subsidy regime: stable`); }
    }

    if (data.h2_layer?.lcoe_gap_6m_delta != null) {
      const d = data.h2_layer.lcoe_gap_6m_delta;
      if (d < -1.0)      { score += -6; notes.push(`Green/grey LCOE Δ ${d.toFixed(2)}/kg (6m): rapidly closing — green H2 commercial`); }
      else if (d < -0.5) { score += -3; notes.push(`Green/grey LCOE Δ ${d.toFixed(2)}/kg (6m): closing — H2 thesis activating`); }
      else if (d < 0.5)  { score += 0;  notes.push(`Green/grey LCOE Δ ${d.toFixed(2)}/kg (6m): stable`); }
      else if (d < 1.0)  { score += 2;  notes.push(`Green/grey LCOE Δ +${d.toFixed(2)}/kg (6m): widening — H2 thesis stalled`); }
      else               { score += 5;  notes.push(`Green/grey LCOE Δ +${d.toFixed(2)}/kg (6m): rapidly widening — H2 thesis broken`); }
    }

    if (macro?.dxy != null) {
      const dxy = macro.dxy;
      if (dxy > 130)      { score += 5;  notes.push(`DXY ${dxy}: very strong USD — significant FX headwind`); }
      else if (dxy > 125) { score += 2;  notes.push(`DXY ${dxy}: strong USD — FX headwind`); }
      else if (dxy > 120) { score += 0;  notes.push(`DXY ${dxy}: normal USD range`); }
      else if (dxy > 115) { score += -2; notes.push(`DXY ${dxy}: mild USD weakness — FX tailwind`); }
      else                { score += -5; notes.push(`DXY ${dxy}: weak USD — strong FX tailwind`); }
    }

    const vix = macro?.vix;
    if (vix != null) {
      if (vix > 35)      { score += -5; notes.push(`VIX ${vix}: panic — LIN defensive quality bid`); }
      else if (vix > 25) { score += -2; notes.push(`VIX ${vix}: elevated fear — LIN as safe haven`); }
      else if (vix < 12) { score += 3;  notes.push(`VIX ${vix}: complacency — LIN vulnerable to rotation`); }
    }

    const tips = macro?.tips10y;
    if (tips != null) {
      if (tips > 2.5)      { score += 3;  notes.push(`TIPS ${tips}%: restrictive — quality compounder headwind`); }
      else if (tips > 2)   { score += 1;  notes.push(`TIPS ${tips}%: mildly restrictive`); }
      else if (tips < 0)   { score += -3; notes.push(`TIPS ${tips}%: accommodative — compounder tailwind`); }
      else if (tips < 0.5) { score += -1; notes.push(`TIPS ${tips}%: low real rates`); }
    }

    return { score: clamp(score), notes };
  }

  // ─── MSFT STRATEGIC (V1) ─────────────────────────────────────────────────
  if (isMSFT) {
    if (data.cohort_valuation && data.cohort_valuation.premium_pct != null) {
      const prem = data.cohort_valuation.premium_pct;
      if (prem < -15)      { score += -25; notes.push(`MSFT P/E ${prem.toFixed(1)}% vs cohort: deep discount — exceptional buy (very rare)`); }
      else if (prem < -8)  { score += -18; notes.push(`MSFT P/E ${prem.toFixed(1)}% vs cohort: discount — strong buy`); }
      else if (prem < 0)   { score += -10; notes.push(`MSFT P/E ${prem.toFixed(1)}% vs cohort: below cohort — buy bias`); }
      else if (prem < 5)   { score += -3;  notes.push(`MSFT P/E +${prem.toFixed(1)}% vs cohort: in-line — fair value`); }
      else if (prem <= 15) { score += 0;   notes.push(`MSFT P/E +${prem.toFixed(1)}% vs cohort: deserved premium (normal)`); }
      else if (prem < 20)  { score += 5;   notes.push(`MSFT P/E +${prem.toFixed(1)}% vs cohort: stretched`); }
      else if (prem < 25)  { score += 12;  notes.push(`MSFT P/E +${prem.toFixed(1)}% vs cohort: rich premium — trim bias`); }
      else                 { score += 18;  notes.push(`MSFT P/E +${prem.toFixed(1)}% vs cohort: extreme premium — trim`); }
    } else {
      const pe = data.valuation?.trailingPE;
      if (pe != null && pe > 0) {
        if (pe < 22)       { score += -10; notes.push(`MSFT P/E ${pe.toFixed(1)}x: cheap (cohort data unavailable)`); }
        else if (pe < 27)  { score += -5;  notes.push(`MSFT P/E ${pe.toFixed(1)}x: below normal compounder range`); }
        else if (pe <= 33) { score += 0;   notes.push(`MSFT P/E ${pe.toFixed(1)}x: normal compounder range`); }
        else if (pe < 38)  { score += 5;   notes.push(`MSFT P/E ${pe.toFixed(1)}x: rich`); }
        else               { score += 12;  notes.push(`MSFT P/E ${pe.toFixed(1)}x: extreme`); }
      }
    }

    const dy = data.valuation?.dividendYield;
    if (dy != null && dy > 0) {
      if (dy > 1.2)      { score += -3; notes.push(`MSFT yield ${dy}%: above normal — modestly attractive`); }
      else if (dy > 0.9) { score += -1; notes.push(`MSFT yield ${dy}%: above baseline`); }
      else if (dy > 0.7) { score += 0;  notes.push(`MSFT yield ${dy}%: normal baseline`); }
      else if (dy > 0.5) { score += 1;  notes.push(`MSFT yield ${dy}%: compressed — stock is rich`); }
      else               { score += 3;  notes.push(`MSFT yield ${dy}%: very low — yield compression`); }
    }

    const tips = macro?.tips10y;
    if (tips != null) {
      if (tips > 3)        { score += 8;   notes.push(`TIPS ${tips}%: very restrictive — long-duration MSFT headwind`); }
      else if (tips > 2.5) { score += 4;   notes.push(`TIPS ${tips}%: restrictive`); }
      else if (tips > 2)   { score += 2;   notes.push(`TIPS ${tips}%: mildly restrictive`); }
      else if (tips < 0)   { score += -8;  notes.push(`TIPS ${tips}%: accommodative — long-duration tailwind`); }
      else if (tips < 1)   { score += -3;  notes.push(`TIPS ${tips}%: low real rates`); }
    }

    const vix = macro?.vix;
    if (vix != null) {
      if (vix > 35)      { score += -5; notes.push(`VIX ${vix}: panic — MSFT defensive quality bid`); }
      else if (vix > 25) { score += -2; notes.push(`VIX ${vix}: elevated fear — MSFT as safe haven`); }
      else if (vix < 12) { score += 3;  notes.push(`VIX ${vix}: complacency — MSFT vulnerable to rotation`); }
    }

    if (macro?.dxy != null) {
      const dxy = macro.dxy;
      if (dxy > 130)      { score += 3;  notes.push(`DXY ${dxy}: very strong USD — MSFT FX headwind`); }
      else if (dxy > 125) { score += 1;  notes.push(`DXY ${dxy}: strong USD — mild FX headwind`); }
      else if (dxy > 120) { score += 0;  notes.push(`DXY ${dxy}: normal USD range`); }
      else if (dxy > 115) { score += -1; notes.push(`DXY ${dxy}: mild USD weakness — FX tailwind`); }
      else                { score += -3; notes.push(`DXY ${dxy}: weak USD — FX tailwind`); }
    }

    return { score: clamp(score), notes };
  }

  // ─── LHX STRATEGIC (V7.5) ────────────────────────────────────────────────
  // Cohort P/E premium primary signal vs LMT/NOC/RTX/GD.
  // LHX historically discounted -5 to -15% — compression is the central re-rating thesis.
  if (isLHX) {
    if (data.cohort_valuation && data.cohort_valuation.premium_pct != null) {
      const prem = data.cohort_valuation.premium_pct;
      if (prem < -15)      { score += -25; notes.push(`LHX P/E ${prem.toFixed(1)}% vs cohort: deep discount — exceptional buy (above historical norm)`); }
      else if (prem < -10) { score += -18; notes.push(`LHX P/E ${prem.toFixed(1)}% vs cohort: wide discount — buy (above norm)`); }
      else if (prem < -5)  { score += -8;  notes.push(`LHX P/E ${prem.toFixed(1)}% vs cohort: normal discount range`); }
      else if (prem < 0)   { score += -3;  notes.push(`LHX P/E ${prem.toFixed(1)}% vs cohort: mild discount`); }
      else if (prem < 5)   { score += 5;   notes.push(`LHX P/E +${prem.toFixed(1)}% vs cohort: in-line (rare for LHX) — mean reversion ahead`); }
      else                 { score += 12;  notes.push(`LHX P/E +${prem.toFixed(1)}% vs cohort: premium — trim bias (rare)`); }
    } else {
      const pe = data.valuation?.trailingPE;
      if (pe != null && pe > 0) {
        if (pe < 18)       { score += -10; notes.push(`LHX P/E ${pe.toFixed(1)}x: cheap (cohort data unavailable)`); }
        else if (pe < 22)  { score += -5;  notes.push(`LHX P/E ${pe.toFixed(1)}x: below normal compounder range`); }
        else if (pe <= 28) { score += 0;   notes.push(`LHX P/E ${pe.toFixed(1)}x: normal compounder range`); }
        else if (pe < 32)  { score += 5;   notes.push(`LHX P/E ${pe.toFixed(1)}x: rich`); }
        else               { score += 12;  notes.push(`LHX P/E ${pe.toFixed(1)}x: extreme`); }
      }
    }

    // Dividend yield — Aristocrat-track defense prime (typical 1.5-2.5%)
    const dy = data.valuation?.dividendYield;
    if (dy != null && dy > 0) {
      if (dy > 2.5)      { score += -10; notes.push(`LHX yield ${dy}%: top of historical range — aristocrat-grade buy`); }
      else if (dy > 2.2) { score += -6;  notes.push(`LHX yield ${dy}%: above normal — attractive`); }
      else if (dy > 1.7) { score += 0;   notes.push(`LHX yield ${dy}%: normal range`); }
      else if (dy > 1.4) { score += 3;   notes.push(`LHX yield ${dy}%: slightly stretched`); }
      else               { score += 8;   notes.push(`LHX yield ${dy}%: stretched — yield compression`); }
    }

    // Op margin durability (defense prime norm 14-17%)
    if (data.fundamentals?.operating_margin_pct != null) {
      const om = data.fundamentals.operating_margin_pct;
      if (om > 17)      { score += -2; notes.push(`LHX op margin ${om}%: strong execution`); }
      else if (om > 15) { score += 0;  notes.push(`LHX op margin ${om}%: normal`); }
      else if (om > 13) { score += 3;  notes.push(`LHX op margin ${om}%: compressing`); }
      else              { score += 8;  notes.push(`LHX op margin ${om}%: under pressure`); }
    }

    // TIPS overlay — long-duration compounder rate sensitivity
    const tips = macro?.tips10y;
    if (tips != null) {
      if (tips > 3)        { score += 5;   notes.push(`TIPS ${tips}%: very restrictive — long-duration headwind`); }
      else if (tips > 2.5) { score += 2;   notes.push(`TIPS ${tips}%: restrictive`); }
      else if (tips < 0)   { score += -5;  notes.push(`TIPS ${tips}%: accommodative — compounder tailwind`); }
      else if (tips < 1)   { score += -2;  notes.push(`TIPS ${tips}%: low real rates`); }
    }

    // VIX overlay — defense compounder catches defensive bid
    const vix = macro?.vix;
    if (vix != null) {
      if (vix > 35)      { score += -5; notes.push(`VIX ${vix}: panic — LHX defensive quality bid`); }
      else if (vix > 25) { score += -2; notes.push(`VIX ${vix}: elevated fear — LHX as safe haven`); }
      else if (vix < 12) { score += 3;  notes.push(`VIX ${vix}: complacency — LHX vulnerable to rotation`); }
    }

    return { score: clamp(score), notes };
  }

  // ─── TMO STRATEGIC (V7.5) ────────────────────────────────────────────────
  // Peer P/E premium vs DHR primary signal (mirrors LIN's peer_valuation architecture).
  if (isTMO) {
    if (data.peer_valuation && data.peer_valuation.premium_pct != null) {
      const prem = data.peer_valuation.premium_pct;
      if (prem < -15)      { score += -22; notes.push(`TMO P/E ${prem.toFixed(1)}% vs DHR: deep discount — exceptional buy`); }
      else if (prem < -8)  { score += -15; notes.push(`TMO P/E ${prem.toFixed(1)}% vs DHR: discount — buy`); }
      else if (prem < 0)   { score += -7;  notes.push(`TMO P/E ${prem.toFixed(1)}% vs DHR: below peer`); }
      else if (prem <= 10) { score += 0;   notes.push(`TMO P/E +${prem.toFixed(1)}% vs DHR: in-line — fair value`); }
      else if (prem < 15)  { score += 5;   notes.push(`TMO P/E +${prem.toFixed(1)}% vs DHR: premium — trim bias`); }
      else                 { score += 12;  notes.push(`TMO P/E +${prem.toFixed(1)}% vs DHR: rich premium — trim`); }
    } else {
      const pe = data.valuation?.trailingPE;
      if (pe != null && pe > 0) {
        if (pe < 18)       { score += -12; notes.push(`TMO P/E ${pe.toFixed(1)}x: cheap (peer data unavailable)`); }
        else if (pe < 22)  { score += -5;  notes.push(`TMO P/E ${pe.toFixed(1)}x: below normal compounder range`); }
        else if (pe <= 28) { score += 0;   notes.push(`TMO P/E ${pe.toFixed(1)}x: normal compounder range`); }
        else if (pe < 32)  { score += 5;   notes.push(`TMO P/E ${pe.toFixed(1)}x: rich`); }
        else               { score += 12;  notes.push(`TMO P/E ${pe.toFixed(1)}x: extreme`); }
      }
    }

    // Dividend yield — TMO yields ~0.3% (very low, buyback-heavy profile)
    const dy = data.valuation?.dividendYield;
    if (dy != null && dy > 0) {
      if (dy > 0.6)      { score += -3; notes.push(`TMO yield ${dy}%: above normal — modestly attractive`); }
      else if (dy > 0.4) { score += -1; notes.push(`TMO yield ${dy}%: above baseline`); }
      else if (dy > 0.3) { score += 0;  notes.push(`TMO yield ${dy}%: normal baseline`); }
      else               { score += 2;  notes.push(`TMO yield ${dy}%: compressed`); }
    }

    // Op margin durability (TMO peak ~24-26%)
    if (data.fundamentals?.operating_margin_pct != null) {
      const om = data.fundamentals.operating_margin_pct;
      if (om > 25)      { score += -2; notes.push(`TMO op margin ${om}%: peak execution`); }
      else if (om > 23) { score += 0;  notes.push(`TMO op margin ${om}%: normal`); }
      else if (om > 21) { score += 3;  notes.push(`TMO op margin ${om}%: compressing`); }
      else              { score += 7;  notes.push(`TMO op margin ${om}%: significant compression`); }
    }

    // TIPS overlay — long-duration cash flow rate sensitivity
    const tips = macro?.tips10y;
    if (tips != null) {
      if (tips > 3)        { score += 8;   notes.push(`TIPS ${tips}%: very restrictive — long-duration TMO headwind`); }
      else if (tips > 2.5) { score += 4;   notes.push(`TIPS ${tips}%: restrictive`); }
      else if (tips > 2)   { score += 2;   notes.push(`TIPS ${tips}%: mildly restrictive`); }
      else if (tips < 0)   { score += -8;  notes.push(`TIPS ${tips}%: accommodative — long-duration tailwind`); }
      else if (tips < 1)   { score += -3;  notes.push(`TIPS ${tips}%: low real rates`); }
    }

    // VIX overlay — quality compounder catches defensive bid in fear regimes
    const vix = macro?.vix;
    if (vix != null) {
      if (vix > 35)      { score += -5; notes.push(`VIX ${vix}: panic — TMO defensive quality bid`); }
      else if (vix > 25) { score += -2; notes.push(`VIX ${vix}: elevated fear — TMO as safe haven`); }
      else if (vix < 12) { score += 3;  notes.push(`VIX ${vix}: complacency — TMO vulnerable to rotation`); }
    }

    // DXY overlay — ~40% non-US revenue
    if (macro?.dxy != null) {
      const dxy = macro.dxy;
      if (dxy > 130)      { score += 3;  notes.push(`DXY ${dxy}: very strong USD — TMO FX headwind`); }
      else if (dxy > 125) { score += 1;  notes.push(`DXY ${dxy}: strong USD — mild FX headwind`); }
      else if (dxy > 120) { score += 0;  notes.push(`DXY ${dxy}: normal USD range`); }
      else if (dxy > 115) { score += -1; notes.push(`DXY ${dxy}: mild USD weakness — FX tailwind`); }
      else                { score += -3; notes.push(`DXY ${dxy}: weak USD — FX tailwind`); }
    }

    return { score: clamp(score), notes };
  }

  // ─── NOW STRATEGIC (V7.6) ────────────────────────────────────────────────
  // Cohort P/E premium primary signal vs CRM/WDAY/ADBE.
  // CRITICAL: NOW carries an 80-120% premium to cohort as BASELINE (higher growth +
  // higher quality, structural). Bands reflect this — <60% premium = unusual discount
  // = buy, >150% = stretched. Direction of change matters more than absolute level.
  if (isNOW) {
    if (data.cohort_valuation && data.cohort_valuation.premium_pct != null) {
      const prem = data.cohort_valuation.premium_pct;
      if (prem < 60)        { score += -25; notes.push(`NOW P/E +${prem.toFixed(1)}% vs cohort: UNUSUAL DISCOUNT (well below 80-120% baseline) — exceptional buy`); }
      else if (prem < 80)   { score += -15; notes.push(`NOW P/E +${prem.toFixed(1)}% vs cohort: below normal premium range — buy bias`); }
      else if (prem < 100)  { score += -8;  notes.push(`NOW P/E +${prem.toFixed(1)}% vs cohort: mild discount to normal — buy lean`); }
      else if (prem <= 120) { score += 0;   notes.push(`NOW P/E +${prem.toFixed(1)}% vs cohort: NORMAL deserved premium`); }
      else if (prem < 150)  { score += 5;   notes.push(`NOW P/E +${prem.toFixed(1)}% vs cohort: above normal — mild trim`); }
      else if (prem < 180)  { score += 12;  notes.push(`NOW P/E +${prem.toFixed(1)}% vs cohort: stretched premium — trim`); }
      else                  { score += 20;  notes.push(`NOW P/E +${prem.toFixed(1)}% vs cohort: extreme premium — strong trim`); }
    } else {
      // Fallback to absolute P/E if cohort data unavailable (NOW typical 50-70x forward)
      const pe = data.valuation?.trailingPE;
      if (pe != null && pe > 0) {
        if (pe < 50)       { score += -12; notes.push(`NOW P/E ${pe.toFixed(1)}x: cheap (cohort data unavailable)`); }
        else if (pe < 55)  { score += -5;  notes.push(`NOW P/E ${pe.toFixed(1)}x: below normal compounder range`); }
        else if (pe <= 65) { score += 0;   notes.push(`NOW P/E ${pe.toFixed(1)}x: normal compounder range`); }
        else if (pe < 70)  { score += 5;   notes.push(`NOW P/E ${pe.toFixed(1)}x: rich`); }
        else if (pe < 80)  { score += 12;  notes.push(`NOW P/E ${pe.toFixed(1)}x: stretched`); }
        else               { score += 18;  notes.push(`NOW P/E ${pe.toFixed(1)}x: extreme`); }
      }
    }

    // Forward PEG (growth-adjusted) — if available from LLM-sourced fundamentals
    if (data.fundamentals?.forward_peg != null) {
      const peg = data.fundamentals.forward_peg;
      if (peg < 2.0)      { score += -8; notes.push(`Forward PEG ${peg.toFixed(2)}: cheap on growth — strong buy`); }
      else if (peg < 2.5) { score += -4; notes.push(`Forward PEG ${peg.toFixed(2)}: reasonable on growth`); }
      else if (peg < 3.0) { score += 0;  notes.push(`Forward PEG ${peg.toFixed(2)}: normal for premium SaaS`); }
      else if (peg < 3.5) { score += 4;  notes.push(`Forward PEG ${peg.toFixed(2)}: rich on growth`); }
      else                { score += 10; notes.push(`Forward PEG ${peg.toFixed(2)}: expensive on growth — trim bias`); }
    }

    // TIPS overlay — long-duration cash flow rate sensitivity (premium SaaS most rate-sensitive)
    const tips = macro?.tips10y;
    if (tips != null) {
      if (tips > 3)        { score += 10;  notes.push(`TIPS ${tips}%: very restrictive — severe long-duration NOW headwind`); }
      else if (tips > 2.5) { score += 5;   notes.push(`TIPS ${tips}%: restrictive — long-duration headwind`); }
      else if (tips > 2)   { score += 2;   notes.push(`TIPS ${tips}%: mildly restrictive`); }
      else if (tips < 0)   { score += -10; notes.push(`TIPS ${tips}%: accommodative — long-duration tailwind`); }
      else if (tips < 1)   { score += -4;  notes.push(`TIPS ${tips}%: low real rates — SaaS multiples expand`); }
    }

    // VIX overlay — premium SaaS catches defensive bid in fear regimes
    const vix = macro?.vix;
    if (vix != null) {
      if (vix > 35)      { score += -5; notes.push(`VIX ${vix}: panic — NOW quality bid in fear regime`); }
      else if (vix > 25) { score += -2; notes.push(`VIX ${vix}: elevated fear — NOW as quality safe haven`); }
      else if (vix < 12) { score += 3;  notes.push(`VIX ${vix}: complacency — NOW vulnerable to rotation`); }
    }

    // DXY overlay — NOW has ~30% non-US revenue
    if (macro?.dxy != null) {
      const dxy = macro.dxy;
      if (dxy > 130)      { score += 3;  notes.push(`DXY ${dxy}: very strong USD — NOW FX headwind`); }
      else if (dxy > 125) { score += 1;  notes.push(`DXY ${dxy}: strong USD — mild FX headwind`); }
      else if (dxy > 120) { score += 0;  notes.push(`DXY ${dxy}: normal USD range`); }
      else if (dxy > 115) { score += -1; notes.push(`DXY ${dxy}: mild USD weakness — FX tailwind`); }
      else                { score += -3; notes.push(`DXY ${dxy}: weak USD — FX tailwind`); }
    }

    return { score: clamp(score), notes };
  }

  // ─── MA STRATEGIC (V8.2): TWIN PREMIUM + DISRUPTION MATRIX ────────────────
  if (isMA) {
    // Twin P/E premium vs V — primary strategic lens with MA-SPECIFIC BANDS.
    // MA carries a 10-20% premium to V as BASELINE (faster grower, larger VAS
    // mix). Compression toward parity = buy; direction of change > level.
    if (data.twin_valuation && data.twin_valuation.premium_pct != null) {
      const prem = data.twin_valuation.premium_pct;
      if (prem < 0)         { score += -20; notes.push(`Mastercard P/E ${prem.toFixed(1)}% vs V: DISCOUNT to twin (rare) — exceptional buy`); }
      else if (prem < 5)    { score += -14; notes.push(`Mastercard P/E +${prem.toFixed(1)}% vs V: COMPRESSED (below 10-20% baseline) — buy`); }
      else if (prem < 10)   { score += -8;  notes.push(`Mastercard P/E +${prem.toFixed(1)}% vs V: below normal premium — buy lean`); }
      else if (prem <= 20)  { score += 0;   notes.push(`Mastercard P/E +${prem.toFixed(1)}% vs V: NORMAL faster-grower premium`); }
      else if (prem < 25)   { score += 5;   notes.push(`Mastercard P/E +${prem.toFixed(1)}% vs V: above normal — mild trim`); }
      else if (prem < 30)   { score += 12;  notes.push(`Mastercard P/E +${prem.toFixed(1)}% vs V: rich premium — trim`); }
      else                  { score += 18;  notes.push(`Mastercard P/E +${prem.toFixed(1)}% vs V: extreme premium — strong trim`); }
    } else {
      // Fallback to absolute P/E if twin data unavailable (MA 3y avg ~35.7x, 10y ~37.8x)
      const pe = data.valuation?.trailingPE;
      if (pe != null && pe > 0) {
        if (pe < 26)       { score += -12; notes.push(`Mastercard P/E ${pe.toFixed(1)}x: deep own-history discount (twin data unavailable)`); }
        else if (pe < 29)  { score += -6;  notes.push(`Mastercard P/E ${pe.toFixed(1)}x: below own-history norm`); }
        else if (pe <= 36) { score += 0;   notes.push(`Mastercard P/E ${pe.toFixed(1)}x: normal own-history range (3y avg ~35.7x)`); }
        else if (pe < 40)  { score += 5;   notes.push(`Mastercard P/E ${pe.toFixed(1)}x: above own-history norm`); }
        else if (pe < 45)  { score += 12;  notes.push(`Mastercard P/E ${pe.toFixed(1)}x: stretched`); }
        else               { score += 18;  notes.push(`Mastercard P/E ${pe.toFixed(1)}x: extreme`); }
      }
    }

    // Forward PEG (growth-adjusted) — if available from LLM-sourced fundamentals
    if (data.fundamentals?.forward_peg != null) {
      const peg = data.fundamentals.forward_peg;
      if (peg < 1.4)      { score += -8; notes.push(`Forward PEG ${peg.toFixed(2)}: cheap on growth — strong buy`); }
      else if (peg < 2.0) { score += -4; notes.push(`Forward PEG ${peg.toFixed(2)}: reasonable compounder pricing`); }
      else if (peg < 2.2) { score += 0;  notes.push(`Forward PEG ${peg.toFixed(2)}: normal`); }
      else if (peg < 2.5) { score += 4;  notes.push(`Forward PEG ${peg.toFixed(2)}: rich on growth`); }
      else                { score += 10; notes.push(`Forward PEG ${peg.toFixed(2)}: expensive on growth — trim bias`); }
    }

    // Disruption matrix — narrative phase vs fundamental evidence (categoricals,
    // LLM-sourced, null-safe). The narrative-evidence GAP is the alpha.
    if (data.fundamentals?.disruption_fundamental_evidence) {
      const ev = String(data.fundamentals.disruption_fundamental_evidence).toLowerCase();
      if (ev === "none")            { score += -3; notes.push(`Disruption evidence: NONE — real-economy merchant displacement not observed`); }
      else if (ev === "anecdotal")  { score += 0;  notes.push(`Disruption evidence: anecdotal only`); }
      else if (ev === "measurable") { score += 12; notes.push(`Disruption evidence: MEASURABLE real-economy displacement — thesis pressure`); }
      else if (ev === "material")   { score += 25; notes.push(`Disruption evidence: MATERIAL — THESIS-BREAK territory`); }
    }
    if (data.fundamentals?.disruption_narrative_phase) {
      const ph = String(data.fundamentals.disruption_narrative_phase).toLowerCase();
      if (ph === "narrative_peak")        { score += -8; notes.push(`Disruption narrative: PEAK fear — maximum narrative-evidence gap (the alpha)`); }
      else if (ph === "narrative_active") { score += -4; notes.push(`Disruption narrative: active — elevated fear discount persists`); }
      else if (ph === "narrative_fading") { score += 0;  notes.push(`Disruption narrative: fading`); }
      else if (ph === "resolved")         { score += 4;  notes.push(`Disruption narrative: resolved — re-rating complete, entry edge gone`); }
    }

    // Interchange / network-fee regulation — the binary thesis variable
    if (data.fundamentals?.interchange_regulation_status) {
      const reg = String(data.fundamentals.interchange_regulation_status).toLowerCase();
      if (reg === "dormant")               { score += -2; notes.push(`Interchange regulation: dormant`); }
      else if (reg === "proposed_stalled") { score += 0;  notes.push(`Interchange regulation: proposed but stalled — status quo`); }
      else if (reg === "advancing")        { score += 10; notes.push(`Interchange regulation: ADVANCING — strategic caution, size by proximity to passage`); }
      else if (reg === "passed")           { score += 30; notes.push(`Interchange regulation: PASSED — THESIS BREAK`); }
    }

    // TIPS overlay — mild (MA is less rate-sensitive than the long-duration names)
    const tips = macro?.tips10y;
    if (tips != null) {
      if (tips > 3)        { score += 4;  notes.push(`TIPS ${tips}%: very restrictive — consumer-spend headwind`); }
      else if (tips > 2.5) { score += 2;  notes.push(`TIPS ${tips}%: restrictive`); }
      else if (tips < 0)   { score += -4; notes.push(`TIPS ${tips}%: accommodative — spend tailwind`); }
      else if (tips < 1)   { score += -2; notes.push(`TIPS ${tips}%: low real rates`); }
    }

    // VIX overlay — beta-0.83 quality compounder catches defensive bid in fear
    const vix = macro?.vix;
    if (vix != null) {
      if (vix > 35)      { score += -5; notes.push(`VIX ${vix}: panic — Mastercard quality bid in fear regime`); }
      else if (vix > 25) { score += -2; notes.push(`VIX ${vix}: elevated fear — quality safe haven`); }
      else if (vix < 12) { score += 3;  notes.push(`VIX ${vix}: complacency — vulnerable to rotation`); }
    }

    // DXY overlay — weighted heavier than NOW (~2/3 of MA revenue is international)
    if (macro?.dxy != null) {
      const dxy = macro.dxy;
      if (dxy > 130)      { score += 4;  notes.push(`DXY ${dxy}: very strong USD — significant FX headwind (~2/3 international revenue)`); }
      else if (dxy > 125) { score += 2;  notes.push(`DXY ${dxy}: strong USD — FX headwind`); }
      else if (dxy > 120) { score += 0;  notes.push(`DXY ${dxy}: normal USD range`); }
      else if (dxy > 115) { score += -2; notes.push(`DXY ${dxy}: mild USD weakness — FX tailwind`); }
      else                { score += -4; notes.push(`DXY ${dxy}: weak USD — FX tailwind`); }
    }

    return { score: clamp(score), notes };
  }

  // ─── ISRG STRATEGIC (V8.2): COHORT PREMIUM + MOAT MONITOR ─────────────────
  if (isISRG) {
    // Cohort P/E premium vs MDT/SYK/BSX — primary strategic lens with
    // ISRG-SPECIFIC BANDS. ISRG carries 60-120% premium as BASELINE (category
    // king, ~86% recurring annuity). Absolute PE is NEVER the signal.
    if (data.cohort_valuation && data.cohort_valuation.premium_pct != null) {
      const prem = data.cohort_valuation.premium_pct;
      if (prem < 60)        { score += -25; notes.push(`ISRG P/E +${prem.toFixed(1)}% vs cohort: UNUSUAL DISCOUNT (well below 60-120% baseline) — exceptional buy`); }
      else if (prem < 90)   { score += -14; notes.push(`ISRG P/E +${prem.toFixed(1)}% vs cohort: below mid-premium — buy bias`); }
      else if (prem < 105)  { score += -6;  notes.push(`ISRG P/E +${prem.toFixed(1)}% vs cohort: lower-normal — buy lean`); }
      else if (prem <= 120) { score += 0;   notes.push(`ISRG P/E +${prem.toFixed(1)}% vs cohort: NORMAL category-king premium`); }
      else if (prem < 150)  { score += 6;   notes.push(`ISRG P/E +${prem.toFixed(1)}% vs cohort: above normal — mild trim`); }
      else if (prem < 180)  { score += 14;  notes.push(`ISRG P/E +${prem.toFixed(1)}% vs cohort: stretched premium — trim`); }
      else                  { score += 22;  notes.push(`ISRG P/E +${prem.toFixed(1)}% vs cohort: extreme premium — strong trim`); }
    } else {
      // Fallback to absolute P/E with ISRG's own-history bands (3y avg ~72x,
      // 5y ~69x, 10y ~61x — NEVER generic bands; 50-70x trailing is NORMAL here)
      const pe = data.valuation?.trailingPE;
      if (pe != null && pe > 0) {
        if (pe < 45)       { score += -14; notes.push(`ISRG P/E ${pe.toFixed(1)}x: deep own-history discount (cohort data unavailable; 3y avg ~72x)`); }
        else if (pe < 52)  { score += -8;  notes.push(`ISRG P/E ${pe.toFixed(1)}x: well below own-history norm`); }
        else if (pe < 58)  { score += -3;  notes.push(`ISRG P/E ${pe.toFixed(1)}x: below own-history norm`); }
        else if (pe <= 72) { score += 0;   notes.push(`ISRG P/E ${pe.toFixed(1)}x: normal own-history range (premium franchise)`); }
        else if (pe < 80)  { score += 6;   notes.push(`ISRG P/E ${pe.toFixed(1)}x: above own-history norm`); }
        else if (pe < 90)  { score += 14;  notes.push(`ISRG P/E ${pe.toFixed(1)}x: stretched`); }
        else               { score += 20;  notes.push(`ISRG P/E ${pe.toFixed(1)}x: extreme`); }
      }
    }

    // Forward PEG (premium-franchise bands) — if available from LLM-sourced fundamentals
    if (data.fundamentals?.forward_peg != null) {
      const peg = data.fundamentals.forward_peg;
      if (peg < 2.0)      { score += -8; notes.push(`Forward PEG ${peg.toFixed(2)}: cheap on growth — strong buy`); }
      else if (peg < 2.8) { score += -3; notes.push(`Forward PEG ${peg.toFixed(2)}: reasonable for premium franchise`); }
      else if (peg < 3.0) { score += 0;  notes.push(`Forward PEG ${peg.toFixed(2)}: normal`); }
      else if (peg < 3.5) { score += 4;  notes.push(`Forward PEG ${peg.toFixed(2)}: rich on growth`); }
      else                { score += 10; notes.push(`Forward PEG ${peg.toFixed(2)}: expensive on growth — trim bias`); }
    }

    // Moat status — the structural binary #1 (categorical, LLM-sourced from
    // Hugo installed-base/procedure evidence + Ottava timeline). "Probing" is
    // the EXPECTED state with two entrants — neutral, not a warning.
    if (data.fundamentals?.moat_status) {
      const ms = String(data.fundamentals.moat_status).toLowerCase();
      if (ms === "intact")        { score += -4; notes.push(`Moat status: INTACT — no measurable procedure-share erosion`); }
      else if (ms === "probing")  { score += 0;  notes.push(`Moat status: probing — competitor placements growing, no procedure-share loss (expected state)`); }
      else if (ms === "eroding")  { score += 18; notes.push(`Moat status: ERODING — measurable procedure-share loss — thesis pressure`); }
      else if (ms === "breached") { score += 35; notes.push(`Moat status: BREACHED — structural share loss — THESIS BREAK`); }
    }

    // 2027 instrument-lifespan transition — the structural binary #2.
    // Unquantified fear while fundamentals beat = the narrative-evidence gap
    // (buy). Quantified-manageable = relief re-rating catalyst (stronger buy).
    // Quantified-material = thesis-level annuity impairment.
    if (data.fundamentals?.instrument_transition_status) {
      const it = String(data.fundamentals.instrument_transition_status).toLowerCase();
      if (it === "unquantified_fear")          { score += -5; notes.push(`2027 instrument transition: UNQUANTIFIED FEAR — market can't size it while fundamentals beat (the alpha)`); }
      else if (it === "quantified_manageable") { score += -8; notes.push(`2027 instrument transition: QUANTIFIED MANAGEABLE — relief re-rating catalyst`); }
      else if (it === "quantified_material")   { score += 25; notes.push(`2027 instrument transition: QUANTIFIED MATERIAL — annuity impairment, THESIS-LEVEL event`); }
    }

    // TIPS overlay — premium multiple = long-duration rate sensitivity
    const tips = macro?.tips10y;
    if (tips != null) {
      if (tips > 3)        { score += 8;  notes.push(`TIPS ${tips}%: very restrictive — severe premium-multiple headwind`); }
      else if (tips > 2.5) { score += 4;  notes.push(`TIPS ${tips}%: restrictive — premium-multiple headwind`); }
      else if (tips > 2)   { score += 2;  notes.push(`TIPS ${tips}%: mildly restrictive`); }
      else if (tips < 0)   { score += -8; notes.push(`TIPS ${tips}%: accommodative — premium multiples expand`); }
      else if (tips < 1)   { score += -3; notes.push(`TIPS ${tips}%: low real rates — multiple tailwind`); }
    }

    // VIX overlay
    const vix = macro?.vix;
    if (vix != null) {
      if (vix > 35)      { score += -5; notes.push(`VIX ${vix}: panic — category-king quality bid in fear regime`); }
      else if (vix > 25) { score += -2; notes.push(`VIX ${vix}: elevated fear`); }
      else if (vix < 12) { score += 3;  notes.push(`VIX ${vix}: complacency — premium multiple vulnerable`); }
    }

    // DXY overlay — ~1/3 international revenue, mild FX sensitivity
    if (macro?.dxy != null) {
      const dxy = macro.dxy;
      if (dxy > 130)      { score += 2;  notes.push(`DXY ${dxy}: very strong USD — mild FX headwind`); }
      else if (dxy > 125) { score += 1;  notes.push(`DXY ${dxy}: strong USD`); }
      else if (dxy < 115) { score += -2; notes.push(`DXY ${dxy}: weak USD — FX tailwind`); }
    }

    return { score: clamp(score), notes };
  }

  if (isRDDT) {
    // Ads-cohort P/E vs META/PINS/APP. Unlike ISRG/NOW there is NO structural
    // premium baseline — RDDT sits INSIDE the cohort band. NOTE the basis is
    // TRAILING (all Finnhub aux metrics are); the LLM layer reasons on forward.
    if (data.cohort_valuation && data.cohort_valuation.premium_pct != null) {
      const prem = data.cohort_valuation.premium_pct;
      if (prem < -25)      { score += -18; notes.push(`RDDT P/E ${prem.toFixed(1)}% vs ads cohort: deeply compressed — buy`); }
      else if (prem < -15) { score += -12; notes.push(`RDDT P/E ${prem.toFixed(1)}% vs ads cohort: compressed — buy bias`); }
      else if (prem < 0)   { score += -5;  notes.push(`RDDT P/E ${prem.toFixed(1)}% vs ads cohort: below cohort — buy lean`); }
      else if (prem <= 20) { score += 0;   notes.push(`RDDT P/E +${prem.toFixed(1)}% vs ads cohort: inside normal band`); }
      else if (prem < 40)  { score += 4;   notes.push(`RDDT P/E +${prem.toFixed(1)}% vs ads cohort: upper-normal band`); }
      else if (prem < 80)  { score += 12;  notes.push(`RDDT P/E +${prem.toFixed(1)}% vs ads cohort: above normal — trim bias`); }
      else                 { score += 20;  notes.push(`RDDT P/E +${prem.toFixed(1)}% vs ads cohort: rich even on this growth — trim`); }
    } else {
      // Absolute trailing-P/E fallback with DELIBERATELY WIDE, HUMBLE BANDS.
      // RDDT listed March 2024 — there is no trustworthy own-history P/E norm
      // to anchor tight bands against, and the earnings denominator is still
      // inflecting. Wide bands are the honest representation of that ignorance.
      const pe = data.valuation?.trailingPE;
      if (pe != null && pe > 0) {
        if (pe < 20)       { score += -12; notes.push(`RDDT P/E ${pe.toFixed(1)}x: low for the growth rate (cohort data unavailable; bands wide — short listing history)`); }
        else if (pe < 28)  { score += -6;  notes.push(`RDDT P/E ${pe.toFixed(1)}x: below the growth-adjusted norm`); }
        else if (pe <= 40) { score += 0;   notes.push(`RDDT P/E ${pe.toFixed(1)}x: unremarkable for 50%+ growth`); }
        else if (pe < 55)  { score += 6;   notes.push(`RDDT P/E ${pe.toFixed(1)}x: elevated`); }
        else if (pe < 75)  { score += 12;  notes.push(`RDDT P/E ${pe.toFixed(1)}x: rich`); }
        else               { score += 18;  notes.push(`RDDT P/E ${pe.toFixed(1)}x: extreme`); }
      }
    }

    // ★ GUARDRAIL (a) — PEG ARTIFACT GATE. RDDT forward PEG sits near 0.09
    // because EPS is inflecting off a near-zero prior-year base, NOT because
    // the stock offers a 10x margin of safety. Anything below 0.4 scores ZERO
    // and is annotated. Without this gate the strategic layer pins near -100
    // on every run and the whole blend becomes uninformative.
    if (data.fundamentals?.forward_peg != null) {
      const peg = data.fundamentals.forward_peg;
      if (peg < 0.4)      { score += 0;  notes.push(`Forward PEG ${peg.toFixed(2)}: ARTIFACT (base effect — EPS inflecting off ~zero). Deliberately scored ZERO, not treated as a buy signal.`); }
      else if (peg < 0.8) { score += -8; notes.push(`Forward PEG ${peg.toFixed(2)}: genuinely attractive on growth`); }
      else if (peg < 1.4) { score += -3; notes.push(`Forward PEG ${peg.toFixed(2)}: fair`); }
      else if (peg < 2.0) { score += 0;  notes.push(`Forward PEG ${peg.toFixed(2)}: normal`); }
      else                { score += 8;  notes.push(`Forward PEG ${peg.toFixed(2)}: stretched on growth — trim bias`); }
    }

    // ★ GUARDRAIL (b) — PARTIAL-WINDOW DAMPING. P/S vs own history is the
    // flagship lens (P/S rather than P/E because margins are still inflecting),
    // but RDDT's "3-year" average covers ~2.4 years spanning the crossing into
    // GAAP profitability. Contributions are HALVED relative to the ISRG/NOW
    // own-history pattern. The signal is real; the precision is not.
    if (data.fundamentals?.ps_pct_of_3y_avg != null) {
      const ps = data.fundamentals.ps_pct_of_3y_avg;
      const partial = data.fundamentals?.own_history_window_partial === true;
      const tag = partial ? " [partial window — contribution halved]" : "";
      if (ps < 70)        { score += -8; notes.push(`P/S ${ps.toFixed(0)}% of own-history avg: well below${tag}`); }
      else if (ps < 80)   { score += -5; notes.push(`P/S ${ps.toFixed(0)}% of own-history avg: below${tag}`); }
      else if (ps <= 105) { score += 0;  notes.push(`P/S ${ps.toFixed(0)}% of own-history avg: in line${tag}`); }
      else if (ps < 120)  { score += 4;  notes.push(`P/S ${ps.toFixed(0)}% of own-history avg: above${tag}`); }
      else                { score += 8;  notes.push(`P/S ${ps.toFixed(0)}% of own-history avg: well above${tag}`); }
    }

    // Search-referral status — the structural binary #1. Logged-out user
    // acquisition runs through Google. "Choppy" is the CURRENT state and is
    // scored neutral on its own; it only becomes a buy when ad revenue is
    // simultaneously compounding, which is the fear-vs-evidence gap.
    if (data.fundamentals?.search_referral_status) {
      const sr = String(data.fundamentals.search_referral_status).toLowerCase();
      const adg = data.fundamentals?.ad_revenue_growth_yoy_pct;
      if (sr === "stable")                   { score += -8;  notes.push(`Search referral: STABLE — dependency quiet; structurally the lowest-risk non-catalyst state`); }
      else if (sr === "decoupling_progress") { score += -12; notes.push(`Search referral: DECOUPLING PROGRESS — the structural re-rating catalyst`); }
      else if (sr === "choppy") {
        if (adg != null && adg > 45)         { score += -5;  notes.push(`Search referral: CHOPPY while ad revenue +${adg.toFixed(1)}% — fear-vs-evidence gap is the alpha`); }
        else                                 { score += 0;   notes.push(`Search referral: CHOPPY — expected state; neutral without an ad-growth print to argue against it`); }
      }
      else if (sr === "deteriorating")       { score += 22;  notes.push(`Search referral: DETERIORATING — THESIS-LEVEL event, the falsifier landing`); }
    }

    // Data licensing — structural binary #2. Google + OpenAI >$200M/yr combined,
    // renewals unresolved with no stated timeline. Unresolved scores ZERO on
    // purpose: it is an unpriced option, not a base case.
    if (data.fundamentals?.licensing_status) {
      const ls = String(data.fundamentals.licensing_status).toLowerCase();
      if (ls === "renewed_up")        { score += -10; notes.push(`Data licensing: RENEWED UP — option struck in the money`); }
      else if (ls === "renewed_flat") { score += -4;  notes.push(`Data licensing: RENEWED FLAT — overhang cleared`); }
      else if (ls === "unresolved")   { score += 0;   notes.push(`Data licensing: UNRESOLVED — unpriced option, deliberately not in the base case`); }
      else if (ls === "renewed_down") { score += 10;  notes.push(`Data licensing: RENEWED DOWN — terms worsened`); }
      else if (ls === "lost")         { score += 20;  notes.push(`Data licensing: LOST — revenue line and the AI-corpus thesis both impaired`); }
    }

    // ★ NET share count change (POSITIVE = dilution). This is the shareholder-
    // return read for RDDT — NEVER buyback yield. RDDT repurchased $235M in
    // Q2'26 and share count still rose ~2.8%: stock comp exceeds repurchase.
    // This holding does not satisfy the portfolio's aggressive-buyback
    // criterion and the engine says so rather than scoring a gross figure.
    if (data.fundamentals?.share_count_change_yoy_pct != null) {
      const sc = data.fundamentals.share_count_change_yoy_pct;
      if (sc <= -2)      { score += -5; notes.push(`Net share count ${sc.toFixed(1)}% YoY: genuine buyback — per-share compounding`); }
      else if (sc <= 0)  { score += -2; notes.push(`Net share count ${sc.toFixed(1)}% YoY: flat to shrinking`); }
      else if (sc < 1.5) { score += 1;  notes.push(`Net share count +${sc.toFixed(1)}% YoY: mild dilution`); }
      else if (sc < 3)   { score += 3;  notes.push(`Net share count +${sc.toFixed(1)}% YoY: DILUTIVE — buyback does not offset stock comp (fails the portfolio's buyback criterion)`); }
      else if (sc < 5)   { score += 7;  notes.push(`Net share count +${sc.toFixed(1)}% YoY: materially dilutive — per-share compounding impaired`); }
      else               { score += 12; notes.push(`Net share count +${sc.toFixed(1)}% YoY: severe dilution`); }
    }

    // Competitive engagement threat — placements/launches are NOT evidence;
    // measurable engagement share is.
    if (data.fundamentals?.competitive_threat) {
      const ct = String(data.fundamentals.competitive_threat).toLowerCase();
      if (ct === "negligible")        { score += -2; notes.push(`Competitive threat: negligible`); }
      else if (ct === "emerging")     { score += 0;  notes.push(`Competitive threat: emerging — entrants present, no measured engagement loss (expected state)`); }
      else if (ct === "taking_share") { score += 20; notes.push(`Competitive threat: TAKING SHARE — measurable engagement loss, THESIS-LEVEL event`); }
    }

    // TIPS overlay — a 50%-growth name is long-duration regardless of a modest
    // forward multiple; real rates move the discount rate on the ARPU runway.
    const tips = macro?.tips10y;
    if (tips != null) {
      if (tips > 3)        { score += 8;  notes.push(`TIPS ${tips}%: very restrictive — growth-duration headwind`); }
      else if (tips > 2.5) { score += 4;  notes.push(`TIPS ${tips}%: restrictive`); }
      else if (tips > 2)   { score += 2;  notes.push(`TIPS ${tips}%: mildly restrictive`); }
      else if (tips < 0)   { score += -8; notes.push(`TIPS ${tips}%: accommodative — growth-duration tailwind`); }
      else if (tips < 1)   { score += -3; notes.push(`TIPS ${tips}%: low real rates`); }
    }

    // VIX overlay — beta 1.94 means broad fear overshoots on this name
    const vix = macro?.vix;
    if (vix != null) {
      if (vix > 35)      { score += -6; notes.push(`VIX ${vix}: panic — beta-1.94 overshoot creates the entry`); }
      else if (vix > 25) { score += -3; notes.push(`VIX ${vix}: elevated fear`); }
      else if (vix < 12) { score += 3;  notes.push(`VIX ${vix}: complacency — high-beta growth vulnerable`); }
    }

    return { score: clamp(score), notes };
  }

  // ─── MLM STRATEGIC (V8.4): FWD PE + EV/EBITDA + VMC TWIN + FUNDING + LNA ──
  if (isMLM) {
    // ★★ GUARDRAIL (a) — DIVESTITURE-GAIN PE GATE, part 1: the cohort premium.
    // fetch-market-data v4.17 computes the aggregates-cohort premium off
    // Finnhub TRAILING P/E and sets premium_pct_reliable = false when the
    // discount is steeper than -35% versus a same-industry cohort. MLM's TTM
    // window carries a large non-operating gain from the Quikrete asset
    // exchange, which drives that premium near -50%. Honouring the flag is what
    // stops a fabricated deep-discount BUY from entering the composite.
    const cv = data.cohort_valuation;
    if (cv && cv.premium_pct != null && cv.premium_pct_reliable === false) {
      score += 0;
      notes.push(`MLM P/E ${cv.premium_pct.toFixed(1)}% vs aggregates cohort: ARTIFACT (trailing basis contaminated by the Quikrete divestiture gain). Deliberately scored ZERO — routed to forward PE / EV/EBITDA instead.`);
    } else if (cv && cv.premium_pct != null) {
      // Tighter bands than RDDT's ads cohort: two aggregates franchises with
      // materially identical business models should track closely.
      const prem = cv.premium_pct;
      if (prem < -20)      { score += -16; notes.push(`MLM P/E ${prem.toFixed(1)}% vs aggregates cohort: deeply discounted — buy`); }
      else if (prem < -8)  { score += -10; notes.push(`MLM P/E ${prem.toFixed(1)}% vs aggregates cohort: discounted — buy bias`); }
      else if (prem <= 10) { score += 0;   notes.push(`MLM P/E ${prem >= 0 ? "+" : ""}${prem.toFixed(1)}% vs aggregates cohort: inside normal band`); }
      else if (prem <= 18) { score += 5;   notes.push(`MLM P/E +${prem.toFixed(1)}% vs aggregates cohort: upper-normal band`); }
      else                 { score += 14;  notes.push(`MLM P/E +${prem.toFixed(1)}% vs aggregates cohort: rich vs the complex — trim`); }
    }

    // ★ VMC TWIN PREMIUM — the flagship strategic read, on the MA/V twin
    // pattern. Same artifact gate applies: if the trailing basis is
    // contaminated, the twin comparison is equally meaningless.
    if (cv && cv.mlm_vs_vmc_pct != null && cv.premium_pct_reliable !== false) {
      const tw = cv.mlm_vs_vmc_pct;
      if (tw < -15)      { score += -12; notes.push(`MLM ${tw.toFixed(1)}% vs VMC: the twin is trading at a wide premium — dislocation`); }
      else if (tw < -8)  { score += -7;  notes.push(`MLM ${tw.toFixed(1)}% vs VMC: discounted to its own twin`); }
      else if (tw <= 10) { score += 0;   notes.push(`MLM ${tw >= 0 ? "+" : ""}${tw.toFixed(1)}% vs VMC: parity band — normal`); }
      else               { score += 8;   notes.push(`MLM +${tw.toFixed(1)}% vs VMC: premium to its own twin — trim bias`); }
    }

    // ★★ GUARDRAIL (a) part 2 — ABSOLUTE trailing P/E is scored ZERO whenever
    // trailing < 0.6 x forward. Identical predicate to isTrailingPeArtifact()
    // in mlm-strategy.jsx v1; keep the two in sync if either moves.
    const pe = data.valuation?.trailingPE;
    const fpe = data.fundamentals?.forward_pe;
    const peArtifact = (pe != null && fpe != null && pe > 0 && fpe > 0 && pe < 0.6 * fpe);
    if (peArtifact) {
      score += 0;
      notes.push(`Trailing P/E ${pe.toFixed(1)}x vs forward ${fpe.toFixed(1)}x: DIVESTITURE-GAIN ARTIFACT (trailing < 0.6x forward). Scored ZERO — a TTM profit margin above gross margin cannot come from operations.`);
    }

    // FORWARD P/E — the load-bearing multiple precisely because trailing is
    // contaminated. Only scored when the consensus basis is established: a
    // standalone forward EPS compared against a pro-forma context is the
    // mixed-basis error Guardrail (b') exists to prevent.
    if (fpe != null && fpe > 0) {
      const basis = data.fundamentals?.forward_pe_consensus_basis;
      if (basis === "mixed_or_unknown") {
        notes.push(`Forward P/E ${fpe.toFixed(1)}x: consensus basis UNKNOWN (standalone vs LNA pro-forma) — not scored; EV/EBITDA carries the valuation read instead`);
      } else {
        const tag = basis ? ` [${basis}]` : "";
        if (fpe < 22)      { score += -14; notes.push(`Forward P/E ${fpe.toFixed(1)}x: cheap for a reserve-moat franchise${tag}`); }
        else if (fpe < 24) { score += -9;  notes.push(`Forward P/E ${fpe.toFixed(1)}x: buy zone${tag}`); }
        else if (fpe < 26) { score += -4;  notes.push(`Forward P/E ${fpe.toFixed(1)}x: lower end of fair${tag}`); }
        else if (fpe <= 32){ score += 0;   notes.push(`Forward P/E ${fpe.toFixed(1)}x: fair for the growth + moat profile${tag}`); }
        else if (fpe <= 36){ score += 7;   notes.push(`Forward P/E ${fpe.toFixed(1)}x: elevated${tag}`); }
        else               { score += 14;  notes.push(`Forward P/E ${fpe.toFixed(1)}x: stretched${tag}`); }
      }
    }

    // EV/EBITDA — the cleaner lens whenever the forward-PE basis is murky,
    // because both legs are controlled here rather than by sell-side consensus.
    if (data.fundamentals?.ev_ebitda != null) {
      const ev = data.fundamentals.ev_ebitda;
      const evb = data.fundamentals?.ev_ebitda_basis;
      const tag = evb ? ` [${evb}]` : "";
      if (ev < 14)      { score += -12; notes.push(`EV/EBITDA ${ev.toFixed(1)}x: cheap vs the franchise's own history${tag}`); }
      else if (ev < 15) { score += -8;  notes.push(`EV/EBITDA ${ev.toFixed(1)}x: buy zone${tag}`); }
      else if (ev <= 19){ score += 0;   notes.push(`EV/EBITDA ${ev.toFixed(1)}x: fair${tag}`); }
      else if (ev <= 21){ score += 5;   notes.push(`EV/EBITDA ${ev.toFixed(1)}x: upper end of fair${tag}`); }
      else              { score += 12;  notes.push(`EV/EBITDA ${ev.toFixed(1)}x: rich${tag}`); }
    }

    // ★★ GUARDRAIL (b') — BASIS-CONSISTENCY ASSERTION. The pro-forma multiple
    // is scored ONLY when both legs are confirmed on the same basis. The error
    // this blocks: spot EV/EBITDA (~17.8x, TRAILING EBITDA) against a pro-forma
    // ~15.6x (2026 EBITDA) reads as a two-turn re-rating. Like-for-like FORWARD
    // it is ~15.8x standalone vs ~15.6x pro-forma — modestly accretive, roughly
    // neutral. A mixed-basis multiple is a lie that looks like data.
    if (data.fundamentals?.pro_forma_ev_ebitda != null) {
      const pf = data.fundamentals.pro_forma_ev_ebitda;
      if (data.fundamentals?.pro_forma_basis_consistent === true) {
        if (pf < 14)      { score += -8; notes.push(`Pro-forma EV/EBITDA ${pf.toFixed(1)}x: LNA bought below MLM's own multiple — accretive`); }
        else if (pf < 16) { score += -4; notes.push(`Pro-forma EV/EBITDA ${pf.toFixed(1)}x: modestly accretive`); }
        else if (pf <= 19){ score += 0;  notes.push(`Pro-forma EV/EBITDA ${pf.toFixed(1)}x: neutral to the standalone multiple`); }
        else              { score += 8;  notes.push(`Pro-forma EV/EBITDA ${pf.toFixed(1)}x: the deal makes the multiple worse — dilutive on valuation`); }
      } else {
        notes.push(`Pro-forma EV/EBITDA ${pf.toFixed(1)}x: BASIS NOT CONFIRMED CONSISTENT — not scored (mixed trailing/forward legs produce a spurious re-rating)`);
      }
    }

    // ── FEDERAL AUTHORIZATION — the dominant structural binary. IIJA expires
    // 2026-09-30; without reauthorization formula programs revert to pre-IIJA
    // baseline in FY2027 (~$28B/yr cut). ⚠ A short-term extension is the BASE
    // CASE and scores ZERO, not negative — patches are the historical rule.
    if (data.fundamentals?.federal_authorization_status) {
      const fa = String(data.fundamentals.federal_authorization_status).toLowerCase();
      if (fa === "multiyear_enacted_at_or_above_iija") { score += -18; notes.push(`Federal authorization: MULTIYEAR AT/ABOVE IIJA — multi-year volume visibility restored, the re-rating catalyst`); }
      else if (fa === "short_term_extension")          { score += 0;   notes.push(`Federal authorization: SHORT-TERM EXTENSION — the base case and the historical norm (12 extensions after TEA-21, 10 after SAFETEA-LU). Scored ZERO, not as a downgrade.`); }
      else if (fa === "pending_no_action")             { score += 3;   notes.push(`Federal authorization: PENDING, no action — mild uncertainty premium as the deadline approaches`); }
      else if (fa === "multiyear_enacted_below_iija")  { score += 20;  notes.push(`Federal authorization: MULTIYEAR BELOW IIJA — the volume cycle is structurally impaired. THESIS-LEVEL.`); }
      else if (fa === "lapsed")                        { score += 16;  notes.push(`Federal authorization: LAPSED — formula funding reverting to pre-IIJA baseline`); }
    }

    // State DOT budgets — the partial buffer against federal uncertainty.
    if (data.fundamentals?.state_dot_budget_trend) {
      const dt = String(data.fundamentals.state_dot_budget_trend).toLowerCase();
      if (dt === "accelerating")     { score += -6; notes.push(`State DOT budgets: ACCELERATING — buffers federal uncertainty`); }
      else if (dt === "contracting") { score += 6;  notes.push(`State DOT budgets: CONTRACTING — the buffer is gone`); }
    }

    // ── LNA (Lhoist) — TREATED AS A KNOWN FORWARD EVENT. Approvals landed
    // 2026-08-05 and the $6.5B notes priced 2026-08-12, so the model scores
    // pro-forma rather than waiting for close.
    // ★★ GUARDRAIL (b) — LEVERAGE IS SCORED ON THE GLIDEPATH, NOT THE LEVEL.
    // 3.7x at close is the plan working exactly as announced. Penalising the
    // level would trim on a deal that is already approved and financed.
    if (data.fundamentals?.delever_glidepath_status) {
      const gp = String(data.fundamentals.delever_glidepath_status).toLowerCase();
      const lev = data.fundamentals?.pro_forma_net_leverage;
      const levStr = lev != null ? ` (${lev.toFixed(2)}x)` : "";
      if (gp === "ahead")                   { score += -8; notes.push(`LNA delever glidepath: AHEAD${levStr} — integration outperforming`); }
      else if (gp === "on_track")           { score += -3; notes.push(`LNA delever glidepath: ON TRACK${levStr} — leverage is a non-event while the path holds`); }
      else if (gp === "not_yet_measurable") { score += 0;  notes.push(`LNA delever glidepath: not yet measurable${levStr} — pre-close, scored neutral`); }
      else if (gp === "behind")             { score += 14; notes.push(`LNA delever glidepath: BEHIND${levStr} — the deal is not working as underwritten`); }
    }
    if (data.fundamentals?.ma_integration_state) {
      const st = String(data.fundamentals.ma_integration_state).toLowerCase();
      if (st === "terminated") {
        score += 6;
        notes.push(`LNA state: TERMINATED — the pro-forma frame is void; every multiple above must be re-read on a standalone basis and the lime diversification thesis is gone`);
      } else if (st === "complete") {
        notes.push(`LNA state: COMPLETE — integration finished; pro-forma is now actual`);
      }
    }

    // ★ NET share count change — sign convention INVERTED relative to RDDT:
    // NEGATIVE = buyback. MLM is down ~1.1% YoY and genuinely satisfies the
    // portfolio's aggressive-buyback criterion, which RDDT never did.
    if (data.fundamentals?.share_count_change_yoy_pct != null) {
      const sc = data.fundamentals.share_count_change_yoy_pct;
      if (sc <= -2)      { score += -6; notes.push(`Net share count ${sc.toFixed(1)}% YoY: strong buyback — per-share compounding, satisfies the portfolio's buyback criterion`); }
      else if (sc <= -0.5){ score += -3; notes.push(`Net share count ${sc.toFixed(1)}% YoY: genuine buyback — meets the criterion`); }
      else if (sc <= 0.5){ score += 0;  notes.push(`Net share count ${sc >= 0 ? "+" : ""}${sc.toFixed(1)}% YoY: flat`); }
      else if (sc < 3)   { score += 3;  notes.push(`Net share count +${sc.toFixed(1)}% YoY: dilutive`); }
      else               { score += 7;  notes.push(`Net share count +${sc.toFixed(1)}% YoY: materially dilutive`); }
    }
    // Pro-forma share count books the LNA stock consideration NOW rather than
    // being surprised at close. Deliberately scored LIGHTER than the realised
    // figure: issuing equity to buy EBITDA at ~15x is not the same event as
    // diluting to fund stock comp.
    if (data.fundamentals?.pro_forma_share_count_change_pct != null) {
      const pfs = data.fundamentals.pro_forma_share_count_change_pct;
      if (pfs > 15)      { score += 5; notes.push(`Pro-forma share count +${pfs.toFixed(1)}% (incl. LNA stock consideration): large issuance — but purchasing EBITDA at ~15x, not funding stock comp`); }
      else if (pfs > 5)  { score += 3; notes.push(`Pro-forma share count +${pfs.toFixed(1)}% (incl. LNA stock consideration): material issuance`); }
    }

    // Reserve life — the actual moat. A slow-moving structural constant, so it
    // is scored gently: it does not change quarter to quarter and should not
    // swing the composite.
    if (data.fundamentals?.reserve_life_years != null) {
      const rl = data.fundamentals.reserve_life_years;
      if (rl > 75)      { score += -5; notes.push(`Reserve life ${rl}y: multi-generational permitted position — the moat, quantified`); }
      else if (rl > 50) { score += -3; notes.push(`Reserve life ${rl}y: long permitted position`); }
      else if (rl < 25) { score += 5;  notes.push(`Reserve life ${rl}y: short for this industry — permitting risk is the moat risk`); }
    }

    // ROIC — flagged, not scored, while acquisitions inflate the denominator.
    if (data.fundamentals?.roic_pct != null) {
      const ro = data.fundamentals.roic_pct;
      const wc = data.fundamentals?.wacc_pct;
      if (data.fundamentals?.roic_denominator_distorted === true) {
        notes.push(`ROIC ${ro.toFixed(1)}%${wc != null ? ` vs WACC ${wc.toFixed(1)}%` : ""}: DENOMINATOR DISTORTED by fresh M&A (capital base inflated ahead of the earnings) — flagged, not scored as a quality break`);
      } else if (wc != null) {
        if (ro - wc > 3)      { score += -6; notes.push(`ROIC ${ro.toFixed(1)}% vs WACC ${wc.toFixed(1)}%: creating value`); }
        else if (ro - wc < -2){ score += 6;  notes.push(`ROIC ${ro.toFixed(1)}% vs WACC ${wc.toFixed(1)}%: destroying value on clean capital — genuine quality concern`); }
      }
    }

    // ⚠ DIVIDEND YIELD IS DELIBERATELY NOT SCORED. At ~0.64% MLM is not a yield
    // vehicle — this is not ENB, LIN or KOF. Scoring it in either direction
    // would import a signal the security does not carry.

    // TIPS overlay — lighter than RDDT's. MLM has real near-term earnings and
    // is far less duration-sensitive than a 50%-growth name, but construction
    // demand IS rate-sensitive through housing and project financing.
    const tips = macro?.tips10y;
    if (tips != null) {
      if (tips > 3)        { score += 5;  notes.push(`TIPS ${tips}%: restrictive — pressures residential and project financing`); }
      else if (tips > 2.5) { score += 3;  notes.push(`TIPS ${tips}%: mildly restrictive`); }
      else if (tips < 0)   { score += -5; notes.push(`TIPS ${tips}%: accommodative — construction financing tailwind`); }
      else if (tips < 1)   { score += -2; notes.push(`TIPS ${tips}%: low real rates`); }
    }

    // VIX overlay — modest amplitudes for beta 1.11.
    const vixS = macro?.vix;
    if (vixS != null) {
      if (vixS > 35)      { score += -4; notes.push(`VIX ${vixS}: panic — quality industrial on sale`); }
      else if (vixS > 25) { score += -2; notes.push(`VIX ${vixS}: elevated fear`); }
      else if (vixS < 12) { score += 2;  notes.push(`VIX ${vixS}: complacency`); }
    }

    return { score: clamp(score), notes };
  }

  // ─── UBER STRATEGIC (V8.5): OWNER FCF + AV SUPPLY + DELIVERY HERO + VALUE-TRAP GATE ──
  if (isUBER) {
    // ★★ GUARDRAIL (a) — GAAP EARNINGS GATE, part 1: the cohort premium.
    // fetch v4.19 hard-codes premium_pct_reliable = false: both sides of the
    // trailing comparison are GAAP-contaminated (UBER's tax release and equity
    // revaluations, LYFT's tax-benefit P/E). Never scored.
    const cv = data.cohort_valuation;
    if (cv && cv.premium_pct != null && cv.premium_pct_reliable === false) {
      notes.push(`UBER P/E ${cv.premium_pct.toFixed(1)}% vs marketplace cohort: GAAP TRAILING ON BOTH SIDES — record only, deliberately scored ZERO`);
    }

    // ★★ GUARDRAIL (a) part 2 — absolute GAAP trailing P/E is NEVER scored for
    // this name, by threshold or otherwise. The $4.9B tax release rolls off at
    // the 2026-11-04 print (trailing P/E roughly doubles with no change in the
    // business); the ±$1.5B quarterly equity revaluations never roll off.
    const pe = data.valuation?.trailingPE;
    if (pe != null && pe > 0) {
      const tr = data.fundamentals?.tax_release_in_ttm;
      notes.push(`GAAP trailing P/E ${pe.toFixed(1)}x: NOT SCORED — ${tr === true ? "TTM carries the $4.9B tax release (rolls off at the 2026-11-04 print — expect a mechanical jump) plus" : tr === false ? "tax release has rolled off, but TTM still carries" : "TTM carries"} quarterly equity-revaluation noise`);
    }

    // ★ OWNER FCF YIELD — the flagship lens. FCF minus SBC, on market cap. An
    // absolute anchor, which is why a 45% strategic weight is defensible on a
    // name whose GAAP-profitable history is short.
    const ofy = data.fundamentals?.owner_fcf_yield_pct;
    if (ofy != null) {
      if (ofy > 7)         { score += -16; notes.push(`Owner FCF yield ${ofy.toFixed(2)}% (after SBC): deep value`); }
      else if (ofy > 5.5)  { score += -10; notes.push(`Owner FCF yield ${ofy.toFixed(2)}% (after SBC): buy zone`); }
      else if (ofy >= 4)   { score += 0;   notes.push(`Owner FCF yield ${ofy.toFixed(2)}% (after SBC): fair`); }
      else if (ofy >= 3.5) { score += 4;   notes.push(`Owner FCF yield ${ofy.toFixed(2)}% (after SBC): lower end of fair`); }
      else                 { score += 10;  notes.push(`Owner FCF yield ${ofy.toFixed(2)}% (after SBC): rich`); }
    }

    // Non-GAAP forward P/E — secondary. The SBC treatment is tagged rather than
    // scored: an SBC-excluded EPS flatters the multiple, which is precisely why
    // owner FCF, not this, is the flagship.
    const fpe = data.fundamentals?.forward_pe_non_gaap;
    if (fpe != null && fpe > 0) {
      const sbcT = data.fundamentals?.non_gaap_eps_sbc_treatment;
      const tag = sbcT ? ` [EPS ${sbcT}]` : "";
      if (fpe < 14)       { score += -12; notes.push(`Forward P/E ${fpe.toFixed(1)}x (non-GAAP): cheap for 20%+ bookings growth${tag}`); }
      else if (fpe < 18)  { score += -8;  notes.push(`Forward P/E ${fpe.toFixed(1)}x (non-GAAP): buy zone${tag}`); }
      else if (fpe <= 26) { score += 0;   notes.push(`Forward P/E ${fpe.toFixed(1)}x (non-GAAP): fair${tag}`); }
      else if (fpe <= 32) { score += 5;   notes.push(`Forward P/E ${fpe.toFixed(1)}x (non-GAAP): elevated${tag}`); }
      else                { score += 12;  notes.push(`Forward P/E ${fpe.toFixed(1)}x (non-GAAP): stretched${tag}`); }
    }

    // ★★ GUARDRAIL (b') — BASIS ASSERTION. EV / Adj EBITDA is scored ONLY when
    // tagged adjusted_sbc_excluded_*. On the same ~$140B EV, GAAP EBITDA gives
    // ~18.7x, Adj EBITDA ~13.9x and Adj − SBC ~17.3x: five turns of apparent
    // cheapness come purely from basis. The other two are notes, never scored,
    // and never compared against a peer's figure on a different basis.
    const eva = data.fundamentals?.ev_adj_ebitda;
    const evb = data.fundamentals?.ev_adj_ebitda_basis;
    if (eva != null) {
      if (typeof evb === "string" && evb.startsWith("adjusted_sbc_excluded")) {
        if (eva < 14)       { score += -8; notes.push(`EV / Adj EBITDA ${eva.toFixed(1)}x [${evb}]: buy zone`); }
        else if (eva <= 20) { score += 0;  notes.push(`EV / Adj EBITDA ${eva.toFixed(1)}x [${evb}]: fair`); }
        else if (eva <= 24) { score += 4;  notes.push(`EV / Adj EBITDA ${eva.toFixed(1)}x [${evb}]: upper end of fair`); }
        else                { score += 10; notes.push(`EV / Adj EBITDA ${eva.toFixed(1)}x [${evb}]: rich`); }
      } else {
        notes.push(`EV / Adj EBITDA ${eva.toFixed(1)}x: BASIS UNTAGGED — not scored (a mixed-basis multiple is a lie that looks like data)`);
      }
    }
    if (data.fundamentals?.ev_adj_ebitda_less_sbc != null) {
      notes.push(`EV / (Adj EBITDA − SBC) ${data.fundamentals.ev_adj_ebitda_less_sbc.toFixed(1)}x: context — the SBC-honest version of the multiple above`);
    }
    if (data.fundamentals?.ev_gaap_ebitda != null) {
      notes.push(`EV / GAAP EBITDA ${data.fundamentals.ev_gaap_ebitda.toFixed(1)}x: context only — never compared against an adjusted figure`);
    }

    // ── AV SUPPLY STATE — the dominant structural binary. ⚠ The current state
    // (leader exiting, tail aggregating) is the BASE CASE and scores ZERO.
    const avState = resolveUBERRegime(data).state;
    if (avState) {
      const s = String(avState).toLowerCase();
      if (s === "partners_adding_uber_supply")          { score += -14; notes.push(`AV supply: PARTNERS ADDING UBER SUPPLY — supply decisions confirming the demand-aggregator thesis, the re-rating catalyst`); }
      else if (s === "leader_exiting_tail_aggregating") { score += 0;   notes.push(`AV supply: LEADER EXITING, TAIL AGGREGATING — CONTESTED, the base case and already in the price. Scored ZERO, not as a downgrade.`); }
      else if (s === "pending_unknown")                 { score += 2;   notes.push(`AV supply: PENDING / UNKNOWN — mild uncertainty premium`); }
      else if (s === "second_tier1_exiting")            { score += 16;  notes.push(`AV supply: SECOND TIER-1 OPERATOR EXITING — best supply routing around the network. THESIS-LEVEL.`); }
      else if (s === "exclusive_pipeline_slipping")     { score += 12;  notes.push(`AV supply: EXCLUSIVE PIPELINE SLIPPING — Uber's own hedge against disintermediation is late. THESIS-LEVEL.`); }
    }

    // Exclusive pipeline (Rivian, Lucid/Nuro) — LLM-sourced. Not re-penalised
    // when the config state already reads exclusive_pipeline_slipping.
    if (data.fundamentals?.exclusive_pipeline_status) {
      const ep = String(data.fundamentals.exclusive_pipeline_status).toLowerCase();
      if (ep === "on_track")                                              { score += -3; notes.push(`Exclusive AV pipeline: ON TRACK (Rivian, Lucid/Nuro milestones)`); }
      else if (ep === "slipping" && avState !== "exclusive_pipeline_slipping") { score += 10; notes.push(`Exclusive AV pipeline: SLIPPING — review UBER_AV_SUPPLY_REGIME_STATE in fetch-market-data`); }
      else if (ep === "not_yet_measurable")                               { notes.push(`Exclusive AV pipeline: not yet measurable — first deployments 2027-2028`); }
    }

    // ── DELIVERY HERO — scored STANDALONE until closed (decision 2026-10-27).
    // ★★ GUARDRAIL (d) — leverage against the stated <2x gross ceiling, never
    // the level. No synergies credited — none are quantified.
    if (data.fundamentals?.dh_offer_state) {
      const dh = String(data.fundamentals.dh_offer_state).toLowerCase();
      const basis = data.fundamentals?.dh_basis_scored ?? "standalone";
      if (dh === "lapsed")      { score += -3; notes.push(`Delivery Hero: offer LAPSED — capital returns to the buyback at a ~6% owner yield`); }
      else if (dh === "closed") { notes.push(`Delivery Hero: CLOSED — scored basis now ${basis}; revisit regime damping once DH EBITDA is disclosed`); }
      else                      { notes.push(`Delivery Hero: ${dh.replace(/_/g, " ").toUpperCase()} — scored ${basis}, no synergies credited`); }
    }
    if (data.fundamentals?.gross_leverage != null) {
      const gl = data.fundamentals.gross_leverage;
      if (gl > 2.0)      { score += 10; notes.push(`Gross leverage ${gl.toFixed(2)}x: BREACH of the stated <2x ceiling — the acquisition is not being financed as underwritten`); }
      else if (gl > 1.8) { score += 2;  notes.push(`Gross leverage ${gl.toFixed(2)}x: at the ceiling`); }
      else               { score += 0;  notes.push(`Gross leverage ${gl.toFixed(2)}x: inside the <2x ceiling — a non-event`); }
    }

    // ★★ GUARDRAIL (c) — NET share count, NEGATIVE = buyback. Never gross
    // dollars: repurchase pace slowed sharply while capital went to the DH
    // stake, yet the count kept falling. Pace is noted, never overrides.
    if (data.fundamentals?.share_count_change_yoy_pct != null) {
      const sc = data.fundamentals.share_count_change_yoy_pct;
      if (sc <= -2)        { score += -6; notes.push(`Net share count ${sc.toFixed(1)}% YoY: strong buyback — satisfies the portfolio's buyback criterion`); }
      else if (sc <= -0.5) { score += -3; notes.push(`Net share count ${sc.toFixed(1)}% YoY: genuine buyback — meets the criterion`); }
      else if (sc <= 0.5)  { score += 0;  notes.push(`Net share count ${sc >= 0 ? "+" : ""}${sc.toFixed(1)}% YoY: flat`); }
      else if (sc < 3)     { score += 3;  notes.push(`Net share count +${sc.toFixed(1)}% YoY: dilutive`); }
      else                 { score += 7;  notes.push(`Net share count +${sc.toFixed(1)}% YoY: materially dilutive`); }
    }
    if (data.fundamentals?.buyback_pace === "slowing") {
      notes.push(`Buyback pace: SLOWING — noted honestly; the net-count criterion decides, not the pace`);
    }
    if (data.fundamentals?.insider_buying_recent === true) {
      score += -2; notes.push(`Insider open-market buying in the last 90 days — small positive, never decisive`);
    }

    // ROIC — flagged, not scored, while the GAAP numerator carries tax and
    // revaluation items.
    if (data.fundamentals?.roic_gaap_inflated === true) {
      const ro = data.fundamentals?.roic_pct;
      notes.push(`ROIC${ro != null ? ` ${ro.toFixed(1)}%` : ""}: GAAP-INFLATED (tax release + equity revaluations in the numerator) — flagged, not scored`);
    }

    // ⚠ DIVIDEND YIELD IS A NON-FIELD — Uber pays no dividend. The PBR.A yield
    // logic this slot used to carry does not transfer.

    // TIPS overlay — real FCF today, but a 20%-growth marketplace is
    // meaningfully duration-sensitive; between MLM's and RDDT's amplitudes.
    const tips = macro?.tips10y;
    if (tips != null) {
      if (tips > 3)        { score += 6;  notes.push(`TIPS ${tips}%: very restrictive — growth-duration headwind`); }
      else if (tips > 2.5) { score += 3;  notes.push(`TIPS ${tips}%: restrictive`); }
      else if (tips < 0)   { score += -6; notes.push(`TIPS ${tips}%: accommodative — growth-duration tailwind`); }
      else if (tips < 1)   { score += -2; notes.push(`TIPS ${tips}%: low real rates`); }
    }

    // VIX overlay — amplitudes for beta 1.26.
    const vixS = macro?.vix;
    if (vixS != null) {
      if (vixS > 35)      { score += -5; notes.push(`VIX ${vixS}: panic — marketplace leader on sale`); }
      else if (vixS > 25) { score += -2; notes.push(`VIX ${vixS}: elevated fear`); }
      else if (vixS < 12) { score += 2;  notes.push(`VIX ${vixS}: complacency`); }
    }

    // ★★ GUARDRAIL (e) — VALUE-TRAP GATE. Cheapness is only a margin of safety
    // if the cash flow being discounted is not the one at risk. Under a
    // disintermediating regime with the Mobility canary broken (or unknown —
    // FAILS CLOSED) the strategic score is floored at 0: no strategic BUY.
    // The flag also drives the same floor on the BLENDED score in blendScores().
    const gate = isUBERValueTrapGateActive(data);
    if (gate) {
      if (score < 0) notes.push(`⛔ VALUE-TRAP GATE: AV supply DISINTERMEDIATING and the Mobility canary is below ${UBER_CANARY_FLOOR}% cc (or unknown) — strategic ${score} floored at 0. The yield is being measured on the cash flow that is leaking.`);
      else           notes.push(`⛔ VALUE-TRAP GATE active (AV supply disintermediating, canary broken or unknown) — strategic floored at 0`);
      score = Math.max(score, 0);
      return { score: clamp(score), notes, value_trap_gate_active: true };
    }

    return { score: clamp(score), notes };
  }

  // ─── CVX STRATEGIC (V8.6): NORMALIZED FCF AT THE DECK + IMPLIED BRENT + CYCLE GATE ──
  if (isCVX) {
    const reg = resolveCVXRegime(data);
    const fS = data.fundamentals || {};

    // ★★ GUARDRAIL (a) part 1 — trailing GAAP P/E is NEVER scored, and NOT via
    // the cyclical inversion. The 2026-10-30 print rolls Q3'25 out of the TTM
    // (trailing P/E ~22x → ~17x with no change in the business); the HESM exit
    // later books a $3–4B one-time loss that distorts it the other way.
    const pe = data.valuation?.trailingPE;
    if (pe != null && pe > 0) {
      const q3 = fS.q3_2025_in_ttm;
      notes.push(`GAAP trailing P/E ${pe.toFixed(1)}x: NOT SCORED — windfall/cycle-contaminated${q3 === true ? "; Q3'25 ($69 Brent) still in the TTM, rolls off after the 2026-10-30 print — expect a mechanical drop" : ""}`);
    }
    // Part 2 — the trailing twin premium vs XOM. fetch v4.20 hard-codes
    // premium_pct_reliable = false (windfall on both legs + CVX's Hess DD&A step-up).
    const tv = data.twin_valuation;
    if (tv && tv.premium_pct != null && tv.premium_pct_reliable === false) {
      notes.push(`CVX P/E ${tv.premium_pct >= 0 ? "+" : ""}${tv.premium_pct.toFixed(1)}% vs XOM [trailing GAAP]: record only, deliberately scored ZERO`);
    }

    // ★ NORMALIZED ADJUSTED FCF YIELD AT THE $70 / $3.50 DECK — the flagship.
    const n = computeCVXNormalization(data);
    if (n.yieldPct != null) {
      const tag = n.partial ? " [PARTIAL — Henry Hub or downstream missing; a CEILING while cracks are elevated]" : "";
      if (n.yieldPct > 7)                            { score += -16; notes.push(`Normalized FCF yield ${n.yieldPct.toFixed(2)}% at the deck: deep value${tag}`); }
      else if (n.yieldPct >= CVX_NORM_YIELD_BUY)     { score += -10; notes.push(`Normalized FCF yield ${n.yieldPct.toFixed(2)}% at the deck: value${tag}`); }
      else if (n.yieldPct >= 4.5)                    { score += 0;   notes.push(`Normalized FCF yield ${n.yieldPct.toFixed(2)}% at the deck: fair${tag}`); }
      else if (n.yieldPct >= CVX_NORM_YIELD_TRIM)    { score += 4;   notes.push(`Normalized FCF yield ${n.yieldPct.toFixed(2)}% at the deck: lower end of fair${tag}`); }
      else                                           { score += 10;  notes.push(`Normalized FCF yield ${n.yieldPct.toFixed(2)}% at the deck: rich${tag}`); }
    } else {
      notes.push(`Normalized FCF yield: inputs not in the engine's data (TTM adjusted FCF is LLM-sourced) — the LLM half carries this read`);
    }

    // Price-implied Brent at a 6% normalized yield — what long-run oil the stock discounts.
    if (n.impliedBrent != null) {
      const ib = n.impliedBrent;
      const spotStr = reg.brent != null ? ` vs spot $${reg.brent}` : "";
      if (ib < 65)       { score += -8; notes.push(`Price-implied Brent $${ib}${spotStr}: the stock discounts sub-deck oil — buy bias`); }
      else if (ib <= 80) { score += 0;  notes.push(`Price-implied Brent $${ib}${spotStr}: fair`); }
      else if (ib <= 85) { score += 3;  notes.push(`Price-implied Brent $${ib}${spotStr}: upper end of fair`); }
      else               { score += 8;  notes.push(`Price-implied Brent $${ib}${spotStr}: the stock discounts a durable war premium — rich`); }
    }

    // Forward twin premium vs XOM — SECONDARY (LLM-sourced forward P/Es).
    const fpe = fS.forward_pe_consensus, xpe = fS.xom_fwd_pe;
    if (fpe != null && fpe > 0 && xpe != null && xpe > 0) {
      const prem = +(((fpe / xpe) - 1) * 100).toFixed(1);
      if (prem < -10)     { score += -4; notes.push(`CVX forward P/E ${prem}% vs XOM: discount to twin (secondary)`); }
      else if (prem > 10) { score += 4;  notes.push(`CVX forward P/E +${prem}% vs XOM: rich vs twin (secondary)`); }
      else                { notes.push(`CVX forward P/E ${prem >= 0 ? "+" : ""}${prem}% vs XOM: normal (secondary)`); }
    }

    // Breakeven vs the $50 ceiling — the franchise claim itself.
    if (fS.breakeven_status) {
      const be = String(fS.breakeven_status).toLowerCase();
      if (be === "drifting")    { score += 6;  notes.push(`Capex + dividend breakeven DRIFTING above $50 — the franchise claim weakening`); }
      else if (be === "breach") { score += 14; notes.push(`Capex + dividend breakeven BREACHING $50 — the franchise claim is failing. THESIS-LEVEL.`); }
      else if (be === "inside") { notes.push(`Breakeven inside the <$50 ceiling`); }
    }

    // ★★ GUARDRAIL (c) — NET period-end share count, scored only on a clean
    // post-Hess base. Gross dollars never score.
    if (fS.share_count_change_yoy_pct != null) {
      const sc = fS.share_count_change_yoy_pct;
      if (fS.share_count_base_clean === true) {
        if (sc <= -2)        { score += -5; notes.push(`Net share count ${sc.toFixed(1)}% YoY (clean base): strong buyback — meets the portfolio criterion`); }
        else if (sc <= -0.5) { score += -3; notes.push(`Net share count ${sc.toFixed(1)}% YoY (clean base): meets the criterion`); }
        else if (sc <= 0.5)  { score += 0;  notes.push(`Net share count ${sc >= 0 ? "+" : ""}${sc.toFixed(1)}% YoY: flat`); }
        else                 { score += 4;  notes.push(`Net share count +${sc.toFixed(1)}% YoY on a clean base: dilutive`); }
      } else {
        notes.push(`Net share count ${sc >= 0 ? "+" : ""}${sc.toFixed(1)}% YoY: HESS-CONTAMINATED base (crosses 2025-07-18) — reported, not scored`);
      }
    }
    if (fS.buyback_vs_range === "below" && reg.brent != null && reg.brent > 80) {
      notes.push(`Buybacks below the $10–20B annual range with Brent above $80 — windfall routed to debt paydown`);
    }

    // ★★ GUARDRAIL (d) — leverage EX-deconsolidation.
    const ndr = fS.net_debt_ratio_ex_deconsolidation_pct;
    if (ndr != null) {
      if (ndr > 35)      { score += 8; notes.push(`Net debt ratio ${ndr.toFixed(1)}% ex-HESM: stretched`); }
      else if (ndr > 25) { score += 4; notes.push(`Net debt ratio ${ndr.toFixed(1)}% ex-HESM: elevated`); }
      else if (ndr < 15) { score += -2; notes.push(`Net debt ratio ${ndr.toFixed(1)}% ex-HESM: strong balance sheet`); }
      else               { notes.push(`Net debt ratio ${ndr.toFixed(1)}% ex-HESM`); }
    }

    if (fS.insider_net_selling_90d === true) {
      notes.push(`Insider net selling (90d): reported — not scored without confirming it is not option-related`);
    }
    if (fS.roce_spot_inflated === true) {
      notes.push(`ROCE${fS.roce_pct != null ? ` ${fS.roce_pct}%` : ""}: SPOT-INFLATED on windfall oil — flagged, not scored`);
    }
    // ⚠ Dividend yield is REPORTED, NOT SCORED — ENB's spread-vs-10Y logic is
    // not inherited; the dividend is a coverage question the normalization answers.
    const dy = data.valuation?.dividendYield;
    if (dy != null) notes.push(`Dividend yield ${dy}%: context only — not a bond-proxy signal`);

    // VIX overlay — panic is a buy only outside the windfall regime.
    const vixS = macro?.vix;
    if (vixS != null && !(reg.key === "dislocated" && reg.direction === "high")) {
      if (vixS > 35)      { score += -4; notes.push(`VIX ${vixS}: panic — capital-return major on sale`); }
      else if (vixS > 25) { score += -1; notes.push(`VIX ${vixS}: elevated fear`); }
    }

    // ★★ GUARDRAIL (e) — CYCLE-POSITION GATE. The flag also drives the same
    // clamp on the BLENDED score in blendScores().
    const gate = evaluateCVXCycleGate(data);
    const regTag = `Brent ${reg.deviationPct != null ? `${reg.deviationPct >= 0 ? "+" : ""}${reg.deviationPct}%` : "?"} vs the $70 deck`;
    if (gate.active && gate.side === "no_buy") {
      const why = n.yieldPct == null ? "normalization unavailable" : n.partial ? `normalized yield ${n.yieldPct}% on a PARTIAL normalization` : `normalized yield ${n.yieldPct}% < ${CVX_NORM_YIELD_BUY}%`;
      notes.push(`⛔ CYCLE-POSITION GATE (DISLOCATED-HIGH, ${regTag}; ${why}) — strategic ${score} floored at 0. The windfall cannot produce a strategic buy.`);
      score = Math.max(score, 0);
      return { score: clamp(score), notes, cycle_gate_active: true, cycle_gate_side: "no_buy" };
    }
    if (gate.active && gate.side === "no_trim") {
      notes.push(`⛔ CYCLE-POSITION GATE (DISLOCATED-LOW, ${regTag}; normalized yield ${n.yieldPct ?? "unavailable"} not below ${CVX_NORM_YIELD_TRIM}%) — strategic ${score} capped at 0. The trough cannot produce a strategic trim.`);
      score = Math.min(score, 0);
      return { score: clamp(score), notes, cycle_gate_active: true, cycle_gate_side: "no_trim" };
    }

    return { score: clamp(score), notes };
  }

  // ─── NVDA STRATEGIC (V8.7): CAPEX COVERAGE + FORWARD PEG THROUGH THE GATE + CLEAN TRAILING PE ──
  if (isNVDA) {
    const reg = resolveNVDARegime(data);
    const cov = computeNVDACoverage(data);
    const fS = data.fundamentals || {};
    const sS = data.strategic || {};
    const pick = k => fS[k] ?? sS[k] ?? null;
    const covFullOk = cov.ratio != null && !cov.partial && cov.ratio >= NVDA_COVERAGE_STRETCHED;

    // ★★ GUARDRAIL (a) part 1 — trailing GAAP P/E is NEVER scored. GAAP EPS
    // carries gains on equity securities (the marks on NVIDIA's own customer
    // stakes). The CLEAN figure is computed when the LLM supplies the inputs and
    // scored lightly as context.
    const pe = data.valuation?.trailingPE;
    const contaminated = nvdaGaapPeContaminated(data);
    const gains = pick("equity_gains_ttm_busd"), ni = pick("gaap_net_income_ttm_busd");
    if (pe != null && pe > 0) {
      const gStr = gains != null && ni != null && ni > 0 ? ` (equity-securities gains $${gains}B = ${((gains / ni) * 100).toFixed(0)}% of GAAP NI)` : "";
      notes.push(`GAAP trailing P/E ${pe.toFixed(1)}x: NOT SCORED — ${contaminated ? "equity-gains contaminated" : "clean this period, still a peak-cycle number"}${gStr}`);
    }
    const cleanPe = computeNVDACleanTrailingPe(data) ?? pick("clean_trailing_pe");
    if (cleanPe != null) {
      if (cleanPe < 24)      { score += -3; notes.push(`Clean trailing P/E ${cleanPe.toFixed(1)}x (ex equity gains): value — context`); }
      else if (cleanPe > 40) { score += 3;  notes.push(`Clean trailing P/E ${cleanPe.toFixed(1)}x (ex equity gains): rich — context`); }
      else                   { notes.push(`Clean trailing P/E ${cleanPe.toFixed(1)}x (ex equity gains): fair — context, secondary`); }
    }
    // Part 2 — the trailing twin premium vs AVGO. fetch v4.21 hard-codes
    // premium_pct_reliable = false (equity gains on one leg, VMware amortization on the other).
    const tv = data.twin_valuation;
    if (tv && tv.premium_pct != null && tv.premium_pct_reliable === false) {
      notes.push(`NVDA P/E ${tv.premium_pct >= 0 ? "+" : ""}${tv.premium_pct.toFixed(1)}% vs AVGO [trailing GAAP]: record only, deliberately scored ZERO`);
    }

    // ★ CAPEX COVERAGE RATIO — the flagship. Can the customers fund the next
    // year of the cycle from operations?
    const traj = pick("capex_guide_trajectory");
    const dd = computeDrawdownFromHigh(data);
    const nearHigh = dd != null && Math.abs(dd) < 10;
    if (cov.ratio != null) {
      const srcStr = cov.ocfBusd != null ? ` (OCF $${cov.ocfBusd}B / capex $${cov.capexBusd}B)` : "";
      const negStr = cov.negatives.length ? `; FCF-negative: ${cov.negatives.join(", ")}` : "";
      if (cov.partial) {
        notes.push(`Capex coverage ${cov.ratio}x [PARTIAL — a company missing; OVERSTATED if the missing name is a cash burner]${srcStr}${negStr}: bounded by the cycle gate, not scored on the buy side`);
        if (cov.ratio < NVDA_COVERAGE_STRETCHED) { score += 3; notes.push(`Even the partial read is below 1.0 — the customers are debt-funding the cycle`); }
      }
      else if (cov.ratio >= 1.3 && traj === "raised") { score += -16; notes.push(`Capex coverage ${cov.ratio}x with guides RAISED${srcStr}: self-funded and extending — strong strategic buy`); }
      else if (cov.ratio >= NVDA_COVERAGE_SELF_FUNDED) { score += -10; notes.push(`Capex coverage ${cov.ratio}x${srcStr}: SELF-FUNDED cycle — strategic buy${negStr}`); }
      else if (cov.ratio >= NVDA_COVERAGE_STRETCHED)   { score += 0;   notes.push(`Capex coverage ${cov.ratio}x${srcStr}: STRETCHED — the cycle is funded, barely${negStr}`); }
      else                                              { score += nearHigh ? 6 : 3; notes.push(`Capex coverage ${cov.ratio}x${srcStr}: DEBT-FUNDED — the digestion precondition${nearHigh ? ", with the stock within 10% of its high — trim bias" : ""}${negStr}`); }
    } else {
      notes.push(`Capex coverage: inputs not in the engine's data — the cycle gate fails CLOSED in expansion; the LLM half carries the read`);
    }

    // Forward PEG on FY2 consensus — read THROUGH the cycle gate. The 13–14x
    // FY28 multiple is a peak-cycle number; PEG ≤ 1.0 is NECESSARY, not
    // sufficient, for a buy (the gate below decides).
    const pg = computeNVDAForwardPeg(data);
    if (pg.peg != null) {
      const pegStr = `Forward PEG ${pg.peg.toFixed(2)}${pg.fwdPe2 != null ? ` (FY2 P/E ${pg.fwdPe2}x on +${pg.growthPct}% growth)` : ""}`;
      if (reg.key === "expansion") {
        if (pg.peg <= NVDA_PEG_BUY)       { score += -6; notes.push(`${pegStr}: earns the buy IF coverage agrees — necessary, not sufficient [expansion]`); }
        else if (pg.peg <= NVDA_PEG_FAIR) { score += 0;  notes.push(`${pegStr}: fair [expansion]`); }
        else if (pg.peg <= NVDA_PEG_TRIM) { score += 6;  notes.push(`${pegStr}: rich for a peak-cycle base [expansion]`); }
        else                              { score += 10; notes.push(`${pegStr}: very rich [expansion]`); }
      } else if (reg.key === "digestion") {
        if (pg.peg > NVDA_PEG_TRIM) { score += 6; notes.push(`${pegStr}: franchise-impairment threshold breached [digestion]`); }
        else                        { notes.push(`${pegStr} [digestion]: a trough multiple — not scored; the gate owns the trim side`); }
      } else {
        if (pg.peg <= NVDA_PEG_BUY)       { score += -8; notes.push(`${pegStr}: value [${reg.key}]`); }
        else if (pg.peg > NVDA_PEG_FAIR)  { score += 6;  notes.push(`${pegStr}: rich [${reg.key}]`); }
        else                              { notes.push(`${pegStr}: fair [${reg.key}]`); }
      }
    } else {
      notes.push(`Forward PEG: FY1/FY2 consensus not in the engine's data (LLM-sourced) — the gate cannot open on the buy side without it`);
    }

    // TTM FCF yield (TTM FCF LLM-sourced; market cap from Finnhub).
    const fcf = pick("fcf_ttm_busd"), mcap = pick("market_cap_busd") ?? (data.valuation?.marketCap != null ? data.valuation.marketCap / 1000 : null);
    if (fcf != null && mcap != null && mcap > 0) {
      const fy = +((fcf / mcap) * 100).toFixed(2);
      if (fy > 3)        { score += -4; notes.push(`TTM FCF yield ${fy}%: value`); }
      else if (fy < 1.5) { score += 4;  notes.push(`TTM FCF yield ${fy}%: rich`); }
      else               { notes.push(`TTM FCF yield ${fy}%: fair`); }
    }

    // Forward twin premium vs AVGO — SECONDARY (LLM-sourced forward P/Es).
    const fpe1 = pick("forward_pe_fy1"), ape = pick("avgo_fwd_pe");
    if (fpe1 != null && fpe1 > 0 && ape != null && ape > 0) {
      const prem = +(((fpe1 / ape) - 1) * 100).toFixed(1);
      if (prem < -15)     { score += -4; notes.push(`NVDA forward P/E ${prem}% vs AVGO: discount to the custom-silicon twin (secondary)`); }
      else if (prem > 15) { score += 4;  notes.push(`NVDA forward P/E +${prem}% vs AVGO: rich vs twin (secondary)`); }
      else                { notes.push(`NVDA forward P/E ${prem >= 0 ? "+" : ""}${prem}% vs AVGO: normal (secondary)`); }
    }

    // ★ GUARDRAIL (c) — vendor-financed demand carries a quality discount.
    const fin = pick("financed_demand_share_pct");
    if (fin != null) {
      if (fin > 15) { score += 4; notes.push(`Financed-demand share ${fin.toFixed(0)}% of revenue (OpenAI / CoreWeave / xAI / Nebius / the financing platforms) — quality discount`); }
      else          { notes.push(`Financed-demand share ${fin.toFixed(0)}%: within tolerance`); }
    }
    if (gains != null && gains > 0) notes.push(`Equity-securities gains $${gains}B in GAAP: the marks on customer stakes — never a positive`);

    // Buybacks — diluted share count YoY (NEGATIVE = buyback). ~$235B of capacity.
    const scYoY = pick("share_count_change_yoy_pct");
    if (scYoY != null) {
      if (scYoY <= -2)        { score += -5; notes.push(`Diluted share count ${scYoY.toFixed(1)}% YoY: strong buyback — meets the portfolio criterion`); }
      else if (scYoY <= -0.5) { score += -3; notes.push(`Diluted share count ${scYoY.toFixed(1)}% YoY: meets the criterion`); }
      else if (scYoY <= 0.5)  { score += 0;  notes.push(`Diluted share count ${scYoY >= 0 ? "+" : ""}${scYoY.toFixed(1)}% YoY: flat`); }
      else                    { score += 4;  notes.push(`Diluted share count +${scYoY.toFixed(1)}% YoY: dilutive — $235B of authorization not keeping pace with SBC`); }
    }
    if (pick("buyback_pace") === "accelerating" && covFullOk) { score += -2; notes.push(`Buyback pace accelerating with the customers' coverage intact`); }

    // Insiders — plan-based selling is a note; non-plan selling a small headwind.
    if (pick("insider_net_selling_90d") === true) {
      if (pick("insider_plan_based") === false) { score += 2; notes.push(`Insider net selling (90d), NOT plan-based — small headwind`); }
      else                                      { notes.push(`Insider net selling (90d): Rule 10b5-1 plan sales — reported, not scored`); }
    }

    // ★ GUARDRAIL (g) — Taiwan / supply headlines by CLASS, never on sight.
    const tw = pick("taiwan_headline_class");
    if (tw === "duration_changing")  { score += 8; notes.push(`Taiwan headline DURATION-CHANGING (blockade / interdiction / export regime) — the sole-foundry tail is live. Strategic headwind, and said so. Shared with ASML — sized upstream.`); }
    else if (tw === "nvda_asset")    { score += 3; notes.push(`Taiwan / supply headline hits an NVDA asset (N3 / CoWoS allocation, HBM, a customer) — assessed, small headwind`); }
    else if (tw === "noise")         { notes.push(`Taiwan headline: routine drills / rhetoric — zero`); }

    // ★ GUARDRAIL (f) — accelerator share. 80–85% is the band; below 75% the
    // custom-silicon thesis is winning faster than modelled.
    const accel = pick("accelerator_share_pct");
    if (accel != null) {
      if (accel < 75)      { score += 4; notes.push(`Accelerator share ${accel}%: below the 80–85% band — custom silicon taking share faster than modelled`); }
      else                 { notes.push(`Accelerator share ${accel}% (from ~92% in 2023): inside the band`); }
    }

    // ⚠ Dividend yield (~0.5%) is a NON-SIGNAL.
    const dy = data.valuation?.dividendYield;
    if (dy != null) notes.push(`Dividend yield ${dy}%: non-signal`);

    // VIX overlay — panic is a buy only when the customers can still fund the cycle.
    const vixS = macro?.vix;
    if (vixS != null) {
      if (covFullOk && vixS > 35)      { score += -4; notes.push(`VIX ${vixS}: panic with coverage ≥ 1.0 — platform franchise on sale`); }
      else if (covFullOk && vixS > 25) { score += -1; notes.push(`VIX ${vixS}: elevated fear`); }
      else if (vixS > 25)              { notes.push(`VIX ${vixS} with coverage ${cov.ratio ?? "?"}x${cov.partial ? " (partial)" : ""}: fear may be about the cycle — not scored`); }
    }

    // ★★ GUARDRAIL (e) — CYCLE-POSITION GATE. The flag also drives the same
    // clamp on the BLENDED score in blendScores().
    const gate = evaluateNVDACycleGate(data);
    const regTag = `guided ${reg.growthPct != null ? `${reg.growthPct >= 0 ? "+" : ""}${reg.growthPct}%` : "?"} sequential`;
    if (gate.active && gate.side === "no_buy") {
      const why = [
        cov.ratio == null ? "coverage unavailable" : cov.partial ? `coverage ${cov.ratio}x on a PARTIAL read` : cov.ratio < NVDA_COVERAGE_STRETCHED ? `coverage ${cov.ratio}x < 1.0` : null,
        pg.peg == null ? "forward PEG unavailable" : pg.peg > NVDA_PEG_BUY ? `forward PEG ${pg.peg} > ${NVDA_PEG_BUY}` : null,
        nvdaGrossMargin(data) == null ? "gross margin unavailable" : nvdaGrossMargin(data) < NVDA_GM_BROKEN_PCT ? `gross margin ${nvdaGrossMargin(data)}% < 70%` : null,
      ].filter(Boolean).join("; ");
      notes.push(`⛔ CYCLE-POSITION GATE (EXPANSION, ${regTag}; ${why}) — strategic ${score} floored at 0. The peak-cycle multiple cannot produce a strategic buy.`);
      score = Math.max(score, 0);
      return { score: clamp(score), notes, cycle_gate_active: true, cycle_gate_side: "no_buy" };
    }
    if (gate.active && gate.side === "no_trim") {
      notes.push(`⛔ CYCLE-POSITION GATE (DIGESTION, ${regTag}; franchise intact — gross margin ${nvdaGrossMargin(data) ?? "?"}% ≥ ${NVDA_FRANCHISE_GM_FLOOR_PCT}%, forward PEG ${pg.peg ?? "?"} ≤ ${NVDA_PEG_TRIM}) — strategic ${score} capped at 0. The trough cannot produce a strategic trim.`);
      score = Math.min(score, 0);
      return { score: clamp(score), notes, cycle_gate_active: true, cycle_gate_side: "no_trim" };
    }

    return { score: clamp(score), notes };
  }

  // ─── JPM STRATEGIC (V8.8): IMPLIED ROTCE ON A VERIFIED TANGIBLE BOOK + PEER-MEDIAN PREMIUM + RETURN GATE ──
  if (isJPM) {
    const reg = resolveJPMRegime(data, macro);
    const impl = resolveJPMImplied(data);
    const fS = data.fundamentals || {};
    const sS = data.strategic || {};
    const pick = k => fS[k] ?? sS[k] ?? null;
    const impaired = jpmFranchiseImpaired(data);

    // ★★ GUARDRAIL A — reported trailing P/E is NEVER scored. Reported EPS
    // carries significant items in both directions (a $4.6B Visa gain in Q2
    // 2026; securities losses in Q3). Core trailing P/E is context when the LLM
    // supplies it.
    const pe = data.valuation?.trailingPE;
    if (pe != null && pe > 0) {
      notes.push(`Reported trailing P/E ${pe.toFixed(1)}x: NOT SCORED — ${jpmReportedPeContaminated(data) ? "significant items contaminate reported EPS (or cannot be established)" : "clean this period; still secondary to implied ROTCE"}`);
    }
    const corePe = pick("core_trailing_pe");
    if (corePe != null) notes.push(`Core trailing P/E ${corePe.toFixed(1)}x (ex significant items): context`);

    // ★ IMPLIED ROTCE — the flagship. What return does the price discount, and
    // does the franchise earn it? Scored ONLY on a verified tangible book.
    const tbv = impl.tbv;
    const tbvStr = tbv.value != null ? `tangible book $${tbv.value.toFixed(2)}${tbv.periodEnd ? ` @${tbv.periodEnd}` : ""} [${tbv.basis}${tbv.stale ? ", STALE" : ""}]` : "tangible book unavailable";
    if (impl.impliedPct == null) {
      notes.push(`Implied ROTCE: UNAVAILABLE (${tbvStr}) — the flagship lens cannot be read`);
    } else {
      const lineStr = `P/TBV ${impl.pTbv.toFixed(2)}x → implied ROTCE ${impl.impliedPct.toFixed(1)}% at COE ${JPM_COE_PCT}% / g ${JPM_GROWTH_PCT}% (${impl.impliedLowCoePct?.toFixed(1)}% at COE 9, ${impl.impliedHighCoePct?.toFixed(1)}% at COE 11); ${tbvStr}`;
      const lines = `buy line ${impl.buyLinePrice != null ? "$" + impl.buyLinePrice.toFixed(0) : "—"} (${JPM_ROTCE_TARGET_PCT}%)${impl.trimLinePrice != null ? `, trim line $${impl.trimLinePrice.toFixed(0)} (core ROTCE ${impl.coreRotceTtmPct}%)` : ", trim line needs core ROTCE (LLM-sourced)"}`;
      if (impl.partial) {
        notes.push(`${lineStr} — PARTIAL (tangible book not verified): reported for the record, NOT SCORED in either direction`);
      } else if (impl.zone === "strong_buy") { score += -30; notes.push(`${lineStr}: STRONG BUY — the price discounts less than ${JPM_ROTCE_STRONG_BUY_PCT}% (${lines})`); }
      else if (impl.zone === "buy")          { score += -20; notes.push(`${lineStr}: BUY — at or below the through-the-cycle target (${lines})`); }
      else if (impl.zone === "lean_buy")     { score += -8;  notes.push(`${lineStr}: LEAN BUY — within ${JPM_LEAN_BUY_BAND_PP}pp of the target (${lines})`); }
      else if (impl.zone === "rich") {
        const over = impl.impliedPct - impl.coreRotceTtmPct;
        const v = over > 2 ? 25 : 15;
        score += v; notes.push(`${lineStr}: RICH — the price discounts ${over.toFixed(1)}pp MORE than the ${impl.coreRotceTtmPct}% the franchise earns (${lines})`);
      }
      else { notes.push(`${lineStr}: FAIR — between the target and ${impl.coreRotceTtmPct != null ? `the ${impl.coreRotceTtmPct}% the franchise earns` : "what the franchise earns (core ROTCE not in the engine's data — the RICH read is the LLM's)"} (${lines})`); }
    }

    // Premium to the peer-median P/TBV — SECONDARY, and never read on its own:
    // conditioned on the ROTCE lead and the regime.
    const prem = resolveJPMPremium(data, macro);
    if (prem.premiumPct != null) {
      const pStr = `JPM P/TBV ${prem.premiumPct >= 0 ? "+" : ""}${prem.premiumPct}% vs the ${prem.peersUsed}-peer median ${prem.peerMedianPTbv}x`;
      const leadStr = prem.rotceLeadPp != null ? `ROTCE lead ${prem.rotceLeadPp >= 0 ? "+" : ""}${prem.rotceLeadPp}pp` : "ROTCE lead unknown";
      if (prem.zone === "compressed")                  { score += -8; notes.push(`${pStr}: COMPRESSED with the ${leadStr} intact — buy bias (secondary)`); }
      else if (prem.zone === "compressed_unconfirmed") { notes.push(`${pStr}: compressed, ${leadStr} — UNCONFIRMED, not scored`); }
      else if (prem.zone === "earned_compression")     { notes.push(`${pStr}: compressed because the ${leadStr} has shrunk — the market is right; no signal`); }
      else if (prem.zone === "stretched")              { score += 5;  notes.push(`${pStr}: STRETCHED (>${JPM_PREMIUM_STRETCHED_PCT}%, ${leadStr}) — small trim bias (secondary; v1 bands)`); }
      else if (prem.zone === "flight_to_quality")      { notes.push(`${pStr}: stretched IN STRESS — flight to quality, not richness; scored ZERO`); }
      else                                             { notes.push(`${pStr}: normal (${leadStr})`); }
    } else if (data.cohort_valuation) {
      notes.push(`Peer-median P/TBV premium unavailable (${prem.peersUsed}/5 peers usable — need ${JPM_PEER_MIN_COUNT})`);
    }

    // Forward P/E on core EPS — CONTEXT. While core ROTCE runs above target the
    // multiple sits on above-target returns, so a low reading is not scored.
    const fpe = pick("forward_pe_fy1") ?? (data.price?.current != null && pick("fy1_eps_consensus") > 0 ? +(data.price.current / pick("fy1_eps_consensus")).toFixed(1) : null);
    if (fpe != null && fpe > 0) {
      const peakContext = impl.coreRotceTtmPct == null || impl.coreRotceTtmPct > JPM_ROTCE_TARGET_PCT + JPM_LEAN_BUY_BAND_PP;
      if (fpe > 15)                       { score += 3;  notes.push(`Forward P/E ${fpe.toFixed(1)}x vs ${JPM_FWD_PE_10Y_AVG}x 10y average: rich — context`); }
      else if (fpe < 11 && !peakContext)  { score += -3; notes.push(`Forward P/E ${fpe.toFixed(1)}x vs ${JPM_FWD_PE_10Y_AVG}x 10y average: value on near-target returns — context`); }
      else                                { notes.push(`Forward P/E ${fpe.toFixed(1)}x vs ${JPM_FWD_PE_10Y_AVG}x 10y average${peakContext ? " — sits on above-target (or unknown) returns: a low multiple is not scored" : ": fair"}`); }
    }

    // ★ GUARDRAIL C — capital rules are read on JPM's OWN quantified requirement,
    // never the sector headline. Sector relief is not JPM relief.
    const ruleStatus = pick("capital_rule_status");
    const req = pick("cet1_requirement_pct"), req28 = pick("cet1_requirement_2028_pct");
    if (ruleStatus === "final_quantified" && req != null && req28 != null) {
      const d = +(req28 - req).toFixed(2);
      if (d <= -0.25)     { score += -3; notes.push(`Capital rules, JPM's own figure: requirement ${req}% → ${req28}% in 2028 (${d}pp) — deployment capacity rises`); }
      else if (d >= 0.25) { score += 3;  notes.push(`Capital rules, JPM's own figure: requirement ${req}% → ${req28}% in 2028 (+${d}pp) — capacity falls, whatever the sector headline says`); }
      else                { notes.push(`Capital rules, JPM's own figure: requirement ${req}% → ${req28}% in 2028 — little change`); }
    } else if (ruleStatus) {
      notes.push(`Capital rules ${String(ruleStatus).replace(/_/g, " ")}: JPM has not quantified its own requirement — the sector headline is NOT scored (Guardrail C)`);
    }

    // Buybacks — NET share count YoY (NEGATIVE = buyback). The portfolio criterion.
    const scYoY = pick("share_count_change_yoy_pct");
    if (scYoY != null) {
      if (scYoY <= -2)        { score += -5; notes.push(`Share count ${scYoY.toFixed(1)}% YoY: strong buyback — meets the portfolio criterion`); }
      else if (scYoY <= -0.5) { score += -3; notes.push(`Share count ${scYoY.toFixed(1)}% YoY: meets the criterion`); }
      else if (scYoY <= 0.5)  { score += 0;  notes.push(`Share count ${scYoY >= 0 ? "+" : ""}${scYoY.toFixed(1)}% YoY: flat — below the criterion`); }
      else                    { score += 4;  notes.push(`Share count +${scYoY.toFixed(1)}% YoY: dilutive`); }
    }

    // Insiders — plan-based selling is a note; non-plan selling a small headwind.
    if (pick("insider_net_selling_90d") === true) {
      if (pick("insider_plan_based") === false) { score += 2; notes.push(`Insider net selling (90d), NOT plan-based — small headwind`); }
      else                                      { notes.push(`Insider net selling (90d): plan-based — reported, not scored`); }
    }

    // ★ GUARDRAIL F — succession is a falsifier watch, never a score input.
    const succ = pick("succession_status");
    if (succ && succ !== "stable") notes.push(`Succession ${String(succ).replace(/_/g, " ")}: WATCHED, NOT SCORED — trim only if the franchise metrics weaken after the handover (Guardrail F)`);

    // Dividend yield — an ordinary bank yield; reported, not scored.
    const dy = data.valuation?.dividendYield;
    if (dy != null) notes.push(`Dividend yield ${dy}%: reported, not scored`);

    // VIX overlay — panic is a buy on the flight-to-quality bank unless the
    // franchise itself is impaired.
    const vixS = macro?.vix;
    if (vixS != null) {
      if (impaired && vixS > 25)  { notes.push(`VIX ${vixS} with the franchise IMPAIRED: fear may be about JPM — not scored`); }
      else if (vixS > 35)         { score += -4; notes.push(`VIX ${vixS}: panic — the buyer of last resort on sale`); }
      else if (vixS > 25)         { score += -1; notes.push(`VIX ${vixS}: elevated fear`); }
    }

    // ★★ RETURN GATE. Rides the archetype-agnostic cycle_gate_* flags CVX and
    // NVDA set, so the same clamp is applied to the BLENDED score in
    // blendScores() — which gains one case for this archetype: "neutral".
    const gate = evaluateJPMReturnGate(data, macro);
    const regTag = jpmRegimeTag(reg);
    if (gate.active) {
      const buyWhy = impl.impliedPct == null ? "implied ROTCE cannot be computed" : tbv.stale ? `tangible book is STALE (${tbv.ageDays ?? "?"}d — a print has been missed)` : `tangible book is NOT VERIFIED (${tbv.basis ?? "no source"})`;
      const trimWhy = `STRESS regime (${regTag}) with the franchise intact — a provisioning quarter or a flight-to-quality premium is not a reason to sell`;
      if (gate.side === "no_buy") {
        notes.push(`⛔ RETURN GATE (buy side closed: ${buyWhy}) — strategic ${score} floored at 0. The model does not buy a multiple of a book it cannot verify.`);
        score = Math.max(score, 0);
      } else if (gate.side === "no_trim") {
        notes.push(`⛔ RETURN GATE (trim side closed: ${trimWhy}) — strategic ${score} capped at 0.`);
        score = Math.min(score, 0);
      } else {
        notes.push(`⛔ RETURN GATE (both sides closed: ${buyWhy}; ${trimWhy}) — strategic ${score} pinned at 0.`);
        score = 0;
      }
      return { score: clamp(score), notes, cycle_gate_active: true, cycle_gate_side: gate.side };
    }
    if (reg.key === "stress" && impaired) notes.push(`STRESS regime (${regTag}) but the franchise is IMPAIRED (CET1 buffer < ${JPM_BUFFER_FLOOR_BP}bp or core ROTCE < ${JPM_COE_PCT}%) — the trim side of the return gate is RELEASED`);
    else if (reg.key === "stress")        notes.push(`STRESS regime (${regTag}): the price verifiably discounts more than the franchise earns — the trim side of the return gate is RELEASED`);

    return { score: clamp(score), notes };
  }

  // ─── GENERIC STRATEGIC (fallback — currently only consumed by ASML) ──────
  const pe = data.valuation?.trailingPE;
  if (pe != null && pe > 0) {
    if (isCyclical) {
      if (pe > 100)     { score += -20; notes.push(`P/E ${pe.toFixed(0)}x: trough earnings — cyclical buy`); }
      else if (pe > 50) { score += -12; notes.push(`P/E ${pe.toFixed(0)}x: depressed earnings — cyclical buy`); }
      else if (pe > 25) { score += -5;  notes.push(`P/E ${pe.toFixed(0)}x: below-trend earnings`); }
      else if (pe > 15) { score += 0;   notes.push(`P/E ${pe.toFixed(0)}x: mid-cycle`); }
      else if (pe > 8)  { score += 10;  notes.push(`P/E ${pe.toFixed(0)}x: peak earnings — cyclical caution`); }
      else              { score += 20;  notes.push(`P/E ${pe.toFixed(0)}x: super-peak — cyclical trim`); }
    } else if (isASML) {
      if (pe < 18)       { score += -15; notes.push(`ASML P/E ${pe.toFixed(1)}x: deep value — very rare`); }
      else if (pe < 25)  { score += -10; notes.push(`ASML P/E ${pe.toFixed(1)}x: cheap for ASML`); }
      else if (pe < 32)  { score += -3;  notes.push(`ASML P/E ${pe.toFixed(1)}x: below normal compounder range`); }
      else if (pe <= 42) { score += 0;   notes.push(`ASML P/E ${pe.toFixed(1)}x: normal compounder range`); }
      else if (pe < 50)  { score += 5;   notes.push(`ASML P/E ${pe.toFixed(1)}x: rich`); }
      else               { score += 12;  notes.push(`ASML P/E ${pe.toFixed(1)}x: extreme — peak hype`); }
    } else {
      if (pe < 8)        { score += -15; notes.push(`P/E ${pe}: deep value`); }
      else if (pe < 12)  { score += -8;  notes.push(`P/E ${pe}: value`); }
      else if (pe < 18)  { score += -3;  notes.push(`P/E ${pe}: fair`); }
      else if (pe <= 25) { score += 0;   notes.push(`P/E ${pe}: moderate`); }
      else if (pe < 35)  { score += 8;   notes.push(`P/E ${pe}: rich`); }
      else if (pe < 50)  { score += 15;  notes.push(`P/E ${pe}: expensive`); }
      else               { score += 25;  notes.push(`P/E ${pe}: extreme`); }
    }
  }

  if (!isASML && !isENB) {
    const pb = data.valuation?.priceToBook;
    if (pb != null && pb > 0) {
      if (pb < 0.8)      { score += -10; notes.push(`P/B ${pb}: below book`); }
      else if (pb < 1.2) { score += -3;  notes.push(`P/B ${pb}: near book`); }
      else if (pb > 5)   { score += 8;   notes.push(`P/B ${pb}: premium`); }
      else if (pb > 10)  { score += 15;  notes.push(`P/B ${pb}: extreme premium`); }
    }
  }

  const dy = data.valuation?.dividendYield;
  if (dy != null && dy > 0 && !isENB && !isASML) {
    if (dy > 8)      { score += -10; notes.push(`Yield ${dy}%: very high`); }
    else if (dy > 5) { score += -5;  notes.push(`Yield ${dy}%: attractive`); }
    else if (dy > 3) { score += -2;  notes.push(`Yield ${dy}%: moderate`); }
  }

  const vix = macro?.vix;
  if (vix != null && !isENB) {
    if (isASML) {
      if (vix > 35)      { score += -10; notes.push(`VIX ${vix}: panic — ASML contrarian buy`); }
      else if (vix > 25) { score += -4;  notes.push(`VIX ${vix}: elevated fear — mild ASML buy bias`); }
      else if (vix < 12) { score += 3;   notes.push(`VIX ${vix}: complacency — marginal caution`); }
    } else {
      if (vix > 35)      { score += -8; notes.push(`VIX ${vix}: panic — contrarian buy`); }
      else if (vix > 25) { score += -3; notes.push(`VIX ${vix}: elevated fear`); }
      else if (vix < 13) { score += 5;  notes.push(`VIX ${vix}: complacency`); }
    }
  }

  const tips = macro?.tips10y;
  if (tips != null && !isENB) {
    if (isASML) {
      if (tips > 3)        { score += 8;   notes.push(`TIPS ${tips}%: very restrictive — long-duration headwind`); }
      else if (tips > 2.5) { score += 4;   notes.push(`TIPS ${tips}%: restrictive`); }
      else if (tips < 0)   { score += -8;  notes.push(`TIPS ${tips}%: accommodative — long-duration tailwind`); }
      else if (tips < 1)   { score += -3;  notes.push(`TIPS ${tips}%: low real rates`); }
    } else {
      if (tips > 2.5)     { score += 5;  notes.push(`TIPS ${tips}%: restrictive`); }
      else if (tips > 2)  { score += 2;  }
      else if (tips < 0)  { score += -5; notes.push(`TIPS ${tips}%: accommodative`); }
    }
  }

  return { score: clamp(score), notes };
}

// ─── COMPOSITE ──────────────────────────────────────────────────────────────
export function computeDeterministicScores(data, macro) {
  const tactical = scoreTactical(data, macro);
  const positional = scorePositional(data, macro);
  const strategic = scoreStrategic(data, macro);

  // V3: LIN regime-conditional weights override based on global PMI.
  // V8.1: regime conditioning extended to MSFT/NOW (real rate), LHX (ITA vs SPY
  // 30d factor flow), TMO (XBI 90d funding) — LIN V3 pattern, ±5pp shifts off
  // each static base. Other archetypes use their pre-set _weights, or the
  // default 25/35/40.
  let weights = data._weights || { t: 0.25, p: 0.35, s: 0.40 };
  let regime = null;
  let regimePmi = null;     // LIN only — numeric geo-weighted PMI (name kept for contract stability)
  let regimeDriver = null;  // V8.1 — numeric driver behind the regime choice
  let regimeBasis = null;   // V8.1 — "pmi" | "real_rate" | "ita_vs_spy_30d_pp" | "xbi_90d_return_pct"
  if (data._archetype === "oligopoly_quality_compounder") {
    const r = computeLINRegimeWeights(macro);
    weights = r.weights; regime = r.regime; regimePmi = r.pmi;
    regimeDriver = r.pmi; regimeBasis = "pmi";
  } else if (data._archetype === "ai_infra_quality_compounder" || data._archetype === "ai_workflow_quality_compounder") {
    const r = computeRealRateRegimeWeights(macro);
    weights = r.weights; regime = r.regime; regimeDriver = r.driver; regimeBasis = "real_rate";
  } else if (data._archetype === "defense_prime_backlog_compounder") {
    const r = computeLHXRegimeWeights(data);
    weights = r.weights; regime = r.regime; regimeDriver = r.driver; regimeBasis = "ita_vs_spy_30d_pp";
  } else if (data._archetype === "life_sciences_quality_compounder") {
    const r = computeTMORegimeWeights(data);
    weights = r.weights; regime = r.regime; regimeDriver = r.driver; regimeBasis = "xbi_90d_return_pct";
  } else if (data._archetype === "payments_network_quality_compounder") {
    const r = computeMARegimeWeights(data);
    weights = r.weights; regime = r.regime; regimeDriver = r.driver; regimeBasis = "duopoly_vs_spy_pp";
  } else if (data._archetype === "surgical_robotics_moat_compounder") {
    const r = computeISRGRegimeWeights(data);
    weights = r.weights; regime = r.regime; regimeDriver = r.driver; regimeBasis = "ihi_vs_spy_30d_pp";
  } else if (data._archetype === "hypergrowth_platform_monetizer") {
    const r = computeRDDTRegimeWeights(data);
    weights = r.weights; regime = r.regime; regimeDriver = r.driver; regimeBasis = "xlc_vs_spy_30d_pp";
  } else if (data._archetype === "reserve_moat_infrastructure_compounder") {
    const r = computeMLMRegimeWeights(data);
    weights = r.weights; regime = r.regime; regimeDriver = r.driver; regimeBasis = "federal_authorization_status";
  } else if (data._archetype === "marketplace_demand_aggregator") {
    const r = computeUBERRegimeWeights(data);
    weights = r.weights; regime = r.regime; regimeDriver = r.driver; regimeBasis = "av_supply_regime_state";
  } else if (data._archetype === "integrated_major_capital_returner") {
    const r = computeCVXRegimeWeights(data);
    weights = r.weights; regime = r.regime; regimeDriver = r.driver; regimeBasis = "brent_vs_70_deck_pct";
  } else if (data._archetype === "ai_compute_platform_cycle_leader") {
    const r = computeNVDARegimeWeights(data);
    weights = r.weights; regime = r.regime; regimeDriver = r.driver; regimeBasis = "guided_sequential_growth_pct";
  } else if (data._archetype === "fortress_franchise_capital_compounder") {
    const r = computeJPMRegimeWeights(data, macro);
    weights = r.weights; regime = r.regime; regimeDriver = r.driver; regimeBasis = "hy_oas_bp";
  }

  const composite = Math.round(
    tactical.score * weights.t +
    positional.score * weights.p +
    strategic.score * weights.s
  );

  return {
    tactical,
    positional,
    strategic,
    composite: { score: clamp(composite) },
    weights,
    regime,       // null for non-regime archetypes. LIN: expansion|neutral|contraction.
                  // MSFT/NOW: accommodative|neutral|restrictive. LHX: bid_active|neutral|bid_absent.
                  // TMO: thawing|neutral|frozen. MA: fear_receding|neutral|fear_regime (V8.2).
                  // ISRG: bid_active|neutral|bid_absent (V8.2).
                  // RDDT: bid_active|neutral|bid_absent (V8.3, off a 25/35/40 base).
                  // MLM: funded|neutral|unfunded, each optionally "_damped" post-LNA-close
                  // (V8.4, off a 20/35/45 base — LIN's triple, deliberately reused).
                  // UBER: aggregating|contested|disintermediating (V8.5, same triple;
                  // categorical gate — regimeDriver is null, regimeBasis carries it).
                  // CVX: anchored|transitional_high/_low|dislocated_high/_low (V8.6,
                  // same triple; numeric — regimeDriver = Brent % vs the $70 deck).
                  // NVDA: expansion|moderation|digestion|base|base_stale (V8.7, same
                  // triple at both extremes; numeric — regimeDriver = guided sequential
                  // growth %; "base_stale" = fetch v4.21's per-print guide predates the
                  // last print and the driver was withheld).
                  // JPM: benign|normal|stress_level|stress_velocity|stress_both|base (V8.8,
                  // LIN's triple; numeric — regimeDriver = HY OAS in bp; the stress
                  // suffix names the leg that fired — level > 450bp, velocity ≥ +100bp
                  // over 90 days, or both; "base" = no HY OAS reading).
    regimePmi,    // numeric geo-weighted PMI used to choose regime (LIN only — kept for contract stability)
    regimeDriver, // V8.1 — numeric driver behind the regime choice (PMI / real rate / pp / %)
    regimeBasis,  // V8.1/V8.2/V8.4 — "pmi" | "real_rate" | "ita_vs_spy_30d_pp" | "xbi_90d_return_pct" | "duopoly_vs_spy_pp" | "ihi_vs_spy_30d_pp" | "xlc_vs_spy_30d_pp" | "federal_authorization_status" | "av_supply_regime_state" | "brent_vs_70_deck_pct" | "guided_sequential_growth_pct" | "hy_oas_bp"
    allNotes: [...tactical.notes, ...positional.notes, ...strategic.notes],
  };
}

// ─── BLEND deterministic + LLM scores ───────────────────────────────────────
// Per-timeframe weights reflect where each component earns its keep:
//   Tactical:   numerical signals dominate → lean deterministic (70/30)
//   Positional: mixed → 50/50
//   Strategic:  narrative/catalyst-heavy → lean LLM (30/70)
const BLEND_WEIGHTS = {
  tactical:   { det: 0.70, llm: 0.30 },
  positional: { det: 0.50, llm: 0.50 },
  strategic:  { det: 0.30, llm: 0.70 },
};

// V3: Per-archetype blend overrides.
// LIN's positional and strategic now have many more deterministic inputs
// (ASU util, price/mix, BBB OAS, EPS revisions, premium delta, H2 layer),
// so we lean a bit more on deterministic for those layers.
// MSFT/LHX/TMO/NOW V1: use defaults — most strategic content (forward PE, PE-vs-history,
// cycle phase, regime narrative) is qualitative and best-handled by the LLM layer.
const BLEND_WEIGHTS_BY_ARCHETYPE = {
  oligopoly_quality_compounder: {
    tactical:   { det: 0.65, llm: 0.35 }, // slightly more LLM for narrative tactical inputs
    positional: { det: 0.60, llm: 0.40 }, // ASU/price-mix/credit/revisions are all numeric
    strategic:  { det: 0.40, llm: 0.60 }, // peer P/E premium with delta is highly deterministic
  },
};

export function blendScores(deterministic, llm, weights, archetype) {
  const archBlend = archetype ? BLEND_WEIGHTS_BY_ARCHETYPE[archetype] : null;
  const blend = (detScore, llmScore, tf) => {
    const w = (archBlend && archBlend[tf]) || BLEND_WEIGHTS[tf];
    return Math.round(detScore * w.det + llmScore * w.llm);
  };

  const tactical   = blend(deterministic.tactical.score,   llm.tactical?.score   ?? 0, "tactical");
  const positional = blend(deterministic.positional.score, llm.positional?.score ?? 0, "positional");
  let strategic    = blend(deterministic.strategic.score,  llm.strategic?.score  ?? 0, "strategic");

  // V8.5: Guardrail (e) — VALUE-TRAP floor on the BLENDED strategic score.
  // Flag-driven: only the UBER branch sets value_trap_gate_active, so this is a
  // no-op for every other archetype. The LLM carries 70% of strategic, so a
  // deterministic-only floor would leak a strategic BUY straight through.
  const valueTrap = deterministic.strategic?.value_trap_gate_active === true;
  if (valueTrap) strategic = Math.max(strategic, 0);

  // V8.6: CVX Guardrail (e) — CYCLE-POSITION clamp on the BLENDED strategic
  // score, same flag-driven pattern: only the CVX (V8.6) and NVDA (V8.7)
  // branches set cycle_gate_* — the clamp itself is archetype-agnostic.
  // "no_buy" (windfall) floors at 0; "no_trim" (trough) caps at 0.
  // V8.8: JPM's RETURN GATE rides the same flags — "no_buy" is an unverified
  // tangible book, "no_trim" a stress regime with the franchise intact — and
  // adds a third side, "neutral" (both at once), which pins the score at 0.
  const cycleSide = deterministic.strategic?.cycle_gate_active === true ? deterministic.strategic.cycle_gate_side : null;
  if (cycleSide === "no_buy") strategic = Math.max(strategic, 0);
  else if (cycleSide === "no_trim") strategic = Math.min(strategic, 0);
  else if (cycleSide === "neutral") strategic = 0;

  // Use deterministic.weights if provided (for LIN regime-conditional weights)
  const w = weights || deterministic.weights || { t: 0.25, p: 0.35, s: 0.40 };
  const composite = Math.round(tactical * w.t + positional * w.p + strategic * w.s);

  const toSignal = (s) =>
    s <= -60 ? "STRONG_BUY" : s <= -25 ? "BUY" : s <= 24 ? "NEUTRAL" : s <= 59 ? "SELL" : "STRONG_SELL";
  const toRec = (s) =>
    s <= -60 ? "STRONG_BUY" : s <= -25 ? "BUY" : s <= 24 ? "HOLD" : s <= 59 ? "TRIM" : "STRONG_SELL";

  return {
    tactical:   { score: tactical,   signal: toSignal(tactical),   rationale: llm.tactical?.rationale || "",   det_score: deterministic.tactical.score,   llm_score: llm.tactical?.score   ?? 0, det_notes: deterministic.tactical.notes },
    positional: { score: positional, signal: toSignal(positional), rationale: llm.positional?.rationale || "", det_score: deterministic.positional.score, llm_score: llm.positional?.score ?? 0, det_notes: deterministic.positional.notes },
    strategic:  { score: strategic,  signal: toSignal(strategic),  rationale: llm.strategic?.rationale || "",  det_score: deterministic.strategic.score,  llm_score: llm.strategic?.score  ?? 0, det_notes: deterministic.strategic.notes, ...(valueTrap ? { value_trap_gate_active: true } : {}), ...(cycleSide ? { cycle_gate_active: true, cycle_gate_side: cycleSide } : {}) },
    composite:  { score: composite,  recommendation: toRec(composite), summary: llm.composite?.summary || "", det_score: deterministic.composite.score, llm_score: llm.composite?.score ?? 0, weights: w, regime: deterministic.regime ?? null },
  };
}

function clamp(v) { return Math.max(-100, Math.min(100, Math.round(v))); }
