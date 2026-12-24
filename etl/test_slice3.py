from __future__ import annotations

import math
from collections import Counter

import pytest

import etl.build_slice3 as slice3
from etl.build_slice3 import (
    HYPERPARAMETERS,
    aggregate_slice3,
    ally_synergy,
    downside_score,
    empirical_bayes_delta,
    expected_centered_excess_delta,
    load_verified_duos,
    select_verified_duos,
)


ROLES = ("TOP", "JGL", "MID", "BOT", "SUP")


def _game(index: int, year: str, winner: str, a_side: str) -> dict:
    teams = []
    for team_id, side, prefix in (
        ("A", a_side, "A"),
        ("B", "Red" if a_side == "Blue" else "Blue", "B"),
    ):
        picks = [
            {"key": f"{prefix}{role}", "name": f"{prefix} {role}", "role": role, "order": 0}
            for role in ROLES
        ]
        bans = [
            {"key": f"{prefix} BP1 {n}", "name": f"{prefix} BP1 {n}", "phase": "BP1"}
            for n in range(1, 4)
        ] + [
            {"key": f"{prefix} BP2 {n}", "name": f"{prefix} BP2 {n}", "phase": "BP2"}
            for n in range(1, 3)
        ]
        teams.append({"team_id": team_id, "team_name": f"Team {team_id}", "side": side, "picks": picks, "bans": bans})

    by_id = {team["team_id"]: team for team in teams}
    a, b = by_id["A"], by_id["B"]
    pick_order = [
        (a, "TOP"), (b, "TOP"), (b, "JGL"), (a, "JGL"), (a, "MID"),
        (b, "MID"), (b, "BOT"), (a, "BOT"), (a, "SUP"), (b, "SUP"),
    ]
    return {
        "key": f"series:{index}",
        "year": year,
        "game_number": 1,
        "winner_team_id": winner,
        "teams": teams,
        "pick_order": [
            {"team_id": team["team_id"], "key": f"{team['team_id']}{role}", "name": f"{team['team_id']} {role}"}
            for team, role in pick_order
        ],
    }


def _corpus() -> list[dict]:
    return [
        _game(1, "2025", "A", "Blue"),
        _game(2, "2025", "A", "Red"),
        _game(3, "2026", "B", "Blue"),
        _game(4, "2026", "B", "Red"),
    ]


def test_empirical_bayes_shrinks_one_game_more_than_larger_sample():
    prior = 0.5
    one_game_raw_delta = 1 - prior
    one_game = empirical_bayes_delta(one_game_raw_delta, 1, HYPERPARAMETERS["m"])
    larger_raw_delta = (50 / 75) - prior
    larger_sample = empirical_bayes_delta(50 - 75 * prior, 75, HYPERPARAMETERS["m"])

    assert abs(one_game - one_game_raw_delta) > abs(larger_sample - larger_raw_delta)
    assert 0 < one_game < one_game_raw_delta
    assert 0 < larger_sample < larger_raw_delta


def test_side_adjusted_residuals_center_on_each_side_baseline():
    corpus = _corpus()
    result = aggregate_slice3(corpus)["all"]
    for side in ("Blue", "Red"):
        baseline = result["baselines"][side]
        assert baseline["p_base"] == baseline["wins"] / baseline["games"]
        residual_sum = sum(
            int(game["winner_team_id"] == team["team_id"]) - baseline["p_base"]
            for game in corpus for team in game["teams"] if team["side"] == side
        )
        assert math.isclose(residual_sum, 0.0, abs_tol=1e-12)


def test_downside_is_nonnegative_and_ignores_positive_matchups():
    score = downside_score({"bad": -0.3, "good": 0.8}, {"bad": 0.25, "good": 0.75})
    assert math.isclose(score, math.sqrt(0.25 * 0.3**2))
    assert downside_score({"good": 0.8}, {"good": 1.0}) == 0.0
    assert score >= 0


def test_expected_centering_removes_flat_matchup_penalty_for_weak_champion():
    champion_delta, opponent_delta = -0.05, 0.02
    expected_delta = champion_delta - opponent_delta
    games = 8
    raw_pair_delta = expected_delta
    excess_delta = expected_centered_excess_delta(
        raw_pair_delta * games, games, expected_delta, HYPERPARAMETERS["m_pair"],
    )

    assert math.isclose(excess_delta, 0.0, abs_tol=1e-15)
    assert math.isclose(downside_score({"opponent": excess_delta}, {"opponent": 1.0}), 0.0, abs_tol=1e-15)


def test_positive_expected_centered_surprise_contributes_no_downside():
    excess_delta = expected_centered_excess_delta(0.2 * 4, 4, 0.1, HYPERPARAMETERS["m_pair"])

    assert excess_delta > 0
    assert downside_score({"opponent": excess_delta}, {"opponent": 1.0}) == 0.0


def test_ally_synergy_is_zero_when_residual_is_only_individual_strength():
    delta_a, delta_b, games = 0.12, -0.03, 7
    raw_duo_residual = games * (delta_a + delta_b)
    assert ally_synergy(raw_duo_residual, games, delta_a, delta_b, HYPERPARAMETERS["m_syn"]) == 0.0


def test_verified_duo_whitelist_matches_champions_with_their_roles():
    patch, verified_duos = load_verified_duos()
    assert patch == "26.24"
    assert len(verified_duos["BOT+SUP"]) == 43
    assert len(verified_duos["JGL+MID"]) == 14

    bot_sup = [{
        "champion_a": {"champion_name": "Lucian"},
        "champion_b": {"champion_name": "Nami"},
        "games": 8,
        "wins": 5,
    }]
    reversed_pair = [{
        "champion_a": {"champion_name": "Nami"},
        "champion_b": {"champion_name": "Lucian"},
        "games": 8,
        "wins": 5,
    }]

    assert select_verified_duos(bot_sup, "BOT+SUP", verified_duos) == bot_sup
    assert select_verified_duos(reversed_pair, "BOT+SUP", verified_duos) == []

    reversed_roles = [{
        "champion_a": {"champion_name": "Pantheon"},
        "champion_b": {"champion_name": "Galio"},
        "games": 8,
        "wins": 5,
    }]
    assert select_verified_duos(reversed_roles, "JGL+MID", verified_duos) == reversed_roles


def test_verified_duos_filter_before_top_three_ranking_and_excludes_role_mismatch():
    _, verified_duos = load_verified_duos()
    rows = [
        {"champion_a": {"champion_name": "Lucian"}, "champion_b": {"champion_name": "Nami"}, "games": 8, "wins": 4},
        {"champion_a": {"champion_name": "Jinx"}, "champion_b": {"champion_name": "Lulu"}, "games": 10, "wins": 5},
        {"champion_a": {"champion_name": "Xayah"}, "champion_b": {"champion_name": "Rakan"}, "games": 6, "wins": 4},
        {"champion_a": {"champion_name": "Caitlyn"}, "champion_b": {"champion_name": "Lux"}, "games": 9, "wins": 5},
        {"champion_a": {"champion_name": "Yasuo"}, "champion_b": {"champion_name": "Gragas"}, "games": 100, "wins": 80},
    ]

    selected = select_verified_duos(rows, "BOT+SUP", verified_duos)

    assert [(row["champion_a"]["champion_name"], row["games"]) for row in selected] == [
        ("Jinx", 10), ("Caitlyn", 9), ("Lucian", 8),
    ]


def test_aggregate_emits_verified_duos_for_both_year_slices_only():
    corpus = _corpus()
    for game in corpus:
        team_a = next(team for team in game["teams"] if team["team_id"] == "A")
        jungle = next(pick for pick in team_a["picks"] if pick["role"] == "JGL")
        mid = next(pick for pick in team_a["picks"] if pick["role"] == "MID")
        jungle.update({"key": "JarvanIV", "name": "Jarvan IV"})
        mid.update({"key": "Orianna", "name": "Orianna"})
        for pick in game["pick_order"]:
            if pick["team_id"] == "A" and pick["key"] == "AJGL":
                pick.update({"key": "JarvanIV", "name": "Jarvan IV"})
            elif pick["team_id"] == "A" and pick["key"] == "AMID":
                pick.update({"key": "Orianna", "name": "Orianna"})

    result = aggregate_slice3(corpus)

    assert result["meta"]["verified_duos_patch"] == "26.24"
    for year_slice, games in ((result["all"], 4), (result["y2026"], 2)):
        duos = year_slice["teams"]["A"]["verified_duos"]["JGL+MID"]
        assert len(duos) == 1
        assert duos[0]["champion_a"]["champion_name"] == "Jarvan IV"
        assert duos[0]["champion_b"]["champion_name"] == "Orianna"
        assert duos[0]["games"] == games


def test_pair_stats_are_uncapped_unique_and_include_team_capped_pairs():
    corpus = []
    for index in range(12):
        game = _game(index, "2025", "B", "Blue" if index % 2 == 0 else "Red")
        team_a = next(team for team in game["teams"] if team["team_id"] == "A")
        for role in ("BOT", "SUP"):
            old_key = f"A{role}"
            new_key = f"A {role} {index:02}"
            pick = next(pick for pick in team_a["picks"] if pick["role"] == role)
            pick.update({"key": new_key, "name": f"A {role} {index:02}"})
            order_pick = next(pick for pick in game["pick_order"]
                              if pick["team_id"] == "A" and pick["key"] == old_key)
            order_pick.update({"key": new_key, "name": f"A {role} {index:02}"})
        corpus.append(game)

    all_slice = aggregate_slice3(corpus)["all"]
    pair_rows = [row for row in all_slice["pair_stats"] if row["role_pair"] == "BOT+SUP"]
    pair_keys = [(row["role_pair"], row["champ_a_key"], row["champ_b_key"])
                 for row in all_slice["pair_stats"]]
    assert len(pair_keys) == len(set(pair_keys))
    assert len(pair_rows) == 13

    capped_keys = {
        (row["champion_a"]["champion_key"], row["champion_b"]["champion_key"])
        for row in all_slice["teams"]["A"]["duos"]["BOT+SUP"]
    }
    hidden_pair = next(
        row for row in pair_rows
        if row["champ_a_key"].startswith("A BOT ")
        and (row["champ_a_key"], row["champ_b_key"]) not in capped_keys
    )
    assert hidden_pair["games"] == 1
    assert hidden_pair["champ_b_key"].startswith("A SUP ")


def test_pair_stats_denominators_role_totals_and_synergy_match_duo_math():
    corpus = _corpus()
    result = aggregate_slice3(corpus)

    assert result["meta"]["pair_stats_source"] == "slice3_drafts.pkl"
    assert result["meta"]["pair_stats_role_provenance"] == "from_cache_unverified_roles"
    for slice_name, year in (("all", None), ("y2026", "2026")):
        year_slice = result[slice_name]
        observed = Counter(
            (pick["role"], pick["key"])
            for game in corpus if year is None or game["year"] == year
            for team in game["teams"] for pick in team["picks"]
        )
        expected_role_totals = {role: sum(count for (pick_role, _), count in observed.items()
                                          if pick_role == role) for role in ROLES}
        assert year_slice["role_totals"] == expected_role_totals
        assert all(count == (8 if year is None else 4) for count in year_slice["role_totals"].values())
        for row in year_slice["pair_stats"]:
            assert row["champ_a_games"] == observed[(row["role_a"], row["champ_a_key"])]
            assert row["champ_b_games"] == observed[(row["role_b"], row["champ_b_key"])]

    all_slice = result["all"]
    pair = next(row for row in all_slice["pair_stats"]
                if row["role_pair"] == "BOT+SUP"
                and row["champ_a_key"] == "ABOT" and row["champ_b_key"] == "ASUP")
    expected_synergy = ally_synergy(
        pair["wins"] - pair["games"] * pair["baseline_rate"], pair["games"],
        pair["delta_a"], pair["delta_b"], HYPERPARAMETERS["m_syn"],
    )
    team_duo = next(row for row in all_slice["teams"]["A"]["duos"]["BOT+SUP"]
                    if row["champion_a"]["champion_key"] == "ABOT"
                    and row["champion_b"]["champion_key"] == "ASUP")
    assert pair["synergy"] == pytest.approx(expected_synergy)
    assert pair["synergy"] == pytest.approx(team_duo["synergy"])


def test_bp1_and_bp2_counts_are_bounded_and_made_matches_opponent_faced():
    all_slice = aggregate_slice3(_corpus())["all"]
    teams = all_slice["teams"]
    for team in teams.values():
        for key in ("bp1_made", "bp1_faced"):
            assert sum(row["n"] for row in team["bans"][key]["champions"]) <= 3 * team["games"]
            assert team["bans"][key]["games"] == team["games"]
        for key in ("bp2_made", "bp2_faced"):
            assert sum(row["n"] for row in team["bans"][key]["champions"]) <= 2 * team["games"]
            assert team["bans"][key]["games"] == team["games"]

    made = {row["champion_key"]: row["n"] for row in teams["A"]["bans"]["bp1_made"]["champions"]}
    faced = {row["champion_key"]: row["n"] for row in teams["B"]["bans"]["bp1_faced"]["champions"]}
    assert made == faced


def test_duo_game_sums_and_response_denominators_hold_for_both_slices():
    result = aggregate_slice3(_corpus())
    assert "observed pairs only (n_pair >= 1), no extra floor" in result["meta"]["downside_method"]
    for year_slice in (result["all"], result["y2026"]):
        for champion in year_slice["blindability"]:
            assert len(champion["top_matchups"]) <= 3
            for matchup in champion["top_matchups"]:
                assert {"raw_pair_delta", "e_delta", "excess_delta"} <= matchup.keys()
                assert matchup["delta"] == matchup["excess_delta"]
        for team in year_slice["teams"].values():
            for category in ("JGL+MID", "BOT+SUP"):
                duos = team["duos"][category]
                assert sum(duo["games"] for duo in duos) <= team["games"]
                assert all(duo["games"] <= team["games"] for duo in duos)
                assert all(duo["wins"] <= duo["games"] for duo in duos)
        assert all(reply["n"] <= reply["N"] for pattern in year_slice["response_patterns"]
                   for reply in pattern["replies"])

    assert result["all"]["games"] == 4
    assert result["y2026"]["games"] == 2
    assert next(pattern for pattern in result["all"]["response_patterns"]
                if pattern["champion_key"] == "ATOP" and pattern["rotation"] == "P1")["N"] == 4
    assert next(pattern for pattern in result["y2026"]["response_patterns"]
                if pattern["champion_key"] == "ATOP" and pattern["rotation"] == "P1")["N"] == 2


def test_response_rotations_follow_opposing_picks_for_both_first_pick_sides():
    result = aggregate_slice3(_corpus())
    expected_replies = {
        ("ATOP", "P1"): {"BTOP", "BJGL"},
        ("BTOP", "P2-P3"): {"AJGL", "AMID"},
        ("BJGL", "P2-P3"): {"AJGL", "AMID"},
        ("AJGL", "P4-P5"): {"BMID"},
        ("AMID", "P4-P5"): {"BMID"},
        ("BBOT", "P7"): {"ABOT", "ASUP"},
        ("ABOT", "P8-P9"): {"BSUP"},
        ("ASUP", "P8-P9"): {"BSUP"},
    }
    for slice_name, games in (("all", 4), ("y2026", 2)):
        patterns = result[slice_name]["response_patterns"]
        assert {pattern["rotation"] for pattern in patterns} == {"P1", "P2-P3", "P4-P5", "P7", "P8-P9"}
        assert len(patterns) == len(expected_replies)
        for pattern in patterns:
            key = pattern["champion_key"], pattern["rotation"]
            assert {reply["champion_key"] for reply in pattern["replies"]} == expected_replies[key]
            assert pattern["N"] == games
            assert all(reply["n"] == reply["N"] == games for reply in pattern["replies"])


def test_this_role_only_matches_a_delayed_same_role_pick_at_p10():
    game = _game(1, "2026", "A", "Blue")
    game["pick_order"][1], game["pick_order"][9] = game["pick_order"][9], game["pick_order"][1]

    year_slice = aggregate_slice3([game])["all"]
    pattern = next(row for row in year_slice["response_modes"]["this_role_only"]
                   if row["champion_key"] == "ATOP" and row["role"] == "TOP")

    assert pattern["N"] == 1
    assert pattern["replies"][0]["champion_key"] == "BTOP"
    assert pattern["replies"][0]["n"] == 1
    assert pattern["replies"][0]["rate"] == 1.0


def test_all_replies_skips_the_p6_to_p7_same_team_transition():
    year_slice = aggregate_slice3(_corpus())["all"]
    all_replies = year_slice["response_modes"]["all_replies"]

    assert all(row["rotation"] != "P6" for row in all_replies)
    assert not any(row["champion_key"] == "BMID" for row in all_replies)


def test_response_lift_uses_role_pool_baseline():
    year_slice = aggregate_slice3(_corpus())["all"]
    pattern = next(row for row in year_slice["response_modes"]["all_replies"]
                   if row["champion_key"] == "ATOP" and row["rotation"] == "P1")
    reply = next(row for row in pattern["replies"] if row["champion_key"] == "BTOP")

    assert reply["n"] == 4
    assert reply["N"] == 4
    assert reply["role"] == "TOP"
    assert reply["baseline_rate"] == 0.5
    assert reply["rate"] == reply["n"] / reply["N"]
    assert reply["lift"] == reply["rate"] - reply["baseline_rate"] == 0.5


def test_blindability_exposes_observed_opponent_coverage_without_renormalizing():
    year_slice = aggregate_slice3(_corpus())["all"]
    point = next(row for row in year_slice["blindability"]
                 if row["champion_key"] == "ATOP" and row["role"] == "TOP")

    assert point["observed_opponents"] == 1
    assert point["total_opponents"] == 2
    assert point["q_covered"] == 0.5


def test_default_build_requires_cache_and_never_scans_feeds(monkeypatch):
    def forbidden(*_args, **_kwargs):
        raise AssertionError("cache-only build must not access the source feeds")

    monkeypatch.setattr(slice3, "_scan_feeds", forbidden)
    monkeypatch.setattr(slice3, "_load_completed_games", forbidden)
    monkeypatch.setattr(slice3, "_load_draft_cache", lambda fingerprint: _corpus())
    assert slice3.build_slice3(write=False)["all"]["games"] == 4
    monkeypatch.setattr(slice3, "_load_draft_cache", lambda fingerprint: None)
    with pytest.raises(ValueError, match="draft cache unavailable"):
        slice3.build_slice3(write=False)