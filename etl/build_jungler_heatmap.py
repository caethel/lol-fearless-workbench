"""Build team-level, pre-binned pre-15-minute jungler activity grids."""

from __future__ import annotations

import argparse
import base64
import hashlib
import io
import json
import math
import pickle
import re
import struct
import time
import zlib
from bisect import bisect_right
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

import zstandard

try:
    import orjson
except ImportError:
    orjson = None

try:
    from .build_slice1 import (
        DATA_DIR,
        OUTPUT_DIR,
        _session_number,
        clock_seconds,
        game_states,
        normalize_key,
        truth,
    )
    from .build_slice2 import _load_completed_games, _load_rosters
except ImportError:
    from build_slice1 import (
        DATA_DIR,
        OUTPUT_DIR,
        _session_number,
        clock_seconds,
        game_states,
        normalize_key,
        truth,
    )
    from build_slice2 import _load_completed_games, _load_rosters


GRID_SIZE = 28
KDE_GRID_SIZE = 56
KDE_SIGMA = 2.6
X_BOUNDS = (-120.0, 14_870.0)
Y_BOUNDS = (-120.0, 14_980.0)
Y_SPAN = 15_100.0
PRE_15M_SECONDS = 900.0
SKIRMISH_WINDOW_SECONDS = 15.0
CACHE_VERSION = 2
POSITION_RECORD = struct.Struct("<IBB")
YEARS = ("all", "2026")
SIDES = ("all", "blue", "red")
LAYERS = ("kills", "skirmishes", "objectives", "all")
OBJECTIVE_TYPES = {
    "player-completed-slayDragon": "dragon",
    "player-completed-slayVoidGrub": "voidgrub",
    "player-completed-slayRiftHerald": "rift_herald",
}
COMPANION_IDS = {"1101", "1102", "1103"}
COMPANION_NAME_FRAGMENTS = ("scorchclaw", "gustwalker", "mosstomper")
CACHE_PATH = Path(__file__).resolve().parent / ".cache" / "jungler_heatmap_events.pkl"
DRAFT_CACHE_PATH = Path(__file__).resolve().parent / ".cache" / "slice3_drafts.pkl"
OUTPUT_PATH = OUTPUT_DIR / "jungler_heatmap.json"


def world_to_grid(x: float, y: float) -> tuple[int, int]:
    """Map world coordinates to clamped grid cells, with north at the top."""
    x_value = _finite_number(x)
    y_value = _finite_number(y)
    if x_value is None or y_value is None:
        raise ValueError("World coordinates must be finite numbers")
    x_clamped = min(X_BOUNDS[1], max(X_BOUNDS[0], x_value))
    y_clamped = min(Y_BOUNDS[1], max(Y_BOUNDS[0], y_value))
    u = (x_clamped - X_BOUNDS[0]) / (X_BOUNDS[1] - X_BOUNDS[0])
    v = 1.0 - (y_clamped + 120.0) / Y_SPAN
    gx = min(GRID_SIZE - 1, max(0, math.floor(u * GRID_SIZE)))
    gy = min(GRID_SIZE - 1, max(0, math.floor(v * GRID_SIZE)))
    return gx, gy


def _finite_number(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    try:
        result = float(value)
    except (TypeError, ValueError):
        return None
    return result if math.isfinite(result) else None


def _companion_item(item: Any) -> bool:
    if not isinstance(item, dict):
        return False
    for key in ("itemId", "itemID", "item_id", "id"):
        if str(item.get(key) or "") in COMPANION_IDS:
            return True
    name = re.sub(r"[^a-z0-9]", "", str(item.get("name") or "").lower())
    return any(fragment in name for fragment in COMPANION_NAME_FRAGMENTS)


def _has_companion(player: dict[str, Any]) -> bool:
    inventory = player.get("inventory")
    items = inventory.get("items") if isinstance(inventory, dict) else None
    return isinstance(items, list) and any(_companion_item(item) for item in items)


def _jungler_choice(
    inventory_ids: set[str], fallback_ids: list[str], seen_game: bool = True,
) -> tuple[str | None, str, str]:
    """Select inventory evidence first; reject ambiguous candidate sets."""
    if not seen_game:
        return None, "dropped", "no_game_state"
    if len(inventory_ids) == 1:
        return next(iter(inventory_ids)), "inventory", ""
    if len(inventory_ids) > 1:
        return None, "dropped", "ambiguous_inventory"
    if len(fallback_ids) == 1:
        return fallback_ids[0], "draft_fallback", ""
    if len(fallback_ids) > 1:
        return None, "dropped", "ambiguous_draft_role"
    return None, "dropped", "no_unambiguous_jungler"


def _assist_ids_from_delta(state_delta: Any) -> set[str]:
    """Return player IDs whose kill-assist counter changed in this event delta."""
    result: set[str] = set()
    for game in game_states(state_delta):
        for team in game.get("teams", []):
            if not isinstance(team, dict):
                continue
            for player in team.get("players", []):
                if not isinstance(player, dict):
                    continue
                count = _finite_number(player.get("killAssistsGiven"))
                player_id = str(player.get("id") or "")
                if player_id and count is not None and count > 0:
                    result.add(player_id)
    return result


def _is_skirmish(
    seconds: float,
    kill_seconds: list[float],
    has_assist: bool = False,
    event_index: int | None = None,
    kill_indices: list[int] | None = None,
) -> bool:
    if has_assist:
        return True
    for index, other_seconds in enumerate(kill_seconds):
        if kill_indices is not None and event_index == kill_indices[index]:
            continue
        if abs(seconds - other_seconds) <= SKIRMISH_WINDOW_SECONDS:
            return True
    return False


def _deep_merge(previous: Any, incoming: Any) -> Any:
    if not isinstance(previous, dict) or not isinstance(incoming, dict):
        return incoming
    merged = dict(previous)
    for key, value in incoming.items():
        merged[key] = _deep_merge(merged[key], value) if key in merged else value
    return merged


def _event_game_id(event: dict[str, Any]) -> str:
    for field in ("actor", "target"):
        participant = event.get(field)
        participant = participant if isinstance(participant, dict) else {}
        state = participant.get("state")
        state = state if isinstance(state, dict) else {}
        game = state.get("game")
        if isinstance(game, dict) and game.get("id"):
            return str(game["id"])
        if isinstance(game, str) and game:
            return game
        if state.get("gameId"):
            return str(state["gameId"])
    return ""


def _player_team_map(
    roster: dict[str, dict[str, str]],
) -> dict[str, str]:
    return {player_id: row["team_id"] for player_id, row in roster.items() if row.get("team_id")}


def _load_draft_records(path: Path = DRAFT_CACHE_PATH) -> tuple[bytes, dict[str, dict[str, Any]]]:
    payload = path.read_bytes()
    cached = pickle.loads(payload)
    rows = cached.get("games") if isinstance(cached, dict) else None
    if not isinstance(rows, list):
        raise ValueError(f"Draft cache does not contain a games list: {path}")
    records: dict[str, dict[str, Any]] = {}
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get("key"), str):
            continue
        if row["key"] in records:
            raise ValueError(f"Duplicate draft cache game key: {row['key']}")
        records[row["key"]] = row
    return payload, records


def _fallback_junglers(
    games: dict[tuple[str, int, str], Any],
    roster_by_game: dict[tuple[str, int, str], dict[str, dict[str, str]]],
    draft_by_key: dict[str, dict[str, Any]],
) -> dict[tuple[str, int, str], dict[str, list[str]]]:
    result: dict[tuple[str, int, str], dict[str, list[str]]] = {}
    for key, game in games.items():
        draft = draft_by_key.get(f"{game.series_id}:{game.session}:{game.game_id}", {})
        roster = roster_by_game.get(key, {})
        by_team: dict[str, list[str]] = {}
        for team in draft.get("teams", []):
            if not isinstance(team, dict):
                continue
            team_id = str(team.get("team_id") or "")
            picks = [
                pick for pick in team.get("picks", [])
                if isinstance(pick, dict) and pick.get("role") == "JGL"
            ]
            if len(picks) != 1:
                by_team[team_id] = []
                continue
            champion_key = normalize_key(picks[0].get("name"))
            candidates = sorted(
                player_id for player_id, player in roster.items()
                if player.get("team_id") == team_id
                and normalize_key(player.get("character_name")) == champion_key
            )
            by_team[team_id] = candidates
        result[key] = by_team
    return result


def _game_teams(game: Any) -> list[dict[str, str]]:
    return [
        {"team_id": game.team1_id, "name": game.team1_name, "side": game.team1_side.lower()},
        {"team_id": game.team2_id, "name": game.team2_name, "side": game.team2_side.lower()},
    ]


def _new_game_state(game: Any) -> dict[str, Any]:
    return {
        "seen": False,
        "last_clock": None,
        "event_index": 0,
        "players": {},
        "position_histories": {},
        "last_cells": {},
        "inventory_candidates": defaultdict(set),
        "events": [],
        "stale_zero_positions": 0,
        "teams": _game_teams(game),
    }


def _record_player_states(
    game_key: tuple[str, int, str],
    game_state: dict[str, Any],
    seconds: float,
    roster: dict[str, dict[str, str]],
    runtime: dict[tuple[str, int, str], dict[str, Any]],
) -> None:
    state = runtime[game_key]
    team_by_player = _player_team_map(roster)
    for team in game_state.get("teams", []):
        if not isinstance(team, dict):
            continue
        for player in team.get("players", []):
            if not isinstance(player, dict):
                continue
            player_id = str(player.get("id") or "")
            team_id = team_by_player.get(player_id)
            if not player_id or team_id is None:
                continue
            merged = _deep_merge(state["players"].get(player_id, {}), player)
            state["players"][player_id] = merged
            if _has_companion(merged):
                state["inventory_candidates"][team_id].add(player_id)
            position = merged.get("position")
            if not isinstance(position, dict):
                continue
            x = _finite_number(position.get("x"))
            y = _finite_number(position.get("y"))
            if x is None or y is None:
                continue
            if x == 0 and y == 0:
                state["stale_zero_positions"] += 1
                continue
            cell = world_to_grid(x, y)
            if state["last_cells"].get(player_id) == cell:
                continue
            state["last_cells"][player_id] = cell
            state["position_histories"].setdefault(player_id, []).append(
                [state["event_index"], cell[0], cell[1]]
            )


def _scan_feeds(
    data_dir: Path,
    series_rows: dict[str, dict[str, str]],
    valid_sessions: dict[str, set[int]],
    games: dict[tuple[str, int, str], Any],
    roster_by_game: dict[tuple[str, int, str], dict[str, dict[str, str]]],
) -> tuple[dict[tuple[str, int, str], dict[str, Any]], int]:
    runtime = {key: _new_game_state(game) for key, game in games.items()}
    relevant_series = sorted({game.series_id for game in games.values()})
    scanned_series = 0
    for series_id in relevant_series:
        series_row = series_rows.get(series_id)
        if not series_row or not series_row.get("file"):
            raise ValueError(f"No indexed GRID feed for completed series {series_id}")
        feed_path = data_dir / str(series_row["file"])
        if not feed_path.is_file():
            raise FileNotFoundError(f"Missing GRID feed for completed series {series_id}: {feed_path}")
        scanned_series += 1
        current_session = 1
        previous_sequence: int | None = None
        seen_envelope = False
        with feed_path.open("rb") as compressed:
            reader = zstandard.ZstdDecompressor().stream_reader(
                compressed, read_across_frames=True
            )
            with io.TextIOWrapper(reader, encoding="utf-8") as text:
                for line in text:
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
                    if current_session not in valid_sessions.get(series_id, set()):
                        continue
                    for event in events:
                        if not isinstance(event, dict):
                            continue
                        contexts: dict[tuple[str, int, str], tuple[int, float]] = {}
                        backwards: set[tuple[str, int, str]] = set()
                        for game_state in game_states(event.get("seriesState")):
                            game_id = str(game_state.get("id") or "")
                            game_key = series_id, current_session, game_id
                            if not game_id or game_key not in runtime:
                                continue
                            state = runtime[game_key]
                            clock = game_state.get("clock")
                            if isinstance(clock, dict) and truth(clock.get("ticksBackwards")):
                                backwards.add(game_key)
                                continue
                            seconds = clock_seconds(clock)
                            if seconds is not None:
                                state["last_clock"] = seconds
                            else:
                                seconds = state["last_clock"]
                            if seconds is None or seconds > PRE_15M_SECONDS:
                                continue
                            state["seen"] = True
                            state["event_index"] += 1
                            _record_player_states(
                                game_key, game_state, seconds,
                                roster_by_game.get(game_key, {}), runtime,
                            )
                            contexts[game_key] = (state["event_index"], seconds)

                        event_type = str(event.get("type") or "")
                        if event_type != "player-killed-player" and event_type not in OBJECTIVE_TYPES:
                            continue
                        game_id = _event_game_id(event)
                        game_key = (series_id, current_session, game_id) if game_id else None
                        if game_key is None or game_key not in runtime:
                            candidates = list(contexts)
                            if len(candidates) != 1:
                                continue
                            game_key = candidates[0]
                        if game_key in backwards:
                            continue
                        state = runtime[game_key]
                        context = contexts.get(game_key)
                        if context is None:
                            seconds = state["last_clock"]
                            if not state["seen"] or seconds is None or seconds > PRE_15M_SECONDS:
                                continue
                            state["event_index"] += 1
                            context = (state["event_index"], seconds)
                        event_index, seconds = context
                        actor = event.get("actor")
                        actor = actor if isinstance(actor, dict) else {}
                        actor_id = str(actor.get("id") or "")
                        if event_type == "player-killed-player":
                            target = event.get("target")
                            target = target if isinstance(target, dict) else {}
                            state["events"].append({
                                "index": event_index,
                                "seconds": seconds,
                                "kind": "kill",
                                "actor": actor_id,
                                "target": str(target.get("id") or ""),
                                "assists": sorted(_assist_ids_from_delta(event.get("seriesStateDelta"))),
                            })
                        else:
                            actor_state = actor.get("state")
                            actor_state = actor_state if isinstance(actor_state, dict) else {}
                            actor_team = str(actor_state.get("teamId") or "")
                            roster = roster_by_game.get(game_key, {})
                            actor_team = actor_team or roster.get(actor_id, {}).get("team_id", "")
                            state["events"].append({
                                "index": event_index,
                                "seconds": seconds,
                                "kind": OBJECTIVE_TYPES[event_type],
                                "actor": actor_id,
                                "team": actor_team,
                            })
    return runtime, scanned_series


def _input_fingerprint(
    data_dir: Path,
    series_rows: dict[str, dict[str, str]],
    games: dict[tuple[str, int, str], Any],
    draft_payload: bytes,
) -> str:
    digest = hashlib.sha256()
    digest.update(f"{CACHE_VERSION}:{data_dir.resolve()}".encode())
    for name in ("lol/series.csv", "meta/games.csv", "meta/rosters.csv", "meta/teams.csv"):
        path = data_dir / name
        digest.update(name.encode())
        digest.update(path.read_bytes())
    digest.update(hashlib.sha256(draft_payload).digest())
    for source in (
        Path(__file__).with_name("build_slice1.py"),
        Path(__file__).with_name("build_slice2.py"),
    ):
        digest.update(source.read_bytes())
    for series_id in sorted({game.series_id for game in games.values()}):
        row = series_rows.get(series_id)
        if not row or not row.get("file"):
            raise ValueError(f"No feed index entry for completed series {series_id}")
        feed = data_dir / str(row["file"])
        stat = feed.stat()
        digest.update(f"{series_id}:{stat.st_size}:{stat.st_mtime_ns}".encode())
    return digest.hexdigest()


def _cached_events(fingerprint: str, force: bool) -> dict[str, Any] | None:
    if force:
        return None
    try:
        with CACHE_PATH.open("rb") as handle:
            cached = pickle.load(handle)
    except (OSError, EOFError, ValueError, TypeError, pickle.UnpicklingError):
        return None
    if not isinstance(cached, dict) or cached.get("fingerprint") != fingerprint:
        return None
    return cached


def _write_cache(fingerprint: str, payload: dict[str, Any]) -> None:
    CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
    temporary = CACHE_PATH.with_suffix(".tmp")
    with temporary.open("wb") as handle:
        pickle.dump({"fingerprint": fingerprint, "payload": payload}, handle, protocol=pickle.HIGHEST_PROTOCOL)
    temporary.replace(CACHE_PATH)


def _finalize_cache(
    runtime: dict[tuple[str, int, str], dict[str, Any]],
    games: dict[tuple[str, int, str], Any],
    fallback: dict[tuple[str, int, str], dict[str, list[str]]],
    roster_by_game: dict[tuple[str, int, str], dict[str, dict[str, str]]],
    scanned_series: int,
) -> dict[str, Any]:
    compact_games = []
    methods: Counter[str] = Counter()
    drop_reasons: Counter[str] = Counter()
    stale_zero_positions = 0
    games_seen = 0
    for key, game in sorted(games.items()):
        state = runtime[key]
        games_seen += int(state["seen"])
        stale_zero_positions += state["stale_zero_positions"]
        team_rows = _game_teams(game)
        junglers: dict[str, dict[str, str]] = {}
        fallback_by_team = fallback.get(key, {})
        for team in team_rows:
            team_id = team["team_id"]
            player_id, method, reason = _jungler_choice(
                set(state["inventory_candidates"].get(team_id, set())),
                fallback_by_team.get(team_id, []),
                seen_game=state["seen"],
            )
            methods[method] += 1
            if reason:
                drop_reasons[reason] += 1
            if player_id:
                junglers[team_id] = {"player_id": player_id, "method": method}
        compact_games.append({
            "year": game.year,
            "teams": team_rows,
            "junglers": junglers,
            "player_to_team": _player_team_map(roster_by_game.get(key, {})),
            "position_histories": {
                player_id: b"".join(
                    POSITION_RECORD.pack(int(index), int(gx), int(gy))
                    for index, gx, gy in history
                )
                for player_id, history in state["position_histories"].items()
            },
            "events": [
                (
                    int(event["index"]), float(event["seconds"]), event["kind"],
                    event.get("actor", ""), event.get("target", ""),
                    tuple(event.get("assists", ())), event.get("team", ""),
                )
                for event in state["events"]
            ],
        })
    return {
        "games": compact_games,
        "stats": {
            "games_indexed": len(games),
            "games_scanned": games_seen,
            "series_scanned": scanned_series,
            "team_games_scanned": len(games) * 2,
            "inventory_validated": methods["inventory"],
            "draft_fallback": methods["draft_fallback"],
            "dropped": methods["dropped"],
            "drop_reasons": dict(sorted(drop_reasons.items())),
            "stale_zero_positions": stale_zero_positions,
        },
    }


def _cell_counter() -> dict[str, Counter[tuple[int, int]]]:
    return {layer: Counter() for layer in LAYERS}


def _new_bucket() -> dict[str, Any]:
    return {
        "games_included": 0,
        "cells": _cell_counter(),
        "objective_counts": Counter(),
    }


def _position_at(history: bytes | list[list[int]], event_index: int) -> tuple[int, int] | None:
    if isinstance(history, bytes):
        count = len(history) // POSITION_RECORD.size
        low, high = 0, count
        while low < high:
            middle = (low + high) // 2
            sample_index = POSITION_RECORD.unpack_from(history, middle * POSITION_RECORD.size)[0]
            if sample_index <= event_index:
                low = middle + 1
            else:
                high = middle
        if low == 0:
            return None
        _, gx, gy = POSITION_RECORD.unpack_from(history, (low - 1) * POSITION_RECORD.size)
        return gx, gy
    if not history:
        return None
    indices = [point[0] for point in history]
    position = bisect_right(indices, event_index) - 1
    return (int(history[position][1]), int(history[position][2])) if position >= 0 else None


def _add_cell(
    buckets: dict[tuple[str, str, str], dict[str, Any]],
    team_id: str,
    year: str,
    side: str,
    layer: str,
    cell: tuple[int, int],
) -> None:
    for slice_name in ("all", year):
        for side_name in ("all", side):
            bucket = buckets.setdefault((team_id, slice_name, side_name), _new_bucket())
            bucket["cells"][layer][cell] += 1
            bucket["cells"]["all"][cell] += 1


def _add_objective(
    buckets: dict[tuple[str, str, str], dict[str, Any]],
    team_id: str,
    year: str,
    side: str,
    category: str,
) -> None:
    for slice_name in ("all", year):
        for side_name in ("all", side):
            bucket = buckets.setdefault((team_id, slice_name, side_name), _new_bucket())
            bucket["objective_counts"][category] += 1


def _add_game(
    buckets: dict[tuple[str, str, str], dict[str, Any]],
    team_id: str,
    year: str,
    side: str,
) -> None:
    for slice_name in ("all", year):
        for side_name in ("all", side):
            bucket = buckets.setdefault((team_id, slice_name, side_name), _new_bucket())
            bucket["games_included"] += 1


def _sparse(counter: Counter[tuple[int, int]]) -> list[list[int]]:
    return [[gx, gy, count] for (gx, gy), count in sorted(counter.items()) if count]


def _sum_sparse(items: list[list[int]]) -> int:
    return sum(row[2] for row in items)


def zone_shares(cells: Counter[tuple[int, int]]) -> dict[str, float | int | None]:
    """Return approximate top/mid/bot shares for unique pre-15m kill events."""
    counts = {"top": 0, "mid": 0, "bot": 0}
    for (gx, gy), count in cells.items():
        lane_coordinate = (gx + 0.5) / GRID_SIZE + (gy + 0.5) / GRID_SIZE
        zone = "top" if lane_coordinate < 0.66 else "bot" if lane_coordinate > 1.34 else "mid"
        counts[zone] += count
    total = sum(counts.values())
    return {
        **{zone: round(count / total * 100, 1) if total else None for zone, count in counts.items()},
        "events": total,
    }


def _kde_base64(cells: Counter[tuple[int, int]]) -> str:
    """Render sparse 28×28 event cells as a normalized, quantized 56×56 Gaussian KDE."""
    density = [0.0] * (KDE_GRID_SIZE * KDE_GRID_SIZE)
    radius = math.ceil(KDE_SIGMA * 3)
    for (gx, gy), count in cells.items():
        center_x = (gx + 0.5) * 2 - 0.5
        center_y = (gy + 0.5) * 2 - 0.5
        min_x = max(0, math.floor(center_x - radius))
        max_x = min(KDE_GRID_SIZE - 1, math.ceil(center_x + radius))
        min_y = max(0, math.floor(center_y - radius))
        max_y = min(KDE_GRID_SIZE - 1, math.ceil(center_y + radius))
        for y in range(min_y, max_y + 1):
            delta_y = y - center_y
            for x in range(min_x, max_x + 1):
                delta_x = x - center_x
                distance_squared = delta_x * delta_x + delta_y * delta_y
                if distance_squared <= radius * radius:
                    weight = math.exp(-distance_squared / (2 * KDE_SIGMA * KDE_SIGMA))
                    density[y * KDE_GRID_SIZE + x] += count * weight
    maximum = max(density, default=0.0)
    quantized = [round(value / maximum * 255) if maximum else 0 for value in density]
    return base64.b64encode(zlib.compress(bytes(quantized), level=9)).decode("ascii")


def _objective_side(counts: Counter[str]) -> dict[str, dict[str, float | int | None]]:
    grub_herald = counts["grub_herald"]
    drake = counts["drake"]
    total = grub_herald + drake
    return {
        "grub_herald": {
            "takes": grub_herald,
            "pct": round(grub_herald / total * 100, 1) if total else None,
        },
        "drake": {
            "takes": drake,
            "pct": round(drake / total * 100, 1) if total else None,
        },
    }


def _aggregate(payload: dict[str, Any]) -> dict[str, Any]:
    buckets: dict[tuple[str, str, str], dict[str, Any]] = {}
    team_names: dict[str, str] = {}
    positionless = Counter()
    for game in payload["games"]:
        year = str(game["year"])
        if not game.get("junglers"):
            continue
        team_rows = {row["team_id"]: row for row in game["teams"]}
        junglers = game["junglers"]
        team_names.update({team_id: row["name"] for team_id, row in team_rows.items()})
        sides = {team_id: row["side"] for team_id, row in team_rows.items()}
        for team_id, jungler in junglers.items():
            side = sides.get(team_id, "")
            if side not in ("blue", "red"):
                continue
            _add_game(buckets, team_id, year, side)

        histories = game.get("position_histories", {})

        def position_for(player_id: str, event_index: int) -> tuple[int, int] | None:
            return _position_at(histories.get(player_id, b""), event_index)

        kill_events = [event for event in game["events"] if event[2] == "kill"]
        kill_seconds = [float(event[1]) for event in kill_events]
        kill_indices = [int(event[0]) for event in kill_events]
        player_to_team = game["player_to_team"]
        for event in game["events"]:
            event_index, seconds, kind, actor_id, target_id, assists, completed_team = event
            if kind == "kill":
                involved_teams: set[str] = set()
                for team_id, jungler in junglers.items():
                    player_id = jungler["player_id"]
                    if player_id in {actor_id, target_id} or player_id in assists:
                        involved_teams.add(team_id)
                if not involved_teams:
                    continue
                has_assist = bool(assists)
                skirmish = _is_skirmish(
                    float(seconds), kill_seconds, has_assist,
                    int(event_index), kill_indices,
                )
                for team_id in involved_teams:
                    player_id = junglers[team_id]["player_id"]
                    cell = position_for(player_id, int(event_index))
                    if cell is None:
                        positionless["kills"] += 1
                        if skirmish:
                            positionless["skirmishes"] += 1
                        continue
                    side = sides.get(team_id, "")
                    if side not in ("blue", "red"):
                        continue
                    _add_cell(buckets, team_id, year, side, "kills", cell)
                    if skirmish:
                        _add_cell(buckets, team_id, year, side, "skirmishes", cell)
            elif kind in {"dragon", "voidgrub", "rift_herald"}:
                team_id = completed_team or player_to_team.get(actor_id, "")
                if team_id not in junglers:
                    continue
                side = sides.get(team_id, "")
                if side not in ("blue", "red"):
                    continue
                _add_objective(
                    buckets, team_id, year, side,
                    "drake" if kind == "dragon" else "grub_herald",
                )
                player_id = junglers[team_id]["player_id"]
                cell = position_for(player_id, int(event_index))
                if cell is None:
                    positionless["objectives"] += 1
                    continue
                _add_cell(buckets, team_id, year, side, "objectives", cell)

    team_ids = set(team_names)
    for team_id in team_ids:
        for slice_name in YEARS:
            for side_name in SIDES:
                buckets.setdefault((team_id, slice_name, side_name), _new_bucket())

    output_teams: dict[str, Any] = {}
    for team_id in sorted(team_ids):
        slices = {}
        for slice_name in YEARS:
            side_data = {}
            for side_name in SIDES:
                bucket = buckets[(team_id, slice_name, side_name)]
                side_data[side_name] = {
                    "games_included": bucket["games_included"],
                    "kde_b64": _kde_base64(bucket["cells"]["kills"]),
                    "zone_shares": zone_shares(bucket["cells"]["kills"]),
                    "obj_side": _objective_side(bucket["objective_counts"]),
                }
            slices[slice_name] = side_data
        output_teams[team_id] = {"name": team_names[team_id], "slices": slices}

    totals: dict[str, dict[str, int]] = {}
    for slice_name in YEARS:
        totals[slice_name] = {layer: 0 for layer in ("kills", "skirmishes", "objectives")}
        for team_id in team_ids:
            bucket = buckets[(team_id, slice_name, "all")]
            for layer in totals[slice_name]:
                if layer == "objectives":
                    totals[slice_name][layer] += sum(bucket["objective_counts"].values())
                else:
                    totals[slice_name][layer] += sum(bucket["cells"][layer].values())

    stats = dict(payload["stats"])
    stats["positionless_events"] = dict(positionless)
    return {
        "schema_version": 2,
        "meta": {
            **stats,
            "grid": {
                "width": KDE_GRID_SIZE,
                "height": KDE_GRID_SIZE,
                "source_width": GRID_SIZE,
                "source_height": GRID_SIZE,
                "x_bounds": list(X_BOUNDS),
                "y_bounds": list(Y_BOUNDS),
                "v": "1 - (y + 120) / 15100; source gy = floor(v * 28), clamped",
            },
            "density": {"method": "Gaussian KDE", "sigma_cells": KDE_SIGMA, "encoding": "base64 deflate quantized uint8"},
            "time_limit_seconds": PRE_15M_SECONDS,
            "sides": list(SIDES),
            "layers": ["kills_skirmishes"],
            "jungler_identification": {
                "inventory_validated": stats["inventory_validated"],
                "draft_fallback": stats["draft_fallback"],
                "dropped": stats["dropped"],
                "drop_reasons": stats["drop_reasons"],
                "inventory_rule": "Unique player with 1101/1102/1103 companion ID or Scorchclaw/Gustwalker/Mosstomper name in inventory at <=900s.",
                "fallback_rule": "Use one active roster player whose champion uniquely matches the slice3_drafts.pkl JGL pick; ambiguous team-games are dropped.",
            },
            "assist_signal": "Player killAssistsGiven changes in the player-killed-player seriesStateDelta.",
            "skirmish_rule": "A jungler-involved kill with any credited assist, or within 15 seconds of a distinct kill in that game.",
            "objective_rule": "Exact player-completed-slayDragon, player-completed-slayVoidGrub, and player-completed-slayRiftHerald events; team-wide takes are attributed to the actor's team jungler. Drake subtypes are excluded.",
            "position_rule": "Latest valid jungler grid cell at or before the event; (0,0) positions are treated as stale and skipped.",
            "event_totals": totals,
        },
        "teams": output_teams,
    }


def _prepare_cache(
    data_dir: Path,
    force_cache: bool = False,
) -> tuple[dict[str, Any], bool]:
    series_rows, valid_sessions, games, _ = _load_completed_games(data_dir)
    roster_by_game = _load_rosters(data_dir, games)
    draft_payload, draft_by_key = _load_draft_records()
    fallback = _fallback_junglers(games, roster_by_game, draft_by_key)
    fingerprint = _input_fingerprint(data_dir, series_rows, games, draft_payload)
    cached = _cached_events(fingerprint, force_cache)
    if cached is not None and isinstance(cached.get("payload"), dict):
        return cached["payload"], True
    runtime, scanned_series = _scan_feeds(
        data_dir, series_rows, valid_sessions, games, roster_by_game,
    )
    payload = _finalize_cache(runtime, games, fallback, roster_by_game, scanned_series)
    _write_cache(fingerprint, payload)
    return payload, False


def _load_cached_payload() -> dict[str, Any]:
    try:
        with CACHE_PATH.open("rb") as handle:
            cached = pickle.load(handle)
    except (OSError, EOFError, ValueError, TypeError, pickle.UnpicklingError) as error:
        raise RuntimeError(f"Unable to load cached jungler events at {CACHE_PATH}") from error
    payload = cached.get("payload") if isinstance(cached, dict) else None
    if not isinstance(payload, dict) or not isinstance(payload.get("games"), list):
        raise RuntimeError(f"Cached jungler events are invalid at {CACHE_PATH}")
    return payload


def build_jungler_heatmap(
    data_dir: Path = DATA_DIR,
    output_path: Path = OUTPUT_PATH,
    force_cache: bool = False,
    from_cache: bool = False,
) -> tuple[dict[str, Any], bool]:
    if from_cache:
        payload, cache_hit = _load_cached_payload(), True
    else:
        payload, cache_hit = _prepare_cache(Path(data_dir), force_cache)
    result = _aggregate(payload)
    output_path = Path(output_path)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    serialized = json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n"
    output_path.write_text(serialized, encoding="utf-8")
    return result, cache_hit


def _sample_team(result: dict[str, Any], name_key: str) -> tuple[str, dict[str, Any]] | None:
    target = normalize_key(name_key)
    for team_id, team in result["teams"].items():
        if normalize_key(team["name"]) == target:
            return team_id, team
    return None


def _print_team_sample(name: str, result: dict[str, Any]) -> None:
    found = _sample_team(result, name)
    if found is None:
        print(f"{name}: not present")
        return
    team_id, team = found
    all_slice = team["slices"]["all"]["all"]
    print(
        f"{team['name']} ({team_id}): games={all_slice['games_included']} "
        f"zone_shares={all_slice['zone_shares']} obj_side={all_slice['obj_side']}"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=DATA_DIR)
    parser.add_argument("--output", type=Path, default=OUTPUT_PATH)
    parser.add_argument("--force-cache", action="store_true", help="rescan all indexed feeds")
    parser.add_argument("--from-cache", action="store_true", help="rebuild output without reading feed files")
    args = parser.parse_args()
    if args.from_cache and args.force_cache:
        parser.error("--from-cache and --force-cache cannot be used together")
    started = time.perf_counter()
    result, cache_hit = build_jungler_heatmap(args.data_dir, args.output, args.force_cache, args.from_cache)
    elapsed = time.perf_counter() - started
    stats = result["meta"]
    size_kb = args.output.stat().st_size / 1024
    print(
        f"feeds={'cache' if cache_hit else 'scanned'} series={stats['series_scanned']} "
        f"games={stats['games_scanned']}/{stats['games_indexed']}"
    )
    print(
        f"junglers inventory={stats['inventory_validated']} fallback={stats['draft_fallback']} "
        f"dropped={stats['dropped']} reasons={stats['drop_reasons']}"
    )
    print(f"events all={stats['event_totals']['all']} 2026={stats['event_totals']['2026']}")
    print(f"top-level keys={list(result)} output={size_kb:.1f} KB runtime={elapsed:.2f}s")
    _print_team_sample("Cloud9 Kia", result)
    _print_team_sample("100 Thieves", result)


if __name__ == "__main__":
    main()