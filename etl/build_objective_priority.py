"""Build cache-only, team-level objective control priority aggregates."""

from __future__ import annotations

import json
import math
import pickle
import time
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any


PROJECT_ROOT = Path(__file__).resolve().parents[1]
OBJECTIVE_CACHE_PATH = PROJECT_ROOT / "etl" / ".cache" / "objectives_events.pkl"
DRAFT_CACHE_PATH = PROJECT_ROOT / "etl" / ".cache" / "slice3_drafts.pkl"
OUTPUT_PATH = PROJECT_ROOT / "web" / "public" / "data" / "objective_priority.json"

OBJECTIVE_CACHE_VERSION = 1
YEARS = ("2025", "2026")
OBJECTIVES = ("baron", "drake", "herald", "voidgrubs")
OBJECTIVE_MAP = {
    "baron": "baron",
    "elemental_drake": "drake",
    "rift_herald": "herald",
    "void_grubs": "voidgrubs",
}
GOLD_BAND = 1_000
MIN_OPPS = 5


def _event_game_key(event: dict[str, Any]) -> tuple[str, str, str]:
    try:
        return (
            str(event["series_id"]),
            str(event["session"]),
            str(event["game_id"]),
        )
    except KeyError as exc:
        raise ValueError(f"Objective event is missing {exc.args[0]!r}") from exc


def _draft_game_key(game: dict[str, Any]) -> tuple[str, str, str]:
    key = game.get("key")
    if not isinstance(key, str):
        raise ValueError("Draft cache game is missing its session-aware key")
    parts = key.split(":", 2)
    if len(parts) != 3 or not all(parts):
        raise ValueError(f"Invalid draft cache game key: {key!r}")
    return parts[0], parts[1], parts[2]


def _load_objective_rows(cached: Any) -> list[dict[str, Any]]:
    if not isinstance(cached, dict) or cached.get("version") != OBJECTIVE_CACHE_VERSION:
        raise ValueError("Objective cache is missing or uses an unsupported version")
    rows = cached.get("events")
    if not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows):
        raise ValueError("Objective cache must contain a list of event objects")
    return rows


def _load_draft_games(cached: Any) -> dict[tuple[str, str, str], dict[str, Any]]:
    if not isinstance(cached, dict) or not isinstance(cached.get("games"), list):
        raise ValueError("Draft cache must contain a games list")

    games: dict[tuple[str, str, str], dict[str, Any]] = {}
    for game in cached["games"]:
        if not isinstance(game, dict):
            raise ValueError("Draft cache contains a non-object game")
        key = _draft_game_key(game)
        if key in games:
            raise ValueError(f"Duplicate draft cache game key: {game['key']!r}")
        year = str(game.get("year") or "")
        if year not in YEARS:
            raise ValueError(f"Unsupported draft game year {year!r} for {game['key']!r}")
        teams = game.get("teams")
        if not isinstance(teams, list) or len(teams) != 2:
            raise ValueError(f"Expected exactly two teams for draft game {game['key']!r}")
        team_names: dict[str, str] = {}
        for team in teams:
            if not isinstance(team, dict):
                raise ValueError(f"Invalid team row for draft game {game['key']!r}")
            team_id = str(team.get("team_id") or "")
            if not team_id or team_id in team_names:
                raise ValueError(f"Invalid or duplicate team ID in draft game {game['key']!r}")
            team_names[team_id] = str(team.get("team_name") or team.get("name") or team_id)
        games[key] = {"year": year, "team_names": team_names}
    return games


def _gold_band(gold_diff: float) -> str:
    if gold_diff > GOLD_BAND:
        return "ahead"
    if gold_diff < -GOLD_BAND:
        return "behind"
    return "even"


def _empty_objective_counts() -> dict[str, dict[str, int]]:
    return {
        bucket: {"takes": 0, "opps": 0}
        for bucket in ("overall", "ahead", "even", "behind")
    }


def _percentage(numerator: int, denominator: int) -> float | None:
    if denominator == 0:
        return None
    return round(numerator / denominator * 100, 2)


def _rate(numerator: int, denominator: int) -> float:
    if denominator == 0:
        return 0.0
    return round(numerator / denominator, 3)


def build_priority(objective_cache: Any, draft_cache: Any) -> dict[str, Any]:
    """Aggregate matched objective events, crediting both teams with opportunities."""
    events = _load_objective_rows(objective_cache)
    games = _load_draft_games(draft_cache)
    if not games:
        raise ValueError("Draft cache contains no games")

    event_game_keys: set[tuple[str, str, str]] = set()
    event_counts_by_year: Counter[str] = Counter()
    unique_event_games_by_year: dict[str, set[tuple[str, str, str]]] = {
        year: set() for year in YEARS
    }
    objective_counts_by_year: dict[str, Counter[str]] = {
        year: Counter() for year in YEARS
    }
    validated_events: list[tuple[dict[str, Any], dict[str, Any], str, float]] = []

    for event in events:
        key = _event_game_key(event)
        game = games.get(key)
        if game is None:
            raise ValueError(f"Objective event has no matching draft game: {key!r}")
        year = str(event.get("year") or "")
        if year != game["year"]:
            raise ValueError(f"Objective/draft year mismatch for game {key!r}")
        killer_id = str(event.get("team_id") or "")
        if killer_id not in game["team_names"]:
            raise ValueError(f"Objective killer team {killer_id!r} is not in game {key!r}")
        try:
            killer_gold_diff = float(event["gold_diff"])
        except (KeyError, TypeError, ValueError) as exc:
            raise ValueError(f"Invalid killer-relative gold_diff for game {key!r}") from exc
        if not math.isfinite(killer_gold_diff):
            raise ValueError(f"Non-finite killer-relative gold_diff for game {key!r}")

        event_game_keys.add(key)
        event_counts_by_year[year] += 1
        unique_event_games_by_year[year].add(key)
        cached_objective = str(event.get("objective") or "")
        objective_counts_by_year[year][cached_objective] += 1
        objective = OBJECTIVE_MAP.get(cached_objective)
        if objective is not None:
            validated_events.append((event, game, objective, killer_gold_diff))

    draft_game_keys = set(games)
    if event_game_keys != draft_game_keys:
        missing_events = len(draft_game_keys - event_game_keys)
        missing_drafts = len(event_game_keys - draft_game_keys)
        raise ValueError(
            "Objective/draft cache game coverage differs: "
            f"{missing_events} draft games without events, {missing_drafts} unmatched event games"
        )

    slices: dict[str, dict[str, Any]] = {
        "all": {"games": 0, "teams": {}, "takes": defaultdict(int), "band_takes": defaultdict(Counter)},
        "2026": {"games": 0, "teams": {}, "takes": defaultdict(int), "band_takes": defaultdict(Counter)},
    }
    for key, game in games.items():
        slice_names = ["all"] + (["2026"] if game["year"] == "2026" else [])
        for slice_name in slice_names:
            data = slices[slice_name]
            data["games"] += 1
            for team_id, team_name in game["team_names"].items():
                team = data["teams"].setdefault(
                    team_id,
                    {
                        "team_id": team_id,
                        "team_name": team_name,
                        "games": 0,
                        "objectives": {objective: _empty_objective_counts() for objective in OBJECTIVES},
                    },
                )
                team["games"] += 1

    for event, game, objective, killer_gold_diff in validated_events:
        key = _event_game_key(event)
        killer_id = str(event["team_id"])
        opponent_id = next(team_id for team_id in game["team_names"] if team_id != killer_id)
        killer_band = _gold_band(killer_gold_diff)
        opponent_band = _gold_band(-killer_gold_diff)
        slice_names = ["all"] + (["2026"] if game["year"] == "2026" else [])
        for slice_name in slice_names:
            data = slices[slice_name]
            for team_id, band in ((killer_id, killer_band), (opponent_id, opponent_band)):
                counts = data["teams"][team_id]["objectives"][objective]
                counts["overall"]["opps"] += 1
                counts[band]["opps"] += 1
            killer_counts = data["teams"][killer_id]["objectives"][objective]
            killer_counts["overall"]["takes"] += 1
            killer_counts[killer_band]["takes"] += 1
            data["takes"][objective] += 1
            data["band_takes"][objective][killer_band] += 1

    output_slices: dict[str, Any] = {}
    for slice_name, data in slices.items():
        teams = data["teams"]
        league_average: dict[str, Any] = {}
        for objective in OBJECTIVES:
            total_takes = data["takes"][objective]
            total_opps = sum(
                team["objectives"][objective]["overall"]["opps"]
                for team in teams.values()
            )
            league_average[objective] = {
                "opps": round(total_opps / len(teams), 2) if teams else 0,
                "total_opps": total_opps,
                "takes": total_takes,
                "share_pct": _percentage(total_takes, total_opps),
                "takes_per_game": _rate(total_takes, data["games"]),
                "ahead_share_of_all_takes_pct": _percentage(
                    data["band_takes"][objective]["ahead"], total_takes
                ),
                "behind_share_of_all_takes_pct": _percentage(
                    data["band_takes"][objective]["behind"], total_takes
                ),
            }

        output_teams: dict[str, Any] = {}
        for team_id, team in sorted(teams.items(), key=lambda item: item[1]["team_name"].casefold()):
            objectives: dict[str, Any] = {}
            for objective in OBJECTIVES:
                raw_counts = team["objectives"][objective]
                overall_pct = _percentage(
                    raw_counts["overall"]["takes"], raw_counts["overall"]["opps"]
                )
                baseline = league_average[objective]["share_pct"]
                overall_delta = (
                    round(overall_pct - baseline, 2)
                    if overall_pct is not None and baseline is not None
                    else None
                )
                overall = {
                    **raw_counts["overall"],
                    "share_pct": overall_pct,
                    "delta_vs_league_pp": overall_delta,
                    "takes_per_game": _rate(raw_counts["overall"]["takes"], team["games"]),
                }
                buckets: dict[str, Any] = {}
                for bucket in ("ahead", "even", "behind"):
                    counts = raw_counts[bucket]
                    buckets[bucket] = {
                        **counts,
                        "share_pct": _percentage(counts["takes"], counts["opps"]),
                        "insufficient_sample": counts["opps"] < MIN_OPPS,
                    }
                priorities: dict[str, Any] = {}
                for lens in ("overall", "ahead", "behind"):
                    stats = overall if lens == "overall" else buckets[lens]
                    share_pct = stats["share_pct"]
                    priority = {
                        "share_pct": share_pct,
                        "delta_vs_50_pp": (
                            round(share_pct - 50.0, 2) if share_pct is not None else None
                        ),
                    }
                    if lens != "overall":
                        priority["insufficient_sample"] = stats["insufficient_sample"]
                    priorities[lens] = priority
                objectives[objective] = {
                    "overall": overall,
                    **buckets,
                    "priorities": priorities,
                }
            output_teams[team_id] = {
                "team_id": team_id,
                "team_name": team["team_name"],
                "games": team["games"],
                "objectives": objectives,
            }

        output_slices[slice_name] = {
            "games": data["games"],
            "teams": output_teams,
            "league_average": league_average,
        }

    event_count_by_year = {year: event_counts_by_year[year] for year in YEARS}
    unique_games_by_year = {
        year: len(unique_event_games_by_year[year]) for year in YEARS
    }
    return {
        "meta": {
            "schema_version": 1,
            "objective_keys": list(OBJECTIVES),
            "years": {"all": list(YEARS), "2026": ["2026"]},
            "gold_diff_band": GOLD_BAND,
            "insufficient_sample_opps": MIN_OPPS,
            "excluded_objectives": ["atakhan"],
            "ignored_cached_objectives": sorted({
                objective
                for rows in objective_counts_by_year.values()
                for objective in rows
                if objective not in OBJECTIVE_MAP
            }),
            "opportunity_definition": (
                "Each matching objective event is one opportunity for each team in that game; "
                "the killer alone receives a take. Opponent gold difference is the negated "
                "killer-relative gold_diff."
            ),
            "league_share_note": (
                "League share is 50.0% by construction: each event contributes one take and "
                "two matched team opportunities."
            ),
            "league_average_opps_definition": "Mean credited opportunities per team; total_opps is also supplied.",
            "cache_join": {
                "objective_cache": "etl/.cache/objectives_events.pkl",
                "draft_cache": "etl/.cache/slice3_drafts.pkl",
                "draft_games": len(games),
                "matched_event_games": len(event_game_keys),
                "unmatched_games": 0,
                "year_mismatches": 0,
                "source_fingerprint_available": False,
            },
            "cache_event_counts_by_year": event_count_by_year,
            "cache_unique_games_by_year": unique_games_by_year,
            "cache_objective_counts_by_year": {
                year: dict(sorted(objective_counts_by_year[year].items())) for year in YEARS
            },
        },
        "slices": output_slices,
    }


def build_objective_priority(
    objective_cache_path: Path = OBJECTIVE_CACHE_PATH,
    draft_cache_path: Path = DRAFT_CACHE_PATH,
    output_path: Path = OUTPUT_PATH,
) -> dict[str, Any]:
    with objective_cache_path.open("rb") as handle:
        objective_cache = pickle.load(handle)
    with draft_cache_path.open("rb") as handle:
        draft_cache = pickle.load(handle)
    result = build_priority(objective_cache, draft_cache)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(
        json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
        encoding="utf-8",
    )
    return result


def main() -> None:
    started = time.perf_counter()
    result = build_objective_priority()
    print(
        "Wrote objective priority aggregates: "
        f"{result['meta']['cache_join']['matched_event_games']:,} matched games, "
        f"{sum(result['meta']['cache_event_counts_by_year'].values()):,} cache events; "
        f"elapsed {time.perf_counter() - started:.2f}s"
    )


if __name__ == "__main__":
    main()