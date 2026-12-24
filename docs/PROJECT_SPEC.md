# **LoL Fearless Draft Workbench — Project Spec & Findings**

* **Status:** Living Master Spec (Updated December 22, 2026; InfoTip overhaul and Dec 22 audit fixes complete; live Cloudflare deployment)
* **Competition:** Cloud9 × JetBrains Hackathon 2026 — Category 2 (LoL): Macro Scouting & Draft Management System  
* **Submission Deadline:** January 12, 2027 at 11:00am PST  
* **Repository / Local Path:** `~/hackathon/lol-fearless-workbench` (External read-only data folder: `../stl-hackathon-2026-grid-starter`)  
* **Stack:** Python 3.10+ ETL (zstandard streaming, pytest) · React / Vite / TypeScript frontend (`web/`) · Deployed: Cloudflare Workers Static Assets
* **Audience:** Project owner, future LLM/agent sessions (e.g., JetBrains Air), and technical reviewers. Zero raw GRID match data is included in this document.

# **1\. Purpose, Philosophy & Scope Snapshot**

## **Core Goal**

Build a competitive League of Legends coaching platform for Cloud9 that replaces spreadsheet chaos with an interactive Hard Fearless Draft workspace and auditable, data-backed opponent scouting powered by official GRID esports data.

## **Core Product Philosophy — Transparent Coaching Calculator (Anti-Black-Box)**

* **No Opaque Scoring:** Never present an opaque "AI pick score: 87" or a single "trust me bro" command prescribing draft selections to professional coaching staff.  
* **Auditable Statistics:** Surface empirical tendencies, raw sample denominators (e.g., 67% (8/12)), explicit comparison baselines, and expandable mathematical inputs so coaches synthesize historical evidence with scrim context, live patch nuances, and player champion mastery.

## **External Validation Plan**

Once core draft management and scouting workflows (through Slice 4\) achieve operational stability, execute a mock Bo3 scouting session with high-elo (Diamond+) players to stress-test UI realism, flag misleading data artifacts, and expose missing tactical requirements.

# **2\. Category 2 Rubric Alignment**

| Rubric Focus Area | Delivery Slice | Architectural Implementation & UI Features |
| :---- | :---- | :---- |
| **Modular Fearless Draft Organizer** | Slice 1 | G1–G5 shrinking champion pools; team-axis horizontal layout; role-grouped lockout icons; complete side and pick-order decoupling. |
| **Draft Tendency Analysis & Opponent Pools** | Slices 2–3 | Role-split champion pools; shrunk pro-weighted Blindability metrics; BP1/BP2 bans made vs. faced; most-played tactical duos; draft-slot × role matrix; empirical response patterns. |
| **Supporting Macro Context** | Objective Odds + Fight Tendency + Brief heatmap implemented; Slice 5 pending | Ahead / Even / Behind objective probabilities (Atakhan excluded), tactical playstyle tags, and pre-15 jungler heatmap; lane proximity and GD@15 / CSD@15 remain planned. |
| **Data-Backed Counter-Strategies** | Slice 4 | Top threats and bans rendered as explicit, auditable "If/Then" coaching sentences with sample sizes (e.g., "If Sejuani is banned, ... (n=18)"). |
| **Live Draft Decision Support** | Slice 3.5 + Live Team Balance implemented | Board-native turn cues, open-role context, historical replies, and an additive early-lead / late-conversion baseline; the standalone Scaling Power Curve is deferred. |
| **Judge Q2: Fearless Strategic Shift** | Slice 4 | Side-by-side G1–G2 vs. G3–G5 Fearless Depth Shift comparative table (comfort staples vs. fallback depth and unburned multi-role flex picks). |

# **3\. Legal, Data Licensing & IP Compliance (Hard Guardrails)**

## **3.1 GRID Data License (LICENSE.md — Proprietary, Non-Open Source)**

* **Proprietary Terms (Line 12 & 19):** The repository and all contained materials ("Data") are proprietary and not open source. "Data" encompasses raw match files, ability supplements, metadata indexes, documentation, and any derived dataset that retains or allows reconstruction of source content.  
* **Redistribution Prohibitions (Line 34a & 35b):** Publishing, uploading, mirroring, re-hosting, or committing Data or derivatives to public/shared repositories or websites is strictly prohibited. Commercial usage, monetization, betting applications, paid consulting, and advertising are banned.  
* **Demonstration Rights (Line 45b & 46c):** Displaying aggregate statistics, analytical charts, and UI outputs derived from Data to competition judges and organizers during demos is authorized. Projects must load source Data locally rather than bundling it. Automated AI coding agents are permitted to process Data provided model training and retention opt-outs are active.  
* **Termination (Section 6):** The license ends automatically at the end of the Hackathon Period (or earlier under the license); use of the Data, including covered derivatives, must stop when the license ends. Copies need not be deleted unless the Licensor notifies otherwise in writing.
* **Repository Storage Rule:** NEVER commit `*.zst`, `*.jsonl`, `data/raw/`, or `web/public/data/*.json` to version control. Current local summary files (bytes; KiB = bytes / 1,024, rounded):
  * `champions.json`: 389,669 B (380.54 KiB); `teams.json`: 2,516,542 B (2,457.56 KiB); `meta_summary.json`: 1,192 B (1.16 KiB); `objectives.json`: 123,827 B (120.92 KiB).
  * `slice3.json`: 6,786,701 B (6,627.64 KiB); `objective_priority.json`: 373,829 B (365.07 KiB); `team_profiles.json`: 244,388 B (238.66 KiB); `jungler_heatmap.json`: 529,769 B (517.35 KiB). Total: 10,965,917 B (10,708.90 KiB).
* **Cloudflare Workers Static Assets (deployed):** The live deployment serves the static app through `web/worker.ts` and `web/wrangler.jsonc`. The Worker enforces a custom password-only gate using the server-side `APP_PASSWORD` secret; this is not Cloudflare Access.
  * Client initialization fetches `/data/champions.json`, `/data/teams.json`, and `/data/meta_summary.json`; additional features request `objectives.json`, `slice3.json`, `objective_priority.json`, `team_profiles.json`, and `jungler_heatmap.json`. Local environments can consume the real ETL summaries.
  * If the core files fail to load, the frontend switches to a badged Synthetic Demo Dataset (`web/src/demoData.ts`).
  * An unobtrusive client-side "Load Data Bundle" multi-file JSON input allows reviewers executing the ETL locally to load serialized outputs directly into active browser memory without server uploads.  
  * The custom gate blocks unauthenticated requests, but authenticated users still download client-side `dist/` JSONs; synthetic demo fallback remains relevant for public or unapproved aggregates. *Open Operational Item:* Ask organizers via official Discord whether pre-computed, non-reconstructible summary aggregates are permitted on hosted URLs; the password gate does not resolve this licensing question.

## **3.2 Riot Games Assets & Legal Jibber Jabber**

* **Asset Boundaries:** Category 2 provides GRID esports data exclusively and does not grant bundled Riot artwork.  
* **Dynamic Portrait Resolution:** `web/src/lib/championIcons.ts` resolves portraits dynamically at runtime via Riot Data Dragon APIs:
  `https://ddragon.leagueoflegends.com/api/versions.json` → `cdn/{version}/data/en_US/champion.json`  
  Image URLs use `cdn/{version}/img/champion/{filename}`; names and keys are normalized and the lookup is cached in memory and session storage. No local portrait asset directory is used.
* **Fallback Strategy:** `ChampionPortrait.tsx` renders a 2-letter monogram while loading or on failed / unmapped images.
* **Mandatory Legal Notice:** The application footer and repository documentation must display the explicit Legal Jibber Jabber disclaimer:  
  *"Fearless Draft Workbench isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc."*

## **3.3 Devpost Submission Hygiene**

* An open-source license file (`LICENSE`, `LICENSE.md`, or `LICENSE.txt`) must reside in the root repository.  
* IDE configuration directories (`.idea/`, `.junie/`, `.air/`) submitted to validate JetBrains tooling must be sanitized of absolute machine paths, user tokens, and environment secrets prior to commit.

# **4\. Dataset Profile & Audit Findings (Verified Ground Truth)**

| Dimensional Property | Verified Dataset Metric |
| :---- | :---- |
| **Date Coverage Range** | January 2025 – October 2026 |
| **Valid Series Count** | 728 series (Reconciles 728 vs 727: Series 2885343 contains a valid Session 1 and an invalid Session 2\) |
| **Completed Matches** | 1,697 total matches (1,253 in 2025 \[\~73.8%\] · 444 in 2026 \[\~26.2%\]) |
| **Team & Champion Scope** | 45 unique professional teams · 154 unique picked champions (80 core meta picks with n ≥ 50\) |
| **Representative Team Skew** | Draft data: Cloud9 Kia 142 games (64 in 2025 · 78 in 2026); 100 Thieves 69 (69 · 0); Fnatic 116 (78 · 38). |
| **Corpus Side Winrate Baseline** | Blue Side: 52.7% (894/1,697 wins) · Red Side: 47.3% (803/1,697 wins) · Net side delta ≈ \+5.4 pp |
| **Draft Parsing Integrity** | 454 draft rollbacks resolved; 0 unmatched rollbacks; exactly 10 picks validated across all 1,697 games |
| **Score Schema Semantics** | Series-level `teams[].score` reflects series score (e.g., 3–0); per-game `score` tracks kill tallies |
| **Duration Anomaly Resolution** | Identified 267,418-minute clock bug; post-filter confirms 0 games \> 90 min; 1,178 games ≥ 30 min |
| **Telemetry & Snapshot Density** | 17,203 Scuttler kills; 100% netWorth telemetry; median position delta `pos_gap_med_s` \= 2.0s |
| **Minute Snapshot Retention** | 100% through 20m · 98.8% at 25m · 75.5% at 30m · 35.9% at 35m |

## **Critical Data Caveats & ETL Verification Requirements**

* **Different sample coverage:** Cloud9's Fight Tendency profile shows 130 games (59 in 2025 · 71 in 2026), versus 142 draft games; 12 draft games are absent from the profile event cache. The cache artifacts do not establish why. Overall profile coverage is 1,614 of 1,697 draft games.
* **Inferred roles:** Minor off-role / lane-swap attribution noise can appear in `roleSplits.all`; the `MIN_FLEX_SHARE = 0.10` gate mitigates false flex signals but does not correct inferred roles.
* **Current tests:** `python3 -m pytest -q`: 61 passed; `cd web && node --test tests/live-context-strip.test.mjs`: 1 passed. The Node test expects `web/` as its working directory.

* **Patch Segmentation:** Match records omit an explicit engine patch string. The global competition year (2025 vs. 2026\) serves as the primary temporal partition.  
* **First Selection Rights:** The 2026 Right of First Selection mechanic is not encoded as an explicit flag; turn priority must be extracted from the raw draft event timestamps.  
* **Array Instability:** In-game `players[]` arrays are unordered across 32 of 51 sampled series. Telemetry-based role inference must supersede array index lookups.  
* **Dragon Accounting:** Canonical elemental drake tallies must be parsed directly from objective states without double-counting generic `slayDragon` trigger events.  
* **Schema Verifications:** Pipeline validation must confirm if the incoming feed exposes reliable `damageDealt` fields for damage-share analysis and coordinate-level `(x, y)` records for ward placement maps.  
* **Sample Size Constraints:** Isolating 2026 Only (444 games) by specific team, role, and Fearless G3–G5 produces sparse distributions. Observational stage winrates must be surfaced with raw counts.

# **5\. 2025 → 2026 Meta Changes, Exclusions & Toggle Policy**

## **5.1 Global Year-Filter Toggle**

* A persistent UI toggle (`2026 Only` vs. `All [2025 + 2026]`) governs all opponent scouting panels, champion pools, and predictive aggregations.  
* Weighting math implements recency parameter α: setting α \= 0 isolates 2026 competition matches; α \= 1 treats historical samples equally; 0 \< α \< 1 applies soft historical dampening.

## **5.2 Deliberately Excluded Mechanics (Removed in Patch 26.1 — Jan 8, 2026\)**

* **Atakhan (All 3 Variants):** Completely excluded from objective metrics, win equity modeling, and visual interfaces due to its formal removal in Patch 26.1. Retain an explicit methodology note in the UI clarifying that its omission is intentional domain rigor.  
* **Additional Deprecated Systems:** Blood Roses, Feats of Strength, and post-Baron Red/Blue map corruption are pruned from the 2026 objective scouting models.

## **5.3 Materially Changed Mechanics**

* **35-Second Timer Offset:** Minions spawn at 0:30 (down from 1:05); primary jungle camps and Scuttlers spawn at 0:55 (35 seconds earlier). The Jungler Pathing minimap and lane proximity aggregations default to `2026 Only` (or apply t \- 35s normalization if viewing `All`).  
* **Objective Economy & Durability:** Baron spawn returned to 20:00 (down from 25:00). First Blood (+100g) and First Turret (+300g) rewards reinstated. Void Grubs yield local gold only (30g per grub; 90g total down from 210g teamwide). Rift Herald awards 100g killer-only. Elemental Drakes (+35% effective HP) and Elder Dragon (+20% effective HP) feature increased durability and amplified Dragon Vengeance reduction.  
* **2026 In-Game Systems:** Integration of Role Quests (Top Level 20 cap \+ TP boost; Mid Tier-3 boots; Bot 7th item slot; Jungle river mobility; Support 40g Control Wards), Faelight nodes, Crystalline Overgrowth, outer/inner persistent plating, and 200% base critical strike damage.  
* **Draft Protocol & Lane Swap Penalties:** Global rollout of the Right of First Selection in January 2026 uncouples map side from pick precedence. Lane Swap detection penalties deployed in Patch 25.05 (March 2025\) require adjusting role-assignment spatial tolerances on pre-March 2025 data.

# **6\. HCI Architecture & Visual Grammar**

## **6.1 Two Distinct Cognitive Modes**

* **Mode 1: Setup & Tactical Scouting (Reflective):** Relaxed time constraints. Used to audit baselines and historical tendencies. Row 1 houses interactive selections (`BLUE SIDE`, `RED SIDE`, `⇄ Swap Sides`, `WHO PICKS FIRST?`, `Bo1/Bo3/Bo5`). Row 2 renders read-only context cards with standard formatting (e.g., 1,697 games, lane differential baselines).  
* **Mode 2: Draft Cockpit (Operational):** Designed for high-stress, real-time draft execution under timed phase clocks. Architecture is grounded in Endsley's Situation Awareness (Perception → Comprehension → Projection), Wickens' Proximity Compatibility Principle, and Fitts's Law error prevention.

## **6.2 Strict Orthogonal Visual Channels**

| Visual Channel | Assigned Dimension | Systematic Encoding Rules |
| :---- | :---- | :---- |
| **Color (Hue)** | Team / Side Identity | **Cyan (`#06B6D4` / `#0891B2`)** \= Blue Side.**Coral (`#F43F5E` / `#E11D48`)** \= Red Side.**Neutral Slate (`#64748B`)** \= System elements and Fearless lockouts. Team hues are never repurposed for phase state. |
| **Shape & Treatment** | Action Classification | **Bans** \= Compact square, desaturated portrait tokens with a red edge and slash.**Picks** \= Prominent vertical hero cards with role markers.**Fearless Locks** \= Desaturated circular portrait icons. |
| **Border & Fill** | Interactivity State | **Solid Fill** \= Read-only information pills (e.g., `BLUE TO BAN`, `Bo5`).**Crisp Border \+ Hover** \= Interactive buttons and selectable cards.**Luminescent Pulse** \= Reserved exclusively for the single active draft turn slot. |
| **Horizontal Axis** | Side Orientation | **Left Column** \= Blue Side (3+2 ban rows stacked above B1–B5).**Right Column** \= Red Side (3+2 ban rows stacked above R1–R5). |
| **Board-Native Turn State** | Draft Chronology | Active slots, phase groupings, and quiet step numbers communicate the current action directly on the board; never infer First Pick from Blue/Red side. |

## **6.3 Cockpit Layout & Anti-Black-Box Display Pattern**

* **Desktop Spatial Ratio (≥ 1024px):** Left \~68% allocated to the Pick/Ban Stage and always-expanded Draft Analytics; Right \~32% dedicated to the searchable Champion Selector with active turn headers (`BANNING · ...` / `PICKING · ...`) and role filters.
* **Fearless Lockout Strip:** Displays role-categorized circular champion portraits (`TOP:`, `JGL:`, `MID:`, `BOT:`, `SUP:`). Hover interactions reveal a metadata tooltip detailing Champion Name, Locked Game, and Historical Flex Distribution.  
* **The 3-Part Anti-Black-Box UI Presentation Standard:**  
  1. *Primary Metric:* Objective fact with an explicit sample count (e.g., *"Orianna \+ Nocturne paired in 7/12 G1–G2 matches; 5–2 record"*).  
  2. *Environmental Baseline:* Contextual baseline directly adjacent (e.g., *"Blue winrate: 52.7% · Available MID pool: 2 tier-1 picks"*).  
  3. *Sortable Lens:* Heuristic metric with an expandable *"Show math inputs"* tray; visual opacity scales via min(1, n / n\_full).

## **6.4 Implemented Slice 3.5 — Board-Native Draft Flow & Live Context Strip**

Current implementation: `web/src/components/LiveContextStrip.tsx`, `FearlessStrip.tsx`, and `web/src/lib/blindRanking.ts`. Desktop uses exactly three 168px-high columns, a 12px typography floor, dark thin scrollbars, and separate copy / heading / metadata lines with chips on row 2; below 1024px the strip becomes an auto-height single-column stack. The Dec 22 audit fixes are recorded below; broader browser QA remains open.

* **Stability:** The hidden duplicate `cockpit-layout` block formerly at `App.tsx:1135` and its `.cockpit-layout[hidden]` suppression were removed. Suggestion keys are namespaced (`col-comfort`, `col-responses`, `col-blinds`, `col-blinds-comfort`, `col-pace`, and three BP identities); `web/tests/live-context-strip.test.mjs` verifies 60/60 G1–G3 turn keys are unique, including the formerly duplicated `1:6:Blue:pick`. Draft, ban, Fearless-lock, and role-pool keys are canonicalized before exclusions, including lowercase `sejuani`.
* **BP1:** `Own Pick Protection`, `Common Bans vs. {Enemy}`, and `Enemy Comfort`, with league-volume fallback for zero team data. Symmetric `Match bans` derive from bidirectional `this_role_only` pick replies, not observed ban pairs: each direction needs at least 8 games on `all` or 4 on `2026`; current `slice3.json` yields 18 / 11 pairs respectively. BP1 Odd/Even OP count and Match Bans InfoTip are already implemented.
* **BP2:** Filter to viable enemy roles using the primary role by games plus secondary roles with `MIN_FLEX_SHARE = 0.10` and 5 / 2 games (`all` / `2026`); champion-level hover has a caveat. Meta fallback ranks `0.7 × Wilson LB + 0.3 × normalized role-game volume`.
* **Pick phases:** P1 shows `Comfort`, `Viable Blinds`, and `Pace`; P2–P6 show `Common Responses` (per-turn `All Replies` fallback), `Blinds | Comfort` (initially `Blinds`), and `Pace`. At `currentGamePicks >= 6` (P7–P10), the toggle defaults to `Comfort`; Fearless locks remain excluded.
* **Fearless cues:** Pick suggestions show `Duo` (tooltip: `Completes`) / `Steal` / `Duo open` from `verifiedDuoPairs`, with team `verified_duos` supplying qualifying completion records. `Holding {ROLE}` uses enemy `draftSlotRoleMatrix[yearSlice].pick_order.P1/P2/P3[role]` divided by `blue_games + red_games`: at least 65%, with at least 10 / 5 games (`all` / `2026`), activated in BP2, after three enemy picks, or after six total picks. This is potential late pocket / counter risk, not a measured counter.

The following original design notes are retained for context; where they differ from the current phase schedule above, the implementation description takes precedence.

* **Turn state lives on the board:** Remove the static draft-order banner. Give the active slot a team-colored glow and subtle lift with inline `BAN` / `PICK`; group simultaneous `P2/P3`, `P4/P5`, and `P8/P9` picks with a shared bracket, emphasizing the current click target. Separate `BP1 | BP2` and `Pick Phase 1 (1–3) | Pick Phase 2 (4–5)`, use muted step numbers (`1`, `2–3`, `4–5`, `6`, `7`, `8–9`, `10`), show completed portraits, and dim future slots.
* **Picker and bans:** Mirror the active action in a matching team-tinted `Pick for Blue` / `Ban for Red` header and CTA. Render bans as square, desaturated Data Dragon portraits with monogram fallback, red edge and slim slash; expose full champion and phase in tooltip / accessible name. An optional board-header InfoTip may show the full sequence.
* **Live Context Strip (above the fold):** Place it between board and picker; derive `First Pick` / `Second Pick` from the active slot, never Blue/Red identity. Keep each state to 3–4 items: `B1–B6` top enemy BP1 pick/ban targets excluding banned and Fearless-locked champs; `B7–B10` enemy open-role badge and BP2 pick/ban tendencies filtered to unfilled enemy roles, plus duo completions; `P1` top open Blindability picks across unfilled roles and common-P1 note; after enemy locks (`P2/P3`, `P4/P5`, `P6`, `P8/P9`, `P10`), top three replies (`+lift`, `n/N`) beside 2–3 best open blinds, narrowing to one focus on the second slot of a double rotation; `P7` open picks for remaining roles plus unresolved enemy lane matchups, using `This Role Only` when that enemy lane is revealed. Slice 4 may add ban values.
* **Hover override and end state:** Hovering any champion temporarily shows `If you lock [X]`: pick turns show top enemy answers with `+lift` and open vs. banned / locked status, Blindability delta and a ghost balance preview; ban turns show enemy pick/ban frequency and (once available) Fearless value. At 10/10 picks, show Blue vs. Red Live Team Balance, enemy Fight Tendency, and a `+10 champs added to Fearless pool` preview. Pin a compact Enemy Fight Tendency chip at the far right throughout; clicking it reveals raw counts and rates.
* **Analytics sync:** Blindability dims or hides banned, Fearless-locked and already-filled-role picks, with `Show unavailable`; track the hovered pick. Response Patterns use a pill toggle `This Role Only | All Replies`; default to `This Role Only` (same role later, not necessarily next turn), with `MID` default and clickable `MID ↔ JGL` flex switch. Its denominator `N` is games where `X` was locked in role `R` before the enemy locked role `R`. `All Replies` has role pills and shows the top three picks on the next opposing pick turn (`P1→P2/P3`, `P2/P3→P4/P5`, `P4/P5→P6`, `P7→P8/P9`, `P8/P9→P10`); `N` is games the opponent faced `X` before a non-final reply turn. Skip `P6→P7` with the explicit message *"Ban Phase 2 next — no immediate pick reply"*. An InfoTip notes that delayed P7–P10 same-role replies mix lane counters with BP2 / team-comp needs.

# **7\. Pro-Coaching Metrics & Transparent Feature Additions**

| Coaching Metric | Pipeline Source | Implementation Specification |
| :---- | :---- | :---- |
| **Ban Phase Allocations (BP1 vs. BP2)** | Slices 3–4 | 4 discrete frequency lists detailing Bans Made vs. Bans Faced across Phase 1 and Phase 2\. Separates macro meta bans from reactive phase pinches. |
| **Core Tactical Duos** | Slices 3–4 | Historical games played and raw W–L records for Mid+Jungle and Bot+Support pairs to expose proven baseline synergy. |
| **Draft-Slot × Role Matrix** | Slices 2–3 | Frequency distribution mapping role reveals to draft positions (e.g., rate of holding R5 or B4–B5 for counter-picks). |
| **Empirical Response Tendencies** | Slices 3–3.5 | Same-role later replies or next opposing-turn replies with raw `n/N`, league reply baseline, and `lift`; distinguish response modes and their denominators. |
| **Fight Tendency** | Pre-playtest, implemented | Live across Prep, Draft, and Brief: team-level early/late, behind, and ahead fight rates with exposure, sample floors, and year-specific league baselines; no regional splits. |
| **Additive Live Team Balance** | Pre-playtest, implemented | `web/src/lib/liveBalance.ts`, `PassBInsights.tsx`, and `BriefView.tsx`: draft-summed early-board lead and late conversion bars, deterministic comp checks, and separately gated high-sample duo callouts. |
| **Fearless Depth Shift (G1–G2 vs. G3–G5)** | Slice 4 | Comparative matrix contrasting early-series comfort champions against deep-series fallback selections and unburned flex threats, with pool and format context. |
| **Early Proximity % & GD@15 / CSD@15** | Slice 5 | 2,000-unit spatial proximity hovering rates for Jungle/Support paired directly with 15-minute lane gold and CS differentials. |
| **Exploratory Metrics** | Slice 5 (ETL Check) | Positional forward-line %, gold/damage conversion efficiency, isolated solo kills, and coordinate ward maps. |

# **8\. Mathematical Definitions**

The legacy Slice 3 win-rate model below uses side-adjusted residuals to limit side imbalance (52.7% Blue vs. 47.3% Red); its hyperparameters (m, α, β, λ, τ, h) are design constants. The separate current Blind Ranking uses raw league role wins and games as specified below.

## **Slice 2 — Historical Role Inference (Optimal Assignment)**

* Exact combinatorial optimization over 5\! \= 120 permutations per team-game (3,394 team-game allocations across the 1,697 game dataset):

\$\$\\pi^\* \= \\arg\\max\_{\\pi \\in S\_5} \\sum\_{p \\in P} s(p, \\pi(p))\$\$

\$\$s(p, r) \= w\_{\\text{champ}} \\cdot I\[r \\in R(c\_p)\] \+ w\_{\\text{jgl}} \\cdot z\_{\\text{jgl}}(p, r) \+ w\_{\\text{vis}} \\cdot z\_{\\text{vis}}(p, r) \+ w\_{\\text{pos}} \\cdot z\_{\\text{lane}}(p, r)\$\$

* A positive finite weight \$w\_{\\text{champ}}\$ is assigned for valid roles in `champion_roles.json` (avoiding \$-\\infty\$) to ensure unexpected off-meta picks resolve correctly when telemetry signals are strong.  
* Normalized feature spaces: Jungle camp and Scuttler kills anchor Jungle; vision score per minute partitions Support from Bot carry; early-game coordinate centroids assign Top, Mid, and Bot (positional weights relaxed for pre-Patch 25.05 games).  
* Confidence margin flags ambiguous assignments for manual audit:

\$\$\\Delta\_{\\text{conf}} \= S(\\pi^\*) \- S(\\pi^{(2)})\$\$

## **Slice 3 — Recency, Empirical Bayes, Synergy & Blindability**

* Recency weighting and Kish's effective sample size:

\$\$w\_g \= \\begin{cases} 1 & \\text{if } \\text{year}\_g \= 2026 \\ \\alpha & \\text{if } \\text{year}\_g \= 2025 \\end{cases}\$\$

\$\$n\_{\\text{eff}} \= \\frac{(\\sum w\_g)^2}{\\sum w\_g^2}\$\$

* Empirical Bayes smoothed winrate and side-adjusted delta (\$y\_g \\in {0, 1}\$, \$\\delta\_g \= y\_g \- p\_{\\text{base}}(\\text{side}\_g)\$):

\$\$p\_{\\text{EB}} \= \\frac{\\sum w\_g y\_g \+ m \\cdot p\_0}{\\sum w\_g \+ m}\$\$

\$\$\\Delta(A \\text{ vs } B) \= \\frac{\\sum\_{g \\in (A,B)} w\_g \\delta\_g}{\\sum\_{g \\in (A,B)} w\_g \+ m\_{\\text{pair}}}\$\$

* Ally synergy delta (pairing bonus isolated from individual baseline strength):

\$\$S(A, B) \= \\frac{\\sum\_{g \\ni {A, B}} w\_g (\\delta\_g \- \\Delta\_A \- \\Delta\_B)}{\\sum\_{g \\ni {A, B}} w\_g \+ m\_{\\text{syn}}}\$\$

* Pro-weighted Blindability against the opponent's historical role pool \$E\_r\$ with pro pick share \$q(e) \= \\frac{n\_e}{\\sum n\_{e'}}\$:

\$\$\\text{Downside}(c, r) \= \\sqrt{\\sum\_{e \\in E\_r} q(e) \\cdot \\min(0, \\Delta(c \\text{ vs } e))^2}\$\$

\$\$\\text{Blind}(c, r) \= \\Delta\_{\\text{EB}}(c, r) \- \\beta \\cdot \\text{Downside}(c, r)\$\$

* Implementation centers each pair on expected champion strength: `e_delta = delta_eb(c, r) - delta_eb(e, r)` and `excess_delta = n_pair / (n_pair + m_pair) * (raw_pair_delta - e_delta)`. Only negative excess contributes to `Downside`; observed pairs use `n_pair >= 1` with no additional game floor.
* The workbench intentionally uses expected-delta-centered pair excess, Empirical Bayes shrinkage, and one-sided downside rather than a SoloQ variance-based Method of Moments. With 1,697 pro games rather than hundreds of thousands of SoloQ games, this separates winrate from matchup risk instead of measuring pure spread.

## **Slice 3.5 — Response Lift & Live Cockpit Context**

* For response `Y` after champion `X`, show the raw conditional rate and league reply baseline; `lift = P(Y | X) − P(Y)`. Keep response count `n`, eligible-opportunity denominator `N`, and baseline sample explicit for each year slice and response mode.
* **Slice 3 Math Audit (remaining follow-up):** Confirm duo `S(A, B)` shrinks `raw_duo_delta − (delta_A + delta_B)` toward zero, not raw duo delta first. For Blindability `q(e)`, report enemy-pool coverage and check whether unobserved pairs are incorrectly padding downside with zeros. Add the reply baseline and `lift` above. Future audit option: shrink low-coverage Blindability downside toward the role average rather than `0%`.

## **Blind Ranking — Draft Viable Blinds and Prep Safe Openers**

`web/src/lib/blindRanking.ts` uses league role totals, not blind-specific outcomes: `roleSplits` contains no blind-specific counts and no per-team blind WR is calculated. For role games `n`, wins `w`, `p = w/n`, `z = WILSON_Z = 1.96`, the 95% Wilson lower bound is `(p + z²/(2n) − z × sqrt(p(1−p)/n + z²/(4n²))) / (1 + z²/n)`, clamped to [0, 1].

`blindScore = WILSON_WEIGHT × WilsonLB + VOLUME_WEIGHT × volScore + FLEX_WEIGHT × flexBonus`, with weights `0.6`, `0.3`, `0.1`; `volScore = log1p(n) / log1p(max eligible role games)` (zero if maximum is zero). `flexBonus` is 1 if another open role has at least 5 / 2 games (`all` / `2026`) and at least `MIN_FLEX_SHARE = 0.10` of the champion's total role games, else 0.

Eligibility requires `n >= 20` / `8` (`all` / `2026`). On `all`, prioritize candidates with at least 3 games in that role in 2026; relax only to fill remaining slots. Team pool membership needs 2 team role games, or 1 for 2026 when that team has fewer than 20 total 2026 games. Sort eligible Team candidates with score at least `MIN_TEAM_BLIND_SCORE = 0.4` first, then Meta, then sub-threshold Team; sort by score within tier. Draft selects up to three unique champions; Prep uses the same engine per role, with all roles open. Both exclude unavailable picks, bans, and Fearless locks.

## **Fight Tendency — Implemented Pre-Playtest**

* Place the primary view in Setup & Scouting, with Blue and Red teams side-by-side under the global year filter; pin a compact one-line Enemy chip in the Draft Cockpit. Reuse the timestamped `netWorth` / event-feed pattern from `build_objectives.py` in one ETL pass; do not make region-level splits. Compare every team to the league average in its selected year slice.
* Cluster kills within 15-second windows as one fight, so one 5v5 ace is one engagement. Show early (`pre-15`) and late (`post-15`) fights per 10 minutes exposed; separately show fight rate and kill share while behind (`< −1,000g`) or ahead (`> +1,000g`). Labels such as *Disciplined Staller*, *Selective Flipper*, *Desperation Flipper*, *Clean Closer*, and *Throw-Prone / Over-Forcer* are descriptive, not skill scores.
* Normalize by minutes spent in each state; target a minimum exposure of 20 minutes per cell and fade / mark smaller samples `Insufficient sample`. Maintain separate 2026-only and all-years baselines because Patch 26.1 changed spawn and Baron timing. InfoTip caveat: this reflects both teams' pace and draft identity, not isolated roster skill.

## **Live Team Balance — Implemented Pre-Playtest**

The live visualization uses a team-vs-team heading, Blue LEFT `←` and Red RIGHT `→`, and positive caption magnitudes; `Base` versus hover-preview labels distinguish a hypothetical pick. Internal `diff = blue - red` is unchanged. The inspected 15:00 snapshots lacked `xp_diff` and `baron_active`, so the model excludes them; the completed InfoTip overhaul removes the stale coach-facing debug line and explains the model's limits. The following original model design notes are retained for context where conditional language appears.

* Replace individual champion `3×3` scaling headlines with two draft-summed bars for `You` vs. `Enemy`, recalculated at each state (`1v2`, `3v2`, `4v5`, `5v5`): `Early Lead Built = P_state@15m − 50%`; `Late Conversion = actual_win − P_state@15m`. The first state model uses gold, XP (if available), drake and turret differentials, and Baron state; it is not `GD@15` alone.
* Fit champion-agnostic state logistic baselines separately for 2025 and 2026, then joint Ridge models across all ten champion-role slots for both targets (`odds@15m − 50%`, `actual_win − odds@15m`). Sum locked-slot effects; unfilled roles contribute the role average (`0%`). Ridge shrinks thin-sample champion effects and avoids double-counting common pairings.
* Always show lock counts and open roles (e.g., `3/5 vs 2/5 locked · open slots = avg`, plus enemy open-role names), a one-line status, hover ghost deltas, and an expandable locked-pick breakdown. Label the model `Additive Draft Baseline (excludes synergies & comp shape)`; never imply an exact peak minute or crossover. Ending-time buckets are not causal scaling (survivorship / collider bias); if ever shown, label them descriptive `Game-Length Profile` only.
* Put deterministic, zero-variance Comp Check chips beside the bars, driven by a static champion-tag table (`damage type`, `frontline`, `engage`, `peel/disengage`, `waveclear`) for flags such as `3+ AD`, `No Frontline`, `Low Engage`, and `Short Range`; update on lock / hover. Separately surface existing Slice 3 excess-delta duo synergy only for locked `BOT+SUP` / `JGL+MID` pairs with a strict target floor of `n ≥ 15–20`; otherwise remain silent.
* **Interactions / v2:** Additive Ridge omits kit synergies and hard comp cliffs and partly absorbs common pro pairings into single-champion weights. With about 1,697 pro games, pairwise and cross-team interaction matrices (16,000+ parameters) would overfit; a later version may learn interaction priors from large SoloQ samples / strategic archetypes while calibrating patch power on pro data.

## **Slice 4 — Fearless Strategy Core (Save / Burn / Ban & Pick Order)**

* **Planned guardrails:** Anchor `Save / Burn / Ban` cost to marginal replacement value, `V(c) − V(next best unlocked champion in role)`, not raw `V(c)`. Set `λ_g = 0` in elimination games to disable future-game hoarding; once series history exists, calculate ban rate as `bans ÷ eligible unlocked games`.
* Treat `G1–G2` versus `G3+` depth shift as selection-biased (sweeps have no G3+); stratify by unlocked pool and Bo3 / Bo5, with visible `n` floors. If/Then counters require a hard minimum `n`, a shrunk impact delta, and inline raw `W–L`.

* Current-game selection value (expressed in percentage points):

\$\$V\_{\\text{now}}(c) \= \\Delta(T, c) \+ \\sum\_{a \\in A} S(c, a) \+ \\sum\_{e \\in E} \\Delta(c \\text{ vs } e)\$\$

* Available pool health and multi-role flex impact for active Fearless lockout set \$L\$:

\$\$H\_T(r; L) \= \\sum\_{c \\notin L, r \\in R(c)} \\rho(c, r) \\cdot \\max(0, u\_T(c, r))\$\$

\$\$\\Delta H\_T(c; L) \= \\sum\_{r \\in R(c)} \[H\_T(r; L) \- H\_T(r; L \\cup {c})\]\$\$

* One-step lookahead option value (\$\\lambda\_g \\in \[0, 1\]\$; \$\\lambda\_g \= 0\$ in elimination matches):

\$\$Q\_g(\\text{pick } c) \= V\_{\\text{now}}(c) \+ \\lambda\_g \\cdot (\\Delta H\_O(c; L) \- \\Delta H\_T(c; L))\$\$

\$\$Q\_g(\\text{ban } c) \= V\_{\\text{opp}}(c \\mid \\text{state}) \- V\_{\\text{opp}}(\\text{next best alternative})\$\$

* Explicit If/Then counter-strategy impact:

\$\$\\text{Impact}(c \\mid O) \= p\_{\\text{EB}}(O \\text{ wins} \\mid c \\in O) \- p\_{\\text{EB}}(O \\text{ wins} \\mid c \\notin O)\$\$

\$\$\\Delta\_{\\text{order}} \= (V(P\_1) \- V(P\_2, P\_3)) \+ (V(P\_4, P\_5) \- V(P\_6)) \- \\Delta\_{\\text{counter}}(P\_{10})\$\$

## **Slice 5 — Post-Playtest Macro Context (Objective Odds Completed)**

* Completed Objective Odds: strategic conversion probability partitioned across `netWorth` differentials:

\$\$P(\\text{Win} \\mid o, b) \= \\frac{W(o, b)}{n(o, b)}, \\quad b \\in {\\text{Ahead: } \\Delta G\_o \> \\tau, \\text{ Even: } \|\\Delta G\_o\| \\le \\tau, \\text{ Behind: } \\Delta G\_o \< \-\\tau}\$\$

* Team playstyle duration distribution and late-game resilience:

\$\$z\_T \= \\frac{\\bar{T}*{\\text{team}} \- \\mu*{\\text{league}}}{\\sigma\_{\\text{league}}}, \\quad \\text{WR}\_{30+} \= \\frac{W(T \\ge 30\\text{m})}{n(T \\ge 30\\text{m})}\$\$

* Two-dimensional Gaussian Kernel Density Estimation (KDE) for jungler positioning:

\$\$f(x, y) \= \\frac{1}{N h^2} \\sum\_{i=1}^N \\frac{1}{2\\pi} \\cdot \\exp\\left(-\\frac{\|(x, y) \- (x\_i, y\_i)\|^2}{2h^2}\\right)\$\$

## **Slice 6 — Placeholder Superseded by Live Team Balance**

* The standalone Scaling Power Curve is deferred and not a roadmap deliverable. Use **Live Team Balance — Implemented Pre-Playtest** for the additive model; the legacy equations below are retained only as historical design notes, not an implementation specification.

* Regularized multi-snapshot logistic regression across timestamps \$t \\in {10, 15, 20, 25, 30, 35}\\text{m}\$:

\$\$P(y\_g \= 1 \\mid x\_g, z\_{g,t}) \= \\sigma(\\beta\_0^{(t)} \+ x\_g^T \\beta\_{\\text{champ}}^{(t)} \+ z\_{g,t}^T \\gamma^{(t)}), \\quad \\sigma(u) \= \\frac{1}{1 \+ e^{-u}}\$\$

\$\$\\text{Loss} \= \-\\sum \\left\[ y\_g \\ln(\\hat{p}\_g) \+ (1 \- y\_g) \\ln(1 \- \\hat{p}*g) \\right\] \+ \\frac{\\lambda}{2} \|\\beta*{\\text{champ}}^{(t)}\|\_2^2\$\$

* Symmetric signed composition vector \$x\_g \\in {-1, 0, \+1}^C\$ (+1 Blue selection, \-1 Red selection) guarantees side symmetry. At evaluation, control variables \$z\_{g,t}\$ are evaluated at zero to isolate pure champion power curves from snowball effects.  
* 95% confidence variance bands computed via the regularized Hessian inverse \$\\Sigma\_t \= (X^T W X \+ \\lambda I)^{-1}\$:

\$\$\\sigma(\\eta\_t \\pm 1.96 \\sqrt{x^T \\Sigma\_t x})\$\$

* Live pick impact delta:

\$\$\\Delta\\text{WR}*k \= p*{\\text{draft}}(t \\mid \\text{after pick } k) \- p\_{\\text{draft}}(t \\mid \\text{before pick } k)\$\$

## **Slice 7 (Stretch) — Champion Embeddings & Replacement Finder**

* Normalized feature embeddings \$v\_c\$ derived across role distribution, temporal scaling coefficients \$\\beta\_c^{(t)}\$, pick/ban priority, and co-occurrence patterns:

\$\$\\text{sim}(c\_1, c\_2) \= \\frac{v\_{c1} \\cdot v\_{c2}}{\|v\_{c1}\|*2 \\cdot \|v*{c2}\|\_2}\$\$

# **9\. Implementation Status & Scope (Dec 22, 2026\)**

## **Dec 22 QA / Audit Update**

* **Enemy Pick Order Habits:** Uses global `P1–P5` / `P6–P10` buckets; each role's own observed `n` is the denominator, and the shares render as a 100% stacked bar.
* **Safe Openers / Jungler Heatmap:** Captions identify Safe Openers as a blind-pick proxy, not observed blind-pick results, and pre-15 heatmap kills / skirmishes as a location proxy, not proof of fight initiation. Role-game denominators, enemy-slice coverage, selected heatmap slice, and zero-game states are disclosed.
* **Brief (`BriefView.tsx`):** Common-pick Fearless checks apply the combined cross-team lock set to both teams' pools; `picks.length === 10` gates the `Final` balance label and complete `10 picks` assessment.
* **Series invalidation (`App.tsx`):** Editing a game with later progress prompts for confirmation; continuing clears dependent later-game drafts, results, and notes together.

## **Implemented — Slices 1–3, Slice 3.5 & Pre-Playtest Features**

* Draft workflow, role inference, opponent scouting, BP1/BP2 tendencies, duos, expected-delta Blindability, response patterns, and Objective Odds are implemented. The global year filter and synthetic demo fallback remain part of the shipped workflow.
* Slice 3.5 Draft Cockpit, Fight Tendency, and Live Team Balance are implemented as described above; the Dec 22 audit fixes are complete, while broader browser QA and commit remain open. Slice 4 Fearless Lookahead is not complete.
* **Prep (`web/src/components/PrepView.tsx`):** Enemy ban labels are `Most Banned | Most Faced`; Objective Priority compares with the same-state league baseline. `Safe Openers` is present: one shared-engine candidate per role, up to three in the detail, with Team / Meta and Flex plus enemy made-ban or role-pool matchup chips. Ban risk requires top-five combined `bp1_made` / `bp2_made`, at least 10% of enemy slice games and at least 10 enemy games; Shared requires 2 role-pool games, or 1 for 2026 with fewer than 20 enemy games. No enemy slice sample means no matchup chip. The second modal tab, `Resilience (q_covered)`, preserves the scatter, `Show unavailable`, and `Show math inputs`.
* **Brief:** `web/src/components/BriefView.tsx`, `JunglerHeatmap.tsx`, `web/src/lib/damageType.ts`, `etl/build_jungler_heatmap.py`, and `etl/test_jungler_heatmap.py` implement the view; `BriefPlaceholder.tsx` is deleted. Champion composition uses a static `AD | AP | Hybrid | Tank / Utility` classification, not observed damage. The balanced two-column activity row places Fight Tendency and Active Verified Kit Synergies on the left and a horizontal card with a 248px heatmap, controls, legend, status, and readouts on the right.
* **Heatmap:** Pre-15-minute (`<= 900s`) jungler kill involvement is exported as a 56×56 Gaussian KDE; intensity is normalized within each selection, not comparable as absolute event volume. Lineup positions use Blue JGL `(0.26, 0.46)` and Red JGL `(0.74, 0.54)`; objective readouts include `Grubs vs. Drakes`, with an honest zero-game empty state. A `POST-GAME BRIEF` divider precedes Fearless Eliminated, Series Notes, `Save Note`, and `Copy Brief`; Bo3 / Bo5 clinch and the 2026 First Selection handoff are supported.

## **Remaining QA & Operations Items — Current Snapshot**

* **Browser QA:** Remaining checks include `d2` hover stutter; `d3` side panels / bans / double rotations; `b3` jungler heatmap; `g1` G1→G2 carryover and New Series reset; `g2` Response Patterns modal and P6 notice; and `g4` typography floor and Riot disclaimer. The InfoTip overhaul is complete.
* **Licensing / hosted data:** The Cloudflare deployment is live behind the custom server-side password gate. Ask organizers via official Discord whether pre-computed, non-reconstructible summary aggregates are permitted on the hosted site; the gate does not resolve the license question, and local execution remains the default.

# **10\. Prioritized Roadmap & Scope Discipline (→ Jan 12, 2027\) -- OUTDATED BY 22/12 **

The order below is the pre-playtest gate: live draft decision support comes before Diamond+ validation. Items are planned unless explicitly marked implemented or completed.

## **Execution Phases**

1. **Implemented — Slice 1–3 + Objective Odds.** Browser QA, the math audit, and commit remain open.
2. **Implemented — Slice 3.5: Live Cockpit UX.** Board-native turn flow, Live Context Strip, and role-aware response patterns; QA remains open.
3. **Implemented — Fight Tendency + Live Team Balance.** Pre-playtest features are live in the current worktree.
4. **Pre-playtest — Slice 4: Fearless Lookahead.** `Save / Burn / Ban`, depth shift, `If/Then`, and `λ_g = 0` in elimination games; integrate into the Live Context Strip.
5. **Gate — Diamond+ Playtests.** Begin only after the above pre-playtest work is ready.
6. **Post-playtest — Slice 5.** Remaining Jungle Proximity %, `GD@15` / `CSD@15`; the Brief jungler heatmap is implemented.
7. **Polish & Cleanup.** `web/src/App.css` pass and playtest fixes. The standalone Slice 6 Scaling Power Curve placeholder is replaced by the Live Team Balance cross-reference above.

# **11\. Diamond+ User Study Protocol, Interview & Scorecard**

Run as a 35–40 minute moderated session with 3–5 high-elo (Diamond+) testers or amateur/collegiate coaches using concurrent think-aloud: "Narrate what you're looking at and expecting before you click; I won't guide you unless you're completely stuck." Avoid naming specific button labels when reading tasks aloud so you test discoverability rather than instruction-following.  
Run only after the pre-playtest roadmap gates are ready, including Slice 4 and its `If/Then` callouts.

## **11.1 Session Timeline & Metrics to Log**

1. **0–5 min:** Pre-task context (Q1–Q2), before showing the screen.  
2. **5–25 min:** Tasks 1 → 3 (silent observation \+ gentle "what are you thinking?" prompts only).  
3. **25–40 min:** Post-task interview (Q3–Q10) while keeping the Draft Cockpit open for pointing.  
4. **Log silently per task:** Completion status (Unassisted / With nudge / Fail) · Slips (mistaking ban for pick, clicking Reset instead of Undo, mixing up Blue/Red) · Hesitations \> 5s · Exact skeptical quotes ("no shot...", "wait why...").

## **11.2 The 3 Moderated Tasks**

### **Task 1 · Pre-Match Setup & First-Selection Scouting (Reflective Mode · \~6–7 min)**

**Read aloud:**  
*"You're prepping Cloud9 Kia for a Best-of-5 against Fnatic. Under the 2026 First Selection rule, Fnatic chose Blue Side, so Cloud9 Kia takes Red Side and chooses First Pick. Configure the series that way. Then, using 2026 data only, name two champions you'd seriously consider banning in Phase 1 against Fnatic—and tell me whether you actually trust the numbers enough to act on them."*

5. **What it tests:** Side vs. pick-order mental model (decoupling Red Side from 2nd Pick), discovering Swap Sides and the Bo5 Series Preview, spotting the 2026 Only vs. All toggle before reading stats, and checking raw n/N counts and baselines rather than trusting raw percentages blindly.  
6. **What to observe:** Do they accidentally leave Fnatic picking first? Do they notice Fnatic's smaller 2026 sample size (38 games in 2026 vs. 78 in 2025\) unprompted?  

### **Task 2 · Live Draft Execution Under Light Pressure (Operational Mode · \~8 min)**

**Read aloud:**  
*"Now run Game 1 live with me acting as the enemy coach. I'll call out Fnatic's picks and bans as we go—aim to lock each action within \~25 seconds so it feels like draft comms. Halfway through Pick Phase 2, I'll interrupt you with a quick correction. When we finish all 20 slots, record Blue Side winning Game 1."*

8. **Scripted interruption (right after they lock Pick 7 or Pick 8):** "Actually wait—my bad, we misclicked that last champion. Undo just that one and swap it to \[different unbanned champion\]."  
9. **What it tests:** Team-axis scanning (Blue left / Red right), ban vs. pick signifiers under time pressure, board-native active-turn cues when Red picks first, Undo vs. Reset Game separation, and error recovery before recording the winner.
10. **What to observe:** Any hesitation between banning vs. picking? Did they check the mode banner or look straight at the champion list? Did they misclick Reset Game or pause noticeably before committing Won G1?

### **Task 3 · Fearless Game 3 Pivot & Evidence Back-Check (Projection Mode · \~8–10 min)**

**Read aloud:**  
*"Start Game 2 and blaze through a full draft (you can pick fast meta champs)—at the end, mark Red Side winning Game 2 so the series is tied 1–1. Now enter Game 3, where 30 champions are unavailable (20 previously picked plus 10 fresh bans). Without leaving the app or taking notes outside it:*  
*1\. Tell me which ADC/Bot and Mid champions are already burned from the series.*  
*2\. Explain one way Fnatic's options or priorities look different now compared to Game 1\.*  
*3\. Pitch one concrete pick or ban plan for Cloud9 Kia's Game 3—and point to the exact stat in the app backing it up."*

11. **Bonus verbal probe:** "Forget 1–1 for a second—suppose Cloud9 Kia were down 0–2 instead. How would that change the way you'd use what's on screen right now?" (Tests whether Elimination Game urgency registers intuitively.)  
12. **What it tests:** Recognition-over-recall on the circular-icon Fearless Locked strip (lane grouping \+ flex tooltips), distinguishing LOCKED · G1/G2 from reset BANNED tags in the Champion Picker, G1–G2 vs. G3–G5 Fearless Depth Shift clarity, and expandable math / If-Then coaching usefulness.

## **11.3 The 10-Question Semi-Structured Interview**

*Questions 6, 9, and 10 are intentionally worded to bypass friend-politeness bias.*  
**A · Real Prep Habits (Before Showing the App)**

13. 1\. Walk me through the last time you prepped a draft for a competitive match (Clash, scrims, flex stack, or tournament). What tabs, tools, or notes did you actually keep open, and where did you lose the most time?  
14. 2\. In a real Bo3 or Bo5 Fearless series, how does your drafting brain actually change between Game 1 and Games 3–5 compared to standard draft?

**B · Usability, Visual Hierarchy & Mental Model (Immediately After Task 3\)**

15. 3\. At any point during the draft, did you lose track of whose turn it was, whether you were banning or picking, or which side had First Pick? Walk me back to the exact second that happened.  
16. 4\. Think about scanning the Fearless Locked row in Game 3: how quickly could you tell what was gone per lane—and did the icon-only layout ever make you hover, double-check, or wish something else was visible (like flex roles or which game it got picked)?  
17. 5\. Without clicking anything right now, look at the Draft Cockpit: what did your eyes hit first, and what part made you actively hunt around the screen? (Follow-up: Did any box look clickable that wasn't—or vice versa?)

**C · Skepticism, Data Honesty & Anti-Black-Box Trust**

18. 6\. Point to one specific stat, tag, or suggestion you saw today that made you immediately think "no shot, that's bait"—or feel uneasy trusting it. What triggered that reaction?  
19. 7\. Did seeing the raw record (n/N), side baseline, and 2026 Only toggle change how much you trusted a number—and what real-world context was still missing that would make you override it (e.g., patch shift, roster change, player nerves, scrims)?  
20. 8\. Suppose instead of showing raw counts and baselines, the app had simply displayed a headline like "Draft Score: 84/100 — Lock Orianna". How would that change the way you'd use it in voice comms with teammates or a coach?

**D · Gaps & Ruthless Cut Test**

21. 9\. Imagine 2 minutes are left before loading into Game 3 right now. What is the one question you'd still alt-tab to gol.gg, Leaguepedia, OP.GG, or a spreadsheet to answer?  
22. 10\. If you had to take this into your team's next Bo5 but could only keep two parts of the whole app and had to delete everything else, which two stay—and which one feels like pure clutter?

## **11.4 Fillable Per-Participant Scorecard Template (Duplicate per Tester)**

| Field | Entry |
| :---- | :---- |
| **Participant ID / Handle** | \[P1 — \] |
| **Peak Rank & Main Role(s)** | \[e.g., Diamond II · Jungle/Support\] |
| **Competitive / Coaching Exp.** | \[e.g., Clash / Collegiate / Scrims\] |
| **Build / Slice Tested** | \[e.g., Slice 4 / Local Real JSON vs. Synthetic Demo\] |
| **Date & Session Length** | \[YYYY-MM-DD · \_\_ min\] |
| **Moderator / Notes Link** | \[ \] |

**Task Performance Log**

| Task | Status | Slips / Errors | Hesitations \> 5s | Key Quotes / Observations |
| :---- | :---- | :---- | :---- | :---- |
| **Task 1 · Setup & First Selection (2026 Only)** | \[ \] | \[ \] | \[ \] | \[ \] |
| **Task 2 · Live G1 Draft \+ Undo Correction** | \[ \] | \[ \] | \[ \] | \[ \] |
| **Task 3 · Fearless G3 Pivot & Evidence Back-Check** | \[ \] | \[ \] | \[ \] | \[ \] |
| **Bonus Probe · Down 0–2 Elimination Mindset** | \[ \] | \[ \] | \[ \] | \[ \] |

**Interview Notes Capture**

| Question | Topic | Summary / Verbatim Quote |
| :---- | :---- | :---- |
| **Q1** | Current prep tools & biggest time sink | \[ \] |
| **Q2** | Real Fearless shift (G1 vs. G3–G5) | \[ \] |
| **Q3** | Turn / action / first-pick confusion | \[ \] |
| **Q4** | Fearless Locked icon-only scan speed | \[ \] |
| **Q5** | First eye-fixation, hunt spots, affordances | \[ \] |
| **Q6** | Biggest "no shot, that's bait" stat/claim | \[ \] |
| **Q7** | Trust impact of n/N, baseline, 2026 toggle \+ missing context | \[ \] |
| **Q8** | Raw evidence vs. "Draft Score: 84/100" | \[ \] |
| **Q9** | One question still forcing an alt-tab | \[ \] |
| **Q10** | Keep 2 / Cut 1 clutter | \[ \] |

**Participant Triage Summary:**

23. **Two features to KEEP:** \[ \]  
24. **One feature flagged as CLUTTER / CUT:** \[ \]  
25. **Top missing external-tab question (Q9):** \[ \]  
26. **Highest-risk misleading or distrusted stat (Q6):** \[ \]

## **11.5 Cross-Tester Synthesis Log (3–5 Sessions)**

Testing 3–4 Diamond+ players typically surfaces \~80% of glaring workflow snags and misleading statistics before final polish.

| Participant | Quote / Slip / Friction | Slice / HCI Root Cause | Decision | Target Slice |
| :---- | :---- | :---- | :---- | :---- |
| **P1** | \[ \] | \[ \] | \[ \] | \[ \] |
| **P2** | \[ \] | \[ \] | \[ \] | \[ \] |
| **P3** | \[ \] | \[ \] | \[ \] | \[ \] |
| **P4** | \[ \] | \[ \] | \[ \] | \[ \] |
| **P5** | \[ \] | \[ \] | \[ \] | \[ \] |

# **12\. Known Risks & Agent Working Rules**

## **Strategic Risk Register**

* **Time Constraints vs. Scope Creep:** 24 days remain until deadline. Shipping four rock-solid, fully integrated workflows creates far more competitive impact than seven unstable ones.  
* **Sample Sparsity:** Filtering by 2026 Only reduces the corpus to 444 games, creating data holes when slicing by team, role, and Game 3–5 states. Denominators must always be visible; low-\$n\$ values must use visual desaturation.  
* **CSS Structural Bloat:** The large volume of CSS overrides in `App.css` presents layout regression risks. New views require modular encapsulation.  
* **Licensing Enforcement:** Public demo environments must default to synthetic mock data unless hackathon organizers explicitly permit pre-aggregated analytical tables.

## **Rules of Engagement for Coding Agents**

* **DATA SECURITY:** Under no circumstances commit `*.zst`, `*.jsonl`, `data/raw/`, or `web/public/data/*.json` to version control.  
* **ASSET INTEGRITY:** Never commit Riot raster art files to git. Resolve assets dynamically via Data Dragon with graceful monogram fallbacks.  
* **ROLE ROBUSTNESS:** Never map player roles based on raw `players[]` index order.  
* **TEMPORAL INTEGRITY:** Omit Atakhan, Blood Roses, and Feats of Strength from all objective logic. Always provide a prominent `2026 Only` toggle, and default jungler heatmaps to 2026 game timers.  
* **VISUAL DISCIPLINE:** Adhere strictly to orthogonal channels: Color corresponds exclusively to Team/Side identity; Shape conveys Action classification; Border/Fill signals Interactivity state.  
* **ANTI-BLACK-BOX CONTRACT:** Surface raw sample counts (\$n/N\$) and explicit comparison baselines beside every computed statistic. Treat composite scores as inspectable heuristics with expandable formulas, never unquestioned directives.  
* **VALIDATION GATES:** Prior to every push or code handoff, verify that `pytest` passes in `etl/` and that `npm run build` and `npm run lint` execute with zero errors in `web/`. Stop execution before staging or committing unless explicitly authorized.

