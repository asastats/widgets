"""Shared, router-agnostic engine-data views for the swap feature.

Both swap-router widgets fetch the same data -- a linked address' fresh holdings
(``account:holdings``) and ranked asset metadata for the target search
(``assets:lookup``) -- so those two htmx partials live here once instead of being
re-declared by every router. The router-specific shell page stays in each router
widget; only this generic data is consolidated.
"""

import json
import logging

from django.shortcuts import render
from django.utils.decorators import method_decorator
from django.utils.safestring import mark_safe
from django.views.decorators.cache import never_cache
from django.views.generic.base import TemplateView

from api.client import BackendError, fetch_account_holdings, fetch_asset_matches
from walletauth.gating import is_linked_to_user
from widgethost.enforcement import WidgetAccessMixin

from .manifest import MANIFEST

logger = logging.getLogger(__name__)

#: Characters that must be escaped when embedding JSON inside a <script> element
#: (and the JS line separators). Prevents a crafted asset name/unit from breaking
#: out of the ``<script type="application/json">`` island. Mirrors Django's
#: ``django.utils.html.json_script`` escaping.
_JSON_SCRIPT_ESCAPES = {
    ord(">"): "\\u003e",
    ord("<"): "\\u003c",
    ord("&"): "\\u0026",
    ord("\u2028"): "\\u2028",
    ord("\u2029"): "\\u2029",
}


def holdings_json_island(holdings):
    """Return holdings as an HTML-safe JSON string for a ``<script>`` island.

    ``json.dumps`` does not escape ``</script>``; an engine-supplied asset name
    or unit containing ``</script>`` would otherwise break out of the island and
    (under a permissive CSP) execute. Escaping ``< > &`` closes that, and the
    result is still valid JSON so ``JSON.parse`` round-trips it losslessly.

    :param holdings: flattened holdings list
    :type holdings: list
    :return: escaped JSON, marked safe for direct template output
    :rtype: django.utils.safestring.SafeString
    """
    return mark_safe(json.dumps(holdings).translate(_JSON_SCRIPT_ESCAPES))


class EngineFailureMixin:
    """Answer 503 and a line of text when the engine fails; htmx swaps it in."""

    def get(self, request, *args, **kwargs):
        """Render the partial, or the line.

        :return: :class:`django.http.HttpResponse`
        """
        try:
            return super().get(request, *args, **kwargs)
        except BackendError as error:
            logger.error("Swap: the engine refused or failed: %s", error)
            return render(request, "swap/_unavailable.html", status=503)


@method_decorator(never_cache, name="dispatch")
class SwapHoldingsView(WidgetAccessMixin, EngineFailureMixin, TemplateView):
    """htmx partial: fresh holdings for one linked address via ``account:holdings``.

    Gated to the user's own (linked) address so the engine call is both bounded
    and meaningful -- you only swap from an address you control. The backend
    returns ``{asset_id: {name, unit, decimals, amount}}``; this flattens it to a
    list (ALGO/id 0 first) for the shared panel template and emits a JSON island
    the controller reads for the SDK. Every returned asset is, by being present,
    opted in -- the controller derives opt-in from membership.

    :var template_name: relative path to the shared panel partial
    :type template_name: str
    :var manifest: the shared swap-core manifest (engine scopes + gate)
    :type manifest: :class:`widgethost.manifest.Manifest`
    :var address: the linked Algorand address whose holdings are fetched
    :type address: str
    """

    template_name = "swap/_panel.html"
    manifest = MANIFEST
    address = None

    def get_context_data(self, *args, **kwargs):
        """Fetch and flatten the address' holdings for the panel.

        :var data: backend holdings mapping keyed by asset id
        :type data: dict
        :var holdings: flattened, id-sorted holdings list
        :type holdings: list
        :return: dict
        """
        context = super().get_context_data(*args, **kwargs)
        data = fetch_account_holdings(self.address, self.manifest.engine_endpoints)
        holdings = [
            dict(meta, id=int(asset_id))
            for asset_id, meta in sorted(data.items(), key=lambda kv: int(kv[0]))
        ]
        context["address"] = self.address
        context["holdings"] = holdings
        context["holdings_json"] = holdings_json_island(holdings)
        return context

    def test_func(self):
        """Resolve the address and gate on permission plus user-linkage.

        :return: Boolean
        """
        self.address = self.args[0].upper()
        return self.manifest_test_func(1) and is_linked_to_user(
            self.request.user, self.address
        )


@method_decorator(never_cache, name="dispatch")
class SwapAssetsView(WidgetAccessMixin, EngineFailureMixin, TemplateView):
    """htmx partial: ranked asset metadata for a query via ``assets:lookup``.

    Used by the target-asset search box. Asset metadata is public, so this only
    requires an authenticated profile; an empty query skips the engine call.

    :var template_name: relative path to the shared assets partial
    :type template_name: str
    :var manifest: the shared swap-core manifest (engine scopes + gate)
    :type manifest: :class:`widgethost.manifest.Manifest`
    """

    template_name = "swap/_assets.html"
    manifest = MANIFEST

    def get_context_data(self, *args, **kwargs):
        """Look up assets by name/unit/id for the ``q`` query parameter.

        :var query: trimmed search query from the request
        :type query: str
        :return: dict
        """
        context = super().get_context_data(*args, **kwargs)
        query = self.request.GET.get("q", "").strip()
        context["query"] = query
        context["assets"] = (
            fetch_asset_matches(query, self.manifest.engine_endpoints) if query else []
        )
        return context

    def test_func(self):
        """Gate on an authenticated profile (asset metadata is public).

        :return: Boolean
        """
        return self.manifest_test_func(1)
