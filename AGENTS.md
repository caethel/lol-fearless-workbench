# LoL Fearless Draft Workbench

## External Data & Organizer Docs (Read First)
Before writing any code that parses GRID esports data, read:
- `../stl-hackathon-2026-grid-starter/README.md`
- `../stl-hackathon-2026-grid-starter/AGENTS.md`

## Hard Rules
- Never copy, commit, or paste raw GRID files (`*.zst`, `*.jsonl`) into this repo or chat.
- Python scripts read from `STL_DATA_DIR` (default `../stl-hackathon-2026-grid-starter`) and write only small summary JSON files into `web/public/data/`.
- Frontend lives in `web/` (React + TypeScript + Vite + Tailwind v4).
