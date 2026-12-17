from app.ingest import HARD_CAP_CHARS, TARGET_CHARS, PageText, chunk_pages, parse_text


def paras(n, size=200):
    return "\n\n".join(f"Paragraph {i} " + "x" * size for i in range(n))


def test_packs_paragraphs_up_to_target():
    chunks = chunk_pages([PageText(1, paras(30))])  # 30 × ~212 chars ≈ 6400
    assert len(chunks) > 1
    assert all(len(c.content) <= TARGET_CHARS for c in chunks)


def test_never_crosses_pages_and_keeps_page_number():
    pages = [PageText(1, paras(3)), PageText(7, paras(3))]
    chunks = chunk_pages(pages)
    assert {c.page for c in chunks} == {1, 7}
    assert all("Paragraph" in c.content for c in chunks)


def test_empty_pages_are_skipped():
    assert chunk_pages([PageText(1, ""), PageText(2, "   \n\n  ")]) == []


def test_single_long_paragraph_is_split_with_cap():
    sentence = "This is a sentence that ends here. "
    long_para = sentence * 400  # ~14000 chars, one paragraph
    chunks = chunk_pages([PageText(1, long_para)])
    assert len(chunks) >= 3
    assert all(len(c.content) <= HARD_CAP_CHARS for c in chunks)
    assert all(c.content.rstrip().endswith(".") for c in chunks)  # sentence boundaries kept


def test_no_punctuation_paragraph_is_hard_cut():
    chunks = chunk_pages([PageText(1, "x" * (HARD_CAP_CHARS * 3 + 10))])
    assert all(len(c.content) <= HARD_CAP_CHARS for c in chunks)
    assert sum(len(c.content) for c in chunks) == HARD_CAP_CHARS * 3 + 10  # nothing lost


def test_markdown_is_one_page():
    assert parse_text("# Hi\n\nbody") == [PageText(1, "# Hi\n\nbody")]
