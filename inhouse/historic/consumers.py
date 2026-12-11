"""Module containing historic widget's websocket consumers."""

import json
from datetime import UTC, datetime

from asgiref.sync import sync_to_async
from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncWebsocketConsumer
from django.conf import settings
from django.core.exceptions import ValidationError
from django.template.loader import get_template, render_to_string
from django.utils import formats, translation
from rest_framework.exceptions import ValidationError as ApiValidationError

from api.client import engine_request
from api.widgets import bundle_and_addresses_from_path
from core.helpers import may_view_bundle
from languages.services import language_from_scope
from utils.fiat import USD_FIAT, fiat_for_user
from widgethost.manifest import can_access

from .charts import consolidated_view_charts_from_assets_data
from .helpers import check_chart_period, group_name_from_bundle
from .manifest import MANIFEST
from .structs import UpdateStatus, ViewStatus
from .wire import deserialize_assets_data

# Rows per WebSocket frame when streaming the assets section. Frames must stay
# under Daphne's payload cap (default 1 MiB); NFT rows are the heavy ones
# (thumbnail + attributes + description), so they batch smaller. Tune to taste.
HISTORIC_ASSETS_BATCH = {"asa": 40, "nft": 8, "noteval": 40}


def _preferred_explorer_for_user(user):
    """Return the user's preferred explorer key, or ``""`` for anonymous users.

    Runs in a sync context (touches the profile row). An empty string lets the
    ``assets.html`` explorer tags fall back to the default provider, so the
    widget degrades to Allo when there is no authenticated viewer.

    :param user: the consumer scope's user (possibly anonymous/None)
    :return: explorer key or empty string
    :rtype: str
    """
    if user is None or not getattr(user, "is_authenticated", False):
        return ""
    profile = getattr(user, "profile", None)
    if profile is None:
        return ""
    return profile.preferred_explorer_or_default()


def _snapshot_fiat(user, rates):
    """Return the reader's fiat at a snapshot's own rate, USD where it has none.

    Runs in a sync context (touches the profile row).

    :param user: the consumer scope's user (possibly anonymous/None)
    :param rates: fiat per USD on the snapshot's date, keyed by code
    :type rates: dict
    :return: dict
    """
    fiat = fiat_for_user(user)
    rate = (rates or {}).get(fiat["code"])
    if fiat["code"] == "USD" or not rate:
        return dict(USD_FIAT)
    return {**fiat, "rate": rate}


def _restore_event_phase_keys(events):
    """Restore integer phase keys lost when the events endpoint serialized to JSON.

    The engine builds each address record with integer phase keys, but JSON
    transport stringifies them; this converts them back so ``UpdateStatus`` and
    the finished-state check operate as before. Non-mapping entries (``bundle``,
    ``addresses``) are passed through untouched.

    :param events: events mapping as decoded from the engine JSON response
    :type events: dict
    :return: dict
    """
    return {
        key: (
            {int(phase): values for phase, values in value.items()}
            if isinstance(value, dict)
            else value
        )
        for key, value in events.items()
    }


def _trigger_id(message):
    """Return the id of the form htmx 4's ``hx-ws:send`` sent `message` from.

    :param message: decoded message; ``headers["HX-Source"]`` is ``"tag#id"``
    :type message: dict
    :return: str
    """
    return (message.get("headers") or {}).get("HX-Source", "").partition("#")[2]


def _viewable_addresses(user, bundle):
    """Return `bundle`'s addresses if `user` may see its historic data, else "".

    The same gate as `HistoricView`, which a socket client never has to visit.

    :param user: the connecting user
    :type user: :class:`django.contrib.auth.models.User`
    :param bundle: bundle hash found in the socket's URL
    :type bundle: str
    :return: str
    """
    profile = getattr(user, "profile", None)
    if not getattr(user, "is_authenticated", False) or profile is None:
        return ""

    try:
        _, addresses = bundle_and_addresses_from_path(bundle.upper())
    except (ValidationError, ApiValidationError):
        return ""

    allowed = can_access(
        profile.permission, MANIFEST.required_permission, len(addresses.split())
    )
    allowed = allowed and may_view_bundle(user, addresses)
    return addresses if addresses and allowed else ""


def _snapshot_date(data):
    """Return a snapshot's date and time, UTC, in the active language's format.

    English keeps the engine's own text, and so does an answer without a timestamp.

    :param data: engine's answer for the snapshot
    :type data: dict
    :return: str
    """
    timestamp = data.get("timestamp")
    if timestamp is None or (translation.get_language() or "en").startswith("en"):
        return data.get("date")

    moment = datetime.fromtimestamp(timestamp, UTC)
    return f"{formats.date_format(moment, 'DATE_FORMAT')} {moment:%H:%M:%S}"


class HistoricConsumer(AsyncWebsocketConsumer):
    """Websocket consumer for processing bundle/address historic data.

    :var HistoricConsumer.bundle_group_name: historic widget group channel name
    :type HistoricConsumer.bundle_group_name: str
    :var HistoricConsumer.update: custom object carrying update status data and methods
    :type HistoricConsumer.update: :class:`UpdateStatus`
    :var HistoricConsumer.view: custom object carrying view status data and methods
    :type HistoricConsumer.view: :class:`ViewStatus`
    """

    bundle_group_name = None
    bundle = None
    addresses = ""
    language = None
    update = None
    view = None

    async def dispatch(self, message):
        """Handle every event in the reader's language (`languages.services.language_from_scope`)."""
        if self.language is None:
            self.language = await sync_to_async(language_from_scope)(self.scope)
        with translation.override(self.language):
            await super().dispatch(message)

    async def connect(self):
        """Add consumer to group defined from bundle argument and accept connections.

        :var bundle: unique identifier of scope's addresses collection
        :type bundle: str
        """
        bundle = self.scope["url_route"]["kwargs"]["bundle"]
        self.addresses = await database_sync_to_async(_viewable_addresses)(
            self.scope.get("user"), bundle
        )
        if not self.addresses:
            return await self.close()

        self.bundle = bundle
        self.bundle_group_name = group_name_from_bundle(bundle)

        await self.channel_layer.group_add(self.bundle_group_name, self.channel_name)
        await self.accept()

        await self._load_statuses(bundle)

        await self.historic_process_altogether({"message": {"bundle": bundle}})

    async def disconnect(self, close_code):
        """Disconnect consumer from bundle group.

        :var close_code: unique code of the event that caused connection closing
        :type close_code: int
        """
        if self.bundle_group_name is None:  # refused
            return

        await self.channel_layer.group_discard(self.bundle_group_name, self.channel_name)

    async def receive(self, text_data):
        """Parse provided `text_data` and call routine related to message type.

        :param text_data: stringified message's data object
        :type text_data: str
        :var message: processing message data sent by htmx
        :type message: dict
        """
        message = json.loads(text_data)
        trigger = _trigger_id(message)
        if trigger == "id-process":
            await self._initiate_update(message)

        elif trigger == "id-view" and message.get("type") == "zoom":
            await self._change_period(message)

        elif trigger in ("id-reset-bars", "id-reset-candles"):
            await self._process_for_period(None)

        elif trigger == "id-show" and message.get("type") == "show":
            await self._process_for_timestamp(message)

    # # PROCESSING
    async def _change_period(self, message):
        """Calculate and send new charts data based on range received from browser.

        `check_chart_period` function returns either the original period or
        adjusted one that doesn't exceed the maximum available zoom.

        :param message: chart zoom message data sent by htmx
        :type message: dict
        :var x_min: sender's chart x-axis minimum value
        :type x_min: int
        :var x_max: sender's chart x-axis maximum value
        :type x_max: int
        :var period: current chart's minimum and maximum timestamps
        :type period: two-tuple
        """
        if self.view is None:
            return True

        x_min, x_max = self.view.x_axis_boundaries(
            message.get("x-min"), message.get("x-max")
        )

        if not self.view.is_range_changed(x_min, x_max):
            return True

        period = self.view.period_for_range(x_min, x_max)

        period = check_chart_period(period)

        await self.channel_layer.group_send(
            self.bundle_group_name,
            {"type": "historic.lock_interaction", "message": {"locked": True}},
        )
        await self._process_for_period(period)

    async def _initiate_update(self, message):
        """Start bundle historic data processing configured from provided message.

        :param message: processing message data sent by htmx
        :type message: dict
        """
        # The browser's own values would choose the engine path and what is processed.
        message = {**message, "bundle": self.bundle, "addresses": self.addresses}
        self.update = UpdateStatus(message)
        await sync_to_async(engine_request, thread_sensitive=False)(
            "historic:process",
            "POST",
            f"/api/v2/historic/{self.bundle}/process/",
            MANIFEST.engine_endpoints,
            json=message,
        )
        await self.channel_layer.group_send(
            self.bundle_group_name,
            {
                "type": "historic.processing",
                "message": self.update.template_context(),
            },
        )
        await self.channel_layer.group_send(
            self.bundle_group_name,
            {"type": "historic.lock_interaction", "message": {"locked": True}},
        )

    async def _load_statuses(self, bundle):
        """Load processing statuses from the engine for `bundle` and update UI.

        :param bundle: unique identifier of addresses collection
        :type bundle: str
        :var response: engine events endpoint response
        :type response: :class:`requests.Response`
        :var events: collection of bundle's phases and processing statuses
        :type events: dict
        """
        response = await sync_to_async(engine_request, thread_sensitive=False)(
            "historic:events",
            "GET",
            f"/api/v2/historic/{bundle}/events/",
            MANIFEST.engine_endpoints,
        )
        events = _restore_event_phase_keys(response.json())
        if events:
            self.update = UpdateStatus(events)
            await self.channel_layer.group_send(
                self.bundle_group_name,
                {
                    "type": "historic.processing",
                    "message": self.update.template_context(events=events),
                },
            )
            if events.get(bundle, {}).get(-1, {}).get("state") != "finished":
                await self.channel_layer.group_send(
                    self.bundle_group_name,
                    {"type": "historic.lock_interaction", "message": {"locked": True}},
                )

    async def _process_for_period(self, period):
        """Request charts data for provided `period` from the engine and send it.

        :param period: chart's minimum and maximum timestamps
        :type period: two-tuple
        :var response: engine evaluate endpoint response
        :type response: :class:`requests.Response`
        :var data: render-ready charts payload or a show-update marker
        :type data: dict
        """
        response = await sync_to_async(engine_request, thread_sensitive=False)(
            "historic:evaluate",
            "POST",
            f"/api/v2/historic/{self.view.bundle}/evaluate/",
            MANIFEST.engine_endpoints,
            json={"period": period},
        )
        data = response.json()
        if data.get("type") == "show_update":
            await self.channel_layer.group_send(
                self.bundle_group_name,
                {"type": "historic.lock_no_blur", "message": {"locked": False}},
            )
            return await self.send(text_data=json.dumps({"type": "show_update"}))

        self.view.record_timestamps(data["extended_timestamps"])
        if period is None:
            self.view.reset_current_range()

        # the bars' labels are English; historic.js writes them from the timestamps
        charts_data = {**data["charts_data"], "timestamps": data["extended_timestamps"]}
        await self.send(
            text_data=json.dumps({"type": "update_charts", "data": charts_data})
        )
        await self.channel_layer.group_send(
            self.bundle_group_name,
            {"type": "historic.lock_interaction", "message": {"locked": False}},
        )

    async def _process_for_timestamp(self, message):
        """Evaluate a timestamp and stream its assets section in OOB fragments.

        The engine returns render-ready assets data. Rather than send the whole
        section as one frame (which exceeds Daphne's ~1 MiB payload cap for large
        portfolios), the scaffold is sent first, then each section is appended in
        small ``hx-swap-oob`` batches, bracketed by ``assets_begin`` /
        ``assets_end`` control messages so the client runs its one-time init once,
        after every fragment has arrived.

        :param message: show timestamp message data sent by htmx
        :type message: dict
        :var timestamp: seconds since epoch point in time to process data for
        :type timestamp: int
        :var response: engine timestamp endpoint response
        :type response: :class:`requests.Response`
        :var data: render-ready assets context or a show-update marker
        :type data: dict
        :var assets_data: assets data rebuilt into display structs
        :type assets_data: dict
        :var context: template context shared by the scaffold and the batches
        :type context: dict
        """
        timestamp = self.view.timestamp_for_x(message.get("x-val"))

        await self.channel_layer.group_send(
            self.bundle_group_name,
            {"type": "historic.lock_no_blur", "message": {"locked": True}},
        )

        response = await sync_to_async(engine_request, thread_sensitive=False)(
            "historic:timestamp",
            "POST",
            f"/api/v2/historic/{self.view.bundle}/timestamp/",
            MANIFEST.engine_endpoints,
            json={"timestamp": timestamp},
        )
        data = response.json()
        if data.get("type") == "show_update":
            await self.channel_layer.group_send(
                self.bundle_group_name,
                {"type": "historic.lock_no_blur", "message": {"locked": False}},
            )
            return await self.send(text_data=json.dumps({"type": "show_update"}))

        assets_data = deserialize_assets_data(data["data"])
        consolidated = consolidated_view_charts_from_assets_data(assets_data)
        preferred_explorer = await sync_to_async(_preferred_explorer_for_user)(
            self.scope.get("user")
        )
        snapshot_fiat = await sync_to_async(_snapshot_fiat)(
            self.scope.get("user"), data.get("fiat_rates")
        )
        context = {
            **data,
            "data": assets_data,
            **consolidated,
            "date": _snapshot_date(data),
            "label": message.get("label"),
            "base_cdn_url": settings.BASE_CDN_URL,
            "preferred_explorer": preferred_explorer,
            "snapshot_fiat": snapshot_fiat,
        }

        await self.send(text_data=json.dumps({"type": "assets_begin"}))
        await self._stream_assets(context, assets_data)
        await self.send(text_data=json.dumps({"type": "assets_end"}))

        await self.channel_layer.group_send(
            self.bundle_group_name,
            {"type": "historic.lock_no_blur", "message": {"locked": False}},
        )

    async def _stream_assets(self, context, assets_data):
        """Send the assets scaffold, then each section in OOB-append batches.

        The scaffold (``#scaffold``) replaces ``#id-assets`` and carries the chart
        data plus the empty target lists ``#id-asa-list`` / ``#id-nft-list`` /
        ``#id-noteval-list``. Each batch partial renders a
        ``<ul id="...-list" hx-swap-oob="beforeend">`` whose rows htmx appends to
        the matching list.

        :param context: base template context (charts, totals, label, cdn, explorer)
        :type context: dict
        :param assets_data: assets data rebuilt into display structs
        :type assets_data: dict
        :var size: number of rows per frame for the current section
        :type size: int
        :var items: section rows awaiting render
        :type items: list
        """
        await self.send(
            text_data=render_to_string("historic/assets.html#scaffold", context)
        )
        for section, partial in (
            ("asa", "asa_batch"),
            ("nft", "nft_batch"),
            ("noteval", "noteval_batch"),
        ):
            size = HISTORIC_ASSETS_BATCH[section]
            items = assets_data.get(section) or []
            for start in range(0, len(items), size):
                await self.send(
                    text_data=render_to_string(
                        f"historic/assets.html#{partial}",
                        {**context, "items": items[start : start + size]},
                    )
                )

    # # BROADCASTING
    async def historic_process_altogether(self, event):
        """Process and emit fully zoomed-out charts data for bundle.

        :param event: processing status message data
        :type event: dict
        :var bundle: unique identifier of scope's addresses collection
        :type bundle: str
        """
        bundle = event["message"]["bundle"]

        self.view = ViewStatus(bundle)

        await self._process_for_period(None)

    async def historic_lock_interaction(self, event):
        """Send "lock_interaction" message to the channel with the locked argument.

        :param event: message holding locked value
        :type event: dict
        """
        await self.send(
            text_data=json.dumps(
                {"type": "lock_interaction", "locked": event["message"]["locked"]}
            )
        )

    async def historic_lock_no_blur(self, event):
        """Send "lock_no_blur" message to the channel with the locked argument.

        :param event: message holding locked value
        :type event: dict
        """
        await self.send(
            text_data=json.dumps(
                {"type": "lock_no_blur", "locked": event["message"]["locked"]}
            )
        )

    async def historic_locked(self, event):
        """Return rendered HTML indicating that address from provided `event` is locked.

        :param event: processing status message data
        :type event: dict
        :var html: rendered html of the status phase's div
        :type html: str
        """
        html = get_template("historic/address_locked.html").render(
            context={"address": event["message"]["address"]}
        )
        await self.send(text_data=html)

    async def historic_processing(self, event):
        """Render and return HTML of the processing status element.

        :param event: processing status message data
        :type event: dict
        :var html: rendered initial html of the status div
        :type html: str
        """
        html = get_template("historic/processing.html").render(context=event["message"])
        await self.send(text_data=html)

    async def historic_update(self, event):
        """Calculate processing phase value/percentage and return related rendered HTML.

        :param event: processing update status message data
        :type event: dict
        :var phase: historic data fetching/processing phase to update
        :type phase: int
        :var value: percentage of the related phase's finished part
        :type value: int
        :var context: data to render related template segment with
        :type context: dict
        :var html: rendered html of the status phase's div
        :type html: str
        """
        if self.update is None or self.update.check_phase_init(event["message"]):
            return True

        phase, value = self.update.evaluate(event["message"])
        if phase is None:
            return True

        context = {
            "address": event["message"]["address"],
            "phase": phase,
            "value": value,
        }
        html = get_template("historic/update_status.html").render(context=context)
        await self.send(text_data=html)
