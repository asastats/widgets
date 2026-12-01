"""Testing module for widgets app synchronous url dispatcher module."""

import importlib

from django.urls import URLResolver

from widgets import urls


class TestWidgetsUrls:
    """Testing class for :py:mod:`widgets.urls` module."""

    def _url_from_pattern(self, pattern):
        return next(url for url in urls.urlpatterns if str(url.pattern) == pattern)

    def test_widgets_urls_adds_historic_widget_url(self):
        url = self._url_from_pattern(r"^historic/")
        assert isinstance(url, URLResolver)
        assert "widgets.inhouse.historic.urls" in str(url.urlconf_name)

    def test_widgets_urls_patterns_count(self):
        assert len(urls.urlpatterns) == 11

    def test_widgets_urls_mounts_the_dust_sweep(self):
        """Mounted, which is what makes `dustsweep_plan` reversible.

        The sweep is not a swap router, so the manifest tripwire that caught
        asastats globbed for a category this widget does not declare. It is
        mounted because the list names it, and this is what says so.
        """
        url = self._url_from_pattern(r"^dustsweep/")
        assert isinstance(url, URLResolver)
        assert "widgets.inhouse.dustsweep.urls" in str(url.urlconf_name)

    def test_widgets_urls_mounts_the_asastats_router(self):
        """Our own router is mounted, which is what makes its URL reversible.

        `widgethost.registry` discovers a widget from its `widget.toml` while
        this module mounts only what `INHOUSE_WIDGETS` names. asastats was
        discovered but not mounted, so it was offered on the settings page and
        - sorting first among the swap routers - was the default for every
        profile that had never chosen one, while `swap_entry_url` returned "".
        """
        url = self._url_from_pattern(r"^asastats/")
        assert isinstance(url, URLResolver)
        assert "widgets.inhouse.asastats.urls" in str(url.urlconf_name)


class TestWidgetsUrlsFallback:
    """Testing the bare-import fallback in :py:mod:`widgets.urls`."""

    def test_widgets_urls_falls_back_to_bare_imports(self, mocker):
        def fake_include(arg):
            if arg.startswith("widgets."):
                raise ModuleNotFoundError(arg)
            return ("include", arg)

        mocker.patch("django.urls.include", side_effect=fake_include)
        mocker.patch("django.urls.re_path", side_effect=lambda pat, inc: ("re", inc))
        try:
            importlib.reload(urls)
            assert urls.urlpatterns == [
                ("re", ("include", "inhouse.historic.urls")),
                ("re", ("include", "inhouse.folks.urls")),
                ("re", ("include", "inhouse.haystack.urls")),
                ("re", ("include", "inhouse.hogswap.urls")),
                ("re", ("include", "inhouse.asastats.urls")),
                ("re", ("include", "inhouse.swapcore.urls")),
                ("re", ("include", "inhouse.dustsweep.urls")),
                ("re", ("include", "inhouse.liverefresh.urls")),
                ("re", ("include", "inhouse.alerts.urls")),
                ("re", ("include", "inhouse.pnl.urls")),
                ("re", ("include", "inhouse.nftgroups.urls")),
            ]
        finally:
            mocker.stopall()
            importlib.reload(urls)
