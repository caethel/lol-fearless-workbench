import json
from pathlib import Path

import pytest

from etl.build_slice1 import (
    DraftEntry,
    SessionData,
    _session_number,
    clock_seconds,
    normalize_format,
    normalize_key,
    replay_draft_event,
)


def test_normalized_champion_keys_keep_display_independent_lookup():
    assert normalize_key("Dr. Mundo") == "drmundo"
    assert normalize_key("K'Sante") == "ksante"
    assert normalize_key("Aurelion_Sol") == "aurelionsol"


def test_format_and_clock_parsing_obey_feed_contract():
    assert normalize_format("best-of-5") == "Bo5"
    assert normalize_format("Bo3") == "Bo3"
    assert clock_seconds({"currentSeconds": 125, "ticksBackwards": False}) == 125
    assert clock_seconds({"currentSeconds": 9000, "ticksBackwards": True}) is None


def test_session_restart_detects_marker_and_sequence_reset_once():
    assert _session_number(1, True, True, 900, 1) == (2, 1)


def test_rollback_reverts_the_exact_pick_event():
    session = SessionData()
    event_index = {}
    pick = {
        "id": "pick-1",
        "type": "team-picked-character",
        "actor": {"id": "blue-team"},
        "target": {"id": "champion-1", "state": {"name": "Kai'Sa"}},
    }
    replay_draft_event(pick, "series", 1, session, event_index, ["game"], {})
    rollback = {
        "id": "rollback-1",
        "type": "team-!picked-character",
        "revertedEventId": "pick-1",
        "actor": {"id": "blue-team"},
        "target": {"id": "champion-1", "state": {"name": "Kai'Sa"}},
    }
    replay_draft_event(rollback, "series", 1, session, event_index, ["game"], {})

    assert session.drafts[("series", 1, "game")][0].active is False
    assert session.rollback_count == 1
    assert session.unmatched_rollbacks == 0


def test_generated_aggregates_have_ten_picks_and_matching_totals():
    data_dir = Path(__file__).resolve().parents[1] / "web" / "public" / "data"
    meta_path = data_dir / "meta_summary.json"
    if not meta_path.is_file():
        pytest.skip("Run `python3 etl/build_slice1.py` to generate local licensed-data aggregates")

    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    champions = json.loads((data_dir / "champions.json").read_text(encoding="utf-8"))
    teams = json.loads((data_dir / "teams.json").read_text(encoding="utf-8"))

    assert meta["picksPerGame"] == {"10": meta["games"]}
    assert sum(meta["gamesByYear"].values()) == meta["games"]
    assert sum(meta["gamesByFormat"].values()) == meta["games"]
    assert sum(meta["seriesByYear"].values()) == meta["validSeries"]
    assert sum(meta["seriesByFormat"].values()) == meta["validSeries"]
    assert sum(champion["totalPicks"] for champion in champions) == meta["games"] * 10
    assert sum(team["gamesPlayed"] for team in teams) == meta["games"] * 2
    assert meta["unmatchedDraftRollbacks"] == 0