import csv
import os
from collections import Counter, defaultdict
from pathlib import Path

base = Path(os.environ.get("STL_DATA_DIR", "../stl-hackathon-2026-grid-starter"))
tables = {}
for path in [base / "lol/series.csv", *sorted((base / "meta").glob("*.csv"))]:
    with path.open(encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        columns, rows = reader.fieldnames or [], list(reader)
    name = path.relative_to(base).as_posix()
    tables[name] = (columns, rows)
    print(f"{name}: rows={len(rows)}; columns={', '.join(columns)}")
    if name.startswith("meta/"):
        print(f"  title filter: {'YES (lol)' if 'title' in columns else 'NO'}")
    for col in columns:
        if "date" in col.lower() or col.lower().endswith(("_at", "_seen", "_scheduled")) or col == "scheduled_start":
            dates = [(row.get(col) or "")[:10] for row in rows]
            dates = [d for d in dates if len(d) == 10 and d[4] == d[7] == "-" and (d[:4] + d[5:7] + d[8:]).isdigit()]
            print(f"  {col}: min={min(dates, default='N/A')} max={max(dates, default='N/A')}")

columns, series = tables["lol/series.csv"]
print(f"series: {len(series)}")
statuses = defaultdict(set)
source = "lol/series.csv" if "session_valid" in columns else "meta/games.csv"
for row in tables.get(source, ([], []))[1]:
    if source == "lol/series.csv" or row.get("title", "").lower() == "lol":
        statuses[row.get("series_id", "")].add((row.get("session_valid") or "").strip().lower())
valid, invalid, unknown = {"true", "1", "yes"}, {"false", "0", "no"}, 0
counts = Counter()
for row in series:
    flags = statuses.get(row.get("series_id", ""), set())
    counts["invalid" if flags & invalid else "valid" if flags and flags <= valid else "unknown"] += 1
print(f"session_valid ({source}; invalid if any false): valid={counts['valid']} invalid={counts['invalid']} unknown={counts['unknown']}")

formats = [c for c in columns if c.lower() in {"format", "series_format", "match_format", "best_of", "bestof"}]
for col in formats:
    counts = Counter()
    for row in series:
        value = (row.get(col) or "").lower().replace(" ", "").replace("-", "").replace("_", "")
        counts[next((f"Bo{n}" for n, word in ((1, "one"), (3, "three"), (5, "five")) if value in {str(n), f"bo{n}", f"bestof{n}", f"bestof{word}"}), "other")] += 1
    print(f"{col}: " + " ".join(f"{key}={counts[key]}" for key in ("Bo1", "Bo3", "Bo5", "other")))
if not formats:
    print("series format: NO")
versions = [c for c in columns if "patch" in c.lower() or "version" in c.lower()]
print("series patch/version: " + (", ".join(versions) if versions else "NO"))
for col in versions:
    counts = Counter(row[col] for row in series if row.get(col))
    print(f"{col}: distinct={len(counts)}" + (f"; counts={sorted(counts.values())}" if len(counts) <= 20 else ""))

id_columns = {"teams": {"team_id", "team1_id", "team2_id", "winner_team_id", "latest_team_id", "team_ids"},
              "players": {"player_id"}, "characters": {"character_id", "champion_id"},
              "tournaments": {"tournament_id", "event_tournament_id"}}
ids = {kind: set() for kind in id_columns}
roles, string_ids, display_names, riot_ids = set(), set(), set(), set()
for name, (columns, rows) in tables.items():
    lol_rows = [r for r in rows if "title" not in columns or (r.get("title") or "").lower() == "lol"]
    for col in columns:
        key, path = col.lower(), f"{name}:{col}"
        if key in {"role", "position", "lane", "player_role", "player_position", "primary_role", "primary_position"}:
            roles.add(path)
        if key in {"character_name", "champion_name"} or (name == "meta/characters.csv" and key == "name"):
            display_names.add(path)
        if key in {"riot_id", "riot_character_id", "riot_champion_id", "riotid"}:
            riot_ids.add(path)
        if key in {"character_id", "champion_id", "character_key", "champion_key", "character_slug", "champion_slug"} and any((r.get(col) or "").strip() and not (r.get(col) or "").strip().isdigit() for r in lol_rows):
            string_ids.add(path)
        for kind, fields in id_columns.items():
            if key in fields:
                ids[kind].update(value.strip() for r in lol_rows for value in (r.get(col) or "").split(";") if value.strip())
for kind, values in ids.items():
    print(f"unique {kind} IDs: {len(values)}")
for label, paths in (("player role/position", roles), ("non-numeric character string ID (not necessarily Riot)", string_ids), ("character display name", display_names), ("explicit Riot ID", riot_ids)):
    print(f"{label}: {'YES ' + ', '.join(sorted(paths)) if paths else 'NO'}")