import csv, io, json, os, re, time
from collections import Counter, defaultdict
from pathlib import Path
from itertools import combinations
import zstandard
base = Path(os.environ.get("STL_DATA_DIR", "../stl-hackathon-2026-grid-starter")); truth = lambda x: (x or "").strip().lower() in {"true", "1", "yes"}
integer = lambda x,d=0: int(x) if str(x or "").isdigit() else d; norm = lambda x: re.sub(r"[^a-z0-9]", "", str(x).lower())
with (base / "lol/series.csv").open(encoding="utf-8-sig",newline="") as f: series = list(csv.DictReader(f)); valid_sessions, completed = defaultdict(set), {}
with (base / "meta/games.csv").open(encoding="utf-8-sig", newline="") as f:
    for r in csv.DictReader(f):
        if (r.get("title") or "lol").lower() != "lol" or not truth(r.get("session_valid")): continue
        sid, sess, gid = r.get("series_id", ""), integer(r.get("session"), 1), r.get("game_id", "")
        valid_sessions[sid].add(sess); completed.update({(sid,sess,gid):r} if gid and truth(r.get("finished")) else {})
champ_games = defaultdict(set)
with (base / "meta/rosters.csv").open(encoding="utf-8-sig", newline="") as f:
    for r in csv.DictReader(f):
        key = r.get("series_id", ""), integer(r.get("session"), 1), r.get("game_id", ""); name = (r.get("character_name") or "").replace("\n", " ").strip()
        if (r.get("title") or "lol").lower() == "lol" and key in completed and name: champ_games[key].add(name)
champ_count = Counter(c for cs in champ_games.values() for c in cs)
pairs = Counter(pair for cs in champ_games.values() for pair in combinations(sorted(cs),2))
def seconds(v):
    if isinstance(v, (int, float)): return float(v)
    if isinstance(v, dict):
        if "minutes" in v: return 60 * (seconds(v["minutes"]) or 0) + (seconds(v.get("seconds")) or 0)
        return seconds(next((v[k] for k in ("currentSeconds", "seconds", "elapsedSeconds") if k in v), None))
    if not isinstance(v, str): return None
    s = v.strip()
    if ":" in s:
        try: return sum(float(x) * 60**i for i, x in enumerate(reversed(s.split(":"))))
        except ValueError: return None
    try: return float(s)
    except ValueError: pass
    m = re.fullmatch(r"PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?", s)
    return int(m[1] or 0)*3600 + int(m[2] or 0)*60 + float(m[3] or 0) if m else None
def fmt(v):
    s = norm(v); return next((f"Bo{n}" for n in (1,3,5) if s in {str(n),f"bo{n}",f"bestof{n}","bestof"+{1:"one",3:"three",5:"five"}[n]}), "other")
def walk(x):
    if isinstance(x, dict):
        for k,v in x.items(): yield k,v; yield from walk(v)
    elif isinstance(x, list):
        for v in x: yield from walk(v)
def quantile(xs, p):
    xs = sorted(xs)
    if not xs: return "NA"
    q=(len(xs)-1)*p; lo,hi=int(q),min(int(q)+1,len(xs)-1); return f"{xs[lo]+(xs[hi]-xs[lo])*(q-lo):.1f}"
def cquant(c, p):
    n=sum(c.values())
    if not n: return "NA"
    def at(i):
        for v,count in sorted(c.items()):
            if i<count: return v
            i-=count
    q=(n-1)*p; lo,hi=int(q),min(int(q)+1,n-1); return f"{at(lo)+(at(hi)-at(lo))*(q-lo):.1f}"
series_row = {r.get("series_id", ""): r for r in series}
gamevars, formats, pick_fields, objectives_by_series = {}, {}, defaultdict(bool), defaultdict(set)
draft_rollbacks, objectives, obj_gold, rollbacks = Counter(), Counter(), Counter(), Counter(); clock_shapes, pos_gaps, pos_last, role_orders = set(), Counter(), {}, {}
gold, durations, sides, years, wins, scores = Counter(), Counter(), Counter(), Counter(), Counter(), {}; missing = mismatch = 0
for (sid, sess, _), r in completed.items():
    w = r.get("winner_team_id", ""); missing += not bool(w); wins[sid,sess,"1"] += int(bool(w) and w == r.get("team1_id")); wins[sid,sess,"2"] += int(bool(w) and w == r.get("team2_id"))
    for i in (1,2):
        side = (r.get(f"team{i}_side") or "").lower()
        if w == r.get(f"team{i}_id") and side in {"blue","red"}: sides[side] += 1
    y = (series_row.get(sid,{}).get("scheduled_start") or "")[:4]; years[y] += y in {"2025","2026"}; sc = integer(r.get("team1_score"),-1), integer(r.get("team2_score"),-1); sk = sid,sess; n = integer(r.get("game_number"))
    if min(sc)>=0 and (sk not in scores or n>=scores[sk][0]): scores[sk] = n,sc
for (sid,sess),(_,sc) in scores.items(): mismatch += sc != (wins[sid,sess,"1"],wins[sid,sess,"2"])
def inspect(e, sid, sess):
    typ = e.get("type")
    if not isinstance(typ, str): return
    low = typ.lower(); state = e.get("seriesState") or {}; games = state.get("games", []) if isinstance(state, dict) else []
    if "!" in typ:
        rollbacks[typ] += 1; draft_rollbacks[sid] += any(x in low for x in ("draft", "pick", "ban", "character"))
    if typ.startswith("player-completed-slay"):
        objectives[typ] += 1; objectives_by_series[sid].add(typ)
        obj_gold[typ] += any(isinstance(g,dict) and isinstance(g.get("teams"),list) and len(g["teams"])==2 and all(isinstance(t,dict) and t.get("netWorth") is not None for t in g["teams"]) for g in games)
    if e.get("includesFullState") or any(x in low for x in ("pick", "draft", "ban")):
        for k, v in walk(state):
            nk = norm(k)
            if nk in {"firstselection","pickorder","pickselection","selectionorder","firstpick"}: pick_fields[sid] = True
            if nk in {"format","bestof","bestofseries","seriesformat"} and isinstance(v,(str,int)): formats[sid,sess] = fmt(v)
    for g in games if isinstance(games, list) else []:
        if not isinstance(g, dict): continue
        key = sid,sess,str(g.get("id", ""))
        if key not in completed: continue
        rec = gamevars.setdefault(key,{"gold":set(),"duration":None}); clock = g.get("clock")
        if clock is not None: clock_shapes.add(type(clock).__name__ + (":" + "/".join(sorted(map(str,clock))) if isinstance(clock,dict) else ""))
        now, d = seconds(clock), seconds(g.get("duration")); rec["duration"] = d if d is not None else rec["duration"]
        teams = g.get("teams", [])
        for t in teams if isinstance(teams,list) else []:
            if isinstance(t,dict) and t.get("netWorth") is not None and now is not None:
                rec["gold"].update(m for m in (10,15,20,25,30,35) if abs(now-60*m)<=60)
        players = g.get("players") if isinstance(g.get("players"), list) else None
        ordered = list(enumerate(players)) if players is not None else []
        if players is None and isinstance(teams, list):
            ordered = [(ti*10+pi,p) for ti,t in enumerate(teams) if isinstance(t,dict) for pi,p in enumerate(t.get("players",[]) if isinstance(t.get("players"),list) else [])]
        if ordered and len(role_orders) < 20 and key not in role_orders:
            role_orders[key] = [str(p.get("id",p.get("playerId",i))) for i,p in ordered if isinstance(p,dict)]
        if now is not None and 0 <= now <= 900:
            for i, p in ordered:
                if not isinstance(p, dict): continue
                pos = p.get("position") or {}; x, y = (pos.get("x"), pos.get("y")) if isinstance(pos, dict) else (None, None)
                try: xy = float(x), float(y)
                except (TypeError, ValueError): continue
                pk = key,str(p.get("id",p.get("playerId",i))); old = pos_last.get(pk)
                if old and xy != old[1] and now >= old[0]: pos_gaps[round(now - old[0])] += 1
                if old is None or xy != old[1]: pos_last[pk] = now, xy
feeds = [(r, base / r["file"]) for r in series if r.get("series_id") in valid_sessions and r.get("file") and (base / r["file"]).is_file()]
start = time.time()
for done, (row, path) in enumerate(feeds, 1):
    sid = row.get("series_id", ""); session, prev, seen = 1, None, False
    with path.open("rb") as fh:
        reader = zstandard.ZstdDecompressor().stream_reader(fh, read_across_frames=True)
        with io.TextIOWrapper(reader, encoding="utf-8") as text:
            for line in text:
                env = json.loads(line); events = env.get("events", []); seq = integer(env.get("sequenceNumber"), -1)
                marker = any(isinstance(e, dict) and e.get("type") == "grid-started-feed" for e in events)
                if seen and ((seq>=0 and prev is not None and seq<=prev) or marker): session += 1
                seen = True; prev = seq if seq>=0 else prev
                if session in valid_sessions[sid]:
                    for e in events: inspect(e,sid,session)
    if done % 100 == 0: print(f"PROGRESS: {done}/{len(feeds)} elapsed={time.time()-start:.1f}s", flush=True)
for rec in gamevars.values():
    for m in rec["gold"]: gold[m] += 1
    if rec["duration"] is not None: durations[rec["duration"]] += 1
formats_count = Counter(formats.get((sid,sess),"other") for sid,sess,_ in completed); done_sids = {k[0] for k in completed}
latest = sorted(done_sids,key=lambda s:(series_row.get(s,{}).get("scheduled_start",""),s))[-3:]
old_obj = set().union(*(v for s,v in objectives_by_series.items() if s not in latest)) if objectives_by_series else set()
new_obj = sorted(set().union(*(objectives_by_series[s] for s in latest))-old_obj) if latest else []
late_pick = any(pick_fields[s] for s in latest); late_rb = sum(draft_rollbacks[s] for s in latest)
def emit(prefix, items):
    line = prefix
    for item in items:
        part = ("," if line != prefix else "") + str(item)
        if len(line) + len(part) > 108: print(line); line = "  " + str(item)
        else: line += part
    if line: print(line)
print(f"CORPUS: series={len(done_sids)} games={len(completed)} fmt=" + "/".join(str(formats_count[x]) for x in ("Bo1","Bo3","Bo5","other")) + f" years={years['2025']}/{years['2026']} anomaly_missing/score={missing}/{mismatch}")
emit("LATE_2026: pick-order=" + ("Y" if late_pick else "N") + f" draft!={late_rb} new-objectives=", new_obj or ["none"])
dmins = Counter({k/60:v for k,v in durations.items()}); dmin = min(dmins,default=None); dmax = max(dmins,default=None)
print(f"SIDE_DUR: blue/red={sides['blue']}/{sides['red']} min/med/max=" + "/".join("NA" if v is None else f"{v:.1f}" for v in (dmin,float(cquant(dmins,.5)) if dmins else None,dmax)) + f"m >=30={sum(v for k,v in durations.items() if k>=1800)}")
cc = list(champ_count.values()); print(f"CHAMPS: n={len(cc)} dist="+"/".join(quantile(cc,p) for p in (0,.25,.5,.75,1))+f" thresholds={sum(x>=10 for x in cc)}/{sum(x>=30 for x in cc)}/{sum(x>=50 for x in cc)} pairs5/10={sum(v>=5 for v in pairs.values())}/{sum(v>=10 for v in pairs.values())}")
emit("CHAMP_COUNTS:", [f"{n.replace(' ','_')}={v}" for n,v in sorted(champ_count.items())])
orders = defaultdict(set)
for order in role_orders.values():
    for i,pid in enumerate(order): orders[pid].add(i)
print(f"ROLE_ORD: games={len(role_orders)} stable={sum(len(v)==1 for v in orders.values())}/{len(orders)} pos_gap_med_s={cquant(pos_gaps,.5)}")
print("GOLD_SNAPS: " + " ".join(f"{m}m={gold[m]}" for m in (10,15,20,25,30,35)))
emit("CLOCK: ", sorted(clock_shapes) or ["not observed"])
emit("OBJ_TOTALS: ", [f"{t}={n}/{100*obj_gold[t]/n:.0f}%" for t,n in objectives.most_common()])
emit("ROLLBACKS_ALL: ", [f"{t}={n}" for t,n in rollbacks.most_common(5)])