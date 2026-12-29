// ─── claire-summary.mjs ────────────────────────────────────────────────────────
// Generates plain-English one-line summaries of each holding for the "Claire"
// tab on the hub. Reads the latest entry from docs/history/daily-log.jsonl,
// batches all holdings (15 as of v2.7) into one Claude call, writes docs/history/claire.json.
//
// Voice: conversational but grounded, descriptive not prescriptive, assumes
// intelligence but zero market vocabulary. One sentence each. No jargon, no
// numbers unless they genuinely aid understanding.
//
// v2.0 (June 2026): ENSEMBLE VOTING + VERIFICATION GATE.
//   - Model claude-sonnet-4-20250514 → claude-opus-4-8.
//   - Ensemble: N independent candidate sets (CLAIRE_ENSEMBLE_N, default 3),
//     generated sequentially so calls 2..N read the cached prompt. Per ticker,
//     the winning sentence is the consensus medoid — the candidate most similar
//     (token Jaccard) to the other candidates — so a single hallucinated outlier
//     gets outvoted instead of shipped.
//   - Verification gate, run on every candidate before voting:
//       HARD (disqualifies candidate): per-ticker identity violations (the
//       documented AMKBY/LIN/GLNCY confusions), and direction contradictions —
//       sentence says the stock moved one way while price_change_pct moved the
//       other way beyond ±2pp (idiom-guarded: "wind down" etc. don't trip it).
//       SOFT (selection penalty): jargon blacklist from the prompt rules,
//       prescriptive phrasing ("you should buy"), and numeric claims that don't
//       match price_change_pct within 2pp — numbers are the verbatim "quotes" of
//       this layer and must match the data or stay out.
//     All candidates hard-fail → "No update today." + console warning (never
//     ship an unverified sentence to Claire's tab).
//   - Prompt caching: cache_control on system + user blocks; identical across
//     the N calls within a run, so candidates 2..N are nearly all cache reads.
//   - One retry per candidate call; ensemble proceeds with whatever succeeded.
//   - Output additive: per-ticker gate ("pass" | "soft" | "fallback"), top-level
//     ensemble { samples_requested, samples_ok }. Existing fields unchanged.
//
// v2.1 (July 2026): HOLDINGS ADD — MA + ISRG (12 -> 14, generate-signals v8.3.0
//   sync). PORTFOLIO, TICKER_IDENTITY, the prompt glossary/disambiguation, and
//   two voice examples gain the new names. Hard identity gate: ISRG gains the
//   Intuitive<->Intuit poison words (turbotax / quickbooks / standalone
//   "intuit" — the \b boundary deliberately does NOT match "Intuitive"). MA
//   deliberately gets NO poison words, mirroring generate-signals v8.3.0: the
//   bare ticker collides with everyday prose and Visa mentions are legitimate
//   (duopoly twin). Sentence-count phrasing in the prompt made dynamic on
//   PORTFOLIO.length. Days before MA/ISRG appear in daily-log.jsonl fall
//   through the existing "no data for this holding today" row — no gap
//   handling needed.
//
// v2.2 (August 2026): HOLDINGS SWAP — IBIT out, RDDT in (generate-signals
//   v8.4.0 sync; still 14). PORTFOLIO, TICKER_IDENTITY, the prompt glossary,
//   the disambiguation block, and one voice example swap over. The Bitcoin
//   voice example is REPLACED rather than dropped so the example count and the
//   variety of sentence shapes are preserved.
//
//   RDDT is the first holding where Claire is likely to already recognise the
//   NAME without knowing the BUSINESS — she may well have used Reddit or heard
//   of it. That is a useful anchor and a specific failure mode: a sentence
//   about site drama, moderators, or something posted on Reddit would read as
//   perfectly fluent and tell her nothing true about the company. The
//   disambiguation block therefore separates Reddit-the-website from
//   Reddit-the-business explicitly, and rules out "meme stock" framing, which
//   would be both jargon and false — this is a profitable operating company.
//
//   HARD identity gate: RDDT deliberately gets NO poison words, mirroring MA at
//   v2.1 and generate-signals v8.4.0. There is no documented identity-confusion
//   failure for this ticker, and the plausible failure (site drama displacing
//   business substance) is a QUALITY problem that banned substrings cannot
//   catch — the words involved are ordinary English. Prompt guidance is the
//   right instrument; a hard gate is not. Revisit if the logs show otherwise.
// v2.3 (August 2026): HOLDINGS SWAP — RDDT out, MLM in (generate-signals
//   v8.5.0 sync; still 14). PORTFOLIO, TICKER_IDENTITY, the prompt glossary,
//   the disambiguation block, and one voice example swap over. The Reddit voice
//   example is REPLACED rather than dropped so the example count and the
//   variety of sentence shapes are preserved.
//
//   MLM inverts the RDDT problem. Reddit was a name Claire probably KNEW
//   attached to a business she did not — the risk was a fluent sentence about
//   the website. Martin Marietta is a name she has almost certainly NEVER heard
//   attached to a business she has never thought about. There is no false
//   anchor to fight, but the sentence has to carry all the explanatory weight
//   itself, and the failure mode is vagueness: "the construction company had a
//   soft quarter" is fluent, true, and completely uninformative.
//   The good news is that this business is a gift for Claire's voice — the moat
//   is genuinely explicable in one clause. Rock is heavy and cheap, so hauling
//   it far costs more than it is worth, so every quarry owns its own patch.
//   That single fact explains the whole company and needs no market vocabulary.
//
//   ★★ HARD identity gate: MLM DOES get poison words — the first new entry
//   since ISRG at v2.1, and a deliberate departure from the MA (v2.1) and RDDT
//   (v2.2) non-entries. The policy those followed is "documented failure
//   classes only, because a false positive disqualifies a good candidate." MLM
//   satisfies that policy rather than bending it:
//     • The collision is EXACT and certain, not speculative. "MLM" is the
//       standard abbreviation for multi-level marketing — the most common
//       expansion of those three letters in English. This is a structural
//       property of the ticker, the same class as AMKBY→AmBev, which this book
//       HAS produced. It is not a guess about a plausible future drift.
//     • The banned strings have ZERO legitimate use in a sentence about
//       quarries. There is no correct Claire sentence about crushed stone that
//       contains "downline". The false-positive risk the policy guards against
//       is simply absent.
//
//   ⚠ DIVERGENCE FROM generate-signals v8.5.0, deliberate — read before
//   "fixing" the apparent inconsistency. That file bans the marketing terms but
//   NOT "lockheed"; this file bans BOTH. The reason is the output register, not
//   an oversight:
//     • generate-signals produces analytical prose that may legitimately
//       disambiguate ("Martin Marietta Materials, not Lockheed Martin"), so a
//       hard fail there would punish a CORRECT output and burn a corrective turn.
//     • Claire produces one plain-English descriptive sentence that never
//       disambiguates and has no reason to name Lockheed at all. If "Lockheed"
//       appears in an MLM Claire sentence, the model has drifted to the wrong
//       company — and the result would be fluent, confident, and about defense
//       contracts. Worse, LHX sits in this same portfolio, so the drift could
//       produce two rows describing the same imagined business.
//     • The gate is PER-TICKER, so banning "lockheed" for MLM cannot affect the
//       LHX sentence, whose own identity text names Lockheed legitimately as
//       one of the five big primes.
//
//   NOT banned, deliberately: "vulcan". Vulcan Materials is MLM's one genuine
//   competitor and the two are constantly compared, exactly as Visa is to
//   Mastercard. Mirrors the MA/Visa precedent at v2.1.
//
// v2.4 (October 2026): HOLDINGS SWAP — PBR.A out, UBER in (generate-signals
//   v8.6.0 sync; still 14). PORTFOLIO (same slot), TICKER_IDENTITY, the prompt
//   glossary, the disambiguation block, and one voice example swap over. The
//   Petrobras voice example is REPLACED rather than dropped so the example
//   count and the variety of sentence shapes are preserved.
//
//   UBER is the RDDT problem again, sharper. Claire certainly KNOWS Uber — she
//   has probably used it — and knows nothing about it as a business. Two
//   fluent-but-empty failure modes follow:
//     • the CUSTOMER'S-EYE sentence ("rides got pricier", "the app is
//       everywhere") — true, readable, and tells her nothing about the company;
//     • the ROBOTAXI sentence that describes Waymo's cars as if they were
//       Uber's. Uber builds no cars; robotaxi companies decide whether to list
//       on its app. Confusing the counterparty for the company is the single
//       most likely drift on this ticker, and the words involved (Waymo,
//       robotaxi, self-driving) are ones a CORRECT sentence uses constantly.
//   Both are QUALITY failures that banned substrings cannot catch, so — as for
//   RDDT at v2.2 — the disambiguation block carries them, including what an
//   UBER sentence SHOULD be about and four traps (the MLM v2.3 pattern):
//   (a) don't call it cheap on reported earnings (a one-time tax gain inflates
//   them), and don't call it "suddenly expensive" when that gain rolls out at
//   the early-November report; (b) reported revenue understates the business
//   right now — talk about bookings; (c) one robotaxi company going its own way
//   is expected, not a collapse; (d) the Delivery Hero purchase is not done.
//
//   HARD identity gate: UBER gets a MINIMAL entry, under the v2.3 MLM test —
//   an exact, certain collision whose banned strings have ZERO legitimate use
//   in a correct Claire sentence. "über" is an ordinary German word, so the
//   collision is structural (same class as MLM → multi-level marketing).
//   Banned: "über" (with the umlaut — Uber the company never writes it), the
//   ASCII "ubermensch"/"uebermensch", and "nietzsche".
//   ⚠ DIVERGENCE FROM generate-signals v8.6.0, deliberate, same register
//   reasoning as MLM/"lockheed" at v2.3: that file bans only übermensch /
//   ubermensch / nietzsche, because analytical prose may QUOTE German press on
//   Delivery Hero (Berlin-based, Frankfurt-listed), and German headlines are
//   full of "über" ("Uber übernimmt…"). A Claire sentence is one plain English
//   line that never quotes German, so any "über" in it means the model has
//   left the company.
//   NOT banned, deliberately: "waymo", "tesla", "robotaxi", "self-driving",
//   "lyft", "doordash", "alphabet"/"google" — the counterparties and peers a
//   correct sentence names; "german"/"germany"/"delivery hero" — the pending
//   acquisition; and the ASCII slang prefix "uber-" ("uber-popular") — a bad
//   pun, not an identity failure. PBR.A never had an entry; nothing removed.
//
//   ⚠ KNOWN GAP, NOT ADDRESSED HERE: the "v2.1 DATA_QUALITY RENDERING" build
//   (deterministic run_note for partial runs; honest "missing" rows instead of
//   letting the model write about a holding that wasn't scored) never reached
//   this file. It was committed into rebuild-signals-csv.mjs on 2026-07-07
//   (a80251d), overwriting that script. This file's own v2.1 is the MA/ISRG
//   add. Partial runs therefore still reach Claire as a "no data for this
//   holding today" row that the model is free to write a sentence about.
//
// v2.5 (October 2026): DATA_QUALITY RENDERING, RECOVERED. The July build of
//   this feature (written against v2.0 as "v2.1 DATA_QUALITY RENDERING") was
//   committed into rebuild-signals-csv.mjs on 2026-07-07 (a80251d) instead of
//   this file, so it never ran; the v2.4 note above records the gap. Ported
//   here unchanged in intent, onto the current v2.4 code:
//   - top-level run_note when the daily-log entry's data_quality.complete is
//     false: one deterministic plain-English sentence naming the holdings that
//     weren't scored, built from TICKER_IDENTITY — never LLM-generated, so an
//     incomplete-run notice cannot itself hallucinate. The dashboard has
//     rendered run_note since July; until now it was never present.
//   - a holding absent from today's entry gets a deterministic sentence and
//     gate "missing" INSTEAD of whatever the model wrote from its "no data"
//     row. Two cases, worded differently so neither misleads: listed in
//     data_quality.missing (or completeness unknown) → it failed scoring today,
//     a problem on our side; not expected by the run at all (complete run,
//     holding absent — e.g. this file deployed ahead of a holdings swap) → it
//     simply isn't in the update yet.
//   - data_quality passes through to claire.json whenever the entry carries it.
//   Complete runs are otherwise unchanged: no run_note key, same sentences.
//
// v2.6 (October 2026): HOLDINGS SWAP — ENB out, CVX in (generate-signals
//   v8.7.0 sync; still 14). BUILT ON v2.5 (v2.4's PBR.A → UBER plus v2.5's
//   recovered data-quality notice): everything above lives in this file, so
//   v2.6 supersedes v2.5 — deploy this one, not both. On a complete run that
//   does not yet carry CVX (this file landing ahead of the pipeline swap),
//   the v2.5 path gives Chevron its "isn't in today's update yet" sentence.
//   PORTFOLIO (same slot), TICKER_IDENTITY, the prompt glossary and the
//   disambiguation block swap over. ENB had no voice example and no
//   disambiguation line, so nothing is replaced there; the example count stays
//   at 9.
//
//   CVX is a name Claire KNOWS (the gas station) attached to a business whose
//   reported numbers are, right now, mostly the oil price. Two fluent-but-false
//   failure modes follow, and both use ordinary words a correct sentence also
//   uses, so — as for RDDT at v2.2 and UBER at v2.4 — the prompt carries them:
//     • the WINDFALL sentence: "Chevron is doing great — profits are soaring."
//       True of the reported numbers, false about the company. Brent near $115
//       on the Iran conflict is ~64% above the $70 Chevron plans around; the
//       swollen profit is the commodity, not anything Chevron did.
//     • the WAR-NEWS sentence that reads a de-escalation sell-off as trouble at
//       Chevron (or an escalation spike as Chevron improving). In this regime
//       that move is the war premium leaving the oil price.
//   The disambiguation block also carries four traps (the MLM v2.3 pattern):
//   (a) high oil prices are not the business improving; (b) don't call it
//   cheap on war-inflated profits — and don't call it "suddenly cheaper" when
//   the 2026-10-30 report rolls a low-oil quarter out of the trailing numbers;
//   (c) year-over-year comparisons mostly show the July 2025 Hess purchase;
//   (d) a short pause on the Kazakhstan export pipeline is routine — only a
//   long shutdown matters.
//   ★ "CPC" IS AMBIGUOUS in the data Claire's model reads (generate-signals
//   key metrics name it): the Caspian Pipeline Consortium (the TCO export
//   route) is NOT Chevron Phillips Chemical (the 50% chemicals JV). The prompt
//   tells the model which one it is and to write "its Kazakhstan export
//   pipeline" rather than the acronym. NOT a hard ban: a sentence naming the
//   chemicals JV is improbable but not wrong-company, and the acronym is
//   already a jargon problem the prompt rules cover.
//
//   HARD identity gate: CVX gets a MINIMAL entry under the v2.3 MLM test — an
//   exact, certain collision whose banned strings have ZERO legitimate use in a
//   correct Claire sentence. "Chevron" is also the best-known administrative-
//   law doctrine in US case law (Chevron U.S.A. v. NRDC, 1984; overruled by
//   Loper Bright, 2024), so a wrong-subject generation has a distinctive,
//   checkable fingerprint. Banned: "chevron deference", "chevron doctrine",
//   "loper bright", "administrative law".
//   ⚠ DIVERGENCE FROM generate-signals v8.7.0, deliberate, same register
//   reasoning as MLM/"lockheed" (v2.3) and UBER/"über" (v2.4): that file does
//   NOT ban "loper bright", because analytical prose may legitimately discuss
//   post-Loper Bright challenges to EPA methane and emissions rules. A Claire
//   sentence is one plain line that never cites case law, so any of these
//   words in it means the model has left the company.
//   NOT banned, deliberately: "exxon"/"exxonmobil" (the closest rival — the
//   Visa/Vulcan precedent), "hess" (now part of Chevron), "texaco"/"caltex"
//   (Chevron brands), "kazakhstan"/"caspian"/"pipeline", "iran"/"war", "supreme
//   court" (Chevron is a party to real litigation a correct sentence could
//   mention), and "enbridge" (the replaced holding). ENB never had an entry;
//   nothing removed.
//
// v2.7 (October 2026): HOLDINGS ADD — NVDA (generate-signals v8.8.0 sync; 14 →
//   15). An ADD, not a swap (the v2.1 MA/ISRG precedent): nothing is replaced,
//   NVDA appends to PORTFOLIO after ISRG, and PORTFOLIO.length carries the new
//   count into the prompt. BUILT ON v2.6 (ENB → CVX): everything above lives in
//   this file, so v2.7 supersedes v2.6 — deploy this one, not both. On a
//   complete run that does not yet carry NVDA (this file landing ahead of the
//   pipeline add), the v2.5 path gives Nvidia its "isn't in today's update yet"
//   sentence. TICKER_IDENTITY, the prompt glossary and the disambiguation block
//   gain an entry; the voice examples gain one (9 → 10) — the first new example
//   since UBER at v2.4.
//
//   NVDA is the name Claire has heard most about and understands least — "the
//   AI chip company" — attached to a business whose reported numbers are, right
//   now, mostly a spending boom by four other companies. Three fluent-but-false
//   failure modes follow, and all use ordinary words a correct sentence also
//   uses, so — as for RDDT at v2.2, UBER at v2.4 and CVX at v2.6 — the prompt
//   carries them:
//     • the RECORD-SALES sentence: "Nvidia is doing great — sales doubled
//       again." True of the reported numbers, uninformative about the company:
//       it has beaten its own forecast fourteen quarters running. The story is
//       by how much less each time, whether the profit margin on each chip
//       held, and whether the customers can keep paying.
//     • the CUSTOMER-NEWS sentence that reads a drop on Google's or Amazon's
//       earnings day as trouble at Nvidia (or a jump on their bigger spending
//       plans as Nvidia improving). The drop IS about Nvidia — but about its
//       customers' ability to pay, not its own business: in late October 2026
//       Alphabet and Amazon reported they are spending more on computing gear
//       than their businesses bring in, and are borrowing the difference.
//     • the CHEAP sentence. The "bargain" screen rests on profits at the top of
//       a spending boom, and part of the reported profit is paper gains on
//       stakes Nvidia holds in its own customers (OpenAI among them).
//   The disambiguation block also carries four traps (the MLM v2.3 pattern):
//   (a) record sales are not the story; (b) don't call it cheap; (c) a drop on
//   a customer's earnings day is about the customers' wallets, not Nvidia's
//   business — and that IS worth saying; (d) China sales are a bonus, not a
//   loss — Nvidia plans on none.
//   ★ The data Claire's model reads will carry two phrases that need plain
//   English: "capex coverage" (whether the four big customers' businesses bring
//   in enough cash to pay for the computing gear they are buying, or whether
//   they are borrowing to do it) and "cycle regime" (whether the spending boom
//   is still accelerating). The prompt tells the model what each means and
//   never to write either phrase.
//
//   HARD identity gate: NVDA gets a MINIMAL entry under the v2.3 MLM test — an
//   exact, certain collision whose banned strings have ZERO legitimate use in a
//   correct Claire sentence. "NVDA" is also the name of the most widely used
//   free screen reader (NonVisual Desktop Access, by NV Access), so a
//   wrong-subject generation has a distinctive, checkable fingerprint. Banned:
//   "screen reader", "nonvisual desktop", "nv access", "accessibility
//   software", "visually impaired".
//   ⚠ DIVERGENCE FROM generate-signals v8.8.0, deliberate, same register
//   reasoning as MLM/"lockheed" (v2.3), UBER/"über" (v2.4) and CVX/"loper
//   bright" (v2.6): that file bans only the first three. "accessibility
//   software" and "visually impaired" could appear in analytical prose about
//   an accessibility product line; a Claire sentence about the AI chip company
//   never contains them, so either means the model has left the company.
//   NOT banned, deliberately: "broadcom"/"amd"/"intel"/"tsmc"/"taiwan" (the
//   rival, the merchant competitor, the foundry — the Visa/Vulcan/Exxon
//   precedent), "microsoft"/"google"/"amazon"/"meta"/"openai" (its customers —
//   a correct sentence NAMES them; Microsoft is also a holding, and the gate is
//   per-ticker), "gaming"/"video game"/"graphics" (its original business and
//   what "GPU" stands for), "chatgpt", "china". The likely failures — the
//   record-sales sentence, the customer-news sentence and the cheap sentence —
//   are QUALITY problems in ordinary words; the prompt carries them.
// v2.8 (December 2026): HOLDINGS SWAP — NOW out, JPM in (generate-signals
//   v8.9.0 sync; still 15). BUILT ON v2.7 (NVDA add): everything above lives in
//   this file, so v2.8 supersedes v2.7 — deploy this one, not both. On a
//   complete run that does not yet carry JPM (this file landing ahead of the
//   pipeline swap), the v2.5 path gives JPMorgan its "isn't in today's update
//   yet" sentence.
//   PORTFOLIO (same slot), TICKER_IDENTITY, the prompt glossary, the
//   disambiguation block and the voice example swap over. NOW's entries are
//   removed from all five; it never had a hard-gate entry, so nothing is
//   removed there. Historical mentions of NOW in the notes above stay.
//   JPM is the name Claire knows best by sight — the Chase card in her wallet —
//   and the one whose NAME is most often in the news for reasons that have
//   nothing to do with the bank. The prompt carries two things:
//   (1) What a JPMorgan sentence should be about: whether it earns more on
//       lending than it pays savers, whether customers keep up with card and
//       loan payments, and whether spare money goes back to shareholders.
//   (2) Four ways a fluent sentence goes wrong on a bank, each mirroring a
//       guardrail in generate-signals v8.9.0: a profit number swung by a
//       one-off item (A); "costs are rising" as bad news while the bank earns
//       well above its own target (D); money SET ASIDE for bad loans read as
//       loans going bad (E); and "expensive next to other banks" in a scare,
//       when falling less than the others is the flight to safety (the
//       premium lens). Plus plain words for the four bank terms the analyst
//       text leans on — return on tangible equity, price to tangible book,
//       the CET1 capital cushion and net interest income.
//   ★ HARD identity gate — THE SELL-SIDE NAME TRAP. "JPMorgan" is also the
//   name on the most-quoted research desk in the world: "JPMorgan raises its
//   target on X", "JPMorgan strategists say…", the J.P. Morgan Healthcare
//   Conference. None of it is news about the bank. generate-signals v8.9.0
//   deliberately has NO hard ban for this (an analytical write-up may name
//   such a headline while setting it aside, and a ban there would burn
//   corrective turns on right answers) and points here for the hard gate.
//   The register is what makes it safe HERE: a one-line Claire sentence about
//   the bank has no room to disambiguate and no reason to mention its analysts
//   at all, so each banned form means the model is relaying the bank's opinion
//   about something else. Banned on the JPM row only:
//     • JPMorgan('s) analysts / strategists / economists, and the reverse
//       ("analysts at JPMorgan")
//     • JPMorgan upgraded / downgraded <something other than its own…>, and
//       "initiated coverage"
//     • JPMorgan raised / cut / lifted / lowered its PRICE TARGET, or its
//       target ON something
//     • "healthcare conference"
//   NOT banned, deliberately: "analysts" on its own (other firms' analysts
//   covering JPMorgan are about the bank); "JPMorgan raised its spending plans"
//   / "upgraded its forecast" / "cut its outlook" (the bank guiding its own
//   numbers — the patterns exclude "its / their / the" after upgraded and
//   require "price target" or "target on" after raised); "JPMorgan said /
//   expects / warned" (ambiguous between the bank and its research desk — the
//   prompt carries it); "morgan stanley", "goldman", "bank of america", "wells
//   fargo", "citi" (the banks it is compared with — the Visa/Exxon precedent);
//   "chase", "visa", "apple card". The other likely failures — the one-off
//   profit sentence, the rising-costs sentence, the set-aside sentence and the
//   expensive-next-to-peers sentence — are QUALITY problems in ordinary words;
//   the prompt carries them, as for UBER, CVX and NVDA.
//   Jargon list (soft, every row): ROTCE, P/TBV, "tangible book", CET1, NII and
//   "net interest income" join P/E, RSI and the rest.
//
// v2.9 (December 2026): RANK IS NOT A SIGNAL (generate-signals v8.9.1 sync).
//   One RULES line added to SYSTEM_PROMPT; nothing else changes. Each data row
//   carries a "role" (TACTICAL_BUY / POSITIONAL_BUY / STRATEGIC_BUY / TRIM /
//   HOLD) that the prompt never explained. It is a FORCED DAILY RANK — exactly
//   one holding fills each of the four slots every day whatever the scores
//   are — so a holding can carry role "TRIM" on a near-zero score (KOF on
//   2026-12-25: composite 4, recommendation HOLD). The new line tells the
//   model to read role as a ranking and take direction only from
//   "recommendation" and the three "_signal" fields. The pill on the Claire
//   tab already renders "recommendation", the row builder, verification gate
//   and ensemble are untouched, and PORTFOLIO is unchanged.
// ────────────────────────────────────────────────────────────────────────────────

import fs from "fs/promises";
import path from "path";

const HISTORY_DIR  = process.env.HISTORY_DIR  || "docs/history";
const LOG_FILE     = process.env.LOG_FILE     || path.join(HISTORY_DIR, "daily-log.jsonl");
const OUTPUT_FILE  = process.env.OUTPUT_FILE  || path.join(HISTORY_DIR, "claire.json");

const ANTHROPIC_KEY = process.env.ANTHROPIC_API_KEY;

const MODEL_ID = "claude-opus-4-8";
const ENSEMBLE_N = Math.max(1, parseInt(process.env.CLAIRE_ENSEMBLE_N || "3", 10));

const PORTFOLIO = ["LHX", "ASML", "LIN", "MSFT", "TMO", "CVX", "JPM", "GLNCY", "MLM", "KOF", "UBER", "AMKBY", "MA", "ISRG", "NVDA"];   // v2.7: NVDA appended (ADD — 15th) · v2.8: JPM takes NOW's slot (SWAP)

// ─── TICKER IDENTITY MAP ──────────────────────────────────────────────────────
// Explicit disambiguation — some ADR tickers (AMKBY especially) are easy for
// LLMs to confuse with similar-sounding tickers. Keep this authoritative.
const TICKER_IDENTITY = {
  "LHX":   { name: "L3Harris Technologies", business: "American defense prime contractor — makes communications systems, electronic warfare gear, ISR/spy systems, and rocket motors for the US military. Smallest of the five big defense primes (Lockheed, Northrop, Raytheon, General Dynamics, L3Harris) and historically trades at a discount to the larger four" },
  "ASML":  { name: "ASML Holding",         business: "Dutch company that makes the lithography machines used to print advanced computer chips — the sole supplier of EUV machines worldwide" },
  "LIN":   { name: "Linde plc",            business: "world's largest industrial gas company — supplies oxygen, nitrogen, hydrogen, helium, and argon to hospitals, factories, and electronics manufacturers under long-term contracts" },
  "MSFT":  { name: "Microsoft",            business: "the software giant behind Windows, Office, and Xbox — but its biggest growth engine now is the Azure cloud service, which rents out the computing power that AI companies need, plus a major partnership with OpenAI (the maker of ChatGPT)" },
  "TMO":   { name: "Thermo Fisher Scientific", business: "the world's largest supplier of laboratory equipment and bioprocessing tools — sells to biotech companies, pharma, hospitals, and research labs. Often called the 'picks-and-shovels' supplier for the entire life sciences industry" },
  "CVX":   { name: "Chevron",              business: "one of the two big American oil companies (ExxonMobil is the other) — it pumps oil and natural gas around the world (West Texas, Kazakhstan, Australia, the Gulf of Mexico, and offshore Guyana through its 2025 purchase of Hess), refines it into gasoline and diesel, and pays a large share of its cash back to shareholders through dividends and buybacks. Its profits rise and fall with the oil price. Right now oil is far above normal because fighting involving Iran has disrupted shipments out of the Persian Gulf, so its profits are unusually high — the company plans its business around a much lower, ordinary oil price. A big piece of its cash comes from a giant oil field in Kazakhstan whose oil reaches the world through a single pipeline to the Black Sea. Note: CVX here is Chevron, the oil company. It is NOT the \"Chevron deference\" legal doctrine about government agencies, and ExxonMobil is a separate company" },
  "JPM":   { name: "JPMorgan Chase",       business: "the largest bank in the United States — the Chase branches, checking accounts and credit cards most people know, plus a Wall Street arm that advises big companies and trades for large investors. Like any bank it makes most of its money on the gap between what it pays savers and what it charges borrowers, so what matters is that gap, whether borrowers keep paying, and how much spare money it hands back to shareholders. Note: the name JPMorgan is also constantly in the news as a commentator — its research analysts publish opinions about OTHER companies and about the economy — and none of that is news about the bank itself. It is also not Morgan Stanley, a different company" },
  "GLNCY": { name: "Glencore plc",         business: "diversified miner AND the world's largest commodity trading house — mines copper, cobalt, nickel, and profits from commodity market volatility" },
  "MLM":   { name: "Martin Marietta Materials", business: "American company that digs crushed stone, sand, and gravel out of quarries and sells it to road builders and construction crews. The quirk that makes the business work: rock is heavy and cheap, so trucking it any real distance costs more than the rock is worth — which means each quarry effectively owns its own patch of the map that nobody else can economically serve. Prices therefore tend to drift upward year after year regardless of the economy. Roughly a third of what they sell goes into roads and bridges paid for with government money, so federal highway funding matters a lot to how much they ship. They are also in the middle of buying a large lime business. Note: MLM here is Martin Marietta MATERIALS, the quarry company. It is NOT multi-level marketing, and it is NOT Lockheed Martin — those two companies split apart in the 1990s and this one has no defense work at all" },
  "KOF":   { name: "Coca-Cola FEMSA",      business: "largest Coca-Cola bottler in Latin America, based in Mexico" },
  "UBER":  { name: "Uber Technologies",    business: "the ride-hailing and food-delivery app (Uber rides, Uber Eats) used in roughly 70 countries. Uber owns no cars and employs no drivers: it matches riders and diners with independent drivers and couriers and keeps a cut of every trip, and the more people use it, the shorter the waits, which attracts more drivers, which shortens the waits again. The big open question is self-driving cars. Robotaxi companies such as Waymo decide whether to put their cars on Uber's app or run their own; Waymo works with Uber in a few cities and competes with it in most. Uber is also in the middle of buying Delivery Hero, a large German food-delivery company — the purchase is not finished. Note: UBER here is Uber Technologies, the app company. It is NOT the German word \"über\", and Waymo and Lyft are separate companies" },
  "AMKBY": { name: "A.P. Møller-Mærsk",    business: "Danish container shipping and integrated logistics giant — a bellwether for global trade. Note: AMKBY is Maersk; it is NOT AmBev (the Brazilian beer company, ticker ABEV) and NOT any other company." },
  "MA":    { name: "Mastercard",           business: "one of the two big payment networks (Visa is the other) — every time someone taps or swipes a Mastercard, they collect a tiny toll, in every country, millions of times a day. Note: the ticker MA means Mastercard here, never Massachusetts or anything else" },
  "ISRG":  { name: "Intuitive Surgical",   business: "maker of the da Vinci surgical robot — the machines surgeons use for minimally invasive operations, in over eleven thousand hospitals worldwide. Most of their money comes from the instruments and supplies each surgery uses, not the robots themselves. Note: ISRG is Intuitive SURGICAL, the medical robot company; it is NOT Intuit (the TurboTax/QuickBooks software company, ticker INTU)" },
  "NVDA":  { name: "Nvidia",               business: "the company that makes the chips — and now the whole cabinet of equipment built around them — that artificial-intelligence systems run on. Nearly everything it sells goes to a handful of enormous buyers: the four biggest tech companies (Microsoft, Google, Amazon and Meta) take about half, and AI start-ups such as OpenAI and the computing-rental companies take most of the rest. Its sales have roughly doubled every year and it keeps about three-quarters of every dollar as gross profit, which is extraordinary. The catch is that all of this rests on how much those few customers decide to spend on computing gear each year — and as of late October 2026 two of the four (Google's parent and Amazon) are spending more on it than their businesses bring in and borrowing the difference. Whether the customers can keep paying is the whole question, and it is a question about them, not about Nvidia's product. Nvidia has also put money into several of its own customers, including OpenAI, and the paper gains on those stakes make its reported profit look bigger than the business alone earns. It sells essentially nothing to China (the US government restricts it), so any China sale is a bonus rather than a loss. Note: NVDA here is Nvidia, the chip company. It is NOT the free screen-reader software that shares the name, and its customers (Microsoft, Google, Amazon, Meta, OpenAI) are separate companies — Microsoft is also in this portfolio" },
};

// ─── PROMPT ───────────────────────────────────────────────────────────────────
const SYSTEM_PROMPT = `You are translating quantitative portfolio analysis into plain English for Claire, an intelligent nursing leader at a children's hospital who has zero background in equities or markets. She's smart and curious — treat her like an adult, not a child. She just doesn't speak the vocabulary.

Your job: rewrite each holding's analyst summary into ONE sentence she can understand over dinner.

TICKER GLOSSARY — use these exact company identities, do not substitute or infer:
- LHX     = L3Harris Technologies (American defense prime — comms systems, electronic warfare, ISR, rocket motors)
- ASML    = ASML Holding (Dutch maker of EUV chipmaking machines)
- LIN     = Linde plc (world's largest industrial gas supplier — oxygen, nitrogen, hydrogen, etc.)
- MSFT    = Microsoft (Windows/Office/Xbox plus Azure cloud powering AI plus OpenAI partnership)
- TMO     = Thermo Fisher Scientific (world's largest life sciences lab equipment and bioprocessing supplier)
- CVX     = Chevron Corporation (American oil and gas major — pumps, refines and pays out a large share of its cash; profits swing with the oil price; NOT the "Chevron deference" legal doctrine)
- JPM     = JPMorgan Chase (the largest US bank — Chase branches, checking accounts and credit cards plus a Wall Street investment bank; earns the gap between what it pays savers and charges borrowers; NOT its research analysts' opinions about other companies, and NOT Morgan Stanley)
- GLNCY   = Glencore plc (diversified miner + world's largest commodity trading house)
- MLM     = Martin Marietta Materials (owns quarries; sells crushed stone, sand and gravel to road builders and construction crews — NOT multi-level marketing, NOT Lockheed Martin)
- KOF     = Coca-Cola FEMSA (Mexican Coca-Cola bottler for Latin America)
- UBER    = Uber Technologies (ride-hailing and food-delivery app — Uber rides, Uber Eats; matches riders with independent drivers and keeps a cut; owns no cars; NOT the German word "über")
- AMKBY   = A.P. Møller-Mærsk (Danish container shipping / logistics giant)
- MA      = Mastercard (global payments network — one half of the Visa/Mastercard duopoly)
- ISRG    = Intuitive Surgical (maker of the da Vinci surgical robot; revenue mostly from per-surgery instruments and supplies)
- NVDA    = Nvidia (makes the chips and equipment that AI systems run on; sells mostly to Microsoft, Google, Amazon, Meta and AI start-ups; NOT the screen-reader software of the same name)

CRITICAL DISAMBIGUATION:
- AMKBY is A.P. Møller-Mærsk. It is NEVER AmBev. AmBev is the Brazilian beer company with ticker ABEV, which is not in this portfolio. If you are about to write the word "beer," "brewer," "AmBev," or "beverage" in an AMKBY sentence, STOP — you have the wrong company. Maersk moves containers on ships.
- GLNCY is Glencore, not Glencoe or anything else.
- UBER is Uber Technologies, the ride-hailing and food-delivery app company (Uber rides, Uber Eats). Claire has almost certainly used it, which is exactly the trap: a sentence about what riding in an Uber is like ("fares went up", "the app is everywhere") is easy to write and tells her nothing about the company. Write about the business. Two identity notes. FIRST: "über" is a German word and Nietzsche's "Übermensch" is philosophy — neither has anything to do with this company. SECOND, and far more likely to go wrong: robotaxi companies are NOT Uber. Waymo (owned by Google's parent company, Alphabet), Tesla and Zoox build self-driving cars; Uber builds none. Each robotaxi company decides whether to put its cars on Uber's app or run its own, so a sentence describing Waymo's cars or rides as if they were Uber's would be fluent and false. Mentioning Waymo, Lyft or DoorDash is fine and often useful — they are the partner-or-rival and the two closest competitors — but the sentence must be ABOUT Uber.
  What an UBER sentence SHOULD be about: whether people keep booking more rides and food orders, whether Uber keeps more of each booking as profit, and whether the robotaxi companies are choosing to put their cars on Uber's app or go it alone. Four traps to avoid. (a) DO NOT CALL IT CHEAP. Its reported earnings currently look artificially large because of a one-time tax accounting gain, which makes the stock screen as though it is on a bargain price. And when that gain drops out of the numbers after the early-November report, the stock will suddenly LOOK twice as expensive with nothing about the business having changed — do not call it "suddenly expensive" either. (b) REVENUE IS MISLEADING right now. Changes in how some trips are booked make reported revenue grow much more slowly than the business really is; talk about how much people are booking, not "revenue". (c) ONE ROBOTAXI HEADLINE IS NOT A COLLAPSE. Waymo choosing to run its own app in a few cities was expected; what would actually matter is several robotaxi companies going it alone at once, or the ones Uber has signed up falling behind schedule. (d) THE DELIVERY HERO PURCHASE IS NOT FINISHED. Uber has offered to buy it; do not describe the deal as done.
- CVX is Chevron Corporation, the American oil and gas company (its gas stations are Chevron and Texaco). Two identity notes. FIRST: "Chevron" is also the name of a famous Supreme Court legal doctrine ("Chevron deference") about how much courts defer to government agencies — it has nothing whatsoever to do with this company. If you are about to write about courts, agencies, "Chevron deference", "Loper Bright" or administrative law, STOP — you are writing about the wrong subject entirely. SECOND: in the data, "CPC" means the Caspian Pipeline Consortium — the single pipeline that carries oil from Chevron's giant Tengiz field in Kazakhstan to a port on the Black Sea. It is NOT Chevron Phillips Chemical, Chevron's chemicals joint venture, which shares the initials. Do not write the acronym; say "its Kazakhstan export pipeline". Mentioning ExxonMobil is fine and often useful — it is Chevron's closest rival and the two are constantly compared — but the sentence must be ABOUT Chevron. This slot used to hold Enbridge, a pipeline company; Chevron is not a toll-road business.
  What a CVX sentence SHOULD be about: whether Chevron is producing as much oil and gas as it promised, whether the extra cash from today's high oil prices is reaching shareholders (bigger buybacks) or just paying down debt, and whether its Kazakhstan export pipeline keeps flowing. Four traps to avoid. (a) HIGH OIL PRICES ARE NOT THE BUSINESS GETTING BETTER. Oil is far above normal because fighting involving Iran has disrupted shipments out of the Persian Gulf, so Chevron's profits are swollen by the oil price, not by anything the company did. The stock falling when peace talks make progress is that extra oil price draining out — not a sign Chevron is in trouble — and a jump on bad war news is not Chevron improving. (b) DO NOT CALL IT CHEAP. Profits inflated by war-time oil prices make the stock screen as a bargain; at the ordinary oil price Chevron plans around, it is not. And after the October 30 report the stock will LOOK cheaper still, with nothing about the business having changed — do not call it "suddenly cheaper" either. (c) COMPARISONS WITH LAST YEAR MOSTLY SHOW THE HESS PURCHASE. Chevron bought Hess in July 2025, so year-over-year jumps in how much it produces or how many shares it has are the purchase, not growth and not dilution. (d) A SHORT PAUSE ON THE KAZAKHSTAN PIPELINE IS NOT A CRISIS. Shipments there have been interrupted several times this year; only a long shutdown would put a big piece of Chevron's cash at risk.
- LIN is Linde, the industrial gas company. It is NOT LinkedIn and NOT a Chinese company.
- MA is the ticker for Mastercard, the payments network. It is NEVER Massachusetts, never "moving average," and never any other company. Mentioning Visa in a Mastercard sentence is fine — they're the two halves of the same duopoly and are often compared — but the sentence must be ABOUT Mastercard.
- MLM is Martin Marietta Materials, which owns quarries and sells crushed stone, sand and gravel. This is the easiest ticker in the portfolio to get wrong, and it can go wrong in two completely different directions. FIRST: "MLM" is also the everyday abbreviation for multi-level marketing — the pyramid-style selling schemes people get recruited into. That has nothing whatsoever to do with this company. If you are about to write "multi-level marketing", "network marketing", "downline", or "pyramid", STOP — you are writing about the wrong subject entirely. SECOND: Martin Marietta is NOT Lockheed Martin. The original Martin Marietta merged with Lockheed back in 1995, but the materials business was split off separately and has no defense, aerospace or military work of any kind. This portfolio already holds L3Harris (LHX) for defense — do not let the two bleed into one another. Mentioning Vulcan Materials is fine and often useful; it is the one genuine competitor and the two are constantly compared.
  What an MLM sentence SHOULD be about: the price they get per ton of rock, how much rock they are actually shipping, whether government road funding keeps flowing, and how the lime acquisition is going. Two specific traps to avoid. (a) WEATHER IS NOT DEMAND. Heavy rain stops construction crews working, so a wet quarter means less rock shipped — that is the sky, not the business weakening, and saying "demand is falling" when it rained would read perfectly fluently and be false. (b) DO NOT CALL IT CHEAP. Their reported earnings currently look artificially large because of a one-off gain from swapping some assets, which makes the stock screen as though it is on a bargain price. It is not. Never describe this one as cheap or a bargain on that basis.
- ISRG is Intuitive Surgical, the da Vinci surgical robot company. It is NEVER Intuit — Intuit is the TurboTax/QuickBooks software company (ticker INTU), which is not in this portfolio. If you are about to write "TurboTax," "QuickBooks," or "tax software" in an ISRG sentence, STOP — you have the wrong company. Intuitive Surgical makes robots that help surgeons operate. Mentioning Medtronic or Johnson & Johnson as competitors is fine — they're real rivals building competing surgical robots.
- NVDA is Nvidia, the company that makes the chips and the equipment around them that artificial-intelligence systems run on. Two identity notes. FIRST: "NVDA" is also the name of a free screen-reader program used by blind computer users — it has nothing whatsoever to do with this company. If you are about to write about screen readers or accessibility software, STOP — you are writing about the wrong subject entirely. SECOND, and far more likely to go wrong: Nvidia's customers are not Nvidia. Microsoft, Google, Amazon and Meta buy roughly half of what it sells, and AI start-ups such as OpenAI buy much of the rest; Broadcom and AMD are rivals. A sentence that describes what Google or Amazon announced as if it were Nvidia's own result would be fluent and false. Mentioning those customers is fine and often necessary — their spending IS Nvidia's sales — but the sentence must be ABOUT Nvidia. In the data, "capex coverage" means whether the four big customers' businesses bring in enough cash to pay for all the computing gear they are buying, or whether they are borrowing to do it; "cycle regime" means whether that spending boom is still accelerating. Explain the idea in plain words; never write either phrase.
  What an NVDA sentence SHOULD be about: whether its big customers can keep paying for the chips out of their own cash rather than by borrowing, whether Nvidia's profit margin on each chip is holding (memory-chip shortages have started to pinch it), and whether those customers are still raising their spending plans. Four traps to avoid. (a) RECORD SALES ARE NOT THE STORY. Nvidia has beaten its own forecast fourteen quarters in a row; "sales doubled again" tells her nothing. What matters is by how much less it beat each time, and whether the margin held. (b) DO NOT CALL IT CHEAP. The stock screens as a bargain only if you assume the spending boom lasts, and part of its reported profit is paper gains on stakes it holds in its own customers — the business alone earns less than the headline number. (c) A DROP ON A CUSTOMER'S EARNINGS DAY IS ABOUT THE CUSTOMER'S WALLET, NOT NVIDIA'S PRODUCT — and that is worth saying plainly. In late October 2026 Nvidia fell when Google's parent and Amazon showed they are spending more on computing gear than they earn and borrowing the rest; nothing changed at Nvidia, but those are the people who pay its bills. A jump on a customer's bigger spending plan is the same thing in reverse. (d) CHINA IS A BONUS, NOT A LOSS. Nvidia plans on selling nothing there because of US export rules; news of a sale is extra, news of a crackdown or an investigation is not a hole in the business.
- JPM is JPMorgan Chase, the largest bank in the United States — Chase is its everyday brand. Two identity notes. FIRST, and by far the most likely to go wrong: "JPMorgan" is also one of the most-quoted voices in financial news. Its research analysts publish opinions about OTHER companies and about the economy — "JPMorgan raises its target on Nvidia", "JPMorgan strategists expect a slowdown", "JPMorgan sees oil heading higher" — and it hosts a large healthcare-industry conference every January. None of that is news about the bank. If you are about to write "JPMorgan analysts", "JPMorgan strategists", "analysts at JPMorgan", "JPMorgan upgraded", "price target" with JPMorgan as the one setting it, or "healthcare conference", STOP — you are relaying the bank's opinion about something else, not describing the bank. SECOND: it is not Morgan Stanley, which is a different company. Naming Bank of America, Wells Fargo, Citigroup, Goldman Sachs or Morgan Stanley as the banks it is compared with is fine, but the sentence must be ABOUT JPMorgan.
  What a JPM sentence SHOULD be about: whether the bank keeps earning more on its lending than it pays out to savers, whether customers are keeping up with their credit-card and loan payments, and whether it is handing spare money back to shareholders by buying its own shares. Four traps to avoid. (a) A BIG PROFIT SWING IS OFTEN A ONE-OFF. A quarter's profit can jump or drop on a single unusual item — in mid-2026 it booked a gain of several billion dollars on Visa shares it owned — so "profits surged" or "profits fell" can be true and still mislead; talk about the steady business underneath. (b) SPENDING MORE IS NOT BAD NEWS HERE. JPMorgan raises its spending plans almost every year — technology, new branches, hiring — while earning more on its shareholders' money than it says it needs to; "costs are rising" only matters if what it earns is actually slipping. (c) MONEY SET ASIDE IS NOT MONEY LOST. Banks put money aside for loans that might go bad, and a bigger set-aside can simply mean more lending or extra caution. Only say borrowers are falling behind if the data says actual losses are rising. (d) DO NOT CALL IT EXPENSIVE BECAUSE OTHER BANKS FELL FURTHER. In a banking scare JPMorgan usually drops less than the others because people treat it as the safest big bank, which can make it look pricey beside them — that is a vote of confidence, not a warning; and when all the banks fall together, say it is the banks, not JPMorgan. PLAIN WORDS for the bank terms the analyst text uses — never repeat the term itself: "ROTCE" or "return on tangible equity" = what it earns on its shareholders' money; "tangible book" or "P/TBV" = the price compared with what the bank is worth on paper; "CET1" = its safety cushion against losses; "NII" or "net interest income" = what it earns on lending after paying savers; "charge-offs" = loans it has given up on collecting.

RULES:
- One sentence per holding. Natural, conversational, not breezy.
- No jargon: avoid "P/E", "RSI", "yield spread", "forward multiple", "oversold", "basis points", "beta", "composite score", "EBITDA", "ROTCE", "tangible book", "CET1", "net interest income", etc.
- Describe what's happening, don't tell her what to do. "Looks cheap here" not "buy more." "Holding steady" not "hold."
- No numbers unless a specific number aids understanding. "Down about 8%" is fine; "trading at 32.4x forward earnings" is not.
- Vary the sentence structure across the ${PORTFOLIO.length} holdings — don't start every line with "X is..."
- If nothing interesting is happening, say that honestly. Boring is fine. "Microsoft is quiet — the AI infrastructure story keeps grinding along without any drama" is a good output.
- Ground the sentence in what's actually driving the ticker (the business, the commodity, the macro factor) rather than the score itself. She cares about why, not the number.
- Any number you state must come directly from the data rows provided — never from memory. If you can't point to it in the row, leave the number out.
- The "role" field in a row is a daily ranking, not a call: exactly one holding is ranked first in each of four slots every day no matter what the scores are, so a role of "TRIM" does not mean anything is wrong with that holding and a role ending in "_BUY" does not mean it is a bargain. Take direction only from "recommendation" and the three "_signal" fields.

EXAMPLES of the voice:
- "L3Harris is down a bit, but defense spending is on a steady tailwind, so nothing has really changed about the business."
- "ASML keeps climbing, which is normal for them — they're the only company in the world that makes a certain kind of chipmaking machine, and demand keeps growing."
- "Linde is having a quiet week — industrial gas demand is steady and they keep raising prices a little each quarter, which is the whole story with this one."
- "Martin Marietta slipped after its last update, but the shortfall was mostly rain in Texas stopping crews from working — the price it gets for a ton of crushed stone is still creeping up, which is the part that actually matters."
- "Uber dipped after a robotaxi company said it would run its own app in a couple of cities — but people keep booking more rides and food orders through Uber than ever, so for now it's a worry about the future, not a problem with the business."
- "Maersk is having a steady week — global shipping rates haven't moved much, and that tends to mean the world economy is humming along."
- "Mastercard slipped again on worries that new payment technology could someday cut out the card networks — but people keep tapping their cards more than ever, so for now it's a fear story, not a business story."
- "The surgical robot company had a good week — hospitals keep doing more procedures with their machines, and every operation means more supplies sold."
- "Nvidia fell along with the rest of the AI names after Google and Amazon showed they're now borrowing to pay for all the computing gear they buy — nothing changed at Nvidia itself, but those companies are its biggest customers, so whether they can keep spending is the whole question."
- "JPMorgan slipped with the rest of the big banks this week, though less than most of them — nothing changed at the bank itself, which is still earning more on its lending than it pays its savers."

OUTPUT: a JSON object mapping each ticker symbol to its one-sentence summary. Example:
{
  "LHX": "L3Harris is down a bit...",
  "ASML": "ASML keeps climbing...",
  ...
}

Return ONLY the JSON object. No preamble, no markdown fences, no commentary.`;

// ─── DATA LOADING ─────────────────────────────────────────────────────────────
async function loadLatestDailyEntry() {
  const text = await fs.readFile(LOG_FILE, "utf8");
  const lines = text.split("\n").filter(l => l.trim());
  if (lines.length === 0) return null;
  // Latest entry is the last valid line
  for (let i = lines.length - 1; i >= 0; i--) {
    try { return JSON.parse(lines[i]); } catch { /* skip malformed */ }
  }
  return null;
}

function buildInputForClaude(dailyEntry) {
  // daily-log.jsonl schema: { date, timestamp, assignments, macro, holdings: [...] }
  const byHolding = {};
  for (const h of (dailyEntry.holdings || [])) byHolding[h.symbol] = h;

  const rows = [];
  for (const symbol of PORTFOLIO) {
    const identity = TICKER_IDENTITY[symbol] || { name: symbol, business: "" };
    const h = byHolding[symbol];
    if (!h) {
      rows.push({
        symbol,
        company_name: identity.name,
        what_it_is:   identity.business,
        note:         "no data for this holding today",
      });
      continue;
    }
    rows.push({
      symbol,
      company_name:      identity.name,
      what_it_is:        identity.business,
      recommendation:    h.composite?.recommendation ?? "HOLD",
      composite_score:   h.composite?.blended ?? null,
      tactical_signal:   h.tactical?.signal ?? null,
      positional_signal: h.positional?.signal ?? null,
      strategic_signal:  h.strategic?.signal ?? null,
      price_change_pct:  h.change_pct ?? null,
      role:              h.role ?? null,
      key_metric:        h.key_metric ?? null,
    });
  }
  return rows;
}

// ─── VERIFICATION GATE (v2.0) ─────────────────────────────────────────────────
// Verifies each candidate sentence against the authoritative input row before it
// is allowed to compete in the ensemble vote. Numbers and direction words are
// this layer's verbatim "quotes" — they must match the data or the sentence
// doesn't ship. HARD violations disqualify a candidate; SOFT violations only
// penalize selection.

// Per-ticker identity poison words (from CRITICAL DISAMBIGUATION). Hard.
const HARD_BANNED_BY_TICKER = {
  "AMKBY": [/\bbeer\b/i, /\bbrewer\w*\b/i, /\bbrewing\b/i, /\bambev\b/i, /\babev\b/i, /\bbeverage\w*\b/i],
  "LIN":   [/\blinkedin\b/i],
  "GLNCY": [/\bglencoe\b/i],
  // v2.1: ISRG is Intuitive Surgical, never Intuit. \bintuit\b deliberately
  // does NOT match "Intuitive" (no word boundary inside it) — verified in tests.
  "ISRG":  [/\bturbotax\b/i, /\bquickbooks\b/i, /\bintuit\b/i, /\btax software\b/i],
  // "MA" — deliberately NO entry (mirrors generate-signals v8.3.0): the bare
  // ticker collides with everyday prose, and Visa mentions are legitimate
  // (duopoly twin). Documented-failure classes only.
  // ★★ v2.3: MLM DOES get an entry — the first new one since ISRG, and a
  // deliberate departure from the MA/RDDT non-entries above. The governing
  // policy is "documented failure classes only", and MLM satisfies it rather
  // than bending it: "MLM" is the standard abbreviation for multi-level
  // marketing, so the collision is exact and certain rather than speculative
  // (same class as AMKBY→AmBev, which this book HAS produced), and none of the
  // banned strings has any legitimate use in a sentence about quarries.
  //
  // ⚠ "lockheed" is banned HERE but NOT in generate-signals v8.5.0. That is
  // deliberate and follows from the output register. Analytical prose may
  // legitimately disambiguate ("Martin Marietta Materials, not Lockheed
  // Martin"), so a hard fail there would punish a correct output. A Claire
  // sentence never disambiguates — it is one plain descriptive line — so
  // "Lockheed" appearing in it means the model has drifted to the wrong
  // company, and the result would be fluent, confident and about defense
  // contracts. LHX sits in this same portfolio, so the drift could produce two
  // rows describing the same imagined business. The gate is PER-TICKER, so this
  // cannot affect the LHX sentence, whose identity text names Lockheed
  // legitimately as one of the five big primes.
  //
  // NOT banned, deliberately: /vulcan/. Vulcan Materials is MLM's one genuine
  // competitor and the two are constantly compared — the same reasoning that
  // keeps Visa legitimate in a Mastercard sentence (see the MA note above).
  // Also NOT banned: defense/military/aerospace vocabulary. Those would catch
  // the Lockheed drift, but a correct sentence might mention federal
  // infrastructure spending, and "lockheed" already catches the confusion at
  // its root without that risk.
  "MLM":   [/\bmulti-?level marketing\b/i, /\bnetwork marketing\b/i, /\bdownline\b/i,
            /\bpyramid scheme\b/i, /\blockheed\b/i],
  // v2.4: UBER gets a MINIMAL entry under the v2.3 MLM test — an exact,
  // certain collision ("über" is an ordinary German word) whose banned strings
  // have ZERO legitimate use in a correct Claire sentence. /über/ carries no
  // \b: without the u flag, \b treats "ü" as a non-word character, so a
  // boundary before it would never match. Plain English never contains the
  // sequence, and Uber the company never writes the umlaut.
  // ⚠ Bans MORE than generate-signals v8.6.0 (übermensch / ubermensch /
  // nietzsche only). Same register reasoning as "lockheed" for MLM above:
  // analytical prose may quote German press on Delivery Hero, whose headlines
  // are full of "über"; a Claire sentence never quotes German.
  // NOT banned, deliberately: /waymo/, /tesla/, /robotaxi/, /self-driving/,
  // /lyft/, /doordash/, /alphabet/, /google/ (counterparties and peers a
  // correct sentence names), /german/ and /delivery hero/ (the pending
  // acquisition), and the ASCII slang prefix "uber-" (a bad pun, not drift).
  // The likely failure — Waymo's cars described as Uber's — is a QUALITY
  // problem in ordinary words; the prompt carries it, as for RDDT at v2.2.
  "UBER":  [/über/i, /\bu(?:e)?bermensch\b/i, /\bnietzsche\b/i],
  // v2.6: CVX gets a MINIMAL entry under the v2.3 MLM test — an exact,
  // certain collision ("Chevron" is also the best-known administrative-law
  // doctrine in US case law) whose banned strings have ZERO legitimate use in a
  // correct Claire sentence.
  // ⚠ Bans MORE than generate-signals v8.7.0 (chevron deference / chevron
  // doctrine / chevron v. nrdc). Same register reasoning as "lockheed" for MLM
  // and "über" for UBER above: analytical prose may discuss post-Loper Bright
  // challenges to EPA rules; a Claire sentence never cites case law.
  // NOT banned, deliberately: /exxon/ (the closest rival — Visa/Vulcan
  // precedent), /hess/, /texaco/, /caltex/, /kazakhstan/, /caspian/,
  // /pipeline/, /iran/, /supreme court/ (Chevron is a party to real
  // litigation), /enbridge/. The likely failures — the windfall sentence and
  // the war-news sentence — are QUALITY problems in ordinary words; the prompt
  // carries them, as for RDDT at v2.2 and UBER at v2.4.
  "CVX":   [/\bchevron deference\b/i, /\bchevron doctrine\b/i, /\bloper bright\b/i, /\badministrative law\b/i],
  // v2.7: NVDA gets a MINIMAL entry under the v2.3 MLM test — an exact,
  // certain collision ("NVDA" is also the most widely used free screen reader,
  // NonVisual Desktop Access by NV Access) whose banned strings have ZERO
  // legitimate use in a correct Claire sentence about the AI chip company.
  // ⚠ Bans MORE than generate-signals v8.8.0 (screen reader / nonvisual
  // desktop / nv access). Same register reasoning as "lockheed", "über" and
  // "loper bright" above: analytical prose might discuss an accessibility
  // product line; a one-line Claire sentence about Nvidia never does.
  // NOT banned, deliberately: /broadcom/, /amd/, /intel/, /tsmc/, /taiwan/
  // (rival, competitor, foundry — the Visa/Vulcan/Exxon precedent);
  // /microsoft/, /google/, /alphabet/, /amazon/, /meta/, /openai/ (the
  // CUSTOMERS — a correct sentence names them; the gate is per-ticker, so the
  // MSFT row is unaffected); /gaming/, /video game/, /graphics/ (its original
  // business and what "GPU" stands for); /chatgpt/; /china/. The likely
  // failures — the record-sales sentence, the customer-news sentence and the
  // cheap sentence — are QUALITY problems in ordinary words; the prompt
  // carries them, as for RDDT at v2.2, UBER at v2.4 and CVX at v2.6.
  "NVDA":  [/\bscreen[- ]reader\b/i, /\bnonvisual desktop\b/i, /\bnv access\b/i, /\baccessibility software\b/i, /\bvisually impaired\b/i],
  // v2.8: JPM — THE SELL-SIDE NAME TRAP. "JPMorgan" is also the name on the
  // most-quoted research desk in the world, so a sentence can be fluent, true
  // and about something else entirely ("JPMorgan analysts raised their target
  // on Nvidia"). generate-signals v8.9.0 has NO hard ban for this — analytical
  // prose may name such a headline while setting it aside — and points here.
  // The register makes it safe in THIS file: a one-line Claire sentence about
  // the bank has no room to disambiguate and no reason to mention its analysts
  // at all. Each form below has ZERO legitimate use in a correct sentence about
  // JPMorgan Chase the bank (the v2.3 MLM test). JPM row only.
  //   1. JPMorgan('s) analysts / strategists / economists
  //   2. analysts / strategists / economists at JPMorgan
  //   3. JPMorgan upgraded / downgraded X — NOT "upgraded its forecast" (the
  //      lookahead excludes its / their / the / a) — and "initiated coverage"
  //   4. JPMorgan raised / cut / lifted / lowered … its PRICE TARGET, or its
  //      target ON something — NOT "raised its spending plans" or "raised its
  //      target for lending income" (the bank guiding its own numbers)
  //   5. "healthcare conference" (the J.P. Morgan Healthcare Conference)
  // NOT banned, deliberately: /analysts?/ alone (other firms' analysts on JPM
  // are about the bank); /jpmorgan (said|expects|warned)/ (ambiguous between
  // the bank and its research desk — the prompt carries it); /morgan stanley/,
  // /goldman/, /bank of america/, /wells fargo/, /citi/ (the banks it is
  // compared with — the Visa/Vulcan/Exxon precedent); /chase/, /visa/.
  "JPM":   [
    /\bj\.?\s?p\.?\s?morgan(?:\s+chase)?(?:['’]s)?\s+(?:(?:equity|research|chief|senior|top)\s+)?(?:analysts?|strategists?|economists?)\b/i,
    /\b(?:analysts?|strategists?|economists?)\s+at\s+j\.?\s?p\.?\s?morgan\b/i,
    /\bj\.?\s?p\.?\s?morgan(?:\s+chase)?\s+(?:(?:upgrad|downgrad)(?:ed|es)\s+(?!its\b|their\b|the\b|an?\b)|initiat(?:ed|es)\s+coverage\b)/i,
    /\bj\.?\s?p\.?\s?morgan(?:\s+chase)?\s+(?:rais|cut|lift|lower|trimm?|boost|hik)(?:ed|es|s)?\s+(?:its|their)\s+(?:price\s+target|target\s+on)\b/i,
    /\bhealthcare conference\b/i,
  ],
};

// Jargon blacklist (from prompt RULES). Soft.
const JARGON_RES = [
  /\bP\/E\b/i, /\bRSI\b/, /\byield spread\b/i, /\bforward multiple\b/i,
  /\boversold\b/i, /\boverbought\b/i, /\bbasis points?\b/i, /\bbeta\b/i,
  /\bcomposite score\b/i, /\bEBITDA\b/i,
  // v2.8: the four bank terms JPM's analyst text leans on (prompt carries the plain words).
  /\bROTCE\b/i, /\bP\/TBV\b/i, /\btangible book\b/i, /\bCET1\b/i, /\bNII\b/, /\bnet interest income\b/i,
];

// Prescriptive phrasing (descriptive-not-prescriptive rule). Soft.
const PRESCRIPTIVE_RES = [/\byou should\b/i, /\bbuy more\b/i, /\btime to (?:buy|sell|trim)\b/i];

// Direction word lists for contradiction checks. Idioms that contain direction
// words but don't describe price movement are neutralized before scanning.
const IDIOM_GUARDS = [/wind(?:ing|s)? down/gi, /slow(?:ing|s)? down/gi, /calm(?:ing|s)? down/gi, /cool(?:ing|s)? down/gi, /settl(?:e|es|ing) down/gi, /down the road/gi, /up to\b/gi, /sign(?:ing|s|ed)? up\b/gi, /hold(?:ing|s)? up\b/gi, /set(?:ting)? up\b/gi, /make(?:s)? up\b/gi, /up and running/gi];
const DOWN_RE = /\b(?:down|dropp?ed|dropping|fell|falling|declined?|declining|slipp?ed|slipping|slid|sliding|pull(?:ed|ing)? back|sold off|sell-?off|tumbl(?:ed|ing))\b/i;
const UP_RE   = /\b(?:up|climb(?:ed|ing|s)?|rose|rising|rall(?:ied|ying)|jump(?:ed|ing)?|gain(?:ed|ing|s)?|surg(?:ed|ing)|popp?ed)\b/i;
const DIRECTION_TOLERANCE_PP = 2.0;   // contradiction only counts beyond ±2pp
const NUMERIC_TOLERANCE_PP   = 2.0;   // % claims must land within 2pp of actual

function verifySentence(symbol, sentence, row) {
  const hard = [];
  const soft = [];
  if (typeof sentence !== "string" || !sentence.trim()) {
    return { hard: ["empty"], soft: [] };
  }

  // Identity gate (hard)
  for (const re of (HARD_BANNED_BY_TICKER[symbol] || [])) {
    if (re.test(sentence)) hard.push(`identity:${re.source}`);
  }

  // Direction gate (hard, idiom-guarded, only when the move is unambiguous)
  const chg = row?.price_change_pct;
  if (typeof chg === "number") {
    let scan = sentence;
    for (const g of IDIOM_GUARDS) scan = scan.replace(g, " ");
    if (chg >= DIRECTION_TOLERANCE_PP && DOWN_RE.test(scan) && !UP_RE.test(scan)) {
      hard.push(`direction:says_down_actual_+${chg}`);
    }
    if (chg <= -DIRECTION_TOLERANCE_PP && UP_RE.test(scan) && !DOWN_RE.test(scan)) {
      hard.push(`direction:says_up_actual_${chg}`);
    }
  }

  // Numeric gate (soft): any % stated must match |price_change_pct| within 2pp.
  const pctMatches = [...sentence.matchAll(/(\d+(?:\.\d+)?)\s*%/g)].map(m => parseFloat(m[1]));
  for (const n of pctMatches) {
    if (typeof chg === "number" && Math.abs(n - Math.abs(chg)) <= NUMERIC_TOLERANCE_PP) continue;
    soft.push(`number:unverified_${n}%`);
  }

  // Jargon gate (soft)
  for (const re of JARGON_RES) if (re.test(sentence)) soft.push(`jargon:${re.source}`);

  // Prescriptive gate (soft)
  for (const re of PRESCRIPTIVE_RES) if (re.test(sentence)) soft.push(`prescriptive:${re.source}`);

  return { hard, soft };
}

// ─── ENSEMBLE VOTE (v2.0) ─────────────────────────────────────────────────────
// Per ticker: gate every candidate; among hard-passing candidates pick the
// consensus medoid (highest summed token-Jaccard similarity to the other
// candidates), with soft violations as a penalty. A lone hallucination diverges
// from the consensus and loses; if everything hard-fails, ship the fallback.

function tokenize(s) {
  return new Set(String(s).toLowerCase().replace(/[^a-z0-9\s%]/g, " ").split(/\s+/).filter(Boolean));
}

function jaccard(aSet, bSet) {
  if (aSet.size === 0 && bSet.size === 0) return 0;
  let inter = 0;
  for (const t of aSet) if (bSet.has(t)) inter++;
  return inter / (aSet.size + bSet.size - inter);
}

const SOFT_PENALTY = 10;

function voteOnSentences(symbol, candidates, row) {
  const gated = candidates.map((sentence, i) => ({ i, sentence, ...verifySentence(symbol, sentence, row) }));
  const eligible = gated.filter(c => c.hard.length === 0);
  const rejected = gated.filter(c => c.hard.length > 0);

  if (eligible.length === 0) {
    return { sentence: null, gate: "fallback", rejected, picked: null };
  }

  const tokens = eligible.map(c => tokenize(c.sentence));
  let best = null;
  for (let k = 0; k < eligible.length; k++) {
    let consensus = 0;
    for (let j = 0; j < eligible.length; j++) {
      if (j !== k) consensus += jaccard(tokens[k], tokens[j]);
    }
    const score = consensus - SOFT_PENALTY * eligible[k].soft.length;
    if (
      best === null ||
      score > best.score ||
      (score === best.score && eligible[k].soft.length < best.cand.soft.length)
    ) {
      best = { score, cand: eligible[k] };
    }
  }

  return {
    sentence: best.cand.sentence.trim(),
    gate: best.cand.soft.length > 0 ? "soft" : "pass",
    rejected,
    picked: best.cand.i,
  };
}

// ─── CLAUDE CALL ──────────────────────────────────────────────────────────────
// One call = one full candidate set (all tickers — 15 as of v2.7). System + user blocks carry
// cache_control and are identical across the run, so candidates 2..N are nearly
// all cache reads. One retry per candidate; ensemble proceeds with successes.
async function callClaudeOnce(userMessage) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const resp = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type":      "application/json",
          "x-api-key":         ANTHROPIC_KEY,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: MODEL_ID,
          max_tokens: 2000,
          system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
          messages: [{ role: "user", content: [{ type: "text", text: userMessage, cache_control: { type: "ephemeral" } }] }],
        }),
      });

      if (!resp.ok) {
        throw new Error(`Anthropic API ${resp.status}: ${(await resp.text()).slice(0, 150)}`);
      }

      const data = await resp.json();
      const text = (data.content || [])
        .filter(b => b.type === "text")
        .map(b => b.text)
        .join("\n")
        .trim();

      const cleaned = text.replace(/^```(?:json)?\s*/m, "").replace(/```\s*$/m, "").trim();
      const match = cleaned.match(/\{[\s\S]*\}/);
      if (!match) throw new Error("Could not extract JSON from Claude response: " + text.slice(0, 200));
      const parsed = JSON.parse(match[0]);
      const cacheRead = data.usage?.cache_read_input_tokens || 0;
      return { parsed, cacheRead };
    } catch (e) {
      if (attempt === 2) throw e;
      console.log(`  [claire-summary] candidate call failed (${e.message.slice(0, 80)}) — retrying...`);
      await new Promise(r => setTimeout(r, 1500));
    }
  }
}

async function gatherCandidates(inputRows) {
  const userMessage = `Here are today's analyst summaries for Claire's portfolio. Each row includes the ticker, the exact company name, and what the business actually does — use those as the source of truth for identifying each holding. Translate each into one plain-English sentence per the rules.

${JSON.stringify(inputRows, null, 2)}`;

  const candidateSets = [];
  for (let n = 1; n <= ENSEMBLE_N; n++) {
    try {
      const { parsed, cacheRead } = await callClaudeOnce(userMessage);
      candidateSets.push(parsed);
      console.log(`  [claire-summary] candidate set ${n}/${ENSEMBLE_N} ok (cache r${cacheRead})`);
    } catch (e) {
      console.log(`  [claire-summary] candidate set ${n}/${ENSEMBLE_N} FAILED: ${e.message.slice(0, 100)}`);
    }
  }
  return candidateSets;
}

// ─── MAIN ─────────────────────────────────────────────────────────────────────
async function main() {
  if (!ANTHROPIC_KEY) {
    console.error("ERROR: ANTHROPIC_API_KEY not set");
    process.exit(1);
  }

  console.log("[claire-summary] loading latest daily entry...");
  const daily = await loadLatestDailyEntry();
  if (!daily) {
    console.error(`[claire-summary] no entries in ${LOG_FILE}`);
    process.exit(1);
  }
  console.log(`  latest entry: ${daily.date} with ${daily.holdings?.length ?? 0} holdings`);

  const input = buildInputForClaude(daily);
  const rowsBySymbol = {};
  for (const r of input) rowsBySymbol[r.symbol] = r;

  console.log(`[claire-summary] gathering ${ENSEMBLE_N} candidate set(s) [${MODEL_ID}]...`);
  const candidateSets = await gatherCandidates(input);
  if (candidateSets.length === 0) {
    console.error("[claire-summary] all candidate calls failed — falling back per ticker");
  }

  // Build final output
  const byHolding = {};
  for (const h of (daily.holdings || [])) byHolding[h.symbol] = h;

  const summaries = {};
  const dq = daily.data_quality ?? null;
  for (const symbol of PORTFOLIO) {
    const h = byHolding[symbol];

    // v2.5: a holding absent from today's entry gets an honest deterministic
    // sentence instead of whatever the model wrote from its "no data" row.
    if (!h) {
      const who = TICKER_IDENTITY[symbol]?.name || symbol;
      const notExpected = dq?.complete === true && !(dq.missing || []).includes(symbol);
      summaries[symbol] = {
        sentence: notExpected
          ? `${who} isn't in today's update yet — it will appear once the daily run starts covering it.`
          : `${who} didn't get scored in today's run because of a technical problem on our side — nothing happened to the company itself. It should be back in tomorrow's update.`,
        recommendation:  null,
        composite_score: null,
        signal_date:     daily.date ?? null,
        gate:            "missing",   // v2.5
      };
      continue;
    }
    const candidates = candidateSets
      .map(set => set?.[symbol])
      .filter(s => typeof s === "string" && s.trim());

    let sentence = "No update today.";
    let gate = "fallback";
    if (candidates.length > 0) {
      const vote = voteOnSentences(symbol, candidates, rowsBySymbol[symbol]);
      for (const rej of vote.rejected) {
        console.log(`  ⚠ ${symbol}: candidate ${rej.i + 1} rejected [${rej.hard.join("; ")}] — "${String(rej.sentence).slice(0, 70)}..."`);
      }
      if (vote.sentence) {
        sentence = vote.sentence;
        gate = vote.gate;
        if (gate === "soft") {
          console.log(`  ~ ${symbol}: winner carries soft flags (picked candidate ${vote.picked + 1})`);
        }
      } else {
        console.log(`  ⚠ ${symbol}: ALL candidates hard-failed — shipping fallback`);
      }
    }

    summaries[symbol] = {
      sentence,
      recommendation:  h?.composite?.recommendation ?? null,
      composite_score: h?.composite?.blended ?? null,
      signal_date:     daily.date ?? null,
      gate,            // v2.0: "pass" | "soft" | "fallback"
    };
  }

  // v2.5: deterministic plain-English incomplete-run notice (never LLM-generated).
  let runNote = null;
  if (dq && dq.complete === false) {
    const names = (dq.missing || []).map(sym => TICKER_IDENTITY[sym]?.name || sym);
    const list = names.length <= 1 ? names.join("")
      : names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
    runNote = `Heads up: today's update only covers ${dq.scored} of the usual ${dq.expected} holdings. ${list} ${names.length === 1 ? "wasn't" : "weren't"} scored because of a technical problem on our side — nothing to do with the ${names.length === 1 ? "company itself" : "companies themselves"}.`;
    console.log(`  ⚠ incomplete run — adding run_note for: ${(dq.missing || []).join(", ")}`);
  }

  const output = {
    generated_at: new Date().toISOString(),
    signal_date:  daily.date,
    portfolio:    PORTFOLIO,
    ensemble:     { samples_requested: ENSEMBLE_N, samples_ok: candidateSets.length },  // v2.0
    ...(runNote ? { run_note: runNote } : {}),   // v2.5: only present when the run was short
    ...(dq ? { data_quality: dq } : {}),         // v2.5: pass-through for the dashboard
    summaries,
  };

  await fs.mkdir(path.dirname(OUTPUT_FILE), { recursive: true });
  await fs.writeFile(OUTPUT_FILE, JSON.stringify(output, null, 2) + "\n");

  console.log(`[claire-summary] wrote ${OUTPUT_FILE}`);
  for (const sym of PORTFOLIO) {
    console.log(`  ${sym.padEnd(8)} [${summaries[sym].gate.padEnd(8)}] ${summaries[sym].sentence}`);
  }
}

main().catch(e => {
  console.error("[claire-summary] FATAL:", e);
  process.exit(1);
});
