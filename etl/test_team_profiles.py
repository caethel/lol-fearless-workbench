import math

from etl.build_team_profiles import cluster_kills, decompose_target, exposure_cell, fit_ridge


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