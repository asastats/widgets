"""Module containing My NFT groups widget's URL configurations."""

from django.urls import re_path

from .views import NftGroupItemsView, NftGroupsView

#: An address or a bundle hash, named as the other per-page widgets name it.
PAGE = r"(?P<page>\w{40}|\w{58})"

urlpatterns = [
    re_path(rf"^{PAGE}/items$", NftGroupItemsView.as_view(), name="nftgroups_items"),
    re_path(rf"^{PAGE}$", NftGroupsView.as_view(), name="nftgroups"),
]
