import json
import math
import pickle

import zstandard

from etl.build_team_profiles import (
    CACHE_VERSION,
    _load_extracted_cache,
    _refresh_cached_tags,
    _scan_one_series,
    _tag_fight_profiles,
    cluster_kills,
    decompose_target,
    exposure_cell,
    fit_ridge,
)
from etl.build_objectives import CompletedGame


def test_extraction_recovers_after_clock_spike(tmp_path):
    game_key = ("series", 1, "game")
    game = CompletedGame("series", 1, "game", 1, "2026", "blue", "Blue", "Blue",
                         "red", "Red", "Red", "blue")
    envelopes = []
    for sequence, second, backwards, gold in (
        (1, 2000, False, 10000), (2, 85321, False, 11000),
        (3, 90000, True, 12000), (4, 2053, False, 13000),
    ):
        state = {"id": "game", "clock": {"currentSeconds": second, "ticksBackwards": backwards},
                 "teams": [{"id": "blue", "netWorth": gold}, {"id": "red", "netWorth": 9000}]}
        event = {"type": "game-snapshot", "seriesState": {"games": [state]}}
        envelopes.append(json.dumps({"sequenceNumber": sequence, "events": [event]}))
    feed = tmp_path / "sample.zst"
    feed.write_bytes(zstandard.ZstdCompressor().compress(("\n".join(envelopes) + "\n").encode()))

    [row] = _scan_one_series(("series", str(feed), {1}, {game_key: game}, {}))

    assert row["duration_seconds"] == 2053
    assert row["states"] == [[2000, 10000, 9000], [2053, 13000, 9000]]


def test_final_outlier_duration_is_retained_for_filtering(tmp_path):
    game_key = ("series", 1, "game")
    game = CompletedGame("series", 1, "game", 1, "2026", "blue", "Blue", "Blue",
                         "red", "Red", "Red", "blue")
    state = {"id": "game", "clock": {"currentSeconds": 5401}}
    event = {"type": "game-snapshot", "seriesState": {"games": [state]}}
    feed = tmp_path / "sample.zst"
    feed.write_bytes(zstandard.ZstdCompressor().compress(
        (json.dumps({"sequenceNumber": 1, "events": [event]}) + "\n").encode()))

    [row] = _scan_one_series(("series", str(feed), {1}, {game_key: game}, {}))

    assert row["duration_seconds"] == 5401
    assert row["states"] == []


def test_old_extraction_cache_is_invalidated(tmp_path):
    cache = tmp_path / "events.pkl"
    cache.write_bytes(pickle.dumps({"version": CACHE_VERSION - 1, "fingerprint": "same", "games": []}))

    assert _load_extracted_cache("same", cache) is None


def test_fifteen_second_chained_kill_cluster_counts_ace_as_one_fight():
    kills = [100, 103, 107, 111, 115]

    assert len(cluster_kills(kills)) == 1
    assert cluster_kills([100, 116]) == [[100], [116]]


def test_exposure_floor_suppresses_cells_below_twenty_minutes():
    thin = exposure_cell(19.99 * 60, fights=4)
    floor = exposure_cell(20 * 60, fights=4)

    assert thin["insufficient_sample"] is True
    assert thin["rate_per_10m"] is None
    assert floor["insufficient_sample"] is False
    assert floor["rate_per_10m"] == 2.0


def test_additive_target_decomposition_is_exact():
    for blue_win, p_state in ((1, 0.63), (0, 0.42), (1, 0.5), (0, 0.5)):
        early_built, late_conv = decompose_target(blue_win, p_state)

        assert math.isclose(early_built + late_conv, blue_win - 0.5, abs_tol=1e-12)


def test_joint_ridge_weights_are_invariant_when_blue_and_red_swap():
    rows = [
        {"x": {"A|TOP": 1.0, "B|MID": -1.0}, "target": 0.2},
        {"x": {"A|TOP": -1.0, "C|JGL": 1.0}, "target": -0.1},
        {"x": {"B|MID": 1.0, "C|JGL": -1.0}, "target": 0.05},
    ]
    swapped = [
        {"x": {feature: -value for feature, value in row["x"].items()}, "target": -row["target"]}
        for row in rows
    ]

    assert fit_ridge(rows, "target", alpha=2.0) == fit_ridge(swapped, "target", alpha=2.0)


def _fight_cell(rate, kill_share=50.0, insufficient=False):
    return {
        "rate_per_10m": rate,
        "kill_share_pct": kill_share,
        "team_kills": kill_share,
        "total_kills": 100,
        "insufficient_sample": insufficient,
    }


def _fight_profile(pre, post, behind, ahead):
    return {"buckets": {"pre15": pre, "post15": post, "behind": behind, "ahead": ahead}}


def test_early_late_tempo_uses_same_slice_league_normalization():
    profile = _fight_profile(
        _fight_cell(2), _fight_cell(5), _fight_cell(10), _fight_cell(10),
    )
    league = {
        "pre15": {"rate_per_10m": 1}, "post15": {"rate_per_10m": 2.5},
        "behind": {"rate_per_10m": 10}, "ahead": {"rate_per_10m": 10},
    }

    _tag_fight_profiles(league, {"team": profile})

    assert profile["tags"]["early_late"] == "Balanced Pace"


def test_state_tags_compare_fight_rates_and_kill_share_to_state_league():
    shares = {
        "disciplined": (9, 50, 10, 50), "selective": (9, 53, 10, 50),
        "desperation": (11, 47, 10, 50), "near": (10, 50, 10, 50),
        "clean": (10, 50, 9, 53), "thrower": (10, 50, 11, 47),
        "ahead_near": (10, 50, 10, 50),
    }
    profiles = {
        name: _fight_profile(_fight_cell(2), _fight_cell(4), _fight_cell(behind_rate, behind_share),
                             _fight_cell(ahead_rate, ahead_share))
        for name, (behind_rate, behind_share, ahead_rate, ahead_share) in shares.items()
    }
    league = {bucket: {"rate_per_10m": 10} for bucket in ("pre15", "post15", "behind", "ahead")}

    _tag_fight_profiles(league, profiles)

    assert profiles["disciplined"]["tags"]["when_behind"] == "Disciplined Staller"
    assert profiles["selective"]["tags"]["when_behind"] == "Selective Flipper"
    assert profiles["desperation"]["tags"]["when_behind"] == "Desperation Flipper"
    assert profiles["near"]["tags"]["when_behind"] == "Near league avg"
    assert profiles["clean"]["tags"]["when_ahead"] == "Clean Closer"
    assert profiles["thrower"]["tags"]["when_ahead"] == "Thrower"
    assert profiles["ahead_near"]["tags"]["when_ahead"] == "Near league avg"


def test_insufficient_and_undefined_baselines_get_neutral_tags():
    profile = _fight_profile(
        _fight_cell(0), _fight_cell(0), _fight_cell(None, insufficient=True), _fight_cell(0, None),
    )
    league = {bucket: {"rate_per_10m": 0} for bucket in ("pre15", "post15", "behind", "ahead")}

    _tag_fight_profiles(league, {"team": profile})

    assert profile["tags"] == {
        "early_late": "Near league avg",
        "when_behind": "Insufficient exposure",
        "when_ahead": "Near league avg",
    }


def test_cached_retagging_preserves_existing_metrics_and_balance():
    profile = _fight_profile(_fight_cell(2), _fight_cell(5), _fight_cell(9), _fight_cell(11, 47))
    profile["tags"] = {"early_late": "Late Fighter"}
    payload = {
        "meta": {"fight_tendency": {}},
        "all": {"fight_tendency": {"league_average": {bucket: {"rate_per_10m": rate}
                                                              for bucket, rate in (("pre15", 1), ("post15", 2.5),
                                                                                   ("behind", 10), ("ahead", 10))},
                                    "teams": {"team": profile}},
                "live_team_balance": {"coefficients": [{"early_pp": 2.0}]}},
        "y2026": {"fight_tendency": {"league_average": {}, "teams": {}}},
    }
    original_buckets = {key: value.copy() for key, value in profile["buckets"].items()}

    _refresh_cached_tags(payload)

    assert profile["tags"]["early_late"] == "Balanced Pace"
    assert profile["buckets"] == original_buckets
    assert payload["all"]["live_team_balance"]["coefficients"] == [{"early_pp": 2.0}]
    assert payload["meta"]["fight_tendency"]["early_late_margin"] == 1.10