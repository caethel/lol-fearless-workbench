"""Build small Slice 1 aggregates from the local GRID starter repository."""

from __future__ import annotations

import csv
import io
import json
import math
import os
import re
import statistics
import unicodedata
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import zstandard

try:
    import orjson
except ImportError:
    orjson = None


PROJECT_ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = Path(os.environ.get("STL_DATA_DIR", "../stl-hackathon-2026-grid-starter"))
OUTPUT_DIR = PROJECT_ROOT / "web" / "public" / "data"
ROLE_FILE = PROJECT_ROOT / "data" / "champion_roles.json"
ROLE_TAGS = {"TOP", "JGL", "MID", "BOT", "SUP"}
YEARS = ("2025", "2026")
MAX_DURATION_SECONDS = 90 * 60


class SliceDataError(ValueError):
    """Raised when source data cannot produce internally consistent aggregates."""


@dataclass
class CompletedGame:
    series_id: str
    session: int
    game_id: str
    game_number: int
    year: str
    team1_id: str
    team1_name: str
    team1_side: str
    team2_id: str
    team2_name: str
    team2_side: str
    winner_team_id: str

    @property
    def key(self) -> tuple[str, int, str]:
        return self.series_id, self.session, self.game_id


@dataclass
class DraftEntry:
    event_id: str
    game_key: tuple[str, int, str]
    team_id: str
    action: str
    champion_id: str
    champion_key: str
    champion_name: str
    active: bool = True


@dataclass
class SessionData:
    format: str | None = None
    drafts: dict[tuple[str, int, str], list[DraftEntry]] = field(
        default_factory=lambda: defaultdict(list)
    )
    clocks: dict[tuple[str, int, str], float] = field(default_factory=dict)
    rollback_count: int = 0
    unmatched_rollbacks: int = 0


def truth(value: Any) -> bool:
    return str(value or "").strip().lower() in {"true", "1", "yes"}


def normalize_name(value: Any) -> str:
    return re.sub(r"\s+", " ", str(value or "")).strip()


def normalize_key(value: Any) -> str:
    """Return a stable lookup key without spaces, apostrophes, or punctuation."""
    plain = unicodedata.normalize("NFKD", normalize_name(value))
    ascii_name = plain.encode("ascii", "ignore").decode("ascii").lower()
    return re.sub(r"[^a-z0-9]", "", ascii_name)


def normalize_format(value: Any) -> str | None:
    compact = re.sub(r"[^a-z0-9]", "", str(value or "").lower())
    for best_of, words in ((1, ("1", "bo1", "bestof1", "bestofone")),
                           (3, ("3", "bo3", "bestof3", "bestofthree")),
                           (5, ("5", "bo5", "bestof5", "bestoffive"))):
        if compact in words:
            return f"Bo{best_of}"
    return None


def clock_seconds(clock: Any) -> float | None:
    if not isinstance(clock, dict) or truth(clock.get("ticksBackwards")):
        return None
    value = clock.get("currentSeconds")
    if isinstance(value, bool):
        return None
    try:
        seconds = float(value)
    except (TypeError, ValueError):
        return None
    return seconds if math.isfinite(seconds) and seconds >= 0 else None


def read_csv(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def load_json(value: bytes | str) -> Any:
    if orjson is not None:
        return orjson.loads(value)
    return json.loads(value)


def series_format(state: Any) -> str | None:
    if not isinstance(state, dict):
        return None
    for key in ("format", "seriesFormat", "bestOf", "bestOfSeries"):
        value = normalize_format(state.get(key))
        if value:
            return value
    return None


def game_states(state: Any) -> list[dict[str, Any]]:
    if not isinstance(state, dict) or not isinstance(state.get("games"), list):
        return []
    return [game for game in state["games"] if isinstance(game, dict)]


def event_character(event: dict[str, Any], character_names: dict[str, str]) -> tuple[str, str]:
    target = event.get("target")
    target = target if isinstance(target, dict) else {}
    character_id = str(target.get("id") or "")
    target_state = target.get("state")
    target_state = target_state if isinstance(target_state, dict) else {}
    name = normalize_name(target_state.get("name") or character_names.get(character_id))
    if not name:
        raise SliceDataError(f"Draft event {event.get('id')} has no character name")
    return character_id, name


def replay_draft_event(
    event: dict[str, Any],
    series_id: str,
    session_number: int,
    session: SessionData,
    event_index: dict[tuple[str, int, str], DraftEntry],
    game_ids: list[str],
    character_names: dict[str, str],
) -> None:
    event_type = str(event.get("type") or "")
    action_match = re.fullmatch(r"team-(!?)(picked|banned)-character", event_type)
    if not action_match:
        return

    is_rollback, verb = action_match.groups()
    action = "pick" if verb == "picked" else "ban"
    event_id = str(event.get("id") or "")
    game_id = game_ids[-1] if game_ids else ""
    actor = event.get("actor")
    actor = actor if isinstance(actor, dict) else {}
    team_id = str(actor.get("id") or "")
    champion_id, champion_name = event_character(event, character_names)
    champion_key = normalize_key(champion_name)
    if not champion_key:
        raise SliceDataError(f"Draft event {event_id} has an empty normalized champion key")

    if is_rollback:
        session.rollback_count += 1
        reverted_id = str(event.get("revertedEventId") or "")
        reverted = event_index.get((series_id, session_number, reverted_id)) if reverted_id else None
        if reverted is None:
            for candidate_game_id in reversed(game_ids):
                entries = session.drafts.get((series_id, session_number, candidate_game_id), [])
                reverted = next((entry for entry in reversed(entries)
                                 if entry.active and entry.team_id == team_id
                                 and entry.action == action
                                 and entry.champion_id == champion_id), None)
                if reverted:
                    break
        if reverted is not None:
            reverted.active = False
        else:
            session.unmatched_rollbacks += 1
        return

    if not game_id:
        return
    game_key = series_id, session_number, game_id
    entry = DraftEntry(event_id, game_key, team_id, action, champion_id,
                       champion_key, champion_name)
    session.drafts[game_key].append(entry)
    if event_id:
        event_index[(series_id, session_number, event_id)] = entry


def _session_number(sequence_number: Any, marker: bool, seen: bool,
                    previous_sequence: int | None, current_session: int) -> tuple[int, int | None]:
    try:
        sequence = int(sequence_number)
    except (TypeError, ValueError):
        sequence = -1
    restarted = sequence >= 0 and previous_sequence is not None and sequence <= previous_sequence
    if seen and (restarted or marker):
        current_session += 1
    return current_session, sequence if sequence >= 0 else previous_sequence


def load_roles() -> dict[str, list[str]]:
    if not ROLE_FILE.is_file():
        raise SliceDataError(f"Missing editable role source: {ROLE_FILE}")
    raw = load_json(ROLE_FILE.read_bytes() if orjson is not None else ROLE_FILE.read_text(encoding="utf-8"))
    if not isinstance(raw, dict):
        raise SliceDataError("champion_roles.json must be a display-name to role-list object")
    roles: dict[str, list[str]] = {}
    for display_name, tags in raw.items():
        key = normalize_key(display_name)
        if not key or key in roles:
            raise SliceDataError(f"Duplicate or invalid champion role key: {display_name}")
        if not isinstance(tags, list) or any(tag not in ROLE_TAGS for tag in tags):
            raise SliceDataError(f"Invalid role tags for {display_name}: {tags!r}")
        roles[key] = sorted(set(tags), key=lambda tag: ("TOP", "JGL", "MID", "BOT", "SUP").index(tag))
    return roles


def build_slice1(data_dir: Path = DATA_DIR, output_dir: Path = OUTPUT_DIR,
                 write: bool = True) -> dict[str, Any]:
    series_rows = {str(row.get("series_id") or ""): row
                   for row in read_csv(data_dir / "lol" / "series.csv")}
    game_rows = read_csv(data_dir / "meta" / "games.csv")
    team_rows = read_csv(data_dir / "meta" / "teams.csv")
    character_rows = read_csv(data_dir / "meta" / "characters.csv")

    valid_sessions: dict[str, set[int]] = defaultdict(set)
    completed_games: dict[tuple[str, int, str], CompletedGame] = {}
    for row in game_rows:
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
        if year not in YEARS:
            continue
        try:
            game_number = int(row.get("game_number") or 0)
        except ValueError:
            game_number = 0
        if not 1 <= game_number <= 5:
            raise SliceDataError(
                f"Invalid game_number {row.get('game_number')!r} for {series_id}/{row.get('game_id')}"
            )
        completed = CompletedGame(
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
        completed_games[completed.key] = completed

    if not completed_games:
        raise SliceDataError("No valid completed LoL games found in the selected data directory")

    character_names = {str(row.get("character_id") or ""): normalize_name(row.get("name"))
                       for row in character_rows if row.get("title", "lol").lower() == "lol"}
    session_data: dict[tuple[str, int], SessionData] = defaultdict(SessionData)
    team_names = {str(row.get("team_id") or ""): normalize_name(row.get("name"))
                  for row in team_rows if row.get("title", "lol").lower() == "lol"}

    event_index: dict[tuple[str, int, str], DraftEntry] = {}
    relevant_series = {game.series_id for game in completed_games.values()}
    for series_id in sorted(relevant_series):
        series_row = series_rows.get(series_id)
        if not series_row or not series_row.get("file"):
            raise SliceDataError(f"No feed index entry for completed series {series_id}")
        feed_path = data_dir / str(series_row["file"])
        if not feed_path.is_file():
            raise SliceDataError(f"Missing GRID feed for completed series {series_id}: {feed_path}")

        current_session = 1
        previous_sequence: int | None = None
        seen_envelope = False
        with feed_path.open("rb") as compressed:
            reader = zstandard.ZstdDecompressor().stream_reader(
                compressed, read_across_frames=True
            )
            with io.TextIOWrapper(reader, encoding="utf-8") as text:
                for line in text:
                    envelope = load_json(line.encode("utf-8") if orjson is not None else line)
                    events = envelope.get("events", [])
                    marker = any(isinstance(event, dict)
                                 and event.get("type") == "grid-started-feed"
                                 for event in events)
                    current_session, previous_sequence = _session_number(
                        envelope.get("sequenceNumber"), marker, seen_envelope,
                        previous_sequence, current_session
                    )
                    seen_envelope = True
                    if current_session not in valid_sessions.get(series_id, set()):
                        continue
                    session = session_data[(series_id, current_session)]
                    for event in events:
                        if not isinstance(event, dict):
                            continue
                        state = event.get("seriesState")
                        session.format = series_format(state) or session.format
                        states = game_states(state)
                        game_ids: list[str] = []
                        for game_state in states:
                            game_id = str(game_state.get("id") or "")
                            if not game_id:
                                continue
                            game_ids.append(game_id)
                            seconds = clock_seconds(game_state.get("clock"))
                            if seconds is not None:
                                session.clocks[(series_id, current_session, game_id)] = seconds
                        replay_draft_event(
                            event, series_id, current_session, session, event_index,
                            game_ids, character_names
                        )

    formats_by_series: dict[str, str] = {}
    games_by_session: dict[tuple[str, int], list[CompletedGame]] = defaultdict(list)
    for game in completed_games.values():
        games_by_session[(game.series_id, game.session)].append(game)
    for (series_id, session_number), games in games_by_session.items():
        session = session_data.get((series_id, session_number))
        game_format = session.format if session else None
        if game_format is None:
            raise SliceDataError(f"Could not determine series format for {series_id} session {session_number}")
        previous = formats_by_series.setdefault(series_id, game_format)
        if previous != game_format:
            raise SliceDataError(f"Conflicting formats for series {series_id}: {previous} / {game_format}")

    role_lookup = load_roles()
    champion_stats: dict[str, dict[str, Any]] = {}
    team_stats: dict[str, dict[str, Any]] = {}
    series_formats: dict[str, str] = {}
    series_years: dict[str, str] = {}
    series_game_counts: Counter[str] = Counter()
    game_format_counts: Counter[str] = Counter()
    games_by_year: Counter[str] = Counter()
    blue_wins = red_wins = 0
    duration_values: list[float] = []
    duration_outliers = 0
    duration_missing = 0
    picks_per_game: Counter[str] = Counter()
    total_bans = 0

    for game in sorted(completed_games.values(), key=lambda item: (item.series_id, item.session, item.game_number, item.game_id)):
        session = session_data[(game.series_id, game.session)]
        entries = session.drafts.get(game.key, [])
        picks = [entry for entry in entries if entry.active and entry.action == "pick"]
        bans = [entry for entry in entries if entry.active and entry.action == "ban"]
        picks_per_game[str(len(picks))] += 1
        if len(picks) != 10:
            raise SliceDataError(
                f"Expected 10 final picks for {game.series_id}/{game.game_id}; found {len(picks)}"
            )
        total_bans += len(bans)
        game_format = formats_by_series[game.series_id]
        series_formats[game.series_id] = game_format
        series_years.setdefault(game.series_id, game.year)
        series_game_counts[game.series_id] += 1
        game_format_counts[game_format] += 1
        games_by_year[game.year] += 1

        winner_side = ""
        if game.winner_team_id == game.team1_id:
            winner_side = game.team1_side
        elif game.winner_team_id == game.team2_id:
            winner_side = game.team2_side
        if winner_side == "Blue":
            blue_wins += 1
        elif winner_side == "Red":
            red_wins += 1

        for team_id, team_name, side in (
            (game.team1_id, game.team1_name, game.team1_side),
            (game.team2_id, game.team2_name, game.team2_side),
        ):
            if not team_id:
                continue
            stats = team_stats.setdefault(team_id, {
                "id": team_id,
                "name": team_names.get(team_id) or team_name,
                "gamesPlayedByYear": {year: 0 for year in YEARS},
                "winsBySide": {"Blue": 0, "Red": 0},
                "topPicks": Counter(),
            })
            stats["gamesPlayedByYear"][game.year] += 1
            if game.winner_team_id == team_id and side in {"Blue", "Red"}:
                stats["winsBySide"][side] += 1

        for entry in picks:
            if entry.team_id not in {game.team1_id, game.team2_id}:
                raise SliceDataError(f"Pick team {entry.team_id} not in game {game.game_id}")
            champion = champion_stats.setdefault(entry.champion_key, {
                "key": entry.champion_key,
                "id": entry.champion_id,
                "name": entry.champion_name,
                "allowedRoles": role_lookup.get(entry.champion_key, []),
                "totalPicks": 0,
                "totalBans": 0,
                "picksByYear": {year: 0 for year in YEARS},
                "pickWins": 0,
            })
            if champion["name"] != entry.champion_name:
                raise SliceDataError(f"Normalized champion key collision: {entry.champion_key}")
            champion["totalPicks"] += 1
            champion["picksByYear"][game.year] += 1
            champion["pickWins"] += int(entry.team_id == game.winner_team_id)
            team_stats[entry.team_id]["topPicks"][entry.champion_key] += 1

        for entry in bans:
            champion = champion_stats.setdefault(entry.champion_key, {
                "key": entry.champion_key,
                "id": entry.champion_id,
                "name": entry.champion_name,
                "allowedRoles": role_lookup.get(entry.champion_key, []),
                "totalPicks": 0,
                "totalBans": 0,
                "picksByYear": {year: 0 for year in YEARS},
                "pickWins": 0,
            })
            if champion["name"] != entry.champion_name:
                raise SliceDataError(f"Normalized champion key collision: {entry.champion_key}")
            champion["totalBans"] += 1

        seconds = session.clocks.get(game.key)
        if seconds is None:
            duration_missing += 1
        elif seconds > MAX_DURATION_SECONDS:
            duration_outliers += 1
        else:
            duration_values.append(seconds)

    expected_champions = set(champion_stats)
    missing_roles = sorted(key for key in expected_champions if key not in role_lookup)
    if missing_roles:
        raise SliceDataError(
            "champion_roles.json is missing picked/banned champion entries: "
            + ", ".join(missing_roles)
        )
    for champion in champion_stats.values():
        picks = champion["totalPicks"]
        champion["pickWinrate"] = champion["pickWins"] / picks if picks else None
        champion["pickWinCounts"] = {"wins": champion["pickWins"], "picks": picks}
        del champion["pickWins"]

    teams_output = []
    for team_id, stats in team_stats.items():
        top_picks = stats.pop("topPicks")
        stats["topPickedChampions"] = [
            {"key": key, "name": champion_stats[key]["name"], "picks": count}
            for key, count in sorted(top_picks.items(), key=lambda item: (-item[1], item[0]))[:10]
        ]
        stats["gamesPlayed"] = sum(stats["gamesPlayedByYear"].values())
        teams_output.append(stats)
    teams_output.sort(key=lambda team: (team["name"].casefold(), team["id"]))

    series_by_format: Counter[str] = Counter(series_formats.values())
    series_by_year: Counter[str] = Counter(series_years.values())
    wins_total = blue_wins + red_wins
    meta = {
        "validSeries": len(series_formats),
        "validSessions": len(games_by_session),
        "games": len(completed_games),
        "seriesByFormat": {format_name: series_by_format[format_name]
                            for format_name in ("Bo1", "Bo3", "Bo5")},
        "gamesByFormat": {format_name: game_format_counts[format_name]
                           for format_name in ("Bo1", "Bo3", "Bo5")},
        "seriesByYear": {year: series_by_year[year] for year in YEARS},
        "gamesByYear": {year: games_by_year[year] for year in YEARS},
        "blueWins": blue_wins,
        "redWins": red_wins,
        "blueWinrate": blue_wins / wins_total if wins_total else 0,
        "redWinrate": red_wins / wins_total if wins_total else 0,
        "picksPerGame": dict(sorted(picks_per_game.items(), key=lambda item: int(item[0]))),
        "totalBans": total_bans,
        "durationSeconds": {
            "includedGames": len(duration_values),
            "missingGames": duration_missing,
            "outliersOver90Minutes": duration_outliers,
            "min": min(duration_values) if duration_values else None,
            "median": statistics.median(duration_values) if duration_values else None,
            "max": max(duration_values) if duration_values else None,
        },
        "draftRollbacks": sum(data.rollback_count for data in session_data.values()),
        "unmatchedDraftRollbacks": sum(data.unmatched_rollbacks for data in session_data.values()),
    }
    champions_output = sorted(champion_stats.values(), key=lambda champion: champion["key"])
    output = {
        "champions.json": champions_output,
        "teams.json": teams_output,
        "meta_summary.json": meta,
    }
    if write:
        output_dir.mkdir(parents=True, exist_ok=True)
        for filename, contents in output.items():
            if orjson is not None:
                payload = orjson.dumps(contents, option=orjson.OPT_INDENT_2).decode("utf-8") + "\n"
            else:
                payload = json.dumps(contents, ensure_ascii=False, indent=2) + "\n"
            (output_dir / filename).write_text(payload, encoding="utf-8")
    return output


if __name__ == "__main__":
    result = build_slice1()
    summary = result["meta_summary.json"]
    print(
        f"Wrote Slice 1 aggregates: {summary['validSeries']} series, {summary['games']} games; "
        f"picks/game={summary['picksPerGame']}; duration outliers>90m="
        f"{summary['durationSeconds']['outliersOver90Minutes']}"
    )