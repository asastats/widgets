/**
 * @file Unit tests for the Real-time refresh poll.
 *
 * `liverefresh.js` is an IIFE that runs the moment it is loaded and can return
 * early three ways - no marker, no htmx, no swap target - so every scenario has
 * to build the page *before* requiring it, and `jest.resetModules()` between
 * them. `load()` below is that dance; nothing else in here should call
 * `require` directly.
 *
 * The browser tests in `functional_tests/test_liverefresh_page.py` cover what a
 * reader sees. These cover what they cannot: the tab going away, storage
 * throwing, an interval that must not be started twice, and the three ways this
 * file decides it has nothing to do.
 */

const MODULE = "../../static/liverefresh/liverefresh.js";

/**
 * jsdom puts `localStorage` on the window as an **own** property, so replacing
 * it and then deleting it does not uncover the original - it removes it, and
 * every later test in the file dies on a bare `localStorage` reference. The
 * descriptor is captured once here and put back after each test.
 */
const STORAGE = Object.getOwnPropertyDescriptor(window, "localStorage");

const POLL_URL = "/widgets/liverefresh/HASH";
/** What the poll actually asks for: the URL plus what the page was built from. */
const POLLED = `${POLL_URL}?holdings=beef1234`;
/** The id `Math.random` mocked to 0.5 gives a tab; see `beforeEach`. */
const TAB = "i";

/**
 * Put a page on screen for the module to find.
 *
 * @param {Object} [options]
 * @param {boolean} [options.marker] render the per-reader marker
 * @param {boolean} [options.band] render the out-of-band swap target
 * @param {string} [options.interval] `data-interval`, omitted when null
 * @param {string} [options.grace] `data-grace`, omitted when null
 * @param {string} [options.holdings] `data-holdings` on the band's carrier,
 *   omitted when null - what the page was rendered from
 * @param {string} [options.bandId] which layout's band to render: the dynamic
 *   layout's `id-band-total` or the classic layout's `id-band-classic`
 * @param {boolean} [options.badge] render the allowance badge
 * @param {boolean} [options.control] render the toolbar's refresh control
 * @param {boolean} [options.classicControl] render the *classic* layout's
 *   Auto-refresh control instead, which is the one a reader below Intro sees
 * @param {boolean} [options.livelog] render the live log's shell, below the
 *   charts panel when `charts` is also set
 * @param {boolean} [options.charts] render the charts panel the log moves below
 * @param {boolean} [options.cons] render the classic consolidated box the log moves below
 * @param {boolean} [options.unreadBadge] render the summary's unread badge (default true)
 * @param {boolean} [options.rowList] render the list the rows land in (default true)
 * @param {string} [options.logSeq] `data-log-seq` on the log shell, omitted when null
 */
function page(options = {}) {
  const {
    marker = true,
    band = true,
    interval = "3",
    grace = "300",
    holdings = "beef1234",
    bandId = "id-band-total",
    badge = true,
    control = true,
    classicControl = false,
    livelog = false,
    charts = true,
    cons = false,
    unreadBadge = true,
    rowList = true,
    logSeq = null,
  } = options;
  const parts = [];
  if (band) {
    parts.push(
      "<h1" +
        (holdings === null ? "" : ` data-holdings="${holdings}"`) +
        `><span id="${bandId}">1,881.51 ALGO</span></h1>`
    );
  }
  if (marker) {
    parts.push(
      `<span id="id-liverefresh" data-poll-url="${POLL_URL}"` +
        (interval === null ? "" : ` data-interval="${interval}"`) +
        (grace === null ? "" : ` data-grace="${grace}"`) +
        "></span>"
    );
  }
  parts.push('<div id="id-liverefresh-spent" hidden></div>');
  // The badge and the control it gets moved next to. Both ship in the markup -
  // the badge in the non-cached partial, the control in the toolbar - so a test
  // page without them is testing a page that cannot exist.
  if (control) {
    parts.push('<div id="tb-wrap"><button id="tb-refresh"></button></div>');
  }
  if (classicControl) {
    // `address.html`'s shape: a `.refresh` div wrapping the label.
    parts.push(
      '<div class="refresh"><label><input type="checkbox">' +
        "<span>Auto-refresh</span></label></div>"
    );
  }
  if (badge) {
    parts.push('<span id="id-liverefresh-left" hidden></span>');
  }
  if (cons) {
    // The classic consolidated box: the log goes in a section below it.
    parts.push(
      '<div class="mt-8 consolidated"><details id="id-cons">' +
        '<summary id="id-cons-header"></summary></details></div>'
    );
  }
  if (livelog) {
    // The section the charts and log live in on the dynamic page.
    parts.push(
      '<section id="band-section">' +
        (charts ? '<details id="charts"><div id="charts-grid"></div></details>' : "") +
        '<details id="id-livelog"' +
        (logSeq === null ? "" : ` data-log-seq="${logSeq}"`) +
        " hidden>" +
        (unreadBadge ? '<span id="id-livelog-unread" hidden></span>' : "") +
        '<button type="button" id="id-livelog-copy"></button>' +
        (rowList ? '<ol id="id-livelog-list"></ol>' : "") +
        "</details>" +
        "</section>"
    );
  }
  document.body.innerHTML = parts.join("");
}

/**
 * Listeners added by every module instance loaded in this file, so they can be
 * taken off again.
 *
 * **`jest.resetModules()` gives a fresh module and the same `document`.** Each
 * load attaches its own `visibilitychange` listener, and without this every
 * previously loaded instance still answers the event - with its own closure,
 * its own timer, and a call into whatever `window.htmx` currently is. A test
 * expecting one poll on return sees one per load so far, which reads as the
 * code polling too often rather than as the harness leaking.
 */
let attached = [];

/** Load the module against the current page, and return what it exported. */
function load({ htmx = true } = {}) {
  if (htmx) {
    window.htmx = { ajax: jest.fn() };
  } else {
    delete window.htmx;
  }
  jest.resetModules();
  const docSpy = jest
    .spyOn(document, "addEventListener")
    .mockImplementation((type, listener, options) => {
      attached.push([type, listener, document]);
      Document.prototype.addEventListener.call(document, type, listener, options);
    });
  const bodySpy = jest
    .spyOn(document.body, "addEventListener")
    .mockImplementation((type, listener, options) => {
      attached.push([type, listener, document.body]);
      EventTarget.prototype.addEventListener.call(document.body, type, listener, options);
    });
  try {
    return require(MODULE);
  } finally {
    docSpy.mockRestore();
    bodySpy.mockRestore();
  }
}

/** Point `document.visibilityState` at `state` for the rest of the test. */
function visibility(state) {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state,
  });
}

beforeEach(() => {
  jest.spyOn(Math, "random").mockReturnValue(0.5);
  jest.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  visibility("visible");
  page();
});

afterEach(() => {
  Math.random.mockRestore();
  attached.forEach(([type, listener]) =>
    document.removeEventListener(type, listener)
  );
  attached = [];
  Object.defineProperty(window, "localStorage", STORAGE);
  jest.clearAllTimers();
  jest.useRealTimers();
});

describe("deciding there is nothing to do", () => {
  it("does nothing without the per-reader marker", () => {
    // The ordinary case: the marker renders only for a subscriber who opted
    // in, so on most page loads this file is present and idle.
    page({ marker: false });

    const module = load();

    jest.advanceTimersByTime(60000);
    expect(window.htmx.ajax).not.toHaveBeenCalled();
    expect(module).toEqual({});
  });

  it("does nothing without htmx", () => {
    // It cannot apply a response on its own, and asking for one it will drop
    // still costs the engine a re-price of this page on every block.
    const module = load({ htmx: false });

    jest.advanceTimersByTime(60000);
    expect(module).toEqual({});
  });

  it("does nothing when the page has no swap target", () => {
    // The legacy layout renders the same figures without the ids the
    // out-of-band swaps address. Polling there applies nothing while still
    // holding an `lvx` subscription - work with no possible effect.
    page({ band: false });

    const module = load();

    jest.advanceTimersByTime(60000);
    expect(window.htmx.ajax).not.toHaveBeenCalled();
    expect(module).toEqual({});
  });
});

describe("the interval", () => {
  it("polls once a block while the reader has it armed", () => {
    localStorage.setItem("refresh", "y");
    load();

    jest.advanceTimersByTime(3000);

    expect(window.htmx.ajax).toHaveBeenCalledTimes(1);
    expect(window.htmx.ajax).toHaveBeenCalledWith(
      "GET",
      `${POLLED}&tab=${TAB}`,
      expect.objectContaining({ swap: "none" })
    );
  });

  it("tells the server what the page was rendered from", () => {
    // **The half the fragments cannot do.** An out-of-band swap needs a row
    // that is already on the page, so an asset just bought has nowhere to
    // arrive and one just sold is never mentioned. The server answers that with
    // a reload instead - and it can only know to when it is told what the
    // reader is actually looking at.
    localStorage.setItem("refresh", "y");
    page({ holdings: "cafe5678" });
    load();

    jest.advanceTimersByTime(3000);

    expect(window.htmx.ajax).toHaveBeenCalledWith(
      "GET",
      `${POLL_URL}?holdings=cafe5678&tab=${TAB}`,
      expect.anything()
    );
  });

  it("keeps a poll URL that already has a query string intact", () => {
    localStorage.setItem("refresh", "y");
    page();
    document
      .getElementById("id-liverefresh")
      .setAttribute("data-poll-url", `${POLL_URL}?x=1`);
    load();

    jest.advanceTimersByTime(3000);

    expect(window.htmx.ajax).toHaveBeenCalledWith(
      "GET",
      `${POLL_URL}?x=1&holdings=beef1234&tab=${TAB}`,
      expect.anything()
    );
  });

  it("polls without it when the page carries no fingerprint", () => {
    // A page rendered before this existed, and the legacy layout. Neither can
    // be reloaded on a signal it never sends, and both keep working exactly as
    // they did: fragments, and nothing else.
    localStorage.setItem("refresh", "y");
    page({ holdings: null });
    load();

    jest.advanceTimersByTime(3000);

    expect(window.htmx.ajax).toHaveBeenCalledWith(
      "GET",
      `${POLL_URL}?tab=${TAB}`,
      expect.anything()
    );
  });

  it("adopts the fingerprint the engine publishes when it has none", () => {
    // A page rendered while the engine was not watching it carries an empty
    // fingerprint; the first poll hands it the published one.
    localStorage.setItem("refresh", "y");
    page({ holdings: "" });
    load();

    document.body.dispatchEvent(
      new CustomEvent("liverefresh:holdings", { detail: { holdings: "3:a:b" } })
    );
    jest.advanceTimersByTime(3000);

    expect(window.htmx.ajax).toHaveBeenCalledWith(
      "GET",
      `${POLL_URL}?holdings=3%3Aa%3Ab&tab=${TAB}`,
      expect.anything()
    );
    expect(document.querySelector("[data-holdings]").dataset.holdings).toBe(
      "3:a:b"
    );
  });

  it("polls on the classic layout too", () => {
    // The classic band is a different element with a different id. Guarding on
    // the dynamic one alone is what kept this layout from ever polling - which
    // was correct while there was nothing to swap there, and is not now.
    localStorage.setItem("refresh", "y");
    page({ bandId: "id-band-classic" });
    load();

    jest.advanceTimersByTime(3000);

    expect(window.htmx.ajax).toHaveBeenCalledTimes(1);
  });

  it("asks for nothing while the reader has it off", () => {
    // The interval still runs: this file does not own the control and must not
    // guess at its events, so it reads the key every time rather than being
    // told. The cost of being wrong here is one storage read a few seconds.
    load();

    jest.advanceTimersByTime(30000);

    expect(window.htmx.ajax).not.toHaveBeenCalled();
  });

  it("notices the reader arming it without any event", () => {
    load();
    jest.advanceTimersByTime(3000);
    expect(window.htmx.ajax).not.toHaveBeenCalled();

    localStorage.setItem("refresh", "y");
    jest.advanceTimersByTime(3000);

    expect(window.htmx.ajax).toHaveBeenCalledTimes(1);
  });

  it("falls back to sane numbers when the marker carries none", () => {
    // `parseInt` of undefined is NaN, and a NaN interval is an interval that
    // never fires - so the fallback is what stands between a missing attribute
    // and a feature that is silently dead.
    page({ interval: null, grace: null });
    localStorage.setItem("refresh", "y");
    load();

    jest.advanceTimersByTime(3000);

    expect(window.htmx.ajax).toHaveBeenCalledTimes(1);
  });

  it("does not start a second interval over the first", () => {
    // `start` is called on load and again whenever a hidden tab returns. Two
    // intervals would double every reader's request rate and the engine's work
    // with it, and nothing about the page would look wrong.
    localStorage.setItem("refresh", "y");
    const module = load();

    module.start();
    jest.advanceTimersByTime(3000);

    expect(window.htmx.ajax).toHaveBeenCalledTimes(1);
  });

  it("tolerates being stopped twice", () => {
    const module = load();

    module.stop();
    module.stop();

    expect(() => jest.advanceTimersByTime(3000)).not.toThrow();
  });
});

describe("reading the checkbox", () => {
  it("treats unreadable storage as off", () => {
    // Private mode, or storage blocked by policy. The checkbox cannot be read,
    // so the page is left exactly as the server rendered it rather than the
    // poll throwing once every interval forever.
    load();
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new Error("storage is blocked");
      },
    });

    expect(() => jest.advanceTimersByTime(30000)).not.toThrow();
    expect(window.htmx.ajax).not.toHaveBeenCalled();
  });

  it("reads the key both layouts agree on", () => {
    localStorage.setItem("refresh", "y");
    const module = load();

    expect(module.armed()).toBe(true);

    localStorage.setItem("refresh", "");

    expect(module.armed()).toBe(false);
  });
});

describe("following the tab out of view and back", () => {
  it("stops polling once hidden longer than the grace period", () => {
    // Every polling tab holds a subscription the engine re-prices every block.
    // A tab nobody has looked at for five minutes is the clearest case of work
    // with no reader.
    localStorage.setItem("refresh", "y");
    load();

    visibility("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    jest.advanceTimersByTime(301000);
    window.htmx.ajax.mockClear();
    jest.advanceTimersByTime(30000);

    expect(window.htmx.ajax).not.toHaveBeenCalled();
  });

  it("keeps polling while hidden inside the grace period", () => {
    // Switching tabs for a moment must not cost a catch-up render on the way
    // back, so the poll carries on for a while rather than stopping at once.
    localStorage.setItem("refresh", "y");
    load();

    visibility("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    window.htmx.ajax.mockClear();
    jest.advanceTimersByTime(9000);

    expect(window.htmx.ajax).toHaveBeenCalled();
  });

  it("polls immediately on return rather than waiting out the interval", () => {
    // The page is up to the grace period behind. Waiting another interval to
    // say so is the difference between a live page and one that looks broken
    // for three seconds every time it is looked at.
    localStorage.setItem("refresh", "y");
    load();

    visibility("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    jest.advanceTimersByTime(301000);
    window.htmx.ajax.mockClear();

    visibility("visible");
    document.dispatchEvent(new Event("visibilitychange"));

    expect(window.htmx.ajax).toHaveBeenCalledTimes(1);
  });

  it("restarts the interval that the grace period stopped", () => {
    localStorage.setItem("refresh", "y");
    load();

    visibility("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    jest.advanceTimersByTime(301000);
    visibility("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    window.htmx.ajax.mockClear();

    jest.advanceTimersByTime(3000);

    expect(window.htmx.ajax).toHaveBeenCalledTimes(1);
  });

  it("does not start polling for a reader who returns with it off", () => {
    load();

    visibility("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    visibility("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    jest.advanceTimersByTime(30000);

    expect(window.htmx.ajax).not.toHaveBeenCalled();
  });
});

describe("the daily allowance running out", () => {
  it("stops polling and hands the page back to the free timer", () => {
    // **The handover is the point.** A page that simply stopped would leave the
    // reader with neither the live updates nor the 60-second reload a
    // non-subscriber gets - worse than never having had it, and
    // indistinguishable from the feature being broken. `address.js` stands its
    // own timer down whenever the marker is present and asks every tick, so
    // removing the marker is the whole handover.
    localStorage.setItem("refresh", "y");
    const module = load();

    module.spent();
    jest.advanceTimersByTime(30000);

    expect(window.htmx.ajax).not.toHaveBeenCalled();
    expect(document.getElementById("id-liverefresh")).toBeNull();
  });

  it("says so rather than going quiet", () => {
    const loaded = load();

    loaded.spent();

    expect(document.getElementById("id-liverefresh-spent").hidden).toBe(false);
  });

  it("is safe to run twice", () => {
    // htmx fires the trigger on every response carrying the header, and a
    // reader whose allowance ran out mid-flight can have one already in the
    // air. The second call finds the marker detached.
    const module = load();

    module.spent();

    expect(() => module.spent()).not.toThrow();
  });

  it("survives a page with no badge to clear", () => {
    // `spent` hides the allowance badge as well as revealing the notice, and
    // the badge is the newer of the two - so a template that has the notice and
    // not the badge is exactly the shape a half-finished edit leaves behind. It
    // must not throw on every poll of every reader who ran out.
    page({ badge: false });
    const module = load();

    expect(() => module.spent()).not.toThrow();
    expect(document.getElementById("id-liverefresh-spent").hidden).toBe(false);
  });

  it("survives a page with no notice to reveal", () => {
    // The notice lives in the same non-cached partial as the marker, so it is
    // always there together with it - but a template edit that dropped one must
    // not throw on every poll of every reader who ran out.
    page();
    document.getElementById("id-liverefresh-spent").remove();
    const module = load();

    expect(() => module.spent()).not.toThrow();
  });
});

describe("a refusal the next poll cannot fix", () => {
  /** Fire htmx 4's response-error event on `elt`, as htmx dispatches it. */
  function error(elt, status) {
    elt.dispatchEvent(
      new CustomEvent("htmx:response:error", {
        detail: { ctx: { response: { status } } },
        bubbles: true,
      })
    );
  }

  it("hands the page back to the sixty-second reload on a 403", () => {
    // **The defect this exists for.** A free reader on an address they had not
    // connected polled 767 times in 85 minutes against a 403 that could never
    // change, writing a 35-line traceback each time - 95% of asgi.log. Removing
    // the marker is what lets `address.js` reload again.
    localStorage.setItem("refresh", "y");
    const module = load();
    const marker = document.getElementById("id-liverefresh");

    error(marker, 403);

    expect(document.getElementById("id-liverefresh")).toBe(null);
    expect(module.armed()).toBe(true);
  });

  it("hides the badge with it", () => {
    localStorage.setItem("refresh", "y");
    load();
    const marker = document.getElementById("id-liverefresh");

    error(marker, 403);

    expect(document.getElementById("id-liverefresh-left").hidden).toBe(true);
  });

  it("stays put on a 5xx, which the next poll may survive", () => {
    // A worker recycling answers 502 for a second. Standing down for that would
    // cost the reader live refresh until they reloaded the page.
    localStorage.setItem("refresh", "y");
    load();
    const marker = document.getElementById("id-liverefresh");

    error(marker, 502);

    expect(document.getElementById("id-liverefresh")).not.toBe(null);
  });

  it("ignores another element's 4xx", () => {
    // The swap, the sweep and alerts all issue htmx requests on this page, and
    // htmx dispatches this on whichever element issued one.
    localStorage.setItem("refresh", "y");
    load();
    const other = document.createElement("div");
    document.body.appendChild(other);

    error(other, 404);

    expect(document.getElementById("id-liverefresh")).not.toBe(null);
  });

  it("shows no notice, unlike a spent allowance", () => {
    // The reader is not told: the page simply goes back to reloading every
    // sixty seconds, which is what it did before they asked for anything.
    localStorage.setItem("refresh", "y");
    load();
    const marker = document.getElementById("id-liverefresh");

    error(marker, 403);

    expect(document.getElementById("id-liverefresh-spent").hidden).toBe(true);
  });
});

describe("showing what is left of the allowance", () => {
  /** Fire the event the server sends on every poll response. */
  function left(module, seconds) {
    module.showLeft({ detail: { seconds } });
  }

  it("moves the badge next to the control it belongs to", () => {
    // **The badge ships in the non-cached partial, not the toolbar.** The
    // address page is cached across readers, so a balance rendered into it
    // would show whoever warmed the entry to everybody else - the same trap the
    // Dust Sweep button hit. Rendering it per-reader and relocating it is what
    // keeps the figure private while letting it read as part of the toolbar.
    localStorage.setItem("refresh", "y");
    const module = load();

    left(module, 7200);

    const badge = document.getElementById("id-liverefresh-left");
    expect(badge.parentNode.id).toBe("tb-wrap");
    expect(badge.previousElementSibling.id).toBe("tb-refresh");
  });

  it("reads as an allowance rather than a stopwatch", () => {
    localStorage.setItem("refresh", "y");
    const module = load();

    left(module, 7080);

    expect(document.getElementById("id-liverefresh-left").textContent).toBe(
      "1h 58m left"
    );
  });

  it("formats whole hours, minutes and the last stretch", () => {
    const module = load();

    expect(module.humanize(7200)).toBe("2h");
    expect(module.humanize(7080)).toBe("1h 58m");
    expect(module.humanize(600)).toBe("10 min");
    expect(module.humanize(59)).toBe("under a minute");
    expect(module.humanize(0)).toBe("under a minute");
  });

  it("stays hidden while the control is off", () => {
    // A figure sitting there while nothing is being spent invites the reader to
    // watch it not move, and it is not being spent: what is not polled is not
    // charged.
    localStorage.removeItem("refresh");
    const module = load();

    left(module, 3600);

    expect(document.getElementById("id-liverefresh-left").hidden).toBe(true);
  });

  it("goes away when the allowance runs out", () => {
    localStorage.setItem("refresh", "y");
    const module = load();
    left(module, 60);

    module.spent();

    expect(document.getElementById("id-liverefresh-left").hidden).toBe(true);
  });

  it("ignores a response carrying no usable figure", () => {
    // Unmetered tiers get no header at all, and a malformed one must not write
    // "NaN left" beside the control.
    localStorage.setItem("refresh", "y");
    const module = load();

    expect(() => module.showLeft({})).not.toThrow();
    expect(() => left(module, "soon")).not.toThrow();
    expect(document.getElementById("id-liverefresh-left").textContent).toBe("");
  });

  it("survives a page with no badge to fill", () => {
    // A template edit that dropped it must not throw on every poll.
    page({ badge: false });
    const module = load();

    expect(() => left(module, 3600)).not.toThrow();
  });

  it("moves it next to the classic layout's control too", () => {
    // **The layout that matters most here.** Dynamic needs Intro, so every
    // reader who actually has a metered allowance is on classic - and looking
    // only for `tb-refresh` left the badge up in the swap-entry container,
    // nowhere near the Auto-refresh box it describes. Reported from the site by
    // a reader who could not find it. See docs/logbook.md.
    page({ control: false, classicControl: true });
    localStorage.setItem("refresh", "y");
    const module = load();

    left(module, 3600);

    const badge = document.getElementById("id-liverefresh-left");
    expect(badge.parentNode.className).toBe("refresh");
    expect(badge.previousElementSibling.tagName).toBe("LABEL");
    expect(badge.hidden).toBe(false);
  });

  it("leaves the badge where it is when there is no control at all", () => {
    // Neither layout's control on the page - a fragment rendered on its own.
    // The figure still belongs somewhere, just not relocated.
    page({ control: false });
    localStorage.setItem("refresh", "y");
    const module = load();

    left(module, 3600);

    expect(document.getElementById("id-liverefresh-left").hidden).toBe(false);
  });
});

describe("settling a position fragment", () => {
  /** A position row as the page renders it, with an open breakdown.
   *
   * Appended to a real page: the module returns early without its marker, so
   * a body holding only a position would export nothing to call.
   */
  function position(pid, { value = "4.5", expandedNow = "true" } = {}) {
    page();
    document.body.innerHTML +=
      '<div class="position" data-value="' + value + '">' +
      '  <div class="position-val">' +
      '    <button id="pv-' + pid + '" class="amt tdist val" data-val="' + value +
      '" aria-expanded="' + expandedNow + '">4.50</button>' +
      "  </div>" +
      "</div>";
    return document.getElementById("pv-" + pid);
  }

  /** Replace the element the way htmx does, then fire the pair around it.
   *
   * **htmx 4's shape, which is per response rather than per element.**
   * `htmx:before:swap` carries the whole task list, each task naming the
   * element still in the document that is about to be replaced;
   * `htmx:after:swap` fires once, after every one of them is in.
   */
  function swap(subject, module, pid, newValue) {
    module.rememberExpanded({ detail: { tasks: [{ target: subject }] } });
    const fresh = document.createElement("button");
    fresh.id = subject.id;
    fresh.className = subject.className;
    fresh.setAttribute("data-val", newValue);
    fresh.setAttribute("aria-expanded", "false"); // what the server renders
    subject.replaceWith(fresh);
    module.settlePosition({ detail: {} });
    return fresh;
  }

  test("an open breakdown is still open afterwards", () => {
    // `dynamic.js` owns aria-expanded and the `.dist` panel is a sibling, so
    // it survives the swap. Without this the control claims closed over a
    // panel that is still showing.
    const subject = position("p1-5-abc");

    const module = load();
    const fresh = swap(subject, module, "p1-5-abc", "9.0");

    expect(fresh.getAttribute("aria-expanded")).toBe("true");
  });

  test("the position's own total follows its new value", () => {
    // `toolbar.js` sums `data-value` off `.position` for every category total
    // and for the allocation band. A fragment cannot reach an attribute
    // without replacing the element holding it, so this carries it up - or
    // the page's headline drifts away from its own rows.
    const subject = position("p1-5-abc", { value: "4.5" });

    const module = load();
    swap(subject, module, "p1-5-abc", "9.0");

    expect(
      document.querySelector(".position").getAttribute("data-value")
    ).toBe("9.0");
  });

  test("a classic value keeps its breakdown hook after a swap", () => {
    page();
    const subject = document.createElement("span");
    subject.id = "ppv-p1-5-abc";
    subject.className = "val program-value tdist cursor-pointer";
    subject.setAttribute("data-distid", "d-staked-1-5");
    document.body.appendChild(subject);

    const module = load();
    module.rememberExpanded({ detail: { tasks: [{ target: subject }] } });
    const fresh = document.createElement("span");
    fresh.id = subject.id;
    fresh.className = "val program-value";
    fresh.setAttribute("data-val", "9.0");
    subject.replaceWith(fresh);
    module.settlePosition({ detail: {} });

    expect(fresh.className).toContain("tdist");
    expect(fresh.getAttribute("data-distid")).toBe("d-staked-1-5");
  });

  test("a classic value without a breakdown removes a stray hook", () => {
    page();
    const subject = document.createElement("span");
    subject.id = "ppv-p1-5-plain";
    subject.className = "val program-value";
    document.body.appendChild(subject);

    const module = load();
    module.rememberExpanded({ detail: { tasks: [{ target: subject }] } });
    const fresh = document.createElement("span");
    fresh.id = subject.id;
    fresh.className = "val program-value";
    fresh.setAttribute("data-distid", "stale");
    subject.replaceWith(fresh);
    module.settlePosition({ detail: {} });

    expect(fresh.hasAttribute("data-distid")).toBe(false);
  });

  test("a missing classic target is cleared without throwing", () => {
    page();
    const subject = document.createElement("span");
    subject.id = "ppv-p1-5-missing";
    subject.className = "val program-value tdist";
    subject.setAttribute("data-distid", "d-stale");
    document.body.appendChild(subject);

    const module = load();
    module.rememberExpanded({ detail: { tasks: [{ target: subject }] } });
    subject.remove();

    expect(() => module.settlePosition({ detail: {} })).not.toThrow();
    const replacement = document.createElement("span");
    replacement.id = subject.id;
    replacement.className = "server-value";
    replacement.setAttribute("data-distid", "server");
    document.body.appendChild(replacement);
    module.settlePosition({ detail: {} });

    expect(replacement.className).toBe("server-value");
    expect(replacement.getAttribute("data-distid")).toBe("server");
  });

  test("a closed breakdown stays closed", () => {
    const subject = position("p1-5-abc", { expandedNow: "false" });

    const module = load();
    const fresh = swap(subject, module, "p1-5-abc", "9.0");

    expect(fresh.getAttribute("aria-expanded")).toBe("false");
  });

  test("an event carrying no tasks is ignored by both halves", () => {
    // A malformed or synthetic event must not take the poll down with it: both
    // handlers run inside the response, so a throw here stops the swaps.
    const module = load();

    expect(() => module.rememberExpanded({})).not.toThrow();
    expect(() => module.rememberExpanded({ detail: {} })).not.toThrow();
    expect(() => module.rememberExpanded({ detail: { tasks: [] } })).not.toThrow();
    expect(() =>
      module.rememberExpanded({ detail: { tasks: [{}, null] } })
    ).not.toThrow();
    expect(() => module.settlePosition({})).not.toThrow();
    expect(() => module.settlePosition({ detail: {} })).not.toThrow();
  });

  test("a fragment nobody remembered keeps what the server sent", () => {
    // `htmx:before:swap` not having named this id. Under htmx 4 that cannot
    // happen for a real swap - a task exists only where a target was found -
    // so this is the defensive case: there is nothing to restore, and
    // inventing a value would close a breakdown the reader had open.
    page();
    const module = load();
    document.body.innerHTML +=
      '<div class="position" data-value="4.5">' +
      '<button id="pv-p1-5-fresh" data-val="9.0" aria-expanded="true"></button>' +
      "</div>";

    module.settlePosition({ detail: {} });

    expect(
      document.getElementById("pv-p1-5-fresh").getAttribute("aria-expanded")
    ).toBe("true");
  });

  test("a position value with no row around it is left alone", () => {
    // Defensive: the id says position, the DOM disagrees. Nothing to carry the
    // value up to, and a throw would stop every swap after it in the response.
    page();
    const module = load();
    document.body.innerHTML +=
      '<button id="pv-p1-5-orphan" data-val="9.0"></button>';
    const orphan = document.getElementById("pv-p1-5-orphan");
    module.rememberExpanded({ detail: { tasks: [{ target: orphan }] } });

    expect(() => module.settlePosition({ detail: {} })).not.toThrow();
  });

  test("a fragment whose element has left the document is ignored", () => {
    // The lookup is by id because htmx replaces the node, so the element named
    // by the task is the old one. If the replacement never arrived there is
    // nothing to settle - and the id must still be forgotten, or it would be
    // retried against the next response.
    page();
    const module = load();
    const gone = document.createElement("button");
    gone.id = "pv-p1-5-missing";
    module.rememberExpanded({ detail: { tasks: [{ target: gone }] } });

    expect(() => module.settlePosition({ detail: {} })).not.toThrow();
    // Forgotten: a second settle with nothing swapped must also be a no-op.
    expect(() => module.settlePosition({ detail: {} })).not.toThrow();
  });

  test("a value of nothing settles as zero rather than as absent", () => {
    // `data-value` is summed, so an empty attribute would make the category
    // total `NaN` and take the whole allocation band with it.
    page();
    const module = load();
    document.body.innerHTML +=
      '<div class="position" data-value="4.5">' +
      '<button id="pv-p1-5-blank"></button></div>';
    const blank = document.getElementById("pv-p1-5-blank");
    module.rememberExpanded({ detail: { tasks: [{ target: blank }] } });

    module.settlePosition({ detail: {} });

    expect(
      document.querySelector(".position").getAttribute("data-value")
    ).toBe("0");
  });

  test("anything that is not a position value is left alone", () => {
    // The same events carry the band and every row figure. Reaching for a
    // `.position` from one of those would write a row's value into whatever
    // ancestor happened to match.
    page();
    const module = load();
    document.body.innerHTML +=
      '<div class="position" data-value="4.5">' +
      '<span id="v31566704" data-val="9.0">9.00</span></div>';
    const row = document.getElementById("v31566704");

    module.rememberExpanded({ detail: { tasks: [{ target: row }] } });
    module.settlePosition({ detail: {} });

    expect(
      document.querySelector(".position").getAttribute("data-value")
    ).toBe("4.5");
  });

  test("a key inherited from Object.prototype is not treated as a row", () => {
    // `for...in` walks the prototype chain, so any library that writes an
    // enumerable property onto `Object.prototype` - older polyfills and
    // analytics shims still do - would have this loop visit a key nobody put
    // in `expanded`. If that key happened to name a real element, its row's
    // `data-value` would be rewritten from a figure this response never sent,
    // and `toolbar.js` would total it.
    //
    // The `hasOwnProperty` guard is what stops it, and this is the only way to
    // exercise that branch: nothing else can put an inherited key there.
    page();
    const module = load();
    const intruder = "pv-p1-5-inherited";
    Object.defineProperty(Object.prototype, intruder, {
      value: "true",
      enumerable: true,
      configurable: true,
      writable: true,
    });
    try {
      document.body.innerHTML +=
        '<div class="position" data-value="4.5">' +
        '<button id="' + intruder + '" data-val="9.0"></button></div>';

      module.settlePosition({ detail: {} });

      // Untouched. Without the guard this would read "9.0".
      expect(
        document.querySelector(".position").getAttribute("data-value")
      ).toBe("4.5");
    } finally {
      delete Object.prototype[intruder];
    }
  });
});

describe("regrouping instead of reloading", () => {
  /**
   * Put a venue group on the page, laid out the way the address page lays it
   * out: a `.program-groups` per asset, a `.pgroup` inside it, and a
   * `.position` per row carrying the two attributes the server is told about.
   *
   * @param {Array} rows - `[assetId, pid]` pairs.
   */
  function positions(rows) {
    document.body.innerHTML +=
      '<div id="asset-list"></div><div id="venue-list"></div>' +
      rows
        .map(
          ([asset, pid]) =>
            `<div class="program-groups" id="pg-f${asset}"><div class="pgroup">` +
            `<div class="position" data-owner="f${asset}" data-pid="${pid}">` +
            "</div></div></div>"
        )
        .join("");
  }

  it("sends one token per position, naming the asset it belongs to", () => {
    // The asset travels with the pid so the server never has to parse a pid:
    // its internals belong to `api/position_id.py` and this already knows the
    // asset, because `data-owner` is on the row for the toolbar's sake.
    const module = load();
    positions([
      [31566704, "p1-31566704-aaaa"],
      [31566704, "p1-31566704-bbbb"],
      [0, "p1-0-cccc"],
    ]);

    module.regroup();

    const [method, target, options] = window.htmx.ajax.mock.calls[0];
    expect(method).toBe("POST");
    expect(target).toBe(`${POLL_URL}/regroup`);
    expect(options.values.pids.split(" ").sort()).toEqual([
      "0:p1-0-cccc",
      "31566704:p1-31566704-aaaa",
      "31566704:p1-31566704-bbbb",
    ]);
  });

  it("leaves an unnamed position out, because the page cannot name it either", () => {
    // A position whose pid is ambiguous renders no `data-pid`, so there is
    // nothing to send and the server excludes it to match. Counting it on one
    // side only would make its asset differ on every regroup, for ever.
    const module = load();
    positions([[31566704, "p1-31566704-aaaa"]]);
    document.body.innerHTML +=
      '<div class="position" data-owner="f31566704"></div>';

    module.regroup();

    expect(window.htmx.ajax.mock.calls[0][2].values.pids).toBe(
      "31566704:p1-31566704-aaaa"
    );
  });

  it("sends Django's CSRF token, which nothing else here would", () => {
    // **The browser found this and no unit test could have.** This is the
    // widget's only POST, made by `htmx.ajax` from a `<span>` rather than
    // submitted from a form - so there is no `csrfmiddlewaretoken` field to
    // pick up and no `hx-headers` on an ancestor to inherit, and Django
    // refused the request outright. Every test around it passed, because none
    // of them goes through the middleware.
    const module = load();
    positions([[31566704, "p1-31566704-aaaa"]]);
    document.cookie = "csrftoken=a-real-token";

    module.regroup();

    expect(window.htmx.ajax.mock.calls[0][2].headers).toEqual({
      "X-CSRFToken": "a-real-token",
    });
    document.cookie = "csrftoken=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
  });

  it("sends an empty token rather than failing to ask at all", () => {
    // A page with no CSRF cookie is one Django will refuse, and the refusal is
    // the honest outcome: the next poll finds the page stale and the reload
    // corrects it. Throwing here would take the poll down with it.
    const module = load();
    positions([[31566704, "p1-31566704-aaaa"]]);

    module.regroup();

    expect(window.htmx.ajax.mock.calls[0][2].headers).toEqual({
      "X-CSRFToken": "",
    });
  });

  it("asks once while an answer is outstanding", () => {
    // The trigger arrives on every poll until the page has caught up, and a
    // regroup takes longer than the three-second interval - so without the
    // guard a slow answer stacks requests all sending the same stale list.
    const module = load();
    positions([[31566704, "p1-31566704-aaaa"]]);

    module.regroup();
    module.regroup();
    module.regroup();

    expect(window.htmx.ajax).toHaveBeenCalledTimes(1);
  });

  it("asks again once the answer has arrived", () => {
    const module = load();
    positions([[31566704, "p1-31566704-aaaa"]]);

    module.regroup();
    module.regrouped({ detail: { holdings: "7:assets:positions" } });
    module.regroup();

    expect(window.htmx.ajax).toHaveBeenCalledTimes(2);
  });

  it("does nothing without htmx to send it", () => {
    const module = load();
    positions([[31566704, "p1-31566704-aaaa"]]);
    delete window.htmx;

    expect(() => module.regroup()).not.toThrow();
  });

  it("carries the fingerprint it caught up to into the next poll", () => {
    // **Without this the page asks for the same regroup for ever.** The poll
    // sends what the page was rendered from, and a regroup changes what the
    // page is carrying without replacing the document - so the value has to
    // move with it or every later poll finds the page stale again.
    const module = load();
    positions([[31566704, "p1-31566704-aaaa"]]);

    module.regrouped({ detail: { holdings: "7:assets:positions" } });
    localStorage.setItem("refresh", "y");
    module.poll();

    expect(window.htmx.ajax.mock.calls[0][1]).toBe(
      `${POLL_URL}?holdings=7%3Aassets%3Apositions&tab=${TAB}`
    );
    expect(
      document.querySelector("[data-holdings]").dataset.holdings
    ).toBe("7:assets:positions");
  });

  it("ignores an adoption that carries no fingerprint", () => {
    const module = load();

    expect(() => module.adopt()).not.toThrow();
    expect(document.querySelector("[data-holdings]").dataset.holdings).toBe(
      "beef1234"
    );
  });

  it("keeps the fingerprint it has when the answer carries none", () => {
    const module = load();
    positions([[31566704, "p1-31566704-aaaa"]]);

    module.regrouped({ detail: {} });
    localStorage.setItem("refresh", "y");
    module.poll();

    expect(window.htmx.ajax.mock.calls[0][1]).toBe(`${POLLED}&tab=${TAB}`);
  });

  it("survives an answer with no detail at all", () => {
    const module = load();

    expect(() => module.regrouped()).not.toThrow();
  });

  it("writes the fingerprint nowhere when the page has no carrier", () => {
    // The classic layout renders no `data-holdings`. It also gets no regroup,
    // but the handler must not be the thing that discovers that.
    page({ holdings: null });
    const module = load();

    expect(() =>
      module.regrouped({ detail: { holdings: "7:a:b" } })
    ).not.toThrow();
  });

  it("drops the venue copies of a group that was just replaced", () => {
    // **Group-by-venue moves `.pgroup` out of its asset and remembers the
    // parent on the element.** Replacing `.program-groups` under that leaves
    // the moved group pointing at a detached node, so switching back would
    // append it to nothing and the reader would watch their positions
    // disappear. The detached pointer is exactly how the stale copies are
    // told apart from the ones whose asset was not re-rendered.
    const module = load();
    positions([
      [31566704, "p1-31566704-aaaa"],
      [0, "p1-0-cccc"],
    ]);
    const venues = document.getElementById("venue-list");
    const stale = document.createElement("div");
    stale.className = "pgroup";
    stale._asastatsHome = { parent: document.createElement("div"), index: 0 };
    const live = document.createElement("div");
    live.className = "pgroup";
    live._asastatsHome = { parent: document.getElementById("pg-f0"), index: 1 };
    venues.appendChild(stale);
    venues.appendChild(live);
    window.asastatsToolbar = { regroup: jest.fn() };

    module.regrouped({ detail: { holdings: "7:a:b" } });

    expect(venues.querySelectorAll(".pgroup").length).toBe(1);
    expect(venues.firstChild).toBe(live);
    expect(window.asastatsToolbar.regroup).toHaveBeenCalled();
    delete window.asastatsToolbar;
  });

  it("leaves the venue list alone when the page has none", () => {
    // Design 2 renders no venue list. The toolbar is still asked to lay itself
    // out, because the groups that arrived are new elements either way.
    const module = load();
    window.asastatsToolbar = { regroup: jest.fn() };

    module.regrouped({ detail: { holdings: "7:a:b" } });

    expect(window.asastatsToolbar.regroup).toHaveBeenCalled();
    delete window.asastatsToolbar;
  });

  it("does not need the toolbar to be there", () => {
    // The widget loads on a page whose toolbar script may not have run, and a
    // regroup that threw would take the poll down with it.
    const module = load();
    delete window.asastatsToolbar;

    expect(() => module.regrouped({ detail: {} })).not.toThrow();
  });

  it("does not call a toolbar that cannot lay itself out", () => {
    const module = load();
    window.asastatsToolbar = {};

    expect(() => module.regrouped({ detail: {} })).not.toThrow();
    delete window.asastatsToolbar;
  });
});

describe("the refresh tooltip", () => {
  it("shows live text when the marker is present", () => {
    page();
    load();
    const control = document.getElementById("tb-refresh") || document.querySelector(".refresh label");
    expect(control.getAttribute("title")).toContain("real time");
  });

  it("shows the free text after the allowance is spent", () => {
    localStorage.setItem("refresh", "y");
    const module = load();
    module.spent();
    const control = document.getElementById("tb-refresh") || document.querySelector(".refresh label");
    expect(control.getAttribute("title")).toContain("once a minute");
  });

  it("shows the free text after a refusal hands back", () => {
    localStorage.setItem("refresh", "y");
    load();
    const marker = document.getElementById("id-liverefresh");
    marker.dispatchEvent(
      new CustomEvent("htmx:response:error", {
        detail: { ctx: { response: { status: 403 } } },
        bubbles: true,
      })
    );
    const control = document.getElementById("tb-refresh") || document.querySelector(".refresh label");
    expect(control.getAttribute("title")).toContain("once a minute");
  });
});

describe("calling restoreDisplayChoices after htmx swaps", () => {
  let mockRestoreDisplayChoices;

  beforeEach(() => {
    mockRestoreDisplayChoices = jest.fn();
    window.restoreDisplayChoices = mockRestoreDisplayChoices;
  });

  afterEach(() => {
    delete window.restoreDisplayChoices;
  });

  it("registers an htmx:after:swap listener", () => {
    load();
    const listener = attached.find(([type, , target]) => type === "htmx:after:swap" && target === document.body);
    expect(listener).toBeDefined();
  });

  it("calls restoreDisplayChoices after an htmx:after:swap event", () => {
    load();
    const listenerEntry = attached.find(([type, , target]) => type === "htmx:after:swap" && target === document.body);
    expect(listenerEntry).toBeDefined();
    listenerEntry[1]({});
    expect(mockRestoreDisplayChoices).toHaveBeenCalledTimes(1);
  });

  it("does not throw if restoreDisplayChoices is not defined", () => {
    delete window.restoreDisplayChoices;
    load();
    const listenerEntry = attached.find(([type, , target]) => type === "htmx:after:swap" && target === document.body);
    expect(listenerEntry).toBeDefined();
    expect(() => listenerEntry[1]({})).not.toThrow();
  });
});

describe("catching up on payloads a poll missed", () => {
  function seq(value) {
    document.body.dispatchEvent(
      new CustomEvent("liverefresh:seq", { detail: { seq: value } })
    );
  }

  it("sends its tab but no since before any payload has been applied", () => {
    localStorage.setItem("refresh", "y");
    load();

    jest.advanceTimersByTime(3000);

    expect(window.htmx.ajax.mock.calls[0][1]).toBe(`${POLLED}&tab=${TAB}`);
  });

  it("sends the last seq the server reported", () => {
    localStorage.setItem("refresh", "y");
    load();
    seq(41);

    jest.advanceTimersByTime(3000);

    expect(window.htmx.ajax.mock.calls[0][1]).toBe(`${POLLED}&tab=${TAB}&since=41`);
  });

  it("starts the query string itself when the URL has none", () => {
    localStorage.setItem("refresh", "y");
    page({ holdings: null });
    load();
    seq(7);

    jest.advanceTimersByTime(3000);

    expect(window.htmx.ajax.mock.calls[0][1]).toBe(`${POLL_URL}?tab=${TAB}&since=7`);
  });

  it("asks for the log's events after the seq the page was rendered at", () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true, logSeq: "40" });
    load();

    jest.advanceTimersByTime(3000);

    expect(window.htmx.ajax.mock.calls[0][1]).toBe(`${POLLED}&tab=${TAB}&logsince=40`);
  });

  it("stops sending the log's seq once a payload has been applied", () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true, logSeq: "40" });
    load();
    seq(41);

    jest.advanceTimersByTime(3000);

    expect(window.htmx.ajax.mock.calls[0][1]).toBe(`${POLLED}&tab=${TAB}&since=41`);
  });

  it("ignores an event without a numeric seq", () => {
    localStorage.setItem("refresh", "y");
    load();
    seq(41);
    seq("42");
    document.body.dispatchEvent(new CustomEvent("liverefresh:seq"));

    jest.advanceTimersByTime(3000);

    expect(window.htmx.ajax.mock.calls[0][1]).toBe(`${POLLED}&tab=${TAB}&since=41`);
  });
});

describe("the live log's currency, times and CSV copy", () => {
  const settle = async () => {
    await Promise.resolve();
    await Promise.resolve();
  };

  /** A row as the partial renders it, with its figures in both currencies. */
  function logRow({ key = null, basis = null, ts = "1791615649", what = "Floor of Pixel", algo = "+1.50 ALGO", usd = "+0.30 USD", held = "" } = {}) {
    const li = document.createElement("li");
    li.className = "livelog-row";
    if (key) li.setAttribute("data-key", key);
    if (basis) li.setAttribute("data-basis", basis);
    li.innerHTML =
      `<time class="livelog-time"${ts ? ` data-ts="${ts}"` : ""}></time>` +
      `<span class="livelog-what">${what}</span>` +
      (algo ? `<span class="livelog-value num${usd ? " livelog-algo" : ""}">${algo}</span>` : "") +
      (usd ? `<span class="livelog-value num livelog-usd">${usd}</span>` : "") +
      (held ? `<span class="livelog-held">${held}</span>` : "");
    return li;
  }

  const log = () => document.getElementById("id-livelog");
  const list = () => document.getElementById("id-livelog-list");

  function watched(cur) {
    localStorage.setItem("refresh", "y");
    if (cur) localStorage.setItem("cur", cur);
    page({ livelog: true });
  }

  it("shows the log in ALGO unless the page is in USD", () => {
    watched();
    load();

    expect(log().getAttribute("data-cur")).toBe("ALGO");
  });

  it("follows the page's USD choice", () => {
    watched("USD");
    load();

    expect(log().getAttribute("data-cur")).toBe("USD");
  });

  it("follows a currency changed by the page's own control, after the click", () => {
    watched();
    load();

    localStorage.setItem("cur", "USD");
    document.body.click();
    jest.advanceTimersByTime(0);

    expect(log().getAttribute("data-cur")).toBe("USD");
  });

  it("reads a stored EUR as the fiat side, which the CSS knows as USD", () => {
    watched();
    load();

    localStorage.setItem("cur", "EUR");
    document.body.click();
    jest.advanceTimersByTime(0);

    expect(log().getAttribute("data-cur")).toBe("USD");
  });

  it("follows a currency changed in another tab", () => {
    watched();
    load();

    localStorage.setItem("cur", "USD");
    window.dispatchEvent(new Event("storage"));

    expect(log().getAttribute("data-cur")).toBe("USD");
  });

  it("falls back to ALGO when storage is blocked", () => {
    watched("USD");
    load();
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new Error("storage is blocked");
      },
    });

    document.body.click();
    jest.advanceTimersByTime(0);

    expect(log().getAttribute("data-cur")).toBe("ALGO");
  });

  it("does nothing on a click when the page has no log", () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: false });
    load();

    document.body.click();
    expect(() => jest.advanceTimersByTime(0)).not.toThrow();
  });

  it("writes each rendered row's time in the reader's own clock", () => {
    watched();
    list().appendChild(logRow());
    load();

    const time = list().querySelector(".livelog-time");
    const expected = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" })
      .format(new Date(1791615649 * 1000));
    expect(time.textContent).toBe(expected);
    expect(time.getAttribute("datetime")).toBe(new Date(1791615649 * 1000).toISOString());
  });

  it("leaves a rendered row without a time blank", () => {
    watched();
    list().appendChild(logRow({ ts: null }));
    list().appendChild(document.createElement("li"));
    load();

    expect(list().querySelector(".livelog-time").textContent).toBe("");
  });

  it("stamps a row that arrives live without a time with its arrival", async () => {
    watched();
    load();
    jest.setSystemTime(new Date("2026-10-10T08:05:30Z"));

    list().prepend(logRow({ ts: null }));
    await settle();

    const time = list().querySelector(".livelog-time");
    expect(time.getAttribute("data-ts")).toBe(String(Date.parse("2026-10-10T08:05:00Z") / 1000 + 30));
    expect(time.textContent).not.toBe("");
  });

  it("keeps a time already written, as on a row restored from storage", async () => {
    watched();
    load();
    const row = logRow();
    row.querySelector(".livelog-time").textContent = "9:41";

    list().prepend(row);
    await settle();

    expect(row.querySelector(".livelog-time").textContent).toBe("9:41");
  });

  it("does not count a row of the other currency as new", async () => {
    watched();
    load();

    list().prepend(logRow({ basis: "usd" }));
    list().prepend(logRow({ basis: "algo" }));
    await settle();

    expect(document.getElementById("id-livelog-unread").textContent).toBe("1 new");
  });

  it("keeps 200 rows in each currency's view", async () => {
    watched();
    load();
    for (let i = 0; i < 210; i += 1) list().prepend(logRow({ basis: "usd", what: `usd ${i}` }));
    for (let i = 0; i < 150; i += 1) list().prepend(logRow({ basis: "algo", what: `algo ${i}` }));
    list().prepend(logRow({ what: "both" }));
    await settle();

    const rows = Array.from(list().children);
    expect(rows.filter((row) => row.dataset.basis === "usd")).toHaveLength(199);
    expect(rows.filter((row) => row.dataset.basis === "algo")).toHaveLength(150);
    expect(rows[0].textContent).toContain("both");
  });

  describe("the CSV", () => {
    let written;

    beforeEach(() => {
      written = jest.fn(() => Promise.resolve());
      Object.defineProperty(navigator, "clipboard", { value: { writeText: written }, configurable: true });
    });

    afterEach(() => {
      delete navigator.clipboard;
    });

    function copy() {
      const button = document.getElementById("id-livelog-copy");
      const click = new MouseEvent("click", { bubbles: true, cancelable: true });
      button.dispatchEvent(click);
      return click;
    }

    function local(seconds) {
      const date = new Date(seconds * 1000);
      const pad = (n) => String(n).padStart(2, "0");
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    }

    it("copies a header and one line per row the reader sees, in their currency", async () => {
      watched("USD");
      list().appendChild(logRow({ held: "3 held" }));
      list().appendChild(logRow({ basis: "algo", what: "Coin price 0.5 to 0.52 ALGO", algo: "+4.0%", usd: "" }));
      list().appendChild(logRow({ basis: "usd", what: "Coin price 0.1 to 0.104 USD", algo: "+4.0%", usd: "" }));
      load();

      copy();
      await settle();

      expect(written.mock.calls[0][0]).toBe(
        "Time;Event;Value;Details\n" +
          `${local(1791615649)};Floor of Pixel;+0.30 USD;3 held\n` +
          `${local(1791615649)};Coin price 0.1 to 0.104 USD;+4.0%;`
      );
    });

    it("quotes a field holding a semicolon or a quote, and flattens whitespace", async () => {
      watched();
      list().appendChild(logRow({ ts: null, what: 'Bought  "A;B"\n coin', usd: "" }));
      load();

      copy();
      await settle();

      expect(written.mock.calls[0][0].split("\n")[1]).toBe(';"Bought ""A;B"" coin";+1.50 ALGO;');
    });

    it("marks the button for a moment and does not open the log", async () => {
      watched();
      load();

      const click = copy();
      await settle();

      const button = document.getElementById("id-livelog-copy");
      expect(click.defaultPrevented).toBe(true);
      expect(button.classList.contains("copied")).toBe(true);
      jest.advanceTimersByTime(500);
      expect(button.classList.contains("copied")).toBe(false);
    });

    it("says nothing when the clipboard refuses", async () => {
      written.mockImplementation(() => Promise.reject(new Error("denied")));
      watched();
      load();

      copy();
      await settle();

      expect(document.getElementById("id-livelog-copy").classList.contains("copied")).toBe(false);
    });

    it("does nothing without a clipboard or a list", () => {
      delete navigator.clipboard;
      watched();
      load();
      expect(() => copy()).not.toThrow();

      Object.defineProperty(navigator, "clipboard", { value: { writeText: written }, configurable: true });
      list().remove();
      copy();
      expect(written).not.toHaveBeenCalled();
    });
  });
});

describe("telling the server which tab is polling", () => {
  it("keeps one id for the life of the page", () => {
    localStorage.setItem("refresh", "y");
    load();
    Math.random.mockReturnValue(0.25);

    jest.advanceTimersByTime(6000);

    const urls = window.htmx.ajax.mock.calls.map((call) => call[1]);
    expect(urls).toEqual([`${POLLED}&tab=${TAB}`, `${POLLED}&tab=${TAB}`]);
  });

  it("still sends an id when Math.random returns exactly 0", () => {
    // `(0).toString(36)` is "0", so the slice is empty and the server would
    // fall back to the shared per-bundle keys.
    Math.random.mockReturnValue(0);
    localStorage.setItem("refresh", "y");
    load();

    jest.advanceTimersByTime(3000);

    expect(window.htmx.ajax.mock.calls[0][1]).toBe(`${POLLED}&tab=t`);
  });

  it("gives two loads different ids", () => {
    localStorage.setItem("refresh", "y");
    load();
    Math.random.mockReturnValue(0.25);
    load();

    jest.advanceTimersByTime(3000);

    const tabs = window.htmx.ajax.mock.calls.map((call) => call[1].split("tab=")[1]);
    expect(new Set(tabs).size).toBe(2);
  });
});

describe("the live log below the charts", () => {
  it("moves the log into a row below the charts when a watch starts", () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true });
    load();

    const log = document.getElementById("id-livelog");
    const charts = document.getElementById("charts");
    expect(log.parentNode.className).toBe("charts-row");
    expect(charts.parentNode).toBe(log.parentNode);
    expect(charts.nextElementSibling).toBe(log);
    expect(log.hidden).toBe(false);
  });

  it("keeps the charts' own listeners when moving them into the row", () => {
    // A node moved in the DOM keeps what is bound to it, which is what lets
    // `dynamic.js` be left alone by the move.
    localStorage.setItem("refresh", "y");
    page({ livelog: true });
    const charts = document.getElementById("charts");
    const clicked = jest.fn();
    charts.addEventListener("toggle", clicked);
    load();

    charts.dispatchEvent(new Event("toggle"));

    expect(document.getElementById("charts")).toBe(charts);
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it("does not make a second row when the watch starts again", () => {
    // Coming back from a hidden tab calls `start` a second time.
    localStorage.setItem("refresh", "y");
    page({ livelog: true });
    load();
    load();

    expect(document.querySelectorAll(".charts-row")).toHaveLength(1);
    expect(document.getElementById("id-livelog").hidden).toBe(false);
  });

  it("hides the log again when the watch hands back", () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true });
    const module = load();
    expect(document.getElementById("id-livelog").hidden).toBe(false);

    module.spent();

    expect(document.getElementById("id-livelog").hidden).toBe(true);
  });

  it("stays hidden on a page with no charts to sit below", () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true, charts: false });
    load();

    const log = document.getElementById("id-livelog");
    expect(log.parentNode.className).not.toBe("charts-row");
    expect(log.hidden).toBe(true);
  });

  it("does nothing on a page without the log, as on the classic layout", () => {
    localStorage.setItem("refresh", "y");
    page();
    load();

    expect(document.querySelector(".charts-row")).toBeNull();
    expect(window.htmx.ajax).not.toHaveBeenCalled();
  });

  it("keeps the log hidden while the reader has Auto-refresh off", () => {
    page({ livelog: true });
    load();

    expect(document.getElementById("id-livelog").hidden).toBe(true);
  });

  it("reveals the log on the next tick after the reader turns Auto-refresh on", () => {
    page({ livelog: true });
    load();

    localStorage.setItem("refresh", "y");
    jest.advanceTimersByTime(3000);

    expect(document.getElementById("id-livelog").hidden).toBe(false);
  });

  it("moves the log into a right-aligned section below the classic consolidated box", () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true, charts: false, cons: true });
    load();

    const log = document.getElementById("id-livelog");
    const cons = document.getElementById("id-cons");
    expect(log.parentNode.className).toBe("livelog-section");
    expect(log.parentNode.parentNode).toBe(cons.parentNode);
    expect(cons.nextElementSibling).toBe(log.parentNode);
    expect(log.hidden).toBe(false);
  });

  it("does not move the log off the classic box once it is there", () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true, charts: false, cons: true });
    load();
    load();

    expect(document.querySelectorAll(".livelog-section")).toHaveLength(1);
  });

  /** Let the MutationObserver's callbacks run. */
  async function settle() {
    await Promise.resolve();
    await Promise.resolve();
  }

  function row(text = "Floor of Pixel") {
    const li = document.createElement("li");
    li.className = "livelog-row";
    li.textContent = text;
    return li;
  }

  it("counts rows that arrive while the log is folded", async () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true });
    load();

    document.getElementById("id-livelog-list").prepend(row());
    document.getElementById("id-livelog-list").prepend(row());
    await settle();

    const badge = document.getElementById("id-livelog-unread");
    expect(badge.hidden).toBe(false);
    expect(badge.textContent).toBe("2 new");
  });

  /** Put rows on the page as the server renders them, keyed. */
  function rendered(...keys) {
    const list = document.getElementById("id-livelog-list");
    keys.forEach((key) => {
      const li = row(key);
      li.setAttribute("data-key", key);
      list.appendChild(li);
    });
    return list;
  }

  function saved(...rows) {
    sessionStorage.setItem(`livelog:${POLL_URL}`, JSON.stringify(rows));
  }

  /** A saved row as `saveLog` writes it; a null key is a gap line. */
  function savedRow(key, html = key) {
    return key === null
      ? { html, className: "livelog-row livelog-gap", key: null }
      : { html, className: "livelog-row", key };
  }

  const texts = (list) => Array.from(list.children).map((li) => li.textContent);

  it("drops a row arriving with a key already on the page, uncounted", async () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true });
    const list = rendered("8.0", "7.0");
    load();

    const again = row("8.0");
    again.setAttribute("data-key", "8.0");
    list.prepend(again);
    await settle();

    expect(texts(list)).toEqual(["8.0", "7.0"]);
    expect(document.getElementById("id-livelog-unread").hidden).toBe(true);
  });

  it("keeps one of two rows that arrive together with the same key", async () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true });
    load();
    const list = document.getElementById("id-livelog-list");

    ["9.0", "9.0"].forEach((key) => {
      const li = row(key);
      li.setAttribute("data-key", key);
      list.prepend(li);
    });
    await settle();

    expect(texts(list)).toEqual(["9.0"]);
    expect(document.getElementById("id-livelog-unread").textContent).toBe("1 new");
  });

  it("merges saved rows around the rendered ones, newest first, without duplicates", async () => {
    // The page rendered K1, K2; the tab had K0..K3 and a gap line before reload.
    localStorage.setItem("refresh", "y");
    page({ livelog: true });
    const list = rendered("K1", "K2");
    saved(savedRow("K0"), savedRow("K1"), savedRow("K2"), savedRow("K3"), savedRow(null, "gap"));
    load();

    const first = row("K0");
    first.setAttribute("data-key", "K0");
    list.prepend(first);
    await settle();

    expect(texts(list)).toEqual(["K0", "K1", "K2", "K3", "gap"]);
    expect(list.lastElementChild.className).toBe("livelog-row livelog-gap");
    expect(list.lastElementChild.hasAttribute("data-key")).toBe(false);
    expect(document.getElementById("id-livelog-unread").hidden).toBe(true);
  });

  it("keeps a saved gap line between the rows it was between", () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true });
    const list = rendered("K1", "K2");
    saved(savedRow("K1"), savedRow(null, "gap"), savedRow("K2"));
    load();

    expect(texts(list)).toEqual(["K1", "gap", "K2"]);
  });

  it("puts saved rows newer than every rendered row above them", () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true });
    const list = rendered("K2");
    saved(savedRow("K0"), savedRow("K1"), savedRow("K2"));
    load();

    expect(texts(list)).toEqual(["K0", "K1", "K2"]);
  });

  it("restores saved rows into a log the page rendered empty", () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true });
    saved(savedRow("K1"), savedRow("K2"));
    load();

    expect(texts(document.getElementById("id-livelog-list"))).toEqual(["K1", "K2"]);
  });

  it("never matches a saved row against a rendered row without a key", () => {
    // an event from a payload without `seq` renders with no `data-key`
    localStorage.setItem("refresh", "y");
    page({ livelog: true });
    const list = rendered("K1");
    list.prepend(row("unkeyed"));
    saved(savedRow("K1"), savedRow("K2"));
    load();

    expect(texts(list)).toEqual(["unkeyed", "K1", "K2"]);
  });

  it("leaves the rendered rows alone when nothing was saved", () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true });
    const list = rendered("K1");
    load();

    expect(texts(list)).toEqual(["K1"]);
  });

  it("counts a row whose key is new to the page", async () => {
    // watchLog's MutationObserver (lines 266-271) queries for rows sharing a key.
    // When none exist, the row counts as new.
    localStorage.setItem("refresh", "y");
    page({ livelog: true });
    const list = document.getElementById("id-livelog-list");
    load();

    const newRow = row("new row");
    newRow.setAttribute("data-key", "brand-new-key");
    list.appendChild(newRow);
    await settle();

    expect(document.getElementById("id-livelog-unread").hidden).toBe(false);
    expect(document.getElementById("id-livelog-unread").textContent).toBe("1 new");
  });

  it("clears the count when the reader opens the log", async () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true });
    load();
    document.getElementById("id-livelog-list").prepend(row());
    await settle();

    const log = document.getElementById("id-livelog");
    // stubbed, not set: setting it queues jsdom's own toggle past teardown
    Object.defineProperty(log, "open", { value: true });
    log.dispatchEvent(new Event("toggle"));

    expect(document.getElementById("id-livelog-unread").hidden).toBe(true);
  });

  it("does not count rows that were already there when the watch started", async () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true });
    document.getElementById("id-livelog-list").appendChild(row("restored"));
    load();
    await settle();

    expect(document.getElementById("id-livelog-unread").hidden).toBe(true);
  });

  it("keeps the newest 200 rows and drops the oldest", async () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true });
    load();
    const list = document.getElementById("id-livelog-list");
    for (let i = 0; i < 205; i += 1) {
      list.prepend(row(`row ${i}`));
    }
    await settle();

    expect(list.children).toHaveLength(200);
    expect(list.firstElementChild.textContent).toBe("row 204");
  });

  it("opens and counts without a badge to show the count in", async () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true, unreadBadge: false });
    load();

    const log = document.getElementById("id-livelog");
    document.getElementById("id-livelog-list").prepend(row());
    await settle();
    // stubbed, not set: setting it queues jsdom's own toggle past teardown
    Object.defineProperty(log, "open", { value: true });
    log.dispatchEvent(new Event("toggle"));

    expect(document.getElementById("id-livelog-unread")).toBeNull();
    expect(document.getElementById("id-livelog-list").children).toHaveLength(1);
  });

  it("does not watch a log with no list to count rows in", async () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true, rowList: false });

    expect(() => load()).not.toThrow();
    expect(document.getElementById("id-livelog").hidden).toBe(false);
  });

  it("restores nothing into a log with no list", () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true, rowList: false });
    sessionStorage.setItem(`livelog:${POLL_URL}`, JSON.stringify([{ html: "x", className: "livelog-row", key: "1.0" }]));

    expect(() => load()).not.toThrow();
  });

  it("still shows the log when there is no MutationObserver to count with", async () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true });
    const native = window.MutationObserver;
    window.MutationObserver = undefined;
    try {
      load();
      document.getElementById("id-livelog-list").prepend(row());
      await settle();
    } finally {
      window.MutationObserver = native;
    }

    expect(document.getElementById("id-livelog").hidden).toBe(false);
    expect(document.getElementById("id-livelog-unread").hidden).toBe(true);
  });

  it("counts only rows, not other nodes that land in the list", async () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true });
    load();
    const list = document.getElementById("id-livelog-list");

    list.appendChild(document.createTextNode("stray text"));
    const span = document.createElement("span");
    list.appendChild(span);
    await settle();

    expect(document.getElementById("id-livelog-unread").hidden).toBe(true);
  });

  it("keeps the count when the log is closed again", async () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true });
    load();
    document.getElementById("id-livelog-list").prepend(row());
    await settle();

    const log = document.getElementById("id-livelog");
    log.open = false;
    log.dispatchEvent(new Event("toggle"));

    expect(document.getElementById("id-livelog-unread").textContent).toBe("1 new");
  });

  it("restores rows from sessionStorage when the log is shown", async () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true });
    const htmlContent = '<span class="livelog-what">Test content</span>';
    const pollUrl = document.getElementById("id-liverefresh")?.dataset.pollUrl || "";
    // Save in the format that saveLog uses: {html, className, key}
    sessionStorage.setItem(
      "livelog:" + pollUrl,
      JSON.stringify([
        { html: htmlContent, className: "livelog-row", key: "123.0" }
      ])
    );
    load();

    const list = document.getElementById("id-livelog-list");
    await settle();

    // Restored rows are appended to the list
    const allRows = Array.from(list.children);
    expect(allRows.length).toBeGreaterThan(0);
    const restoredRow = allRows.find(row => row.classList.contains("livelog-row") && row.innerHTML.includes("Test content"));
    expect(restoredRow).toBeDefined();
    expect(restoredRow.getAttribute("data-key")).toBe("123.0");
  });

  it("silently continues when sessionStorage has invalid JSON", async () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true });
    const pollUrl = document.getElementById("id-liverefresh")?.dataset.pollUrl || "";
    sessionStorage.setItem(
      "livelog:" + pollUrl,
      "not valid json {{"
    );
    load();

    const list = document.getElementById("id-livelog-list");
    await settle();

    expect(list.children.length).toBe(0);
  });

  it("returns early when sessionStorage has a non-array value", async () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true });
    const pollUrl = document.getElementById("id-liverefresh")?.dataset.pollUrl || "";
    sessionStorage.setItem(
      "livelog:" + pollUrl,
      JSON.stringify({ kind: "object", not: "array" })
    );
    load();

    const list = document.getElementById("id-livelog-list");
    await settle();

    expect(list.children.length).toBe(0);
  });

  it("saves rows to sessionStorage when they are added to the list", async () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true });
    load();
    const pollUrl = document.getElementById("id-liverefresh")?.dataset.pollUrl || "";

    document.getElementById("id-livelog-list").prepend(row("saved row"));
    await settle();

    const saved = JSON.parse(sessionStorage.getItem("livelog:" + pollUrl) || "[]");
    expect(saved.length).toBeGreaterThan(0);
    expect(saved[0].html).toContain("saved row");
    expect(saved[0].className).toBe("livelog-row");
  });

  it("does not duplicate rows when polling", async () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true });
    load();
    const list = document.getElementById("id-livelog-list");

    list.prepend(row("test row"));
    await settle();
    const countAfterFirst = list.children.length;

    // Simulate two more poll ticks (showLog calls restoreLog again)
    jest.advanceTimersByTime(3000);
    jest.advanceTimersByTime(3000);
    await settle();

    // Row count must not increase; restore runs only once
    expect(list.children.length).toBe(countAfterFirst);
    expect(document.getElementById("id-livelog-unread").textContent).toBe("1 new");
  });

  it("restores the log after a reload that changed the holdings", async () => {
    // The reload a holdings change orders renders a new fingerprint; the log is
    // keyed by the poll URL, which it does not change.
    localStorage.setItem("refresh", "y");
    page({ livelog: true, holdings: "beef1234" });
    load();
    const before = row("bought");
    before.setAttribute("data-key", "8.0");
    document.getElementById("id-livelog-list").prepend(before);
    await settle();

    page({ livelog: true, holdings: "cafe5678" });
    load();

    expect(texts(document.getElementById("id-livelog-list"))).toEqual(["bought"]);
  });

  it("handles non-array values in sessionStorage on restore", async () => {
    localStorage.setItem("refresh", "y");
    page({ livelog: true });
    const pollUrl = document.getElementById("id-liverefresh")?.dataset.pollUrl || "";

    // Manually test with a string instead of array
    sessionStorage.setItem("livelog:" + pollUrl, JSON.stringify("not an array"));
    load();

    const list = document.getElementById("id-livelog-list");
    // Should not restore anything and not throw
    expect(list.children.length).toBe(0);
  });
});

describe("flashing a row whose value moved (#45)", () => {
  /** An asset row as both designs render it: `details.fitem#f<id>` > summary. */
  function row(pid, value, { classic = false } = {}) {
    page();
    const id = (classic ? "ppv-" : "pv-") + pid;
    document.body.innerHTML +=
      '<details id="f5" class="fitem"><summary>Asset</summary>' +
      '<div class="position"><span id="' + id + '" class="val" data-val="' + value +
      '">x</span></div></details>';
    return document.getElementById(id);
  }

  function swap(module, subject, newValue) {
    module.rememberExpanded({ detail: { tasks: [{ target: subject }] } });
    const fresh = subject.cloneNode(false);
    fresh.setAttribute("data-val", newValue);
    subject.replaceWith(fresh);
    module.settlePosition({ detail: {} });
    return fresh;
  }

  afterEach(() => {
    document.documentElement.removeAttribute("data-flash-move");
    delete window.matchMedia;
    delete Element.prototype.animate;
  });

  test("the threshold is 2% unless display.js says otherwise; 0 is off", () => {
    const module = load();
    expect(module.flashThreshold()).toBe(2);
    document.documentElement.setAttribute("data-flash-move", "");
    expect(module.flashThreshold()).toBe(2);
    document.documentElement.setAttribute("data-flash-move", "5");
    expect(module.flashThreshold()).toBe(5);
    document.documentElement.setAttribute("data-flash-move", "0");
    expect(module.flashThreshold()).toBe(0);
    document.documentElement.setAttribute("data-flash-move", "x");
    expect(module.flashThreshold()).toBe(0);
  });

  test("a rise past the threshold tints the row's summary green, then clears", () => {
    const subject = row("p1", "100");
    const module = load();
    swap(module, subject, "103");
    const summary = document.querySelector("#f5 > summary");
    expect(summary.getAttribute("data-moved")).toBe("up");
    expect(summary.style.backgroundColor).toBe("rgba(34, 197, 94, 0.35)");
    jest.advanceTimersByTime(2500);
    expect(summary.hasAttribute("data-moved")).toBe(false);
    expect(summary.style.backgroundColor).toBe("");
  });

  test("a classic value's fall tints red, negative values by their size", () => {
    const subject = row("p1", "-100", { classic: true });
    const module = load();
    swap(module, subject, "-110");
    expect(document.querySelector("#f5 > summary").getAttribute("data-moved")).toBe("down");
  });

  test("small moves, no move, a zero or unreadable start and an off threshold do nothing", () => {
    for (const [before, after, threshold] of [
      ["100", "101", null],
      ["100", "100", null],
      ["0", "50", null],
      ["", "50", null],
      ["100", "x", null],
      ["100", "150", "0"],
    ]) {
      const subject = row("p1", before);
      const module = load();
      if (threshold !== null) document.documentElement.setAttribute("data-flash-move", threshold);
      swap(module, subject, after);
      expect(document.querySelector("[data-moved]")).toBeNull();
      document.documentElement.removeAttribute("data-flash-move");
    }
  });

  test("a value outside an asset row flashes itself, a vanished one is skipped", () => {
    page();
    document.body.innerHTML += '<span id="pv-lone" data-val="10"></span>';
    const module = load();
    const fresh = swap(module, document.getElementById("pv-lone"), "20");
    expect(fresh.getAttribute("data-moved")).toBe("up");

    const gone = document.createElement("span");
    gone.id = "pv-gone";
    gone.setAttribute("data-val", "10");
    document.body.appendChild(gone);
    module.rememberExpanded({ detail: { tasks: [{ target: gone }] } });
    gone.remove();
    expect(() => module.settlePosition({ detail: {} })).not.toThrow();
  });

  test("two positions of one asset flash its row once", () => {
    const first = row("p1", "100");
    first.parentNode.insertAdjacentHTML("beforeend", '<span id="pv-p2" data-val="100"></span>');
    const second = document.getElementById("pv-p2");
    const module = load();
    const animate = jest.fn(() => ({}));
    Element.prototype.animate = animate;
    module.rememberExpanded({ detail: { tasks: [{ target: first }, { target: second }] } });
    first.setAttribute("data-val", "200");
    second.setAttribute("data-val", "50");
    module.settlePosition({ detail: {} });
    expect(animate).toHaveBeenCalledTimes(1);
  });

  test("with animations it fades out and clears on finish, unless flashed again", () => {
    const summary = row("p1", "1") && document.querySelector("#f5 > summary");
    const module = load();
    const animations = [];
    Element.prototype.animate = jest.fn(function () {
      const animation = {};
      animations.push(animation);
      return animation;
    });
    module.flash(summary, "up");
    expect(Element.prototype.animate).toHaveBeenCalledWith(
      [{ backgroundColor: "rgba(34, 197, 94, 0.35)", offset: 0 }],
      { duration: 2500, easing: "cubic-bezier(0, 0, 0.2, 1)" }
    );
    module.flash(summary, "down");
    animations[0].onfinish();
    expect(summary.getAttribute("data-moved")).toBe("down");
    animations[1].onfinish();
    expect(summary.hasAttribute("data-moved")).toBe(false);
  });

  test("reduced motion holds the tint instead of fading it", () => {
    const summary = row("p1", "1") && document.querySelector("#f5 > summary");
    const module = load();
    Element.prototype.animate = jest.fn();
    window.matchMedia = jest.fn(() => ({ matches: true }));
    summary.style.backgroundColor = "blue";
    module.flash(summary, "down");
    expect(Element.prototype.animate).not.toHaveBeenCalled();
    expect(window.matchMedia).toHaveBeenCalledWith("(prefers-reduced-motion: reduce)");
    expect(summary.style.backgroundColor).toBe("rgba(239, 68, 68, 0.35)");
    jest.advanceTimersByTime(2500);
    expect(summary.style.backgroundColor).toBe("blue");
  });

  test("no reduced-motion preference, no animate: the timed tint", () => {
    const summary = row("p1", "1") && document.querySelector("#f5 > summary");
    const module = load();
    window.matchMedia = jest.fn(() => ({ matches: false }));
    module.flash(summary, "up");
    expect(summary.getAttribute("data-moved")).toBe("up");
  });
});
