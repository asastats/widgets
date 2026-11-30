"""Build the app-leaving fixtures for `dustsweep.test.js` (requests #27, #15).

Encoded by algosdk, like the rest of the fixtures. Run from this directory with
a python that has algosdk:

    python make_leave_fixtures.py > leave-groups.json
"""

import json

from algosdk import encoding
from algosdk.transaction import (
    ApplicationCallTxn,
    ApplicationClearStateTxn,
    ApplicationCloseOutTxn,
    OnComplete,
    PaymentTxn,
    SuggestedParams,
)

OWNER = "OGRUNXPSMO7Z7EGOGONA7BVEIN7YIJZZB372GZGJIAPB363C6KB42CEN2M"
STRANGER = "B35TU5Q2VOXPL2AIRLKZP2GI65EIVZCRZLK6KBZVPXZJ3DVJQVJMIIXPZU"
GENESIS = "wGHE2Pwdvd7S12BL5FaOP20EGYesN73ktiC1qzkkit8="


def params(fee=1000):
    return SuggestedParams(fee=fee, first=1, last=1001, gh=GENESIS, flat_fee=True)


def encoded(txn):
    return encoding.msgpack_encode(txn)


print(
    json.dumps(
        {
            "close_out_7": encoded(ApplicationCloseOutTxn(OWNER, params(), 7)),
            "clear_state_8": encoded(ApplicationClearStateTxn(OWNER, params(), 8)),
            "noop_7": encoded(ApplicationCallTxn(OWNER, params(), 7, OnComplete.NoOpOC)),
            "close_out_7_with_args": encoded(
                ApplicationCloseOutTxn(OWNER, params(), 7, app_args=[b"x"])
            ),
            "close_out_7_with_accounts": encoded(
                ApplicationCloseOutTxn(OWNER, params(), 7, accounts=[STRANGER])
            ),
            "close_out_7_rekeyed": encoded(
                ApplicationCloseOutTxn(OWNER, params(), 7, rekey_to=STRANGER)
            ),
            "close_out_7_no_fee": encoded(ApplicationCloseOutTxn(OWNER, params(0), 7)),
            "close_out_7_fat_fee": encoded(ApplicationCloseOutTxn(OWNER, params(20_000), 7)),
            "close_out_7_from_stranger": encoded(
                ApplicationCloseOutTxn(STRANGER, params(), 7)
            ),
            "close_out_99": encoded(ApplicationCloseOutTxn(OWNER, params(), 99)),
            "payment": encoded(PaymentTxn(OWNER, params(), STRANGER, 1)),
        },
        indent=2,
    )
)
