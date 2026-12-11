"""Module containing Alerts widget's views.

**The reader-facing half only.** Nothing here decides whether a rule has fired;
that is the engine's two evaluators, against numbers its own loops already
compute - see `notifications/DESIGN.md`. This stores what the reader asked for
and shows them what they have asked for.

**Never cached.** What these render is entirely per-reader: which rules *you*
keep, and how many more your tier allows. `address.html` is `cache_page`'d
across readers, which is why the control lives in `_swap_entry.html` and why
these responses must not be stored either.
"""

import hashlib
import hmac
import json
import logging

from django.conf import settings
from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404
from django.template.loader import render_to_string
from django.utils.decorators import method_decorator
from django.utils import translation
from django.utils.functional import cached_property
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import csrf_exempt
from django.views.generic.base import TemplateView, View

from api.widgets import bundle_and_addresses_from_path, page_key_from_addresses
from core.appclient import purchase_hidden
from languages.services import offered_codes
from utils.fiat import fiat_for_user
from utils.helpers import is_storable_text
from widgethost.enforcement import WidgetAccessMixin

from .display import describe, disclosure, plain_threshold
from .evaluate import evaluate_page, evaluate_prices, payload_for, record_depths
from .forms import UNIT_CHOICES, WINDOW_CHOICES, AlertRuleForm
from .manifest import MANIFEST
from .models import (
    PAGE_SUBJECTS,
    PRICED_SUBJECTS,
    AlertRule,
    Direction,
    NativePlatform,
    NativePushDevice,
    PushSubscription,
    Subject,
)
from .population import publish_assets, publish_page
from .push import native_push_configured, notify, push_configured
from .tiers import (
    more_rules_available,
    pages_allowed,
    rules_allowed,
    subjects_allowed,
)

logger = logging.getLogger(__name__)

#: Header the engine signs its body with, mirroring the router monitor's.
SIGNATURE_HEADER = "HTTP_X_ASASTATS_ALERTS_SIGNATURE"


class AlertsContextMixin:
    """Shared context: what this reader keeps, and what is left."""

    @cached_property
    def page(self):
        """Return the key the engine publishes this page under.

        A rule is stored against it and `payload_for` reads it back, so it has
        to be what the live pass writes - the bundle hash for several addresses
        and the address itself for one.

        **A property rather than something `test_func` assigns.** It was the
        latter, `self.addresses` was passed to the form by mistake, and every
        rule on a multi-address bundle was stored under a joined address list:
        a key nothing publishes, so the rule never fired, and past 128
        characters it could not be saved at all. Derived where it is used, it
        cannot be left unset by a caller that reaches the form another way.

        :return: str
        """
        return page_key_from_addresses(self.addresses)

    def alerts_context(self, address=""):
        """Return the modal's context for the current reader.

        **The allowance is sent as a remainder rather than a total**, so the
        template never subtracts. A second place doing that arithmetic is a
        second place to get it wrong.

        :param address: the bundle or address the modal was opened on
        :type address: str
        :return: dict
        """
        # The page's own numbers, so a threshold is shown next to what the
        # figure is now. **None when the page has never been re-priced**, and
        # the template then shows no reference rather than a zero.
        published = payload_for(address) or {}

        user = self.request.user
        profile = getattr(user, "profile", None)
        permission = getattr(profile, "permission", 0)
        allowed = rules_allowed(permission)
        fiat = fiat_for_user(user)
        fiat_code = fiat["code"].lower()
        subjects = subjects_allowed(permission)
        pages = pages_allowed(permission)
        rules = list(
            AlertRule.objects.filter(user=user, active=True).order_by("-created_at")
        )
        # **Described here rather than in the template**, because `describe`
        # resolves a bundle back to its address and a template filter would
        # hide that round trip per row.
        for rule in rules:
            rule.description = describe(rule)
        return {
            "address": address,
            "rules": rules,
            "rules_allowed": allowed,
            "rules_kept": len(rules),
            "rules_left": max(0, allowed - len(rules)),
            # Two separate questions: whether to explain the number, and
            # whether the explanation ends in a link. See
            # `tiers.more_rules_available`.
            "rules_capped": allowed > 0 and len(rules) >= allowed,
            "more_rules_available": more_rules_available(
                getattr(profile, "permission", 0)
            ),
            "alerts_entitled": allowed > 0,
            # Filtered server-side. `alerts.js` mirrors the subject lists to
            # decide which fields to show, never which a reader may choose.
            "subjects": [choice for choice in Subject.choices if choice[0] in subjects],
            # Whether this tier keeps the page half at all, and how much of it.
            # The page cap is the one that matches the cost; see `tiers`.
            "portfolio_alerts_available": bool(pages),
            "pages_allowed": pages,
            "pages_kept": len(
                {rule.address for rule in rules if rule.subject in PAGE_SUBJECTS} - {""}
            ),
            "directions": Direction.choices,
            "windows": WINDOW_CHOICES,
            # ALGO and the reader's fiat; the form accepts every configured code.
            "units": [unit for unit in UNIT_CHOICES if unit[0] in ("algo", fiat_code)],
            # The modal shows "now" in the reader's fiat; see `alerts.js`.
            "fiat": fiat,
            "widget_id": MANIFEST.id,
            # The public key is not secret: the browser binds a subscription
            # to it. The private one never leaves the server.
            "vapid_public_key": settings.VAPID_PUBLIC_KEY,
            # Whether this deployment can send at all. A fork with no keys
            # still stores rules, and the modal says so rather than offering a
            # button that cannot work.
            "push_configured": push_configured(),
            "native_push_configured": native_push_configured(),
            # Without the shared secret both receiving endpoints refuse every
            # call, so no rule can fire however complete the code is.
            "alerts_live": bool(getattr(settings, "ALERTS_WEBHOOK_SECRET", "")),
            "subscribed_browsers": PushSubscription.objects.filter(user=user).count(),
            "subscribed_phones": NativePushDevice.objects.filter(user=user).count(),
            # Both in ALGO, as every threshold is stored.
            "current_total": published.get("total"),
            # **ALGO per USD, not ALGO's price in USD.** `priceusdc` is how
            # much ALGO one dollar buys - about 4 when ALGO is $0.25 - and the
            # name says the direction on purpose. Nothing converts a threshold
            # with it; the modal shows the reader the other currency.
            "algo_per_usd": published.get("priceusdc"),
        }

    def toolbar_context(self, address):
        """Return the small per-reader context used by the toolbar poll.

        The count endpoint must not load the published price payload or describe
        every rule just to refresh one badge.

        :param address: the bundle or address shown by the toolbar
        :type address: str
        :return: dict
        """
        profile = getattr(self.request.user, "profile", None)
        allowed = rules_allowed(getattr(profile, "permission", 0))
        kept = AlertRule.objects.filter(user=self.request.user, active=True).count()
        return {
            "address": address,
            "alerts_bundle": address,
            "alerts_entitled": allowed > 0,
            "alerts_kept": kept,
            "alerts_left": max(0, allowed - kept),
        }


@method_decorator(never_cache, name="dispatch")
class AlertsView(WidgetAccessMixin, AlertsContextMixin, TemplateView):
    """Render the alerts modal for an address or bundle page.

    Loaded on demand rather than shipped with every address page: the rule list
    is per-reader and changes as they edit it, so fetching it when the modal
    opens is both smaller and fresher than rendering it into the partial that
    carries the button.

    :var template_name: relative path to the Django template
    :var manifest: this widget's parsed manifest
    """

    template_name = "alerts/modal.html"
    manifest = MANIFEST
    bundle = None
    addresses = None

    def get_context_data(self, *args, **kwargs):
        """Expose the reader's rules and the form's choices.

        :return: dict
        """
        context = super().get_context_data(*args, **kwargs)
        context.update(self.alerts_context(self.bundle))
        # `?asset_id=&asset_unit=`: opened from a watchlist row, a price rule.
        asset_id = str(self.request.GET.get("asset_id", ""))
        if asset_id.isdecimal() and len(asset_id) <= 20:
            context["form"] = AlertRuleForm(
                initial={
                    "subject": Subject.ASA_PRICE,
                    "asset_id": int(asset_id),
                    "asset_unit": str(self.request.GET.get("asset_unit", ""))[:32],
                },
                user=self.request.user,
                address=self.page,
            )
        return context

    def test_func(self):
        """Resolve bundle/addresses from the URL and apply the manifest gate.

        The manifest admits any authenticated profile; what a tier buys is how
        many rules may be kept. Gating the widget on the tier would render
        nothing for a reader who should be seeing an upgrade prompt.

        :return: Boolean
        """
        url_path = self.kwargs["page"].upper()
        self.bundle, self.addresses = bundle_and_addresses_from_path(
            url_path, force_bundle=True
        )
        return self.manifest_test_func(len(self.addresses.split(" ")))


@method_decorator(never_cache, name="dispatch")
class AlertsCountView(WidgetAccessMixin, AlertsContextMixin, View):
    """Refresh the per-reader alert toolbar without opening its modal."""

    manifest = MANIFEST

    def get(self, request, *args, **kwargs):
        """Return the current toolbar markup for htmx to replace.

        :return: :class:`django.http.HttpResponse`
        """
        return HttpResponse(
            render_to_string(
                "alerts/_toolbar.html",
                self.toolbar_context(self.bundle),
                request=request,
            )
        )

    def test_func(self):
        """Resolve the page and apply the manifest gate.

        :return: Boolean
        """
        url_path = self.kwargs["page"].upper()
        self.bundle, self.addresses = bundle_and_addresses_from_path(
            url_path, force_bundle=True
        )
        return self.manifest_test_func(len(self.addresses.split(" ")))


@method_decorator(never_cache, name="dispatch")
class AlertsRulesView(WidgetAccessMixin, AlertsContextMixin, View):
    """Create a rule, and return the list it joined.

    **Returns markup rather than JSON**, because the caller is htmx swapping the
    list in place. A JSON endpoint would need a second renderer in JavaScript
    for a list the server already knows how to draw.

    :var manifest: this widget's parsed manifest
    """

    manifest = MANIFEST
    bundle = None
    addresses = None

    def post(self, request, *args, **kwargs):
        """Validate and store, then re-render the list.

        :return: :class:`django.http.HttpResponse`
        """
        form = AlertRuleForm(
            request.POST,
            user=request.user,
            address=self.page,
            purchase_hidden=purchase_hidden(request),
        )
        if form.is_valid():
            form.save()
            status = 200
        else:
            # 422 rather than 400: the request was well-formed and the values
            # were not, which is what htmx's own error handling distinguishes.
            status = 422
        context = self.alerts_context(self.bundle)
        context["form"] = (
            form
            if not form.is_valid()
            else AlertRuleForm(user=request.user, address=self.page)
        )
        return self._render(request, context, status)

    def _render(self, request, context, status):
        """Render the panel that htmx swaps in.

        :return: :class:`django.http.HttpResponse`
        """
        return HttpResponse(
            render_to_string("alerts/_panel.html", context, request=request),
            status=status,
        )

    def test_func(self):
        """Resolve the page and apply the manifest gate.

        :return: Boolean
        """
        url_path = self.kwargs["page"].upper()
        self.bundle, self.addresses = bundle_and_addresses_from_path(
            url_path, force_bundle=True
        )
        return self.manifest_test_func(len(self.addresses.split(" ")))


@method_decorator(never_cache, name="dispatch")
class AlertsRuleEditView(WidgetAccessMixin, AlertsContextMixin, View):
    """Load one of the reader's own rules into the form, or apply the change.

    **Scoped to `request.user` in the lookup**, like the delete beside it: a
    rule id is a guessable integer, and fetching by id then comparing owners is
    one forgotten line away from letting anybody edit anybody's alerts.

    `GET` re-renders the panel with the form bound to the rule; `POST` applies
    it. Both answer with the panel, because that is what htmx swaps and what
    every other mutation here returns.

    :var manifest: this widget's parsed manifest
    """

    manifest = MANIFEST
    bundle = None
    addresses = None

    def _rule(self, request):
        return get_object_or_404(AlertRule, pk=self.kwargs["pk"], user=request.user)

    def get(self, request, *args, **kwargs):
        """Put the rule in the form so the reader can change it.

        :return: :class:`django.http.HttpResponse`
        """
        rule = self._rule(request)
        context = self.alerts_context(self.bundle)
        context["form"] = AlertRuleForm(
            initial={
                "subject": rule.subject,
                "direction": rule.direction,
                # Trailing zeros stripped: the column is `decimal_places=10`, so
                # the stored value renders as "100.0000000000" in the input.
                "threshold": plain_threshold(rule.threshold),
                "asset_id": rule.asset_id,
                # **Both units, or an edit silently rewrites the rule.** Without
                # `threshold_unit` the template falls back to "algo" and a USD
                # rule changes what it means; without `asset_unit` the saved
                # name is blanked and the notification loses it.
                "threshold_unit": rule.threshold_unit,
                "asset_unit": rule.asset_unit,
                "window_seconds": rule.window_seconds,
            },
            user=request.user,
            address=self.page,
            instance=rule,
        )
        context["editing"] = rule
        # The rule's own unit stays on offer, as a USD rule kept by a EUR reader.
        context["units"] = [
            unit
            for unit in UNIT_CHOICES
            if unit in context["units"] or unit[0] == rule.threshold_unit
        ]
        return HttpResponse(
            render_to_string("alerts/_panel.html", context, request=request)
        )

    def post(self, request, *args, **kwargs):
        """Apply the change, or answer with what was wrong.

        :return: :class:`django.http.HttpResponse`
        """
        rule = self._rule(request)
        was_price_rule = rule.subject in PRICED_SUBJECTS
        form = AlertRuleForm(
            request.POST,
            user=request.user,
            address=self.page,
            instance=rule,
            purchase_hidden=purchase_hidden(request),
        )
        if form.is_valid():
            form.save()
            # The page cannot change, but the assets can: an edit may add the
            # first price rule for an asset, or remove the last.
            if was_price_rule or form.cleaned_data["subject"] in PRICED_SUBJECTS:
                publish_assets()
            publish_page(rule.address)
            status = 200
        else:
            status = 422

        context = self.alerts_context(self.bundle)
        if form.is_valid():
            context["form"] = AlertRuleForm(user=request.user, address=self.page)
        else:
            context["form"] = form
            # Still editing: a rejected change must come back on the same rule
            # rather than turning into a new one the reader did not ask for.
            context["editing"] = rule
        return HttpResponse(
            render_to_string("alerts/_panel.html", context, request=request),
            status=status,
        )

    def test_func(self):
        """Resolve the page and apply the manifest gate.

        :return: Boolean
        """
        url_path = self.kwargs["page"].upper()
        self.bundle, self.addresses = bundle_and_addresses_from_path(
            url_path, force_bundle=True
        )
        return self.manifest_test_func(len(self.addresses.split(" ")))


@method_decorator(never_cache, name="dispatch")
class AlertsRuleDeleteView(WidgetAccessMixin, AlertsContextMixin, View):
    """Remove one of the reader's own rules.

    **Scoped to `request.user` in the lookup itself**, not checked afterwards.
    A rule id is a guessable integer, so fetching by id and then comparing
    owners is one forgotten line away from letting anybody delete anybody's
    alerts. `get_object_or_404(..., user=request.user)` cannot be forgotten
    that way: the wrong reader gets a 404, which is also the right answer.

    :var manifest: this widget's parsed manifest
    """

    manifest = MANIFEST
    bundle = None
    addresses = None

    def post(self, request, *args, **kwargs):
        """Delete the named rule and re-render the list.

        :return: :class:`django.http.HttpResponse`
        """
        rule = get_object_or_404(AlertRule, pk=self.kwargs["pk"], user=request.user)
        address = rule.address
        was_price_rule = rule.subject in PRICED_SUBJECTS
        rule.delete()
        # **The rule's own page, not this view's bundle.** The modal lists
        # every rule the reader keeps, so a rule may be deleted from somewhere
        # else entirely - publishing `self.bundle` would leave the real page in
        # `lvr` with no rules and take out one that still has some.
        publish_page(address)
        # **Recomputed, not decremented**: the asset may still be named by
        # somebody else's rule.
        if was_price_rule:
            publish_assets()
        context = self.alerts_context(self.bundle)
        context["form"] = AlertRuleForm(user=request.user, address=self.page)
        return HttpResponse(
            render_to_string("alerts/_panel.html", context, request=request)
        )

    def test_func(self):
        """Resolve the page and apply the manifest gate.

        :return: Boolean
        """
        url_path = self.kwargs["page"].upper()
        self.bundle, self.addresses = bundle_and_addresses_from_path(
            url_path, force_bundle=True
        )
        return self.manifest_test_func(len(self.addresses.split(" ")))


def text_body(request):
    """Return the JSON object of `request`, or None if a field isn't usable text.

    :param request: the incoming request
    :return: dict or None
    """
    try:
        body = json.loads(request.body or "{}")
    except ValueError:
        return None
    if not isinstance(body, dict) or not isinstance(body.get("keys") or {}, dict):
        return None

    sent = [body.get(name) for name in ("endpoint", "token", "platform")]
    sent += (body.get("keys") or {}).values()
    texts = all(value is None or is_storable_text(value) for value in sent)
    return body if texts else None


@method_decorator(never_cache, name="dispatch")
class AlertsSubscribeView(WidgetAccessMixin, View):
    """Record the browser a reader wants notified on.

    **The browser decides the endpoint, not us.** `PushManager.subscribe()`
    returns a URL at Apple, Google or Mozilla plus the keys to encrypt for it;
    all this does is store what it was handed, against the reader who is signed
    in.

    **`update_or_create` on the endpoint, not `create`.** A browser re-sends the
    same subscription on every visit, so creating would either fail on the
    unique constraint or pile up rows. Keying on the endpoint also re-homes a
    subscription when a shared machine changes hands: the row follows the
    endpoint to whoever is signed in now, which is the only answer that does not
    send one reader's alerts to another.

    :var manifest: this widget's parsed manifest
    """

    manifest = MANIFEST

    def post(self, request, *args, **kwargs):
        """Store or refresh this browser's subscription.

        :return: :class:`django.http.JsonResponse`
        """
        body = text_body(request)
        if body is None:
            return JsonResponse({"error": "Malformed subscription."}, status=400)

        endpoint = body.get("endpoint") or ""
        keys = body.get("keys") or {}
        if not endpoint or not keys.get("p256dh") or not keys.get("auth"):
            return JsonResponse({"error": "Incomplete subscription."}, status=400)

        # What the columns hold.
        if len(endpoint) > 500 or max(map(len, (keys["p256dh"], keys["auth"]))) > 255:
            return JsonResponse({"error": "Incomplete subscription."}, status=400)

        PushSubscription.objects.update_or_create(
            endpoint=endpoint,
            defaults={
                "user": request.user,
                "p256dh": keys["p256dh"],
                "auth": keys["auth"],
                # Truncated rather than validated: it is never parsed, so its
                # only requirement is fitting the column.
                "user_agent": request.META.get("HTTP_USER_AGENT", "")[:300],
            },
        )
        return JsonResponse({"ok": True})

    def test_func(self):
        """Any authenticated profile may register a browser.

        The tier bands how many *rules* may be kept, not how many devices a
        reader signs in on - so this is the manifest gate and nothing more.

        :return: Boolean
        """
        return self.manifest_test_func(1)


@method_decorator(never_cache, name="dispatch")
class AlertsUnsubscribeView(WidgetAccessMixin, View):
    """Forget a browser, at that browser's request.

    **Scoped to the reader in the delete itself**, like the rule delete beside
    it: an endpoint is a long opaque string rather than a guessable integer, but
    scoping costs nothing and means a leaked endpoint cannot be used to
    unsubscribe somebody else.

    :var manifest: this widget's parsed manifest
    """

    manifest = MANIFEST

    def post(self, request, *args, **kwargs):
        """Remove this browser's subscription.

        :return: :class:`django.http.JsonResponse`
        """
        body = text_body(request)
        if body is None:
            return JsonResponse({"error": "Malformed request."}, status=400)

        PushSubscription.objects.filter(
            user=request.user, endpoint=body.get("endpoint") or ""
        ).delete()
        # Idempotent: unsubscribing twice, or after the row was removed as
        # gone, is not an error to report back.
        return JsonResponse({"ok": True})

    def test_func(self):
        """Any authenticated profile may remove their own browser.

        :return: Boolean
        """
        return self.manifest_test_func(1)


@method_decorator(never_cache, name="dispatch")
class AlertsDeviceRegisterView(WidgetAccessMixin, View):
    """Record the phone running the app that a reader wants notified.

    `update_or_create` on the token re-homes it to whoever is signed in now.
    """

    manifest = MANIFEST

    def post(self, request, *args, **kwargs):
        """Store or refresh this phone's FCM token.

        :return: :class:`django.http.JsonResponse`
        """
        body = text_body(request)
        if body is None:
            return JsonResponse({"error": "Malformed device."}, status=400)

        token = body.get("token") or ""
        platform = body.get("platform") or ""
        app_version = str(body.get("app_version") or "")[:30]
        if not token or len(token) > 500 or platform not in NativePlatform.values:
            return JsonResponse({"error": "Incomplete device."}, status=400)

        NativePushDevice.objects.update_or_create(
            token=token,
            defaults={
                "user": request.user,
                "platform": platform,
                "app_version": app_version if is_storable_text(app_version) else "",
            },
        )
        return JsonResponse({"ok": True})

    def test_func(self):
        """Any authenticated profile may register their phone.

        :return: Boolean
        """
        return self.manifest_test_func(1)


@method_decorator(never_cache, name="dispatch")
class AlertsDeviceUnregisterView(WidgetAccessMixin, View):
    """Remove this phone's FCM token from the signed-in reader."""

    manifest = MANIFEST

    def post(self, request, *args, **kwargs):
        """Delete the token, if it is this reader's.

        :return: :class:`django.http.JsonResponse`
        """
        body = text_body(request)
        if body is None:
            return JsonResponse({"error": "Malformed request."}, status=400)

        NativePushDevice.objects.filter(
            user=request.user, token=body.get("token") or ""
        ).delete()
        return JsonResponse({"ok": True})

    def test_func(self):
        """Any authenticated profile may remove their own phone.

        :return: Boolean
        """
        return self.manifest_test_func(1)


def signature_ok(request):
    """Whether this request carries our signature over exactly this body.

    **Three things, and each is a way this goes wrong quietly.**

    `compare_digest` rather than `==`, because a signature is the one place a
    timing comparison stops being theoretical.

    The bytes as received, never a re-serialisation: signing a parsed-and-
    re-encoded body is how a check comes to pass for a payload nobody sent.

    **An unset secret rejects.** The router monitor this copies signs only when
    it has a secret, which is right for a monitor and wrong here - without this
    branch, a deployment that had not configured one would expose an endpoint
    anybody could post rule firings to, and readers would be notified of things
    that never happened.

    :param request: the incoming request
    :return: Boolean
    """
    secret = getattr(settings, "ALERTS_WEBHOOK_SECRET", "")
    if not secret:
        logger.warning("alerts webhook called with no secret configured")
        return False
    offered = request.META.get(SIGNATURE_HEADER, "")
    expected = (
        "sha256=" + hmac.new(secret.encode(), request.body, hashlib.sha256).hexdigest()
    )
    return hmac.compare_digest(offered, expected)


@method_decorator(csrf_exempt, name="dispatch")
@method_decorator(never_cache, name="dispatch")
class AlertsRepricedView(View):
    """The engine saying a page it watches has moved.

    **No `WidgetAccessMixin`, and that is deliberate.** Every other view here is
    reached by a signed-in reader; this one is reached by the engine, which has
    no session and no user. Its credential is the signature over its body, and
    mixing the two gates would mean a machine caller needing a login.

    **It carries a trigger, not an answer.** The body says which page was
    re-priced; the numbers come from the Redis both projects already share, and
    the rules and their fire state never leave this database. See
    `notifications/DESIGN.md`.
    """

    def post(self, request, *args, **kwargs):
        """Evaluate the named page and notify whoever is owed an alert.

        :return: :class:`django.http.JsonResponse`
        """
        if not signature_ok(request):
            # 403 rather than 401: there is no authentication to retry with,
            # and a WWW-Authenticate header would invite one.
            return JsonResponse({"error": "Bad signature."}, status=403)

        try:
            body = json.loads(request.body or "{}")
        except ValueError:
            return JsonResponse({"error": "Malformed body."}, status=400)

        page = body.get("page") or ""
        if not page:
            return JsonResponse({"error": "No page named."}, status=400)

        payload = payload_for(page)
        if payload is None:
            # The pass re-priced this page and published nothing readable.
            # Not the engine's fault to report back, but the shape of a Redis
            # problem, so it is logged.
            logger.warning("alerts: nothing published for %s", page)
            return JsonResponse({"ok": True, "fired": 0, "notified": 0})

        fired, skipped = evaluate_page(page, payload)
        if skipped:
            logger.info(
                "alerts: %s rule(s) on %s not evaluated here; see SKIPPED",
                skipped,
                page,
            )

        notified = _notify_all(fired, f"/{page}")
        return JsonResponse({"ok": True, "fired": len(fired), "notified": notified})


def _body_for(rule):
    """Return the notification body for a rule that has just fired.

    :param rule: the rule, carrying `depth_algo` when the engine sent one
    :type rule: :class:`widgets.inhouse.alerts.models.AlertRule`
    :return: str
    """
    said = describe(rule)
    depth = disclosure(getattr(rule, "depth_algo", None))
    return f"{said} · {depth}" if depth else said


def push_language(user):
    """Return the language to write `user`'s notifications in: the profile's, else the site default.

    :param user: the reader a rule belongs to
    :return: str
    """
    code = getattr(getattr(user, "profile", None), "language", "")
    return code if code in offered_codes() else settings.LANGUAGE_CODE


def _notify_all(fired, url):
    """Send one notification per fired rule and return how many landed.

    :param fired: the rules that crossed
    :type fired: list
    :param url: where the notification should open
    :type url: str
    :return: int
    """
    notified = 0
    for rule in fired:
        with translation.override(push_language(rule.user)):
            payload = {
                "title": "ASA Stats",
                # The liquidity behind the price, so a reader can judge a
                # move that came out of a shallow pool. See
                # `display.disclosure`. Absent for any subject that is not an
                # asset price, and when the engine sent no depth.
                "body": _body_for(rule),
                # Per rule: a shared tag collapses two alerts on one page into
                # the last one.
                "tag": f"alert-{rule.pk}",
                "url": url,
            }
        notified += notify(rule.user, payload)
    return notified


@method_decorator(csrf_exempt, name="dispatch")
@method_decorator(never_cache, name="dispatch")
class AlertsPricedView(View):
    """The engine handing over the prices of the assets rules name.

    **The one endpoint here whose body is an answer rather than a trigger.**
    `AlertsRepricedView` names a page and the numbers are read from the Redis
    both projects share; an asset's price is not there. It lives in the engine's
    *primary* cache, which the website has no client for - so the price arrives
    in the body, and the signature over that body is the only thing making it
    trustworthy. See `notifications/DESIGN.md`.

    The caller is the engine's periodic huey task, which reads which assets to
    price from `lvra` - published by `population.publish_assets`.
    """

    def post(self, request, *args, **kwargs):
        """Evaluate every `asa_price` rule these prices touch.

        :return: :class:`django.http.JsonResponse`
        """
        if not signature_ok(request):
            return JsonResponse({"error": "Bad signature."}, status=403)

        try:
            body = json.loads(request.body or "{}")
        except ValueError:
            return JsonResponse({"error": "Malformed body."}, status=400)

        prices = body.get("prices")
        if not isinstance(prices, dict):
            return JsonResponse({"error": "No prices sent."}, status=400)

        # **Keys arrive as strings and the rules store integers.** JSON has no
        # integer keys, so `prices.get(rule.asset_id)` would miss every asset
        # silently, which reads exactly like "nothing moved".
        readings = {}
        for key, value in prices.items():
            try:
                readings[int(key)] = None if value is None else float(value)
            except (TypeError, ValueError):
                logger.warning("alerts: unusable price for asset %r", key)

        # **Optional, because the two repos sync separately.** An engine that
        # has not caught up sends no `depths` and every price rule still fires.
        # Same reason it is a second map rather than a richer `prices`.
        # `rate` is ALGO per USD, for a rule written in dollars: the page
        # subjects read it from the payload, and this call has no other source.
        algo_per_usd = body.get("algo_per_usd")

        depths = {}
        for key, value in (body.get("depths") or {}).items():
            try:
                depths[int(key)] = float(value)
            except (TypeError, ValueError):
                logger.warning("alerts: unusable depth for asset %r", key)

        record_depths(depths)
        fired = evaluate_prices(readings, depths=depths, algo_per_usd=algo_per_usd)
        notified = _notify_all(fired, "/")
        return JsonResponse(
            {
                "ok": True,
                "assets": len(readings),
                "fired": len(fired),
                "notified": notified,
            }
        )
