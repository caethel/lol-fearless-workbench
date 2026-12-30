# **Fearless Oracle — LoL Fearless Draft Workbench: Project Spec & Findings**

* **Status:** Current app and data-handling reference; updated December 30, 2026.
* **Competition:** Cloud9 × JetBrains Hackathon 2026 — Category 2 (LoL): Macro Scouting & Draft Management System.
* **Repository:** [github.com/caethel/lol-fearless-workbench](https://github.com/caethel/lol-fearless-workbench).
* **Stack:** Python 3.10 ETL (`etl/`, `zstandard`, `pytest`) · React, Vite, TypeScript (`web/`).
* **Data boundary:** The GRID starter repository is external to this repository. This document contains no raw GRID match records.

# **1. Product Purpose & Principles**

Fearless Oracle is a League of Legends opponent-scouting and Hard Fearless series workbench. It combines historical team and champion tendencies with a manual draft board and series-state tracking; it is a coaching aid, not an automated pick recommender or game-outcome predictor.

The product favors inspectable evidence over opaque scores: show sample sizes and denominators where available, expose comparison baselines and calculation notes, and label proxies and low-coverage results. Coaches must combine this evidence with current-patch knowledge, player mastery, roster context, and scrim information.

# **2. Current App Workflows**

The app has four workflow views (the header tabs are labeled **Prep**, **Draft**, **Brief**, and **Series**):

| View | Current behavior |
| :---- | :---- |
| **Setup & Scouting (Prep)** | Select teams, series format, year slice, side, and first-selection choice. Review role pools, pick/ban tendencies, safe-opener/blind-pick proxies, objective context, and team fight tendencies when the corresponding data is available. |
| **Draft Cockpit (Draft)** | Manually enter the 10 picks and 10 bans for each game. Side and first-pick order are independent; assign or revise pick roles, track current-game bans and series Fearless locks, and inspect live context and champion-pool lenses. The board does not run an external tournament timer. |
| **Pools & Brief (Brief)** | Review a completed draft’s team balance, fight tendencies, verified kit-synergy context, champion composition tags, and jungler activity heatmap when data is available. Record the game winner, notes, and the next game’s first-selection handoff; copy the brief. |
| **Series** | Review recorded Fearless locks, comfort picks removed across either team, the still-open high-presence pool, and remaining role-pool depth. This is a series-state view, not a series-result prediction. |

The current scope is these four workflows. The app does **not** implement the previously proposed `Save / Burn / Ban` lookahead, explicit `If/Then` counter-strategy engine, standalone scaling curve, champion embeddings, lane-proximity metric, or `GD@15` / `CSD@15` reports; do not describe these as shipped features.

## **2.1 Data Sources and Local Run Path**

The current working-tree README links a Vercel-hosted synthetic-data demo and documents the local frontend path (`cd web`, `npm install`, `npm run dev`). Without local aggregates, the app uses its labeled synthetic demo data. For authorized local GRID processing, the README points to the external starter repo (or `STL_DATA_DIR`) and `python3 etl/build_slice1.py`.

At runtime, the app requires `/data/champions.json`, `/data/teams.json`, and `/data/meta_summary.json` for the local-data source. `objectives.json` and `slice3.json` are optional for that load; team profiles and objective priority are fetched separately and can be absent. The **Load Bundle** control reads the three required JSON files and optional `objectives.json` / `slice3.json` in browser memory only; it does not upload data to the server. Missing core data selects the synthetic fallback.

# **3\. Legal, Data Licensing & IP Compliance (Hard Guardrails)**

## **3.1 Original Code and GRID Data License**

* The root `LICENSE` is MIT and applies to the project's original code and documentation; it does not license GRID data or Riot Games assets.
* GRID match data and covered derivatives remain governed by the separate proprietary Sky's The Limit 2026 — Cloud9 × JetBrains Hackathon Data License. The public code repository is not a license to redistribute that data. Follow the source license's restrictions on access, redistribution, commercial use, and use after its term ends.
* **Never commit or publish** raw `*.zst` / `*.jsonl` files, `data/raw/`, or GRID-derived `web/public/data/*.json` aggregates. Keep source data in the external starter repo; do not paste raw files or records into documentation, issues, or chat.
* The current working-tree README describes its Vercel demo as synthetic. `web/worker.ts` and `web/wrangler.jsonc` also provide a password-gated Cloudflare Worker option; this is separate deployment configuration, not evidence that the README's Vercel URL uses that Worker. Hosting or password-gating does not grant permission to publish GRID aggregates.

## **3.2 Riot Games Assets & Legal Jibber Jabber**

* **Asset Boundaries:** Category 2 provides GRID esports data exclusively and does not grant bundled Riot artwork.  
* **Dynamic Portrait Resolution:** `web/src/lib/championIcons.ts` resolves portraits dynamically at runtime via Riot Data Dragon APIs:
  `https://ddragon.leagueoflegends.com/api/versions.json` → `cdn/{version}/data/en_US/champion.json`  
  Image URLs use `cdn/{version}/img/champion/{filename}`; names and keys are normalized and the lookup is cached in memory and session storage. No local portrait asset directory is used.
* **Fallback Strategy:** `web/src/components/ChampionPortrait.tsx` renders a 2-letter monogram while loading or on failed / unmapped images.
* **Legal notice status:** The current working-tree README contains the full Riot non-endorsement / trademark disclaimer and a separate Legal Jibber Jabber attribution. The current app footer contains the shorter Legal Jibber Jabber attribution and non-endorsement notice, not the full trademark disclaimer; the public README has not yet received the local legal-copy update.

## **3.3 Devpost Submission Hygiene**

* Submission requires a public GitHub, GitLab, or Bitbucket repository with source, assets, and run instructions, plus a root open-source license file (`LICENSE`, `LICENSE.md`, or `LICENSE.txt`). The current worktree has a root MIT `LICENSE` and a README local-run path; confirm those changes are published before submission.
* `.idea/`, `.junie/`, and `.air/` are optional supporting evidence. If committed, sanitize machine-specific paths, tokens, and environment secrets; never include private IDE state such as `workspace.xml` or shelves.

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
* **Patch Segmentation:** Match records omit an explicit engine patch string. The global competition year (2025 vs. 2026\) serves as the primary temporal partition.  
* **First Selection Rights:** The 2026 Right of First Selection mechanic is not encoded as an explicit flag; turn priority must be extracted from the raw draft event timestamps.  
* **Array Instability:** In-game `players[]` arrays are unordered across 32 of 51 sampled series. Telemetry-based role inference must supersede array index lookups.  
* **Dragon Accounting:** Canonical elemental drake tallies must be parsed directly from objective states without double-counting generic `slayDragon` trigger events.  
* **Sample Size Constraints:** Isolating 2026 Only (444 games) by specific team, role, and Fearless G3–G5 produces sparse distributions. Observational stage winrates must be surfaced with raw counts.

## **4.1 ETL and Data-Audit Rules**

* Use Python 3.10 and `zstandard` streaming with `read_across_frames=True`; do not use `compression.zstd`. Read from `STL_DATA_DIR` (default `../stl-hackathon-2026-grid-starter`) and write only derived summary JSON files to `web/public/data/` for local use.
* Reverse `team-!picked-character` and `team-!banned-character` rollback events before resolving the final draft. Treat sessions in series `2885343` separately; Session 2 is invalid and must not be merged into Session 1.
* Do not infer roles from the position of entries in `players[]`. Use telemetry-based role inference and preserve uncertainty; `MIN_FLEX_SHARE = 0.10` reduces false flex signals but does not repair role-attribution errors.
* Use `clock.currentSeconds` for event timestamps and skip `ticksBackwards` events. Normalize champion keys across spacing, apostrophes, and punctuation before joins or lookups.
* Validate draft-event rollback counts and the ten final picks per game. Keep event/profile coverage differences visible rather than assuming a missing cache entry explains itself.

# **5. Year Slices and Patch 26.1 Data Policy**

## **5.1 Global Year-Filter Toggle**

* The UI offers `2026 Only` and `All (25–26)` slices for supported scouting and pool views. This is a year filter, not a user-adjustable recency-weight parameter. The feed does not provide a reliable engine patch string, so year is a coarse temporal partition rather than exact patch segmentation.

## **5.2 Deliberately Excluded Mechanics (Removed in Patch 26.1 — Jan 8, 2026\)**

* **Atakhan (all variants):** Exclude from objective metrics and interfaces because it was removed in Patch 26.1. Where relevant, explain the omission rather than implying zero observations.
* **Other removed systems:** Exclude Blood Roses, Feats of Strength, and post-Baron map corruption from 2026 objective analysis.

## **5.3 Materially Changed Mechanics**

* Patch-sensitive timing and objective behavior should not be inferred from year alone. The currently shipped macro panels use their documented 2025/2026 aggregates; the app does not implement the former proposed timer normalization or lane-proximity analysis.
* The 2026 Right of First Selection mechanic decouples map side from pick precedence. The app models the user's selected side/order handoff; the source feed does not expose a dedicated flag for this mechanic.

# **6\. HCI Architecture & Visual Grammar**

## **6.1 Reflective Setup and Manual Draft Workflow**

* **Setup & Scouting** is the reflective stage for choosing teams, format, year slice, map sides, first-selection choices, and reviewing historical context.
* **Draft Cockpit** is a manual operational board with visible action order, phase groups, side identity, champion availability, role assignment, and series Fearless locks. It has no tournament timer or server-synchronized draft clock.

## **6.2 Strict Orthogonal Visual Channels**

| Visual Channel | Assigned Dimension | Systematic Encoding Rules |
| :---- | :---- | :---- |
| **Color (Hue)** | Team / Side Identity | **Cyan (`#06B6D4` / `#0891B2`)** \= Blue Side.**Coral (`#F43F5E` / `#E11D48`)** \= Red Side.**Neutral Slate (`#64748B`)** \= System elements and Fearless lockouts. Team hues are never repurposed for phase state. |
| **Shape & Treatment** | Action Classification | **Bans** \= Compact square, desaturated portrait tokens with a red edge and slash.**Picks** \= Prominent vertical hero cards with role markers.**Fearless Locks** \= Desaturated circular portrait icons. |
| **Border & Fill** | Interactivity State | **Solid Fill** \= Read-only information pills (e.g., `BLUE TO BAN`, `Bo5`).**Crisp Border \+ Hover** \= Interactive buttons and selectable cards.**Luminescent Pulse** \= Reserved exclusively for the single active draft turn slot. |
| **Horizontal Axis** | Side Orientation | **Left Column** \= Blue Side (3+2 ban rows stacked above B1–B5).**Right Column** \= Red Side (3+2 ban rows stacked above R1–R5). |
| **Board-Native Turn State** | Draft Chronology | Active slots, phase groupings, and quiet step numbers communicate the current action directly on the board; never infer First Pick from Blue/Red side. |

## **6.3 Current Layout and Evidence Presentation**

* Keep the board, searchable champion selector, role controls, and series lockout state legible across supported viewport sizes; do not document fixed proportions or typography values as product requirements.
* Keep side identity consistent (Blue left, Red right on the draft board), separate pick and ban treatments, and visibly distinguish the active turn from completed and future slots.
* Present evidence with its denominator/sample size and the applicable baseline where the data supports them. Mark heuristic ranks, estimates, and missing samples as such; provide calculation details where the UI exposes them.

## **6.4 Live Draft Context**

The Draft view combines the board with role-aware champion selection, historical pick/ban lenses, blind-pick proxies, response patterns, duo context, and Fearless availability. Suggestions change with the active draft state; they are descriptive evidence and heuristics, not prescribed actions. The series lockout strip identifies picks already burned in prior games; current-game bans are separate from Fearless locks.

# **7. Current Coaching Context and Interpretation Limits**

| Feature | Current behavior | Interpretation limit |
| :---- | :---- | :---- |
| **Draft scouting** | Role pools, BP1/BP2 ban tendencies, pick-order patterns, response patterns, and verified duo records. | Observed professional match history is not a patch-specific guarantee or causal counter claim. |
| **Safe Openers / Blindability** | Shared ranking logic uses role win-rate confidence, sample volume, and flex availability to rank viable openers. | Proxy based on role results; not a measured blind-pick win rate. |
| **Fight Tendency** | Team fight rates by game phase and game-state bucket, with exposure and sample context. | Describes observed team/game behavior; not an isolated player or roster skill score. |
| **Objective Odds / Priority** | Historical conversion and objective-control context, when corresponding aggregates are loaded. | Observational conditional rates; sparse buckets can be unstable and are not predictions. |
| **Live Team Balance** | Additive early-lead and late-conversion baselines with deterministic composition checks. | Not a calibrated series win probability; omits draft interactions, player skill, and current-patch strength. |
| **Jungler heatmap** | Pre-15-minute jungler kill-involvement locations, normalized within a selected view. | Location proxy, not proof of fight initiation; normalized intensity is not absolute event volume. |
| **Series pools** | Recorded locks, comfort-pick eliminations, remaining high-presence and role pools. | Current series state and historical pool context, not a game-result prediction. |

# **8. Current Method and Interpretation**

* **Safe opener / blind-pick ranking:** Uses role-level professional win-rate confidence, sample volume, and role-flex availability. It has no measured blind-pick outcome field; describe it as a proxy, not a blind-pick win-rate prediction.
* **Response patterns and duos:** Report observed historical choices and records with the relevant sample and comparison context. Association is not proof that a champion causes a win or is a direct counter.
* **Objective context:** Objective Odds and Objective Priority summarize observed historical outcomes and control when their aggregates are available. They are descriptive summaries, not forecasts for an upcoming match.
* **Live Team Balance:** Additive early-lead and late-conversion baselines provide draft context. They are not calibrated win probabilities and do not model all champion interactions, player differences, or current-patch strength.
* **Jungler heatmap:** Pre-15 kill involvement is spatially smoothed and normalized within the selected display. It indicates observed locations, not initiation or absolute event frequency.
* **Series view:** Pool counts and Fearless eliminations describe recorded series state and historical role pools; they do not prescribe save/burn decisions or predict future picks.

# **9. Submission Requirements and Repository Audit**

## **9.1 Submission Checklist**

* Submit a public GitHub, GitLab, or Bitbucket repository containing the project source, required assets, and clear run instructions.
* Keep a root open-source license file. The root `LICENSE` is MIT for the original project code; it does not license GRID-derived data or Riot Games assets.
* IDE configuration is optional supporting evidence. If included, check it for machine-specific paths, tokens, and environment secrets; do not include private workspace or shelf state.
* Do not publish raw GRID inputs or derived summary JSON files. A public code repository and a password gate do not change the separate GRID data-license terms.

## **9.2 Repository Check (December 30, 2026)**

* The configured GitHub repository, [`caethel/lol-fearless-workbench`](https://github.com/caethel/lol-fearless-workbench), is publicly reachable and contains the source tree, frontend assets, and a root MIT `LICENSE`. Its current public README documents the ETL but does **not** contain the current working-tree frontend run steps or Vercel demo link; publish the README update to satisfy the run-instructions requirement.
* The tracked support configuration includes `.idea/` and `.junie/guidelines.md`; no `.air/` directory is tracked. A basic scan of tracked `.idea` files found no obvious absolute machine paths or secret-like strings. `.idea/workspace.xml` is ignored, not tracked; no shelf files are tracked.
* The last Git status and tracked-file audit found no raw `*.zst` / `*.jsonl`, `data/raw/`, `etl/.cache/`, or `web/public/data/*.json` files in the repository status or index.
* **Publication is still pending for this worktree:** `README.md`, `LICENSE`, `web/wrangler.jsonc`, and this specification have local modifications that are not committed. The public remote currently points to the existing `main` commit; it does not yet contain these worktree edits. No commit was made as part of this audit.

## **9.3 Recheck Before Publishing**

* Review `git status --short --untracked-files=all` and the staged file list. Never stage raw inputs, cache outputs, GRID summary JSON, `.idea/workspace.xml`, or `.idea/shelf/`.
* Reconfirm that the repository URL remains public and that the submitted commit contains the README run path, root license, source, and required non-GRID assets.
* For application changes, run the relevant ETL tests and frontend checks before submission. This documentation-only update does not include a new test result.
