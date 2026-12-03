from app.services.flashcard_queue import build_mixed_queue


def test_build_mixed_queue_interleaves_new_and_today():
    queue = build_mixed_queue(
        due_ids=["d1", "d2"],
        new_ids=["n1", "n2", "n3"],
        today_ids=["t1", "t2"],
        old_ids=["o1"],
        recycle_ids=["r1"],
        limit=8,
    )
    assert queue == ["d1", "d2", "n1", "t1", "n2", "t2", "n3", "o1"]


def test_build_mixed_queue_prioritizes_due_then_falls_back():
    assert build_mixed_queue(
        due_ids=["d1", "d2", "d3"],
        new_ids=["n1"],
        today_ids=["t1"],
        old_ids=["o1"],
        recycle_ids=["r1"],
        limit=2,
    ) == ["d1", "d2"]

    assert build_mixed_queue(
        due_ids=[],
        new_ids=[],
        today_ids=[],
        old_ids=["o1"],
        recycle_ids=["r1"],
        limit=2,
    ) == ["o1", "r1"]
