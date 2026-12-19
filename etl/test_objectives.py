import json

from etl.build_objectives import (
    BANDS,
    OBJECTIVES,
    OUTPUT_PATH,
    classify_gold_diff,
    is_excluded_event,
    objective_key_for_event,
    EXCLUDED_EVENT_TYPES,
)


def test_gold_diff_band_boundaries_are_inclusive_at_one_thousand():
    assert classify_gold_diff(1_000) == "even"
    assert classify_gold_diff(1_001) == "ahead"
    assert classify_gold_diff(-1_000) == "even"
    assert classify_gold_diff(-1_001) == "behind"


def test_specific_elemental_drakes_are_counted_but_generic_dragon_is_not():
    events = [
        {"type": "player-completed-slayDragon"},
        {"type": "player-completed-slayCloudDrake"},
        {"type": "player-completed-slayInfernalDrake"},
    ]

    recognized = [objective_key_for_event(event) for event in events]

    assert recognized == [None, "elemental_drake", "elemental_drake"]


def test_removed_mechanics_are_explicitly_excluded():
    events = [
        {"type": "player-completed-slayThornboundAtakhan"},
        {"type": "team-completed-blood-rose"},
        {"type": "team-completed-feats-of-strength"},
        {"type": "game-applied-post-Baron-buff-corruption"},
    ]

    assert all(is_excluded_event(event) for event in events)
    assert all(objective_key_for_event(event) is None for event in events)
    assert "player-completed-slayThornboundAtakhan" in EXCLUDED_EVENT_TYPES


def _assert_counts(stats):
    assert stats["ahead"]["n"] + stats["even"]["n"] + stats["behind"]["n"] == stats["total"]["n"]
    assert stats["ahead"]["wins"] + stats["even"]["wins"] + stats["behind"]["wins"] == stats["total"]["wins"]
    assert all(stats[bucket]["wins"] <= stats[bucket]["n"] for bucket in (*BANDS, "total"))


def test_generated_objective_aggregates_are_compact_and_consistent():
    if not OUTPUT_PATH.is_file():
        return
    data = json.loads(OUTPUT_PATH.read_text(encoding="utf-8"))

    assert data["meta"]["gold_band"] == 1_000
    for year in ("all", "y2026"):
        year_data = data[year]
        for objective in OBJECTIVES:
            _assert_counts(year_data["league"][objective])
        for team_stats in year_data["teams"].values():
            for objective, stats in team_stats.items():
                _assert_counts(stats)
                league_stats = year_data["league"][objective]
                for bucket in (*BANDS, "total"):
                    assert stats[bucket]["n"] <= league_stats[bucket]["n"]
                    assert stats[bucket]["wins"] <= league_stats[bucket]["wins"]
        assert all(team_id and games >= 0 for team_id, games in year_data["team_games"].items())

    excluded = {"atakhan", "blood roses", "feats of strength", "baron buff corruption"}
    for year in ("all", "y2026"):
        year_data = data[year]
        assert not excluded.intersection(key.lower() for key in year_data["league"])
        assert not excluded.intersection(key.lower() for key in year_data["teams"])