"""Characterization tests for pure helpers in the literature pipeline."""
import pytest

import literature


def test_phrase_quotes_simple_names():
    assert literature.phrase("HCC-827") == '"HCC-827"'
    assert literature.phrase(" MCF7 ") == '"MCF7"'
    assert literature.phrase("KRAS G12C (lung)") == '"KRAS G12C (lung)"'


@pytest.mark.parametrize("value", ["", "   ", 'a"b', "semi;colon", "a*b", "x" * 101])
def test_phrase_rejects_query_operators_and_length(value):
    with pytest.raises(ValueError):
        literature.phrase(value)


def test_passages_strips_markup_and_scores_matches():
    paper = {
        "abstractText": "<p>The cell line &amp; model HCC-827 showed KRAS dependency.</p>",
        "isOpenAccess": "N",
    }
    snippets, warning = literature.passages(paper, ["HCC-827"], "KRAS")
    assert warning is None
    assert snippets[0]["location"] == "abstract"
    assert "<p>" not in snippets[0]["text"]
    assert "&amp;" not in snippets[0]["text"]
    assert "HCC-827" in snippets[0]["text"]


def test_passages_keeps_abstract_even_without_matches():
    paper = {"abstractText": "Nothing relevant here.", "isOpenAccess": "N"}
    snippets, warning = literature.passages(paper, ["HCC-827"], "KRAS")
    assert [s["location"] for s in snippets] == ["abstract"]
    assert warning is None


def test_passages_empty_paper_yields_no_snippets():
    snippets, warning = literature.passages({"isOpenAccess": "N"}, ["X"], "Y")
    assert snippets == []
    assert warning is None
