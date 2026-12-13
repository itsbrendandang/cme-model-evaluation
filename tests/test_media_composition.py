"""Characterization tests for media reagent normalization."""
import pytest

pytest.importorskip("pandas")
import media_composition  # noqa: E402


@pytest.mark.parametrize("raw, expected", [
    ("Y27632", "Y-27632 (ROCK inhibitor)"),
    ("Y-27632", "Y-27632 (ROCK inhibitor)"),
    ("Noggin HR", "Noggin"),
    ("Pen/Strep", "Penicillin/Streptomycin"),
    ("FBS (heat inactivated)", "FBS"),
    ("R-Spondin1 CM", "R-spondin 1 CM"),
    ("A 83-01", "A83-01"),
])
def test_norm_reagent_aliases(raw, expected):
    assert media_composition.norm_reagent(raw) == expected


def test_norm_reagent_cleans_without_renaming():
    assert media_composition.norm_reagent("  EGF *") == "EGF"
    assert media_composition.norm_reagent("B-27  (50x)") == "B-27"
    assert media_composition.norm_reagent("Hydrocortisone") == "Hydrocortisone"
