from app.chat import build_messages, parse_citations
from app.search import Hit


def test_citations_in_order_distinct():
    assert parse_citations("see [2] then [1] and again [2] [3]") == [2, 1, 3]


def test_only_numbered_brackets_count():
    # [abc] / [0] are not citations; out-of-range numbers like [99] are parsed
    # here and filtered against the hit count in chat().
    assert parse_citations("array[0] and [99] but not [abc]") == [99]


def test_no_citations():
    assert parse_citations("plain text") == []


def test_build_messages_puts_history_before_question():
    hits = [Hit("c1", "d1", 4, "passage text", "Doc A")]
    msgs = build_messages([("user", "q1"), ("assistant", "a1 [1]")], "q2", hits)
    assert msgs[0]["role"] == "system" and "[1] (Doc A, page 4)" in msgs[0]["content"]
    assert [m["role"] for m in msgs[1:]] == ["user", "assistant", "user"]
    assert msgs[-1]["content"] == "q2"
