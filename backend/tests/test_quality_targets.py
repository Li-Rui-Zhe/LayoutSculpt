import asyncio

from shapely.geometry import Point

from backend.app.store import EventPage
from scripts.benchmark_quality import assess, matched_openings, preview_seconds


def test_openings_require_distinct_matches_and_allow_reassignment():
    marks = [["door", 1, 0], ["door", .91, 0]]
    centers = [("door", Point(1, 0)), ("window", Point(.91, 0))]
    assert matched_openings(marks, centers, .10) == 1
    assert matched_openings(marks, centers + [("door", Point(1.1, 0))], .10) == 2


def test_geometry_targets_are_separate_from_legacy_checks():
    expected = dict(outline=[[0, 0], [8, 0], [8, 6], [0, 6]], area=48, bedrooms=0,
                    doors=1, windows=0, room_points=[], opening_points=[["door", 1, 0]])
    layout = {
        "outline": [dict(x=x * 1.04, y=y) for x, y in expected["outline"]],
        "walls": [dict(id="w", start=dict(x=0, y=0), end=dict(x=8.32, y=0))],
        "openings": [dict(kind="door", offset=.65, width=1, wall_id="w")],
    }
    result = assess(layout, expected)
    assert result["passed"]
    assert not any(result["targets"].values())
    assert result["opening_recall_at_10cm"] == 0
    expected["opening_points"] = []
    assert assess(layout, expected)["opening_recall_at_10cm"] is None


def test_preview_time_checks_later_event_pages():
    class Events:
        async def event_page(self, job_id, after):
            assert job_id == "sample"
            if not after:
                return EventPage([{"id": 100}], None, False, True)
            assert after == 100
            return EventPage([dict(message="三维初稿已可查看，尚未人工核对",
                                   created_at="2026-01-01T00:03:00+00:00")], None, True, False)

    job = dict(id="sample", created_at="2026-01-01T00:00:00+00:00")
    assert asyncio.run(preview_seconds(Events(), job)) == 180
