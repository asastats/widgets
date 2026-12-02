"""My NFT groups (request #30): the account copy, and one group's items rendered.

Why it is built this way: docs/logbook.md, inhouse/nftgroups.
"""

import json
import logging

from django.http import Http404, HttpResponse, JsonResponse
from django.middleware.csrf import get_token
from django.template.loader import render_to_string
from django.utils.decorators import method_decorator
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import csrf_exempt
from django.views.generic.base import View

from api.client import BackendError, fetch_collection_items
from api.widgets import bundle_and_addresses_from_path
from core.helpers import (
    check_bundle_addresses,
    check_forbidden_addresses,
    may_view_bundle,
)
from utils.layouts import layout_for_user
from widgethost.enforcement import WidgetAccessMixin

from .manifest import MANIFEST
from .models import SYNC_PERMISSION, NftGroupSet, clean_groups

logger = logging.getLogger(__name__)


def _body(request):
    """Return the request's JSON object, or None."""
    try:
        body = json.loads(request.body or "{}")
    except ValueError:
        return None
    return body if isinstance(body, dict) else None


def _may_sync(user):
    profile = getattr(user, "profile", None)
    return bool(profile) and (profile.permission or 0) >= SYNC_PERMISSION


@method_decorator(never_cache, name="dispatch")
class NftGroupsView(WidgetAccessMixin, View):
    """GET or POST a signed-in reader's groups for one page."""

    manifest = MANIFEST

    def test_func(self):
        """Resolve the page and apply the manifest gate.

        :return: Boolean
        """
        self.page = self.kwargs["page"].upper()
        _, addresses = bundle_and_addresses_from_path(self.page, force_bundle=True)
        return self.manifest_test_func(len(addresses.split(" ")))

    def get(self, request, *args, **kwargs):
        """Return ``{groups, sync, csrf}``; `groups` is empty when nothing is saved.

        `csrf` because the address page is cached and may set no CSRF cookie.

        :return: :class:`django.http.JsonResponse`
        """
        saved = NftGroupSet.objects.filter(user=request.user, page=self.page).first()
        return JsonResponse(
            {
                "groups": saved.groups if saved else [],
                "sync": _may_sync(request.user),
                "csrf": get_token(request),
            }
        )

    def post(self, request, *args, **kwargs):
        """Save the groups the browser sends, for Intro and up.

        :return: :class:`django.http.JsonResponse`
        """
        if not _may_sync(request.user):
            return JsonResponse({"error": "tier"}, status=403)
        body = _body(request)
        if body is None:
            return JsonResponse({"error": "Malformed body."}, status=400)
        try:
            groups = clean_groups(body.get("groups"))
        except ValueError as error:
            return JsonResponse({"error": str(error)}, status=400)

        NftGroupSet.objects.update_or_create(
            user=request.user, page=self.page, defaults={"groups": groups}
        )
        return JsonResponse({"groups": groups, "sync": True})


# POST only for the size of the group it carries; it changes nothing, so no CSRF.
@method_decorator(csrf_exempt, name="dispatch")
class NftGroupItemsView(View):
    """POST one group, get its NFTs rendered as the page's collections render them."""

    def post(self, request, *args, **kwargs):
        """Render the group's items, one engine call per distinct collection.

        :return: :class:`django.http.HttpResponse`
        """
        from core.views import NFT_ITEM_TEMPLATES  # noqa: PLC0415 - core imports widgets

        page = self.kwargs["page"].upper()
        check_forbidden_addresses(page)
        addresses = page if len(page) > 50 else check_bundle_addresses(page)
        if not addresses or not may_view_bundle(
            getattr(request, "user", None), addresses
        ):
            raise Http404

        body = _body(request)
        try:
            group = clean_groups([body.get("group")])[0] if body else None
        except ValueError:
            group = None
        if group is None:
            return HttpResponse(status=400)

        wanted = {}
        for item in group["items"]:
            wanted.setdefault(item["c"], set()).add(item.get("id") or "all")
        rows, failed = [], False
        for name, ids in wanted.items():
            try:
                collection = fetch_collection_items(page, name, addresses) or {}
            except BackendError as error:
                logger.warning(
                    "nft group items: %s/%s unavailable: %s", page, name, error
                )
                failed = True
                continue
            rows += [
                (name, row)
                for row in collection.get("nfts") or []
                if "all" in ids or (row.get("nft") or {}).get("id") in ids
            ]

        layout = layout_for_user(getattr(request, "user", None))
        return HttpResponse(
            render_to_string(
                "nftgroups/_items.html",
                {
                    "rows": rows,
                    "failed": failed,
                    "item_template": NFT_ITEM_TEMPLATES[layout],
                },
                request=request,
            )
        )
