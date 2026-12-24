import json
from itertools import permutations
from pathlib import Path

import pytest
import zstandard

from etl.build_slice1 import CompletedGame

from etl.build_slice2 import (
    ROLES,
    InferredPlayer,
    _scan_feeds,
    _orientation,
    _player_role_scores,
    _role_confidence_flag,
    build_slot_matrix,
    build_team_matchup_record,
    early_sampling_window,
    position_weight_for_date,
    solve_assignment,
)


def test_exact_solver_matches_brute_force_and_assigns_each_role_once():
    score_matrix = [
        [8.2, 1.1, 0.4, 0.2, 0.0],
        [0.1, 7.5, 0.3, 0.2, 0.0],
        [0.2, 0.1, 9.0, 0.4, 0.0],
        [0.3, 0.0, 0.2, 8.7, 0.4],
        [0.0, 0.3, 0.1, 0.2, 7.8],
    ]
    assignments = [
        (sum(score_matrix[player][role] for player, role in enumerate(order)), order)
        for order in permutations(range(5))
    ]
    expected_score = max(score for score, _ in assignments)

    roles, best_score, margin = solve_assignment(score_matrix)

    assert len(roles) == 5
    assert set(roles) == set(ROLES)
    assert best_score == expected_score
    assert margin >= 0
    assert margin == best_score - sorted((score for score, _ in assignments), reverse=True)[1]


def test_soft_champion_prior_yields_to_dominant_jungle_and_vision_signals():
    players = [
        InferredPlayer("1", "a", "A", ["TOP"], jungle_z=3.0),
        InferredPlayer("2", "b", "B", ["JGL"], vision_z=3.0),
        InferredPlayer("3", "c", "C", ["MID"]),
        InferredPlayer("4", "d", "D", ["BOT"]),
        InferredPlayer("5", "e", "E", ["TOP"]),
    ]

    assignments, _score, margin = solve_assignment([_player_role_scores(player) for player in players])

    assert assignments == ("JGL", "SUP", "MID", "BOT", "TOP")
    assert margin >= 0


@pytest.mark.parametrize("champion", ["Miss Fortune", "Ashe", "Jinx"])
def test_extreme_non_top_prior_penalizes_top_and_flags_override(champion):
    player = InferredPlayer("1", champion.casefold(), champion, ["BOT"])

    scores = _player_role_scores(player)

    assert scores[ROLES.index("TOP")] == -5.0
    assert _role_confidence_flag(player, "TOP") == "warning: hard lane prior overridden"
    assert _role_confidence_flag(player, "BOT") is None


def test_spawn_relative_windows_and_pre_patch_position_relaxation():
    assert early_sampling_window("2025") == (125, 365)
    assert early_sampling_window("2026") == (90, 330)
    assert position_weight_for_date("2025-03-04") == 0.25
    assert position_weight_for_date("2025-03-05") == 1.0
    assert position_weight_for_date("2026-01-08") == 1.0


def test_lane_orientation_uses_both_teams_role_anchors_and_era_fallback():
    standard_map = [
        InferredPlayer("top", "a", "A", ["TOP"], position=(12_000, 2_000)),
        InferredPlayer("bot", "b", "B", ["BOT"], position=(2_000, 12_000)),
    ]
    shifted_map = [
        InferredPlayer("top", "a", "A", ["TOP"], position=(2_000, 12_000)),
        InferredPlayer("bot", "b", "B", ["BOT"], position=(12_000, 2_000)),
    ]

    assert _orientation(standard_map, fallback=-1.0) == 1.0
    assert _orientation(shifted_map, fallback=1.0) == -1.0
    assert _orientation([], fallback=-1.0) == -1.0


def test_game_duration_uses_final_valid_clock_instead_of_isolated_spike(tmp_path):
    (tmp_path / "meta").mkdir()
    (tmp_path / "meta" / "characters.csv").write_text(
        "character_id,name,title\n", encoding="utf-8"
    )
    (tmp_path / "feeds").mkdir()
    game_key = ("series", 1, "game")
    game = CompletedGame(
        series_id="series", session=1, game_id="game", game_number=1, year="2026",
        team1_id="blue", team1_name="Blue", team1_side="Blue",
        team2_id="red", team2_name="Red", team2_side="Red", winner_team_id="blue",
    )
    events = []
    for sequence, seconds, event_type, backwards in (
        (1, 2_053, "game-snapshot", False),
        (2, 85_321, "player-lost-statusEffect", False),
        (3, 90_000, "backwards-snapshot", True),
        (4, 2_053, "series-ended-game", False),
    ):
        event = {
            "type": event_type,
            "seriesState": {
                "games": [{
                    "id": "game",
                    "clock": {"currentSeconds": seconds, "ticksBackwards": backwards},
                    "teams": [{"players": [{"id": "player", "unitKills": []}]}],
                }]
            },
        }
        events.append(json.dumps({"sequenceNumber": sequence, "events": [event]}))
    payload = ("\n".join(events) + "\n").encode("utf-8")
    compressed = zstandard.ZstdCompressor().compress(payload)
    (tmp_path / "feeds" / "sample.zst").write_bytes(compressed)

    _session_data, _telemetry, durations = _scan_feeds(
        tmp_path,
        {"series": {"file": "feeds/sample.zst"}},
        {"series": {1}},
        {game_key: game},
        {game_key: "2026-03-01"},
        {game_key: {"player": {"player_id": "player", "team_id": "blue"}}},
        cache_dir=tmp_path / "cache",
    )

    assert durations[game_key] == 2_053


def _sample_team_game(year: str, side: str, starting_order: int, game_number: int):
    return {
        "year": year,
        "side": side,
        "game_number": game_number,
        "picks": [
            {"order": starting_order + offset, "role": ROLES[offset]}
            for offset in range(5)
        ],
    }


def test_team_matchup_record_conserves_side_wins_and_games_across_year_slices():
    games = [
        CompletedGame("s1", 1, "g1", 1, "2025", "team-a", "A", "Blue",
                      "team-b", "B", "Red", "team-a"),
        CompletedGame("s2", 1, "g2", 1, "2025", "team-b", "B", "Blue",
                      "team-a", "A", "Red", "team-b"),
        CompletedGame("s3", 1, "g3", 1, "2026", "team-a", "A", "Blue",
                      "team-b", "B", "Red", "team-b"),
    ]

    for year in (None, "2026"):
        record = build_team_matchup_record("team-a", games, year)
        assert record["sides"]["Blue"]["wins"] + record["sides"]["Red"]["wins"] == record["overall"]["wins"]
        assert record["sides"]["Blue"]["games"] + record["sides"]["Red"]["games"] == record["overall"]["games"]
    all_record = build_team_matchup_record("team-a", games)
    assert all_record["overall"] == {"games": 3, "wins": 1}
    assert all_record["sides"]["Blue"] == {"games": 2, "wins": 1}
    assert all_record["sides"]["Red"] == {"games": 1, "wins": 0}
    assert build_team_matchup_record("team-a", games, "2026")["overall"] == {"games": 1, "wins": 0}


@pytest.mark.parametrize("year", [None, "2026"])
def test_draft_slot_matrix_conserves_side_games_and_pick_counts(year):
    games = [
        _sample_team_game("2025", "Blue", 1, 1),
        _sample_team_game("2025", "Red", 2, 2),
        _sample_team_game("2026", "Blue", 1, 3),
        _sample_team_game("2026", "Red", 2, 5),
    ]
    matrix = build_slot_matrix(games, year)
    selected = [game for game in games if year is None or game["year"] == year]
    blue_games = sum(game["side"] == "Blue" for game in selected)
    red_games = sum(game["side"] == "Red" for game in selected)
    team_games = len(selected)

    assert matrix["blue_games"] == blue_games
    assert matrix["red_games"] == red_games
    assert blue_games + red_games == team_games
    for slot in range(1, 6):
        blue_slot = f"B{slot}"
        red_slot = f"R{slot}"
        assert sum(matrix["slots"][blue_slot].values()) == blue_games
        assert sum(matrix["slots"][red_slot].values()) == red_games
        assert matrix["slot_games"][blue_slot] == blue_games
        assert matrix["slot_games"][red_slot] == red_games
    assert sum(matrix["pick_order_games"].values()) == team_games * 5
    for order, counts in matrix["pick_order"].items():
        assert sum(counts.values()) == matrix["pick_order_games"][order]
    for role in ROLES:
        assert matrix["early_hold"]["Blue"][role] + matrix["late_hold"]["Blue"][role] == blue_games
        assert matrix["early_hold"]["Red"][role] + matrix["late_hold"]["Red"][role] == red_games

    buckets = matrix["game_number_buckets"]
    assert buckets["g1_2"]["blue_games"] + buckets["g3_plus"]["blue_games"] == blue_games
    assert buckets["g1_2"]["red_games"] + buckets["g3_plus"]["red_games"] == red_games
    for side_code, side, side_games in (("B", "Blue", blue_games), ("R", "Red", red_games)):
        assert buckets["all_games"][f"{side.lower()}_games"] == side_games
        for role in ROLES:
            assert buckets["all_games"]["early_hold"][side][role] == matrix["early_hold"][side][role]
            assert buckets["all_games"]["late_hold"][side][role] == matrix["late_hold"][side][role]
            assert (
                buckets["g1_2"]["early_hold"][side][role]
                + buckets["g3_plus"]["early_hold"][side][role]
                == matrix["early_hold"][side][role]
            )
            assert (
                buckets["g1_2"]["late_hold"][side][role]
                + buckets["g3_plus"]["late_hold"][side][role]
                == matrix["late_hold"][side][role]
            )
            for slot in range(1, 6):
                slot_key = f"{side_code}{slot}"
                assert (
                    buckets["all_games"]["slots"][slot_key][role]
                    == matrix["slots"][slot_key][role]
                )
                assert (
                    buckets["g1_2"]["slots"][slot_key][role]
                    + buckets["g3_plus"]["slots"][slot_key][role]
                    == matrix["slots"][slot_key][role]
                )
                assert sum(buckets["all_games"]["slots"][slot_key].values()) == side_games


def test_generated_slice2_aggregates_conserve_champions_and_team_matrices():
    data_dir = Path(__file__).resolve().parents[1] / "web" / "public" / "data"
    meta_path = data_dir / "meta_summary.json"
    if not meta_path.is_file():
        pytest.skip("Run `python3 etl/build_slice2.py` to generate local Slice 2 aggregates")

    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    champions = json.loads((data_dir / "champions.json").read_text(encoding="utf-8"))
    teams = json.loads((data_dir / "teams.json").read_text(encoding="utf-8"))
    summary = meta["slice2"]

    assert summary["teamGames"] == meta["games"] * 2
    assert summary["teamGamesByYear"]["2025"] + summary["teamGamesByYear"]["2026"] == summary["teamGames"]
    assert summary["deltaConfidence"]["min"] >= 0
    for champion in champions:
        for slice_name, expected_games in (
            ("all", champion["totalPicks"]),
            ("y2026", champion["picksByYear"]["2026"]),
        ):
            splits = champion["roleSplits"][slice_name]
            assert sum(splits[role]["games"] for role in ROLES) == expected_games
            expected_share = 1.0 if expected_games else 0.0
            assert sum(splits[role]["role_share"] for role in ROLES) == pytest.approx(expected_share)
    for team in teams:
        for slice_name, expected_games in (
            ("all", team["gamesPlayed"]),
            ("y2026", team["gamesPlayedByYear"]["2026"]),
        ):
            record = team["matchupRecord"][slice_name]
            assert record["sides"]["Blue"]["wins"] + record["sides"]["Red"]["wins"] == record["overall"]["wins"]
            assert record["sides"]["Blue"]["games"] + record["sides"]["Red"]["games"] == record["overall"]["games"]
            assert record["overall"]["games"] == expected_games
            matrix = team["draftSlotRoleMatrix"][slice_name]
            assert matrix["blue_games"] + matrix["red_games"] == expected_games
            for slot in range(1, 6):
                assert sum(matrix["slots"][f"B{slot}"].values()) == matrix["blue_games"]
                assert sum(matrix["slots"][f"R{slot}"].values()) == matrix["red_games"]
            for side in ("Blue", "Red"):
                side_games = matrix[f"{side.lower()}_games"]
                buckets = matrix["game_number_buckets"]
                assert (
                    buckets["g1_2"][f"{side.lower()}_games"]
                    + buckets["g3_plus"][f"{side.lower()}_games"]
                    == side_games
                )
                for role in ROLES:
                    assert matrix["early_hold"][side][role] + matrix["late_hold"][side][role] == side_games
                    for field in ("early_hold", "late_hold"):
                        assert (
                            matrix["game_number_buckets"]["g1_2"][field][side][role]
                            + matrix["game_number_buckets"]["g3_plus"][field][side][role]
                            == matrix[field][side][role]
                        )
                    for slot in range(1, 6):
                        slot_key = f"{'B' if side == 'Blue' else 'R'}{slot}"
                        assert (
                            matrix["game_number_buckets"]["all_games"]["slots"][slot_key][role]
                            == matrix["slots"][slot_key][role]
                        )
                        assert (
                            matrix["game_number_buckets"]["g1_2"]["slots"][slot_key][role]
                            + matrix["game_number_buckets"]["g3_plus"]["slots"][slot_key][role]
                            == matrix["slots"][slot_key][role]
                        )
            assert sum(matrix["pick_order_games"].values()) == expected_games * 5
            for role_map in team["rolePools"][slice_name].values():
                for stats in role_map.values():
                    assert stats["blue_games"] + stats["red_games"] == stats["games"]