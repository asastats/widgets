/**
 * Leaving app opt-ins (requests #27, #15): the group check, the choices and
 * the figures. Fixtures are algosdk-encoded: `make_leave_fixtures.py`.
 */

const sweep = require("../../static/dustsweep/dustsweep.js");
const FIX = require("./leave-groups.json");

const ADDRESS = "OGRUNXPSMO7Z7EGOGONA7BVEIN7YIJZZB372GZGJIAPB363C6KB42CEN2M";
const CLOSE_7 = { id: 7, action: "close", minimum: 728000, name: "Yieldly stake" };
const CLEAR_8 = { id: 8, action: "clear", minimum: 100000, deleted: true };
const KEPT_9 = { id: 9, action: null, minimum: 150000, why: "unknown" };

describe("leaveProblems", () => {
  test("accepts a CloseOut and a ClearState that match the plan", () => {
    expect(
      sweep.leaveProblems([FIX.close_out_7, FIX.clear_state_8], ADDRESS, [CLOSE_7, CLEAR_8])
    ).toEqual([]);
  });

  test("refuses the wrong way out for a listed app", () => {
    expect(sweep.leaveProblems([FIX.clear_state_8], ADDRESS, [{ id: 8, action: "close" }]))
      .toEqual(["transaction 1 does not leave app 8 the way it was listed"]);
    expect(sweep.leaveProblems([FIX.noop_7], ADDRESS, [CLOSE_7])).toEqual([
      "transaction 1 does not leave app 7 the way it was listed",
    ]);
  });

  test("refuses an app that was not listed, and one listed without an action", () => {
    expect(sweep.leaveProblems([FIX.close_out_99], ADDRESS, [CLOSE_7])).toEqual([
      "transaction 1 calls app 99, which was not listed",
    ]);
    expect(sweep.leaveProblems([FIX.close_out_7], ADDRESS, [{ id: 7, action: null }]))
      .toEqual(["transaction 1 calls app 7, which was not listed"]);
  });

  test("refuses calling an app twice", () => {
    expect(
      sweep.leaveProblems([FIX.close_out_7, FIX.close_out_7], ADDRESS, [CLOSE_7])
    ).toEqual(["transaction 2 calls app 7 twice"]);
  });

  test("a fee left out reads as zero", () => {
    expect(sweep.leaveProblems([FIX.close_out_7_no_fee], ADDRESS, [CLOSE_7])).toEqual([]);
  });

  test("refuses arguments, references, a rekey, a stranger and a fat fee", () => {
    expect(sweep.leaveProblems([FIX.close_out_7_with_args], ADDRESS, [CLOSE_7])).toEqual([
      "transaction 1 carries apaa",
    ]);
    expect(
      sweep.leaveProblems([FIX.close_out_7_with_accounts], ADDRESS, [CLOSE_7])
    ).toEqual(["transaction 1 carries apat"]);
    expect(sweep.leaveProblems([FIX.close_out_7_rekeyed], ADDRESS, [CLOSE_7])).toEqual([
      "transaction 1 carries rekey",
    ]);
    expect(
      sweep.leaveProblems([FIX.close_out_7_from_stranger], ADDRESS, [CLOSE_7])
    ).toEqual(["transaction 1 is not sent by you"]);
    expect(sweep.leaveProblems([FIX.close_out_7_fat_fee], ADDRESS, [CLOSE_7])).toEqual([
      "transaction 1 pays a fee of 0.02 ALGO, over the limit of 0.01 ALGO",
    ]);
  });

  test("refuses anything that is not an app call, or not a transaction", () => {
    expect(sweep.leaveProblems([FIX.payment], ADDRESS, [CLOSE_7])).toEqual([
      "transaction 1 is a pay, not an app call",
    ]);
    expect(sweep.leaveProblems(["wA", "!!!"], ADDRESS, [CLOSE_7])).toEqual([
      "transaction 1 could not be decoded",
      "transaction 2 could not be decoded",
    ]);
  });

  test("refuses empty, oversized and unreadable groups", () => {
    expect(sweep.leaveProblems([], ADDRESS, [CLOSE_7])).toEqual([
      "the group carries no transactions",
    ]);
    expect(sweep.leaveProblems(null, ADDRESS, [CLOSE_7])).toEqual([
      "the group carries no transactions",
    ]);
    expect(sweep.leaveProblems([FIX.close_out_7], "nope", [CLOSE_7])).toEqual([
      "the address being swept is unreadable",
    ]);
    const many = Array(17).fill(FIX.close_out_99);
    expect(sweep.leaveProblems(many, ADDRESS, [])[0]).toBe(
      "the group carries 17 transactions, over the limit of 16"
    );
  });

  test("reads only app lines that look like app lines", () => {
    expect(sweep.planApps("nope")).toEqual([]);
    expect(sweep.planApps([null, 3, {}, CLOSE_7])).toEqual([CLOSE_7]);
  });
});

describe("signAction for a leave group", () => {
  test("signs a group that passes, through signAndSend", async () => {
    const bridge = { signAndSend: jest.fn().mockResolvedValue("TXID") };
    const action = { kind: "leave", transactions: [FIX.close_out_7], apps: [CLOSE_7] };
    await expect(sweep.signAction(action, ADDRESS, bridge)).resolves.toBe("TXID");
    expect(bridge.signAndSend.mock.calls[0][0][0]).toBeInstanceOf(Uint8Array);
  });

  test("refuses a group that does not pass, without asking the wallet", async () => {
    const bridge = { signAndSend: jest.fn() };
    const action = { kind: "leave", transactions: [FIX.payment], apps: [CLOSE_7] };
    await expect(sweep.signAction(action, ADDRESS, bridge)).rejects.toThrow(
      "This group was refused: transaction 1 is a pay, not an app call"
    );
    expect(bridge.signAndSend).not.toHaveBeenCalled();
  });

  test("an app call labelled as a close-out is refused by the close-out check", async () => {
    const bridge = { signAndSend: jest.fn() };
    const action = { kind: "close", transactions: [FIX.close_out_7], holdings: [] };
    await expect(sweep.signAction(action, ADDRESS, bridge)).rejects.toThrow(/not an asset transfer/);
  });
});

describe("app lines and choices", () => {
  test("only marked apps are leavable, with their badge", () => {
    expect(sweep.isLeavable(CLOSE_7)).toBe(true);
    expect(sweep.isLeavable(KEPT_9)).toBe(false);
    expect(sweep.isLeavable(null)).toBe(false);
    expect(sweep.appBadge(CLOSE_7)).toEqual({ label: "Close out", tone: "close" });
    expect(sweep.appBadge(CLEAR_8)).toEqual({ label: "Clear state", tone: "close" });
    expect(sweep.appBadge(KEPT_9)).toEqual(sweep.INERT.keep);
  });

  test("labels name the app, or say what is known of it", () => {
    expect(sweep.appLabels(CLOSE_7)).toEqual({ name: "Yieldly stake", id: "#7" });
    expect(sweep.appLabels(CLEAR_8)).toEqual({ name: "Deleted app", id: "#8" });
    expect(sweep.appLabels(KEPT_9).name).toBe("Unknown app");
    expect(sweep.appLabels(null)).toEqual({ name: "Unknown app", id: "#?" });
  });

  test("leavable apps are included until unticked; only unticked ones are sent", () => {
    const choices = new Map([[7, false]]);
    expect(sweep.isAppIncluded(CLOSE_7, choices)).toBe(false);
    expect(sweep.isAppIncluded(CLEAR_8, choices)).toBe(true);
    expect(sweep.isAppIncluded(CLEAR_8)).toBe(true);
    expect(sweep.isAppIncluded(KEPT_9, new Map([[9, true]]))).toBe(false);
    expect(sweep.appChoicePayload([CLOSE_7, CLEAR_8, KEPT_9], choices)).toEqual({
      excluded_apps: [7],
    });
    expect(sweep.appChoicePayload(undefined, choices)).toEqual({ excluded_apps: [] });
  });

  test("the sweeping view shows leavable apps, everything shows all", () => {
    const apps = [CLOSE_7, KEPT_9];
    expect(sweep.visibleApps(apps, "sweeping")).toEqual([CLOSE_7]);
    expect(sweep.visibleApps(apps, "all")).toEqual(apps);
    expect(sweep.visibleApps(null, "all")).toEqual([]);
  });

  test("the state keeps app choices apart from holding choices", () => {
    const fresh = sweep.state();
    expect(fresh.appChoices).toBeInstanceOf(Map);
    expect(fresh.appChoices).not.toBe(fresh.choices);
  });
});

describe("figures with app opt-ins", () => {
  const plan = {
    next: { kind: "leave" },
    summary: { recoverable: 400000, fees: 4000, prompts: 1, close: 4 },
    apps_summary: { recoverable: 826000, fees: 2000, prompts: 1, leavable: 2 },
  };

  test("the summary adds the apps in, and counts them", () => {
    expect(sweep.combined(plan)).toMatchObject({
      recoverable: 1226000,
      fees: 6000,
      prompts: 2,
      apps: 2,
    });
    expect(sweep.summaryFigures(plan)).toEqual([
      { label: "You recover", value: "1.23 ALGO" },
      { label: "Network fees", value: "0.01 ALGO" },
      { label: "Signatures", value: "2" },
      { label: "Holdings", value: "4" },
      { label: "Apps", value: "2" },
    ]);
    expect(sweep.summarise(plan)).toBe("2 signatures to recover about 1.23 ALGO");
    expect(sweep.progressLabel(plan, 1)).toBe("Signature 2 of 3");
  });

  test("a plan without apps reads as it always did", () => {
    const old = { summary: { recoverable: 100000, fees: 1000, prompts: 1, close: 1 } };
    expect(sweep.summaryFigures(old)).toHaveLength(4);
    expect(sweep.combined(null)).toMatchObject({ recoverable: 0, prompts: 0, apps: 0 });
  });

  test("the call to action names the leave group", () => {
    expect(sweep.ctaLabel({ next: { label: "leave 2 apps" } })).toBe("Leave 2 apps");
  });
});

describe("degradedNotice with app opt-ins", () => {
  test("says when the opt-ins cannot be left", () => {
    expect(sweep.degradedNotice({ apps_unavailable: "not enough ALGO" })).toBe(
      "App opt-ins cannot be left right now. not enough ALGO"
    );
  });

  test("names the apps that refused to be left", () => {
    expect(
      sweep.degradedNotice({ refused_apps: [{ app: 8, why: "x" }, { app: 9 }, null] })
    ).toBe("Kept, because the app refused to be left: #8, #9.");
    expect(sweep.degradedNotice({ refused_apps: [null, {}] })).toBe("");
  });

  test("the holdings' outages still come first", () => {
    expect(
      sweep.degradedNotice({ conversions_unavailable: "x", apps_unavailable: "y" })
    ).toMatch(/^Conversions are unavailable/);
    expect(sweep.degradedNotice({ refused_apps: "nope" })).toBe("");
  });
});
