"""Build local, auditable Slice 3 scouting aggregates from GRID data."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import pickle
import time
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

try:
    from .build_slice1 import DATA_DIR, OUTPUT_DIR, normalize_name, read_csv
    from .build_slice2 import (
        CACHE_DIR,
        ROLES,
        _infer_team_games,
        _load_completed_games,
        _load_rosters,
        _scan_feeds,
        load_roles,
    )
except ImportError:
    from build_slice1 import DATA_DIR, OUTPUT_DIR, normalize_name, read_csv
    from build_slice2 import (
        CACHE_DIR,
        ROLES,
        _infer_team_games,
        _load_completed_games,
        _load_rosters,
        _scan_feeds,
        load_roles,
    )

try:
    import orjson
except ImportError:
    orjson = None


HYPERPARAMETERS = {"m": 20.0, "m_pair": 10.0, "m_syn": 10.0, "beta": 1.0}
DOWNSIDE_METHOD = (
    "Expected-centered excess; observed pairs only (n_pair >= 1), no extra floor; "
    "excess_delta = n_pair / (n_pair + m_pair) * (raw_pair_delta - e_delta); "
    "Downside = sqrt(sum(q(e) * min(0, excess_delta)^2))."
)
DUO_ROLES = {"JGL+MID": ("JGL", "MID"), "BOT+SUP": ("BOT", "SUP")}
VERIFIED_DUOS_PATH = Path(__file__).with_name("verified_duos.json")
ROTATIONS = (
    ("P1", (0,), (1, 2)),
    ("P2-P3", (1, 2), (3, 4)),
    ("P4-P5", (3, 4), (5,)),
    ("P7", (6,), (7, 8)),
    ("P8-P9", (7, 8), (9,)),
)
CACHE_PATH = CACHE_DIR / "slice3_drafts.pkl"


def load_verified_duos(path: Path = VERIFIED_DUOS_PATH) -> tuple[str, dict[str, set[frozenset[tuple[str, str]]]]]:
    """Load role-specific kit-synergy pairs approved for Core Duos display."""
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or set(data) != {"checked_patch", "duos"}:
        raise ValueError("Verified duos must contain only checked_patch and duos")
    checked_patch = data["checked_patch"]
    if not isinstance(checked_patch, str) or not isinstance(data["duos"], list):
        raise ValueError("Verified duos require a checked_patch string and duos array")

    role_categories = {frozenset(roles): category for category, roles in DUO_ROLES.items()}
    verified: dict[str, set[frozenset[tuple[str, str]]]] = {category: set() for category in DUO_ROLES}
    for duo in data["duos"]:
        if not isinstance(duo, dict) or set(duo) != {"champs", "roles"}:
            raise ValueError("Each verified duo must contain only champs and roles")
        champs, roles = duo["champs"], duo["roles"]
        if (not isinstance(champs, list) or len(champs) != 2 or not all(isinstance(champ, str) for champ in champs)
                or not isinstance(roles, list) or len(roles) != 2 or not all(role in ROLES for role in roles)):
            raise ValueError("Each verified duo requires two champion names and two valid roles")
        category = role_categories.get(frozenset(roles))
        if category is None:
            continue
        verified[category].add(frozenset(
            (normalize_name(champ), role) for champ, role in zip(champs, roles)
        ))
    return checked_patch, verified


def select_verified_duos(
    duo_rows: list[dict[str, Any]],
    category: str,
    verified_duos: dict[str, set[frozenset[tuple[str, str]]]],
) -> list[dict[str, Any]]:
    """Return the three most-played whitelisted pairs, matching each champ to its role."""
    if category not in DUO_ROLES:
        raise ValueError(f"Unknown duo category: {category}")
    role_a, role_b = DUO_ROLES[category]
    eligible = [row for row in duo_rows if frozenset((
        (normalize_name(row["champion_a"]["champion_name"]), role_a),
        (normalize_name(row["champion_b"]["champion_name"]), role_b),
    )) in verified_duos.get(category, set())]
    eligible.sort(key=lambda row: (-row["games"], -row["wins"], row["champion_a"]["champion_name"]))
    return eligible[:3]


def empirical_bayes_delta(residual_sum: float, games: int, m: float) -> float:
    """Shrink a side-adjusted residual mean toward the zero-residual prior."""
    if games < 0 or m < 0:
        raise ValueError("games and m must be non-negative")
    denominator = games + m
    return residual_sum / denominator if denominator else 0.0


def expected_centered_excess_delta(residual_sum: float, games: int,
                                   expected_delta: float, m_pair: float) -> float:
    """Shrink observed-minus-expected matchup residual directly toward zero."""
    if games < 0 or m_pair < 0:
        raise ValueError("games and m_pair must be non-negative")
    denominator = games + m_pair
    if games == 0 or denominator == 0:
        return 0.0
    raw_pair_delta = residual_sum / games
    return (games / denominator) * (raw_pair_delta - expected_delta)


def downside_score(matchup_deltas: dict[str, float], pick_shares: dict[str, float]) -> float:
    """Return pro-pick-weighted downside; positive matchups contribute zero."""
    weighted_squares = sum(
        max(0.0, pick_shares.get(opponent, 0.0)) * min(0.0, delta) ** 2
        for opponent, delta in matchup_deltas.items()
    )
    return math.sqrt(max(0.0, weighted_squares))


def ally_synergy(residual_sum: float, games: int, delta_a: float,
                 delta_b: float, m_syn: float) -> float:
    """Shrink the duo's residual after subtracting both individual deltas."""
    excess = residual_sum - games * (delta_a + delta_b)
    return empirical_bayes_delta(excess, games, m_syn)


def _classify_ban_phases(active_entries: list[Any]) -> list[str]:
    picks_seen = 0
    phases = []
    for entry in active_entries:
        if entry.action == "pick":
            picks_seen += 1
        elif entry.action == "ban":
            phases.append("BP1" if picks_seen < 3 else "BP2")
    return phases


def _validate_game_record(game: dict[str, Any]) -> None:
    teams = game.get("teams")
    picks = game.get("pick_order")
    if not isinstance(teams, list) or len(teams) != 2 or not isinstance(picks, list) or len(picks) != 10:
        raise ValueError(f"Expected two teams and ten ordered picks in {game.get('key')}")
    if game.get("winner_team_id") not in {team.get("team_id") for team in teams}:
        raise ValueError(f"Missing winner identity in {game.get('key')}")
    for team in teams:
        team_picks = team.get("picks", [])
        bans = team.get("bans", [])
        if len(team_picks) != 5 or {pick.get("role") for pick in team_picks} != set(ROLES):
            raise ValueError(f"Expected one inferred pick per role for {game.get('key')}/{team.get('team_id')}")
        ban_counts = Counter(ban.get("phase") for ban in bans)
        if ban_counts["BP1"] > 3 or ban_counts["BP2"] > 2 or len(bans) > 5:
            raise ValueError(f"Ban counts exceed draft limits for {game.get('key')}/{team.get('team_id')}")
    if len({pick.get("key") for pick in picks}) != 10:
        raise ValueError(f"Draft picks must be unique in {game.get('key')}")


def aggregate_year_slice(
    game_records: list[dict[str, Any]],
    year: str | None = None,
    verified_duos: dict[str, set[frozenset[tuple[str, str]]]] | None = None,
) -> dict[str, Any]:
    """Aggregate a year slice from normalized, compact completed-game records."""
    if verified_duos is None:
        _, verified_duos = load_verified_duos()
    selected = [game for game in game_records if year is None or game["year"] == year]
    for game in selected:
        _validate_game_record(game)

    baseline_counts = {
        side: {"games": 0, "wins": 0}
        for side in ("Blue", "Red")
    }
    for game in selected:
        for team in game["teams"]:
            side = team["side"]
            baseline_counts[side]["games"] += 1
            baseline_counts[side]["wins"] += int(game["winner_team_id"] == team["team_id"])
    baselines = {
        side: {
            **counts,
            "p_base": counts["wins"] / counts["games"] if counts["games"] else 0.0,
        }
        for side, counts in baseline_counts.items()
    }

    champion_stats: dict[tuple[str, str], dict[str, Any]] = defaultdict(lambda: {
        "champion_key": "", "champion_name": "", "role": "", "games": 0, "wins": 0,
        "blue_games": 0, "red_games": 0, "residual_sum": 0.0,
    })
    enemy_role_counts: dict[str, Counter[str]] = defaultdict(Counter)
    pair_stats: dict[tuple[str, str, str], dict[str, Any]] = defaultdict(lambda: {
        "champion_key": "", "champion_name": "", "games": 0, "wins": 0,
        "residual_sum": 0.0,
    })
    league_pair_stats: dict[tuple[str, str, str], dict[str, Any]] = defaultdict(lambda: {
        "champ_a_key": "", "champ_a_name": "", "champ_b_key": "", "champ_b_name": "",
        "games": 0, "wins": 0, "blue_games": 0, "red_games": 0,
        "baseline_sum": 0.0, "synergy_residual_sum": 0.0,
    })
    role_totals = {role: 0 for role in ROLES}
    team_stats: dict[str, dict[str, Any]] = {}
    response_stats: dict[tuple[str, str], dict[str, Any]] = {}
    this_role_response_stats: dict[tuple[str, str], dict[str, Any]] = {}
    role_pick_counts: dict[str, Counter[str]] = defaultdict(Counter)

    def team_bucket(team_id: str, team_name: str) -> dict[str, Any]:
        if team_id not in team_stats:
            team_stats[team_id] = {
                "id": team_id,
                "name": team_name,
                "games": 0,
                "bans": {
                    key: {"games": 0, "champions": {}}
                    for key in ("bp1_made", "bp1_faced", "bp2_made", "bp2_faced")
                },
                "duo_accumulators": {category: {} for category in DUO_ROLES},
            }
        return team_stats[team_id]

    residual_by_game_team: dict[tuple[str, str], float] = {}
    for game in selected:
        teams_by_id = {team["team_id"]: team for team in game["teams"]}
        role_by_pick = {
            (team["team_id"], pick["key"]): pick["role"]
            for team in game["teams"] for pick in team["picks"]
        }
        for team in game["teams"]:
            team_id = team["team_id"]
            won = int(game["winner_team_id"] == team_id)
            residual = won - baselines[team["side"]]["p_base"]
            residual_by_game_team[(game["key"], team_id)] = residual
            aggregate = team_bucket(team_id, team["team_name"])
            aggregate["games"] += 1
            own_bans = team["bans"]
            enemy = teams_by_id[next(other for other in teams_by_id if other != team_id)]
            for phase, prefix in (("BP1", "bp1"), ("BP2", "bp2")):
                for perspective in ("made", "faced"):
                    aggregate["bans"][f"{prefix}_{perspective}"]["games"] += 1
                for ban in own_bans:
                    if ban["phase"] == phase:
                        target = aggregate["bans"][f"{prefix}_made"]["champions"]
                        item = target.setdefault(ban["key"], {"champion_key": ban["key"], "champion_name": ban["name"], "n": 0})
                        item["n"] += 1
                for ban in enemy["bans"]:
                    if ban["phase"] == phase:
                        target = aggregate["bans"][f"{prefix}_faced"]["champions"]
                        item = target.setdefault(ban["key"], {"champion_key": ban["key"], "champion_name": ban["name"], "n": 0})
                        item["n"] += 1

            by_role = {pick["role"]: pick for pick in team["picks"]}
            for pick in team["picks"]:
                role_pick_counts[pick["role"]][pick["key"]] += 1
                role_totals[pick["role"]] += 1
                this_role_response_stats.setdefault((pick["key"], pick["role"]), {
                    "champion_key": pick["key"], "champion_name": pick["name"],
                    "role": pick["role"], "N": 0, "replies": {},
                })
            opponent = teams_by_id[next(other for other in teams_by_id if other != team_id)]
            opponent_by_role = {pick["role"]: pick for pick in opponent["picks"]}
            for role, pick in by_role.items():
                key = (pick["key"], role)
                stats = champion_stats[key]
                stats.update({"champion_key": pick["key"], "champion_name": pick["name"], "role": role})
                stats["games"] += 1
                stats["wins"] += won
                stats[f"{team['side'].lower()}_games"] += 1
                stats["residual_sum"] += residual
                enemy_pick = opponent_by_role[role]
                enemy_role_counts[role][enemy_pick["key"]] += 1
                pair_key = (pick["key"], role, enemy_pick["key"])
                pair = pair_stats[pair_key]
                pair.update({"champion_key": enemy_pick["key"], "champion_name": enemy_pick["name"]})
                pair["games"] += 1
                pair["wins"] += won
                pair["residual_sum"] += residual

        ordered_picks = game["pick_order"]
        for source_position, source in enumerate(ordered_picks):
            source_role = role_by_pick[(source["team_id"], source["key"])]
            same_role_reply = next((reply for reply in ordered_picks[source_position + 1:]
                                    if reply["team_id"] != source["team_id"]
                                    and role_by_pick[(reply["team_id"], reply["key"])] == source_role), None)
            if same_role_reply is None:
                continue
            pattern = this_role_response_stats.setdefault((source["key"], source_role), {
                "champion_key": source["key"], "champion_name": source["name"],
                "role": source_role, "N": 0, "replies": {},
            })
            pattern["N"] += 1
            reply_key = (same_role_reply["key"], source_role)
            item = pattern["replies"].setdefault(reply_key, {
                "champion_key": same_role_reply["key"],
                "champion_name": same_role_reply["name"],
                "role": source_role,
                "n": 0,
            })
            item["n"] += 1

        for rotation, source_positions, reply_positions in ROTATIONS:
            for position in source_positions:
                source = ordered_picks[position]
                pattern_key = source["key"], rotation
                pattern = response_stats.setdefault(pattern_key, {
                    "champion_key": source["key"], "champion_name": source["name"],
                    "rotation": rotation, "N": 0, "replies": {},
                })
                pattern["N"] += 1
                for reply_position in reply_positions:
                    reply = ordered_picks[reply_position]
                    if reply["team_id"] == source["team_id"]:
                        raise ValueError(f"Next-rotation pick is not opposing in {game.get('key')}/{rotation}")
                    reply_role = role_by_pick[(reply["team_id"], reply["key"])]
                    item = pattern["replies"].setdefault((reply["key"], reply_role), {
                        "champion_key": reply["key"], "champion_name": reply["name"],
                        "role": reply_role, "n": 0,
                    })
                    item["n"] += 1

    champion_deltas = {
        key: empirical_bayes_delta(stats["residual_sum"], stats["games"], HYPERPARAMETERS["m"])
        for key, stats in champion_stats.items()
    }
    matchup_deltas: dict[tuple[str, str], dict[str, float]] = defaultdict(dict)
    matchup_rows: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for (champion_key, role, opponent_key), stats in pair_stats.items():
        raw_pair_delta = stats["residual_sum"] / stats["games"]
        expected_delta = champion_deltas[(champion_key, role)] - champion_deltas[(opponent_key, role)]
        excess_delta = expected_centered_excess_delta(
            stats["residual_sum"], stats["games"], expected_delta, HYPERPARAMETERS["m_pair"],
        )
        matchup_deltas[(champion_key, role)][opponent_key] = excess_delta
        matchup_rows[(champion_key, role)].append({
            "opp": stats["champion_name"],
            "champion_key": opponent_key,
            "champion_name": stats["champion_name"],
            "games": stats["games"],
            "wins": stats["wins"],
            "raw_pair_delta": raw_pair_delta,
            "e_delta": expected_delta,
            "excess_delta": excess_delta,
            "delta": excess_delta,
        })
    role_pool_sizes = {role: sum(counts.values()) for role, counts in enemy_role_counts.items()}
    blindability = []
    for key, stats in champion_stats.items():
        champion_key, role = key
        total_enemy_picks = role_pool_sizes.get(role, 0)
        pick_shares = {
            opponent: count / total_enemy_picks
            for opponent, count in enemy_role_counts.get(role, {}).items()
        } if total_enemy_picks else {}
        downside = downside_score(matchup_deltas.get(key, {}), pick_shares)
        delta_eb = champion_deltas[key]
        observed_opponents = len(matchup_deltas.get(key, {}))
        q_covered = min(1.0, sum(pick_shares.get(opponent, 0.0) for opponent in matchup_deltas.get(key, {})))
        blindability.append({
            **{name: stats[name] for name in (
                "champion_key", "champion_name", "role", "games", "wins", "blue_games", "red_games",
            )},
            "delta_eb": delta_eb,
            "downside": downside,
            "blind": delta_eb - HYPERPARAMETERS["beta"] * downside,
            "observed_opponents": observed_opponents,
            "total_opponents": len(enemy_role_counts.get(role, {})),
            "q_covered": q_covered,
            "top_matchups": [row for row in sorted(
                (row for row in matchup_rows.get(key, []) if row["excess_delta"] < 0),
                key=lambda row: row["excess_delta"],
            )[:3]],
        })

    for game in selected:
        for team in game["teams"]:
            team_id = team["team_id"]
            residual = residual_by_game_team[(game["key"], team_id)]
            by_role = {pick["role"]: pick for pick in team["picks"]}
            for category, (role_a, role_b) in DUO_ROLES.items():
                pick_a, pick_b = by_role[role_a], by_role[role_b]
                duo_key = (pick_a["key"], pick_b["key"])
                entries = team_stats[team_id]["duo_accumulators"][category]
                record = entries.setdefault(duo_key, {
                    "champion_a": {"champion_key": pick_a["key"], "champion_name": pick_a["name"]},
                    "champion_b": {"champion_key": pick_b["key"], "champion_name": pick_b["name"]},
                    "games": 0, "wins": 0, "blue_games": 0, "red_games": 0,
                    "baseline_sum": 0.0, "synergy_residual_sum": 0.0,
                })
                record["games"] += 1
                record["wins"] += int(game["winner_team_id"] == team_id)
                record[f"{team['side'].lower()}_games"] += 1
                baseline = baselines[team["side"]]["p_base"]
                record["baseline_sum"] += baseline
                record["synergy_residual_sum"] += residual
                league_key = (category, pick_a["key"], pick_b["key"])
                league_record = league_pair_stats[league_key]
                league_record.update({
                    "champ_a_key": pick_a["key"], "champ_a_name": pick_a["name"],
                    "champ_b_key": pick_b["key"], "champ_b_name": pick_b["name"],
                })
                league_record["games"] += 1
                league_record["wins"] += int(game["winner_team_id"] == team_id)
                league_record[f"{team['side'].lower()}_games"] += 1
                league_record["baseline_sum"] += baseline
                league_record["synergy_residual_sum"] += residual

    serialized_pair_stats = []
    for (category, champ_a_key, champ_b_key), record in league_pair_stats.items():
        role_a, role_b = DUO_ROLES[category]
        games = record["games"]
        delta_a = champion_deltas[(champ_a_key, role_a)]
        delta_b = champion_deltas[(champ_b_key, role_b)]
        serialized_pair_stats.append({
            "role_pair": category,
            "champ_a_key": champ_a_key,
            "champ_a_name": record["champ_a_name"],
            "role_a": role_a,
            "champ_a_games": champion_stats[(champ_a_key, role_a)]["games"],
            "champ_b_key": champ_b_key,
            "champ_b_name": record["champ_b_name"],
            "role_b": role_b,
            "champ_b_games": champion_stats[(champ_b_key, role_b)]["games"],
            "games": games,
            "wins": record["wins"],
            "blue_games": record["blue_games"],
            "red_games": record["red_games"],
            "baseline_rate": record["baseline_sum"] / games,
            "delta_a": delta_a,
            "delta_b": delta_b,
            "synergy": ally_synergy(
                record["synergy_residual_sum"], games, delta_a, delta_b,
                HYPERPARAMETERS["m_syn"],
            ),
        })
    serialized_pair_stats.sort(key=lambda row: (
        row["role_pair"], row["champ_a_name"], row["champ_b_name"],
        row["champ_a_key"], row["champ_b_key"],
    ))

    serialized_teams = {}
    for team_id, team in team_stats.items():
        bans = {}
        for key, bucket in team["bans"].items():
            bans[key] = {
                "games": bucket["games"],
                "champions": sorted(bucket["champions"].values(), key=lambda item: (-item["n"], item["champion_name"])),
            }
        duos = {}
        verified_duo_rows = {}
        for category, entries in team["duo_accumulators"].items():
            duo_rows = []
            for row in entries.values():
                games = row["games"]
                duo_rows.append({
                    "champion_a": row["champion_a"],
                    "champion_b": row["champion_b"],
                    "games": games,
                    "wins": row["wins"],
                    "blue_games": row["blue_games"],
                    "red_games": row["red_games"],
                    "baseline_rate": row["baseline_sum"] / games if games else 0.0,
                    "delta_a": champion_deltas[(row["champion_a"]["champion_key"], DUO_ROLES[category][0])],
                    "delta_b": champion_deltas[(row["champion_b"]["champion_key"], DUO_ROLES[category][1])],
                    "synergy": ally_synergy(
                        row["synergy_residual_sum"], games,
                        champion_deltas[(row["champion_a"]["champion_key"], DUO_ROLES[category][0])],
                        champion_deltas[(row["champion_b"]["champion_key"], DUO_ROLES[category][1])],
                        HYPERPARAMETERS["m_syn"],
                    ),
                })
            ranked_duos = sorted(duo_rows, key=lambda row: (-row["games"], -row["wins"], row["champion_a"]["champion_name"]))
            duos[category] = ranked_duos[:10]
            verified_duo_rows[category] = select_verified_duos(ranked_duos, category, verified_duos)
        serialized_teams[team_id] = {
            "id": team_id,
            "name": team["name"],
            "games": team["games"],
            "bans": bans,
            "duos": duos,
            "verified_duos": verified_duo_rows,
        }

    responses = []
    all_reply_patterns = []
    for pattern in response_stats.values():
        replies = []
        for reply in pattern["replies"].values():
            baseline_n = sum(role_pick_counts[reply["role"]].values())
            baseline_rate = role_pick_counts[reply["role"]][reply["champion_key"]] / baseline_n if baseline_n else 0.0
            rate = reply["n"] / pattern["N"] if pattern["N"] else 0.0
            replies.append({
                **reply,
                "N": pattern["N"],
                "rate": rate,
                "baseline_N": baseline_n,
                "baseline_rate": baseline_rate,
                "lift": rate - baseline_rate,
            })
        replies.sort(key=lambda reply: (-reply["n"], reply["champion_name"]))
        response_pattern = {
            "champion_key": pattern["champion_key"],
            "champion_name": pattern["champion_name"],
            "rotation": pattern["rotation"],
            "N": pattern["N"],
            "replies": replies[:8],
        }
        responses.append(response_pattern)
        all_reply_patterns.append({**response_pattern, "replies": replies[:3]})
    responses.sort(key=lambda row: (-row["N"], row["champion_name"], row["rotation"]))
    all_reply_patterns.sort(key=lambda row: (-row["N"], row["champion_name"], row["rotation"]))
    this_role_patterns = []
    for pattern in this_role_response_stats.values():
        replies = []
        for reply in pattern["replies"].values():
            baseline_n = sum(role_pick_counts[reply["role"]].values())
            baseline_rate = role_pick_counts[reply["role"]][reply["champion_key"]] / baseline_n if baseline_n else 0.0
            rate = reply["n"] / pattern["N"] if pattern["N"] else 0.0
            replies.append({
                **reply,
                "N": pattern["N"],
                "rate": rate,
                "baseline_N": baseline_n,
                "baseline_rate": baseline_rate,
                "lift": rate - baseline_rate,
            })
        replies.sort(key=lambda reply: (-reply["n"], reply["champion_name"]))
        this_role_patterns.append({
            "champion_key": pattern["champion_key"],
            "champion_name": pattern["champion_name"],
            "role": pattern["role"],
            "N": pattern["N"],
            "replies": replies[:3],
        })
    this_role_patterns.sort(key=lambda row: (-row["N"], row["champion_name"], row["role"]))
    side_total_games = sum(value["games"] for value in baseline_counts.values())
    side_expected_wins = sum(value["wins"] for value in baseline_counts.values())
    return {
        "games": len(selected),
        "incomplete_ban_games": sum(game.get("ban_count", 10) != 10 for game in selected),
        "team_games": side_total_games,
        "role_totals": role_totals,
        "pair_stats": serialized_pair_stats,
        "league_baseline": side_expected_wins / side_total_games if side_total_games else 0.0,
        "baselines": baselines,
        "blindability": sorted(blindability, key=lambda row: (-row["blind"], row["champion_name"], row["role"])),
        "teams": serialized_teams,
        "response_patterns": responses,
        "response_modes": {
            "this_role_only": this_role_patterns,
            "all_replies": all_reply_patterns,
        },
    }


def aggregate_slice3(game_records: list[dict[str, Any]], role_provenance: str = "from_cache_unverified_roles") -> dict[str, Any]:
    """Build both supported temporal slices from normalized game records."""
    verified_patch, verified_duos = load_verified_duos()
    return {
        "meta": {
            "hyperparameters": dict(HYPERPARAMETERS),
            "downside_method": DOWNSIDE_METHOD,
            "verified_duos_patch": verified_patch,
            "pair_stats_source": "slice3_drafts.pkl",
            "pair_stats_role_provenance": role_provenance,
        },
        "all": aggregate_year_slice(game_records, verified_duos=verified_duos),
        "y2026": aggregate_year_slice(game_records, "2026", verified_duos),
    }


def _cache_fingerprint(data_dir: Path, series_rows: dict[str, dict[str, str]], games: dict) -> str:
    digest = hashlib.sha256()
    for name in (
        "lol/series.csv", "meta/games.csv", "meta/rosters.csv", "meta/characters.csv", "meta/teams.csv",
    ):
        path = data_dir / name
        digest.update(name.encode())
        digest.update(path.read_bytes())
    role_path = Path(__file__).resolve().parents[1] / "data" / "champion_roles.json"
    digest.update(role_path.read_bytes())
    for source in (Path(__file__), Path(__file__).with_name("build_slice1.py"), Path(__file__).with_name("build_slice2.py")):
        digest.update(source.read_bytes())
    for series_id in sorted({game.series_id for game in games.values()}):
        row = series_rows.get(series_id)
        if not row or not row.get("file"):
            raise ValueError(f"No feed index entry for completed series {series_id}")
        feed = data_dir / str(row["file"])
        stat = feed.stat()
        digest.update(f"{series_id}:{stat.st_size}:{stat.st_mtime_ns}".encode())
    return digest.hexdigest()


def _records_from_scanned_data(games: dict, session_data: dict, inferences: list[Any], team_names: dict[str, str]) -> list[dict[str, Any]]:
    inferences_by_game: dict[tuple[str, int, str], dict[str, Any]] = defaultdict(dict)
    for inference in inferences:
        inferences_by_game[inference.game.key][inference.team_id] = inference
    records = []
    for game in sorted(games.values(), key=lambda item: (item.series_id, item.session, item.game_number, item.game_id)):
        session = session_data.get((game.series_id, game.session))
        active_entries = [entry for entry in (session.drafts.get(game.key, []) if session else []) if entry.active]
        ordered_picks = [entry for entry in active_entries if entry.action == "pick"]
        ordered_bans = [entry for entry in active_entries if entry.action == "ban"]
        if len(ordered_picks) != 10 or len(ordered_bans) > 10:
            raise ValueError(f"Expected ten active picks and at most ten bans in {game.key}; found {len(ordered_picks)}/{len(ordered_bans)}")
        teams = []
        team_ids = (game.team1_id, game.team2_id)
        team_sides = {game.team1_id: game.team1_side, game.team2_id: game.team2_side}
        role_by_team = {}
        for team_id in team_ids:
            inference = inferences_by_game.get(game.key, {}).get(team_id)
            if inference is None:
                raise ValueError(f"Missing inferred roles for {game.key}/{team_id}")
            role_by_team[team_id] = {player.champion_key: player.role for player in inference.players}
            teams.append({
                "team_id": team_id,
                "team_name": team_names.get(team_id) or (game.team1_name if team_id == game.team1_id else game.team2_name),
                "side": team_sides[team_id],
                "picks": [],
                "bans": [],
            })
        team_by_id = {team["team_id"]: team for team in teams}
        pick_order = []
        for order, entry in enumerate(ordered_picks, start=1):
            role = role_by_team.get(entry.team_id, {}).get(entry.champion_key)
            if role not in ROLES:
                raise ValueError(f"Could not join inferred role for {entry.champion_name} in {game.key}/{entry.team_id}")
            pick = {
                "key": entry.champion_key,
                "name": entry.champion_name,
                "role": role,
                "order": order,
            }
            team_by_id[entry.team_id]["picks"].append(pick)
            pick_order.append({"team_id": entry.team_id, "key": entry.champion_key, "name": entry.champion_name})
        ban_phases = iter(_classify_ban_phases(active_entries))
        for entry in ordered_bans:
            if entry.team_id not in team_by_id:
                raise ValueError(f"Unknown ban actor {entry.team_id} in {game.key}")
            team_by_id[entry.team_id]["bans"].append({
                "key": entry.champion_key,
                "name": entry.champion_name,
                "phase": next(ban_phases),
            })
        record = {
            "key": f"{game.series_id}:{game.session}:{game.game_id}",
            "year": game.year,
            "game_number": game.game_number,
            "ban_count": len(ordered_bans),
            "winner_team_id": game.winner_team_id,
            "teams": teams,
            "pick_order": pick_order,
        }
        _validate_game_record(record)
        records.append(record)
    return records


def _load_draft_cache(fingerprint: str | None) -> list[dict[str, Any]] | None:
    try:
        with CACHE_PATH.open("rb") as handle:
            cached = pickle.load(handle)
        if (fingerprint is None or cached.get("fingerprint") == fingerprint) and isinstance(cached.get("games"), list):
            return cached["games"]
    except (OSError, EOFError, ValueError, TypeError, AttributeError, pickle.UnpicklingError):
        return None
    return None


def _write_draft_cache(fingerprint: str, game_records: list[dict[str, Any]]) -> None:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    temporary = CACHE_PATH.with_suffix(".tmp")
    with temporary.open("wb") as handle:
        pickle.dump({"fingerprint": fingerprint, "games": game_records,
                     "role_provenance": "player_year_run_segmented_modal_roles"}, handle, protocol=pickle.HIGHEST_PROTOCOL)
    temporary.replace(CACHE_PATH)


def build_slice3(data_dir: Path = DATA_DIR, output_dir: Path = OUTPUT_DIR,
                 write: bool = True, workers: int = 4, refresh_cache: bool = False) -> dict[str, Any]:
    """Aggregate cached drafts by default; refresh explicitly when source data changes."""
    if workers != 4:
        raise ValueError("Slice 3 feed scanning is configured for --workers 4")
    if not refresh_cache:
        game_records = _load_draft_cache(None)
        if game_records is None:
            raise ValueError("Slice 3 draft cache unavailable; use --refresh-cache to rebuild it")
    else:
        series_rows, valid_sessions, games, game_dates = _load_completed_games(data_dir)
        roster_by_game = _load_rosters(data_dir, games)
        for game in games.values():
            for team_id in (game.team1_id, game.team2_id):
                active_count = sum(
                    player["team_id"] == team_id for player in roster_by_game.get(game.key, {}).values()
                )
                if active_count != 5:
                    raise ValueError(f"Expected five active roster rows for {game.key}/{team_id}; found {active_count}")
        fingerprint = _cache_fingerprint(data_dir, series_rows, games)
        game_records = _load_draft_cache(fingerprint)
        if game_records is None:
            session_data, telemetry, durations = _scan_feeds(
                data_dir, series_rows, valid_sessions, games, game_dates, roster_by_game,
            )
            teams = {
                str(row.get("team_id") or ""): normalize_name(row.get("name"))
                for row in read_csv(data_dir / "meta" / "teams.csv")
                if (row.get("title") or "lol").lower() == "lol"
            }
            inferences = _infer_team_games(
                games, game_dates, roster_by_game, telemetry, durations,
                load_roles(), teams,
            )
            if len(inferences) != len(games) * 2:
                raise ValueError(f"Expected two team-game inferences per game; found {len(inferences)}")
            game_records = _records_from_scanned_data(games, session_data, inferences, teams)
            _write_draft_cache(fingerprint, game_records)
    try:
        with CACHE_PATH.open("rb") as handle:
            role_provenance = pickle.load(handle).get("role_provenance", "from_cache_unverified_roles")
    except (OSError, EOFError, ValueError, TypeError, AttributeError, pickle.UnpicklingError):
        role_provenance = "from_cache_unverified_roles"
    result = aggregate_slice3(game_records, role_provenance)
    if write:
        output_dir.mkdir(parents=True, exist_ok=True)
        payload = orjson.dumps(result, option=orjson.OPT_INDENT_2).decode("utf-8") if orjson else json.dumps(result, ensure_ascii=False, indent=2)
        (output_dir / "slice3.json").write_text(payload + "\n", encoding="utf-8")
    return result


def _print_sanity(result: dict[str, Any]) -> None:
    all_data = result["all"]
    c9 = next((team for team in all_data["teams"].values() if team["name"].lower() == "cloud9 kia"), None)
    if c9:
        for key in ("bp1_made", "bp2_made"):
            top = c9["bans"][key]["champions"][:3]
            print(f"Cloud9 Kia {key}: " + ", ".join(f"{item['champion_name']} {item['n']}/{c9['bans'][key]['games']}" for item in top))
        duo = c9["duos"]["JGL+MID"][:1]
        if duo:
            row = duo[0]
            print(f"Cloud9 Kia top JGL+MID: {row['champion_a']['champion_name']} + {row['champion_b']['champion_name']} ({row['games']} games)")
    top_pick = all_data["blindability"][:1]
    if top_pick:
        row = top_pick[0]
        print(f"Top Blindable pick: {row['champion_name']} {row['role']} (n={row['games']}, blind={row['blind']:.4f})")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workers", type=int, default=4, help="parallel feed workers (default: 4)")
    parser.add_argument("--refresh-cache", action="store_true", help="validate or rebuild the draft cache from source data")
    args = parser.parse_args()
    started = time.perf_counter()
    if not args.refresh_cache:
        print("Using existing Slice 3 draft cache without source fingerprint validation.")
    result = build_slice3(workers=args.workers, refresh_cache=args.refresh_cache)
    print(f"Wrote Slice 3 aggregates: {result['all']['games']:,} all-slice games and {result['y2026']['games']:,} in 2026")
    _print_sanity(result)
    print(f"Slice 3 runtime: {time.perf_counter() - started:.1f}s")


if __name__ == "__main__":
    main()