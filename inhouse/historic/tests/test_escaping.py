"""Names, links and titles come from the chain: whoever makes an asset writes them."""

import pytest
from django.template.loader import render_to_string

TAG = "<b hx-post=/accounts/logout/ hx-trigger=load>gift</b>"
ATTRIBUTE = '"hx-get=/x hx-trigger=load '
CONTEXT = {"base_cdn_url": "https://cdn", "colors": {}, "nft_colors": {}}


def asa():
    """Return a render-ready asset whose every chain text is hostile."""
    program = {
        "value": "1",
        "type": "Balance",
        "amount": "1",
        "source": (TAG, ""),
        "url": "",
    }
    return {
        "info": {
            "id": 5,
            "name": ATTRIBUTE,
            "unit": TAG,
            "total": 1,
            "decimals": 0,
            "url": TAG,
        },
        "header": {"amount": "1", "label": TAG, "icon": "icons/5.png", "total": 1},
        "body": [program],
    }


def collection():
    """Return a render-ready NFT collection whose every chain text is hostile."""
    asset = {
        "id": 7, "name": ATTRIBUTE, "unit": TAG, "total": 1, "tpath": "/t.png", "path": "/p.png",
        "urls": [("IPFS", f'ipfs://x">{TAG}')], "desc": TAG, "attrs": [(TAG, TAG)],
    }  # fmt: skip
    nft = {
        "asset": asset,
        "title": TAG,
        "rarity": TAG,
        "amount": "1",
        "value": 1,
        "url": "",
        "type": TAG,
        "name": TAG,
    }
    return {
        "info": "c",
        "header": {"amount": "1", "label": TAG, "total": 1},
        "body": [nft],
    }


class TestHistoricEscaping:
    """Testing class for text from the chain on the historic page."""

    @pytest.mark.parametrize(
        "partial,item",
        [("asa_batch", asa()), ("noteval_batch", asa()), ("nft_batch", collection())],
    )
    def test_historic_assets_escape_text_from_the_chain(self, partial, item):
        html = render_to_string(
            f"historic/assets.html#{partial}", {**CONTEXT, "items": [item]}
        )
        assert "<b hx-post" not in html
        assert '""hx-get' not in html
        assert "&lt;b hx-post" in html

    def test_historic_assets_official_url_links_to_the_asset_url(self):
        item = asa()
        item["info"]["url"] = "asastats.com"
        html = render_to_string(
            "historic/assets.html#asa_batch", {**CONTEXT, "items": [item]}
        )
        assert (
            '<a href="https://asastats.com" target="_blank" rel="noopener" title="Official URL">'
            in html
        )
