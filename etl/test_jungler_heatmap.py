from collections import Counter
import base64
import zlib

from etl import build_jungler_heatmap as heatmap


def test_world_to_grid_clamps_boundaries_and_flips_y():
    assert heatmap.world_to_grid(-120, -120) == (0, 27)
    assert heatmap.world_to_grid(14_870, 14_980) == (27, 0)
    assert heatmap.world_to_grid(-500, 15_500) == (0, 0)
    assert heatmap.world_to_grid(15_000, -500) == (27, 27)
    assert heatmap.world_to_grid(-120, 14_980)[1] < heatmap.world_to_grid(-120, -120)[1]


def test_skirmish_uses_other_kill_within_15_seconds_or_assist():
    assert heatmap._is_skirmish(100, [100, 115], event_index=1, kill_indices=[1, 2])
    assert not heatmap._is_skirmish(100, [100, 115.01], event_index=1, kill_indices=[1, 2])
    assert not heatmap._is_skirmish(100, [100], event_index=1, kill_indices=[1])
    assert heatmap._is_skirmish(100, [100], has_assist=True, event_index=1, kill_indices=[1])


def test_generic_dragon_objective_is_counted_but_drake_subtypes_are_not():
    assert heatmap.OBJECTIVE_TYPES["player-completed-slayDragon"] == "dragon"
    assert heatmap.OBJECTIVE_TYPES["player-completed-slayVoidGrub"] == "voidgrub"
    assert heatmap.OBJECTIVE_TYPES["player-completed-slayRiftHerald"] == "rift_herald"
    assert "player-completed-slayCloudDrake" not in heatmap.OBJECTIVE_TYPES
    assert "player-completed-slayInfernalDrake" not in heatmap.OBJECTIVE_TYPES
    assert "player-completed-slayElderDragon" not in heatmap.OBJECTIVE_TYPES


def test_backward_clock_is_rejected_by_shared_clock_parser():
    assert heatmap.clock_seconds({"currentSeconds": 42, "ticksBackwards": False}) == 42
    assert heatmap.clock_seconds({"currentSeconds": 43, "ticksBackwards": True}) is None


def test_inventory_companion_precedes_unique_draft_fallback():
    assert heatmap._has_companion({
        "inventory": {"items": [{"itemId": 1102, "name": "Gustwalker Hatchling"}]},
    })
    assert heatmap._has_companion({
        "inventory": {"items": [{"name": "Scorchclaw"}]},
    })
    assert heatmap._jungler_choice({"pet-player"}, ["draft-player"]) == (
        "pet-player", "inventory", "",
    )
    assert heatmap._jungler_choice(set(), ["draft-player"]) == (
        "draft-player", "draft_fallback", "",
    )


def test_ambiguous_jungler_evidence_is_dropped_instead_of_guessed():
    assert heatmap._jungler_choice(set(), ["one", "two"]) == (
        None, "dropped", "ambiguous_draft_role",
    )
    assert heatmap._jungler_choice({"pet-one", "pet-two"}, ["draft-player"]) == (
        None, "dropped", "ambiguous_inventory",
    )
    assert heatmap._jungler_choice(set(), ["draft-player"], seen_game=False) == (
        None, "dropped", "no_game_state",
    )


def test_assist_ids_come_from_per_player_kill_assists_given_delta():
    delta = {"games": [{"teams": [{"players": [
        {"id": "jungler", "killAssistsGiven": 1},
        {"id": "victim", "killAssistsReceived": 1},
    ]}]}]}
    assert heatmap._assist_ids_from_delta(delta) == {"jungler"}


def test_compact_position_history_returns_latest_cell_at_event_time():
    packed = b"".join(
        heatmap.POSITION_RECORD.pack(index, gx, gy)
        for index, gx, gy in ((3, 4, 5), (8, 9, 10))
    )
    assert heatmap._position_at(packed, 2) is None
    assert heatmap._position_at(packed, 3) == (4, 5)
    assert heatmap._position_at(packed, 7) == (4, 5)
    assert heatmap._position_at(packed, 8) == (9, 10)


def test_kde_is_normalized_smooth_and_deflate_base64_decodes_to_56_square():
    encoded = heatmap._kde_base64(Counter({(14, 14): 1}))
    values = list(zlib.decompress(base64.b64decode(encoded)))
    assert len(values) == heatmap.KDE_GRID_SIZE ** 2
    assert max(values) == 255
    assert values[0] == 0
    center = values[28 * heatmap.KDE_GRID_SIZE + 28]
    near = values[28 * heatmap.KDE_GRID_SIZE + 30]
    far = values[28 * heatmap.KDE_GRID_SIZE + 35]
    assert center > near > far > 0


def test_zone_shares_cover_top_mid_bot_and_empty_sample():
    shares = heatmap.zone_shares(Counter({(0, 0): 2, (14, 13): 1, (27, 27): 1}))
    assert shares == {"top": 50.0, "mid": 25.0, "bot": 25.0, "events": 4}
    assert heatmap.zone_shares(Counter()) == {
        "top": None, "mid": None, "bot": None, "events": 0,
    }


def test_zone_share_spatial_counts_do_not_double_kills_marked_as_skirmishes():
    buckets = {}
    heatmap._add_cell(buckets, "team", "2026", "blue", "kills", (14, 14))
    heatmap._add_cell(buckets, "team", "2026", "blue", "skirmishes", (14, 14))
    bucket = buckets[("team", "2026", "blue")]
    assert bucket["cells"]["kills"] == Counter({(14, 14): 1})
    assert bucket["cells"]["skirmishes"] == Counter({(14, 14): 1})
    assert heatmap.zone_shares(bucket["cells"]["kills"])["events"] == 1


def test_objective_summary_reports_grub_herald_and_drake_take_shares():
    summary = heatmap._objective_side(Counter({"grub_herald": 3, "drake": 1}))
    assert summary == {
        "grub_herald": {"takes": 3, "pct": 75.0},
        "drake": {"takes": 1, "pct": 25.0},
    }
    assert heatmap._objective_side(Counter())["drake"]["pct"] is None
