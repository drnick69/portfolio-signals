#!/usr/bin/env node
// benchmark-scorecard.mjs v1.6 — Signal-following P&L vs equal-weight and SPY.
//
// v1.1 (July 2026, first prod run feedback):
//   • RETIREMENT DEBOUNCE — the point-in-time membership convention read
//     1–2-day daily-log gaps (partial runs) as retirements, producing phantom
//     liquidate/re-add churn in the events log (observed: −MSFT/−TMO 6/29,
//     ±LHX 7/2–7/6). A held symbol is now treated as retired only after
//     RETIREMENT_DEBOUNCE_DAYS (3) consecutive absent trading days; through
//     shorter gaps it stays held at carry-forward prices and simply receives
//     no flow (it has no price those days anyway). Genuine swaps (ETHA→NOW
//     class) are permanent, so they still liquidate — on the 3rd absent day,
//     at the last known price. Adds remain immediate. Gap-days held-through
//     are counted in data_quality.absences_debounced.
//   • SPY FEED FALLBACK — same sip→iex retry as fetch-market-data v4.15:
//     keys without a SIP entitlement 403 on feed=sip; retry the identical
//     request on feed=iex before disabling the SPY leg.
//
// THE QUESTION THIS ANSWERS: is the signal tilt worth anything? The paper
// portfolio and the equal-weight benchmark receive IDENTICAL cashflows on
// identical dates ($1M day one + $10K per trading day, read from the paper
// portfolio's own deposit record) and hold the SAME point-in-time membership.
// The ONLY difference is where each day's flow goes: the paper trader tilts
// it toward the day's buy signals (and trims), the benchmark splits it
// equally. Signal TWR minus equal-weight TWR is therefore the cleanest
// available read of the signal tilt's value-add. SPY under the same
// cashflows answers the broader "should this book exist at all" question.
//
// MEMBERSHIP CONVENTION (approved v8.3): POINT-IN-TIME, no retroactive
// restatement. Implemented generically: a date's members are exactly the
// symbols present in that date's daily-log.jsonl entry. So the benchmark is
// 1/12-weighted before the MA/ISRG add date, 1/14-weighted after it and
// 1/15-weighted after the NVDA add (v8.8.0), the historical ETHA era is
// honored as it was lived, and any future membership change needs zero changes
// here. When a held symbol disappears from the log
// (a retirement/swap), the benchmark liquidates it at its last known price
// and folds the proceeds into that day's deposit pool — redeployed equally
// across the surviving members the same day.
//
// v8.4.0 sync (August 2026) — NO CODE CHANGE REQUIRED; note only.
//   The IBIT → RDDT swap is a membership change, which this file was built to
//   absorb generically. Worth recording precisely what it looks like, because
//   the swap is the first event to exercise the retirement path on a symbol
//   that is REPLACED rather than simply dropped:
//     • Day 1 post-deploy: the daily-log entry contains 14 symbols, RDDT among
//       them, IBIT absent. RDDT joins membership immediately and is weighted
//       1/14 from that date. The headline member count never leaves 14.
//     • IBIT is still on the benchmark's internal book at that point, and the
//       RETIREMENT_DEBOUNCE_DAYS (3) guard deliberately does NOT liquidate it
//       on the first absent day — that guard exists precisely so a partial
//       pipeline run cannot fake a retirement. So for up to 3 trading days the
//       benchmark carries IBIT alongside the 14 logged members, marking it at
//       its last known price.
//
// v8.5.0 sync (August 2026) — ⚠ NOT NOTE-ONLY. This file needs ONE LIVE EDIT,
//   unlike the other three symbol-agnostic consumers in this tier.
//   The mechanism is unchanged and absorbs RDDT → MLM generically, exactly as
//   it absorbed IBIT → RDDT: MLM joins membership at 1/14 on its first logged
//   date, RDDT stays on the internal book at its last known price and retires
//   on the 3rd consecutive debounced absent day, and the headline member count
//   never leaves 14. No logic changes.
//   BUT membership_convention is an emitted STRING in the output JSON, not a
//   comment. Left untouched it would keep asserting that the IBIT→RDDT swap is
//   the latest membership event, which stops being true the moment this
//   deploys — a provenance field silently describing the wrong swap is worse
//   than no provenance field. It is updated below.
//   ★ VERSION BUMPED 1.1 → 1.2 for exactly that reason: the emitted convention
//   string changed, so two scorecard JSONs both stamped "1.1" would otherwise
//   carry different provenance text and be indistinguishable to anything
//   reading the history. The version exists to make that distinction possible.
//
//   Two consequences worth expecting, both correct behaviour:
//     • MLM's beta is 1.11 against RDDT's ~1.94, so the equal-weight leg of the
//       benchmark gets slightly LESS volatile from the swap date forward. A
//       comparison of excess-return volatility across the swap boundary is
//       therefore not apples-to-apples; the membership changed, not just the
//       market.
//     • MLM enters the TWR series at n=0 like any new member. The EARLY
//       (n<60) grade guard already covers the resulting small-sample period.
//     • On the 3rd consecutive absent trading day the retirement confirms:
//       IBIT liquidates at last known price and the proceeds fold into that
//       day's deposit pool, redeployed equally across the 14 survivors.
//   All of that is the designed behaviour, not a defect — but it means the
//   equal-weight leg carries a stale IBIT mark for a few days around the swap,
//   and the redeployment lands as a visible step on the retirement date rather
//   than on the swap date. Expect it; do not read it as a data error.
//   ⚠ The stale mark is IBIT's LAST LOGGED PRICE, which is not necessarily the
//   price the position was actually exited at. This is the same class of
//   discontinuity handled explicitly in paper-trader v8.4 via
//   MIGRATION_EXIT_PRICE. The two files are not coupled — paper-trader tracks
//   the signal-following book, this tracks the equal-weight benchmark — but if
//   the swap-date mark matters for a given analysis, cross-check both.
//
// v8.6.0 sync (October 2026) — ⚠ NOT NOTE-ONLY, same ONE LIVE EDIT as v8.5.0.
//   The mechanism absorbs PBR.A → UBER generically, exactly as before: UBER
//   joins membership at 1/14 on its first logged date, PBR.A stays on the
//   internal book at its last LOGGED price and retires on the 3rd consecutive
//   debounced absent day, and the headline member count never leaves 14. No
//   logic changes.
//   membership_convention (an emitted STRING) is updated to name this swap, and
//   the version bumps 1.2 → 1.3 for the same provenance reason given at
//   v8.5.0. The header line above had been left at "v1.1" through v8.5.0
//   although the emitted version was already "1.2"; both now read 1.3.
//   Expect, all designed behaviour:
//     • The stale-mark discontinuity recurs, and its size is knowable on the
//       day. paper-trader exits PBR.A at 19.6 (MIGRATION_EXIT_PRICE, decision
//       2026-10-27); this file marks and then liquidates PBR.A at its LAST
//       LOGGED price — whatever the final pre-deploy run recorded (19.93 on
//       2026-10-27, 19.57 on 2026-10-28). The two legs therefore exit the same
//       name up to ~1.7% apart; on a 1/14 position that is about 12 basis
//       points of the equal-weight leg at most. Small and explainable; do not
//       chase it.
//     • The equal-weight leg's factor mix moves from an oil, BRL and dividend
//       name to a consumer-platform growth name (beta ~1.26, no dividend).
//       Excess-return comparisons across the swap boundary are not
//       apples-to-apples; the membership changed, not just the market.
//     • UBER enters the TWR series at n=0; the EARLY (n<60) grade guard
//       covers the small-sample period.
//
// v8.7.0 sync (October 2026) — ⚠ NOT NOTE-ONLY, the same ONE LIVE EDIT again.
//   BUILT ON the v8.6.0 sync above (PBR.A → UBER): both swaps live in this
//   file. The mechanism absorbs ENB → CVX generically: CVX joins membership at
//   1/14 on its first logged date, ENB stays on the internal book at its last
//   LOGGED price and retires on the 3rd consecutive debounced absent day, and
//   the headline member count never leaves 14. If both swaps land in the same
//   deploy, PBR.A and ENB ride the same debounce and liquidate on the same
//   day, carried alongside the 14 logged members until then. No logic changes.
//   membership_convention names this swap too, and the version bumps
//   1.3 → 1.4 for the same provenance reason as before.
//   Expect, all designed behaviour:
//     • The stale-mark discontinuity is small again. paper-trader v8.8 exits
//       ENB at 48.26 (MIGRATION_EXIT_PRICE, decision 2026-10-27); this file
//       marks and then liquidates ENB at its LAST LOGGED price — whatever the
//       final pre-deploy run recorded (48.17 on 2026-10-27, 48.70 on
//       2026-10-28). On the prices logged so far the two legs exit the same
//       name up to ~0.9% apart; on a 1/14 position that is about 7 basis points
//       of the equal-weight leg. Small and explainable; do not chase it.
//     • The equal-weight leg's factor mix moves from a rate-sensitive pipeline
//       toll road to an oil major trading on a war-time oil price (Brent ~64%
//       above Chevron's $70 planning deck). From the swap date the leg carries
//       direct crude exposure it did not carry before; excess-return
//       comparisons across the swap boundary are not apples-to-apples.
//     • CVX enters the TWR series at n=0; the EARLY (n<60) grade guard covers
//       the small-sample period.
//
// v8.8.0 sync (October 2026) — ⚠ NOT NOTE-ONLY, the same ONE LIVE EDIT — but
//   the first membership event since v8.3 that is an ADD, not a swap. BUILT ON
//   the v8.7.0 sync above (ENB → CVX): all four swaps and this add live in this
//   file. The mechanism absorbs the NVDA add generically — that is the whole
//   point of point-in-time via log presence: NVDA joins membership at 1/15 on
//   its first logged date, nothing retires, and the headline member count moves
//   14 → 15 for the first time since the MA/ISRG add. No logic changes.
//   membership_convention names the add and the new count, and the version
//   bumps 1.4 → 1.5 for the same provenance reason as before. The console
//   banner, left at "v1.1" since v1.2 (a third place the version lived; the
//   v8.6.0 note caught the header line, not this), now reads 1.5 too.
//   Expect, all designed behaviour:
//     • NO stale-mark discontinuity — nothing is liquidated, so there is no
//       last-logged-price exit to reconcile against paper-trader. The first
//       membership event without one.
//     • The redeployment step is a FLOW-MIX step, not a mark: from NVDA's first
//       logged date the day's pool splits 15 ways, so each incumbent's share of
//       that day's $10K drops from 1/14 to 1/15 and NVDA takes the fifteenth.
//       Existing positions are untouched — the equal-weight leg does not
//       rebalance into a new member, it only directs new flow to it, so NVDA's
//       weight in the leg grows from zero at ~$667/day. Expect the add to be
//       nearly invisible in the EW series on the day.
//     • The two legs can hold DIFFERENT memberships for a while, and that is
//       the tilt being measured, not a defect: the equal-weight leg funds NVDA
//       from its first logged date; the signal-following leg (paper-trader)
//       buys it only when a signal fires. Until then "signal vs EW" includes
//       the decision not to own NVDA at equal weight.
//     • The equal-weight leg's factor mix adds a high-beta AI-semis name
//       (beta ~2, essentially no dividend) alongside MSFT and ASML. The leg
//       gets MORE volatile from the add date; excess-return comparisons across
//       the add boundary are not apples-to-apples — the membership changed,
//       not just the market.
//     • NVDA enters the TWR series at n=0 like any new member; the EARLY (n<60)
//       grade guard covers the small-sample period.
//
// v8.9.0 sync (December 2026) — ⚠ NOT NOTE-ONLY, the same ONE LIVE EDIT — a
//   swap again, the first at a count of 15. BUILT ON the v8.8.0 sync above (the
//   NVDA add): all five swaps and that add live in this file. The mechanism
//   absorbs NOW → JPM generically: JPM joins membership at 1/15 on its first
//   logged date, NOW stays on the internal book at its last LOGGED price and
//   retires on the 3rd consecutive debounced absent day. No logic changes.
//   membership_convention names this swap too, and the version bumps
//   1.5 → 1.6 for the same provenance reason as before — header line, console
//   banner and emitted version, all three.
//   Expect, all designed behaviour:
//     • TWO DAYS AT 16. The series' "members" field counts logged members
//       plus any symbol still inside the debounce window, so it reads 16 on
//       JPM's first two logged days and 15 again on the third, when NOW
//       liquidates (it read 15 for two days at each 14-member swap, and 16 on
//       2026-10-29 when two swaps landed together). The events log shows +JPM
//       on the first day and −NOW on the third.
//     • The stale-mark discontinuity recurs, and its size is not knowable at
//       this build: paper-trader's MIGRATION_EXIT_PRICE for NOW is set at the
//       paper-trader sync, the last code step of this swap. This file marks
//       and then liquidates NOW at its LAST LOGGED price — whatever the final
//       pre-deploy run records (79.95 on 2026-12-11, 77.99 on 2026-12-15).
//       NOW is 3.8% of the equal-weight leg at the 2026-12-15 mark — well
//       under 1/15, because the leg never rebalances and NOW has fallen — so
//       each 1% between the two exit prices is about 4 basis points of the
//       leg. Small and explainable; do not chase it.
//     • On the third day NOW's proceeds (about $105K at that mark) join the
//       day's $10K and split equally across the 15 logged members, JPM
//       included: about $7.7K each instead of $667. A flow-mix step, not a
//       mark — existing positions are untouched.
//     • The equal-weight leg's factor mix moves from an enterprise-software
//       growth name that paid no dividend to a money-center bank that pays
//       one: software-multiple exposure out, rate-curve and credit-cycle
//       exposure in. Excess-return comparisons across the swap boundary are
//       not apples-to-apples — the membership changed, not just the market —
//       and the price-return-only convention now understates one more member
//       of the leg (ACCOUNTING NOTES, below).
//     • JPM enters at zero weight and builds from new flow only. The grade is
//       computed on the whole series (SEASONED at 188 days), so nothing in
//       the output flags a new member's short history; the "EARLY guard"
//       lines in the notes above describe the series, not the member.
//
// INPUTS (all existing history; no new state files):
//   docs/history/paper-portfolio.json — the signal-following value series +
//     the authoritative deposit schedule (per-date flow = delta of
//     total_deposited between consecutive snapshots; the first snapshot's
//     flow is its full total_deposited, i.e. $1M seed + first $10K).
//   docs/history/daily-log.jsonl — per-date membership + per-symbol prices.
//   Alpaca (ALPK/ALPS) — SPY daily closes, ONE request for the whole span.
//     Keys absent or fetch fails → the SPY leg reports null and the
//     equal-weight comparison still ships (graceful degradation).
//
// OUTPUT: docs/history/benchmark-scorecard.json — daily series
//   { date, deposited, signal, ew, spy } + TWR summary (since inception,
//   trailing 30/90 snapshots), excess-return headline numbers, membership
//   event log, and a data_quality block. Console report.
//
// v1 SCOPE: data producer only. NOT wired into the dashboard (hub layout is
// frozen; a scorecard tab is a separate, explicitly-approved step).
//
// ACCOUNTING NOTES (stamped into output.notes):
//   • Price-return only, all three legs: daily-log prices are quote closes
//     (no dividend reinvestment) and SPY uses split-adjusted closes for
//     consistency. Dividend-blind on BOTH sides of every comparison — this
//     understates the income names (KOF and CVX; ENB until its v8.7.0
//     retirement and PBR.A until its v8.6.0; UBER pays none) and SPY alike;
//     treat
//     small excess readings near zero as noise accordingly.
//   • TWR flow convention: deposits land BEFORE trading (matches the paper
//     trader: cash += deposit, then buys), so r_t = V_t / (V_{t-1} + F_t) - 1
//     and TWR = Π(1+r_t) − 1. Identical F_t across all three legs by
//     construction, so TWR differences are portfolio effects only.
//   • A paper date with no matching daily-log entry (shouldn't happen — same
//     pipeline) carries membership and prices forward and is counted in
//     data_quality.dates_missing_log.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";

const HISTORY_DIR = "docs/history";
const PORTFOLIO_PATH = `${HISTORY_DIR}/paper-portfolio.json`;
const DAILY_LOG_PATH = `${HISTORY_DIR}/daily-log.jsonl`;
const OUTPUT_PATH = `${HISTORY_DIR}/benchmark-scorecard.json`;

const ALPACA_KEY = process.env.ALPK;
const ALPACA_SECRET = process.env.ALPS;

mkdirSync(HISTORY_DIR, { recursive: true });

// ─── LOAD PAPER HISTORY (the signal-following leg + the flow schedule) ──────
if (!existsSync(PORTFOLIO_PATH)) {
  console.log("No paper-portfolio.json yet — scorecard starts after the paper trader's first day.");
  writeFileSync(OUTPUT_PATH, JSON.stringify({ generated: new Date().toISOString(), days: 0, series: [], summary: null, notes: ["no paper history yet"] }, null, 2));
  process.exit(0);
}
const paper = JSON.parse(readFileSync(PORTFOLIO_PATH, "utf-8"));
const paperHistory = (paper.history || []).filter(h => h.date && h.total_value != null && h.total_deposited != null);
if (paperHistory.length === 0) {
  console.log("Paper history empty — nothing to score yet.");
  writeFileSync(OUTPUT_PATH, JSON.stringify({ generated: new Date().toISOString(), days: 0, series: [], summary: null, notes: ["paper history empty"] }, null, 2));
  process.exit(0);
}
paperHistory.sort((a, b) => a.date < b.date ? -1 : 1);

// Deposit schedule: F_t = Δ total_deposited (first snapshot = its full total).
const flows = [];
for (let i = 0; i < paperHistory.length; i++) {
  const prev = i === 0 ? 0 : paperHistory[i - 1].total_deposited;
  flows.push(+(paperHistory[i].total_deposited - prev).toFixed(2));
}

// ─── LOAD DAILY LOG (per-date membership + prices) ──────────────────────────
const logByDate = {};
if (existsSync(DAILY_LOG_PATH)) {
  for (const line of readFileSync(DAILY_LOG_PATH, "utf-8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (e.date && Array.isArray(e.holdings)) logByDate[e.date] = e;
    } catch { /* skip malformed */ }
  }
}

// ─── SPY CLOSES (one Alpaca request for the whole span) ─────────────────────
async function fetchSpyCloses(startDate, endDate) {
  if (!ALPACA_KEY || !ALPACA_SECRET) {
    console.log("  [SPY] No Alpaca keys — SPY leg disabled this run.");
    return null;
  }
  try {
    const url = `https://data.alpaca.markets/v2/stocks/SPY/bars?timeframe=1Day&start=${startDate}&end=${endDate}&limit=10000&adjustment=split&feed=sip`;
    const headers = { "APCA-API-KEY-ID": ALPACA_KEY, "APCA-API-SECRET-KEY": ALPACA_SECRET };
    let resp = await fetch(url, { headers });
    if (resp.status === 403) {
      console.log("  [SPY] 403 on feed=sip — retrying with feed=iex (key has no SIP entitlement).");
      resp = await fetch(url.replace("feed=sip", "feed=iex"), { headers });
    }
    if (!resp.ok) { console.log(`  [SPY] Alpaca ${resp.status} — SPY leg disabled this run.`); return null; }
    const data = await resp.json();
    const closes = {};
    for (const b of (data.bars || [])) closes[String(b.t).slice(0, 10)] = b.c;
    console.log(`  [SPY] ${Object.keys(closes).length} closes loaded (${startDate} → ${endDate}).`);
    return closes;
  } catch (e) {
    console.log(`  [SPY] fetch failed (${e.message}) — SPY leg disabled this run.`);
    return null;
  }
}

// ─── SIMULATE ────────────────────────────────────────────────────────────────
const RETIREMENT_DEBOUNCE_DAYS = 3;

function simulate(spyCloses) {
  // Equal-weight state
  const ewShares = {};       // symbol → shares
  const lastPrice = {};      // symbol → last known price (valuation carry-forward)
  const absentStreak = {};   // held symbol → consecutive trading days absent from the log
  let lastRawMembers = [];   // carried raw membership for missing-log dates
  let prevConfirmed = [];    // yesterday's confirmed membership (for events)
  // SPY state
  let spyShares = 0;
  let lastSpyClose = null;

  const series = [];
  const events = [];         // CONFIRMED membership changes only (debounced)
  const dq = { dates: paperHistory.length, dates_missing_log: 0, dates_missing_spy: 0, members_skipped_no_price: 0, absences_debounced: 0 };

  for (let i = 0; i < paperHistory.length; i++) {
    const snap = paperHistory[i];
    const date = snap.date;
    const F = flows[i];

    // Raw membership + prices for this date
    const entry = logByDate[date];
    let rawMembers, priceOf = {};
    if (entry) {
      rawMembers = entry.holdings.map(h => h.symbol);
      for (const h of entry.holdings) if (h.price != null && h.price > 0) priceOf[h.symbol] = h.price;
    } else {
      dq.dates_missing_log++;
      rawMembers = lastRawMembers;   // carry forward
    }
    for (const [sym, p] of Object.entries(priceOf)) lastPrice[sym] = p;

    // Debounce: update absence streaks for held symbols; liquidate only on
    // the RETIREMENT_DEBOUNCE_DAYS-th consecutive absent day.
    let pool = F;
    const liquidatedToday = [];
    for (const sym of Object.keys(ewShares)) {
      if (rawMembers.includes(sym)) {
        absentStreak[sym] = 0;
      } else {
        absentStreak[sym] = (absentStreak[sym] || 0) + 1;
        if (absentStreak[sym] >= RETIREMENT_DEBOUNCE_DAYS) {
          const px = lastPrice[sym];
          if (px != null && ewShares[sym] > 0) {
            const proceeds = ewShares[sym] * px;
            pool += proceeds;
            liquidatedToday.push({ symbol: sym, proceeds: +proceeds.toFixed(2), absent_days: absentStreak[sym] });
          }
          delete ewShares[sym];
          delete absentStreak[sym];
        } else {
          dq.absences_debounced++;   // held through a short gap
        }
      }
    }

    // Confirmed membership = raw members ∪ held symbols inside the debounce window.
    const heldPending = Object.keys(ewShares).filter(s => !rawMembers.includes(s));
    const confirmed = [...rawMembers, ...heldPending];

    // Events: adds are immediate (new confirmed member); removals only on liquidation.
    if (prevConfirmed.length === 0 && confirmed.length > 0) {
      events.push({ date, added: confirmed.slice(), removed: [], members_after: confirmed.length, note: "inception" });
    } else {
      const added = confirmed.filter(m => !prevConfirmed.includes(m));
      const removed = liquidatedToday.map(l => l.symbol);
      if (added.length || removed.length) {
        const e = { date, added, removed, members_after: confirmed.length };
        if (liquidatedToday.length) e.liquidated = liquidatedToday;
        events.push(e);
      }
    }

    // Equal split of the pool across raw members WITH a price today.
    const buyable = rawMembers.filter(m => priceOf[m] != null);
    dq.members_skipped_no_price += rawMembers.length - buyable.length;
    if (buyable.length > 0 && pool > 0) {
      const per = pool / buyable.length;
      for (const sym of buyable) ewShares[sym] = (ewShares[sym] || 0) + per / priceOf[sym];
      pool = 0;
    }
    // pool only survives a day with zero priced members (degenerate); value it as cash.

    // EW valuation at last known prices.
    let ewValue = pool;
    for (const [sym, sh] of Object.entries(ewShares)) {
      const px = lastPrice[sym];
      if (px != null) ewValue += sh * px;
    }

    // SPY leg under identical flow.
    let spyValue = null;
    if (spyCloses) {
      const close = spyCloses[date] ?? lastSpyClose;
      if (spyCloses[date] == null) dq.dates_missing_spy++;
      if (close != null) {
        spyShares += F / close;
        lastSpyClose = close;
        spyValue = +(spyShares * close).toFixed(2);
      }
    }

    series.push({
      date,
      deposited: snap.total_deposited,
      flow: F,
      signal: snap.total_value,
      ew: +ewValue.toFixed(2),
      spy: spyValue,
      members: confirmed.length,
    });

    lastRawMembers = rawMembers;
    prevConfirmed = confirmed;
  }

  return { series, events, dq };
}

// ─── TWR (deposit-before-trading convention; identical flows all legs) ──────
function twr(series, key, fromIdx = 0) {
  let chain = 1, n = 0;
  for (let i = fromIdx; i < series.length; i++) {
    const v = series[i][key];
    if (v == null) return null;                       // leg disabled (SPY without keys)
    const prev = i === 0 ? 0 : series[i - 1][key];
    if (i === 0 || (fromIdx > 0 && i === fromIdx)) {
      if (fromIdx > 0) continue;                      // trailing windows: skip base row
      chain *= v / series[i].flow;                    // day one: V1 / F1
    } else {
      const denom = (prev ?? 0) + series[i].flow;
      if (denom <= 0) continue;
      chain *= v / denom;
    }
    n++;
  }
  return n > 0 ? +((chain - 1) * 100).toFixed(3) : null;
}

function windowTwr(series, key, days) {
  if (series.length < days + 1) return null;
  return twr(series, key, series.length - days);
}

// ─── MAIN ────────────────────────────────────────────────────────────────────
async function main() {
  console.log("Benchmark Scorecard v1.6");
  console.log("========================");
  const first = paperHistory[0].date, last = paperHistory[paperHistory.length - 1].date;
  console.log(`Span: ${first} → ${last} (${paperHistory.length} trading days)`);

  const spyCloses = await fetchSpyCloses(first, last);
  const { series, events, dq } = simulate(spyCloses);

  const lastRow = series[series.length - 1];
  const sinceInception = {
    signal_twr_pct: twr(series, "signal"),
    ew_twr_pct: twr(series, "ew"),
    spy_twr_pct: twr(series, "spy"),
  };
  const excess = {
    signal_vs_ew_pp: (sinceInception.signal_twr_pct != null && sinceInception.ew_twr_pct != null)
      ? +(sinceInception.signal_twr_pct - sinceInception.ew_twr_pct).toFixed(3) : null,
    signal_vs_spy_pp: (sinceInception.signal_twr_pct != null && sinceInception.spy_twr_pct != null)
      ? +(sinceInception.signal_twr_pct - sinceInception.spy_twr_pct).toFixed(3) : null,
  };
  const trailing = {
    d30: { signal: windowTwr(series, "signal", 30), ew: windowTwr(series, "ew", 30), spy: windowTwr(series, "spy", 30) },
    d90: { signal: windowTwr(series, "signal", 90), ew: windowTwr(series, "ew", 90), spy: windowTwr(series, "spy", 90) },
  };
  const grade = series.length < 20 ? "INSUFFICIENT_DATA (n<20 — directional only)"
    : series.length < 60 ? "EARLY (n<60 — treat excess as provisional)"
    : "SEASONED";

  const out = {
    generated: new Date().toISOString(),
    version: "1.6",
    membership_convention: "point-in-time via daily-log presence (approved v8.3 — no retroactive restatement; 1/12 before the MA/ISRG add, 1/14 after it, 1/15 after the NVDA add at v8.8.0; IBIT→RDDT swap at v8.4.0, RDDT→MLM swap at v8.5.0, PBR.A→UBER swap at v8.6.0 and ENB→CVX swap at v8.7.0 each held the count at 14, and the NOW→JPM swap at v8.9.0 held it at 15, with the retiring symbol leaving on the 3rd debounced absent day each time; the NVDA add retires nothing)",
    days: series.length,
    date_range: { first, last },
    grade,
    final: { deposited: lastRow.deposited, signal: lastRow.signal, ew: lastRow.ew, spy: lastRow.spy },
    since_inception: sinceInception,
    excess,
    trailing,
    membership_events: events,
    data_quality: dq,
    notes: [
      "Price-return only on all three legs (no dividend reinvestment anywhere) — income names and SPY are understated symmetrically.",
      "TWR flow convention: deposits before trading, r_t = V_t/(V_{t-1}+F_t)−1; flows identical across legs by construction.",
      "Retired symbols liquidate at last known price into the same day's equal-split pool — but only after 3 consecutive absent trading days (v1.1 debounce); shorter daily-log gaps are held through at carry-forward prices.",
      "SPY leg null = Alpaca keys absent or fetch failed this run; EW comparison unaffected.",
    ],
    series,
  };
  writeFileSync(OUTPUT_PATH, JSON.stringify(out, null, 2));

  // ─── CONSOLE REPORT ─────────────────────────────────────────────────────
  const fmt = v => v == null ? "   n/a" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
  console.log(`\nGrade: ${grade}`);
  console.log(`\n─── SINCE INCEPTION (TWR, identical cashflows) ───`);
  console.log(`  Signal-following: ${fmt(sinceInception.signal_twr_pct)}   → $${lastRow.signal?.toLocaleString()}`);
  console.log(`  Equal-weight:     ${fmt(sinceInception.ew_twr_pct)}   → $${lastRow.ew?.toLocaleString()}`);
  console.log(`  SPY:              ${fmt(sinceInception.spy_twr_pct)}   → ${lastRow.spy != null ? "$" + lastRow.spy.toLocaleString() : "n/a"}`);
  console.log(`\n  SIGNAL TILT (vs equal-weight): ${excess.signal_vs_ew_pp != null ? (excess.signal_vs_ew_pp >= 0 ? "+" : "") + excess.signal_vs_ew_pp + "pp" : "n/a"}   ← the number that matters`);
  console.log(`  vs SPY:                        ${excess.signal_vs_spy_pp != null ? (excess.signal_vs_spy_pp >= 0 ? "+" : "") + excess.signal_vs_spy_pp + "pp" : "n/a"}`);
  console.log(`\n─── TRAILING ───`);
  console.log(`  30d: signal ${fmt(trailing.d30.signal)} | ew ${fmt(trailing.d30.ew)} | spy ${fmt(trailing.d30.spy)}`);
  console.log(`  90d: signal ${fmt(trailing.d90.signal)} | ew ${fmt(trailing.d90.ew)} | spy ${fmt(trailing.d90.spy)}`);
  if (events.length > 0) {
    console.log(`\n─── MEMBERSHIP EVENTS (point-in-time) ───`);
    for (const e of events.slice(-6)) {
      console.log(`  ${e.date}: ${e.note ?? ""}${e.added?.length ? " +" + e.added.join(",+") : ""}${e.removed?.length ? " −" + e.removed.join(",−") : ""} → ${e.members_after} members`);
    }
  }
  if (dq.dates_missing_log > 0 || dq.members_skipped_no_price > 0 || dq.absences_debounced > 0) {
    console.log(`\n⚠ data quality: ${dq.dates_missing_log} dates missing log entries, ${dq.members_skipped_no_price} member-days skipped for missing prices, ${dq.absences_debounced} gap-days debounced (held through), ${dq.dates_missing_spy} SPY gaps.`);
  }
  console.log(`\n✓ Scorecard → ${OUTPUT_PATH}`);
}

main().catch(e => { console.error("Fatal:", e); process.exit(1); });
