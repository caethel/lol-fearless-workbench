"""Build cached Fight Tendency and additive draft-balance profiles."""

from __future__ import annotations

import argparse
import bisect
import hashlib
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
    from .build_objectives import (
        DATA_DIR,
        MAX_DURATION_SECONDS,
        OUTPUT_DIR,
        _load_games,
        _load_rosters,
        _team_from_actor,
    )
    from .build_slice1 import _session_number, clock_seconds, game_states
except ImportError:
    from build_objectives import (
        DATA_DIR,
        MAX_DURATION_SECONDS,
        OUTPUT_DIR,
        _load_games,
        _load_rosters,
        _team_from_actor,
    )
    from build_slice1 import _session_number, clock_seconds, game_states

import zstandard

try:
    import orjson
except ImportError:
    orjson = None


CACHE_VERSION = 2
CACHE_PATH = Path(__file__).resolve().parent / ".cache" / "team_profiles_events.pkl"
OUTPUT_PATH = OUTPUT_DIR / "team_profiles.json"
CHECKPOINT_SECONDS = 15 * 60
FIGHT_WINDOW_SECONDS = 15
EXPOSURE_FLOOR_MINUTES = 20.0
EARLY_LATE_MARGIN = 1.10
STATE_RATE_MARGIN = 1.05
STATE_KS_MARGIN_PP = 2.0
LOGISTIC_L2 = 1.0
RIDGE_ALPHA_GRID = (0.1, 1.0, 10.0, 100.0)
FEATURES = ("gold_diff", "drake_diff", "turret_diff")
ELEMENTAL_DRAKES = ("chemtech", "cloud", "hextech", "infernal", "mountain", "ocean")


def finite_number(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def cluster_kills(kill_seconds: list[float], window_seconds: float = FIGHT_WINDOW_SECONDS) -> list[list[float]]:
    """Group kills using rolling/chained windows; each result is one fight."""
    if window_seconds < 0:
        raise ValueError("window_seconds must be non-negative")
    clusters: list[list[float]] = []
    for second in sorted(kill_seconds):
        if not clusters or second - clusters[-1][-1] > window_seconds:
            clusters.append([second])
        else:
            clusters[-1].append(second)
    return clusters


def exposure_cell(exposure_seconds: float, fights: int, team_kills: int = 0,
                  total_kills: int = 0) -> dict[str, Any]:
    minutes = max(0.0, exposure_seconds) / 60.0
    insufficient = minutes < EXPOSURE_FLOOR_MINUTES
    return {
        "exposure_minutes": minutes,
        "fights": fights,
        "rate_per_10m": fights * 600.0 / exposure_seconds if exposure_seconds > 0 and not insufficient else None,
        "insufficient_sample": insufficient,
        "team_kills": team_kills,
        "total_kills": total_kills,
        "kill_share_pct": 100.0 * team_kills / total_kills if total_kills else None,
    }


def _safe_rate_ratio(rate: Any, league_rate: Any) -> float | None:
    rate_value = finite_number(rate)
    league_value = finite_number(league_rate)
    if rate_value is None or league_value is None:
        return None
    if league_value <= 0:
        return None
    return rate_value / league_value


def _league_state_kill_shares(profiles: dict[str, Any]) -> dict[str, float | None]:
    averages = {}
    for bucket in ("behind", "ahead"):
        team_kills = 0.0
        total_kills = 0.0
        for profile in profiles.values():
            cell = profile.get("buckets", {}).get(bucket, {})
            team_value = finite_number(cell.get("team_kills"))
            total_value = finite_number(cell.get("total_kills"))
            if team_value is not None and total_value is not None:
                team_kills += team_value
                total_kills += total_value
        averages[bucket] = 100.0 * team_kills / total_kills if total_kills > 0 else None
    return averages


def _tag_fight_profiles(league: dict[str, Any], profiles: dict[str, Any]) -> dict[str, float | None]:
    league_kill_shares = _league_state_kill_shares(profiles)
    for profile in profiles.values():
        buckets = profile.get("buckets", {})
        tags = {"early_late": None, "when_behind": None, "when_ahead": None}
        pre = buckets.get("pre15", {})
        post = buckets.get("post15", {})
        if pre.get("insufficient_sample") or post.get("insufficient_sample"):
            tags["early_late"] = "Insufficient exposure"
        else:
            pre_ratio = _safe_rate_ratio(pre.get("rate_per_10m"), league.get("pre15", {}).get("rate_per_10m"))
            post_ratio = _safe_rate_ratio(post.get("rate_per_10m"), league.get("post15", {}).get("rate_per_10m"))
            tilt = (pre_ratio / post_ratio if pre_ratio is not None and post_ratio not in (None, 0)
                    else math.inf if pre_ratio is not None and pre_ratio > 0 and post_ratio == 0
                    else None)
            if tilt is None:
                tags["early_late"] = "Near league avg"
            elif tilt >= EARLY_LATE_MARGIN:
                tags["early_late"] = "Early Fighter"
            elif tilt <= 1.0 / EARLY_LATE_MARGIN:
                tags["early_late"] = "Late Fighter"
            else:
                tags["early_late"] = "Balanced Pace"

        for bucket in ("behind", "ahead"):
            cell = buckets.get(bucket, {})
            tag_key = f"when_{bucket}"
            if cell.get("insufficient_sample"):
                tags[tag_key] = "Insufficient exposure"
                continue
            rate_ratio = _safe_rate_ratio(cell.get("rate_per_10m"), league.get(bucket, {}).get("rate_per_10m"))
            team_kill_share = finite_number(cell.get("kill_share_pct"))
            league_kill_share = league_kill_shares[bucket]
            ks_diff = team_kill_share - league_kill_share if team_kill_share is not None and league_kill_share is not None else None
            if bucket == "behind":
                if rate_ratio is not None and rate_ratio <= 1.0 / STATE_RATE_MARGIN:
                    tags[tag_key] = ("Selective Flipper" if ks_diff is not None and ks_diff >= STATE_KS_MARGIN_PP
                                     else "Disciplined Staller")
                elif (rate_ratio is not None and rate_ratio >= STATE_RATE_MARGIN and ks_diff is not None
                      and ks_diff <= -STATE_KS_MARGIN_PP):
                    tags[tag_key] = "Desperation Flipper"
                else:
                    tags[tag_key] = "Near league avg"
            elif (ks_diff is not None and ks_diff <= -STATE_KS_MARGIN_PP
                  and ((rate_ratio is not None and rate_ratio >= STATE_RATE_MARGIN)
                       or ks_diff <= -2.0 * STATE_KS_MARGIN_PP)):
                tags[tag_key] = "Thrower"
            elif ks_diff is not None and ks_diff >= STATE_KS_MARGIN_PP:
                tags[tag_key] = "Clean Closer"
            else:
                tags[tag_key] = "Near league avg"
        profile["tags"] = tags
    return league_kill_shares


def _refresh_cached_tags(result: dict[str, Any]) -> dict[str, Any]:
    league_kill_shares = {}
    for slice_name in ("all", "y2026"):
        fight = result.get(slice_name, {}).get("fight_tendency", {})
        league = fight.get("league_average")
        profiles = fight.get("teams")
        if isinstance(league, dict) and isinstance(profiles, dict):
            league_kill_shares[slice_name] = _tag_fight_profiles(league, profiles)
    metadata = result.setdefault("meta", {}).setdefault("fight_tendency", {})
    metadata.update({
        "early_late_margin": EARLY_LATE_MARGIN,
        "state_rate_margin": STATE_RATE_MARGIN,
        "state_ks_margin_pp": STATE_KS_MARGIN_PP,
        "league_average_state_kill_share_pct": league_kill_shares,
        "tag_normalization_note": (
            "Tags compare each team's phase and gold-state rates with the same-slice league baselines; "
            "state kill-share differences are percentage points from the same-state league average."
        ),
    })
    metadata.pop("tag_margin", None)
    metadata["all_tag_rule"] = (
        "Early/Late uses the pre/post-15 team-to-league rate ratio tilt; Behind/Ahead use state fight-rate "
        "ratios and kill-share percentage-point differences versus the same-slice state league average."
    )
    return result


def decompose_target(blue_win: float, p_state: float) -> tuple[float, float]:
    early_built = p_state - 0.5
    late_conv = blue_win - p_state
    return early_built, late_conv


def _session_game_key(series_id: str, session: int, game_id: str) -> tuple[str, int, str]:
    return series_id, session, game_id


def _scan_one_series(args: tuple[Any, ...]) -> list[dict[str, Any]]:
    series_id, feed_path_text, valid_sessions, games, rosters = args
    feed_path = Path(feed_path_text)
    latest_team_gold: dict[tuple[str, int, str], dict[str, float]] = defaultdict(dict)
    player_gold: dict[tuple[str, int, str], dict[str, dict[str, float]]] = defaultdict(
        lambda: defaultdict(dict)
    )
    state_rows: dict[tuple[str, int, str], list[list[float]]] = defaultdict(list)
    durations: dict[tuple[str, int, str], float] = {}
    kills: dict[tuple[str, int, str], list[list[Any]]] = defaultdict(list)
    drakes: dict[tuple[str, int, str], list[list[Any]]] = defaultdict(list)
    towers: dict[tuple[str, int, str], list[list[Any]]] = defaultdict(list)
    current_session = 1
    previous_sequence: int | None = None
    seen_envelope = False

    with feed_path.open("rb") as compressed:
        reader = zstandard.ZstdDecompressor().stream_reader(compressed, read_across_frames=True)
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
                    event_states = game_states(event.get("seriesState"))
                    state_seconds: dict[tuple[str, int, str], float] = {}
                    event_games: list[tuple[tuple[str, int, str], Any, float]] = []
                    for game_state in event_states:
                        game_id = str(game_state.get("id") or "")
                        game_key = _session_game_key(series_id, current_session, game_id)
                        game = games.get(game_key)
                        if game is None:
                            continue
                        second = clock_seconds(game_state.get("clock"))
                        if second is None:
                            continue
                        durations[game_key] = second
                        if second > MAX_DURATION_SECONDS:
                            continue
                        state_seconds[game_key] = second
                        event_games.append((game_key, game, second))

                        direct: set[str] = set()
                        team_states = game_state.get("teams")
                        if isinstance(team_states, list):
                            roster = rosters.get(game_key, {})
                            for team_state in team_states:
                                if not isinstance(team_state, dict):
                                    continue
                                team_id = str(team_state.get("id") or "")
                                if team_id not in {game.team1_id, game.team2_id}:
                                    continue
                                team_gold = finite_number(team_state.get("netWorth"))
                                if team_gold is not None:
                                    latest_team_gold[game_key][team_id] = team_gold
                                    direct.add(team_id)
                                players = team_state.get("players")
                                if isinstance(players, list):
                                    for player in players:
                                        if not isinstance(player, dict):
                                            continue
                                        player_id = str(player.get("id") or "")
                                        worth = finite_number(player.get("netWorth"))
                                        player_team = roster.get(player_id) or team_id
                                        if player_id and worth is not None and player_team in {game.team1_id, game.team2_id}:
                                            player_gold[game_key][player_team][player_id] = worth
                            for team_id in (game.team1_id, game.team2_id):
                                if team_id in direct:
                                    continue
                                player_ids = [player_id for player_id, mapped_team in roster.items()
                                              if mapped_team == team_id]
                                values = player_gold[game_key].get(team_id, {})
                                if player_ids and all(player_id in values for player_id in player_ids):
                                    latest_team_gold[game_key][team_id] = sum(values[player_id] for player_id in player_ids)

                        gold = latest_team_gold[game_key]
                        if game.team1_id in gold and game.team2_id in gold:
                            points = state_rows[game_key]
                            point = [second, gold[game.team1_id], gold[game.team2_id]]
                            if points and second < points[-1][0]:
                                continue
                            if points and second == points[-1][0]:
                                points[-1] = point
                            else:
                                points.append(point)

                    actor = event.get("actor") if isinstance(event.get("actor"), dict) else {}
                    normalized_type = re.sub(r"[^a-z]", "", str(event.get("type") or "").lower())
                    for game_key, game, second in event_games:
                        if normalized_type == "playerkilledplayer":
                            team_id = _team_from_actor(actor, game, rosters.get(game_key, {}))
                            if team_id in {game.team1_id, game.team2_id}:
                                kills[game_key].append([second, team_id])
                        elif (normalized_type.startswith("playercompletedslay")
                              and "drake" in normalized_type
                              and any(name in normalized_type for name in ELEMENTAL_DRAKES)):
                            team_id = _team_from_actor(actor, game, rosters.get(game_key, {}))
                            if team_id in {game.team1_id, game.team2_id}:
                                drakes[game_key].append([second, team_id])
                        elif normalized_type == "playercompleteddestroytower":
                            team_id = _team_from_actor(actor, game, rosters.get(game_key, {}))
                            if team_id in {game.team1_id, game.team2_id}:
                                towers[game_key].append([second, team_id])

    results = []
    for game_key, game in games.items():
        points = state_rows.get(game_key, [])
        duration = durations.get(game_key)
        if points and duration is not None and duration > points[-1][0]:
            points.append([duration, points[-1][1], points[-1][2]])
        results.append({
            "key": f"{game.series_id}:{game.session}:{game.game_id}",
            "year": game.year,
            "duration_seconds": durations.get(game_key),
            "winner_team_id": game.winner_team_id,
            "teams": [
                {"id": game.team1_id, "name": game.team1_name, "side": game.team1_side},
                {"id": game.team2_id, "name": game.team2_name, "side": game.team2_side},
            ],
            "states": state_rows.get(game_key, []),
            "kills": kills.get(game_key, []),
            "drakes": drakes.get(game_key, []),
            "towers": towers.get(game_key, []),
        })
    return results


def _draft_cache(path: Path) -> tuple[list[dict[str, Any]], str]:
    with path.open("rb") as handle:
        cached = pickle.load(handle)
    records = cached.get("games") if isinstance(cached, dict) else None
    if not isinstance(records, list):
        raise ValueError(f"Invalid Slice 3 draft cache: {path}")
    return records, str(cached.get("fingerprint") or "")


def _source_fingerprint(data_dir: Path, series_rows: dict[str, Any], games: dict[Any, Any],
                        draft_fingerprint: str) -> str:
    feed_facts = []
    for series_id in sorted({game.series_id for game in games.values()}):
        feed = data_dir / str(series_rows[series_id]["file"])
        stat = feed.stat()
        feed_facts.append((str(feed), stat.st_size, stat.st_mtime_ns))
    game_facts = sorted((game.key, game.year, game.team1_id, game.team2_id,
                         game.team1_side, game.team2_side, game.winner_team_id)
                        for game in games.values())
    packed = json.dumps([CACHE_VERSION, game_facts, feed_facts, draft_fingerprint], default=str)
    return hashlib.sha256(packed.encode("utf-8")).hexdigest()


def _load_extracted_cache(fingerprint: str, cache_path: Path) -> list[dict[str, Any]] | None:
    try:
        with cache_path.open("rb") as handle:
            cached = pickle.load(handle)
        if (isinstance(cached, dict) and cached.get("version") == CACHE_VERSION
                and cached.get("fingerprint") == fingerprint and isinstance(cached.get("games"), list)):
            return cached["games"]
    except (OSError, EOFError, ValueError, TypeError, AttributeError, pickle.UnpicklingError):
        return None
    return None


def _write_extracted_cache(fingerprint: str, rows: list[dict[str, Any]], cache_path: Path) -> None:
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    temporary = cache_path.with_suffix(".tmp")
    with temporary.open("wb") as handle:
        pickle.dump({"version": CACHE_VERSION, "fingerprint": fingerprint, "games": rows},
                    handle, protocol=pickle.HIGHEST_PROTOCOL)
    temporary.replace(cache_path)


def _join_draft_roles(rows: list[dict[str, Any]], draft_records: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], int]:
    drafts = {record.get("key"): record for record in draft_records if isinstance(record, dict)}
    missing = 0
    for row in rows:
        draft = drafts.get(row["key"])
        if not draft:
            missing += 1
            row["roles_by_team"] = {}
            continue
        row["roles_by_team"] = {
            team.get("team_id"): [
                {"champion": pick.get("name"), "role": pick.get("role")}
                for pick in team.get("picks", [])
                if isinstance(pick, dict) and pick.get("name") and pick.get("role")
            ]
            for team in draft.get("teams", [])
        }
    return rows, missing


def _gold_at(row: dict[str, Any], second: float) -> dict[str, float] | None:
    states = row.get("states", [])
    seconds = [point[0] for point in states]
    index = bisect.bisect_right(seconds, second) - 1
    if index < 0:
        return None
    point = states[index]
    return {row["teams"][0]["id"]: point[1], row["teams"][1]["id"]: point[2]}


def _gold_bucket(diff: float) -> str | None:
    if diff < -1_000:
        return "behind"
    if diff > 1_000:
        return "ahead"
    return None


def _fight_aggregate(rows: list[dict[str, Any]]) -> tuple[dict[str, Any], dict[str, Any]]:
    team_acc: dict[str, dict[str, Any]] = {}
    names: dict[str, str] = {}
    for row in rows:
        duration = row.get("duration_seconds")
        if duration is None or duration > MAX_DURATION_SECONDS:
            continue
        team_ids = [team["id"] for team in row["teams"]]
        for team in row["teams"]:
            names[team["id"]] = team["name"]
            acc = team_acc.setdefault(team["id"], {
                "games": 0,
                "exposure": Counter(),
                "fights": Counter(),
                "team_kills": Counter(),
                "total_kills": Counter(),
            })
            acc["games"] += 1

        states = row.get("states", [])
        for left, right in zip(states, states[1:]):
            start = left[0]
            end = min(right[0], float(duration))
            if end <= start:
                continue
            boundaries = [start]
            if start < CHECKPOINT_SECONDS < end:
                boundaries.append(float(CHECKPOINT_SECONDS))
            boundaries.append(end)
            for begin, stop in zip(boundaries, boundaries[1:]):
                phase = "pre15" if begin < CHECKPOINT_SECONDS else "post15"
                seconds = stop - begin
                for team_id in team_ids:
                    diff = left[1] - left[2] if team_id == team_ids[0] else left[2] - left[1]
                    acc = team_acc[team_id]
                    acc["exposure"][phase] += seconds
                    bucket = _gold_bucket(diff)
                    if bucket:
                        acc["exposure"][bucket] += seconds

        for second, killer_team in row.get("kills", []):
            gold = _gold_at(row, second)
            if not gold:
                continue
            for team_id in team_ids:
                diff = gold[team_id] - gold[team_ids[1] if team_id == team_ids[0] else team_ids[0]]
                bucket = _gold_bucket(diff)
                if bucket:
                    team_acc[team_id]["total_kills"][bucket] += 1
                    if killer_team == team_id:
                        team_acc[team_id]["team_kills"][bucket] += 1

        kills = sorted(float(item[0]) for item in row.get("kills", []))
        for cluster in cluster_kills(kills):
            second = cluster[0]
            gold = _gold_at(row, second)
            phase = "pre15" if second < CHECKPOINT_SECONDS else "post15"
            for team_id in team_ids:
                team_acc[team_id]["fights"][phase] += 1
                if gold:
                    opponent = team_ids[1] if team_id == team_ids[0] else team_ids[0]
                    bucket = _gold_bucket(gold[team_id] - gold[opponent])
                    if bucket:
                        team_acc[team_id]["fights"][bucket] += 1

    league: dict[str, Any] = {}
    profiles: dict[str, Any] = {}
    for bucket in ("pre15", "post15", "behind", "ahead"):
        exposure = sum(acc["exposure"][bucket] for acc in team_acc.values())
        fights = sum(acc["fights"][bucket] for acc in team_acc.values())
        league[bucket] = {
            "exposure_minutes": exposure / 60.0,
            "fights": fights,
            "rate_per_10m": fights * 600.0 / exposure if exposure else None,
            "teams_below_floor": sum(acc["exposure"][bucket] / 60.0 < EXPOSURE_FLOOR_MINUTES
                                     for acc in team_acc.values()),
        }

    for team_id, acc in team_acc.items():
        cells = {}
        for bucket in ("pre15", "post15", "behind", "ahead"):
            cells[bucket] = exposure_cell(
                acc["exposure"][bucket], acc["fights"][bucket],
                acc["team_kills"][bucket], acc["total_kills"][bucket],
            )
        profiles[team_id] = {
            "name": names[team_id],
            "games": acc["games"],
            "minutes_pre15": cells["pre15"]["exposure_minutes"],
            "minutes_post15": cells["post15"]["exposure_minutes"],
            "minutes_behind": cells["behind"]["exposure_minutes"],
            "minutes_ahead": cells["ahead"]["exposure_minutes"],
            "buckets": cells,
            "tags": {},
        }
    return league, profiles


def _standardize(rows: list[dict[str, Any]]) -> tuple[list[tuple[float, ...]], list[float], list[float]]:
    means = []
    scales = []
    for feature in FEATURES:
        values = [float(row["features"][feature]) for row in rows]
        mean = sum(values) / len(values)
        variance = sum((value - mean) ** 2 for value in values) / len(values)
        means.append(mean)
        scales.append(math.sqrt(variance) if variance > 1e-12 else 1.0)
    matrix = [tuple((float(row["features"][name]) - means[i]) / scales[i]
                    for i, name in enumerate(FEATURES)) for row in rows]
    return matrix, means, scales


def _solve(matrix: list[list[float]], vector: list[float]) -> list[float]:
    size = len(vector)
    augmented = [matrix[i][:] + [vector[i]] for i in range(size)]
    for column in range(size):
        pivot = max(range(column, size), key=lambda row: abs(augmented[row][column]))
        if abs(augmented[pivot][column]) < 1e-12:
            augmented[pivot][column] += 1e-9
        augmented[column], augmented[pivot] = augmented[pivot], augmented[column]
        scale = augmented[column][column]
        augmented[column] = [value / scale for value in augmented[column]]
        for row in range(size):
            if row == column:
                continue
            factor = augmented[row][column]
            if factor:
                augmented[row] = [a - factor * b for a, b in zip(augmented[row], augmented[column])]
    return [augmented[i][-1] for i in range(size)]


def _fit_logistic(rows: list[dict[str, Any]]) -> dict[str, Any]:
    if not rows:
        raise ValueError("Cannot fit logistic regression without games")
    features, means, scales = _standardize(rows)
    design = [[1.0, *values] for values in features]
    labels = [float(row["blue_win"]) for row in rows]
    weights = [0.0] * (len(FEATURES) + 1)
    for _ in range(100):
        gradient = [0.0] * len(weights)
        hessian = [[0.0] * len(weights) for _ in weights]
        for vector, label in zip(design, labels):
            z = max(-30.0, min(30.0, sum(w * x for w, x in zip(weights, vector))))
            probability = 1.0 / (1.0 + math.exp(-z))
            variance = max(1e-8, probability * (1.0 - probability))
            for i, value in enumerate(vector):
                gradient[i] += value * (label - probability)
                for j, other in enumerate(vector):
                    hessian[i][j] += variance * value * other
        for i in range(1, len(weights)):
            gradient[i] -= LOGISTIC_L2 * weights[i]
            hessian[i][i] += LOGISTIC_L2
        step = _solve(hessian, gradient)
        weights = [weight + change for weight, change in zip(weights, step)]
        if max(abs(change) for change in step) < 1e-8:
            break
    return {"weights": weights, "means": means, "scales": scales}


def _predict_logistic(model: dict[str, Any], row: dict[str, Any]) -> float:
    z = model["weights"][0]
    for index, feature in enumerate(FEATURES):
        standardized = (float(row["features"][feature]) - model["means"][index]) / model["scales"][index]
        z += model["weights"][index + 1] * standardized
    z = max(-30.0, min(30.0, z))
    return 1.0 / (1.0 + math.exp(-z))


def _auc(labels: list[int], probabilities: list[float]) -> float | None:
    positives = sum(labels)
    negatives = len(labels) - positives
    if not positives or not negatives:
        return None
    ordered = sorted(zip(probabilities, labels))
    rank_sum = 0.0
    start = 0
    while start < len(ordered):
        end = start + 1
        while end < len(ordered) and ordered[end][0] == ordered[start][0]:
            end += 1
        average_rank = (start + 1 + end) / 2.0
        rank_sum += average_rank * sum(label for _, label in ordered[start:end])
        start = end
    return (rank_sum - positives * (positives + 1) / 2.0) / (positives * negatives)


def _logistic_diagnostics(year_rows: dict[str, list[dict[str, Any]]]) -> tuple[dict[str, Any], dict[str, dict[str, float]]]:
    diagnostics: dict[str, Any] = {}
    full_probabilities: dict[str, dict[str, float]] = {}
    for year, rows in sorted(year_rows.items()):
        rows = sorted(rows, key=lambda row: row["key"])
        if len(rows) < 2:
            continue
        full_model = _fit_logistic(rows)
        full_probabilities[year] = {row["key"]: _predict_logistic(full_model, row) for row in rows}
        fold_count = min(5, len(rows))
        oof: dict[str, float] = {}
        for fold in range(fold_count):
            validation = [row for index, row in enumerate(rows) if index % fold_count == fold]
            training = [row for index, row in enumerate(rows) if index % fold_count != fold]
            model = _fit_logistic(training) if training else full_model
            oof.update((row["key"], _predict_logistic(model, row)) for row in validation)
        labels = [int(row["blue_win"]) for row in rows]
        probabilities = [oof[row["key"]] for row in rows]
        diagnostics[year] = {
            "games_used": len(rows),
            "auroc": _auc(labels, probabilities),
            "brier": sum((prob - label) ** 2 for prob, label in zip(probabilities, labels)) / len(labels),
            "metric_method": f"{fold_count}-fold out-of-fold predictions",
        }
    return diagnostics, full_probabilities


def _signed_features(row: dict[str, Any]) -> tuple[dict[str, float], set[str]]:
    signed: dict[str, float] = defaultdict(float)
    present: set[str] = set()
    for team in row.get("draft_teams", []):
        direction = 1.0 if team["side"] == "Blue" else -1.0
        for pick in team["picks"]:
            key = f"{pick['champion']}|{pick['role']}"
            signed[key] += direction
            present.add(key)
    return {key: value for key, value in signed.items() if value}, present


def fit_ridge(rows: list[dict[str, Any]], target: str, alpha: float) -> dict[str, float]:
    """Fit sparse signed Ridge by cyclic coordinate descent (no intercept)."""
    if alpha < 0:
        raise ValueError("alpha must be non-negative")
    features = sorted({feature for row in rows for feature in row["x"]})
    feature_index = {feature: index for index, feature in enumerate(features)}
    incidence: list[list[tuple[int, float]]] = [[] for _ in features]
    targets = [float(row[target]) for row in rows]
    for row_index, row in enumerate(rows):
        for feature, value in row["x"].items():
            incidence[feature_index[feature]].append((row_index, value))
    weights = [0.0] * len(features)
    residuals = targets[:]
    for _ in range(500):
        largest_change = 0.0
        for index, memberships in enumerate(incidence):
            old = weights[index]
            numerator = sum(value * (residuals[row_index] + value * old)
                            for row_index, value in memberships)
            denominator = alpha + sum(value * value for _, value in memberships)
            updated = numerator / denominator if denominator else 0.0
            change = updated - old
            if change:
                for row_index, value in memberships:
                    residuals[row_index] -= value * change
                weights[index] = updated
                largest_change = max(largest_change, abs(change))
        if largest_change < 1e-9:
            break
    return dict(zip(features, weights))


def _choose_ridge_alpha(rows: list[dict[str, Any]]) -> tuple[float, float]:
    if not rows:
        return RIDGE_ALPHA_GRID[0], 0.0
    rows = sorted(rows, key=lambda row: row["key"])
    fold_count = min(5, len(rows))
    scores = []
    for alpha in RIDGE_ALPHA_GRID:
        squared_error = 0.0
        observations = 0
        for fold in range(fold_count):
            training = [row for index, row in enumerate(rows) if index % fold_count != fold]
            validation = [row for index, row in enumerate(rows) if index % fold_count == fold]
            if not training:
                continue
            for target in ("early_built", "late_conv"):
                weights = fit_ridge(training, target, alpha)
                for row in validation:
                    prediction = sum(weights.get(feature, 0.0) * value for feature, value in row["x"].items())
                    squared_error += (prediction - row[target]) ** 2
                    observations += 1
        scores.append((squared_error / observations if observations else float("inf"), alpha))
    score, alpha = min(scores)
    return alpha, score


def _ridge_slice(rows: list[dict[str, Any]], alpha: float) -> dict[str, Any]:
    if not rows:
        return {"games_used": 0, "coefficients": [], "early_built": {"top5": [], "bottom5": []},
                "late_conv": {"top5": [], "bottom5": []}}
    early = fit_ridge(rows, "early_built", alpha)
    late = fit_ridge(rows, "late_conv", alpha)
    appearances: Counter[str] = Counter()
    for row in rows:
        appearances.update(row["present"])
    coefficients = []
    for feature in sorted(set(early) | set(late)):
        champion, role = feature.rsplit("|", 1)
        coefficients.append({
            "champion": champion,
            "role": role,
            "champion_role": feature,
            "early_pp": 100.0 * early.get(feature, 0.0),
            "late_pp": 100.0 * late.get(feature, 0.0),
            "games": appearances[feature],
        })
    ranks = {}
    for target, key in (("early_built", "early_pp"), ("late_conv", "late_pp")):
        ranked = sorted(coefficients, key=lambda item: (-item[key], item["champion_role"]))
        ranks[target] = {"top5": ranked[:5], "bottom5": list(reversed(ranked[-5:]))}
    return {"games_used": len(rows), "coefficients": coefficients, **ranks}


def _balance_rows(rows: list[dict[str, Any]]) -> tuple[dict[str, list[dict[str, Any]]], dict[str, int]]:
    by_year: dict[str, list[dict[str, Any]]] = defaultdict(list)
    dropped_short: Counter[str] = Counter()
    for row in rows:
        year = row["year"]
        duration = row.get("duration_seconds")
        if duration is None:
            continue
        if duration < CHECKPOINT_SECONDS:
            dropped_short[year] += 1
            continue
        if duration > MAX_DURATION_SECONDS:
            continue
        blue = next((team for team in row["teams"] if team["side"] == "Blue"), None)
        red = next((team for team in row["teams"] if team["side"] == "Red"), None)
        gold = _gold_at(row, CHECKPOINT_SECONDS)
        if not blue or not red or not gold or not row.get("roles_by_team"):
            continue
        drake_counts = Counter(team for second, team in row.get("drakes", []) if second <= CHECKPOINT_SECONDS)
        tower_counts = Counter(team for second, team in row.get("towers", []) if second <= CHECKPOINT_SECONDS)
        features = {
            "gold_diff": gold[blue["id"]] - gold[red["id"]],
            "drake_diff": drake_counts[blue["id"]] - drake_counts[red["id"]],
            "turret_diff": tower_counts[blue["id"]] - tower_counts[red["id"]],
        }
        draft_teams = []
        for team in (blue, red):
            picks = row["roles_by_team"].get(team["id"], [])
            if len(picks) != 5:
                draft_teams = []
                break
            draft_teams.append({"side": team["side"], "picks": picks})
        if len(draft_teams) != 2:
            continue
        blue_win = int(row["winner_team_id"] == blue["id"])
        result = {"key": row["key"], "year": year, "features": features, "blue_win": blue_win,
                  "draft_teams": draft_teams}
        result["x"], result["present"] = _signed_features(result)
        by_year[year].append(result)
    return by_year, dict(dropped_short)


def _build_output(rows: list[dict[str, Any]], draft_records: list[dict[str, Any]]) -> dict[str, Any]:
    rows, role_missing = _join_draft_roles(rows, draft_records)
    fight_slices: dict[str, Any] = {}
    for name, selected in (("all", rows), ("y2026", [row for row in rows if row["year"] == "2026"])):
        league, teams = _fight_aggregate(selected)
        fight_slices[name] = {"league_average": league, "teams": teams}

    year_rows, dropped_short = _balance_rows(rows)
    logistic_metrics, probabilities = _logistic_diagnostics(year_rows)
    balanced_games = []
    for year, games in year_rows.items():
        for game in games:
            probability = probabilities.get(year, {}).get(game["key"])
            if probability is None:
                continue
            early, late = decompose_target(game["blue_win"], probability)
            balanced_games.append({**game, "p_state": probability, "early_built": early, "late_conv": late})
    ridge_rows = []
    for game in balanced_games:
        ridge_rows.append({"key": game["key"], "year": game["year"], "x": game["x"], "present": game["present"],
                           "early_built": game["early_built"], "late_conv": game["late_conv"]})
    alpha, cv_score = _choose_ridge_alpha(ridge_rows)
    balance_slices = {}
    for name, selected in (("all", ridge_rows), ("y2026", [row for row in ridge_rows if row["year"] == "2026"])):
        balance_slices[name] = _ridge_slice(selected, alpha)

    result = {
        "meta": {
            "schema_version": 1,
            "checkpoint_seconds": CHECKPOINT_SECONDS,
            "features_at_15m": list(FEATURES),
            "feature_availability": {"xp_diff": False, "gold_diff": True, "drake_diff": True,
                                     "turret_diff": True, "baron_active": False},
            "feature_notes": {
                "gold_diff": "team netWorth from latest valid state at or before 15:00",
                "drake_diff": "elemental drake player-completed events through 15:00",
                "turret_diff": "player-completed destroyTower events through 15:00",
                "xp_diff": "Not present in the inspected team/player snapshot schema; excluded.",
                "baron_active": "No reliable active-buff snapshot field; excluded.",
            },
            "short_game_drop_counts": {year: dropped_short.get(year, 0) for year in ("2025", "2026")},
            "missing_draft_role_games": role_missing,
            "draft_cache_games": len(draft_records),
            "logistic": logistic_metrics,
            "logistic_model": {"features": list(FEATURES), "standardized": True,
                               "l2": LOGISTIC_L2, "metrics": "5-fold out-of-fold probabilities"},
            "ridge": {
                "alpha": alpha,
                "cv_score_mse": cv_score,
                "cv_method": "Deterministic 5-fold CV on all-slice games; mean squared error across early_built and late_conv.",
                "alpha_grid": list(RIDGE_ALPHA_GRID),
                "games_used": len(ridge_rows),
                "design": "Blue champ|role slot=+1; Red champ|role slot=-1; no intercept.",
                "all_slice_p_state": "Each game's target uses the full-fit logistic model for that game's own year; 2025 and 2026 residuals are then pooled for the all-slice Ridge fit.",
            },
            "fight_tendency": {
                "fight_window_seconds": FIGHT_WINDOW_SECONDS,
                "fight_window_semantics": "15-second rolling/chained kill windows; a cluster counts once per team.",
                "gold_threshold": 1_000,
                "exposure_floor_minutes": EXPOSURE_FLOOR_MINUTES,
                "exposure_method": "Carry the last valid paired team netWorth snapshot until the next observed state; split intervals at 15:00.",
            },
            "source_games": len(rows),
            "draft_cache_source_games": len(draft_records),
            "draft_join_missing_games": role_missing,
        },
        "all": {
            "fight_tendency": fight_slices["all"],
            "live_team_balance": {"logistic_by_year": logistic_metrics, **balance_slices["all"]},
        },
        "y2026": {
            "fight_tendency": fight_slices["y2026"],
            "live_team_balance": {"logistic_by_year": logistic_metrics, **balance_slices["y2026"]},
        },
    }
    return _refresh_cached_tags(result)


def build_team_profiles(data_dir: Path = DATA_DIR, output_path: Path = OUTPUT_PATH,
                        cache_path: Path = CACHE_PATH, workers: int = 4) -> dict[str, Any]:
    if workers < 1:
        raise ValueError("workers must be at least one")
    started = time.monotonic()
    series_rows, valid_sessions, games = _load_games(data_dir)
    rosters = _load_rosters(data_dir, games)
    draft_path = Path(__file__).resolve().parent / ".cache" / "slice3_drafts.pkl"
    draft_records, draft_fingerprint = _draft_cache(draft_path)
    fingerprint = _source_fingerprint(data_dir, series_rows, games, draft_fingerprint)
    rows = _load_extracted_cache(fingerprint, cache_path)
    cache_hit = rows is not None
    if cache_hit and output_path.is_file():
        try:
            cached_output = json.loads(output_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            cached_output = None
        metadata = cached_output.get("meta") if isinstance(cached_output, dict) else None
        if isinstance(metadata, dict) and metadata.get("source_fingerprint") == fingerprint:
            result = _refresh_cached_tags(cached_output)
            payload = (orjson.dumps(result, option=orjson.OPT_INDENT_2).decode("utf-8")
                       if orjson is not None else json.dumps(result, ensure_ascii=False, indent=2))
            output_path.write_text(payload + "\n", encoding="utf-8")
            _print_summary(result, len(rows), True, time.monotonic() - started, cache_path)
            return result
    if rows is None:
        tasks = []
        for series_id in sorted({game.series_id for game in games.values()}):
            series_row = series_rows.get(series_id)
            if not series_row or not series_row.get("file"):
                raise ValueError(f"Missing feed index entry for completed series {series_id}")
            series_games = {key: game for key, game in games.items() if key[0] == series_id}
            series_rosters = {key: roster for key, roster in rosters.items() if key[0] == series_id}
            feed = data_dir / str(series_row["file"])
            tasks.append((series_id, str(feed), valid_sessions.get(series_id, set()), series_games, series_rosters))
        rows = []
        with ProcessPoolExecutor(max_workers=workers) as executor:
            futures = [executor.submit(_scan_one_series, task) for task in tasks]
            for future in as_completed(futures):
                rows.extend(future.result())
        rows.sort(key=lambda row: row["key"])
        rows = [row for row in rows if row.get("duration_seconds") is not None
                and row["duration_seconds"] <= MAX_DURATION_SECONDS]
        _write_extracted_cache(fingerprint, rows, cache_path)
    result = _build_output(rows, draft_records)
    result["meta"]["source_fingerprint"] = fingerprint
    output_path.parent.mkdir(parents=True, exist_ok=True)
    payload = (orjson.dumps(result, option=orjson.OPT_INDENT_2).decode("utf-8")
               if orjson is not None else json.dumps(result, ensure_ascii=False, indent=2))
    output_path.write_text(payload + "\n", encoding="utf-8")
    elapsed = time.monotonic() - started
    _print_summary(result, len(rows), cache_hit, elapsed, cache_path)
    return result


def _print_summary(result: dict[str, Any], game_count: int, cache_hit: bool,
                   elapsed: float, cache_path: Path) -> None:
    print(f"team_profiles: {game_count} games; {'cache hit' if cache_hit else 'cold scan'} {elapsed:.2f}s; cache={cache_path}")
    print("15m: features=gold_diff,drake_diff,turret_diff; xp_diff=no; short drops="
          f"2025:{result['meta']['short_game_drop_counts']['2025']} 2026:{result['meta']['short_game_drop_counts']['2026']}")
    for year, metrics in result["meta"]["logistic"].items():
        print(f"logistic {year}: AUROC={metrics['auroc']:.3f} Brier={metrics['brier']:.4f} games={metrics['games_used']}")
    print(f"Ridge alpha={result['meta']['ridge']['alpha']:g} CV-MSE={result['meta']['ridge']['cv_score_mse']:.6f}; games={result['meta']['ridge']['games_used']}")
    for label, key in (("All", "all"), ("2026", "y2026")):
        fight = result[key]["fight_tendency"]
        rates = fight["league_average"]
        rate = lambda bucket: (f"{rates[bucket]['rate_per_10m']:.3f}"
                               if rates[bucket]["rate_per_10m"] is not None else "n/a")
        print(f"Fight {label}: pre15={rate('pre15')} post15={rate('post15')} "
              f"behind={rate('behind')} ({rates['behind']['teams_below_floor']} teams <20m) "
              f"ahead={rate('ahead')} ({rates['ahead']['teams_below_floor']} teams <20m)")
        slice_name = "all" if key == "all" else "y2026"
        state_shares = result["meta"]["fight_tendency"]["league_average_state_kill_share_pct"].get(slice_name, {})
        pct = lambda value: f"{value:.2f}%" if value is not None else "n/a"
        print(f"League kill share {label}: behind={pct(state_shares.get('behind'))} ahead={pct(state_shares.get('ahead'))}")
        for axis in ("early_late", "when_behind", "when_ahead"):
            counts = Counter(profile.get("tags", {}).get(axis) or "—" for profile in fight["teams"].values())
            summary = ", ".join(f"{tag}={count}" for tag, count in sorted(counts.items()))
            print(f"Tags {label} {axis}: {summary}")
    for team_name in ("100 Thieves", "Cloud9 Kia", "Dignitas"):
        matches = [(profile["name"], profile) for profile in result["all"]["fight_tendency"]["teams"].values()
                   if profile["name"].casefold() == team_name.casefold()]
        if matches:
            profile = matches[0][1]
            buckets = profile["buckets"]
            metric = lambda bucket: (f"{buckets[bucket]['rate_per_10m']:.2f}/10m"
                                     if buckets[bucket]["rate_per_10m"] is not None else "n/a")
            kill_share = lambda bucket: pct(buckets[bucket].get("kill_share_pct"))
            print(f"Team all {team_name} ({profile['games']}g): pre15={metric('pre15')} post15={metric('post15')} "
                  f"behind={metric('behind')} ks={kill_share('behind')} ahead={metric('ahead')} "
                  f"ks={kill_share('ahead')} tags={profile['tags']}")
    for slice_name in ("all", "y2026"):
        coefficients = result[slice_name]["live_team_balance"]["coefficients"]
        for target, label in (("early_built", "early"), ("late_conv", "late")):
            ranked = sorted(coefficients, key=lambda item: (-item[f"{label}_pp"], item["champion_role"]))
            top = ", ".join(f"{item['champion_role']} {item[f'{label}_pp']:+.2f}pp/{item['games']}g" for item in ranked[:5])
            bottom = ", ".join(f"{item['champion_role']} {item[f'{label}_pp']:+.2f}pp/{item['games']}g" for item in reversed(ranked[-5:]))
            print(f"Weights {slice_name} {target}: top {top}; bottom {bottom}")
def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workers", type=int, default=4)
    args = parser.parse_args(argv)
    build_team_profiles(workers=args.workers)


if __name__ == "__main__":
    main()