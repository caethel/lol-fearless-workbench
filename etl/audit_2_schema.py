import csv, io, json, os, re
from collections import Counter, defaultdict
from pathlib import Path; from statistics import median
import zstandard
base = Path(os.environ.get("STL_DATA_DIR", "../stl-hackathon-2026-grid-starter"))
with (base / "lol/series.csv").open(encoding="utf-8-sig", newline="") as f:
    cols, rows = (lambda r: (r.fieldnames or [], list(r)))(csv.DictReader(f))
validity = defaultdict(set)
if "session_valid" not in cols:
    with (base / "meta/games.csv").open(encoding="utf-8-sig", newline="") as f:
        for r in csv.DictReader(f):
            if (r.get("title") or "lol").lower() == "lol":
                validity[r.get("series_id", "")].add((r.get("session_valid") or "").lower())
valid = lambda r: bool(flags := ({r.get("session_valid", "").lower()} if "session_valid" in cols else validity[r.get("series_id", "")])) and flags <= {"true", "1", "yes"}
feeds = [base / r["file"] for r in rows if valid(r) and r.get("file") and
         (base / r["file"]).is_file()][:3]
def walk(node, path=()):
    if isinstance(node, dict):
        for k, v in node.items():
            p = path + (k,)
            yield p, v
            yield from walk(v, p)
    elif isinstance(node, list):
        for v in node: yield from walk(v, path + ("[]",))
def sec(v):
    try: return float(v) if ":" not in str(v) else sum(float(x) * 60 ** i for i, x in enumerate(reversed(str(v).split(":"))))
    except (TypeError, ValueError): return None
def med(xs): return f"{median(xs):.1f}" if xs else "NA"
def norm(k): return re.sub("[^a-z]", "", k.lower())
counts, obj, obj_gold, rollback = Counter(), Counter(), Counter(), set(); fields, role_keys, proxy, versions = defaultdict(set), set(), set(), set()
pos_types, pos_gaps, gold_gaps, last_pos, last_gold, last_gold_change = Counter(), [], [], {}, {}, {}
teams2 = tick = False
def audit(e, fi):
    global teams2, tick
    typ = e.get("type")
    if not isinstance(typ, str): return
    counts[typ] += 1
    if "!" in typ: rollback.add(typ)
    low = typ.lower()
    if any(x in low for x in ("dragon", "drake", "grub", "herald", "baron", "elder", "atakhan", "void")):
        obj[typ] += 1
    if any(x in low for x in ("tick", "heartbeat", "periodic")): tick = True
    paths = list(walk(e))
    charpath = "character" in (x.lower() for p, _ in paths for x in p) or any(
        isinstance(e.get(q), dict) and e[q].get("type") == "character" for q in ("actor", "target"))
    for p, v in paths:
        k = norm(p[-1])
        if k in {"patch", "version"} and isinstance(v, (str, int, float)): versions.add(str(v))
        if k in {"role", "lane", "position"} and isinstance(v, str) and v.upper() in {"TOP", "JGL", "MID", "BOT", "SUP"}:
            role_keys.add(p[-1])
        if k == "side" and str(v).lower() in {"blue", "red"}: fields["side"].add(p[-1])
        if "selection" in k or "pickorder" in k or "firstpick" in k or (k == "order" and any("draft" in norm(x) or "pick" in norm(x) for x in p)): fields["pick"].add(p[-1])
        if k in {"winner", "winnerside", "won", "score", "wins"}: fields["winner"].add(p[-1])
        if k in {"format", "bestof", "bestofseries", "seriesformat"}: fields["format"].add(p[-1])
        if typ == "team-picked-character" and charpath and ("character" in p or (p[0] in {"actor", "target"} and isinstance(e.get(p[0]), dict) and e[p[0]].get("type") == "character")):
            if k in {"name", "character"} and isinstance(v, str): fields["char_name"].add(p[-1])
            if k == "id" and isinstance(v, str): fields["char_id"].add(p[-1])
        if k in {"summonerspell", "summonerspells", "spell", "spells"} or (isinstance(v, str) and v.lower() == "smite"):
            proxy.add("spell")
        if any("item" in norm(x) for x in p) and isinstance(v, str) and any(x in v.lower() for x in ("jungle", "hatchling", "pup", "seedling")):
            proxy.add("jungle")
        if "minion" in k or k == "cs": proxy.add("cs")
        if "visionscore" in k or "ward" in k: proxy.add("vision")
        if k == "players" and isinstance(v, list): proxy.add("order")
        if k in {"clock", "gameclock"}: fields["clock"].add(p[-1])
        if "teams" in p and k in {"gold", "networth"}: fields["gold"].add(p[-1])
        if k in {"duration", "gameduration"}: fields["duration"].add(p[-1])
        if k in {"xp", "experience"}: fields["xp"].add(p[-1])
        if k == "kills": fields["kills"].add(p[-1])
    state = e.get("seriesState") or {}
    games = state.get("games", []) if isinstance(state, dict) else []
    mid = "ended" not in low and "tournament-" not in low
    clock = next((sec(g.get("clock")) for g in games if isinstance(g, dict) and sec(g.get("clock")) is not None), None)
    has_pos = any("players" in p and p[-3:] == ("[]", "position", "x") and
                  isinstance(v, (int, float)) for p, v in paths)
    pstate = next(((i, g) for i, g in enumerate(games) if isinstance(g, dict) and any(
        "players" in p and p[-3:] == ("[]", "position", "x") and isinstance(v, (int, float))
        for p, v in walk(g))), (0, {}))
    if has_pos and mid:
        pos_types[typ] += 1
        game = str(pstate[1].get("id", pstate[0]))
        clock = sec(pstate[1].get("clock")) if pstate[1] else clock
        key = (fi, game)
        if clock is not None and key in last_pos and clock >= last_pos[key]: pos_gaps.append(clock - last_pos[key])
        if clock is not None: last_pos[key] = clock
    team_gold = any("teams" in p and norm(p[-1]) in {"gold", "networth"} for p, _ in paths)
    if typ in obj: obj_gold[typ] += int(team_gold)
    for i, g in enumerate(games):
        if not isinstance(g, dict): continue
        teams = g.get("teams", [])
        if mid and isinstance(teams, list) and len(teams) == 2: teams2 = True
        gc = sec(g.get("clock"))
        for j, t in enumerate(teams if isinstance(teams, list) else []):
            if not isinstance(t, dict): continue
            value = next((v for k, v in t.items() if norm(k) in {"networth", "gold"}), None)
            if value is None: continue
            tk = (fi, str(g.get("id", i)), str(t.get("id", j)))
            if tk in last_gold and value != last_gold[tk] and gc is not None:
                if tk in last_gold_change and gc >= last_gold_change[tk]: gold_gaps.append(gc - last_gold_change[tk])
                last_gold_change[tk] = gc
            last_gold[tk] = value
def stream(path, fi):
    with path.open("rb") as fh:
        reader = zstandard.ZstdDecompressor().stream_reader(fh, read_across_frames=True)
        with io.TextIOWrapper(reader, encoding="utf-8") as text:
            for line in text:
                for e in json.loads(line).get("events", []): audit(e, fi)
for i, path in enumerate(feeds): stream(path, i)
key = lambda name: sorted(fields[name])[0] if fields[name] else "-"
dates = [r.get(c, "")[:10] for r in rows for c in cols if "date" in c.lower() or c.endswith("_at") or c.lower() == "scheduled_start"]
dates = [d for d in dates if len(d) == 10 and d[4] == d[7] == "-"]
def joined(tag, values, limit=100):
    out = tag
    for i, v in enumerate(values):
        part = (", " if i else "") + str(v)
        if len(out) + len(part) > limit: return out + f",+{len(values) - i}"
        out += part
    return out
lines = [f"DATES: {min(dates, default='NA')}..{max(dates, default='NA')} patch/version={joined('', sorted(versions), 45) or 'none'}",
         f"DRAFT: picks={counts['team-picked-character']} bans={counts['team-banned-character']} side={'Y:'+key('side') if fields['side'] else 'N:-'} pick={'Y:'+key('pick') if fields['pick'] else 'N:-'} win={'Y:'+key('winner') if fields['winner'] else 'N:-'} fmt={'Y:'+key('format') if fields['format'] else 'N:-'}",
         f"CHAR_JOIN: name={'Y:'+key('char_name') if fields['char_name'] else 'N:-'} id={'Y:'+key('char_id') if fields['char_id'] else 'N:-'}",
         f"ROLES: role={'YES:'+','.join(sorted(role_keys)) if role_keys else 'NO'} spell={'Y' if 'spell' in proxy else 'N'} jgl={'Y' if 'jungle' in proxy or any('monster' in t.lower() for t in counts) else 'N'} cs={'Y' if 'cs' in proxy else 'N'} vis={'Y' if 'vision' in proxy else 'N'} ord={'Y' if 'order' in proxy else 'N'}",
         f"CLOCK_GOLD: clk={key('clock')} dur={key('duration')} xp={key('xp')} k={key('kills')} gold={key('gold')} tick={'Y' if tick else 'N'} dg={med(gold_gaps)}s t2={'Y' if teams2 else 'N'}",
         *([f"OBJECTIVES: {t} n={obj[t]} gold={'Y' if obj_gold[t] else 'N'}" for t in sorted(obj)] or ["OBJECTIVES: none"]),
         joined(f"ROLLBACKS: n={sum(v for t, v in counts.items() if '!' in t)} ", sorted(rollback)),
         f"MIDGAME_POS: gap={med(pos_gaps)}s", *[f"  {t} n={pos_types[t]}" for t in sorted(pos_types)]]
out = [s if len(s) <= 109 else s[:106] + "..." for s in lines[:34]]
if len(lines) > 34: out[-1] = f"... {len(lines) - 33} output lines omitted"
print("\n".join(out))