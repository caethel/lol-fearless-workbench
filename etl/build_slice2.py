"""Build local role inference and draft-slot aggregates from GRID feeds."""

from __future__ import annotations

import io
import hashlib
import json
import math
import random
import statistics
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from concurrent.futures import ProcessPoolExecutor, as_completed
from itertools import permutations
from pathlib import Path
from typing import Any

try:
    from .build_slice1 import (
        DATA_DIR,
        OUTPUT_DIR,
        PROJECT_ROOT,
        CompletedGame,
        DraftEntry,
        SessionData,
        _session_number,
        clock_seconds,
        game_states,
        load_roles,
        normalize_key,
        normalize_name,
        read_csv,
        replay_draft_event,
        truth,
        build_slice1,
    )
except ImportError:
    from build_slice1 import (
        DATA_DIR,
        OUTPUT_DIR,
        PROJECT_ROOT,
        CompletedGame,
        DraftEntry,
        SessionData,
        _session_number,
        clock_seconds,
        game_states,
        load_roles,
        normalize_key,
        normalize_name,
        read_csv,
        replay_draft_event,
        truth,
        build_slice1,
    )

import zstandard

try:
    import orjson
except ImportError:
    orjson = None


ROLES = ("TOP", "JGL", "MID", "BOT", "SUP")
SLICES = ("all", "y2026")
ROLE_WEIGHT_CHAMP = 2.8
ROLE_WEIGHT_JUNGLE = 2.4
ROLE_WEIGHT_VISION = 1.8
ROLE_WEIGHT_CS = 1.0
ROLE_WEIGHT_LANE = 1.8
ROLE_WEIGHT_HARD_LANE_OVERRIDE = 5.0
ROLE_WEIGHT_PLAYER_RUN = 10.0
EXTREME_NON_TOP_CHAMPIONS = {"miss fortune", "ashe", "jinx"}
MAP_DIAGONAL_SCALE = 15_000.0
CAMP_EVENT_FRAGMENTS = (
    "riftscuttler", "voidgrub", "brambleback", "sentinel", "gromp", "krug", "raptor", "wolf",
)
REPORT_PATH = PROJECT_ROOT / "etl" / "slice2_spotcheck.md"
CACHE_DIR = PROJECT_ROOT / "etl" / ".cache"
RANDOM_SEED = 261_219
CACHE_VERSION = 1


@dataclass
class PlayerTelemetry:
    neutral_kills: int = 0
    scuttler_kills: int = 0
    unit_camp_kills: float = 0.0
    cs_count: float | None = None
    vision_score: float | None = None
    vision_per_minute: float | None = None
    damage_dealt: float | None = None
    latest_net_worth: float | None = None
    jungle_item_or_smite: bool = False
    positions: dict[int, tuple[float, float]] = field(default_factory=dict)


@dataclass
class InferredPlayer:
    player_id: str
    champion_key: str
    champion_name: str
    prior: list[str]
    role: str = ""
    jungle_kills: int = 0
    vision_per_minute: float | None = None
    cs_per_minute: float | None = None
    position_samples: int = 0
    position: tuple[float, float] | None = None
    lane_scores: dict[str, float] = field(default_factory=dict)
    jungle_z: float = 0.0
    vision_z: float = 0.0
    cs_z: float = 0.0
    position_weight: float = ROLE_WEIGHT_LANE
    role_confidence: str | None = None


@dataclass
class TeamGameInference:
    game: CompletedGame
    date: str
    team_id: str
    team_name: str
    side: str
    delta_conf: float
    players: list[InferredPlayer]


def finite_number(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    try:
        result = float(value)
    except (TypeError, ValueError):
        return None
    return result if math.isfinite(result) else None


def minion_spawn_seconds(year: str) -> int:
    return 30 if str(year) == "2026" else 65


def early_sampling_window(year: str) -> tuple[int, int]:
    spawn = minion_spawn_seconds(year)
    return spawn + 60, spawn + 300


def position_weight_for_date(date_value: str) -> float:
    return 0.25 if str(date_value)[:10] < "2025-03-05" else 1.0


def solve_assignment(score_matrix: list[list[float]]) -> tuple[tuple[str, ...], float, float]:
    """Return the best one-to-one role assignment and its runner-up margin."""
    if len(score_matrix) != 5 or any(len(row) != 5 for row in score_matrix):
        raise ValueError("Role assignment requires a 5 by 5 score matrix")
    scored: list[tuple[float, tuple[int, ...]]] = []
    for role_indices in permutations(range(5)):
        score = sum(float(score_matrix[player_index][role_index])
                    for player_index, role_index in enumerate(role_indices))
        scored.append((score, role_indices))
    scored.sort(key=lambda item: (-item[0], item[1]))
    best_score, best_assignment = scored[0]
    runner_up_score = scored[1][0]
    assignment = tuple(ROLES[role_index] for role_index in best_assignment)
    return assignment, best_score, max(0.0, best_score - runner_up_score)


def _z_scores(values: list[float | None]) -> list[float]:
    observed = [value for value in values if value is not None and math.isfinite(value)]
    if len(observed) < 2:
        return [0.0 for _ in values]
    center = statistics.mean(observed)
    deviation = statistics.pstdev(observed)
    if deviation <= 1e-9:
        return [0.0 for _ in values]
    return [
        max(-3.0, min(3.0, (float(value) - center) / deviation))
        if value is not None else 0.0
        for value in values
    ]


def _orientation(players: list[InferredPlayer], fallback: float = 1.0) -> float:
    top_deltas = []
    bot_deltas = []
    for player in players:
        if player.position is None:
            continue
        delta = player.position[0] - player.position[1]
        if "TOP" in player.prior and not {"BOT", "MID"}.intersection(player.prior):
            top_deltas.append(delta)
        if "BOT" in player.prior and not {"TOP", "MID"}.intersection(player.prior):
            bot_deltas.append(delta)
    if top_deltas and bot_deltas:
        return 1.0 if statistics.median(top_deltas) > statistics.median(bot_deltas) else -1.0
    return fallback


def _player_role_scores(player: InferredPlayer) -> list[float]:
    scores = []
    for role in ROLES:
        score = ROLE_WEIGHT_CHAMP if role in player.prior else 0.0
        if role == "JGL":
            score += ROLE_WEIGHT_JUNGLE * player.jungle_z
        else:
            score -= ROLE_WEIGHT_JUNGLE * player.jungle_z * 0.25
        if role == "SUP":
            score += ROLE_WEIGHT_VISION * player.vision_z
            score -= ROLE_WEIGHT_CS * player.cs_z
        elif role == "BOT":
            score -= ROLE_WEIGHT_VISION * player.vision_z
            score += ROLE_WEIGHT_CS * player.cs_z
        if role == "TOP" and _overrides_extreme_lane_prior(player, role):
            score -= ROLE_WEIGHT_HARD_LANE_OVERRIDE
        score += player.position_weight * player.lane_scores.get(role, 0.0)
        scores.append(score)
    return scores


def _overrides_extreme_lane_prior(player: InferredPlayer, role: str) -> bool:
    return role == "TOP" and player.champion_name.casefold() in EXTREME_NON_TOP_CHAMPIONS \
        and "TOP" not in player.prior


def _role_confidence_flag(player: InferredPlayer, role: str) -> str | None:
    return "warning: hard lane prior overridden" if _overrides_extreme_lane_prior(player, role) else None


def _position_lane_scores(players: list[InferredPlayer], orientation: float | None = None) -> None:
    if orientation is None:
        orientation = _orientation(players)
    raw: dict[str, list[float | None]] = {role: [] for role in ("TOP", "MID", "BOT")}
    for player in players:
        if player.position is None:
            for role in raw:
                raw[role].append(None)
            continue
        signed_delta = orientation * (player.position[0] - player.position[1]) / MAP_DIAGONAL_SCALE
        raw["TOP"].append(signed_delta)
        raw["BOT"].append(-signed_delta)
        raw["MID"].append(1.0 - abs(signed_delta))
    standardized = {role: _z_scores(values) for role, values in raw.items()}
    for player_index, player in enumerate(players):
        player.lane_scores = {
            "TOP": standardized["TOP"][player_index],
            "MID": standardized["MID"][player_index],
            "BOT": standardized["BOT"][player_index],
        }


def _team_game_players(
    game_key: tuple[str, int, str],
    team_id: str,
    roster_by_game: dict[tuple[str, int, str], dict[str, dict[str, str]]],
    telemetry: dict[tuple[str, int, str], dict[str, PlayerTelemetry]],
    role_lookup: dict[str, list[str]],
    duration_seconds: dict[tuple[str, int, str], float],
    game_date: str,
) -> list[InferredPlayer]:
    roster = roster_by_game.get(game_key, {})
    selected = [player for player in roster.values() if player["team_id"] == team_id]
    if len(selected) != 5:
        raise ValueError(
            f"Expected five active roster players for {game_key}/{team_id}; found {len(selected)}"
        )
    result = []
    for player in sorted(selected, key=lambda item: item["player_id"]):
        champion_name = normalize_name(player.get("character_name"))
        champion_key = normalize_key(champion_name)
        source = telemetry.get(game_key, {}).get(player["player_id"], PlayerTelemetry())
        duration_minutes = max(1.0, duration_seconds.get(game_key, 0.0) / 60.0)
        vision = source.vision_per_minute
        if vision is None and source.vision_score is not None:
            vision = source.vision_score / duration_minutes
        cs_per_minute = source.cs_count / duration_minutes if source.cs_count is not None else None
        positions = list(source.positions.values())
        position = (
            (statistics.mean(point[0] for point in positions),
             statistics.mean(point[1] for point in positions))
            if positions else None
        )
        result.append(InferredPlayer(
            player_id=player["player_id"],
            champion_key=champion_key,
            champion_name=champion_name,
            prior=role_lookup.get(champion_key, []),
            jungle_kills=max(source.unit_camp_kills, source.neutral_kills) + source.scuttler_kills
                + (2 if source.jungle_item_or_smite else 0),
            vision_per_minute=vision,
            cs_per_minute=cs_per_minute,
            position_samples=len(positions),
            position=position,
            position_weight=ROLE_WEIGHT_LANE * position_weight_for_date(game_date),
        ))
    jungle_z = _z_scores([player.jungle_kills for player in result])
    vision_z = _z_scores([player.vision_per_minute for player in result])
    cs_z = _z_scores([player.cs_per_minute for player in result])
    for index, player in enumerate(result):
        player.jungle_z = jungle_z[index]
        player.vision_z = vision_z[index]
        player.cs_z = cs_z[index]
    return result


def _build_slot_counts(
    team_game_picks: list[dict[str, Any]],
    year: str | None = None,
    game_numbers: range | None = None,
) -> dict[str, Any]:
    matrix: dict[str, Any] = {
        "blue_games": 0,
        "red_games": 0,
        "slots": {
            f"{side}{index}": {role: 0 for role in ROLES}
            for side in ("B", "R") for index in range(1, 6)
        },
        "slot_games": {
            f"{side}{index}": 0
            for side in ("B", "R") for index in range(1, 6)
        },
        "pick_order": {f"P{index}": {role: 0 for role in ROLES} for index in range(1, 11)},
        "pick_order_games": {f"P{index}": 0 for index in range(1, 11)},
        "early_hold": {side: {role: 0 for role in ROLES} for side in ("Blue", "Red")},
        "late_hold": {side: {role: 0 for role in ROLES} for side in ("Blue", "Red")},
    }
    for team_game in team_game_picks:
        if year is not None and team_game["year"] != year:
            continue
        game_number = team_game.get("game_number")
        if isinstance(game_number, bool) or not isinstance(game_number, int) or not 1 <= game_number <= 5:
            raise ValueError(f"Invalid game number for slot matrix: {team_game!r}")
        if game_numbers is not None and game_number not in game_numbers:
            continue
        side = team_game["side"]
        if side not in {"Blue", "Red"}:
            continue
        matrix[f"{side.lower()}_games"] += 1
        side_code = "B" if side == "Blue" else "R"
        picks = sorted(team_game["picks"], key=lambda pick: pick["order"])
        if len(picks) != 5:
            raise ValueError(f"Expected five team picks in {team_game!r}; found {len(picks)}")
        for slot_index, pick in enumerate(picks, start=1):
            role = pick["role"]
            order = int(pick["order"])
            if role not in ROLES or not 1 <= order <= 10:
                raise ValueError(f"Invalid slot-matrix pick: {pick!r}")
            slot_key = f"{side_code}{slot_index}"
            matrix["slots"][slot_key][role] += 1
            matrix["slot_games"][slot_key] += 1
            order_key = f"P{order}"
            matrix["pick_order"][order_key][role] += 1
            matrix["pick_order_games"][order_key] += 1
            if slot_index <= 3:
                matrix["early_hold"][side][role] += 1
            else:
                matrix["late_hold"][side][role] += 1
    return matrix


def build_slot_matrix(team_game_picks: list[dict[str, Any]], year: str | None = None) -> dict[str, Any]:
    """Aggregate side slots, global pick order, and Fearless game-number buckets."""
    return {
        **_build_slot_counts(team_game_picks, year),
        "game_number_buckets": {
            "all_games": _build_slot_counts(team_game_picks, year),
            "g1_2": _build_slot_counts(team_game_picks, year, range(1, 3)),
            "g3_plus": _build_slot_counts(team_game_picks, year, range(3, 6)),
        },
    }


def build_team_matchup_record(
    team_id: str,
    games: list[CompletedGame] | dict[tuple[str, int, str], CompletedGame],
    year: str | None = None,
) -> dict[str, Any]:
    """Count a team's overall and side-specific wins and games for one year slice."""
    result: dict[str, Any] = {
        "overall": {"games": 0, "wins": 0},
        "sides": {side: {"games": 0, "wins": 0} for side in ("Blue", "Red")},
    }
    for game in games.values() if isinstance(games, dict) else games:
        if year is not None and game.year != year:
            continue
        if game.team1_id == team_id:
            side = game.team1_side
        elif game.team2_id == team_id:
            side = game.team2_side
        else:
            continue
        if side not in {"Blue", "Red"}:
            raise ValueError(f"Invalid side {side!r} for {team_id} in game {game.key}")
        won = int(game.winner_team_id == team_id)
        result["overall"]["games"] += 1
        result["overall"]["wins"] += won
        result["sides"][side]["games"] += 1
        result["sides"][side]["wins"] += won
    return result


def _load_completed_games(data_dir: Path):
    series_rows = {
        str(row.get("series_id") or ""): row
        for row in read_csv(data_dir / "lol" / "series.csv")
    }
    valid_sessions: dict[str, set[int]] = defaultdict(set)
    games: dict[tuple[str, int, str], CompletedGame] = {}
    game_dates: dict[tuple[str, int, str], str] = {}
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
        started_at = str(row.get("started_at") or series_row.get("scheduled_start") or "")
        year = started_at[:4]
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
            team1_name=normalize_name(row.get("team1_name")),
            team1_side=str(row.get("team1_side") or "").title(),
            team2_id=str(row.get("team2_id") or ""),
            team2_name=normalize_name(row.get("team2_name")),
            team2_side=str(row.get("team2_side") or "").title(),
            winner_team_id=str(row.get("winner_team_id") or ""),
        )
        games[game.key] = game
        game_dates[game.key] = started_at[:10]
    if not games:
        raise ValueError("No valid completed LoL games found in the selected data directory")
    return series_rows, valid_sessions, games, game_dates


def _load_rosters(data_dir: Path, games: dict[tuple[str, int, str], CompletedGame]):
    roster_by_game: dict[tuple[str, int, str], dict[str, dict[str, str]]] = defaultdict(dict)
    for row in read_csv(data_dir / "meta" / "rosters.csv"):
        if (row.get("title") or "").lower() != "lol":
            continue
        try:
            session_number = int(row.get("session") or 1)
        except ValueError:
            continue
        key = str(row.get("series_id") or ""), session_number, str(row.get("game_id") or "")
        if key not in games or (row.get("participation_status") or "").lower() != "active":
            continue
        player_id = str(row.get("player_id") or "")
        character_id = str(row.get("character_id") or "")
        character_name = normalize_name(row.get("character_name"))
        if not player_id or not character_id or not character_name:
            continue
        roster_by_game[key][player_id] = {
            "player_id": player_id,
            "player_name": normalize_name(row.get("player_name")),
            "team_id": str(row.get("team_id") or ""),
            "character_id": character_id,
            "character_name": character_name,
        }
    return roster_by_game


def _has_jungle_item_or_smite(player: dict[str, Any]) -> bool:
    labels: list[str] = []
    abilities = player.get("abilities")
    if isinstance(abilities, list):
        labels.extend(str(item.get("name") or "") for item in abilities if isinstance(item, dict))
    inventory = player.get("inventory")
    items = inventory.get("items") if isinstance(inventory, dict) else None
    if isinstance(items, list):
        labels.extend(str(item.get("name") or "") for item in items if isinstance(item, dict))
    return any("smite" in label.lower() or "jungle" in label.lower() for label in labels)


def _unit_kill_features(player: dict[str, Any], year: str) -> tuple[float | None, float]:
    unit_kills = player.get("unitKills")
    if not isinstance(unit_kills, list):
        return None, 0.0
    cs_count = 0.0
    has_cs = False
    camp_count = 0.0
    for unit in unit_kills:
        if not isinstance(unit, dict):
            continue
        name = str(unit.get("unitName") or "").lower()
        count = finite_number(unit.get("count"))
        if count is None:
            continue
        if "minion" in name and "neutral" not in name:
            cs_count += count
            has_cs = True
        if year == "2026" and "neutralminion" in name:
            camp_count += count
    return cs_count if has_cs else None, camp_count


def _is_jungle_camp_event(event: dict[str, Any], event_type: str) -> bool:
    lowered_type = event_type.lower()
    if any(fragment in lowered_type for fragment in CAMP_EVENT_FRAGMENTS):
        return True
    target = event.get("target")
    target = target if isinstance(target, dict) else {}
    target_state = target.get("state")
    target_state = target_state if isinstance(target_state, dict) else {}
    target_name = str(target_state.get("name") or "").lower()
    return any(fragment in target_name for fragment in CAMP_EVENT_FRAGMENTS)


def _record_player_snapshot(
    player: dict[str, Any],
    game_key: tuple[str, int, str],
    second: float | None,
    year: str,
    roster_by_game: dict[tuple[str, int, str], dict[str, dict[str, str]]],
    telemetry: dict[tuple[str, int, str], dict[str, PlayerTelemetry]],
) -> None:
    player_id = str(player.get("id") or "")
    if not player_id or player_id not in roster_by_game.get(game_key, {}):
        return
    record = telemetry[game_key].setdefault(player_id, PlayerTelemetry())
    for field_name, attribute in (
        ("visionScore", "vision_score"),
        ("visionScorePerMinute", "vision_per_minute"),
        ("damageDealt", "damage_dealt"),
        ("netWorth", "latest_net_worth"),
    ):
        value = finite_number(player.get(field_name))
        if value is not None:
            setattr(record, attribute, value)
    cs_count, unit_camp_kills = _unit_kill_features(player, year)
    if cs_count is not None:
        record.cs_count = cs_count
    record.unit_camp_kills = max(record.unit_camp_kills, unit_camp_kills)
    record.jungle_item_or_smite = record.jungle_item_or_smite or _has_jungle_item_or_smite(player)
    if second is None:
        return
    early_start, early_end = early_sampling_window(year)
    if not early_start <= second <= early_end:
        return
    position = player.get("position")
    if not isinstance(position, dict):
        return
    x = finite_number(position.get("x"))
    y = finite_number(position.get("y"))
    if x is None or y is None:
        return
    record.positions[int(second // 5)] = (x, y)


def _json_bytes(value: Any) -> bytes:
    if orjson is not None:
        return orjson.dumps(value)
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def _json_loads(value: bytes) -> Any:
    return orjson.loads(value) if orjson is not None else json.loads(value)


def _encode_scan_result(
    session_data: dict[tuple[str, int], SessionData],
    telemetry: dict[tuple[str, int, str], dict[str, PlayerTelemetry]],
    duration_seconds: dict[tuple[str, int, str], float],
) -> dict[str, Any]:
    return {
        "sessions": [
            {
                "session": session_number,
                "format": data.format,
                "rollback_count": data.rollback_count,
                "unmatched_rollbacks": data.unmatched_rollbacks,
                "drafts": [
                    {"game_id": key[2], "entries": [entry.__dict__ for entry in entries]}
                    for key, entries in data.drafts.items()
                ],
                "clocks": [
                    {"game_id": key[2], "seconds": seconds}
                    for key, seconds in data.clocks.items()
                ],
            }
            for (_series_id, session_number), data in session_data.items()
        ],
        "telemetry": [
            {
                "session": session_number,
                "game_id": game_id,
                "players": {
                    player_id: {
                        "neutral_kills": item.neutral_kills,
                        "scuttler_kills": item.scuttler_kills,
                        "unit_camp_kills": item.unit_camp_kills,
                        "cs_count": item.cs_count,
                        "vision_score": item.vision_score,
                        "vision_per_minute": item.vision_per_minute,
                        "damage_dealt": item.damage_dealt,
                        "latest_net_worth": item.latest_net_worth,
                        "jungle_item_or_smite": item.jungle_item_or_smite,
                        "positions": [
                            [second, position[0], position[1]]
                            for second, position in item.positions.items()
                        ],
                    }
                    for player_id, item in players.items()
                },
            }
            for (_series_id, session_number, game_id), players in telemetry.items()
        ],
        "durations": [
            {"session": session_number, "game_id": game_id, "seconds": seconds}
            for (_series_id, session_number, game_id), seconds in duration_seconds.items()
        ],
    }


def _decode_scan_result(series_id: str, value: dict[str, Any]):
    session_data: dict[tuple[str, int], SessionData] = {}
    telemetry: dict[tuple[str, int, str], dict[str, PlayerTelemetry]] = defaultdict(dict)
    duration_seconds: dict[tuple[str, int, str], float] = {}
    for row in value["sessions"]:
        session_number = int(row["session"])
        session = SessionData(
            format=row["format"],
            rollback_count=int(row["rollback_count"]),
            unmatched_rollbacks=int(row["unmatched_rollbacks"]),
        )
        for draft in row["drafts"]:
            game_key = series_id, session_number, str(draft["game_id"])
            session.drafts[game_key] = []
            for entry in draft["entries"]:
                session.drafts[game_key].append(DraftEntry(
                    event_id=str(entry["event_id"]),
                    game_key=game_key,
                    team_id=str(entry["team_id"]),
                    action=str(entry["action"]),
                    champion_id=str(entry["champion_id"]),
                    champion_key=str(entry["champion_key"]),
                    champion_name=str(entry["champion_name"]),
                    active=bool(entry["active"]),
                ))
        for clock in row["clocks"]:
            session.clocks[(series_id, session_number, str(clock["game_id"]))] = float(clock["seconds"])
        session_data[(series_id, session_number)] = session
    telemetry_fields = (
        "neutral_kills", "scuttler_kills", "unit_camp_kills", "cs_count", "vision_score",
        "vision_per_minute", "damage_dealt", "latest_net_worth", "jungle_item_or_smite",
    )
    for row in value["telemetry"]:
        game_key = series_id, int(row["session"]), str(row["game_id"])
        for player_id, encoded in row["players"].items():
            item = PlayerTelemetry(**{name: encoded[name] for name in telemetry_fields})
            item.positions = {
                int(second): (float(x), float(y))
                for second, x, y in encoded["positions"]
            }
            telemetry[game_key][str(player_id)] = item
    for row in value["durations"]:
        duration_seconds[(series_id, int(row["session"]), str(row["game_id"]))] = float(row["seconds"])
    return session_data, telemetry, duration_seconds


def _scan_one_series(args: tuple[Any, ...]):
    data_dir, series_id, series_row, valid_sessions, games, roster_by_game, character_names = args
    data_dir = Path(data_dir)
    session_data: dict[tuple[str, int], SessionData] = defaultdict(SessionData)
    telemetry: dict[tuple[str, int, str], dict[str, PlayerTelemetry]] = defaultdict(dict)
    duration_seconds: dict[tuple[str, int, str], float] = {}
    event_index: dict[tuple[str, int, str], DraftEntry] = {}
    feed_path = data_dir / str(series_row["file"])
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
                if current_session not in valid_sessions:
                    continue
                session = session_data[(series_id, current_session)]
                for event in events:
                    if not isinstance(event, dict):
                        continue
                    states = game_states(event.get("seriesState"))
                    game_ids: list[str] = []
                    for game_state in states:
                        game_id = str(game_state.get("id") or "")
                        if not game_id:
                            continue
                        game_ids.append(game_id)
                        game_key = series_id, current_session, game_id
                        game = games.get(game_key)
                        if game is None:
                            continue
                        seconds = clock_seconds(game_state.get("clock"))
                        if seconds is not None:
                            duration_seconds[game_key] = seconds
                        else:
                            seconds = None
                        for team_state in game_state.get("teams", []):
                            if not isinstance(team_state, dict):
                                continue
                            players = team_state.get("players", [])
                            if not isinstance(players, list):
                                continue
                            for player in players:
                                if isinstance(player, dict):
                                    _record_player_snapshot(
                                        player, game_key, seconds, game.year,
                                        roster_by_game, telemetry,
                                    )
                    replay_draft_event(
                        event, series_id, current_session, session, event_index,
                        game_ids, character_names,
                    )
                    event_type = str(event.get("type") or "")
                    if not _is_jungle_camp_event(event, event_type):
                        continue
                    if not game_ids:
                        continue
                    game_key = series_id, current_session, game_ids[-1]
                    if game_key not in games:
                        continue
                    actor = event.get("actor")
                    actor = actor if isinstance(actor, dict) else {}
                    player_id = str(actor.get("id") or "")
                    if player_id not in roster_by_game.get(game_key, {}):
                        continue
                    record = telemetry[game_key].setdefault(player_id, PlayerTelemetry())
                    record.neutral_kills += 1
                    if "RiftScuttler" in event_type:
                        record.scuttler_kills += 1
    return session_data, telemetry, duration_seconds


def _series_cache_fingerprint(
    series_id: str,
    feed_path: Path,
    valid_sessions: set[int],
    games: dict[tuple[str, int, str], CompletedGame],
    roster_by_game: dict[tuple[str, int, str], dict[str, dict[str, str]]],
    character_names: dict[str, str],
    parser_signature: str,
) -> str:
    stat = feed_path.stat()
    value = {
        "version": CACHE_VERSION,
        "parser": parser_signature,
        "feed": {
            "path": str(feed_path), "size": stat.st_size, "mtime_ns": stat.st_mtime_ns,
        },
        "valid_sessions": sorted(valid_sessions),
        "games": [
            game.__dict__ for key, game in sorted(games.items()) if key[0] == series_id
        ],
        "rosters": [
            {"session": key[1], "game_id": key[2], "players": sorted(players.items())}
            for key, players in sorted(roster_by_game.items()) if key[0] == series_id
        ],
        "characters": character_names,
    }
    return hashlib.sha256(_json_bytes(value)).hexdigest()


def _scan_feeds(
    data_dir: Path,
    series_rows: dict[str, dict[str, str]],
    valid_sessions: dict[str, set[int]],
    games: dict[tuple[str, int, str], CompletedGame],
    game_dates: dict[tuple[str, int, str], str],
    roster_by_game: dict[tuple[str, int, str], dict[str, dict[str, str]]],
    cache_dir: Path = CACHE_DIR,
):
    session_data: dict[tuple[str, int], SessionData] = defaultdict(SessionData)
    telemetry: dict[tuple[str, int, str], dict[str, PlayerTelemetry]] = defaultdict(dict)
    duration_seconds: dict[tuple[str, int, str], float] = {}
    character_names = {
        str(row.get("character_id") or ""): normalize_name(row.get("name"))
        for row in read_csv(data_dir / "meta" / "characters.csv")
        if (row.get("title") or "lol").lower() == "lol"
    }
    relevant_series = {game.series_id for game in games.values()}
    parser_hash = hashlib.sha256(
        Path(__file__).read_bytes() + (Path(__file__).with_name("build_slice1.py")).read_bytes()
    ).hexdigest()
    series_ids = sorted(relevant_series)
    pending = []
    completed = 0

    def report_progress() -> None:
        nonlocal completed
        completed += 1
        if completed % 50 == 0:
            print(f"Scanned {completed}/{len(series_ids)} series", flush=True)

    def merge(result) -> None:
        scanned_sessions, scanned_telemetry, scanned_durations = result
        session_data.update(scanned_sessions)
        telemetry.update(scanned_telemetry)
        duration_seconds.update(scanned_durations)

    cache_dir.mkdir(parents=True, exist_ok=True)
    for series_id in series_ids:
        series_row = series_rows.get(series_id)
        if not series_row or not series_row.get("file"):
            raise ValueError(f"No feed index entry for completed series {series_id}")
        feed_path = data_dir / str(series_row["file"])
        if not feed_path.is_file():
            raise ValueError(f"Missing GRID feed for completed series {series_id}: {feed_path}")
        fingerprint = _series_cache_fingerprint(
            series_id, feed_path, valid_sessions.get(series_id, set()), games,
            roster_by_game, character_names, parser_hash,
        )
        cache_path = cache_dir / f"{hashlib.sha256(series_id.encode()).hexdigest()[:24]}.json"
        try:
            cached = _json_loads(cache_path.read_bytes())
            if cached.get("fingerprint") == fingerprint:
                merge(_decode_scan_result(series_id, cached["result"]))
                report_progress()
                continue
        except (OSError, ValueError, TypeError, KeyError):
            pass
        games_for_series = {key: game for key, game in games.items() if key[0] == series_id}
        rosters_for_series = {
            key: roster for key, roster in roster_by_game.items() if key[0] == series_id
        }
        pending.append((
            series_id,
            fingerprint,
            cache_path,
            (
                str(data_dir), series_id, series_row, valid_sessions.get(series_id, set()),
                games_for_series, rosters_for_series, character_names,
            ),
        ))

    if pending:
        with ProcessPoolExecutor(max_workers=4) as executor:
            futures = {
                executor.submit(_scan_one_series, args): (series_id, fingerprint, cache_path)
                for series_id, fingerprint, cache_path, args in pending
            }
            for future in as_completed(futures):
                series_id, fingerprint, cache_path = futures[future]
                result = future.result()
                merge(result)
                cache_entry = {
                    "fingerprint": fingerprint,
                    "result": _encode_scan_result(*result),
                }
                temporary_path = cache_path.with_suffix(".tmp")
                temporary_path.write_bytes(_json_bytes(cache_entry))
                temporary_path.replace(cache_path)
                report_progress()
    return session_data, telemetry, duration_seconds


def _infer_team_games(
    games: dict[tuple[str, int, str], CompletedGame],
    game_dates: dict[tuple[str, int, str], str],
    roster_by_game: dict[tuple[str, int, str], dict[str, dict[str, str]]],
    telemetry: dict[tuple[str, int, str], dict[str, PlayerTelemetry]],
    duration_seconds: dict[tuple[str, int, str], float],
    role_lookup: dict[str, list[str]],
    team_names: dict[str, str],
) -> list[TeamGameInference]:
    results = []
    for game in sorted(games.values(), key=lambda item: (
        item.series_id, item.session, item.game_number, item.game_id
    )):
        contexts = []
        for team_id, team_name, side in (
            (game.team1_id, game.team1_name, game.team1_side),
            (game.team2_id, game.team2_name, game.team2_side),
        ):
            players = _team_game_players(
                game.key, team_id, roster_by_game, telemetry, role_lookup,
                duration_seconds, game_dates[game.key],
            )
            contexts.append((team_id, team_name, side, players))
        default_orientation = -1.0 if game.year == "2026" else 1.0
        orientation = _orientation(
            [player for _team_id, _team_name, _side, players in contexts for player in players],
            default_orientation,
        )
        for team_id, team_name, side, players in contexts:
            _position_lane_scores(players, orientation)
            roles, _best, margin = solve_assignment(
                [_player_role_scores(player) for player in players]
            )
            for player, role in zip(players, roles):
                player.role = role
                player.role_confidence = _role_confidence_flag(player, role)
            results.append(TeamGameInference(
                game=game,
                date=game_dates[game.key],
                team_id=team_id,
                team_name=team_names.get(team_id) or team_name,
                side=side,
                delta_conf=margin,
                players=players,
            ))
    _correct_modal_roles(results)
    return results


def _correct_modal_roles(inferences: list[TeamGameInference]) -> None:
    """Re-solve using nearest sustained player-year role runs as soft priors."""
    groups: dict[tuple[str, str], list[tuple[TeamGameInference, InferredPlayer]]] = defaultdict(list)
    for inference in inferences:
        for player in inference.players:
            groups[(player.player_id, inference.game.year)].append((inference, player))

    priors: dict[int, str] = {}
    for appearances in groups.values():
        appearances.sort(key=lambda item: (
            item[0].date, item[0].game.series_id, item[0].game.session,
            item[0].game.game_number, item[0].game.game_id, item[0].team_id,
        ))
        if len(appearances) < 5:
            continue
        runs: list[tuple[int, int, str]] = []
        start = 0
        for end in range(1, len(appearances) + 1):
            if end == len(appearances) or appearances[end][1].role != appearances[start][1].role:
                if end - start >= 5:
                    runs.append((start, end - 1, appearances[start][1].role))
                start = end
        if not runs:
            continue
        for index, (_, player) in enumerate(appearances):
            nearest = min(runs, key=lambda run: (max(run[0] - index, index - run[1], 0), run[0]))
            priors[id(player)] = nearest[2]

    for inference in inferences:
        scores = []
        for player in inference.players:
            row = _player_role_scores(player)
            prior = priors.get(id(player))
            if prior is not None:
                row[ROLES.index(prior)] += ROLE_WEIGHT_PLAYER_RUN
            scores.append(row)
        roles, _best, inference.delta_conf = solve_assignment(scores)
        for player, role in zip(inference.players, roles):
            player.role = role
            player.role_confidence = _role_confidence_flag(player, role)


def _empty_role_stats() -> dict[str, dict[str, int | float]]:
    return {
        role: {
            "games": 0, "wins": 0, "role_share": 0.0,
            "blue_games": 0, "blue_wins": 0, "red_games": 0, "red_wins": 0,
        }
        for role in ROLES
    }


def _matrix_summary(inferences: list[TeamGameInference], session_data: dict[tuple[str, int], SessionData],
                    role_by_player_game: dict[tuple[str, int, str], dict[str, InferredPlayer]]) -> tuple[dict[str, Any], dict[str, dict[str, list[dict[str, Any]]]]]:
    team_game_pick_records: dict[str, list[dict[str, Any]]] = defaultdict(list)
    picks_by_game: dict[tuple[str, int, str], list[DraftEntry]] = {}
    for (series_id, session_number), session in session_data.items():
        for game_key, entries in session.drafts.items():
            if game_key[0] == series_id and game_key[1] == session_number:
                picks_by_game[game_key] = [
                    entry for entry in entries if entry.active and entry.action == "pick"
                ]
    inference_by_game: dict[tuple[str, int, str], list[TeamGameInference]] = defaultdict(list)
    for inference in inferences:
        inference_by_game[inference.game.key].append(inference)
    for game_key, game_inferences in inference_by_game.items():
        picks = picks_by_game.get(game_key, [])
        if len(picks) != 10:
            raise ValueError(f"Expected ten active picks for {game_key}; found {len(picks)}")
        for inference in game_inferences:
            role_by_champion = {
                player.champion_key: player.role for player in inference.players
            }
            team_picks = []
            for order, entry in enumerate(picks, start=1):
                if entry.team_id != inference.team_id:
                    continue
                role = role_by_champion.get(entry.champion_key)
                if role is None:
                    raise ValueError(
                        f"Cannot join draft pick {entry.champion_name} to roster inference "
                        f"for {game_key}/{inference.team_id}"
                    )
                team_picks.append({"order": order, "role": role})
            if len(team_picks) != 5:
                raise ValueError(
                    f"Expected five final picks for {game_key}/{inference.team_id}; "
                    f"found {len(team_picks)}"
                )
            team_game_pick_records[inference.team_id].append({
                "year": inference.game.year,
                "side": inference.side,
                "game_number": inference.game.game_number,
                "picks": team_picks,
            })
    matrix_by_team: dict[str, dict[str, Any]] = {}
    for team_id, records in team_game_pick_records.items():
        matrix_by_team[team_id] = {
            "all": build_slot_matrix(records),
            "y2026": build_slot_matrix(records, "2026"),
        }
    return matrix_by_team, team_game_pick_records


def _quantiles(values: list[float]) -> dict[str, float]:
    if not values:
        return {key: 0.0 for key in ("min", "p25", "p50", "p75", "p90", "p95", "max")}
    ordered = sorted(values)

    def at(fraction: float) -> float:
        position = (len(ordered) - 1) * fraction
        lower = math.floor(position)
        upper = math.ceil(position)
        if lower == upper:
            return ordered[lower]
        return ordered[lower] * (upper - position) + ordered[upper] * (position - lower)

    return {
        "min": ordered[0], "p25": at(0.25), "p50": at(0.5), "p75": at(0.75),
        "p90": at(0.90), "p95": at(0.95), "max": ordered[-1],
    }


def _spotcheck_report(inferences: list[TeamGameInference],
                      role_lookup: dict[str, list[str]]) -> str:
    low_confidence = sorted(
        inferences,
        key=lambda item: (item.delta_conf, item.game.series_id, item.game.game_id, item.team_id),
    )[:10]
    selected_keys = {(item.game.key, item.team_id) for item in low_confidence}
    random_candidates = [
        item for item in inferences
        if item.game.year == "2026" and (item.game.key, item.team_id) not in selected_keys
    ]
    rng = random.Random(RANDOM_SEED)
    random_2026 = rng.sample(random_candidates, 10) if len(random_candidates) >= 10 else random_candidates
    selected_keys.update((item.game.key, item.team_id) for item in random_2026)
    pre_patch_candidates = [
        item for item in inferences
        if item.date < "2025-03-05"
        and (item.game.key, item.team_id) not in selected_keys
    ]
    pre_patch = sorted(pre_patch_candidates, key=lambda item: (
        item.game.series_id, item.game.game_id, item.team_id
    ))[:10]
    groups = (
        ("10 deterministic random 2026 team-games", random_2026),
        ("10 lowest-confidence team-games", low_confidence),
        ("10 pre-2025-03-05 team-games", pre_patch),
    )
    all_margins = [item.delta_conf for item in inferences]
    allocations = [player for item in inferences for player in item.players]
    disagreements = sum(player.role not in player.prior for player in allocations)
    confidence_warnings = sum(player.role_confidence is not None for player in allocations)
    lines = [
        "# Slice 2 role inference spot-check",
        "",
        "This local report contains a 30-team-game audit sample; it is gitignored and must not be shared.",
        "",
        f"- Team-games: {len(inferences):,}",
        f"- Player-game assignments: {len(allocations):,}",
        f"- Role assignments outside champion_roles.json tags: {disagreements:,}/{len(allocations):,} "
        f"({100 * disagreements / len(allocations):.2f}%)",
        f"- role_confidence warnings (extreme hard lane prior overridden): {confidence_warnings:,}",
        f"- Δ_conf quantiles: {_quantiles(all_margins)}",
        f"- Champions with empty role tags: {sorted(name for name, tags in _display_role_tags().items() if not tags)}",
        "",
        "Features shown are the exact inputs used for jungle, vision and early-position scoring. "
        "Champion tags are soft bonuses; extreme Miss Fortune, Ashe or Jinx TOP overrides receive a penalty and a role_confidence warning, but remain possible.",
        "Roles are re-solved with a player-year prior from the nearest chronological same-role run "
        "of at least five appearances; ties favor the earlier run. Δ_conf is the adjusted solver margin.",
    ]
    for title, entries in groups:
        lines.extend(("", f"## {title}", ""))
        for entry in entries:
            date = entry.date
            lines.extend((
                f"### {date} · game {entry.game.game_id} · {entry.side} · {entry.team_name} · "
                f"Δ_conf {entry.delta_conf:.4f}",
                "",
                "| Champion | champion_roles prior | jungle signal | vision/min | CS/min | early positions | assigned | Δ_conf | role_confidence |",
                "|---|---|---:|---:|---:|---:|---|---:|---|",
            ))
            for player in entry.players:
                prior = ", ".join(player.prior) if player.prior else "—"
                vision = "—" if player.vision_per_minute is None else f"{player.vision_per_minute:.2f}"
                cs = "—" if player.cs_per_minute is None else f"{player.cs_per_minute:.2f}"
                lines.append(
                    f"| {player.champion_name} | {prior} | {player.jungle_kills} | {vision} | {cs} | "
                    f"{player.position_samples} | {player.role} | {entry.delta_conf:.4f} | "
                    f"{player.role_confidence or '—'} |"
                )
            lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def _display_role_tags() -> dict[str, list[str]]:
    source = PROJECT_ROOT / "data" / "champion_roles.json"
    raw = json.loads(source.read_text(encoding="utf-8"))
    return {str(name): tags for name, tags in raw.items() if isinstance(tags, list)}


def build_slice2(data_dir: Path = DATA_DIR, output_dir: Path = OUTPUT_DIR,
                 write: bool = True) -> dict[str, Any]:
    # Reuse Slice 1's validated parsing and preserve its public output fields.
    output = build_slice1(data_dir=data_dir, output_dir=output_dir, write=False)
    series_rows, valid_sessions, games, game_dates = _load_completed_games(data_dir)
    roster_by_game = _load_rosters(data_dir, games)
    for game in games.values():
        for team_id in (game.team1_id, game.team2_id):
            active_count = sum(
                player["team_id"] == team_id for player in roster_by_game.get(game.key, {}).values()
            )
            if active_count != 5:
                raise ValueError(f"Expected five active roster rows for {game.key}/{team_id}; found {active_count}")

    session_data, telemetry, duration_seconds = _scan_feeds(
        data_dir, series_rows, valid_sessions, games, game_dates, roster_by_game,
    )
    role_lookup = load_roles()
    team_names = {
        str(row.get("team_id") or ""): normalize_name(row.get("name"))
        for row in read_csv(data_dir / "meta" / "teams.csv")
        if (row.get("title") or "lol").lower() == "lol"
    }
    inferences = _infer_team_games(
        games, game_dates, roster_by_game, telemetry, duration_seconds,
        role_lookup, team_names,
    )
    if len(inferences) != len(games) * 2:
        raise ValueError(f"Expected two team-game inferences per game; found {len(inferences)}")

    champions_output = output["champions.json"]
    champion_by_key = {champion["key"]: champion for champion in champions_output}
    role_stats = {
        champion["key"]: {slice_name: _empty_role_stats() for slice_name in SLICES}
        for champion in champions_output
    }
    team_base = output["teams.json"]
    team_by_id = {team["id"]: team for team in team_base}
    role_pools: dict[str, dict[str, dict[str, dict[str, dict[str, int]]]]] = {
        slice_name: defaultdict(lambda: {role: {} for role in ROLES}) for slice_name in SLICES
    }
    role_by_player_game: dict[tuple[str, int, str], dict[str, InferredPlayer]] = {}
    for inference in inferences:
        role_by_player_game[inference.game.key] = {
            player.player_id: player for player in inference.players
        }
        win = inference.game.winner_team_id == inference.team_id
        for player in inference.players:
            champion = champion_by_key.get(player.champion_key)
            if champion is None:
                raise ValueError(f"Roster champion absent from Slice 1 aggregates: {player.champion_name}")
            for slice_name in ("all",) + (("y2026",) if inference.game.year == "2026" else ()):
                stats = role_stats[player.champion_key][slice_name][player.role]
                stats["games"] += 1
                stats["wins"] += int(win)
                if inference.side == "Blue":
                    stats["blue_games"] += 1
                    stats["blue_wins"] += int(win)
                else:
                    stats["red_games"] += 1
                    stats["red_wins"] += int(win)
                team_role = role_pools[slice_name][inference.team_id][player.role]
                pool_stats = team_role.setdefault(player.champion_key, {
                    "games": 0, "wins": 0, "blue_games": 0, "red_games": 0,
                })
                pool_stats["games"] += 1
                pool_stats["wins"] += int(win)
                pool_stats["blue_games" if inference.side == "Blue" else "red_games"] += 1

    for champion in champions_output:
        for slice_name in SLICES:
            stats = role_stats[champion["key"]][slice_name]
            total = sum(role["games"] for role in stats.values())
            for role_stats_row in stats.values():
                role_stats_row["role_share"] = (
                    role_stats_row["games"] / total if total else 0.0
                )
        champion["roleSplits"] = role_stats[champion["key"]]

    matrix_by_team, _team_game_pick_records = _matrix_summary(
        inferences, session_data, role_by_player_game,
    )
    for team_id, team in team_by_id.items():
        team["matchupRecord"] = {
            "all": build_team_matchup_record(team_id, games),
            "y2026": build_team_matchup_record(team_id, games, "2026"),
        }
        team["rolePools"] = {
            slice_name: {
                role: dict(role_pools[slice_name].get(team_id, {}).get(role, {}))
                for role in ROLES
            }
            for slice_name in SLICES
        }
        team["draftSlotRoleMatrix"] = matrix_by_team.get(team_id) or {
            "all": build_slot_matrix([]), "y2026": build_slot_matrix([]),
        }

    margins = [inference.delta_conf for inference in inferences]
    assignments = [player for inference in inferences for player in inference.players]
    disagreements = sum(player.role not in player.prior for player in assignments)
    years = Counter(game.year for game in games.values())
    output["meta_summary.json"]["slice2"] = {
        "teamGames": len(inferences),
        "teamGamesByYear": {
            "2025": years["2025"] * 2,
            "2026": years["2026"] * 2,
        },
        "priorDisagreements": disagreements,
        "assignments": len(assignments),
        "priorDisagreementRate": disagreements / len(assignments) if assignments else 0.0,
        "deltaConfidence": _quantiles(margins),
    }

    if write:
        output_dir.mkdir(parents=True, exist_ok=True)
        for filename, contents in output.items():
            if orjson is not None:
                payload = orjson.dumps(contents, option=orjson.OPT_INDENT_2).decode("utf-8") + "\n"
            else:
                payload = json.dumps(contents, ensure_ascii=False, indent=2) + "\n"
            (output_dir / filename).write_text(payload, encoding="utf-8")
        REPORT_PATH.write_text(_spotcheck_report(inferences, role_lookup), encoding="utf-8")
    return output


if __name__ == "__main__":
    result = build_slice2()
    meta = result["meta_summary.json"]
    slice2 = meta["slice2"]
    print(
        f"Wrote Slice 2 aggregates: {meta['games']:,} games, "
        f"{slice2['teamGames']:,} team-games, "
        f"prior disagreements={slice2['priorDisagreements']:,}/"
        f"{slice2['assignments']:,} ({slice2['priorDisagreementRate']:.1%}), "
        f"Δ_conf={slice2['deltaConfidence']}"
    )
    print("Schema probe: per-player damageDealt is present in sampled 2025/2026 snapshots; "
          "ward-placement (x, y) coordinates and ward-placement event fields were not observed.")