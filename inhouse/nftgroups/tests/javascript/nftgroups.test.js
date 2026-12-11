/**
 * @jest-environment jsdom
 */

"use strict";

require("../../static/nftgroups/nftgroups.js");

const G = window.NftGroups;
const PAGE = "A".repeat(58);

/** A page with the root, one NFT section and one collection holding two NFTs. */
function page({ signedIn = false, open = true } = {}) {
  document.body.innerHTML = `
    <span id="nftgroups-root" hidden data-page="${PAGE}"
          data-groups-url="/widgets/nftgroups/${PAGE}"
          data-items-url="/widgets/nftgroups/${PAGE}/items"
          data-signed-in="${signedIn ? "1" : ""}"></span>
    <section class="nftsec">
      <details data-collection-name="Al Goanna" ${open ? "open" : ""}>
        <summary>Al Goanna</summary>
        <div><div id="11" class="fitem">one</div><div id="12" class="fitem">two</div>
        <div id="thumbs" class="fitem">x</div></div>
      </details>
    </section>`;
}

function answer(body, ok = true, text = "") {
  return Promise.resolve({ ok, status: ok ? 200 : 500, json: () => Promise.resolve(body), text: () => Promise.resolve(text) });
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function start(options) {
  page(options);
  G.reset();
  G.init();
  return G.state();
}

describe("nftgroups.js", () => {
  beforeEach(() => {
    window.localStorage.clear();
    global.fetch = jest.fn(() => answer({ groups: [], sync: false }));
    window.prompt = jest.fn();
    window.alert = jest.fn();
    window.confirm = jest.fn(() => true);
    document.cookie = "csrftoken=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
  });

  afterEach(() => {
    G.reset();
    document.body.innerHTML = "";
    delete global.fetch;
  });

  test("does nothing without its root, binds once with it", () => {
    document.body.innerHTML = "";
    G.reset();
    G.init();
    expect(G.state()).toBeNull();
    start();
    const first = G.state();
    G.init();
    expect(G.state()).toBe(first);
    expect(first.key).toBe("nftgroups:" + PAGE);
    expect(global.fetch).not.toHaveBeenCalled();
    G.reset();
    G.reset();
  });

  test("reads the CSRF cookie", () => {
    expect(G.csrf()).toBe("");
    document.cookie = "csrftoken=abc%3D";
    expect(G.csrf()).toBe("abc=");
  });

  test("loads this browser's groups, ignoring junk", () => {
    window.localStorage.setItem("nftgroups:" + PAGE, "{bad");
    expect(start().groups).toEqual([]);
    window.localStorage.setItem("nftgroups:" + PAGE, '{"a": 1}');
    expect(start().groups).toEqual([]);
    window.localStorage.setItem("nftgroups:" + PAGE, '[{"name": "Mine", "items": [{"c": "Al Goanna", "id": 11}]}]');
    expect(start().groups).toHaveLength(1);
    expect(document.querySelector("[data-nftgroups-group]").textContent).toContain("Mine (1)");
    expect(document.querySelector("[data-nftgroups] p").textContent).toBe("My groups (kept in this browser)");
  });

  test("adds items within the limits", () => {
    start();
    expect(G.addItem("  ", { c: "x", id: 1 })).toBe("A group needs a name.");
    expect(G.addItem(null, { c: "x", id: 1 })).toBe("A group needs a name.");
    expect(G.addItem("Mine", { c: "x", id: 1 })).toBe("");
    expect(G.addItem("Mine", { c: "x", id: 1 })).toBe("");
    expect(G.addItem("Mine", { c: "x", all: true })).toBe("");
    expect(G.addItem("Mine", { c: "x", all: true })).toBe("");
    // the whole collection replaced the single NFT, and covers the rest
    expect(G.state().groups[0].items).toEqual([{ c: "x", all: true }]);
    expect(G.addItem("Mine", { c: "x", id: 1 })).toBe("This NFT is already in Mine with all of x.");
    for (let index = 2; index <= G.LIMITS.collections; index++) G.addItem("Mine", { c: "c" + index, id: 1 });
    expect(G.addItem("Mine", { c: "one too many", id: 1 })).toContain("collections");
    for (let index = 1; index < G.LIMITS.groups; index++) G.addItem("g" + index, { c: "x", id: 1 });
    expect(G.addItem("another", { c: "x", id: 1 })).toContain("groups on a page");
    G.state().groups[1].items = new Array(G.LIMITS.items).fill({ c: "x", id: 7 });
    expect(G.addItem("Mine", { c: "c2", id: 99 })).toContain("grouped NFTs");
  });

  test("removes groups and items", () => {
    start();
    G.addItem("A", { c: "x", id: 1 });
    G.addItem("A", { c: "x", id: 2 });
    G.addItem("B", { c: "x", id: 1 });
    G.removeItem("A", 1);
    expect(G.state().groups[0].items).toEqual([{ c: "x", id: 2 }]);
    expect(G.state().groups[1].items).toHaveLength(1);
    G.removeGroup("A");
    expect(G.state().groups.map((group) => group.name)).toEqual(["B"]);
    // one NFT out of "all of y": the others stay, one by one
    G.addItem("B", { c: "y", all: true });
    expect(G.removeItem("B", 5, "y", [4, 5, 6])).toBe("");
    expect(G.state().groups[0].items).toEqual([{ c: "x", id: 1 }, { c: "y", id: 4 }, { c: "y", id: 6 }]);
    G.addItem("B", { c: "z", all: true });
    expect(G.removeItem("B", 9, "z")).toBe("");
    expect(G.state().groups[0].items).toHaveLength(3);
    G.state().groups.push({ name: "Big", items: new Array(G.LIMITS.items - 4).fill({ c: "q", id: 1 }) });
    expect(G.addItem("C", { c: "w", all: true })).toBe("");
    const english = global.gettext;
    global.gettext = (msgid) => "hr: " + msgid;
    expect(G.removeItem("C", 1, "w", [1, 2, 3])).toBe("hr: A page can hold " + G.LIMITS.items + " grouped NFTs.");
    global.gettext = english;
    expect(G.state().groups[2].items).toEqual([{ c: "w", all: true }]);
  });

  test("normalize drops single NFTs their whole collection covers", () => {
    const groups = [{ name: "A", items: [{ c: "x", id: 1 }, { c: "x", all: true }, { c: "y", id: 2 }] }, { name: "B", items: [] }];
    expect(G.normalize(groups)).toBe(true);
    expect(groups[0].items).toEqual([{ c: "x", all: true }, { c: "y", id: 2 }]);
    expect(G.normalize(groups)).toBe(false);
  });

  test("groups from before the fix are cleaned on load", async () => {
    window.localStorage.setItem("nftgroups:" + PAGE, '[{"name": "Old", "items": [{"c": "x", "id": 1}, {"c": "x", "all": true}]}]');
    const state = start();
    expect(state.groups[0].items).toEqual([{ c: "x", all: true }]);
    expect(window.localStorage.getItem(state.key)).not.toContain('"id"');
    global.fetch = jest.fn(() => answer({ groups: [{ name: "S", items: [{ c: "x", id: 1 }, { c: "x", all: true }] }], sync: true }));
    await G.syncFromAccount();
    await flush();
    expect(state.groups[0].items).toEqual([{ c: "x", all: true }]);
    expect(global.fetch).toHaveBeenCalledTimes(2);
    global.fetch = jest.fn(() => answer({ groups: [{ name: "T", items: [{ c: "x", id: 1 }, { c: "x", all: true }] }], sync: false }));
    await G.syncFromAccount();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(state.key)).toContain('"T"');
  });

  test("labels count single NFTs and name whole collections", () => {
    expect(G.label({ name: "A", items: [] })).toBe("A (0)");
    expect(G.label({ name: "A", items: [{ c: "x", id: 1 }, { c: "x", id: 2 }] })).toBe("A (2)");
    expect(G.label({ name: "A", items: [{ c: "x", all: true }] })).toBe("A (all of x)");
    expect(G.label({ name: "A", items: [{ c: "y", id: 1 }, { c: "x", all: true }] })).toBe("A (1 + all of x)");
  });

  test("the same NFT chosen twice counts once, then leaves the group", async () => {
    const state = start();
    window.prompt.mockReturnValueOnce("G");
    const pick = (id, value) => {
      const select = document.getElementById(id).querySelector("select");
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    };
    pick("11", G.NEW);
    pick("12", "G");
    pick("11", "G");
    const group = document.querySelector("[data-nftgroups-group]");
    expect(group.querySelector("summary").textContent).toBe("G (2)");
    global.fetch = jest.fn(() =>
      answer({}, true, '<div class="contents" data-nftgroups-collection="Al Goanna"><div id="11" class="fitem">one</div></div>')
    );
    group.open = true;
    group.dispatchEvent(new Event("toggle"));
    await flush();
    group.querySelector('[data-nftgroups-remove="11"]').dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(state.groups[0].items).toEqual([{ c: "Al Goanna", id: 12 }]);
    expect(document.querySelector("[data-nftgroups-group] summary").textContent).toBe("G (1)");
  });

  test("decorates an open collection once, numeric items only", () => {
    start();
    const details = document.querySelector("details");
    expect(details.querySelectorAll("[data-nftgroups-add]")).toHaveLength(3);
    expect(details.querySelector("[data-nftgroups-all]")).not.toBeNull();
    G.decorate(details);
    expect(details.querySelectorAll("[data-nftgroups-add]")).toHaveLength(3);
    expect(document.getElementById("thumbs").querySelector("select")).toBeNull();
  });

  test("a closed collection is decorated when it opens or htmx fills it", () => {
    start({ open: false });
    const details = document.querySelector("details");
    expect(details.querySelector("select")).toBeNull();
    G.onSwap({ target: details.querySelector("div") });
    expect(details.querySelector("select")).toBeNull();
    details.open = true;
    G.onSwap({ target: details.querySelector("div") });
    expect(details.querySelectorAll("select")).toHaveLength(3);
    G.onSwap({ target: null });
    G.onSwap({ target: document.body });
  });

  test("choosing a group adds the NFT, the whole collection, or a new group", () => {
    const state = start();
    const item = document.getElementById("11").querySelector("select");
    item.value = G.NEW;
    window.prompt.mockReturnValueOnce("Favourites");
    G.onChange({ target: item });
    expect(state.groups).toEqual([{ name: "Favourites", items: [{ c: "Al Goanna", id: 11 }] }]);
    expect(window.localStorage.getItem(state.key)).toContain("Favourites");
    const whole = document.querySelector("[data-nftgroups-all]");
    expect([...whole.options].map((option) => option.value)).toContain("Favourites");
    whole.value = "Favourites";
    G.onChange({ target: whole });
    expect(state.groups[0].items).toContainEqual({ c: "Al Goanna", all: true });
    const again = document.getElementById("12").querySelector("select");
    again.value = G.NEW;
    window.prompt.mockReturnValueOnce(null);
    G.onChange({ target: again });
    expect(state.groups).toHaveLength(1);
    G.onChange({ target: document.body });
    G.onChange({ target: {} });
  });

  test("a refused addition is explained", () => {
    const state = start();
    state.groups = new Array(G.LIMITS.groups).fill(0).map((_, index) => ({ name: "g" + index, items: [] }));
    const item = document.getElementById("11").querySelector("select");
    item.value = G.NEW;
    window.prompt.mockReturnValueOnce("one more");
    G.onChange({ target: item });
    expect(window.alert).toHaveBeenCalledWith(expect.stringContaining("groups on a page"));
  });

  test("opening a group loads its NFTs and renames their ids", async () => {
    const state = start();
    G.addItem("Mine", { c: "Al Goanna", id: 11 });
    G.render();
    global.fetch = jest.fn(() => answer({}, true, '<div id="11" class="fitem">art</div>'));
    const group = document.querySelector("[data-nftgroups-group]");
    group.open = true;
    G.onToggle({ target: group });
    await flush();
    expect(global.fetch.mock.calls[0][0]).toBe(state.itemsUrl);
    expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({ group: state.groups[0] });
    const shown = group.querySelector("[data-nft-id='11']");
    expect(shown.id).toBe("g-11");
    expect(document.querySelectorAll('[id="11"]')).toHaveLength(1);
    expect(shown.querySelector("[data-nftgroups-remove]").textContent).toBe("Remove from group");
  });

  test("removing an NFT held through its whole collection keeps the others, and the group stays open", async () => {
    window.alert = jest.fn();
    start();
    G.addItem("Mine", { c: "Al Goanna", all: true });
    G.addItem("Mine", { c: "Other", id: 31 });
    G.addItem("Second", { c: "Other", id: 32 });
    G.render();
    global.fetch = jest.fn(() =>
      answer(
        {},
        true,
        '<div class="contents" data-nftgroups-collection="Al Goanna"><div id="11" class="fitem">a</div></div>' +
          '<div class="contents" data-nftgroups-collection="Al Goanna"><div id="12" class="fitem">b</div></div>' +
          '<div class="contents" data-nftgroups-collection="Other"><div id="31" class="fitem">c</div></div>'
      )
    );
    let group = document.querySelector("[data-nftgroups-group]");
    await G.loadItems(group.lastChild, G.state().groups[0]);
    G.onClick({ target: group.querySelector('[data-nftgroups-remove="11"]') });
    expect(G.state().groups[0].items).toEqual([{ c: "Other", id: 31 }, { c: "Al Goanna", id: 12 }]);
    const [mine, second] = document.querySelectorAll("[data-nftgroups-group]");
    expect(mine.open).toBe(true);
    expect(second.open).toBe(false);
    group = mine;
    // over the page limit: refused, nothing changes
    G.state().groups.push({ name: "Big", items: new Array(G.LIMITS.items).fill({ c: "q", id: 1 }) });
    G.state().groups[0].items = [{ c: "Al Goanna", all: true }];
    await G.loadItems(group.lastChild, G.state().groups[0]);
    G.onClick({ target: group.querySelector('[data-nftgroups-remove="11"]') });
    expect(window.alert).toHaveBeenCalledWith(expect.stringContaining("grouped NFTs"));
    expect(G.state().groups[0].items).toEqual([{ c: "Al Goanna", all: true }]);
  });

  test("a group that fails to load says so", async () => {
    start();
    G.addItem("Mine", { c: "Al Goanna", id: 11 });
    G.render();
    global.fetch = jest.fn(() => answer({}, false));
    const body = document.querySelector("[data-nftgroups-group]").lastChild;
    await G.loadItems(body, G.state().groups[0]);
    expect(body.textContent).toContain("could not be loaded");
  });

  test("toggles that are not ours, or closing, do nothing", () => {
    start();
    G.addItem("Mine", { c: "x", id: 1 });
    G.render();
    const group = document.querySelector("[data-nftgroups-group]");
    G.onToggle({ target: group });
    G.onToggle({ target: { open: true } });
    const other = document.createElement("details");
    other.open = true;
    G.onToggle({ target: other });
    group.setAttribute("data-nftgroups-group", "gone");
    group.open = true;
    G.onToggle({ target: group });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test("clicks delete a group or take an NFT out of one", () => {
    const state = start();
    G.addItem("Mine", { c: "x", id: 1 });
    G.addItem("Mine", { c: "x", id: 2 });
    G.render();
    const group = document.querySelector("[data-nftgroups-group]");
    const remove = document.createElement("button");
    remove.setAttribute("data-nftgroups-remove", "1");
    group.lastChild.appendChild(remove);
    G.onClick({ target: remove });
    expect(state.groups[0].items).toEqual([{ c: "x", id: 2 }]);
    window.confirm.mockReturnValueOnce(false);
    G.onClick({ target: document.querySelector("[data-nftgroups-delete]") });
    expect(state.groups).toHaveLength(1);
    G.onClick({ target: document.querySelector("[data-nftgroups-delete]") });
    expect(state.groups).toHaveLength(0);
    expect(document.querySelector("[data-nftgroups]").hidden).toBe(true);
    G.onClick({ target: document.body });
    G.onClick({ target: {} });
    const stray = document.createElement("button");
    stray.setAttribute("data-nftgroups-remove", "1");
    G.onClick({ target: stray });
  });

  test("render needs the NFT section", () => {
    start();
    document.querySelector(".nftsec").remove();
    G.addItem("Mine", { c: "x", id: 1 });
    expect(() => G.render()).not.toThrow();
  });

  test("save survives storage errors and posts when it may sync", async () => {
    const state = start();
    const setItem = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    await G.save();
    expect(global.fetch).not.toHaveBeenCalled();
    state.sync = true;
    document.cookie = "csrftoken=tok";
    await G.save();
    expect(global.fetch.mock.calls[0][1].headers["X-CSRFToken"]).toBe("tok");
    global.fetch = jest.fn(() => Promise.reject(new Error("offline")));
    await expect(G.save()).resolves.toBeUndefined();
    setItem.mockRestore();
  });

  test("a failed account save is marked, a good one clears the mark", async () => {
    const state = start();
    state.sync = true;
    state.csrf = "from-answer";
    global.fetch = jest.fn(() => answer({}, false));
    await G.save();
    expect(global.fetch.mock.calls[0][1].headers["X-CSRFToken"]).toBe("from-answer");
    expect(window.localStorage.getItem(state.key + ":unsynced")).toBe("1");
    global.fetch = jest.fn(() => answer({}));
    await G.save();
    expect(window.localStorage.getItem(state.key + ":unsynced")).toBeNull();
  });

  test("after a failed save this browser's groups win over the account's", async () => {
    window.localStorage.setItem("nftgroups:" + PAGE, '[{"name": "Local", "items": []}]');
    window.localStorage.setItem("nftgroups:" + PAGE + ":unsynced", "1");
    global.fetch = jest.fn(() => answer({ groups: [{ name: "Stale", items: [] }], sync: true, csrf: "t" }));
    const state = start({ signedIn: true });
    await flush();
    await flush();
    expect(state.csrf).toBe("t");
    expect(state.groups[0].name).toBe("Local");
    expect(JSON.parse(global.fetch.mock.calls[1][1].body).groups[0].name).toBe("Local");
    expect(global.fetch.mock.calls[1][1].headers["X-CSRFToken"]).toBe("t");
    expect(window.localStorage.getItem(state.key + ":unsynced")).toBeNull();
    const getItem = jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("disabled");
    });
    await G.syncFromAccount();
    expect(state.groups[0].name).toBe("Stale");
    getItem.mockRestore();
  });

  test("a second run of the file takes over from the first", () => {
    start();
    const first = window.NftGroups;
    jest.isolateModules(() => require("../../static/nftgroups/nftgroups.js"));
    const second = window.NftGroups;
    expect(second).not.toBe(first);
    expect(first.state()).toBeNull();
    expect(second.state().root).toBe(document.getElementById("nftgroups-root"));
    second.reset();
  });

  test("a signed-in reader takes the account's groups", async () => {
    global.fetch = jest.fn(() => answer({ groups: [{ name: "Saved", items: [] }], sync: true }));
    const state = start({ signedIn: true });
    await flush();
    expect(state.sync).toBe(true);
    expect(state.groups[0].name).toBe("Saved");
    expect(window.localStorage.getItem(state.key)).toContain("Saved");
    expect(document.querySelector("[data-nftgroups] p").textContent).toBe("My groups");
  });

  test("an empty account gets this browser's groups, when it may sync", async () => {
    window.localStorage.setItem("nftgroups:" + PAGE, '[{"name": "Local", "items": []}]');
    global.fetch = jest.fn(() => answer({ groups: [], sync: true }));
    start({ signedIn: true });
    await flush();
    await flush();
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(global.fetch.mock.calls[1][1].body).groups[0].name).toBe("Local");
  });

  test("sync quirks: no tier, an error, and a full storage", async () => {
    global.fetch = jest.fn(() => answer({ sync: false }));
    const state = start({ signedIn: true });
    await flush();
    expect(state.sync).toBe(false);
    global.fetch = jest.fn(() => answer({}, false));
    await G.syncFromAccount();
    const setItem = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    global.fetch = jest.fn(() => answer({ groups: [{ name: "S", items: [] }], sync: true }));
    await G.syncFromAccount();
    expect(state.groups[0].name).toBe("S");
    setItem.mockRestore();
  });
});
