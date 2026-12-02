"""Testing module for the My NFT groups widget (request #30)."""

import json

import pytest
from django.contrib.auth import get_user_model
from django.contrib.auth.models import AnonymousUser
from django.http import Http404
from django.template import Template
from django.test import RequestFactory
from django.urls import resolve, reverse

from api.client import BackendError
from utils.constants.users import SUBSCRIPTION_TIER_PERMISSIONS
from widgets.inhouse.nftgroups import models
from widgets.inhouse.nftgroups.models import NftGroupSet, clean_groups
from widgets.inhouse.nftgroups.views import NftGroupItemsView, NftGroupsView

PAGE = "A" * 58
GROUP = {"name": "Mine", "items": [{"c": "Al Goanna", "id": 11}]}


def _reader(tier=None, email="groups@example.com"):
    user = get_user_model().objects.create_user(username=email, email=email, password="x")
    if tier:
        user.profile.permission = SUBSCRIPTION_TIER_PERMISSIONS[tier]
        user.profile.save()
    return user


def _post(path, body, user):
    request = RequestFactory().post(
        path,
        data=body if isinstance(body, bytes) else json.dumps(body),
        content_type="application/json",
    )
    request.user = user
    return request


class TestNftGroupsCleanGroups:
    def test_clean_groups_normalises(self):
        groups = [
            {
                "name": "  " + "x" * 50,
                "items": [
                    {"c": "A", "id": 1},
                    {"c": "A", "id": 1},
                    {"c": "B", "id": 7},
                    {"c": "B", "all": True, "id": 3},
                ],
            },
            {"name": "Empty"},
        ]
        assert clean_groups(groups) == [
            {"name": "x" * 40, "items": [{"c": "A", "id": 1}, {"c": "B", "all": True}]},
            {"name": "Empty", "items": []},
        ]

    @pytest.mark.parametrize(
        "groups,message",
        [
            ("nope", "groups"),
            ([{"name": "g"}] * 21, "groups"),
            (["x"], "object"),
            ([{"name": " "}], "name"),
            ([{"name": "g", "items": ["x"]}], "collection"),
            ([{"name": "g", "items": [{"c": 5, "id": 1}]}], "collection"),
            ([{"name": "g", "items": [{"c": "A", "id": 0}]}], "NFT id"),
            ([{"name": "g", "items": [{"c": "A", "id": True}]}], "NFT id"),
            ([{"name": "g", "items": [{"c": "A", "id": "1"}]}], "NFT id"),
            (
                [{"name": "g", "items": [{"c": f"c{i}", "id": 1} for i in range(11)]}],
                "collections",
            ),
            (
                [
                    {
                        "name": f"g{n}",
                        "items": [{"c": "A", "id": i + 1} for i in range(100)],
                    }
                    for n in range(6)
                ],
                "NFTs",
            ),
        ],
    )
    def test_clean_groups_refuses(self, groups, message):
        with pytest.raises(ValueError, match=message):
            clean_groups(groups)


class TestNftGroupsUrls:
    def test_nftgroups_urls(self):
        assert resolve(reverse("nftgroups", args=[PAGE])).func.view_class is NftGroupsView
        items = resolve(reverse("nftgroups_items", args=[PAGE]))
        assert items.func.view_class is NftGroupItemsView


@pytest.mark.django_db
class TestNftGroupsView:
    def _view(self, request):
        view = NftGroupsView()
        view.request = request
        view.kwargs = {"page": PAGE.lower()}
        view.page = PAGE
        return view

    def test_nftgroups_view_test_func_resolves_and_gates(self, mocker):
        view = NftGroupsView()
        view.kwargs = {"page": "abc"}
        resolver = mocker.patch(
            "widgets.inhouse.nftgroups.views.bundle_and_addresses_from_path",
            return_value=("B", "X Y"),
        )
        gate = mocker.patch.object(view, "manifest_test_func", return_value=True)
        assert view.test_func() is True
        resolver.assert_called_once_with("ABC", force_bundle=True)
        gate.assert_called_once_with(2)
        assert view.page == "ABC"

    def test_nftgroups_view_get_nothing_saved(self):
        request = RequestFactory().get("/")
        request.user = _reader()
        body = json.loads(self._view(request).get(request).content)
        assert body["groups"] == [] and body["sync"] is False
        # the address page is cached: the token comes with the answer
        assert len(body["csrf"]) == 64

    def test_nftgroups_view_post_saves_for_intro(self):
        user = _reader("Intro")
        request = _post("/", {"groups": [GROUP]}, user)
        response = self._view(request).post(request)
        assert json.loads(response.content) == {"groups": [GROUP], "sync": True}
        request = _post("/", {"groups": []}, user)
        self._view(request).post(request)
        assert NftGroupSet.objects.get(user=user, page=PAGE).groups == []
        request = RequestFactory().get("/")
        request.user = user
        assert json.loads(self._view(request).get(request).content)["sync"] is True

    def test_nftgroups_view_get_returns_the_saved_groups(self):
        user = _reader("Intro")
        NftGroupSet.objects.create(user=user, page=PAGE, groups=[GROUP])
        request = RequestFactory().get("/")
        request.user = user
        assert json.loads(self._view(request).get(request).content)["groups"] == [GROUP]

    def test_nftgroups_view_post_refusals(self):
        request = _post("/", {"groups": [GROUP]}, _reader(email="free@example.com"))
        assert self._view(request).post(request).status_code == 403
        intro = _reader("Intro", email="intro@example.com")
        for body in (b"{bad", b"[1]"):
            request = _post("/", body, intro)
            assert self._view(request).post(request).status_code == 400
        request = _post("/", {"groups": "x"}, intro)
        response = self._view(request).post(request)
        assert (
            response.status_code == 400
            and "groups" in json.loads(response.content)["error"]
        )

    def test_nftgroups_view_anonymous_cannot_sync(self):
        from widgets.inhouse.nftgroups.views import _may_sync

        assert _may_sync(AnonymousUser()) is False


@pytest.mark.django_db
class TestNftGroupItemsView:
    @pytest.fixture
    def allowed(self, mocker):
        mocker.patch("widgets.inhouse.nftgroups.views.check_forbidden_addresses")
        mocker.patch("widgets.inhouse.nftgroups.views.may_view_bundle", return_value=True)
        mocker.patch(
            "widgets.inhouse.nftgroups.views.layout_for_user", return_value="default"
        )
        # `{% include %}` takes a Template as well as a name
        mocker.patch.dict(
            "core.views.NFT_ITEM_TEMPLATES",
            {"default": Template("[{{ row.nft.id }}]")},
        )

    def _call(self, body, page=PAGE):
        request = _post("/", body, AnonymousUser())
        view = NftGroupItemsView()
        view.request = request
        view.kwargs = {"page": page}
        return view.post(request)

    def test_items_view_renders_the_members(self, allowed, mocker):
        fetched = mocker.patch(
            "widgets.inhouse.nftgroups.views.fetch_collection_items",
            side_effect=[
                {"nfts": [{"nft": {"id": 11}}, {"nft": {"id": 12}}]},
                {"nfts": [{"nft": {"id": 21}}, {}]},
                BackendError("down"),
            ],
        )
        group = {
            "name": "g",
            "items": [
                {"c": "Al Goanna", "id": 11},
                {"c": "Other", "all": True},
                {"c": "Broken", "id": 5},
            ],
        }
        response = self._call({"group": group})
        content = response.content.decode()
        assert fetched.call_count == 3
        assert fetched.call_args_list[0].args == (PAGE, "Al Goanna", PAGE)
        assert "[11]" in content and "[12]" not in content and "[21]" in content
        assert '<div class="contents" data-nftgroups-collection="Other">[21]</div>' in content
        assert "Some of this group's collections could not be loaded." in content

    def test_items_view_empty_and_failed(self, allowed, mocker):
        mocker.patch(
            "widgets.inhouse.nftgroups.views.fetch_collection_items", return_value=None
        )
        content = self._call({"group": GROUP}).content.decode()
        assert "This group holds no NFTs on this page." in content
        mocker.patch(
            "widgets.inhouse.nftgroups.views.fetch_collection_items",
            side_effect=BackendError("down"),
        )
        content = self._call({"group": GROUP}).content.decode()
        assert "This group could not be loaded." in content

    @pytest.mark.parametrize("body", [b"{bad", {"group": "x"}, {"other": 1}])
    def test_items_view_bad_group_is_400(self, allowed, body):
        assert self._call(body).status_code == 400

    def test_items_view_a_bundle_page(self, allowed, mocker):
        bundle = mocker.patch(
            "widgets.inhouse.nftgroups.views.check_bundle_addresses", return_value="X Y"
        )
        mocker.patch(
            "widgets.inhouse.nftgroups.views.fetch_collection_items", return_value={}
        )
        self._call({"group": GROUP}, page="b" * 40)
        bundle.assert_called_once_with("B" * 40)

    def test_items_view_refuses_what_the_reader_may_not_see(self, mocker):
        mocker.patch("widgets.inhouse.nftgroups.views.check_forbidden_addresses")
        mocker.patch(
            "widgets.inhouse.nftgroups.views.may_view_bundle", return_value=False
        )
        with pytest.raises(Http404):
            self._call({"group": GROUP})
        mocker.patch(
            "widgets.inhouse.nftgroups.views.check_bundle_addresses", return_value=""
        )
        with pytest.raises(Http404):
            self._call({"group": GROUP}, page="b" * 40)


def test_nftgroups_limits_are_the_agreed_ones():
    assert (models.MAX_GROUPS, models.MAX_ITEMS) == (20, 500)
    assert models.SYNC_PERMISSION == SUBSCRIPTION_TIER_PERMISSIONS["Intro"]
