# LoL Fearless Draft Workbench
For architecture, data-audit caveats, LICENSE.md rules, Patch 26.1 exclusions, HCI visual grammar, and roadmap scope, read `docs/PROJECT_SPEC.md` before planning non-trivial changes.

## External Data & Organizer Docs (Read First)
Before writing any code that parses GRID esports data, read:
- `../stl-hackathon-2026-grid-starter/README.md`
- `../stl-hackathon-2026-grid-starter/AGENTS.md`

## Hard Rules
- Never copy, commit, or paste raw GRID files (`*.zst`, `*.jsonl`) into this repo or chat.
- Python scripts read from `STL_DATA_DIR` (default `../stl-hackathon-2026-grid-starter`) and write only small summary JSON files into `web/public/data/`.
- Frontend lives in `web/` (React + TypeScript + Vite + Tailwind v4). 
- Local Python is 3.10: use `zstandard` with `read_across_frames=True` (never `compression.zstd`).
- Draft ETL must revert `team-!picked-character` and `team-!banned-character` rollbacks, treat series `2885343` sessions separately, and never trust `players[]` order as roles.
- Use `clock.currentSeconds` (skip `ticksBackwards`) for timestamps and normalize champion keys across spaces/apostrophes/punctuation.

For architecture, methodology, and statistical caveats, read `docs/PROJECT_SPEC.md` before changing analytics, ETL, or UI copy.
