"""Characterization test for the screening report formatter."""
import pytest

pd = pytest.importorskip("pandas")
pytest.importorskip("sklearn")
import screening_model  # noqa: E402


def test_md_formats_floats_and_keeps_strings():
    table = pd.DataFrame({"drug": ["Olaparib"], "z": [-1.23456], "n": [42]})
    lines = screening_model.md(table).splitlines()
    assert lines[0] == "| drug | z | n |"
    assert lines[2] == "| Olaparib | -1.23 | 42 |"


def test_md_honors_float_format():
    table = pd.DataFrame({"z": [0.5]})
    assert screening_model.md(table, floatfmt="{:.3f}").splitlines()[2] == "| 0.500 |"
