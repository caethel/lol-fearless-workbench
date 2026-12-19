"""Build local objective kill win-rate aggregates from GRID feeds."""

from __future__ import annotations

import argparse
import io
import json
import math
import pickle
import re
import time
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path
from typing import Any

try:
    from .build_slice1 import (
        DATA_DIR,
        OUTPUT_DIR,
        PROJECT_ROOT,
        CompletedGame,
        _session_number,
        clock_seconds,
        game_states,
        read_csv,
        truth,
    )
except ImportError:
    from build_slice1 import (
        DATA_DIR,
        OUTPUT_DIR,
        PROJECT_ROOT,
        CompletedGame,
        _session_number,
        clock_seconds,
        game_states,
        read_csv,
        truth,
    )

import zstandard

try:
    import orjson
except ImportError:
    orjson = None


OBJECTIVES = ("baron", "elder_dragon", "elemental_drake", "rift_herald", "void_grubs")
BANDS = ("ahead", "even", "behind")
GOLD_BAND = 1_000
MAX_DURATION_SECONDS = 90 * 60
CACHE_VERSION = 1
CACHE_PATH = PROJECT_ROOT / "etl" / ".cache" / "objectives_events.pkl"
OUTPUT_PATH = OUTPUT_DIR / "objectives.json"
EXCLUDED_MECHANICS = (
    "Atakhan",
    "Blood Roses",
    "Feats of Strength",
    "Baron buff corruption",
)
ELEMENTAL_DRAKES = {
    "slayChemtechDrake",
    "slayCloudDrake",
    "slayHextechDrake",
    "slayInfernalDrake",
    "slayMountainDrake",
    "slayOceanDrake",
}
OBJECTIVE_DEFINITIONS = {
    "baron": "Each player-completed-slayBaron event.",
    "elder_dragon": "Each player-completed-slayElderDragon event.",
    "elemental_drake": (
        "Each specific player-completed-slay{Chemtech,Cloud,Hextech,Infernal,Mountain,Ocean}Drake "
        "event; generic player-completed-slayDragon events are ignored."
    ),
    "rift_herald": "Each player-completed-slayRiftHerald event.",
    "void_grubs": (
        "Each player-completed-slayVoidGrub event counts one individual grub kill, not one spawn."
    ),
}
EXCLUDED_EVENT_FRAGMENTS = (
    "atakhan",
    "bloodrose",
    "featsofstrength",
    "baronbuffcorruption",
    "baroncorruption",
    "mapcorruption",
)
EXCLUDED_EVENT_TYPES = frozenset({"player-completed-slayThornboundAtakhan"})


def classify_gold_diff(gold_diff: float) -> str:
    if gold_diff > GOLD_BAND:
        return "ahead"
    if gold_diff < -GOLD_BAND:
        return "behind"
    return "even"


def _normalized_text(value: Any) -> str:
    return re.sub(r"[^a-z0-9]", "", str(value or "").lower())


def _event_name_values(event: dict[str, Any]):
    for key in ("type", "action"):
        value = event.get(key)
        if isinstance(value, str):
            yield value
    for participant_key in ("actor", "target"):
        participant = event.get(participant_key)
        if not isinstance(participant, dict):
            continue
        for key in ("type", "name", "action"):
            value = participant.get(key)
            if isinstance(value, str):
                yield value
        state = participant.get("state")
        if isinstance(state, dict):
            for key in ("type", "name", "action"):
                value = state.get(key)
                if isinstance(value, str):
                    yield value


def is_excluded_event(event: dict[str, Any]) -> bool:
    if str(event.get("type") or "") in EXCLUDED_EVENT_TYPES:
        return True
    text = " ".join(_normalized_text(value) for value in _event_name_values(event))
    return any(fragment in text for fragment in EXCLUDED_EVENT_FRAGMENTS)


def objective_key_for_event(event: dict[str, Any]) -> str | None:
    if is_excluded_event(event):
        return None
    event_type = str(event.get("type") or "")
    prefix = "player-completed-"
    if not event_type.startswith(prefix):
        return None
    action = event_type[len(prefix):]
    if action == "slayBaron":
        return "baron"
    if action == "slayElderDragon":
        return "elder_dragon"
    if action in ELEMENTAL_DRAKES:
        return "elemental_drake"
    if action == "slayRiftHerald":
        return "rift_herald"
    if action == "slayVoidGrub":
        return "void_grubs"
    return None


def _finite_number(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _load_games(data_dir: Path):
    series_rows = {
        str(row.get("series_id") or ""): row
        for row in read_csv(data_dir / "lol" / "series.csv")
    }
    valid_sessions: dict[str, set[int]] = defaultdict(set)
    games: dict[tuple[str, int, str], CompletedGame] = {}
    for row in read_csv(data_dir / "meta" / "games.csv"):
        if (row.get("title") or "").lower() != "lol" or not truth(row.get("session_valid")):
            continue
        series_id = str(row.get("series_id") or "")
        try:
            session_number = int(row.get("session") or 1)
        except ValueError:
            continue
        valid_sessions[series_id].add(session_number)
        if not truth(row.get("finished")) or not row.get("game_id"):
            continue
        series_row = series_rows.get(series_id, {})
        year = str(row.get("started_at") or series_row.get("scheduled_start") or "")[:4]
        if year not in {"2025", "2026"}:
            continue
        try:
            game_number = int(row.get("game_number") or 0)
        except ValueError:
            game_number = 0
        if not 1 <= game_number <= 5:
            raise ValueError(
                f"Invalid game_number {row.get('game_number')!r} for {series_id}/{row.get('game_id')}"
            )
        game = CompletedGame(
            series_id=series_id,
            session=session_number,
            game_id=str(row["game_id"]),
            game_number=game_number,
            year=year,
            team1_id=str(row.get("team1_id") or ""),
            team1_name=str(row.get("team1_name") or "").strip(),
            team1_side=str(row.get("team1_side") or "").title(),
            team2_id=str(row.get("team2_id") or ""),
            team2_name=str(row.get("team2_name") or "").strip(),
            team2_side=str(row.get("team2_side") or "").title(),
            winner_team_id=str(row.get("winner_team_id") or ""),
        )
        games[game.key] = game
    if not games:
        raise ValueError("No valid completed LoL games found in the selected data directory")
    return series_rows, valid_sessions, games


def _load_rosters(data_dir: Path, games: dict[tuple[str, int, str], CompletedGame]):
    rosters: dict[tuple[str, int, str], dict[str, str]] = defaultdict(dict)
    for row in read_csv(data_dir / "meta" / "rosters.csv"):
        if (row.get("title") or "").lower() != "lol":
            continue
        if (row.get("participation_status") or "").lower() != "active":
            continue
        try:
            session = int(row.get("session") or 1)
        except ValueError:
            continue
        key = str(row.get("series_id") or ""), session, str(row.get("game_id") or "")
        player_id = str(row.get("player_id") or "")
        team_id = str(row.get("team_id") or "")
        if key in games and player_id and team_id:
            rosters[key][player_id] = team_id
    return rosters


def _team_from_actor(actor: dict[str, Any], game: CompletedGame,
                     roster: dict[str, str]) -> str:
    state = actor.get("state") if isinstance(actor.get("state"), dict) else {}
    team = state.get("team") if isinstance(state.get("team"), dict) else {}
    candidates = (
        actor.get("teamId"),
        state.get("teamId"),
        team.get("id"),
        state.get("team_id"),
        actor.get("id"),
    )
    for candidate in candidates:
        team_id = str(candidate or "")
        if team_id in {game.team1_id, game.team2_id}:
            return team_id
    return roster.get(str(actor.get("id") or ""), "")


def _scan_one_series(args: tuple[Any, ...]):
    data_dir, series_id, series_row, valid_sessions, games, rosters = args
    data_dir = Path(data_dir)
    feed_path = data_dir / str(series_row["file"])
    if not feed_path.is_file():
        raise FileNotFoundError(f"Missing GRID feed for completed series {series_id}: {feed_path}")

    team_networth: dict[tuple[str, int, str], dict[str, float]] = defaultdict(dict)
    player_networth: dict[tuple[str, int, str], dict[str, dict[str, float]]] = defaultdict(
        lambda: defaultdict(dict)
    )
    durations: dict[tuple[str, int, str], float] = {}
    event_rows: list[dict[str, Any]] = []
    coverage = Counter()
    current_session = 1
    previous_sequence: int | None = None
    seen_envelope = False

    with feed_path.open("rb") as compressed:
        reader = zstandard.ZstdDecompressor().stream_reader(
            compressed, read_across_frames=True
        )
        with io.BufferedReader(reader) as stream:
            for line in stream:
                envelope = orjson.loads(line) if orjson is not None else json.loads(line)
                events = envelope.get("events", [])
                marker = any(
                    isinstance(event, dict) and event.get("type") == "grid-started-feed"
                    for event in events
                )
                current_session, previous_sequence = _session_number(
                    envelope.get("sequenceNumber"), marker, seen_envelope,
                    previous_sequence, current_session,
                )
                seen_envelope = True
                if current_session not in valid_sessions:
                    continue

                for event in events:
                    if not isinstance(event, dict):
                        continue
                    states = game_states(event.get("seriesState"))
                    state_seconds: dict[tuple[str, int, str], float] = {}
                    state_game_ids: list[str] = []
                    for game_state in states:
                        game_id = str(game_state.get("id") or "")
                        if not game_id:
                            continue
                        state_game_ids.append(game_id)
                        game_key = series_id, current_session, game_id
                        game = games.get(game_key)
                        if game is None:
                            continue
                        seconds = clock_seconds(game_state.get("clock"))
                        if seconds is not None:
                            durations[game_key] = seconds
                            state_seconds[game_key] = seconds

                        team_states = game_state.get("teams")
                        if not isinstance(team_states, list):
                            continue
                        direct_networth: set[str] = set()
                        for team_state in team_states:
                            if not isinstance(team_state, dict):
                                continue
                            team_id = str(team_state.get("id") or "")
                            if not team_id:
                                continue
                            gold = _finite_number(team_state.get("netWorth"))
                            if gold is not None:
                                team_networth[game_key][team_id] = gold
                                direct_networth.add(team_id)
                            players = team_state.get("players")
                            if not isinstance(players, list):
                                continue
                            roster = rosters.get(game_key, {})
                            for player in players:
                                if not isinstance(player, dict):
                                    continue
                                player_id = str(player.get("id") or "")
                                player_gold = _finite_number(player.get("netWorth"))
                                player_team = roster.get(player_id) or team_id
                                if player_id and player_gold is not None:
                                    player_networth[game_key][player_team][player_id] = player_gold

                        roster = rosters.get(game_key, {})
                        for team_id in (game.team1_id, game.team2_id):
                            if team_id in direct_networth:
                                continue
                            player_ids = [player_id for player_id, mapped_team in roster.items()
                                          if mapped_team == team_id]
                            values = player_networth[game_key].get(team_id, {})
                            if player_ids and all(player_id in values for player_id in player_ids):
                                team_networth[game_key][team_id] = sum(
                                    values[player_id] for player_id in player_ids
                                )

                    if is_excluded_event(event):
                        coverage["excluded_events"] += 1
                        continue
                    objective = objective_key_for_event(event)
                    if objective is None:
                        continue
                    coverage["objective_events"] += 1
                    if not state_game_ids:
                        coverage["missing_game"] += 1
                        continue
                    game_key = series_id, current_session, state_game_ids[-1]
                    game = games.get(game_key)
                    if game is None:
                        coverage["not_completed_game"] += 1
                        continue
                    seconds = state_seconds.get(game_key)
                    if seconds is None:
                        coverage["missing_clock"] += 1
                        continue
                    actor = event.get("actor") if isinstance(event.get("actor"), dict) else {}
                    killer_team = _team_from_actor(actor, game, rosters.get(game_key, {}))
                    if killer_team not in {game.team1_id, game.team2_id}:
                        coverage["missing_killer_team"] += 1
                        continue
                    opponent = game.team2_id if killer_team == game.team1_id else game.team1_id
                    killer_gold = team_networth[game_key].get(killer_team)
                    opponent_gold = team_networth[game_key].get(opponent)
                    if killer_gold is None or opponent_gold is None:
                        coverage["missing_networth"] += 1
                        continue
                    event_rows.append({
                        "series_id": series_id,
                        "session": current_session,
                        "game_id": game.game_id,
                        "year": game.year,
                        "team_id": killer_team,
                        "objective": objective,
                        "gold_diff": killer_gold - opponent_gold,
                        "won": int(killer_team == game.winner_team_id),
                        "seconds": seconds,
                    })

    return event_rows, durations, coverage


def _empty_counts() -> dict[str, dict[str, int]]:
    return {bucket: {"n": 0, "wins": 0} for bucket in (*BANDS, "total")}


def _aggregate(rows: list[dict[str, Any]], games: dict[tuple[str, int, str], CompletedGame]):
    result: dict[str, Any] = {}
    for slice_name in ("all", "y2026"):
        year_games = {
            key: game for key, game in games.items()
            if slice_name == "all" or game.year == "2026"
        }
        team_games: Counter[str] = Counter()
        for game in year_games.values():
            if game.team1_id:
                team_games[game.team1_id] += 1
            if game.team2_id:
                team_games[game.team2_id] += 1

        league = {objective: _empty_counts() for objective in OBJECTIVES}
        teams: dict[str, dict[str, dict[str, dict[str, int]]]] = {}
        for row in rows:
            if slice_name == "y2026" and row["year"] != "2026":
                continue
            objective = row["objective"]
            bucket = classify_gold_diff(float(row["gold_diff"]))
            won = int(row["won"])
            for stats in (league[objective],):
                stats[bucket]["n"] += 1
                stats[bucket]["wins"] += won
                stats["total"]["n"] += 1
                stats["total"]["wins"] += won
            team_stats = teams.setdefault(row["team_id"], {
                key: _empty_counts() for key in OBJECTIVES
            })[objective]
            team_stats[bucket]["n"] += 1
            team_stats[bucket]["wins"] += won
            team_stats["total"]["n"] += 1
            team_stats["total"]["wins"] += won
        result[slice_name] = {
            "league": league,
            "teams": teams,
            "team_games": dict(sorted(team_games.items())),
        }
    return result


def _valid_cached_rows(cached: Any) -> list[dict[str, Any]]:
    if not isinstance(cached, dict) or cached.get("version") != CACHE_VERSION:
        raise ValueError("Objective cache is missing or uses an unsupported version")
    rows = cached.get("events")
    if not isinstance(rows, list) or any(
        not isinstance(row, dict) or row.get("objective") not in OBJECTIVES
        for row in rows
    ):
        raise ValueError("Objective cache contains invalid event rows")
    return rows


def build_objectives(data_dir: Path = DATA_DIR, output_path: Path = OUTPUT_PATH,
                     cache_path: Path = CACHE_PATH, workers: int = 4,
                     from_cache: bool = False) -> dict[str, Any]:
    if workers < 1:
        raise ValueError("workers must be at least 1")
    started = time.monotonic()
    series_rows, valid_sessions, games = _load_games(data_dir)
    rows: list[dict[str, Any]]
    if from_cache:
        if not cache_path.is_file():
            raise FileNotFoundError(f"Objective cache not found: {cache_path}")
        with cache_path.open("rb") as handle:
            rows = _valid_cached_rows(pickle.load(handle))
    else:
        rosters = _load_rosters(data_dir, games)
        series_ids = sorted({game.series_id for game in games.values()})
        tasks = []
        for series_id in series_ids:
            series_row = series_rows.get(series_id)
            if not series_row or not series_row.get("file"):
                raise ValueError(f"No feed index entry for completed series {series_id}")
            series_games = {key: game for key, game in games.items() if key[0] == series_id}
            series_rosters = {key: players for key, players in rosters.items() if key[0] == series_id}
            tasks.append((
                str(data_dir), series_id, series_row,
                valid_sessions.get(series_id, set()), series_games, series_rosters,
            ))

        durations: dict[tuple[str, int, str], float] = {}
        coverage = Counter()
        rows = []
        with ProcessPoolExecutor(max_workers=workers) as executor:
            futures = {executor.submit(_scan_one_series, task): task[1] for task in tasks}
            for processed, future in enumerate(as_completed(futures), start=1):
                series_rows_out, series_durations, series_coverage = future.result()
                rows.extend(series_rows_out)
                durations.update(series_durations)
                coverage.update(series_coverage)
                if processed % 50 == 0:
                    elapsed = time.monotonic() - started
                    print(
                        f"processed {processed}/{len(series_ids)} series (elapsed {elapsed:.1f}s)",
                        flush=True,
                    )

        rows = [
            row for row in rows
            if (duration := durations.get((row["series_id"], row["session"], row["game_id"])))
            is not None and duration <= MAX_DURATION_SECONDS
        ]
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        with cache_path.open("wb") as handle:
            pickle.dump({"version": CACHE_VERSION, "events": rows}, handle,
                        protocol=pickle.HIGHEST_PROTOCOL)
        print(
            "Objective event audit: "
            f"kept={len(rows)}, missing clock={coverage['missing_clock']}, "
            f"missing netWorth={coverage['missing_networth']}, "
            f"missing killer team={coverage['missing_killer_team']}",
            flush=True,
        )

    output: dict[str, Any] = {
        "meta": {
            "gold_band": GOLD_BAND,
            "excluded_mechanics": list(EXCLUDED_MECHANICS),
            "objective_definitions": OBJECTIVE_DEFINITIONS,
            "sample_unit": (
                "n and wins count objective kill events; wins count whether the killer team won the game."
            ),
            "void_grubs_counting": OBJECTIVE_DEFINITIONS["void_grubs"],
        },
        **_aggregate(rows, games),
    }
    output_path.parent.mkdir(parents=True, exist_ok=True)
    payload = (
        orjson.dumps(output, option=orjson.OPT_INDENT_2).decode("utf-8") + "\n"
        if orjson is not None
        else json.dumps(output, ensure_ascii=False, indent=2) + "\n"
    )
    output_path.write_text(payload, encoding="utf-8")
    print(
        f"Wrote Objective Odds aggregates: {len(rows)} kill events; "
        f"elapsed {time.monotonic() - started:.1f}s",
        flush=True,
    )
    return output


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--from-cache", action="store_true")
    args = parser.parse_args(argv)
    build_objectives(workers=args.workers, from_cache=args.from_cache)


if __name__ == "__main__":
    main()