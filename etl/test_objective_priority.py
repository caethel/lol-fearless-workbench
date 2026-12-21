import pytest

from etl.build_objective_priority import OBJECTIVES, build_priority


def _caches(events):
    return (
        {"version": 1, "events": events},
        {
            "games": [
                {
                    "key": "series-1:1:game-1",
                    "year": "2026",
                    "teams": [
                        {"team_id": "killer", "team_name": "Killer Team"},
                        {"team_id": "opponent", "team_name": "Opponent Team"},
                    ],
                }
            ]
        },
    )


def _event(objective="baron", gold_diff=1_500, team_id="killer", game_id="game-1"):
    return {
        "series_id": "series-1",
        "session": 1,
        "game_id": game_id,
        "year": "2026",
        "team_id": team_id,
        "objective": objective,
        "gold_diff": gold_diff,
    }


def test_opponent_opportunity_flips_killer_relative_gold_diff():
    objective_cache, draft_cache = _caches([_event()])

    result = build_priority(objective_cache, draft_cache)
    teams = result["slices"]["2026"]["teams"]
    killer = teams["killer"]["objectives"]["baron"]
    opponent = teams["opponent"]["objectives"]["baron"]

    assert killer["ahead"]["takes"] == 1
    assert killer["ahead"]["opps"] == 1
    assert opponent["behind"]["takes"] == 0
    assert opponent["behind"]["opps"] == 1
    assert opponent["behind"]["share_pct"] == 0.0


def test_league_share_is_symmetric_at_fifty_percent():
    objective_cache, draft_cache = _caches([_event()])

    result = build_priority(objective_cache, draft_cache)
    league = result["slices"]["2026"]["league_average"]["baron"]

    assert league["total_opps"] == 2
    assert league["opps"] == 1.0
    assert league["share_pct"] == 50.0
    assert "50.0% by construction" in result["meta"]["league_share_note"]


def test_sample_gate_is_true_below_five_and_false_at_five():
    below_cache, draft_cache = _caches([_event() for _ in range(4)])
    at_gate_cache, _ = _caches([_event() for _ in range(5)])

    below = build_priority(below_cache, draft_cache)["slices"]["2026"]["teams"]["killer"]
    at_gate = build_priority(at_gate_cache, draft_cache)["slices"]["2026"]["teams"]["killer"]

    assert below["objectives"]["baron"]["ahead"]["insufficient_sample"] is True
    assert at_gate["objectives"]["baron"]["ahead"]["opps"] == 5
    assert at_gate["objectives"]["baron"]["ahead"]["insufficient_sample"] is False


def test_atakhan_and_other_unrequested_objectives_are_excluded():
    objective_cache, draft_cache = _caches(
        [_event(objective="atakhan"), _event(objective="elder_dragon")]
    )

    result = build_priority(objective_cache, draft_cache)
    team = result["slices"]["2026"]["teams"]["killer"]

    assert set(team["objectives"]) == set(OBJECTIVES)
    assert all(
        team["objectives"][objective]["overall"]["opps"] == 0
        for objective in OBJECTIVES
    )
    assert "atakhan" in result["meta"]["excluded_objectives"]


def test_unmatched_event_game_fails_instead_of_dropping_opportunities():
    objective_cache, draft_cache = _caches([_event(game_id="missing-game")])

    with pytest.raises(ValueError, match="no matching draft game"):
        build_priority(objective_cache, draft_cache)


def test_zero_opportunities_have_no_fabricated_share():
    objective_cache, draft_cache = _caches([_event(objective="elder_dragon")])

    result = build_priority(objective_cache, draft_cache)
    team = result["slices"]["2026"]["teams"]["killer"]["objectives"]["baron"]

    assert team["overall"]["share_pct"] is None
    assert team["overall"]["delta_vs_league_pp"] is None