"""A reader's own NFT groups per page (request #30)."""

from django.conf import settings
from django.db import models

#: Limits per page (user, 2026-12-01: BACKLOG-PLAN section 6).
MAX_GROUPS = 20
MAX_ITEMS = 500
#: Collections one group may draw from: each costs one engine call to render.
MAX_COLLECTIONS_PER_GROUP = 10
MAX_NAME_LENGTH = 40
#: The lowest tier that keeps groups on the account (Intro).
SYNC_PERMISSION = 2_329_968_943


class NftGroupSet(models.Model):
    """All of one reader's groups for one page, as the browser keeps them."""

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="nft_group_sets",
    )
    page = models.CharField(max_length=58)
    groups = models.JSONField(default=list)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["user", "page"], name="nftgroups_user_page")
        ]


def clean_groups(groups):
    """Return `groups` validated and normalised, or raise ValueError.

    A group is ``{"name": str, "items": [{"c": collection, "id": int} or
    {"c": collection, "all": true}]}``.

    :param groups: what the browser sent
    :type groups: list
    :return: list
    """
    if not isinstance(groups, list) or len(groups) > MAX_GROUPS:
        raise ValueError(f"at most {MAX_GROUPS} groups")

    cleaned, total = [], 0
    for group in groups:
        if not isinstance(group, dict):
            raise ValueError("a group is an object")
        name = str(group.get("name") or "").strip()[:MAX_NAME_LENGTH]
        if not name:
            raise ValueError("a group needs a name")
        items, collections = [], set()
        for item in group.get("items") or []:
            if not isinstance(item, dict) or not isinstance(item.get("c"), str):
                raise ValueError("an item names its collection")
            if item.get("all") is True:
                entry = {"c": item["c"], "all": True}
            elif type(item.get("id")) is int and item["id"] > 0:
                entry = {"c": item["c"], "id": item["id"]}
            else:
                raise ValueError("an item is one NFT id or a whole collection")
            if entry not in items:
                items.append(entry)
                collections.add(entry["c"])
        # "all of" a collection covers its single NFTs
        whole = {entry["c"] for entry in items if entry.get("all")}
        items = [entry for entry in items if entry.get("all") or entry["c"] not in whole]
        if len(collections) > MAX_COLLECTIONS_PER_GROUP:
            raise ValueError(f"at most {MAX_COLLECTIONS_PER_GROUP} collections a group")
        total += len(items)
        cleaned.append({"name": name, "items": items})
    if total > MAX_ITEMS:
        raise ValueError(f"at most {MAX_ITEMS} NFTs on a page")
    return cleaned
