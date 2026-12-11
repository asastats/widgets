"""Testing module for :py:mod:`widgets.inhouse.historic.consumers` module."""

import json
import re

import pytest
from asgiref.sync import async_to_sync
from django.conf import settings
from django.template.loader import get_template, render_to_string
from django.utils import translation
from rest_framework.exceptions import ValidationError as ApiValidationError

from widgets.inhouse.historic.consumers import (
    HistoricConsumer,
    _preferred_explorer_for_user,
    _restore_event_phase_keys,
    _snapshot_date,
    _snapshot_fiat,
    _trigger_id,
    _viewable_addresses,
)


def _consumer(mocker):
    """Return a consumer with mocked channel layer and send coroutine."""
    consumer = HistoricConsumer()
    consumer.channel_layer = mocker.AsyncMock()
    consumer.channel_name = "channel"
    consumer.bundle_group_name = "historic_BUNDLE"
    consumer.send = mocker.AsyncMock()
    return consumer


class TestHistoricConsumersPreferredExplorerForUser:
    """Testing class for :py:func:`...consumers._preferred_explorer_for_user`."""

    def test_historic_consumers_user_is_none(self):
        assert _preferred_explorer_for_user(None) == ""

    def test_historic_consumers_user_is_not_authenticated(self, mocker):
        user_mock = mocker.Mock()
        user_mock.is_authenticated = False
        assert _preferred_explorer_for_user(user_mock) == ""

    def test_historic_consumers_user_has_no_profile(self, mocker):
        user_mock = mocker.Mock()
        user_mock.is_authenticated = True
        user_mock.profile = None
        assert _preferred_explorer_for_user(user_mock) == ""

    def test_historic_consumers_user_has_profile_returns_preference(self, mocker):
        user_mock = mocker.Mock()
        user_mock.is_authenticated = True
        profile_mock = mocker.Mock()
        profile_mock.preferred_explorer_or_default.return_value = "allo"
        user_mock.profile = profile_mock
        assert _preferred_explorer_for_user(user_mock) == "allo"
        profile_mock.preferred_explorer_or_default.assert_called_once()


class TestHistoricConsumersRestoreEventPhaseKeys:
    """Testing class for :py:func:`...consumers._restore_event_phase_keys`."""

    def test_historic_consumers_restore_event_phase_keys_functionality(self):
        events = {
            "bundle": "B",
            "addresses": "A1",
            "A1": {"-1": {"state": "finished"}, "0": {"state": 1}},
        }
        restored = _restore_event_phase_keys(events)
        assert restored["A1"][-1] == {"state": "finished"}
        assert restored["A1"][0] == {"state": 1}
        assert restored["bundle"] == "B"


class TestHistoricConsumersReceive:
    """Testing class for :py:meth:`...consumers.HistoricConsumer.receive`."""

    def _route(self, mocker, form_id, method, extra=None):
        consumer = _consumer(mocker)
        target = mocker.patch.object(HistoricConsumer, method)
        message = {"headers": {"HX-Request": "true", "HX-Source": f"form#{form_id}"}}
        if extra:
            message.update(extra)
        async_to_sync(consumer.receive)(json.dumps(message))
        return target

    def test_historic_consumers_receive_routes_process(self, mocker):
        target = self._route(mocker, "id-process", "_initiate_update")
        assert target.called

    def test_historic_consumers_receive_routes_zoom(self, mocker):
        target = self._route(mocker, "id-view", "_change_period", {"type": "zoom"})
        assert target.called

    def test_historic_consumers_receive_routes_reset(self, mocker):
        target = self._route(mocker, "id-reset-bars", "_process_for_period")
        target.assert_called_once_with(None)

    def test_historic_consumers_receive_routes_show(self, mocker):
        target = self._route(
            mocker,
            "id-show",
            "_process_for_timestamp",
            {"type": "show"},
        )
        assert target.called


    def test_historic_consumers_receive_ignores_an_unknown_trigger(self, mocker):
        consumer = _consumer(mocker)
        targets = [
            mocker.patch.object(HistoricConsumer, name)
            for name in (
                "_initiate_update",
                "_change_period",
                "_process_for_period",
                "_process_for_timestamp",
            )
        ]
        message = {"headers": {"HX-Source": "form#id-nothing-here"}}

        async_to_sync(consumer.receive)(json.dumps(message))

        assert not any(target.called for target in targets)

    def test_historic_consumers_receive_ignores_the_htmx_2_shape(self, mocker):
        target = mocker.patch.object(HistoricConsumer, "_initiate_update")
        message = {"HEADERS": {"HX-Trigger": "id-process"}}
        async_to_sync(_consumer(mocker).receive)(json.dumps(message))
        assert not target.called


class TestHistoricConsumersProcessForPeriod:
    """Testing class for :py:meth:`...HistoricConsumer._process_for_period`."""

    def test_historic_consumers_process_for_period_show_update(self, mocker):
        consumer = _consumer(mocker)
        consumer.view = mocker.MagicMock(bundle="BUNDLE")
        engine = mocker.patch("widgets.inhouse.historic.consumers.engine_request")
        engine.return_value.json.return_value = {"type": "show_update"}
        async_to_sync(consumer._process_for_period)((1, 2))
        consumer.send.assert_awaited_once_with(
            text_data=json.dumps({"type": "show_update"})
        )

    def test_historic_consumers_process_for_period_sends_charts(self, mocker):
        consumer = _consumer(mocker)
        consumer.view = mocker.MagicMock(bundle="BUNDLE")
        engine = mocker.patch("widgets.inhouse.historic.consumers.engine_request")
        engine.return_value.json.return_value = {
            "charts_data": {"bar": 1},
            "extended_timestamps": [1, 2, 3],
        }
        async_to_sync(consumer._process_for_period)((1, 2))
        consumer.view.record_timestamps.assert_called_once_with([1, 2, 3])
        consumer.send.assert_awaited_once_with(
            text_data=json.dumps(
                {"type": "update_charts", "data": {"bar": 1, "timestamps": [1, 2, 3]}}
            )
        )

    def test_historic_consumers_process_for_period_resets_on_initial(self, mocker):
        consumer = _consumer(mocker)
        consumer.view = mocker.MagicMock(bundle="BUNDLE")
        engine = mocker.patch("widgets.inhouse.historic.consumers.engine_request")
        engine.return_value.json.return_value = {
            "charts_data": {},
            "extended_timestamps": [],
        }
        async_to_sync(consumer._process_for_period)(None)
        consumer.view.reset_current_range.assert_called_once()


class TestHistoricConsumersProcessForTimestamp:
    """Testing class for :py:meth:`...HistoricConsumer._process_for_timestamp`."""

    def test_historic_consumers_process_for_timestamp_show_update(self, mocker):
        consumer = _consumer(mocker)
        consumer.scope = {"user": mocker.MagicMock()}
        consumer.view = mocker.MagicMock(bundle="BUNDLE")
        consumer.view.timestamp_for_x.return_value = 100
        engine = mocker.patch("widgets.inhouse.historic.consumers.engine_request")
        engine.return_value.json.return_value = {"type": "show_update"}
        render = mocker.patch("widgets.inhouse.historic.consumers.render_to_string")

        async_to_sync(consumer._process_for_timestamp)({"x-val": "100", "label": "ALGO"})

        render.assert_not_called()
        sent = [call.kwargs.get("text_data") for call in consumer.send.call_args_list]
        assert sent == [json.dumps({"type": "show_update"})]

    def test_historic_consumers_process_for_timestamp_streams_assets(self, mocker):
        consumer = _consumer(mocker)
        user = mocker.MagicMock()
        consumer.scope = {"user": user}
        consumer.view = mocker.MagicMock(bundle="BUNDLE")
        consumer.view.timestamp_for_x.return_value = 100
        engine = mocker.patch("widgets.inhouse.historic.consumers.engine_request")
        engine.return_value.json.return_value = {
            "data": {},
            "date": "x",
            "fiat_rates": {"EUR": 0.9},
        }
        assets_data = {"asa": [mocker.MagicMock()], "nft": [], "noteval": []}
        deserialize = mocker.patch(
            "widgets.inhouse.historic.consumers.deserialize_assets_data",
            return_value=assets_data,
        )
        consolidated = mocker.patch(
            "widgets.inhouse.historic.consumers."
            "consolidated_view_charts_from_assets_data",
            return_value={"asachart": {}},
        )
        explorer = mocker.patch(
            "widgets.inhouse.historic.consumers._preferred_explorer_for_user",
            return_value="",
        )
        snapshot = mocker.patch(
            "widgets.inhouse.historic.consumers._snapshot_fiat",
            return_value={"code": "EUR", "rate": 0.9, "symbol": "€"},
        )
        render = mocker.patch(
            "widgets.inhouse.historic.consumers.render_to_string",
            return_value="<div></div>",
        )

        async_to_sync(consumer._process_for_timestamp)({"x-val": "100", "label": "ALGO"})

        # The snapshot's figures convert at the snapshot's own rate.
        snapshot.assert_called_once_with(user, {"EUR": 0.9})
        scaffold = render.call_args_list[0].args[1]
        assert scaffold["snapshot_fiat"] == {"code": "EUR", "rate": 0.9, "symbol": "€"}

        # Engine timestamp result is rebuilt into display structs and charted.
        deserialize.assert_called_once_with({})
        consolidated.assert_called_once_with(assets_data)
        explorer.assert_called_once_with(user)

        # Scaffold plus a batch for the one ASA section are rendered as partials.
        render.assert_any_call("historic/assets.html#scaffold", mocker.ANY)
        render.assert_any_call("historic/assets.html#asa_batch", mocker.ANY)

        # The stream is bracketed by the begin/end control messages, with the
        # rendered fragments in between.
        sent = [call.kwargs.get("text_data") for call in consumer.send.call_args_list]
        assert sent[0] == json.dumps({"type": "assets_begin"})
        assert sent[-1] == json.dumps({"type": "assets_end"})
        assert "<div></div>" in sent


class TestHistoricConsumersSnapshotFiat:
    """Testing class for :py:func:`...consumers._snapshot_fiat`."""

    EUR = {"code": "EUR", "rate": 0.85, "symbol": "€"}

    def test_historic_consumers_snapshot_fiat_at_the_snapshot_rate(self, mocker):
        mocker.patch(
            "widgets.inhouse.historic.consumers.fiat_for_user", return_value=self.EUR
        )
        assert _snapshot_fiat("user", {"EUR": 0.9}) == {
            "code": "EUR",
            "rate": 0.9,
            "symbol": "€",
        }

    def test_historic_consumers_snapshot_fiat_without_its_rate_is_usd(self, mocker):
        mocker.patch(
            "widgets.inhouse.historic.consumers.fiat_for_user", return_value=self.EUR
        )
        assert _snapshot_fiat("user", {})["code"] == "USD"
        assert _snapshot_fiat("user", None)["rate"] == 1.0

    def test_historic_consumers_snapshot_fiat_for_a_usd_reader(self, mocker):
        mocker.patch(
            "widgets.inhouse.historic.consumers.fiat_for_user",
            return_value={"code": "USD", "rate": 1.0, "symbol": "$"},
        )
        assert _snapshot_fiat("user", {"EUR": 0.9})["code"] == "USD"


class TestHistoricConsumersBroadcasting:
    """Testing class for the consumer broadcasting handlers."""

    def test_historic_consumers_lock_interaction_sends(self, mocker):
        consumer = _consumer(mocker)
        async_to_sync(consumer.historic_lock_interaction)({"message": {"locked": True}})
        consumer.send.assert_awaited_once_with(
            text_data=json.dumps({"type": "lock_interaction", "locked": True})
        )

    def test_historic_consumers_lock_no_blur_sends(self, mocker):
        consumer = _consumer(mocker)
        async_to_sync(consumer.historic_lock_no_blur)({"message": {"locked": False}})
        consumer.send.assert_awaited_once_with(
            text_data=json.dumps({"type": "lock_no_blur", "locked": False})
        )


class TestHistoricConsumersDispatch:
    """Testing class for :py:meth:`...HistoricConsumer.dispatch`."""

    def test_historic_consumers_dispatch_in_the_readers_language_found_once(self, mocker):
        consumer = _consumer(mocker)
        consumer.scope = {"cookies": {settings.LANGUAGE_COOKIE_NAME: "de"}}
        seen = []

        async def parent(self, message):
            seen.append((message, translation.get_language()))

        mocker.patch(
            "channels.generic.websocket.AsyncWebsocketConsumer.dispatch", parent
        )
        found = mocker.patch(
            "widgets.inhouse.historic.consumers.language_from_scope", return_value="de"
        )
        with translation.override("en"):
            async_to_sync(consumer.dispatch)({"type": "one"})
            async_to_sync(consumer.dispatch)({"type": "two"})
            assert translation.get_language() == "en"
        assert seen == [({"type": "one"}, "de"), ({"type": "two"}, "de")]
        found.assert_called_once_with(consumer.scope)
        assert consumer.language == "de"


@pytest.mark.django_db  # database_sync_to_async closes old connections
class TestHistoricConsumersConnect:
    """Testing class for :py:meth:`...HistoricConsumer.connect`."""

    def test_historic_consumers_connect_functionality(self, mocker):
        consumer = _consumer(mocker)
        consumer.scope = {"url_route": {"kwargs": {"bundle": "BUNDLE"}}}
        mocker.patch(
            "widgets.inhouse.historic.consumers._viewable_addresses", return_value="A1"
        )
        consumer.accept = mocker.AsyncMock()
        mocker.patch(
            "widgets.inhouse.historic.consumers.group_name_from_bundle",
            return_value="historic_BUNDLE",
        )
        load = mocker.patch.object(HistoricConsumer, "_load_statuses")
        altogether = mocker.patch.object(HistoricConsumer, "historic_process_altogether")
        async_to_sync(consumer.connect)()
        consumer.channel_layer.group_add.assert_awaited_once_with(
            "historic_BUNDLE", "channel"
        )
        consumer.accept.assert_awaited_once()
        load.assert_awaited_once_with("BUNDLE")
        altogether.assert_awaited_once_with({"message": {"bundle": "BUNDLE"}})

    def test_historic_consumers_connect_refuses_before_reading_anything(self, mocker):
        consumer = _consumer(mocker)
        consumer.bundle_group_name = None
        consumer.scope = {"url_route": {"kwargs": {"bundle": "BUNDLE"}}, "user": None}
        consumer.accept, consumer.close = mocker.AsyncMock(), mocker.AsyncMock()
        engine = mocker.patch("widgets.inhouse.historic.consumers.engine_request")
        async_to_sync(consumer.connect)()
        consumer.close.assert_awaited_once()
        consumer.accept.assert_not_awaited()
        engine.assert_not_called()
        async_to_sync(consumer.disconnect)(1006)
        consumer.channel_layer.group_discard.assert_not_awaited()


class TestHistoricConsumersViewableAddresses:
    """Testing class for :py:func:`...consumers._viewable_addresses`."""

    @pytest.mark.parametrize(
        "signed_in,permission,addresses,seen",
        [
            (False, 10**13, "A1", ""),
            (True, 0, "A1", ""),
            (True, 10**13, "A1 A2", "A1 A2"),
            (True, 10**13, "", ""),
        ],
    )
    def test_historic_consumers_viewable_addresses(
        self, mocker, signed_in, permission, addresses, seen
    ):
        mocker.patch(
            "widgets.inhouse.historic.consumers.bundle_and_addresses_from_path",
            return_value=("BUNDLE", addresses),
        )
        mocker.patch(
            "widgets.inhouse.historic.consumers.may_view_bundle", return_value=True
        )
        user = mocker.MagicMock(is_authenticated=signed_in)
        user.profile.permission = permission
        assert _viewable_addresses(user, "bundle") == seen

    def test_historic_consumers_viewable_addresses_of_anothers_bundle(self, mocker):
        mocker.patch(
            "widgets.inhouse.historic.consumers.bundle_and_addresses_from_path",
            return_value=("BUNDLE", "A1 A2"),
        )
        mocker.patch(
            "widgets.inhouse.historic.consumers.may_view_bundle", return_value=False
        )
        user = mocker.MagicMock()
        user.profile.permission = 10**13
        assert _viewable_addresses(user, "bundle") == ""

    def test_historic_consumers_viewable_addresses_for_an_unknown_bundle(self, mocker):
        mocker.patch(
            "widgets.inhouse.historic.consumers.bundle_and_addresses_from_path",
            side_effect=ApiValidationError("no"),
        )
        assert _viewable_addresses(mocker.MagicMock(), "bundle") == ""


class TestHistoricConsumersDisconnect:
    """Testing class for :py:meth:`...HistoricConsumer.disconnect`."""

    def test_historic_consumers_disconnect_functionality(self, mocker):
        consumer = _consumer(mocker)
        async_to_sync(consumer.disconnect)(1000)
        consumer.channel_layer.group_discard.assert_awaited_once_with(
            "historic_BUNDLE", "channel"
        )


class TestHistoricConsumersChangePeriod:
    """Testing class for :py:meth:`...HistoricConsumer._change_period`."""

    def test_historic_consumers_change_period_without_view(self, mocker):
        consumer = _consumer(mocker)
        consumer.view = None
        assert async_to_sync(consumer._change_period)({}) is True

    def test_historic_consumers_change_period_unchanged_range(self, mocker):
        consumer = _consumer(mocker)
        consumer.view = mocker.MagicMock()
        consumer.view.x_axis_boundaries.return_value = (1, 2)
        consumer.view.is_range_changed.return_value = False
        message = {"x-min": "1", "x-max": "2"}
        assert async_to_sync(consumer._change_period)(message) is True

    def test_historic_consumers_change_period_processes(self, mocker):
        consumer = _consumer(mocker)
        consumer.view = mocker.MagicMock()
        consumer.view.x_axis_boundaries.return_value = (0, 20)
        consumer.view.is_range_changed.return_value = True
        consumer.view.period_for_range.return_value = (1, 2)
        mocker.patch(
            "widgets.inhouse.historic.consumers.check_chart_period",
            return_value=(1, 2),
        )
        process = mocker.patch.object(HistoricConsumer, "_process_for_period")
        async_to_sync(consumer._change_period)({"x-min": "0", "x-max": "20"})
        assert consumer.channel_layer.group_send.await_count == 1
        process.assert_awaited_once_with((1, 2))


class TestHistoricConsumersInitiateUpdate:
    """Testing class for :py:meth:`...HistoricConsumer._initiate_update`."""

    def test_historic_consumers_initiate_update_functionality(self, mocker):
        consumer = _consumer(mocker)
        update_cls = mocker.patch("widgets.inhouse.historic.consumers.UpdateStatus")
        update_cls.return_value.template_context.return_value = {"ctx": 1}
        engine = mocker.patch("widgets.inhouse.historic.consumers.engine_request")
        consumer.bundle, consumer.addresses = "BUNDLE", "A1"
        message = {"bundle": "BUNDLE", "addresses": "A1"}
        # the browser's own values are not used
        async_to_sync(consumer._initiate_update)(
            {"bundle": "../../internal/x?", "addresses": "A9"}
        )
        update_cls.assert_called_once_with(message)
        engine.assert_called_once_with(
            "historic:process",
            "POST",
            "/api/v2/historic/BUNDLE/process/",
            mocker.ANY,
            json=message,
        )
        assert consumer.channel_layer.group_send.await_count == 2


class TestHistoricConsumersLoadStatuses:
    """Testing class for :py:meth:`...HistoricConsumer._load_statuses`."""

    def test_historic_consumers_load_statuses_without_events(self, mocker):
        consumer = _consumer(mocker)
        engine = mocker.patch("widgets.inhouse.historic.consumers.engine_request")
        engine.return_value.json.return_value = {}
        async_to_sync(consumer._load_statuses)("BUNDLE")
        consumer.channel_layer.group_send.assert_not_awaited()

    def test_historic_consumers_load_statuses_finished(self, mocker):
        consumer = _consumer(mocker)
        engine = mocker.patch("widgets.inhouse.historic.consumers.engine_request")
        engine.return_value.json.return_value = {
            "bundle": "BUNDLE",
            "BUNDLE": {"-1": {"state": "finished"}},
        }
        mocker.patch("widgets.inhouse.historic.consumers.UpdateStatus")
        async_to_sync(consumer._load_statuses)("BUNDLE")
        assert consumer.channel_layer.group_send.await_count == 1

    def test_historic_consumers_load_statuses_not_finished(self, mocker):
        consumer = _consumer(mocker)
        engine = mocker.patch("widgets.inhouse.historic.consumers.engine_request")
        engine.return_value.json.return_value = {
            "bundle": "BUNDLE",
            "BUNDLE": {"0": {"state": 1}},
        }
        mocker.patch("widgets.inhouse.historic.consumers.UpdateStatus")
        async_to_sync(consumer._load_statuses)("BUNDLE")
        assert consumer.channel_layer.group_send.await_count == 2


class TestHistoricConsumersProcessAltogether:
    """Testing class for :py:meth:`...HistoricConsumer.historic_process_altogether`."""

    def test_historic_consumers_process_altogether_functionality(self, mocker):
        consumer = _consumer(mocker)
        view_cls = mocker.patch("widgets.inhouse.historic.consumers.ViewStatus")
        process = mocker.patch.object(HistoricConsumer, "_process_for_period")
        async_to_sync(consumer.historic_process_altogether)(
            {"message": {"bundle": "BUNDLE"}}
        )
        view_cls.assert_called_once_with("BUNDLE")
        process.assert_awaited_once_with(None)


class TestHistoricConsumersRenderingHandlers:
    """Testing class for the consumer's template-rendering broadcast handlers."""

    def test_historic_consumers_locked_renders(self, mocker):
        consumer = _consumer(mocker)
        template = mocker.patch("widgets.inhouse.historic.consumers.get_template")
        template.return_value.render.return_value = "<div></div>"
        async_to_sync(consumer.historic_locked)({"message": {"address": "A1"}})
        assert template.return_value.render.call_args.kwargs["context"] == {
            "address": "A1"
        }
        consumer.send.assert_awaited_once_with(text_data="<div></div>")

    def test_historic_consumers_processing_renders(self, mocker):
        consumer = _consumer(mocker)
        template = mocker.patch("widgets.inhouse.historic.consumers.get_template")
        template.return_value.render.return_value = "<div></div>"
        async_to_sync(consumer.historic_processing)({"message": {"bundle": "B"}})
        consumer.send.assert_awaited_once_with(text_data="<div></div>")

    def test_historic_consumers_update_without_update(self, mocker):
        consumer = _consumer(mocker)
        consumer.update = None
        assert async_to_sync(consumer.historic_update)({"message": {}}) is True

    def test_historic_consumers_update_on_phase_init(self, mocker):
        consumer = _consumer(mocker)
        consumer.update = mocker.MagicMock()
        consumer.update.check_phase_init.return_value = True
        assert async_to_sync(consumer.historic_update)({"message": {"x": 1}}) is True

    def test_historic_consumers_update_without_phase(self, mocker):
        consumer = _consumer(mocker)
        consumer.update = mocker.MagicMock()
        consumer.update.check_phase_init.return_value = False
        consumer.update.evaluate.return_value = (None, None)
        assert async_to_sync(consumer.historic_update)({"message": {"x": 1}}) is True

    def test_historic_consumers_update_renders(self, mocker):
        consumer = _consumer(mocker)
        consumer.update = mocker.MagicMock()
        consumer.update.check_phase_init.return_value = False
        consumer.update.evaluate.return_value = (2, 50)
        template = mocker.patch("widgets.inhouse.historic.consumers.get_template")
        template.return_value.render.return_value = "<div></div>"
        async_to_sync(consumer.historic_update)({"message": {"address": "A1"}})
        context = template.return_value.render.call_args.kwargs["context"]
        assert context == {"address": "A1", "phase": 2, "value": 50}
        consumer.send.assert_awaited_once_with(text_data="<div></div>")


class TestHistoricConsumersFramesSwapOutOfBand:
    """Every HTML frame must swap by id: htmx 4 puts any other over the widget."""

    def test_historic_consumers_processing_frame_is_out_of_band(self):
        html = get_template("historic/processing.html").render(
            context={
                "bundle": "B",
                "addresses": ["A1", "B"],
                "labels": ["Fetch", "Analysis", "Process"],
                "statuses": [[100, 100, 100], [100, 100, 100]],
            }
        )
        assert '<div id="id-process-content" hx-swap-oob="true">' in html

    def test_historic_consumers_update_frame_is_out_of_band(self):
        html = get_template("historic/update_status.html").render(
            context={"address": "A1", "phase": 2, "value": 50}
        )
        assert html.startswith('<progress id="id-A1-2" hx-swap-oob="true"')

    def test_historic_consumers_locked_frame_is_out_of_band(self):
        html = get_template("historic/address_locked.html").render(
            context={"address": "A1"}
        )
        assert '<div id="id-A1-content" hx-swap-oob="true">' in html

    @pytest.mark.parametrize("language", ["en", "hr", "fr", "de", "pl"])
    def test_historic_consumers_scaffold_gives_the_script_plain_numbers(self, language):
        total = {"priceusdc": 5.25, "pricealgo": 0.19, "totalusdc": 1234.5}
        total.update({"total": 6481.125, "nft": 0.5})
        names = ("balance", "staked", "liquidity", "defi")
        context = {
            "data": {"total": total},
            "consolidated": dict.fromkeys(names, 1234.5),
            "distchart": {},
            "snapshot_fiat": {"code": "EUR", "rate": 0.92},
        }
        with translation.override(language):
            html = render_to_string("historic/assets.html#scaffold", context)
        found = dict(re.findall(r"data-(\w+)=[\"']?([^\"' >]*)", html))
        shown = {name: float(found[name]) for name in (*names, "price", "pricealgo")}
        assert shown == {**dict.fromkeys(names, 1234.5), "price": 5.25, "pricealgo": 0.19}
        assert float(found["total"]) == 1234.5
        assert float(found["totalwnft"]) == 6481.125
        assert float(found["totalnft"]) == 0.5

    @pytest.mark.parametrize(
        "language,date",
        [
            ("en", "15 Nov 2023 22:13:20"),
            ("hr", "15. studenoga 2023. 22:13:20"),
            ("de", "15. November 2023 22:13:20"),
            ("ja", "2023年11月15日 22:13:20"),
        ],
    )
    def test_historic_consumers_snapshot_date_in_the_readers_language(
        self, language, date
    ):
        data = {"timestamp": 1_700_086_400, "date": "15 Nov 2023 22:13:20"}
        with translation.override(language):
            assert _snapshot_date(data) == date

    def test_historic_consumers_scaffold_frame_is_out_of_band(self):
        source = get_template("historic/assets.html").template.source
        assert '<div id="id-assets" hx-swap-oob="true"' in source


class TestHistoricConsumersTriggerId:
    """Testing class for :py:func:`...consumers._trigger_id`."""

    def test_historic_consumers_trigger_id_from_source(self):
        assert _trigger_id({"headers": {"HX-Source": "form#id-process"}}) == "id-process"

    def test_historic_consumers_trigger_id_without_headers(self):
        assert _trigger_id({"type": "zoom"}) == ""

    def test_historic_consumers_trigger_id_without_element_id(self):
        assert _trigger_id({"headers": {"HX-Source": "form"}}) == ""
