#!/usr/bin/env node
// risk-language-diff.mjs v1.9 — 10-Q/10-K/20-F/40-F risk-section temporal diffing.
//
// v1.9 (December 2026): JPM-ONLY HANDLING — the separate change v1.8 proposed,
// approved 2026-12-15. BUILT ON v1.8 (NOW → JPM, never deployed on its own):
// everything below lives in this file, so v1.9 supersedes v1.8 — deploy this
// one, not both. v1.8 listed JPM but left it inert, because JPM's filing volume
// and annual-report layout defeat the plain path (both measured in the v1.8
// note below). v1.9 switches JPM on with three per-holding fields on its
// HOLDINGS entry. A holding without the fields takes exactly the v1.8 path —
// same requests, same records — so no other filer moves.
//
//   forms: ["10-K"]      Compare the 10-K against the prior 10-K, and nothing
//                        else. JPM's 10-Q Item 1A is a cross-reference to the
//                        10-K (379 chars in Q2 2025), so 10-Q vs 10-Q has
//                        nothing to diff. ONE COMPARISON A YEAR: it changes
//                        each February when the new 10-K lands and is static
//                        otherwise. The record carries forms_in_scope:
//                        ["10-K"] so that a February filing date beside other
//                        filers' November 10-Qs is not read as stale.
//   allPages: true       Read ALL of filings.recent (no 1000-row cap), then
//                        EDGAR's older submission pages, newest first, until
//                        two 10-Ks are in hand. filings.recent holds one year
//                        at JPM's volume, so the prior 10-K is nearly always
//                        on an older page: CIK0000019617-submissions-NNN.json
//                        — columnar arrays at the top level, newest first, on
//                        the order of 2,000 filings each (shape checked
//                        against page 001). Up to about a dozen page reads,
//                        fewest just after a new 10-K lands; capped at
//                        MAX_OLDER_PAGES (40, about three years). The record
//                        carries older_pages_read. Pages are ordered by their
//                        own filingTo dates, not by EDGAR's listing order, and
//                        a name that is not CIK##########-submissions-N.json
//                        is never fetched.
//   endAtItem1B: true    extractRiskSection() keeps only a candidate whose
//                        section ends at Item 1B / "Unresolved Staff
//                        Comments", then takes the longest as before. In a
//                        10-K the real Item 1A is what ends there; the MD&A
//                        cross-references that win on length under the default
//                        rule end at Item 5 or run to the cap. On the real
//                        FY2023 and FY2024 10-Ks this returns 131,128 and
//                        135,276 chars — the section, from its heading to the
//                        line before Item 1B. If no candidate ends at Item 1B
//                        the status is extract_failed; it never falls back to
//                        the default rule.
//
// WHAT IS VERIFIED AND WHAT IS NOT. Verified on real filings: the section
// selection (two real 10-Ks). Verified offline against a stubbed EDGAR built
// to JPM's measured volume: the page walk, its ordering, the cap, and every
// failure path (a refused page records "error" for JPM alone; the run carries
// on). NOT verified against live EDGAR — sec.gov is unreachable from the build
// sandbox: the shape of filings.files, and of the older pages beyond page
// 001's top-level keys. If JPM reads "no_prior_same_form" with
// older_pages_read: 0 on its first Sunday, filings.files was empty or named
// differently than documented; that is the place to look.
//
// RESIDUALS, known and accepted:
//   • A "risk factors" mention inside Item 1 (Business) would open a candidate
//     that also ends at Item 1B and is longer, pulling the tail of Item 1 into
//     the section. Neither real 10-K has one. It would be a superset on both
//     sides of the diff, not a wrong section.
//   • The FY2023 → FY2024 restyle caution in the v1.8 note stands: a
//     sentence-level diff cannot tell a restyle from a rewrite. The pair this
//     version reads first, FY2024 → FY2025, is not that pair and has NOT been
//     seen — the FY2025 10-K was not available to the build.
//   • The default extractor is unchanged and remains unverified for every
//     other filer (the v1.7 caveat). This build shows it wrong on JPM's layout
//     only.
//
// Weekly EDGAR load: JPM costs 1 index request, up to about a dozen page
// reads and 2 documents (~13 MB each), all paced like every other request.
// The Sunday workflow is unchanged; --selftest gains one annual-report
// fixture for the endAtItem1B path.
//
// v1.8 (December 2026): HOLDINGS SWAP — NOW out, JPM in (JPMorgan Chase & Co.,
// CIK 19617), generate-signals v8.9.0 sync; still 15. BUILT ON v1.7 (the NVDA
// add): everything below lives in this file, so v1.8 supersedes v1.7 — deploy
// this one, not both. CIK and fiscal year verified at build time against the
// EDGAR submissions API and EDGAR filing indexes: JPMORGAN CHASE & CO, CIK
// 0000019617, NYSE: JPM, SIC 6021 (National Commercial Banks), fiscal year end
// 1231. The 10-K lands in mid-February (FY2025's was filed 2026-02-13,
// 0001628280-26-008131); 10-Qs follow in early May, August and November.
// NOW's fallback CIK (1373715) is REMOVED, as ENB's, PBR's, RDDT's and IBIT's
// were: this script is stateless and only processes the current HOLDINGS list,
// so NOW's record leaves risk-language.json on the first run of v1.8.
// NO CODE PATH CHANGES: two data lines, two version strings, comments.
//
// ★ JPM IS LISTED BUT INERT IN v1.8. IT WILL REPORT "no_filings_in_scope", AND
// THAT IS THE CORRECT RESULT FOR THIS VERSION — not a fault to chase. JPM is
// not the plain US filer every earlier add was (the MSFT/MA/ISRG/MLM/UBER/
// CVX/NVDA class). Two build-time findings, both measured, neither fixable
// inside a filer-entry build (the v1.7 rule: a filer-entry build does not
// touch the extractor):
//
//   (1) SHELF-FILING VOLUME. Structured-note pricing supplements (Form 424B2)
//       are filed under CIK 19617 by the dozen every business day. At the
//       2026-10-26 snapshot EDGAR's filings.recent for JPM held one year of
//       filings in more than 25,000 rows — about 70 per calendar day (the
//       accessionNumber array alone ran past 600,000 characters, and every
//       sampled primaryDocument was a 424B2). LOOKBACK_FILINGS = 1000 is
//       therefore about two weeks of JPM. The latest 10-Q sits thousands of
//       rows down and its prior thousands more; the prior-year 10-K is not in
//       filings.recent at all (it holds one year). Expected JPM status:
//       "no_filings_in_scope" on most Sundays, "no_prior_same_form" on the one
//       or two Sundays after a 10-Q or 10-K is filed. Never "ok".
//
//   (2) LAYOUT. extractRiskSection() was run UNCHANGED on four real JPM
//       filings — the first real filings this extractor has been run on (the
//       v1.4 / v1.7 "unverified" caveat): the FY2023 10-K
//       (0000019617-24-000225), the FY2024 10-K (filed 2025-02-14), the Q2 2023
//       10-Q (0000019617-23-000432) and the Q2 2025 10-Q (filed 2025-08-05),
//       from public test-fixture copies of the EDGAR primary documents. All
//       four return status "ok" with the WRONG SECTION:
//         • 10-K. The real Item 1A is 131,128 chars (FY2023) and 135,276 chars
//           (FY2024) and ends cleanly at "Item 1B. Unresolved Staff Comments".
//           But JPM's 10-K prints its Part I items first and the annual report
//           proper (MD&A, statements, notes) after them, so a cross-reference
//           deep in the MD&A — "Refer to Part I, Item 1A: Risk Factors on
//           pages 10-37…" — opens a candidate that meets no boundary and runs
//           to the 600,000-char cap. Longest candidate wins: 599,999 chars of
//           MD&A, market-risk tables and notes, in both years.
//         • 10-Q. Part II Item 1A is a cross-reference to the 10-K: 379 chars
//           in Q2 2025 (below MIN_SECTION_CHARS), about 2,700 in Q2 2023, when
//           it carried a short supplement. The same MD&A cross-reference wins
//           on length: 463,272 and 519,166 chars of MD&A and statements.
//       So a longer lookback and nothing else would publish financial-
//       statement churn as JPM "risk language", marked ok. ⚠ The 1000-row
//       lookback is what keeps JPM's record honest in v1.8. DO NOT raise
//       LOOKBACK_FILINGS on JPM's account without the selection change below.
//       Tripwire: a JPM record with status "ok" and section chars in the
//       hundreds of thousands is that slab, not Item 1A.
//       These four files say nothing about the other filers, whose documents
//       were not tested: JPM's layout is unusual, and the v1.7 TOC caveat for
//       ordinary 10-Qs stands as written, still unverified.
//
// PROPOSED SEPARATE CHANGE (not built here; needs explicit approval): JPM-only
// handling, switched on by fields on JPM's HOLDINGS entry so that no other
// filer's code path moves —
//   (a) compare the 10-K against the prior 10-K only (the 10-Q's Item 1A is a
//       cross-reference, occasionally with a short supplement);
//   (b) read past filings.recent into EDGAR's older submission pages
//       (CIK0000019617-submissions-NNN.json — columnar arrays at the top
//       level, newest first, on the order of 2,000 filings each judging by
//       page 001; shape checked at build time) until two 10-Ks are found:
//       roughly a dozen extra requests a week at JPM's volume;
//   (c) accept only a candidate that terminates at Item 1B, which isolates the
//       real section on both real 10-Ks above.
//   A caution for whoever reads the first real JPM diff: on those true
//   sections FY2023 → FY2024 reads 8.2% similarity, because the firm restyled
//   its own name ("JPMorgan Chase" → "JPMorganChase", 536 mentions) through
//   nearly every sentence; with the name style aligned it reads 54%. A
//   sentence-level diff cannot tell a restyle from a rewrite — read
//   added_snippets, not the magnitude (the v1.3/v1.4 rule).
//
// Weekly EDGAR load in v1.8: −3 requests (NOW), +1 (JPM's submissions index,
// several MB; JPM stops there). The Sunday workflow is symbol-agnostic and
// unchanged, and still needs the RLD_USER_AGENT repository secret.
//
// v1.7 (October 2026): HOLDINGS ADD — NVDA (NVIDIA Corporation, CIK 1045810),
// generate-signals v8.8.0 sync; 14 → 15. An ADD, not a swap (the v1.1 MA/ISRG
// precedent): nothing is removed, no fallback CIK retires. BUILT ON v1.6
// (ENB → CVX): everything below lives in this file, so v1.7 supersedes v1.6 —
// deploy this one, not both. NVDA is a plain US filer (10-K/10-Q Item 1A — the
// MSFT/NOW/MA/ISRG/MLM/UBER/CVX class), so no form handling changes. CIK
// verified against the EDGAR submissions API at build time: NVIDIA CORP, CIK
// 0001045810, Nasdaq: NVDA, Delaware, SIC 3674 (Semiconductors & Related
// Devices), EIN 94-3177549, fiscal year end 0131 (the fiscal year ends on the
// last Sunday of January — FY2026 ended 2026-01-25, Q2 FY2027 ended
// 2026-07-26; the 10-K lands in late February, not March). The Sunday workflow
// is symbol-agnostic and unchanged; weekly load rises ~3 EDGAR requests.
//
// ★ NVDA's 10-Q ITEM 1A IS THE CURATED-UPDATE FORM. It opens "Other than the
// risk factors listed below, there have been no material changes from the risk
// factors previously described under Item 1A of our Annual Report on Form
// 10-K…" and then restates IN FULL only the factors management chose to update
// (~5 pages in the Q2 FY2027 10-Q, 0001045810-26-000075, filed 2026-08-26 —
// the print date itself, NVIDIA's pattern — pp. 34–39). Two consequences:
//   • The ~5 pages clear MIN_SECTION_CHARS by a wide margin — this is NOT the
//     two-paragraph cross-reference the COMPARISON BASIS note warns about.
//     ⚠ BUT extractRiskSection() is UNVERIFIED against any real filing (the
//     v1.4 STATUS caveat), and a build-time fixture laid out like a real 10-Q
//     (dotted-leader TOC, Part I financial statements, Part II Item 1A) shows
//     the TOC's "Item 1A. Risk Factors … 34" hit becoming a candidate that runs
//     through Part I to the body's "Item 2" and WINNING ON LENGTH over the real
//     section — for every US 10-Q filer, not NVDA alone. The --selftest fixture
//     does not catch it (its TOC candidate swallows "Item 1. Business" plus the
//     real section, and the diff still passes because Business is identical on
//     both sides). Not fixed here — a filer-entry build does not touch the
//     extractor; a TOC-candidate filter is the proposed separate change.
//   • A 10-Q vs 10-Q diff compares two CURATED SUBSETS: when different quarters
//     update different factors, delta_score runs structurally high and says
//     nothing. Read added_snippets, not the magnitude — the v1.3/v1.4 rule,
//     sharper here than for any other holding. The 10-K vs 10-K comparison
//     (each February) is the full-baseline read.
//   Until the Q3 FY2027 10-Q lands on 2026-11-17 (after-close print; same-day
//   filing expected), the NVDA comparison is the Q2 10-Q against the Q1 10-Q
//   (0001045810-26-000052, period 2026-04-26).
//
// ⚠ EXPECTED CHURN IN NVDA'S NEXT FILINGS — read the substance, not the
// magnitude:
//   (a) EXPORT CONTROLS AND CHINA. The export-control risk factor is revised
//       nearly every quarter (licence regimes, the China revenue-share
//       arrangement, Chinese customs and antitrust pushback, new rules for
//       other regions). A revision is near-certain and is NOT thesis-level on
//       its own: the model carries China as an option with ZERO in the guide
//       (fetch v4.21 / score-engine V8.7 Guardrail d). Only a shift in SCOPE —
//       restrictions described as reaching products or regions outside
//       China — carries information.
//   (b) CUSTOMER CONCENTRATION AND INVESTMENTS IN CUSTOMERS. The $30B OpenAI
//       stake (the $100B LOI was never signed), the 5 GW deployment commitment
//       and the stakes in other customers will likely add language on
//       investments in customers, equity-securities fair-value volatility
//       ($15.9B of gains in Q1 FY2027 alone) and customer dependence. That is
//       the company describing its own transactions — the inputs to Guardrail
//       c (financed demand) and Guardrail a (equity-gains contamination), which
//       the engine already reads from fundamentals, not from this file.
//   (c) SUPPLY. Memory (HBM / DRAM) tightness, the Rubin ramp and TSMC /
//       Taiwan capacity language will move with the cycle. Direction — a
//       constraint described as easing vs binding — is the read.
//
// Lookback: filings.recent reaches back to 2020-09 across its 1,000 rows
// (~165 filings a year — the CEO's 10b5-1 sales and officer vests make heavy
// Form 4 volume), roughly 40 rows between consecutive 10-Qs. Under the
// pre-v1.4 40-row window the 10-Q comparator would have sat AT the edge and
// the 10-K comparator far outside it; at 1000 both are moot — the UBER case,
// milder.
//
// STATUS: unchanged from v1.5/v1.6 — the 2026-10-25 run still recorded "EDGAR
// 403" on every SEC filer (and still carried ENB / PBR.A: it ran the pre-v1.4
// file). NVDA will record "error" like every other filer until RLD_USER_AGENT
// is set; nothing here changes that. First live output: read by eye.
//
// v1.6 (October 2026): HOLDINGS SWAP — ENB out, CVX in (Chevron Corporation,
// CIK 93410), generate-signals v8.7.0 sync; still 14. BUILT ON v1.5 (v1.4's
// PBR.A → UBER and 1000-row lookback, v1.5's declared User-Agent and loud
// failure): everything below lives in this file, so v1.6 supersedes v1.5 —
// deploy this one, not both. CVX is a plain US filer (10-K/10-Q Item 1A — the MSFT/NOW/MA/
// ISRG/MLM/UBER class), so no form handling changes. CIK verified against the
// EDGAR submissions API at build time: CHEVRON CORP, CIK 0000093410, NYSE: CVX,
// Delaware, SIC 2911 (Petroleum Refining), EIN 94-0890210, fiscal year end
// 1231. ENB's fallback CIK (895728) is REMOVED, as PBR's, RDDT's and IBIT's
// were: this script is stateless and only processes the current HOLDINGS list.
// Decades of Item 1A history (the v1.3 MLM case), and the v1.4 1000-row
// lookback covers the prior same-form comparator whatever the Form 4 volume.
//
// ⚠ EXPECTED CHURN IN CVX'S NEXT FILINGS — read the substance, not the
// magnitude, the v1.3/v1.4 rule:
//   (a) THE HESS MIDSTREAM EXIT (announced 2026-10-06; close expected by
//       year-end): deconsolidation of ~$3.7B of HESM debt, a one-time $3–4B
//       after-tax loss and the Bakken contract reset will likely rewrite the
//       Hess-related risk language. That is the company describing its own
//       transaction.
//   (b) THE IRAN CONFLICT AND THE KAZAKHSTAN EXPORT ROUTE. Chevron revises its
//       geopolitical and operational risk factors as Gulf shipping, the
//       Partitioned Zone, Israeli gas and the Caspian Pipeline Consortium
//       (TCO's export route — not Chevron Phillips Chemical) change. A
//       revision is near-certain; only its DIRECTION — a disruption described
//       as easing vs prolonged — carries information.
//   Until the Q3 2026 10-Q lands after the 2026-10-30 earnings release, the
//   CVX comparison is the Q2 10-Q against the Q1 10-Q.
// The v1.5 User-Agent fix below covers CVX like every other SEC filer; it needs
// the RLD_USER_AGENT repository secret to be set.
//
// v1.5 (October 2026): DECLARED USER-AGENT + LOUD FAILURE. The fix for the
// "never produced a diff" status recorded at v1.4 below.
//   • The User-Agent now comes from the RLD_USER_AGENT repository secret,
//     passed in by risk-language.yml. SEC fair-access policy asks automated
//     tools to declare themselves as "Company Name admin@domain.com"; the
//     built-in default (kept below as the last resort) carries no address —
//     SEC's documented trigger for a 403, and the most likely cause of the
//     403 on every request since July (not verifiable from outside SEC; the
//     first run with the secret set settles it).
//     A secret, not a literal in this file or the workflow, because the
//     repository is public and anything committed here is readable by anyone.
//   • A startup warning names the problem if the agent string in use has no
//     "@" — the condition that produced sixteen silent weeks.
//   • When EVERY SEC filer in the book errors (as happened on all sixteen
//     runs), the script still writes risk-language.json but exits non-zero,
//     so the workflow run fails and GitHub notifies instead of committing a
//     file of errors. A single filer erroring (one bad document, one timeout)
//     does NOT fail the run — that is ordinary and is recorded per holding.
//   If a run still fails with 403 after the secret is set, the block is at
//   SEC's network edge rather than the declared agent (GitHub-hosted runners
//   share IP ranges), and the remedy is a different runner — not a code
//   change here.
//
// v1.4 (October 2026): HOLDINGS SWAP — PBR.A out, UBER in (Uber Technologies,
// Inc., CIK 1543151), generate-signals v8.6.0 sync; still 14. UBER is a plain
// US filer (10-K/10-Q Item 1A — the MSFT/NOW/MA/ISRG/MLM class), so no form
// handling changes. CIK verified against the EDGAR submissions API at build
// time: Uber Technologies, Inc, CIK 0001543151, NYSE: UBER, Delaware, SIC 7389
// (Services-Business Services, NEC), fiscal year end 1231.
// PBR's fallback CIK (1119639) is REMOVED, as IBIT's and RDDT's were: this
// script is stateless and only processes the current HOLDINGS list. PBR.A was
// a 20-F filer; the foreign-private-issuer path stays in use for ASML and KOF.
//
// ★★ LOOKBACK 40 → 1000 — the one logic change, and UBER does not work without
// it. Uber's Section 16 volume is heavy: monthly RSU-vest Form 4 batches (five
// or six filings around the 16th–20th of each month) plus filer-agent
// submissions put ~32 rows between one 10-Q and the next. Checked against EDGAR
// at build time: the latest 10-Q (0001543151-26-000032, filed 2026-08-05,
// period 2026-06-30, uber-20260630.htm) sits at row 21; the prior 10-Q
// (0001543151-26-000022, filed 2026-05-06, period 2026-03-31) at row 53. Both
// must sit inside the window, so under v1.3 UBER finds its comparator only in
// the first two or three weeks after each 10-Q, before new Form 4s push the
// prior one past row 40 — for most of every quarter, including today, it
// reports "no_prior_same_form". And a 10-K against the prior year's 10-K
// (~130 rows apart) could never be compared at all. 1000 matches what EDGAR
// guarantees for filings.recent (the latest 1,000 filings or a full year,
// whichever is more), so the scan covers the whole block for every holding here.
// Effect on the other holdings: rows.find() still returns the NEAREST prior
// same-form filing, so any holding whose comparator was already inside 40
// rows gets the identical pair. The only possible change is
// "no_prior_same_form" → a real diff where the comparator sat deeper — e.g. a
// 10-K against the prior year's 10-K, or a 20-F filer whose 6-Ks (not in
// FORMS) crowd the window.
//
// ⚠ EXPECTED CHURN IN UBER'S NEXT FILINGS — read the substance, not the
// magnitude, exactly as for MLM's Lhoist deal at v1.3:
//   (a) THE DELIVERY HERO OFFER. A cash tender for a large German food-delivery
//       company, financed with a bridge facility and subject to merger control
//       in several jurisdictions, will almost certainly add acquisition,
//       financing, leverage and integration risk factors that did not exist in
//       the prior filing. That is the company describing its own deal.
//   (b) AUTONOMOUS-VEHICLE LANGUAGE. Uber revises its AV risk factors as
//       partnerships are signed or lapse. A revision is near-certain; only
//       its DIRECTION — partners listing on the platform vs operators going
//       direct — carries information.
//
// ⚠⚠ STATUS AT v1.4 — THIS SCRIPT HAS NEVER PRODUCED A DIFF. Every weekly run
// in the output history (2026-07-12 → 2026-10-25, 16 runs) recorded "EDGAR 403"
// on data.sec.gov/submissions for all twelve SEC filers; only GLNCY/AMKBY's
// by-design "no_sec_filings" rows were ever written. The most likely cause is
// the User-Agent: SEC fair-access policy asks for a declared agent of the form
// "Company Name admin@domain.com", the default below carries no contact
// address, and risk-language.yml does not set RLD_USER_AGENT. NOT changed here:
// the fix needs a real contact address and a repository secret, not a code
// edit. Until it lands, UBER (like every other filer) will record "error".
// Separately: because no run has succeeded, extractRiskSection() has only ever
// run against the --selftest fixture, never a real filing. The first live
// output should be read by eye before anything is built on it.
//
// v1.3 (August 2026): HOLDINGS SWAP — RDDT out, MLM in (Martin Marietta
// Materials, Inc., CIK 916076), generate-signals v8.5.0 sync; still 14. MLM is
// a plain US filer (10-K/10-Q Item 1A — the MSFT/NOW/MA/ISRG class), so no form
// handling changes. CIK verified against EDGAR at build time: MARTIN MARIETTA
// MATERIALS INC, CIK 0000916076, EIN 56-1848578, State of Incorporation NC,
// SIC 1400 (Mining & Quarrying of Nonmetallic Minerals, No Fuels), Commission
// file number 1-12744, fiscal year end 1231.
// RDDT's fallback CIK (1713445) is REMOVED rather than left behind, exactly as
// IBIT's was at v1.2: this script is stateless and only ever processes the
// current HOLDINGS list, so unlike score-engine's retired archetype branches
// there is no historical re-scoring path that could still reach it.
//
// ✓ DEEP FILING HISTORY — the v1.2 caveat INVERTS here. Where RDDT listed in
// March 2024 and carried only ~2.4 years of EDGAR history, Martin Marietta has
// filed since the mid-1990s and has roughly two decades of Item 1A risk-factor
// disclosure (Item 1A became mandatory in 2005). Prior same-form comparators
// sit comfortably inside the 40-filing lookback for both 10-K and 10-Q, and
// there is a genuine multi-cycle baseline for what this company's risk language
// looks like in calm conditions — including through the 2008-2011 construction
// collapse, which is the most informative stress period this business has.
//
// ⚠ BUT TWO SOURCES OF EXPECTED CHURN IN THE NEXT FEW FILINGS. Both will
// produce large Item 1A diffs that are CORPORATE-ACTION and CALENDAR artifacts
// rather than deterioration in the aggregates business. Structurally this is
// the same "read the next few diffs as baseline, not signal" caution the v1.2
// block carried for RDDT — same shape, entirely different cause:
//   (a) THE LHOIST NORTH AMERICA ACQUISITION. A $13.5B transaction ($7.0B cash
//       + $6.5B stock) that closes in H2 2026 and takes combined net leverage
//       to roughly 3.7x. The next 10-Q/10-K will almost certainly add a block
//       of new risk factors — integration execution, debt covenants and
//       leverage, synergy realization, and lime/industrial-minerals end-market
//       risks that simply did not exist in the prior filing. Expect a high
//       churn rate. That is the company describing a deal it announced, not a
//       signal that the underlying business got riskier.
//   (b) THE SURFACE TRANSPORTATION AUTHORIZATION DEADLINE. IIJA authorizations
//       expire 2026-09-30. Whatever Congress does — a multiyear bill, a
//       short-term extension, or a lapse — the government-funding risk factor
//       will be revised in the next filing, because the paragraph describing
//       the funding environment necessarily changes when the statute does. A
//       revision there is expected and near-certain; only its DIRECTION is
//       informative. Read the substance, not the churn magnitude.
// Once the LNA language settles (likely two filings after close) and the
// authorization outcome is in the text, MLM should produce cleaner diffs than
// RDDT ever could, precisely because the baseline is deep.
//
// v1.2 (August 2026): HOLDINGS SWAP — IBIT out, RDDT in (Reddit, Inc.,
// CIK 1713445), generate-signals v8.4.0 sync; still 14. RDDT is a plain US
// filer (10-K/10-Q Item 1A — the MSFT/NOW/MA/ISRG class). CIK verified against
// EDGAR at build time: Reddit, Inc., CIK 0001713445, Delaware, SIC 7374.
// IBIT's fallback CIK (1980994) is REMOVED rather than left behind: this
// script is stateless and only ever processes the current HOLDINGS list, so
// unlike score-engine's retired archetype branches there is no historical
// re-scoring path that could still reach it. A dead CIK in the fallback map
// would be pure confusion.
//
// ⚠ SHALLOWER FILING HISTORY THAN THE OTHER US FILERS. Reddit listed in March
// 2024, so its EDGAR history is ~2.4 years deep rather than decades. This does
// NOT block a meaningful first run — multiple 10-Qs and at least two 10-Ks
// (FY2024, FY2025) exist by August 2026, so both form types have a prior
// same-form comparator well inside the 40-filing lookback. But two things
// follow that are worth holding in mind when reading early RDDT output:
//   (a) The earliest available comparison reaches back only to the IPO, so
//       there is no pre-IPO baseline for what this company's risk language
//       looks like in calm conditions.
//   (b) Newly public companies revise Item 1A more heavily than seasoned
//       filers as disclosure settles post-IPO, so early diffs may show a
//       higher churn rate that reflects filing maturity rather than any
//       change in the business. Treat the first few RDDT diffs as
//       establishing a baseline, not as signal.
// This mirrors the partial-window caveat the valuation layers already carry
// for this name (score-engine V8.3, generate-signals v8.4.0) — same root
// cause, different data source.
//
// v1.1 (July 2026): HOLDINGS ADD — MA (Mastercard, CIK 1141391) + ISRG
// (Intuitive Surgical, CIK 1035267), 12 → 14, generate-signals v8.3.0 sync.
// Both are plain US filers (10-K/10-Q Item 1A — MSFT/NOW class). CIKs verified
// against EDGAR at build time. Because the comparison is stateless (latest vs
// prior same-form filing pulled fresh from EDGAR each run), both names produce
// a MEANINGFUL diff on their very first run — years of prior 10-Qs exist; no
// baseline-only warm-up period applies. The Sunday 14:00 UTC workflow is
// symbol-agnostic and unchanged. Weekly load rises ~6 EDGAR requests, still
// far inside fair-access limits.
//
// THE SIGNAL: management's risk-factor language is legal-reviewed, slow-moving,
// and asymmetric — companies add risk language faster than they remove it, and
// NEW risk sentences frequently precede the thesis-relevant bad quarter (and
// deletions frequently confirm a resolved overhang). This script pulls each
// holding's latest two comparable SEC filings from EDGAR, extracts the risk-
// factors section, and diffs them at the sentence level.
//
// v1 SCOPE: data producer only. Writes docs/history/risk-language.json and a
// console report. NOT wired into the LLM prompt or the deterministic engine —
// prompt integration is a separate, explicitly-approved step once the output
// has been eyeballed for a few cycles. No holding scores anywhere are touched.
//
// COMPARISON BASIS: latest filing vs the most recent PRIOR filing of the SAME
// form (10-Q vs 10-Q, 20-F vs 20-F, ...). Cross-form diffs are structurally
// noisy — a 10-Q's Item 1A is often two paragraphs of "no material changes"
// against a 10-K's thirty pages, which produces a ~100% delta that means
// nothing. If no prior same-form filing exists in the lookback, the holding
// reports status "no_prior_same_form" rather than shipping a misleading diff.
//
// COVERAGE: US filers (MSFT, LHX, TMO, LIN, CVX, MLM, UBER, MA, ISRG, NVDA) via
// 10-K/10-Q Item 1A; foreign private issuers (ASML, KOF) via 20-F Item 3.D /
// Risk Factors. JPM via 10-K Item 1A ONLY, reached through EDGAR's older
// submission pages (v1.9 — see the header). GLNCY (Glencore — LSE, OTC ADR) and
// AMKBY (Maersk — Copenhagen, OTC ADR) are not SEC reporting companies: they
// are recorded with status "no_sec_filings", permanently, by design — not an
// error, and NOT a reason to bolt on a manual data file (no holding may
// require a manual file to participate; the ones EDGAR can't serve simply
// report that honestly).
//
// EDGAR ETIQUETTE: data.sec.gov and www.sec.gov require a descriptive
// User-Agent and fair-access pacing (<10 req/s). We send RLD_USER_AGENT (env,
// with a sane default) and sleep 500ms between every fetch. Total load is
// ~3 requests per ticker per weekly run (JPM: up to ~15, v1.9) — far inside
// the limits.
//
// CIK RESOLUTION: runtime lookup from https://www.sec.gov/files/company_tickers.json
// (authoritative, survives ticker changes), with a hardcoded fallback map in
// case the lookup file is unreachable. Where a holding's symbol is not its EDGAR
// ticker, edgarTicker carries the mapping (PBR.A → PBR did, until v1.4).
//
// SELF-TEST: `node risk-language-diff.mjs --selftest` runs the extraction and
// diff logic against embedded fixtures with zero network access (CI-safe).

import { readFileSync, writeFileSync, mkdirSync } from "fs";

const HISTORY_DIR = "docs/history";
const OUTPUT_PATH = `${HISTORY_DIR}/risk-language.json`;
// v1.5: set RLD_USER_AGENT (repository secret, wired in risk-language.yml) to
// "Name email@domain". The default below has no contact address and is
// refused by SEC — it remains only so --selftest and local runs work.
const USER_AGENT = process.env.RLD_USER_AGENT || "drnick69-portfolio-signals research bot (https://github.com/drnick69/portfolio-signals)";
const UA_HAS_CONTACT = /\S+@\S+\.\S+/.test(USER_AGENT);
const FETCH_DELAY_MS = parseInt(process.env.RLD_FETCH_DELAY_MS || "500", 10);
const FORMS = new Set(["10-K", "10-Q", "20-F", "40-F"]);
const LOOKBACK_FILINGS = 1000; // v1.4: was 40 — too shallow for heavy Section 16 filers (UBER); see header
const MAX_SNIPPETS = 8;        // top added/removed sentences carried in the output
const SNIPPET_CHARS = 240;
const MIN_SECTION_CHARS = 500; // below this, extraction is considered failed
const MAX_OLDER_PAGES = 40;    // v1.9: cap on EDGAR older-submission pages read for an allPages holding (~2,000 filings each)

// EDGAR ticker used for CIK resolution (null = not an SEC reporting company).
// v1.9 — optional per-holding fields (JPM only today; absent = the plain path):
//   forms       restrict the comparison to these form types
//   allPages    read all of filings.recent plus EDGAR's older submission pages
//   endAtItem1B accept only a risk section that ends at Item 1B
const HOLDINGS = [
  { symbol: "MSFT",  edgarTicker: "MSFT" },
  { symbol: "ASML",  edgarTicker: "ASML" },
  { symbol: "LIN",   edgarTicker: "LIN" },
  { symbol: "TMO",   edgarTicker: "TMO" },
  { symbol: "JPM",   edgarTicker: "JPM", forms: ["10-K"], allPages: true, endAtItem1B: true },   // JPMorgan Chase — FYE December. 10-K Item 1A ONLY, via EDGAR's older pages, section must end at Item 1B (v1.9 — see header)
  { symbol: "LHX",   edgarTicker: "LHX" },
  { symbol: "CVX",   edgarTicker: "CVX" },   // Chevron — 10-K/10-Q Item 1A (v1.6)
  { symbol: "UBER",  edgarTicker: "UBER" },  // Uber Technologies — 10-K/10-Q Item 1A (v1.4); needs the v1.4 lookback
  { symbol: "KOF",   edgarTicker: "KOF" },
  { symbol: "MLM",   edgarTicker: "MLM" },   // Martin Marietta Materials — 10-K/10-Q Item 1A (v1.3); ~2 decades of Item 1A history
  { symbol: "MA",    edgarTicker: "MA" },    // Mastercard — 10-K/10-Q Item 1A (v1.1)
  { symbol: "ISRG",  edgarTicker: "ISRG" },  // Intuitive Surgical — 10-K/10-Q Item 1A (v1.1)
  { symbol: "NVDA",  edgarTicker: "NVDA" },  // NVIDIA — 10-K/10-Q Item 1A (v1.7); FYE last Sunday of January; 10-Q Item 1A is the curated-update form (see header)
  { symbol: "GLNCY", edgarTicker: null },    // Glencore — LSE listing, no SEC reporting
  { symbol: "AMKBY", edgarTicker: null },    // Maersk — Copenhagen listing, no SEC reporting
];

// Fallback CIKs (used only if company_tickers.json is unreachable). Verified
// against EDGAR at build time; the runtime lookup remains authoritative.
const FALLBACK_CIK = {
  MSFT: 789019, ASML: 937966, LIN: 1707925, TMO: 97745,
  LHX: 202058, KOF: 910631,
  MA: 1141391, ISRG: 1035267,   // v1.1 — verified against EDGAR filing indexes
  MLM: 916076,                  // v1.3 — Martin Marietta Materials, Inc.; verified against EDGAR
                                //        (NC incorporation, SIC 1400 Mining & Quarrying of
                                //        Nonmetallic Minerals, file no. 1-12744, EIN 56-1848578)
  UBER: 1543151,                // v1.4 — Uber Technologies, Inc; verified against the EDGAR
                                //        submissions API (Delaware, SIC 7389, NYSE: UBER, FYE 1231)
  CVX: 93410,                   // v1.6 — Chevron Corp; verified against the EDGAR submissions
                                //        API (Delaware, SIC 2911, NYSE: CVX, FYE 1231, EIN 94-0890210)
  NVDA: 1045810,                // v1.7 — NVIDIA Corp; verified against the EDGAR submissions API
                                //        (Delaware, SIC 3674 Semiconductors & Related Devices,
                                //        Nasdaq: NVDA, FYE 0131, EIN 94-3177549)
  JPM: 19617,                   // v1.8 — JPMorgan Chase & Co; verified against the EDGAR
                                //        submissions API (SIC 6021 National Commercial Banks,
                                //        NYSE: JPM, FYE 1231)
};

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function edgarFetch(url, asJson) {
  await sleep(FETCH_DELAY_MS);
  const resp = await fetch(url, { headers: { "User-Agent": USER_AGENT, "Accept-Encoding": "gzip, deflate" } });
  if (!resp.ok) throw new Error(`EDGAR ${resp.status} for ${url}`);
  return asJson ? resp.json() : resp.text();
}

// ─── EXTRACTION ──────────────────────────────────────────────────────────────

// HTML → readable text. Deliberately dumb: strip tags, decode the entities that
// actually occur in filings, collapse whitespace. Filings are table-heavy but
// risk sections are prose, so this is sufficient for sentence-level diffing.
export function htmlToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<(br|\/p|\/div|\/tr|\/li|\/h[1-6]|\/td)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#8217;|&rsquo;/gi, "'")
    .replace(/&#8220;|&#8221;|&ldquo;|&rdquo;/gi, '"')
    .replace(/&#\d+;/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n");
}

// Extract the risk-factors section from filing text. Strategy:
//   1. Find every "risk factors" heading occurrence (covers 10-K/10-Q
//      "Item 1A. Risk Factors" and 20-F "D. Risk Factors" / "Item 3.D").
//   2. Skip table-of-contents hits by requiring substantial prose after the
//      heading; take the occurrence with the LONGEST following section.
//   3. End the section at the next item-style heading ("Item 1B", "Item 2",
//      "Item 4" etc.) or at a hard length cap.
// Returns { text, status }.
// v1.9: opts.endAtItem1B keeps only candidates whose section ends at Item 1B /
// "Unresolved Staff Comments" (a 10-K's real Item 1A), for annual-report
// layouts where a later cross-reference otherwise wins on length. Without
// opts the behaviour is exactly as before.
export function extractRiskSection(fullText, opts) {
  const headingRe = /(item\s*1a[.\s:–—-]*risk\s*factors|item\s*3\s*[.]?\s*d[.\s:–—-]*risk\s*factors|^\s*d\s*[.]\s*risk\s*factors|risk\s*factors)/gim;
  const boundaryRe = /item\s*(1b|2|3|4|5|6)\b[.\s:–—-]|unresolved\s+staff\s+comments|unregistered\s+sales\s+of\s+equity/gi;

  const candidates = [];
  let m;
  while ((m = headingRe.exec(fullText)) !== null) {
    const start = m.index + m[0].length;
    boundaryRe.lastIndex = start + 200; // a boundary can't be inside the heading itself
    const b = boundaryRe.exec(fullText);
    if (opts?.endAtItem1B && !(b && /^(item\s*1b|unresolved)/i.test(b[0]))) continue;   // v1.9
    const end = b ? b.index : Math.min(fullText.length, start + 600000);
    const section = fullText.slice(start, end).trim();
    candidates.push(section);
    if (candidates.length > 40) break; // pathological TOC protection
  }
  if (candidates.length === 0) return { text: "", status: opts?.endAtItem1B ? "no_section_ending_at_item_1b" : "no_heading_found" };
  const best = candidates.reduce((a, b) => (b.length > a.length ? b : a), "");
  if (best.length < MIN_SECTION_CHARS) return { text: best, status: "extract_failed" };
  return { text: best, status: "ok" };
}

// ─── DIFF ────────────────────────────────────────────────────────────────────

export function splitSentences(text) {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+(?=["'(A-Z])/)
    .map(s => s.trim())
    .filter(s => s.length >= 40 && s.length <= 800);
}

const normalizeSentence = (s) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

export function diffRiskSections(priorText, latestText) {
  const priorSents = splitSentences(priorText);
  const latestSents = splitSentences(latestText);
  const priorSet = new Map(priorSents.map(s => [normalizeSentence(s), s]));
  const latestSet = new Map(latestSents.map(s => [normalizeSentence(s), s]));

  const added = [], removed = [];
  for (const [key, orig] of latestSet) if (!priorSet.has(key)) added.push(orig);
  for (const [key, orig] of priorSet) if (!latestSet.has(key)) removed.push(orig);

  const union = new Set([...priorSet.keys(), ...latestSet.keys()]);
  const intersection = [...latestSet.keys()].filter(k => priorSet.has(k)).length;
  const jaccard = union.size === 0 ? 1 : intersection / union.size;

  return {
    prior_sentences: priorSet.size,
    latest_sentences: latestSet.size,
    added_count: added.length,
    removed_count: removed.length,
    similarity_pct: +(jaccard * 100).toFixed(1),
    // delta_score 0-100: how much of the risk language turned over
    delta_score: +((1 - jaccard) * 100).toFixed(1),
    added_snippets: added.slice(0, MAX_SNIPPETS).map(s => s.slice(0, SNIPPET_CHARS)),
    removed_snippets: removed.slice(0, MAX_SNIPPETS).map(s => s.slice(0, SNIPPET_CHARS)),
  };
}

// ─── EDGAR PLUMBING ──────────────────────────────────────────────────────────

async function resolveCiks() {
  const bySymbol = {};
  let table = null;
  try {
    table = await edgarFetch("https://www.sec.gov/files/company_tickers.json", true);
  } catch (e) {
    console.warn(`⚠ company_tickers.json unreachable (${e.message}) — using hardcoded fallback CIKs.`);
  }
  const lookup = {};
  if (table) for (const rec of Object.values(table)) lookup[String(rec.ticker).toUpperCase()] = rec.cik_str;
  for (const h of HOLDINGS) {
    if (!h.edgarTicker) { bySymbol[h.symbol] = null; continue; }
    bySymbol[h.symbol] = lookup[h.edgarTicker] ?? FALLBACK_CIK[h.edgarTicker] ?? null;
  }
  return bySymbol;
}

function latestTwoSameForm(submissions, forms = FORMS) {
  const r = submissions?.filings?.recent;
  if (!r?.form) return null;
  const rows = [];
  for (let i = 0; i < Math.min(r.form.length, LOOKBACK_FILINGS); i++) {
    if (!forms.has(r.form[i])) continue;
    rows.push({ form: r.form[i], accession: r.accessionNumber[i], primary: r.primaryDocument[i], filed: r.filingDate[i] });
  }
  if (rows.length === 0) return null;
  const latest = rows[0]; // recent arrays are newest-first
  const prior = rows.find((x, i) => i > 0 && x.form === latest.form);
  return { latest, prior: prior || null };
}

// v1.9 — for a filer whose shelf-filing volume buries its periodic reports (JPM:
// more than 25,000 filings a year, see header). Reads ALL of filings.recent,
// then EDGAR's older submission pages newest-first, until two filings of one
// in-scope form are in hand or MAX_OLDER_PAGES is reached. Each page is one
// paced request. Returns { latest, prior, pagesRead, pagesListed }.
async function latestTwoAcrossPages(submissions, forms) {
  const rows = [];
  const take = (r) => {
    if (!Array.isArray(r?.form)) return;
    for (let i = 0; i < r.form.length; i++) {
      if (!forms.has(r.form[i])) continue;
      rows.push({ form: r.form[i], accession: r.accessionNumber[i], primary: r.primaryDocument[i], filed: r.filingDate[i] });
    }
  };
  const pick = () => {
    const sorted = [...rows].sort((a, b) => (a.filed < b.filed ? 1 : a.filed > b.filed ? -1 : 0));   // newest first
    const latest = sorted[0] || null;
    const prior = latest ? (sorted.find((x, i) => i > 0 && x.form === latest.form) || null) : null;
    return { latest, prior };
  };
  take(submissions?.filings?.recent);
  // Only EDGAR's own page names are ever requested; order by each page's date
  // range rather than trusting the listing order.
  const pages = (submissions?.filings?.files || [])
    .filter(f => /^CIK\d{10}-submissions-\d+\.json$/.test(f?.name || ""))
    .sort((a, b) => String(b.filingTo || "").localeCompare(String(a.filingTo || "")));
  let pagesRead = 0;
  while (!pick().prior && pagesRead < Math.min(pages.length, MAX_OLDER_PAGES)) {
    const page = await edgarFetch(`https://data.sec.gov/submissions/${pages[pagesRead].name}`, true);
    take(page?.filings?.recent ?? page);   // older pages carry the arrays at the top level
    pagesRead++;
  }
  return { ...pick(), pagesRead, pagesListed: pages.length };
}

const docUrl = (cik, accession, primary) =>
  `https://www.sec.gov/Archives/edgar/data/${cik}/${accession.replace(/-/g, "")}/${primary}`;

async function processHolding(symbol, cik, h = {}) {
  if (cik == null) return { status: "no_sec_filings", note: "Not an SEC reporting company (foreign listing, OTC ADR). Permanent, by design." };
  const padded = String(cik).padStart(10, "0");
  const submissions = await edgarFetch(`https://data.sec.gov/submissions/CIK${padded}.json`, true);
  // v1.9 — per-holding fields. With none set: forms is the global set, the
  // lookup is the 1000-row scan of filings.recent, and tag/deep add nothing to
  // the record, so the lines below behave exactly as they did in v1.8.
  const forms = h.forms ? new Set(h.forms) : FORMS;
  const tag = h.forms ? { forms_in_scope: h.forms } : {};
  let pair, deep = {}, scope = `the last ${LOOKBACK_FILINGS} filings`, lookback = "the lookback";
  if (h.allPages) {
    const found = await latestTwoAcrossPages(submissions, forms);
    pair = found.latest ? found : null;
    deep = { older_pages_read: found.pagesRead };
    scope = lookback = `filings.recent or the ${found.pagesRead} of ${found.pagesListed} older EDGAR page(s) read`;
  } else {
    pair = latestTwoSameForm(submissions, forms);
  }
  if (!pair) return { status: "no_filings_in_scope", ...tag, ...deep, note: `No ${[...forms].join("/")} in ${scope}.` };
  if (!pair.prior) return { status: "no_prior_same_form", ...tag, latest_form: pair.latest.form, latest_filed: pair.latest.filed, ...deep, note: `Only one filing of this form in ${lookback} — a cross-form diff would be structurally misleading, so none is produced.` };

  const [latestHtml, priorHtml] = [
    await edgarFetch(docUrl(cik, pair.latest.accession, pair.latest.primary), false),
    await edgarFetch(docUrl(cik, pair.prior.accession, pair.prior.primary), false),
  ];
  const xopts = h.endAtItem1B ? { endAtItem1B: true } : undefined;   // v1.9
  const latestExtract = extractRiskSection(htmlToText(latestHtml), xopts);
  const priorExtract = extractRiskSection(htmlToText(priorHtml), xopts);
  if (latestExtract.status !== "ok" || priorExtract.status !== "ok") {
    return {
      status: "extract_failed",
      ...tag,
      latest_form: pair.latest.form, latest_filed: pair.latest.filed,
      prior_filed: pair.prior.filed,
      ...deep,
      note: `Risk-section extraction failed (latest: ${latestExtract.status} ${latestExtract.text.length} chars, prior: ${priorExtract.status} ${priorExtract.text.length} chars).`,
    };
  }
  return {
    status: "ok",
    ...tag,
    form: pair.latest.form,
    latest_filed: pair.latest.filed,
    prior_filed: pair.prior.filed,
    ...deep,
    latest_section_chars: latestExtract.text.length,
    prior_section_chars: priorExtract.text.length,
    diff: diffRiskSections(priorExtract.text, latestExtract.text),
  };
}

// ─── SELF-TEST (no network) ──────────────────────────────────────────────────

function selftest() {
  const mkFiling = (extraSentence) => `
    <html><body>
    <p>TABLE OF CONTENTS</p><p>Item 1A. Risk Factors ....... 12</p>
    <h2>Item 1. Business</h2><p>${"We make widgets for industrial customers worldwide. ".repeat(20)}</p>
    <h2>Item 1A. Risk Factors</h2>
    <p>Our business depends on a small number of large customers, and the loss of any one of them could materially reduce our revenue.</p>
    <p>We face intense competition from larger rivals with greater resources, which could pressure our margins over time.</p>
    <p>Changes in trade policy, including tariffs on imported components, could increase our costs and disrupt our supply chain.</p>
    ${extraSentence ? `<p>${extraSentence}</p>` : ""}
    <h2>Item 1B. Unresolved Staff Comments</h2><p>None.</p>
    </body></html>`;

  const prior = htmlToText(mkFiling(null));
  const latest = htmlToText(mkFiling("Recent developments in artificial intelligence could disrupt demand for our legacy products faster than we can adapt our portfolio."));

  const pe = extractRiskSection(prior);
  const le = extractRiskSection(latest);
  console.log(`extract prior: ${pe.status} (${pe.text.length} chars) | latest: ${le.status} (${le.text.length} chars)`);
  if (pe.status !== "ok" || le.status !== "ok") { console.error("✗ selftest: extraction failed"); process.exit(1); }
  if (/unresolved staff comments/i.test(le.text)) { console.error("✗ selftest: boundary not respected"); process.exit(1); }
  if (/table of contents/i.test(le.text)) { console.error("✗ selftest: TOC leaked into section"); process.exit(1); }

  const d = diffRiskSections(pe.text, le.text);
  console.log(`diff: added=${d.added_count} removed=${d.removed_count} similarity=${d.similarity_pct}%`);
  if (d.added_count !== 1 || d.removed_count !== 0) { console.error("✗ selftest: expected exactly 1 added / 0 removed"); process.exit(1); }
  if (!/artificial intelligence/i.test(d.added_snippets[0] || "")) { console.error("✗ selftest: wrong added snippet"); process.exit(1); }
  // v1.9 — annual-report layout (JPM): Part I items first, then a long report
  // body whose cross-reference to Item 1A meets no boundary. endAtItem1B must
  // return the real section, and must fail rather than guess without Item 1B.
  const annual = (withItem1B) => htmlToText(`<html><body>
    <p>Item 1A. Risk Factors. 10-37</p><p>Item 1B. Unresolved Staff Comments. 38</p><p>Item 1C. Cybersecurity. 38-39</p><p>Item 2. Properties. 39</p>
    <p>Item 3. Legal Proceedings. 40</p><p>Item 4. Mine Safety Disclosures. 40</p><p>Item 5. Market for Registrant's Common Equity, Related Stockholder Matters and Issuer Purchases of Equity Securities. 41</p><p>Item 6. Reserved. 41</p><p>Item 7. Management's Discussion and Analysis. 41</p>
    <h2>Item 1. Business.</h2><p>${"The Firm serves consumers, businesses and institutions in many countries. ".repeat(12)}</p>
    <h2>Item 1A. Risk Factors.</h2>
    <p>The Firm's businesses are highly regulated, and the laws and rules that apply to it could change in ways that reduce its profitability.</p>
    <p>Economic and market events, including sustained changes in interest rates, could weaken the credit quality of the Firm's borrowers.</p>
    <p>A successful cyber attack against the Firm or one of its vendors could disrupt operations and damage its reputation with clients.</p>
    <p>The Firm's models and estimates may prove wrong under stress, which could lead to losses that its reserves do not cover.</p>
    <p>Competition for clients and for qualified employees is intense, and a failure to keep either could hurt the Firm's results over time.</p>
    ${withItem1B ? "<h2>Item 1B. Unresolved Staff Comments.</h2><p>None.</p>" : ""}
    <h2>Management's discussion and analysis</h2>
    <p>Refer to Part I, Item 1A: Risk Factors on pages 10-37 for the consequences to holders of the Firm's debt in a resolution scenario.</p>
    <p>${"The Firm manages capital to cover the risks in its businesses under a range of economic conditions. ".repeat(60)}</p>
    </body></html>`);
  const strict = extractRiskSection(annual(true), { endAtItem1B: true });
  console.log(`annual-report fixture (endAtItem1B): ${strict.status} (${strict.text.length} chars)`);
  if (strict.status !== "ok" || !/highly regulated/.test(strict.text) || !/cyber attack/.test(strict.text)) { console.error("✗ selftest: endAtItem1B did not return the real Item 1A"); process.exit(1); }
  if (/manages capital|serves consumers|Unresolved Staff/.test(strict.text)) { console.error("✗ selftest: endAtItem1B section leaked outside Item 1A"); process.exit(1); }
  const none = extractRiskSection(annual(false), { endAtItem1B: true });
  if (none.status === "ok") { console.error("✗ selftest: endAtItem1B must fail, not guess, when nothing ends at Item 1B"); process.exit(1); }
  console.log("✓ selftest passed");
}

// ─── MAIN ────────────────────────────────────────────────────────────────────

async function main() {
  if (process.argv.includes("--selftest")) { selftest(); return; }

  console.log("risk-language-diff v1.9 — SEC risk-factor temporal diff (data producer only; nothing consumes this yet)");
  if (!UA_HAS_CONTACT) {
    console.warn("⚠ User-Agent has no contact email. SEC asks automated tools to declare \"Name email@domain\" and refuses");
    console.warn("⚠ undeclared ones with HTTP 403. Set the RLD_USER_AGENT repository secret (see risk-language.yml).");
  } else {
    console.log("  User-Agent: declared with a contact address (from RLD_USER_AGENT).");
  }
  mkdirSync(HISTORY_DIR, { recursive: true });

  const ciks = await resolveCiks();
  const holdings = {};
  for (const h of HOLDINGS) {
    process.stdout.write(`  ${h.symbol.padEnd(6)} `);
    try {
      const rec = await processHolding(h.symbol, ciks[h.symbol], h);
      holdings[h.symbol] = rec;
      if (rec.status === "ok") {
        const d = rec.diff;
        console.log(`${rec.form} ${rec.prior_filed} → ${rec.latest_filed}: similarity ${d.similarity_pct}% | +${d.added_count} / −${d.removed_count} sentence(s)`);
        for (const s of d.added_snippets.slice(0, 3)) console.log(`      + ${s.slice(0, 110)}…`);
      } else {
        console.log(rec.status);
      }
    } catch (e) {
      holdings[h.symbol] = { status: "error", note: e.message.slice(0, 200) };
      console.log(`error: ${e.message.slice(0, 120)}`);
    }
  }

  const output = {
    version: "1.0",
    generated_at: new Date().toISOString(),
    comparison_basis: "latest filing vs most recent prior filing of the SAME form",
    forms_in_scope: [...FORMS],
    holdings,
  };
  writeFileSync(OUTPUT_PATH, JSON.stringify(output, null, 2));
  console.log(`\n✓ Wrote ${OUTPUT_PATH}`);

  // v1.5: fail the run when EVERY SEC filer errored — sixteen weeks of silent
  // all-error commits is the failure this exists to prevent.
  const secFilers = HOLDINGS.filter(h => ciks[h.symbol] != null).map(h => h.symbol);
  const errored = secFilers.filter(s => holdings[s]?.status === "error");
  if (secFilers.length > 0 && errored.length === secFilers.length) {
    const all403 = errored.every(s => /\b403\b/.test(holdings[s].note || ""));
    console.error(`\n✗ ALL ${secFilers.length} SEC filers errored${all403 ? " with HTTP 403" : ""} — no diff was produced.`);
    if (all403) console.error(UA_HAS_CONTACT
      ? "✗ The User-Agent declares a contact, so the refusal is likely at SEC's network edge (shared runner IPs), not the agent string."
      : "✗ Cause: undeclared User-Agent. Set the RLD_USER_AGENT repository secret to \"Name email@domain\".");
    process.exitCode = 1;
  }
}

main().catch(e => { console.error("Fatal:", e); process.exit(1); });
