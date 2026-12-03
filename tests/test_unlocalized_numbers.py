"""Numbers that scripts, SVG or forms read stay in English notation under German (docs/logbook.md)."""

import re

import pytest
from django.template.loader import render_to_string
from django.utils import translation

ATTRIBUTE = re.compile(r'\s([\w:-]+)="([^"]*)"')
LOCALIZED = re.compile(r"\d,\d")
#: Attributes a reader sees, where "1,5" is right in German.
VISIBLE = {"title", "aria-label", "alt", "placeholder"}

HOLDING = {"id": 31566704, "unit": "USDC", "name": "USDC", "decimals": 6, "amount": 12.5,
           "usdc_price": 0.99}

CASES = {
    "swap/_assets.html": {"assets": [HOLDING]},
    "swap/_panel.html": {"holdings": [HOLDING]},
    "alerts/_panel.html": {"current_total": 1234.5, "algo_per_usd": 4.25, "rules_left": 1,
                           "address": "A" * 58, "form": {"threshold": {"value": 0.75}}},
    "pnl/_chart.html": {"chart": {"width": 600.5, "height": 160.5, "zero_y": 80.5,
                                  "points": [{"x": 10.5, "y": 20.5, "title": "x"}]}},
    "historic/assets.html#asaheader": {"item": {"header": {"total": 10.5}}},
}


def localized_attributes(html):
    return sorted(
        {(name, value[:60]) for name, value in ATTRIBUTE.findall(html)
         if name not in VISIBLE and LOCALIZED.search(value)}
    )


class TestWidgetsUnlocalizedNumbers:
    """Machine-read numbers in widget templates under ``de``."""

    def test_widgets_unlocalized_numbers_german_is_really_active(self):
        with translation.override("de"):
            html = render_to_string("pnl/_chart.html", CASES["pnl/_chart.html"])
        assert "600,5" not in html
        with translation.override("de"):
            assert "1,5" in render_to_string("pnl/_chart.html", {"chart": {"last": 1.5}})

    @pytest.mark.parametrize("template", sorted(CASES))
    def test_widgets_unlocalized_numbers_attributes_use_a_point(self, rf, template):
        with translation.override("de"):
            html = render_to_string(template, CASES[template], request=rf.get("/"))
        assert localized_attributes(html) == []
