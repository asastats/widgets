/**
 * @jest-environment jsdom
 */
const fs = require("fs");
const path = require("path");
const html = fs.readFileSync(path.resolve(__dirname, "./index.html"), "utf8");
const jquery = require("../../static/historic/jquery-2.2.4.min.js");
window.$ = jquery;
// Mock external plugins and globals
window.mainConsolidated = jest.fn();
window.ChartTheme = { follow: jest.fn() };
window.chartDatasets = {}; // consolidated.js
window.scrollToView = jest.fn(() => true);
window.htmx = { trigger: jest.fn() };
// `window.setTotalCharts = jest.fn()` used to sit here. It stubbed a function
// the widget calls and does not have, so `setCurrency` threw a ReferenceError
// in production on every switch while this suite stayed green -- the stub
// supplied the very thing that was missing. The call is `setChartsCurrency`
// now, which exists; nothing here may put it back.
window.setTotalNoNft = jest.fn();
Object.assign(navigator, {
  clipboard: {
    writeText: jest.fn().mockImplementation(() => Promise.resolve()),
  },
});
const historic = require("../../static/historic/historic.js");
const { getEvents } = require("./test_helpers");
jest.dontMock("fs");
beforeEach(() => {
  document.documentElement.innerHTML = html.toString();
  jest.clearAllMocks();
  localStorage.clear();
  historic.clearAssetsPending(); // reset in-flight loading state between tests
  // Provide Chart.js mock for all chart tests
  global.Chart = jest.fn().mockImplementation((ctx, config) => {
    const chartInstance = {
      ctx,
      config,
      data: config.data || { datasets: [{ data: [] }] },
      options: config.options || {
        scales: {
          x: { min: 0, max: 100, getValueForPixel: jest.fn(() => 50) },
        },
        plugins: { zoom: { zoom: { wheel: {}, pinch: {} }, pan: {} } },
      },
      update: jest.fn(),
      resetZoom: jest.fn(),
      resize: jest.fn(),
      scales: { x: { min: 10, max: 90, getValueForPixel: jest.fn(() => 50) } },
    };
    // Simulate zoom completion triggering during update
    chartInstance.update = jest.fn(() => {
      if (
        chartInstance.options.plugins &&
        chartInstance.options.plugins.zoom.zoom.onZoomComplete
      ) {
        chartInstance.options.plugins.zoom.zoom.onZoomComplete({
          chart: chartInstance,
        });
      }
      if (
        chartInstance.options.plugins &&
        chartInstance.options.plugins.zoom.pan.onPanComplete
      ) {
        chartInstance.options.plugins.zoom.pan.onPanComplete({
          chart: chartInstance,
        });
      }
    });
    // Attach chart to canvas for later reference in tests
    ctx.canvas.chart = chartInstance;
    return chartInstance;
  });
});
afterEach(() => {
  jest.resetModules();
  jest.clearAllTimers();
});
/*
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 * SECTION: Initialization & Reset
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 */
describe("SECTION: Initialization", function () {
  it("initHistoric exists and can run", () => {
    expect(historic.initHistoric).toBeDefined();
    expect(() => historic.initHistoric()).not.toThrow();
  });
  it("mainHistoric binds events and initializes components", function () {
    historic.mainHistoric();
    const events = global.getEvents
      ? global.getEvents($("body")[0])
      : $._data($("body")[0], "events");
    expect(events["htmx:ws:after:message:incoming"][0].handler.name).toBe(
      "messageReceived",
    );
    // Nothing is constructed any more -- the disclosures are native
    // <details> and the tabs are anchors. What mainHistoric still owns is the
    // event wiring, so that is what is asserted.
    // Named by class, not by role: the login dialog on this page is a tablist
    // too, and this handler is deliberately not on it -- see the isolation
    // tests below.
    expect($._data($(".historic-tabs")[0], "events").click).toBeDefined();
    expect($._data($(".historic-tabs")[0], "events").click).toHaveLength(1);
  });
  it("mainHistoric draws the charts in the reader's theme", function () {
    window.ChartTheme.follow.mockClear();
    historic.mainHistoric();
    expect(window.ChartTheme.follow).toHaveBeenCalledTimes(1);
    expect(window.ChartTheme.follow).toHaveBeenCalledWith(window.chartDatasets);
  });
  it("resetHistoric rebinds events and runs view setup", function () {
    document.body.innerHTML += '<div id="id-assets" data-label="ALGO"></div>';
    window.mainConsolidated.mockClear();
    document.body.innerHTML +=
      '<div class="switch"><input type="checkbox"></div>';
    historic.resetHistoric();
    // resetHistoric used to be asserted through `.tooltip()` having been
    // called. The tooltips are CSS-only now, so the thing worth checking is
    // that it still rebinds the controls in re-rendered markup -- which is
    // why the function exists.
    expect($._data($(".switch input[type=checkbox]")[0], "events").change)
      .toBeDefined();
    expect(window.mainConsolidated).toHaveBeenCalled();
  });
});
/*
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 * SECTION: Websocket communication
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 */
describe("SECTION: Websocket communication", () => {
  it("handles update_charts message", () => {
    historic.messageReceived({
      detail: {
        message: { data: JSON.stringify({
          type: "update_charts",
          data: { bars: {}, candles: {} },
        }) },
      },
    });
    expect(global.Chart).toHaveBeenCalledTimes(2);
  });
  it("handles show_update message", () => {
    historic.messageReceived({
      detail: { message: { data: JSON.stringify({ type: "show_update" }) } },
    });
    expect(document.getElementById("tupdate").hidden).toBe(false);
  });
  it("handles lock_interaction message", () => {
    // Ensure hidden inputs exist so submitView doesn't crash
    document.body.innerHTML += `
    <input id="view-x-min" />
    <input id="view-x-max" />
  `;
    // Create fresh charts → setUILockedBlur can access them
    historic.populateBarsChart({ data: { datasets: [] }, xmin: 0, xmax: 100 });
    historic.populateCandlesChart({
      data: { datasets: [] },
      xmin: 0,
      xmax: 100,
    });
    // Lock and verify blur
    historic.setUILockedBlur(true);
    expect(
      document.getElementById("id-bars").classList.contains("chart-blurred"),
    ).toBeTruthy();
    // Unlock with Update showing (a processing run ended) → the bars
    historic.tabShow("tupdate");
    historic.setUILockedBlur(false);
    expect(
      document.getElementById("id-bars").classList.contains("chart-blurred"),
    ).toBeFalsy();
    expect(document.getElementById("tbars").hidden).toBe(false);
  });
  it("an unlock leaves a tab the reader chose", () => {
    document.body.innerHTML += `
    <input id="view-x-min" />
    <input id="view-x-max" />
  `;
    historic.populateBarsChart({ data: { datasets: [] }, xmin: 0, xmax: 100 });
    historic.populateCandlesChart({ data: { datasets: [] }, xmin: 0, xmax: 100 });
    ["tsettings", "tcandles"].forEach(function (panelId) {
      historic.tabShow(panelId);
      historic.setUILockedBlur(false);
      expect(document.getElementById(panelId).hidden).toBe(false);
    });
    // lock_no_blur's unlock follows show_update: Update has to stay
    historic.tabShow("tupdate");
    historic.setUILocked(false);
    expect(document.getElementById("tupdate").hidden).toBe(false);
  });
  it("handles lock_no_blur message", () => {
    historic.messageReceived({
      detail: {
        message: { data: JSON.stringify({ type: "lock_no_blur", locked: true }) },
      },
    });
    expect($("body").css("cursor")).toBe("progress");
  });
  it("handles lock_interaction message via messageReceived", () => {
    // hidden inputs prevent any crash if submitView is called
    document.body.innerHTML += `
      <input id="view-x-min" />
      <input id="view-x-max" />
    `;
    historic.populateBarsChart({ data: { datasets: [] }, xmin: 0, xmax: 100 });
    historic.populateCandlesChart({ data: { datasets: [] }, xmin: 0, xmax: 100 });
    // Silence chart.update to prevent zoom/pan callbacks from firing
    const barsChart = document.getElementById('id-bars').chart;
    const candlesChart = document.getElementById('id-candles').chart;
    const originalUpdateBars = barsChart.update;
    const originalUpdateCandles = candlesChart.update;
    barsChart.update = jest.fn();
    candlesChart.update = jest.fn();
    // Send message – line 103 is executed
    historic.messageReceived({
      detail: { message: { data: JSON.stringify({ type: 'lock_interaction', locked: true }) } }
    });
    // Verify effect
    expect(document.getElementById('id-bars').classList.contains('chart-blurred')).toBeTruthy();
    // Restore
    barsChart.update = originalUpdateBars;
    candlesChart.update = originalUpdateCandles;
  });
  it("ignores messages with an unrecognized type", () => {
    // Which panel is open at the start is the template's business, so record
    // it rather than naming one. The previous version asserted that `tupdate`
    // was the open panel, which was true only because the old fixture had been
    // captured with that tab selected -- an accident of whoever saved the page,
    // baked into the test as if it were the page's initial state.
    const panels = ["tbars", "tcandles", "tupdate", "tsettings"];
    const before = panels.map((id) => document.getElementById(id).hidden);

    // None of the four recognized `message.type` values match, so the
    // if/else-if chain falls through without calling anything.
    expect(() =>
      historic.messageReceived({
        detail: { message: { data: JSON.stringify({ type: "something_else" }) } },
      }),
    ).not.toThrow();

    // No tab switch happened.
    expect(panels.map((id) => document.getElementById(id).hidden)).toEqual(
      before,
    );
  });
  it("falls back to resetHistoric on raw HTML (JSON parse error)", () => {
    window.mainConsolidated.mockClear();
    historic.messageReceived({ detail: { message: { data: "<div>Bad JSON</div>" } } });
    expect(window.mainConsolidated).toHaveBeenCalled(); // mainConsolidated is called inside resetHistoric
  });
});

describe("SECTION: Assets loading state", () => {
  beforeEach(() => {
    // #id-assets exists in the fixture; the hidden show inputs do not.
    document.body.innerHTML +=
      '<input id="show-x-val" /><input id="show-label" />';
    if (!document.getElementById("id-assets")) {
      document.body.innerHTML += '<div id="id-assets"></div>';
    }
  });
  it("submitShow shows an instant loading placeholder and sends the request", () => {
    historic.submitShow(3, "ALGO", "12 Mar 2024");
    const assets = document.getElementById("id-assets");
    expect(assets.getAttribute("aria-busy")).toBe("true");
    // `.assets-spinner`, not the old `.preloader-wrapper`: this assertion was
    // green while the element it found had no rule in the widget's stylesheet
    // and rendered nothing. A spinner assertion is only worth making against a
    // class the stylesheet actually draws.
    expect(assets.querySelector(".assets-spinner")).not.toBeNull();
    expect(assets.textContent).toContain("12 Mar 2024");
    expect(window.htmx.trigger).toHaveBeenCalledWith("#id-show", "submit");
  });
  it("submitShow without a point label shows a generic message", () => {
    historic.submitShow(3, null, null);
    expect(document.getElementById("id-assets").textContent).toContain(
      "Loading portfolio",
    );
  });
  it("barChartClicked echoes a string date label in the loading state", () => {
    // labels[selectedIdx] is a string, so the whenLabel ternary takes its
    // truthy branch and the date is echoed.
    historic.barChartClicked({
      chart: {
        getElementsAtEventForMode: () => [{ index: 1, datasetIndex: 0 }],
        data: {
          datasets: [{ label: "ALGO" }],
          labels: ["1 Jan 2024", "12 Mar 2024"],
        },
      },
    });
    expect(document.getElementById("id-assets").textContent).toContain(
      "Loading portfolio for 12 Mar 2024",
    );
  });
  it("submitShow stages the inputs before the in-flight guard", () => {
    historic.submitShow(3, "ALGO", null);
    // A second (guarded) call still updates the hidden inputs, but does not
    // re-send: htmx.trigger stays at one call.
    historic.submitShow(4, "USDC", null);
    expect(document.getElementById("show-x-val").value).toBe("4");
    expect(window.htmx.trigger).toHaveBeenCalledTimes(1);
    // once the stream completes, a new request is allowed again
    historic.clearAssetsPending();
    historic.submitShow(5, "NFT", null);
    expect(window.htmx.trigger).toHaveBeenCalledTimes(2);
  });
  it("assets_end clears the loading state so a new request is allowed", () => {
    historic.submitShow(3, "ALGO", null);
    expect(window.htmx.trigger).toHaveBeenCalledTimes(1);
    historic.messageReceived({
      detail: { message: { data: JSON.stringify({ type: "assets_end" }) } },
    });
    historic.submitShow(4, "USDC", null);
    expect(window.htmx.trigger).toHaveBeenCalledTimes(2);
  });
  it("showUpdate stops the loading state and reveals the update tab", () => {
    historic.submitShow(3, "ALGO", null);
    historic.showUpdate();
    const assets = document.getElementById("id-assets");
    expect(assets.getAttribute("aria-busy")).toBeNull();
    expect(assets.innerHTML).toBe("");
    expect(document.getElementById("tupdate").hidden).toBe(false);
  });
  it("showAssetsError speaks the reader's language", () => {
    const english = global.gettext;
    global.gettext = (msgid) => "hr: " + msgid;
    historic.showAssetsError();
    global.gettext = english;
    expect($("#id-assets").text()).toBe("hr: Couldn't load this timestamp. Please try again.");
  });

  it("showAssetsError shows a retryable message", () => {
    historic.submitShow(3, "ALGO", null);
    historic.showAssetsError();
    const assets = document.getElementById("id-assets");
    expect(assets.getAttribute("aria-busy")).toBeNull();
    expect(assets.textContent).toContain("try again");
  });
  it("assets_begin enters streaming and clears the watchdog", () => {
    historic.submitShow(3, "ALGO", null); // arms the watchdog, requestPending = true
    historic.messageReceived({
      detail: { message: { data: JSON.stringify({ type: "assets_begin" }) } },
    });
    // While streaming, a raw-HTML fragment is swapped by htmx and NOT re-initialised.
    window.mainConsolidated.mockClear();
    historic.messageReceived({
      detail: { message: { data: '<ul id="id-asa-list"></ul>' } },
    });
    expect(window.mainConsolidated).not.toHaveBeenCalled();
    // assets_end ends streaming and runs the one-time init.
    historic.messageReceived({
      detail: { message: { data: JSON.stringify({ type: "assets_end" }) } },
    });
    expect(window.mainConsolidated).toHaveBeenCalled();
  });
  it("repaints the chart to draw then erase the pending marker", () => {
    document.body.innerHTML += '<canvas id="id-bars"></canvas>';
    historic.populateBarsChart({
      data: { datasets: [], labels: [] },
      xmin: 0,
      xmax: 100,
    });
    const chart = document.getElementById("id-bars").chart;
    chart.render = jest.fn(); // production charts have render(); the mock does not
    // A click sets the pending marker and calls submitShow -> drawPendingMarker.
    historic.barChartClicked({
      chart: {
        getElementsAtEventForMode: () => [{ index: 3, datasetIndex: 0 }],
        data: { datasets: [{ label: "ALGO" }], labels: [] },
      },
    });
    expect(chart.render).toHaveBeenCalledTimes(1); // marker drawn
    historic.clearAssetsPending();
    expect(chart.render).toHaveBeenCalledTimes(2); // marker erased
  });
});

describe("SECTION: Pending-segment marker plugin", () => {
  function pendingBarsChart() {
    document.body.innerHTML +=
      '<canvas id="id-bars"></canvas><input id="show-x-val" /><input id="show-label" />';
    historic.populateBarsChart({
      data: { datasets: [], labels: [] },
      xmin: 0,
      xmax: 100,
    });
    const chart = document.getElementById("id-bars").chart;
    // Point the module-level pendingMarker at this chart via the real click path.
    historic.barChartClicked({
      chart: {
        getElementsAtEventForMode: () => [{ index: 3, datasetIndex: 0 }],
        data: { datasets: [{ label: "ALGO" }], labels: [] },
      },
    });
    return chart;
  }
  function spyCtx() {
    return {
      save: jest.fn(),
      beginPath: jest.fn(),
      moveTo: jest.fn(),
      lineTo: jest.fn(),
      setLineDash: jest.fn(),
      stroke: jest.fn(),
      restore: jest.fn(),
    };
  }

  it("is a no-op when no segment is pending", () => {
    historic.clearAssetsPending(); // pendingMarker = null
    expect(() =>
      historic.pendingMarkerPlugin.afterDraw({ id: "other" }),
    ).not.toThrow();
  });
  it("draws a dashed line at the pending segment", () => {
    const chart = pendingBarsChart();
    // A different chart is ignored (pendingMarker.chart !== chart).
    const other = { ctx: spyCtx() };
    historic.pendingMarkerPlugin.afterDraw(other);
    expect(other.ctx.stroke).not.toHaveBeenCalled();
    chart.ctx = spyCtx();
    chart.chartArea = { top: 0, bottom: 100 };
    chart.scales = { x: { getPixelForValue: () => 42 } };
    historic.pendingMarkerPlugin.afterDraw(chart);
    expect(chart.ctx.stroke).toHaveBeenCalled();
  });
  it("skips drawing when the pixel is off-scale", () => {
    const chart = pendingBarsChart();
    chart.ctx = spyCtx();
    chart.chartArea = { top: 0, bottom: 100 };
    chart.scales = { x: { getPixelForValue: () => NaN } };
    historic.pendingMarkerPlugin.afterDraw(chart);
    expect(chart.ctx.stroke).not.toHaveBeenCalled();
  });
  it("swallows drawing errors so it never breaks the chart", () => {
    const chart = pendingBarsChart();
    chart.chartArea = { top: 0, bottom: 100 };
    chart.scales = { x: { getPixelForValue: () => 42 } };
    chart.ctx = {
      save: () => {
        throw new Error("boom");
      },
    };
    expect(() => historic.pendingMarkerPlugin.afterDraw(chart)).not.toThrow();
  });
});
/*
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 * SECTION: HTMX Submitters
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 */
describe("SECTION: HTMX Submitters", () => {
  beforeEach(() => {
    document.body.innerHTML += `
      <input id="show-x-val" /><input id="show-label" />
      <input id="view-x-min" /><input id="view-x-max" />
    `;
  });
  it("submitShow updates inputs and triggers htmx", () => {
    historic.submitShow(100, "ALGO");
    expect(document.getElementById("show-x-val").value).toBe("100");
    expect(document.getElementById("show-label").value).toBe("ALGO");
    expect(window.htmx.trigger).toHaveBeenCalledWith("#id-show", "submit");
  });
  it("submitView updates inputs and triggers htmx", () => {
    historic.submitView(10, 50);
    expect(document.getElementById("view-x-min").value).toBe("10");
    expect(document.getElementById("view-x-max").value).toBe("50");
    expect(window.htmx.trigger).toHaveBeenCalledWith("#id-view", "submit");
  });
});
/*
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 * SECTION: Charts helper functions
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 */
describe("SECTION: Charts helper functions", () => {
  beforeEach(() => {
    document.body.innerHTML += `
      <input id="show-x-val" /><input id="show-label" />
      <input id="view-x-min" /><input id="view-x-max" />
    `;
  });
  it("handleCandleClick triggers submitShow with correct timestamp based on modifiers", () => {
    const chart = {
      data: {
        datasets: [{ data: [{ x: 10, ot: 11, ct: 22, ht: 33, lt: 44 }] }],
      },
    };
    historic.handleCandleClick({ ctrlKey: true }, 10, chart, 0);
    expect(document.getElementById("show-x-val").value).toBe("11");
    historic.handleCandleClick({ ctrlKey: true }, 10, chart, 1);
    expect(document.getElementById("show-x-val").value).toBe("22");
    historic.handleCandleClick({ ctrlKey: false }, 10, chart, 1);
    expect(document.getElementById("show-x-val").value).toBe("33");
    historic.handleCandleClick({ ctrlKey: false }, 10, chart, 0);
    expect(document.getElementById("show-x-val").value).toBe("44");
  });
  it("barChartClicked handles intersection events", () => {
    document.body.innerHTML +=
      '<div class="active"><div><div class="unit">ALGO</div></div></div>';
    // First trigger will hit submitShow because `shownTime != selectedIdx` (undefined != 5)
    const evtShow = {
      chart: {
        getElementsAtEventForMode: () => [{ index: 5, datasetIndex: 0 }],
        data: { datasets: [{ label: "ALGO" }] },
      },
    };
    historic.barChartClicked(evtShow);
    expect(window.htmx.trigger).toHaveBeenCalledWith("#id-show", "submit");
    // Second trigger bypasses `submitShow` by making `selectedIdx` undefined
    // (`undefined != undefined` is false), thus calling `scrollToUnit`
    const evtScroll = {
      chart: {
        getElementsAtEventForMode: () => [
          { index: undefined, datasetIndex: 0 },
        ],
        data: { datasets: [{ label: "ALGO" }] },
      },
    };
    historic.barChartClicked(evtScroll);
    expect(window.scrollToView).toHaveBeenCalled();
  });
  it("barChartClicked does nothing when no points are hit", () => {
    const evt = {
      chart: {
        getElementsAtEventForMode: () => [],
        data: { datasets: [{ label: "ALGO" }] },
      },
    };
    expect(() => historic.barChartClicked(evt)).not.toThrow();
    expect(window.htmx.trigger).not.toHaveBeenCalled();
    expect(window.scrollToView).not.toHaveBeenCalled();
  });
  it("handleCandleClick picks the closest of multiple candles", () => {
    // second candle is farther away, exercising findNearest's `diff < minDiff`
    // false branch (the loop must NOT replace an already-closer nearest candle)
    const chart = {
      data: {
        datasets: [
          {
            data: [
              { x: 10, ot: 1, ct: 2, ht: 3, lt: 4 },
              { x: 100, ot: 10, ct: 20, ht: 30, lt: 40 },
            ],
          },
        ],
      },
    };
    historic.handleCandleClick({ ctrlKey: false }, 12, chart, 0);
    expect(document.getElementById("show-x-val").value).toBe("4");
  });
  it("viewChanged triggers submitView with scale limits unless suppressed", () => {
    const evt = { chart: { scales: { x: { min: 5, max: 95 } } } };
    historic.viewChanged(evt);
    expect(window.htmx.trigger).toHaveBeenCalledWith("#id-view", "submit");
    // Test zoom suppression coverage during chart update
    window.htmx.trigger.mockClear();
    historic.populateCharts({ bars: { data: {} }, candles: { data: {} } });
    // Re-populate hits the update block which enables `suppressZoom=true` during the update
    historic.populateCharts({ bars: { data: {} }, candles: { data: {} } });
    expect(window.htmx.trigger).not.toHaveBeenCalled(); // The mock update fires zoom events while suppressed
  });
  it("populates and binds canvas touch/mouse events for candles", () => {
    jest.useFakeTimers();
    document.body.innerHTML += '<canvas id="id-candles"></canvas>';
    historic.populateCandlesChart({
      data: { datasets: [{ data: [{ x: 50, ot: 1, ct: 2, ht: 3, lt: 4 }] }] },
      xmin: 0,
      xmax: 100,
    });
    const canvas = document.getElementById("id-candles");
    canvas.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width: 100,
      height: 100,
    });
    // Test mouse down
    canvas.dispatchEvent(new MouseEvent("mousedown", { button: 0 }));
    expect(document.getElementById("show-x-val").value).toBe("4"); // lt (button 0, no ctrl)
    // Middle-click (button 1) exercises the right-hand operand of `evt.button === 0 || evt.button === 1`
    document.getElementById("show-x-val").value = "";
    canvas.dispatchEvent(new MouseEvent("mousedown", { button: 1 }));
    expect(document.getElementById("show-x-val").value).toBe("3"); // ht (button 1, no ctrl)
    // Any other button exercises the false branch of the `||` condition (handler is a no-op)
    document.getElementById("show-x-val").value = "";
    canvas.dispatchEvent(new MouseEvent("mousedown", { button: 2 }));
    expect(document.getElementById("show-x-val").value).toBe("");
    // Test touch start (long press timeout)
    const touchStartEvt = new Event("touchstart");
    touchStartEvt.touches = [{ clientX: 50 }];
    canvas.dispatchEvent(touchStartEvt);
    jest.advanceTimersByTime(650);
    expect(document.getElementById("show-x-val").value).toBe("3"); // ht (button 1 forced in touch handler)
    // Test touch start with >1 touch (should return early)
    const touchStartMultiple = new Event("touchstart");
    touchStartMultiple.touches = [{ clientX: 50 }, { clientX: 60 }];
    canvas.dispatchEvent(touchStartMultiple);
    // Test touch cancelations
    canvas.dispatchEvent(new Event("touchmove"));
    canvas.dispatchEvent(new Event("touchend"));
    jest.useRealTimers();
  });
  it("updateChart correctly updates state", () => {
    const mockChartInstance = {
      data: {},
      options: { scales: { x: {} } },
      update: jest.fn(),
      resetZoom: jest.fn(),
    };
    historic.updateChart(mockChartInstance, {
      data: { labels: ["a"] },
      xmin: 0,
      xmax: 10,
    });
    expect(mockChartInstance.data.labels[0]).toBe("a");
    expect(mockChartInstance.update).toHaveBeenCalled();
    expect(mockChartInstance.resetZoom).toHaveBeenCalled();
  });
  it("onHover changes cursor style", () => {
    historic.populateBarsChart({ data: { datasets: [] }, xmin: 0, xmax: 100 });
    historic.populateCandlesChart({
      data: { datasets: [] },
      xmin: 0,
      xmax: 100,
    });
    const mockEvent = { native: { target: { style: {} } } };
    // bars chart
    const barsChart = document.getElementById("id-bars").chart;
    barsChart.options.onHover(mockEvent, []);
    expect(mockEvent.native.target.style.cursor).toBe("default");
    barsChart.options.onHover(mockEvent, [{}]);
    expect(mockEvent.native.target.style.cursor).toBe("pointer");
    // candles chart
    const candlesChart = document.getElementById("id-candles").chart;
    candlesChart.options.onHover(mockEvent, []);
    expect(mockEvent.native.target.style.cursor).toBe("default");
    candlesChart.options.onHover(mockEvent, [{}]);
    expect(mockEvent.native.target.style.cursor).toBe("pointer");
  });
});
/*
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 * SECTION: Currency functions
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 */
describe("SECTION: Currency functions", () => {
  it("formats currency correctly", () => {
    expect(historic.cur(1234.567)).toBe("1,234.57");
    expect(historic.dec6(1234.5678912)).toBe("1,234.567891");
  });
  it("setCurrency returns false if element missing", () => {
    document.body.innerHTML = "";
    expect(historic.setCurrency("USD")).toBe(false);
  });
  it("setCurrency manipulates DOM based on USD/ALGO", () => {
    document.body.innerHTML = `
      <div class="pricetip" data-price="0.25" data-pricealgo="4.0" data-total="100"></div>
      <span class="val cons-value" data-val="100"></span>
      <span class="val" data-val="50"></span>
      <div class="switch"><input type="checkbox"></div>
    `;
    historic.setCurrency("USD");
    expect($(".pricetip")[0].innerHTML).toBe("100.00 USD");
    expect($(".switch input").prop("checked")).toBe(true);
    // This used to assert `dataset.position === "right"`. That attribute was
    // Materialize's tooltip API and had done nothing since the conversion, so
    // the test was pinning a value nothing read. What decides where the tip
    // goes now is `.htip-bottom`, and a plain figure does not get it.
    expect($("span.val")[1].classList.contains("htip")).toBe(true);
    expect($("span.val")[1].classList.contains("htip-bottom")).toBe(false);
    expect($("span.val")[0].classList.contains("htip-bottom")).toBe(true);
    historic.setCurrency("ALGO");
    expect($(".pricetip")[0].innerHTML).toBe("25.00 ALGO");
    expect($(".switch input").prop("checked")).toBe(false);
  });
  it("toggleCurrency flips state and sets localStorage", () => {
    document.body.innerHTML =
      '<div class="switch"><input type="checkbox" checked></div>';
    const checkbox = $(".switch input")[0];
    historic.toggleCurrency.call(checkbox);
    expect(localStorage.getItem("hcur")).toBe("USD");
  });
  it("toggleCurrency sets ALGO when unchecked", () => {
    document.body.innerHTML =
      '<div class="switch"><input type="checkbox"></div>';
    const checkbox = $(".switch input")[0];
    historic.toggleCurrency.call(checkbox);
    expect(localStorage.getItem("hcur")).toBe("ALGO");
  });
});
/*
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 * SECTION: The currency switch and the charts
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *
 * The reported fault: the listed figures followed the ALGO/USD switch and the
 * candlestick and bar charts did not. `setCurrency` ended by calling
 * `setTotalCharts()`, a function this widget does not have -- it belongs to the
 * website, where it retitles the allocation doughnuts, and the call came across
 * with the copied `setCurrency` while the function did not. Every switch threw
 * a ReferenceError there, after the figures were rewritten and before the
 * checkbox was synced.
 *
 * The suite could not have caught it: it stubbed `window.setTotalCharts`,
 * supplying the very thing production was missing. That stub is gone.
 *
 * The engine only ever sends ALGO, so the charts are drawn from a kept copy of
 * its payload and rescaled per switch. These test that the rescaling is right,
 * that it is taken from the original figures rather than the drawn ones, and
 * that a candle's timestamps are not treated as money.
 */
describe("the currency switch and the charts", () => {
  /** One bar chart and one candlestick, in ALGO, as the engine sends them. */
  function payload() {
    return {
      bars: {
        data: {
          labels: ["a", "b"],
          datasets: [{ label: "ALGO", data: [100, 50] }],
        },
        xmin: 0,
        xmax: 10,
      },
      candles: {
        data: {
          datasets: [
            {
              data: [
                { x: 1700000000, o: 100, h: 200, l: 50, c: 150,
                  ot: 1700000001, ht: 1700000002, lt: 1700000003, ct: 1700000004 },
              ],
            },
          ],
        },
        xmin: 0,
        xmax: 10,
      },
    };
  }

  function mountPrice(price = "0.25") {
    document.body.innerHTML = `
      <div class="pricetip" data-price="${price}" data-pricealgo="4.0" data-total="100"></div>
      <div class="switch"><input type="checkbox"></div>
      <canvas id="id-bars"></canvas><canvas id="id-candles"></canvas>
      <input id="view-x-min" /><input id="view-x-max" /><div id="id-view"></div>
    `;
  }

  /**
   * Load a fresh copy of the widget, so its charts start out unbuilt.
   *
   * `chartBars` and `chartCandles` are module state and the suite requires the
   * module once, so by the time these run some earlier test has already built
   * them: `populateCharts` would take its update branch and quietly refresh a
   * chart attached to a canvas two tests ago, while the one mounted here stayed
   * empty. The Chart mock hangs the instance off the canvas it was given, so a
   * chart that is never constructed cannot be found at all.
   */
  function freshHistoric() {
    jest.resetModules();
    return require("../../static/historic/historic.js");
  }

  it("leaves the payload alone in ALGO", () => {
    const source = payload();

    expect(historic.chartsInCurrency(source, "ALGO", "0.25")).toBe(source);
  });

  it("divides every bar height by the ALGO price in USD", () => {
    // 0.25 ALGO per USD, so 100 ALGO is 400 USD.
    const charts = historic.chartsInCurrency(payload(), "USD", "0.25");

    expect(charts.bars.data.datasets[0].data).toEqual([400, 200]);
  });

  it("scales a candle's four prices and none of its timestamps", () => {
    // The reason the money keys are listed explicitly: `ot`/`ht`/`lt`/`ct` are
    // what `handleCandleClick` sends back to ask the server about a moment in
    // time, and `x` places the candle. Divided by the price, every one of them
    // would name a date in 1970.
    const candle = historic.chartsInCurrency(payload(), "USD", "0.25")
      .candles.data.datasets[0].data[0];

    expect(candle.o).toBe(400);
    expect(candle.h).toBe(800);
    expect(candle.l).toBe(200);
    expect(candle.c).toBe(600);
    expect(candle.x).toBe(1700000000);
    expect(candle.ot).toBe(1700000001);
    expect(candle.ht).toBe(1700000002);
    expect(candle.lt).toBe(1700000003);
    expect(candle.ct).toBe(1700000004);
  });

  it("does not touch the payload it was given", () => {
    // The whole reason the engine's payload is kept separately. If the drawn
    // charts were the source, flipping the switch twice would divide by the
    // price twice and the charts would walk towards zero.
    const source = payload();

    historic.chartsInCurrency(source, "USD", "0.25");

    expect(source.bars.data.datasets[0].data).toEqual([100, 50]);
    expect(source.candles.data.datasets[0].data[0].o).toBe(100);
  });

  it("keeps ALGO when there is no usable price", () => {
    // `.pricetip` carries the price and arrives with the rendered figures; a
    // chart frame can land before it does. Dividing by nothing would blank the
    // charts, so an unusable price means the payload is drawn as it came.
    [null, undefined, "", "not a number", "0"].forEach((price) => {
      const source = payload();
      expect(historic.chartsInCurrency(source, "USD", price)).toBe(source);
    });
  });

  it("leaves a figure it cannot read alone", () => {
    expect(historic.scaleFigure(null, 0.25)).toBe(null);
    expect(historic.scaleFigure("", 0.25)).toBe("");
    expect(historic.scaleFigure("40", 0.25)).toBe(160);
  });

  it("passes a null point through rather than reading keys off it", () => {
    // Chart.js uses null for a gap in a series.
    expect(historic.pointInCurrency(null, 0.25)).toBe(null);
  });

  it("scales a bar given as a point object", () => {
    expect(historic.pointInCurrency({ x: 5, y: 100 }, 0.25)).toEqual({
      x: 5,
      y: 400,
    });
  });

  it("returns a chart with no data untouched", () => {
    expect(historic.chartInCurrency(undefined, 0.25)).toBe(undefined);
    const bare = { xmin: 0, xmax: 1 };
    expect(historic.chartInCurrency(bare, 0.25)).toBe(bare);
  });

  it("copes with a dataset carrying no data array", () => {
    const charts = historic.chartInCurrency(
      { data: { datasets: [{ label: "ALGO" }] } },
      0.25,
    );

    expect(charts.data.datasets[0].data).toEqual([]);
    expect(charts.data.datasets[0].label).toBe("ALGO");
  });

  it("reads the reader's currency and the page's price", () => {
    mountPrice("0.5");

    expect(historic.currentCurrency()).toBe("ALGO");
    localStorage.setItem("hcur", "USD");
    expect(historic.currentCurrency()).toBe("USD");
    expect(historic.currentPrice()).toBe("0.5");
  });

  it("has no price to report before the figures arrive", () => {
    document.body.innerHTML = "";

    expect(historic.currentPrice()).toBe(null);
  });

  it("draws a chart that arrives while the reader is in USD", () => {
    // The second half of the same fault. Even once the switch redrew the
    // charts, a frame pushed by the engine afterwards would come in at ALGO
    // scale and sit there until the reader flipped the switch again.
    mountPrice("0.25");
    localStorage.setItem("hcur", "USD");
    const widget = freshHistoric();

    widget.populateCharts(payload());

    const bars = document.getElementById("id-bars").chart;
    expect(bars.data.datasets[0].data).toEqual([400, 200]);
  });

  it("redraws both charts when the switch is thrown", () => {
    mountPrice("0.25");
    const widget = freshHistoric();
    widget.populateCharts(payload());
    const bars = document.getElementById("id-bars").chart;
    const candles = document.getElementById("id-candles").chart;
    expect(bars.data.datasets[0].data).toEqual([100, 50]);

    widget.setCurrency("USD");

    expect(bars.data.datasets[0].data).toEqual([400, 200]);
    expect(candles.data.datasets[0].data[0].o).toBe(400);
    expect(bars.update).toHaveBeenCalled();
    expect(candles.update).toHaveBeenCalled();
  });

  it("names the currency on the axis when the switch is thrown", () => {
    // **Nothing on these charts said what they were showing.** The figures
    // beside them carry their unit; the charts carried none, so a reader who
    // flipped the switch watched every bar change height with nothing saying
    // what they were now reading.
    mountPrice("0.25");
    const widget = freshHistoric();
    widget.populateCharts(payload());
    const bars = document.getElementById("id-bars").chart;
    const candles = document.getElementById("id-candles").chart;

    widget.setCurrency("USD");

    expect(bars.options.scales.y.title).toEqual({ display: true, text: "USD" });
    expect(candles.options.scales.y.title).toEqual({
      display: true,
      text: "USD",
    });

    widget.setCurrency("ALGO");

    expect(bars.options.scales.y.title.text).toBe("ALGO");
    expect(candles.options.scales.y.title.text).toBe("ALGO");
  });

  it("builds the axis in the currency the reader last chose", () => {
    // The switch is remembered in `hcur` and the charts are built before
    // `setCurrency` runs, so a title hardcoded to ALGO would be wrong on every
    // visit by a reader who last chose dollars - briefly, then corrected,
    // which reads as a bug in the figures themselves.
    mountPrice("0.25");
    localStorage.setItem("hcur", "USD");
    const widget = freshHistoric();

    widget.populateCharts(payload());

    expect(
      document.getElementById("id-bars").chart.options.scales.y.title.text
    ).toBe("USD");
  });

  it("falls back to ALGO when storage cannot be read", () => {
    // Private mode, or site data blocked. ALGO is what the engine sent, so it
    // is the honest label when nothing says otherwise.
    const widget = freshHistoric();
    const getItem = jest
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(() => {
        throw new Error("blocked");
      });
    try {
      expect(widget.axisTitle()).toEqual({ display: true, text: "ALGO" });
    } finally {
      getItem.mockRestore();
    }
  });

  it("leaves a chart it cannot label alone", () => {
    // `setCurrency` runs on pages where a chart was never built - the bars and
    // the candles are separate tabs, and an unprocessed page has neither.
    const widget = freshHistoric();

    expect(() => widget.setAxisTitle(undefined, "USD")).not.toThrow();
    expect(() => widget.setAxisTitle({}, "USD")).not.toThrow();
    expect(() =>
      widget.setAxisTitle({ options: { scales: {} } }, "USD")
    ).not.toThrow();
  });

  it("switching back and forth does not shrink the charts", () => {
    // The compounding this is built to prevent: rescale from the drawn figures
    // and four flips leave the charts at a 256th of their value.
    mountPrice("0.25");
    const widget = freshHistoric();
    widget.populateCharts(payload());
    const bars = document.getElementById("id-bars").chart;

    widget.setCurrency("USD");
    widget.setCurrency("ALGO");
    widget.setCurrency("USD");
    widget.setCurrency("ALGO");

    expect(bars.data.datasets[0].data).toEqual([100, 50]);
  });

  it("switches currency before any chart data has arrived", () => {
    // `resetHistoric` calls `setCurrency` on every `assets_end`, and the charts
    // come down a different message. The figures still have to convert when
    // there is nothing to redraw yet.
    mountPrice("0.25");
    const widget = freshHistoric();

    expect(() => widget.setCurrency("USD")).not.toThrow();
    expect($(".switch input").prop("checked")).toBe(true);
  });

  it("switches currency when the payload arrived but the charts were not built", () => {
    // A chart frame landing before the canvases exist: the payload is kept and
    // the draw throws, so the two pieces of state disagree. `messageReceived`
    // swallows that throw, which leaves the reader on a page whose switch must
    // still work.
    document.body.innerHTML = `
      <div class="pricetip" data-price="0.25" data-pricealgo="4.0" data-total="100"></div>
      <div class="switch"><input type="checkbox"></div>
    `;
    const widget = freshHistoric();
    try {
      widget.populateCharts(payload());
    } catch (error) {
      // No canvas to draw on; the payload has been kept all the same.
    }

    expect(() => widget.setCurrency("USD")).not.toThrow();
  });

  it("does not ask the server for a view it has not changed", () => {
    // A currency is not a pan. The x axis is time and the switch does not move
    // it, so nothing here may reach `submitView`.
    mountPrice("0.25");
    const widget = freshHistoric();
    widget.populateCharts(payload());
    htmx.trigger.mockClear();

    widget.setCurrency("USD");

    expect(htmx.trigger).not.toHaveBeenCalled();
  });
});
/*
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 * SECTION: Helper functions
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 */
describe("SECTION: Helper functions", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  it("copyToClipboard copies prev element text", () => {
    document.body.innerHTML =
      '<span>TextToCopy</span><button class="copy"></button>';
    const btn = $(".copy")[0];
    historic.copyToClipboard.call(btn);
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("TextToCopy");
    jest.runAllTimers();
    expect($("span").css("color")).not.toBe("#ababab");
  });
  it("copyToClipboard does nothing when clipboard API is unavailable", () => {
    document.body.innerHTML =
      '<span>TextToCopy</span><button class="copy"></button>';
    const btn = $(".copy")[0];
    const originalClipboard = navigator.clipboard;
    const writeTextMock = originalClipboard.writeText;
    delete navigator.clipboard;
    expect(() => historic.copyToClipboard.call(btn)).not.toThrow();
    expect(writeTextMock).not.toHaveBeenCalled();
    Object.assign(navigator, { clipboard: originalClipboard });
  });
  it("deferImages updates src, skips empty, and handles fallback", () => {
    document.body.innerHTML = `
      <img class="nft" data-src="real.jpg" src="placeholder.jpg" />
      <img class="nft" src="placeholder.jpg" />
    `;
    const images = document.getElementsByClassName("nft");
    historic.deferImages(images);
    expect(images[0].getAttribute("src")).toBe("real.jpg");
    expect(images[1].getAttribute("src")).toBe("placeholder.jpg"); // Untouched
    // Trigger error fallback
    images[0].onerror();
    expect(images[0].src).toContain("nft.png");
  });
  it("isItemInArray correctly checks array membership", () => {
    expect(historic.isItemInArray(undefined, [])).toBe(true);
    expect(historic.isItemInArray(1, [1, 2, 3])).toBe(true);
    expect(historic.isItemInArray(5, [1, 2, 3])).toBe(false);
  });
  it("filterChange toggles visibility and handles comma split", () => {
    document.body.innerHTML = `
      <input id="filter" value="ALGO great" />   <!-- both words match the text -->
      <div class="collapsible">
        <div id="item1" class="fitem"><span>ALGO is great</span></div>
      </div>
    `;
    $("#item1").hide();
    // Valid key (13 = enter)
    historic.filterChange({ keyCode: 13 });
    expect(document.getElementById("item1").style.display).not.toBe("none");
    // Invalid key
    $("#item1").hide();
    historic.filterChange({ keyCode: 999 });
    expect(document.getElementById("item1").style.display).toBe("none");
  });
  it("filterChange splits on commas when the comma count exceeds spaces", () => {
    document.body.innerHTML = `
      <input id="filter" value="ALGO,great" />
      <div class="collapsible">
        <div id="item1" class="fitem"><span>ALGO is great</span></div>
      </div>
    `;
    $("#item1").hide();
    historic.filterChange({ keyCode: 13 });
    expect(document.getElementById("item1").style.display).not.toBe("none");
  });
  it("getNodesThatContain dedupes multiple matches within the same fitem", () => {
    document.body.innerHTML = `
      <input id="filter" value="ALGO" />
      <div class="collapsible">
        <div id="item1" class="fitem">
          <span>ALGO one</span>
          <span>ALGO two</span>
        </div>
      </div>
    `;
    $("#item1").hide();
    // Two text nodes match within the same .fitem, so the second match
    // exercises isItemInArray's "already added" (skip) branch.
    historic.filterChange({ keyCode: 13 });
    expect(document.getElementById("item1").style.display).not.toBe("none");
  });
  it("filterChange handles empty filter (resets visibility)", () => {
    document.body.innerHTML =
      '<input id="filter" value="" /><div class="fitem" style="display:none;"></div>';
    historic.filterChange({ keyCode: 13 });
    expect(document.querySelector(".fitem").style.display).not.toBe("none");
  });
  it("showMatchedNodes unhides intersecting nodes and returns false if none", () => {
    document.body.innerHTML = `
      <div class="collapsible">
        <div class="fitem"><div id="match1" style="display:none"></div></div>
        <div class="fitem"><div id="match2" style="display:none"></div></div>
      </div>
    `;
    // Multiple matches intersection
    historic.showMatchedNodes([["match1", "match2"], ["match1"]]);
    expect(document.getElementById("match1").style.display).not.toBe("none");
    expect(document.getElementById("match2").style.display).toBe("none");
    // Empty matches
    expect(historic.showMatchedNodes([])).toBe(false);
  });
  it("showMatchedNodes reveals nfticon with matching id and skips non-matching ones", () => {
    document.body.innerHTML = `
    <div class="collapsible">
      <div id="match1" class="fitem" style="display:none;"></div>
      <div class="nfticon" id="tmatch1" style="display:none;"></div>
      <div class="nfticon" id="tother" style="display:none;"></div>
    </div>
  `;
    historic.showMatchedNodes([["match1"], ["match1"]]);
    expect(document.getElementById("match1").style.display).not.toBe("none");
    expect(document.getElementById("tmatch1").style.display).not.toBe("none");
    // "tother" doesn't match "t" + id, exercising the skip (false) branch
    expect(document.getElementById("tother").style.display).toBe("none");
  });
  it("scrollToUnit handles normal, NFT, LOFTY, and unknown units", () => {
    document.body.innerHTML = `
      <div id="id-nft"></div>
      <div class="active"><div><div class="unit">LOFTY-123</div></div></div>
      <div class="active"><div><div class="unit">ALGO</div></div></div>
    `;
    historic.scrollToUnit("NFT");
    expect(window.scrollToView).toHaveBeenCalled();
    historic.scrollToUnit("LOFTY");
    expect(window.scrollToView).toHaveBeenCalled();
    historic.scrollToUnit("ALGO");
    expect(window.scrollToView).toHaveBeenCalled();
    // Unknown unit does not crash
    expect(() => historic.scrollToUnit("UNKNOWN")).not.toThrow();
    // unmoved delay path
    window.scrollToView.mockReturnValueOnce(true);
    historic.scrollToUnit("ALGO");
    jest.runAllTimers();
  });
  it("scrollToUnit skips scheduling a click when header's parent is already active", () => {
    document.body.innerHTML = `
      <div class="active">
        <div class="mid">
          <div class="inner">
            <div class="unit">ALGO2</div>
          </div>
        </div>
      </div>
    `;
    const triggerSpy = jest.spyOn($.fn, "trigger");
    historic.scrollToUnit("ALGO2");
    jest.runAllTimers();
    expect(window.scrollToView).toHaveBeenCalled();
    expect(triggerSpy).not.toHaveBeenCalledWith("click");
    triggerSpy.mockRestore();
  });
  it("scrollToUnit uses the full duration delay when unmoved is falsy", () => {
    document.body.innerHTML = `
      <div class="active"><div><div class="unit">ALGO</div></div></div>
    `;
    window.scrollToView.mockReturnValueOnce(false);
    expect(() => historic.scrollToUnit("ALGO")).not.toThrow();
    jest.runAllTimers();
    expect(window.scrollToView).toHaveBeenCalled();
  });
  it("tabShow runs without crashing if charts are missing", () => {
    expect(() => historic.tabShow("tbars")).not.toThrow();
    expect(() => historic.tabShow("tcandles")).not.toThrow();
  });
  it("tabShow does nothing for unrelated tab ids", () => {
    expect(() => historic.tabShow("tsettings")).not.toThrow();
  });
  it("tabShow resizes existing charts", () => {
    // Force fresh creation so canvas.chart is attached by the mock
    historic.populateBarsChart({ data: { datasets: [] }, xmin: 0, xmax: 100 });
    historic.populateCandlesChart({
      data: { datasets: [] },
      xmin: 0,
      xmax: 100,
    });
    // Bars tab. tabShow takes the panel id now rather than the panel element
    // Materialize handed it, and it reveals the panel as well as resizing --
    // a chart built while its container was hidden has no measured size.
    historic.tabShow("tbars");
    const barsCanvas = document.getElementById("id-bars");
    expect(barsCanvas.chart.resize).toHaveBeenCalled();
    expect(document.getElementById("tbars").hidden).toBe(false);
    // Candles tab
    historic.tabShow("tcandles");
    const candlesCanvas = document.getElementById("id-candles");
    expect(candlesCanvas.chart.resize).toHaveBeenCalled();
    expect(document.getElementById("tbars").hidden).toBe(true);
  });

  it("tabShow reports an unknown panel id instead of throwing", () => {
    expect(historic.tabShow("nosuchpanel")).toBe(false);
  });

  it("tabShow refuses a panel that is not one of this widget's", () => {
    // `#modal-tab-wallet` exists -- it is a panel in base.html's login dialog --
    // so an existence check alone accepts it, and accepting it means hiding
    // every `.historic-tab-panel` to reveal something this function does not
    // own. The id has to name one of these four.
    expect(document.getElementById("modal-tab-wallet")).not.toBeNull();
    expect(historic.tabShow("modal-tab-wallet")).toBe(false);
    expect(document.getElementById("tbars").hidden).toBe(false);
  });

  it("a tab with no href is ignored rather than clearing every panel", () => {
    // `.replace("#", "")` on a missing href would otherwise ask tabShow for
    // the empty string, which matches no panel.
    //
    // The stray anchor is clicked by its own id. This used to click
    // `$('[role="tab"]').last()`, which is not it: the page carries the login
    // dialog's tablist further down the document, so `last()` was the dialog's
    // Wallet tab and the anchor this test appends was never touched. The test
    // passed on markup it had not exercised and the fallback below stayed
    // uncovered.
    historic.mainHistoric();
    document.querySelector('.historic-tabs[role="tablist"]').insertAdjacentHTML(
      "beforeend", '<a role="tab" id="stray-tab">Stray</a>'
    );
    var before = document.getElementById("tbars").hidden;
    $("#stray-tab").trigger("click");
    expect(document.getElementById("stray-tab")).not.toBeNull();
    expect(document.getElementById("tbars").hidden).toBe(before);
  });

  it("a tab click reveals the panel its href points at", () => {
    // The whole chain: mainHistoric delegates from the tablist, tabClick
    // reads the href, tabShow reveals the panel and marks the tab selected.
    historic.mainHistoric();
    $('[role="tab"][href="#tcandles"]').trigger("click");
    expect(document.getElementById("tcandles").hidden).toBe(false);
    expect(
      $('[role="tab"][href="#tcandles"]').attr("aria-selected")
    ).toBe("true");
    expect($('[role="tab"][href="#tbars"]').attr("aria-selected")).toBe("false");
  });

  it("a tab click prevents the anchor's default navigation", () => {
    // These are `<a href="#tcandles">`. Left to itself the browser would jump
    // to the panel's fragment and write it into the address bar, so a reload
    // or a shared link would land on a tab the page then re-hides on load.
    historic.mainHistoric();
    var event = $.Event("click");
    $('[role="tab"][href="#tcandles"]').trigger(event);
    expect(event.isDefaultPrevented()).toBe(true);
  });

  it("the login dialog's tabs do not drive this widget's tabs", () => {
    // base.html puts a login dialog on this page whose tabs are built to the
    // same shape -- `<a role="tab" href="#modal-tab-...">` inside a
    // `[role=tablist]`, over panels toggled with `hidden`. `mainHistoric` used
    // to delegate from every tablist in the document, so clicking Wallet in
    // that dialog ran tabShow for a panel that is not one of these four, and
    // `child !== panel` was true for all of them: every chart panel hidden,
    // every historic tab deselected. Closing the dialog left an empty page.
    historic.mainHistoric();
    expect(document.getElementById("tbars").hidden).toBe(false);

    var event = $.Event("click");
    $('[role="tab"][href="#modal-tab-wallet"]').trigger(event);

    expect(document.getElementById("tbars").hidden).toBe(false);
    expect($('[role="tab"][href="#tbars"]').attr("aria-selected")).toBe("true");
    // The handler must not have run at all, which the two assertions above
    // cannot show on their own: `tabShow` refuses a foreign panel id, so it
    // would leave the page looking exactly like this even if the click had
    // reached it. `preventDefault` is the part that has no second lock -- it
    // happens before the id is examined, and stopping the login dialog's own
    // anchors from navigating is not this widget's business. Only `historic.js`
    // is loaded here, so nothing else could have prevented it.
    expect(event.isDefaultPrevented()).toBe(false);
  });

  it("this widget's tabs do not deselect the login dialog's", () => {
    // The other direction of the same fault, and the one that ran unprompted:
    // `showBars()` fires on load and on every unlock, and while the
    // `aria-selected` sweep was unscoped it cleared the flag on the dialog's
    // Log in tab too -- leaving a dialog whose tabs were all marked
    // unselected, styled by `aria-selected:bg-base-100`.
    historic.mainHistoric();
    historic.showBars();
    expect(
      $('[role="tab"][href="#modal-tab-login"]').attr("aria-selected")
    ).toBe("true");
  });
  it("toggleTotalNoNft sets state and calls generic function", () => {
    document.body.innerHTML =
      '<div class="totalnonft"><input type="checkbox" checked></div>';
    historic.toggleTotalNoNft.call($(".totalnonft input")[0]);
    expect(localStorage.getItem("htotalnonft")).toBe("y");
    expect(window.setTotalNoNft).toHaveBeenCalledWith("y");
  });
  it("toggleTotalNoNft clears state when unchecked", () => {
    document.body.innerHTML =
      '<div class="totalnonft"><input type="checkbox"></div>';
    historic.toggleTotalNoNft.call($(".totalnonft input")[0]);
    // jest-localstorage-mock returns null (not "") when reading back an
    // empty-string value, so just assert it's falsy / cleared.
    expect(localStorage.getItem("htotalnonft")).toBeFalsy();
    expect(window.setTotalNoNft).toHaveBeenCalledWith("");
  });
  it("openModalConfirmReset and resetData handle form resets", () => {
    document.body.innerHTML = `
      <button id="id-reset"></button>
      <button id="id_confirm"></button>
      <button id="id_cclose"></button>
      <p id="id_pconfirm"></p>
      <dialog id="id_modalconfirm"></dialog>
      <form id="id-reset-form"></form>
    `;
    // jsdom implements <dialog> as an ordinary element: showModal is simply
    // absent, so it has to be supplied. historic.js guards on its presence
    // for exactly that reason.
    var dialog = document.getElementById("id_modalconfirm");
    dialog.showModal = jest.fn();
    // Deliberately left without `showModal` on the second pass below: the
    // widget host renders this partial on pages where <dialog> is
    // unsupported, and reading through a missing method would throw inside
    // the click handler.
    // Bind main events manually for testing
    historic.mainHistoric();
    // Mock the form submit function
    document.getElementById("id-reset").submit = jest.fn();
    // trigger resets
    $("#id-reset").trigger("click");
    expect(dialog.showModal).toHaveBeenCalled();
    $("#id_confirm").trigger("click");
    expect(document.getElementById("id-reset").submit).toHaveBeenCalled();

    delete dialog.showModal;
    expect(function () { $("#id-reset").trigger("click"); }).not.toThrow();

    dialog.close = jest.fn();
    $("#id_cclose").trigger("click");
    expect(dialog.close).toHaveBeenCalled();
    delete dialog.close;
    expect(function () { $("#id_cclose").trigger("click"); }).not.toThrow();
    dialog.remove();
    expect(function () { $("#id_cclose").trigger("click"); }).not.toThrow();
  });
});


/*
 * The full-size image shown while an NFT thumbnail is hovered. The portfolio
 * page has had this since before the conversion; these rows carry the same
 * `data-path`, and only the handler was missing here.
 */
describe("NFT preview", () => {
  /** Add a thumbnail to the page, as a streamed row would. */
  function addThumbnail(attrs) {
    const img = document.createElement("img");
    img.className = "nfticon";
    Object.keys(attrs || {}).forEach((key) => {
      if (key === "path") img.dataset.path = attrs[key];
      else img.setAttribute(key, attrs[key]);
    });
    document.body.appendChild(img);
    return img;
  }

  function preview() {
    return document.getElementById("id-nft-preview");
  }

  it("opens a preview holding the full-size image", () => {
    const thumb = addThumbnail({ path: "/full/nft.png", alt: "Fugu #1" });

    historic.nftShowPreview.call(thumb);

    expect(preview()).not.toBeNull();
    expect(preview().querySelector("img").getAttribute("src")).toBe("/full/nft.png");
    expect(preview().querySelector("img").alt).toBe("Fugu #1");
  });

  it("positions the preview against the thumbnail", () => {
    // The coordinates are the whole point: unstyled and unpositioned, the
    // preview lands at the end of the document instead of beside the row.
    const thumb = addThumbnail({ path: "/full/nft.png" });
    thumb.getBoundingClientRect = () => ({ bottom: 120, left: 40 });

    historic.nftShowPreview.call(thumb);

    expect(preview().style.top).toBe("128px");
    expect(preview().style.left).toBe("40px");
  });

  it("carries an empty alt when the thumbnail has none", () => {
    const thumb = addThumbnail({ path: "/full/nft.png" });

    historic.nftShowPreview.call(thumb);

    expect(preview().querySelector("img").alt).toBe("");
  });

  it("shows nothing for a thumbnail with no full image", () => {
    // Building one anyway would produce an <img src=""> -- a broken-image box
    // hovering over the page.
    const thumb = addThumbnail({ alt: "no path" });

    historic.nftShowPreview.call(thumb);

    expect(preview()).toBeNull();
  });

  it("replaces an open preview rather than stacking them", () => {
    const first = addThumbnail({ path: "/full/one.png" });
    const second = addThumbnail({ path: "/full/two.png" });

    historic.nftShowPreview.call(first);
    historic.nftShowPreview.call(second);

    expect(document.querySelectorAll(".nftpreview").length).toBe(1);
    expect(preview().querySelector("img").getAttribute("src")).toBe("/full/two.png");
  });

  it("closes an open preview", () => {
    const thumb = addThumbnail({ path: "/full/nft.png" });
    historic.nftShowPreview.call(thumb);

    historic.nftHidePreview();

    expect(preview()).toBeNull();
  });

  it("closes nothing when none is open", () => {
    expect(() => historic.nftHidePreview()).not.toThrow();
    expect(preview()).toBeNull();
  });

  it("reaches rows that arrived after the page was wired", () => {
    // Rows stream in as htmx websocket batches long after mainHistoric runs,
    // so the handlers are delegated from the document. Bound to the
    // thumbnails directly, this thumbnail would be inert.
    historic.mainHistoric();
    const thumb = addThumbnail({ path: "/full/late.png" });

    $(thumb).trigger("mouseover");
    expect(preview()).not.toBeNull();

    $(thumb).trigger("click");
    expect(preview()).toBeNull();
  });

  it("closes when the pointer leaves the thumbnail", () => {
    // What the Materialize tooltip on the portfolio page did, and what this
    // page should do: otherwise the preview hangs over the rows below while
    // the reader carries on down the list.
    historic.mainHistoric();
    const thumb = addThumbnail({ path: "/full/nft.png" });

    $(thumb).trigger("mouseover");
    expect(preview()).not.toBeNull();

    $(thumb).trigger("mouseleave");

    expect(preview()).toBeNull();
  });
});


/*
 * The tooltips are CSS-only: the class comes from the host stylesheet, and it
 * reads `data-tip`. This page wrote `data-tooltip` -- Materialize's attribute
 * -- so every tooltip carried a value that nothing displayed.
 */
describe("currency tooltips", () => {
  function priceElement() {
    document.body.innerHTML =
      '<span class="pricetip" data-price="2" data-pricealgo="0.5" ' +
      'data-total="100" data-totalwnft="200" data-totalnft="10"></span>' +
      '<span class="val" data-val="4"></span>';
    return document.querySelector(".pricetip");
  }

  it("writes the attribute the styling reads", () => {
    var price = priceElement();

    historic.setCurrency("USD");

    expect(price.dataset.tip).toBeDefined();
    expect(price.dataset.tooltip).toBeUndefined();
  });

  it("writes it in ALGO too", () => {
    var price = priceElement();

    historic.setCurrency("ALGO");

    expect(price.dataset.tip).toContain("USD");
    expect(document.querySelector(".val").dataset.tip).toBeDefined();
  });
});
/*
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 * SECTION: The loading bar
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *
 * daisyUI's indeterminate `<progress>`: `historic.js` clears `hidden` while
 * there is work in flight and sets it again when the work is done.
 *
 * A bundle whose data is already computed never gets an unlock message -- its
 * assets simply stream in and stop -- so `assets_end` has to take it down.
 */
describe("the loading bar", () => {
  function mountBar() {
    document.body.innerHTML +=
      '<progress class="historic-progress progress progress-primary" hidden></progress>';
    return document.querySelector(".historic-progress");
  }

  it("goes up when the widget starts working", () => {
    const bar = mountBar();

    historic.mainHistoric();

    expect(bar.hidden).toBe(false);
  });

  it("comes down once the assets have arrived", () => {
    const bar = mountBar();
    historic.mainHistoric();

    historic.clearAssetsPending();

    expect(bar.hidden).toBe(true);
  });

  it("comes down on assets_end, which is the message that ends the wait", () => {
    // The path a reader actually takes: the engine streams the assets and says
    // it is done. No lock message is involved.
    const bar = mountBar();
    historic.mainHistoric();

    historic.messageReceived({
      detail: { message: { data: JSON.stringify({ type: "assets_end" }) } },
    });

    expect(bar.hidden).toBe(true);
  });

  it("says nothing when the page has no loading bar", () => {
    document.querySelectorAll(".historic-progress").forEach((el) => el.remove());

    expect(() => historic.clearAssetsPending()).not.toThrow();
  });
});
/*
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 * SECTION: Tooltips
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *
 * The markup used `.tooltip`, which is DaisyUI's. It worked only because this
 * widget renders inside the site's base template -- the framework-class
 * dependency a widget is not supposed to have. `.htip` is the widget's own and
 * is defined in its own stylesheet.
 *
 * Two dead paths went with the rename. `data-tip` was written to every
 * `span.val` while only `.pricetip` carried the class that displays it, so
 * every other figure computed a tip on each switch that nothing could show;
 * and the `data-position` written beside it was Materialize's API, doing
 * nothing since the conversion.
 */
describe("tooltips", () => {
  function mount() {
    document.body.innerHTML = `
      <div class="pricetip htip" data-price="0.25" data-pricealgo="4.0" data-total="100"></div>
      <span class="val cons-value" data-val="100"></span>
      <span class="val" data-val="50"></span>
      <div class="switch"><input type="checkbox"></div>
    `;
  }

  it("gives a figure both the text and the class that shows it", () => {
    // The payload used to be written without the class, so it was never seen.
    mount();

    historic.setCurrency("USD");

    const figure = document.querySelectorAll("span.val")[1];
    expect(figure.dataset.tip).toBe("50.00 ALGO");
    expect(figure.classList.contains("htip")).toBe(true);
  });

  it("puts the category row's tip below it and every other one above", () => {
    // The row sits at the top of an open card, where an upward tip is clipped.
    mount();

    historic.setCurrency("ALGO");

    expect(
      document.querySelector(".cons-value").classList.contains("htip-bottom"),
    ).toBe(true);
    expect(
      document.querySelectorAll("span.val")[1].classList.contains("htip-bottom"),
    ).toBe(false);
  });

  it("takes the placement back off when a figure stops needing it", () => {
    // `toggle` rather than `add`, so an element reused for something else does
    // not keep a placement that no longer applies.
    mount();
    const figure = document.querySelectorAll("span.val")[1];
    historic.setHistoricTip(figure, "x");
    figure.classList.add("cons-value");
    historic.setHistoricTip(figure, "y");
    expect(figure.classList.contains("htip-bottom")).toBe(true);

    figure.classList.remove("cons-value");
    historic.setHistoricTip(figure, "z");

    expect(figure.classList.contains("htip-bottom")).toBe(false);
  });

  it("never asks for DaisyUI's class", () => {
    // The whole point of the rename: nothing here may reintroduce `.tooltip`,
    // because the widget's stylesheet cannot style that name without also
    // overriding the host's tooltip for the rest of the page.
    mount();

    historic.setCurrency("USD");

    expect(document.querySelectorAll(".tooltip")).toHaveLength(0);
  });
});

describe("the total's tooltip and the keyboard", () => {
  function mount() {
    document.body.innerHTML = `
      <h2 class="historic-total">
        <span class="sr-only">Total value:</span>
        <span class="pricetip htip" tabindex="0" aria-describedby="id-total-tip"
              data-price="0.25" data-pricealgo="4.0" data-total="100"
              data-tip="100.00 USD (4.00 USD/ALGO)">25.00 ALGO</span>
        <span id="id-total-tip" class="sr-only">100.00 USD (4.00 USD/ALGO)</span>
      </h2>
      <div class="switch"><input type="checkbox"></div>
    `;
  }

  it("keeps the announced description in step with the switch", () => {
    // The visual tip is `content: attr(data-tip)`, which is not dependably in
    // the accessibility tree. The hidden span is what a screen reader reads,
    // so it going stale would be worse than having none: it would announce a
    // rate that is no longer on screen.
    mount();

    historic.setCurrency("USD");

    const note = document.getElementById("id-total-tip");
    expect(note.textContent).toBe(document.querySelector(".pricetip").dataset.tip);
    expect(note.textContent).toContain("ALGO/USD");
  });

  it("switching back updates it again", () => {
    mount();
    historic.setCurrency("USD");

    historic.setCurrency("ALGO");

    expect(document.getElementById("id-total-tip").textContent).toBe(
      document.querySelector(".pricetip").dataset.tip,
    );
  });

  it("leaves a figure that asks for no description alone", () => {
    // Only the total is described; every other tip repeats an amount the
    // currency switch already gives, so the rest stay pointer conveniences
    // rather than several dozen new tab stops.
    mount();
    const figure = document.createElement("span");
    figure.className = "val";
    figure.dataset.val = "5";
    document.body.appendChild(figure);

    expect(() => historic.setCurrency("USD")).not.toThrow();
    expect(figure.hasAttribute("aria-describedby")).toBe(false);
  });

  it("says nothing when the description element has gone", () => {
    mount();
    document.getElementById("id-total-tip").remove();

    expect(() => historic.setCurrency("USD")).not.toThrow();
  });
});

describe("a reader whose fiat is EUR", () => {
  // The host's fiat is EUR at today's rate; the snapshot carries its own.
  afterEach(() => {
    global.Fiat = fiatStub();
  });

  function page({ snapshotRate = "0.5" } = {}) {
    global.Fiat = fiatStub("EUR", 0.9, "€");
    document.body.innerHTML =
      '<span class="pricetip" data-price="2" data-pricealgo="0.5" ' +
      'data-total="100" data-totalwnft="200" data-totalnft="10"' +
      (snapshotRate === null ? "" : ' data-snapshot-rate="' + snapshotRate + '"') +
      "></span>" +
      '<span class="val" data-val="4"></span>' +
      '<div class="switch"><input type="checkbox"></div>';
    return document.querySelector(".pricetip");
  }

  function source(fiatBlock) {
    const charts = {
      bars: { data: { datasets: [{ data: [100, 50, 10] }] }, xmin: 0, xmax: 2 },
      candles: {
        data: {
          datasets: [
            {
              data: [
                { x: 1000, o: 100, h: 200, l: 50, c: 150, ot: 1, ht: 2, lt: 3, ct: 4 },
              ],
            },
          ],
        },
      },
    };
    if (fiatBlock !== undefined) charts.fiat = fiatBlock;
    return charts;
  }

  it("shows the snapshot in EUR at the snapshot's own rate", () => {
    const price = page();

    historic.setCurrency("EUR");

    // 100 USD at 0.5 EUR per USD
    expect(price.innerHTML).toBe("50.00 EUR");
    expect(price.dataset.tip).toContain(" ALGO/EUR)");
    // 4 ALGO at 2 ALGO per USD is 2 USD, so 1 EUR
    expect(document.querySelector(".val").innerHTML).toBe("1.00 EUR");
    expect(document.querySelector(".switch input").checked).toBe(true);
  });

  it("reads a stored USD as the fiat side", () => {
    page();

    historic.setCurrency("USD");

    expect(document.querySelector(".pricetip").innerHTML).toBe("50.00 EUR");
  });

  it("puts EUR in the tooltips on the ALGO side", () => {
    const price = page();

    historic.setCurrency("ALGO");

    expect(price.innerHTML).toBe("200.00 ALGO");
    expect(price.dataset.tip).toBe("50.00 EUR (0.25 EUR/ALGO)");
    expect(document.querySelector(".val").dataset.tip).toBe("1.00 EUR");
  });

  it("falls back to USD for a snapshot without its rate", () => {
    const price = page({ snapshotRate: null });

    historic.setCurrency("EUR");

    expect(price.innerHTML).toBe("100.00 USD");
    expect(historic.historicFiat(price)).toEqual({ code: "USD", rate: 1 });
  });

  it("stores the reader's fiat when switched on", () => {
    page();
    const checkbox = document.querySelector(".switch input");
    checkbox.checked = true;

    historic.toggleCurrency.call(checkbox);

    expect(localStorage.setItem).toHaveBeenCalledWith("hcur", "EUR");
  });

  it("labels the axes with the reader's fiat", () => {
    page();
    expect(historic.axisLabel("USD")).toBe("EUR");
    expect(historic.axisLabel("ALGO")).toBe("ALGO");
  });

  it("converts each bar at its own rate and each candle price at its own time", () => {
    page();
    const charts = historic.chartsInCurrency(
      source({
        bars: [{ USD: 0.2, EUR: 0.1 }, { USD: 0.4, EUR: 0.3 }, null],
        candles: { 1: { EUR: 0.1 }, 2: { EUR: 0.2 }, 3: { EUR: 0.5 } },
      }),
      "EUR",
      "2",
    );

    // fallback for the bar and the candle price without a rate: 2 ALGO per USD
    // at today's 0.9 EUR per USD
    expect(charts.bars.data.datasets[0].data).toEqual([
      expect.closeTo(10),
      expect.closeTo(15),
      expect.closeTo(10 * 0.9 / 2),
    ]);
    const candle = charts.candles.data.datasets[0].data[0];
    expect(candle.o).toBeCloseTo(10);
    expect(candle.h).toBeCloseTo(40);
    expect(candle.l).toBeCloseTo(25);
    expect(candle.c).toBeCloseTo(150 * 0.9 / 2);
    expect(candle.ct).toBe(4);
    expect(charts.fiat.candles[1]).toEqual({ EUR: 0.1 });
  });

  it("leaves a point without any rate empty rather than in ALGO", () => {
    page();
    const charts = historic.chartsInCurrency(source({ bars: [] }), "EUR", null);

    expect(charts.bars.data.datasets[0].data).toEqual([null, null, null]);
    expect(charts.candles.data.datasets[0].data[0].o).toBe(null);
  });

  it("converts an older payload at today's price", () => {
    page();
    const charts = historic.chartsInCurrency(source(), "EUR", "2");

    expect(charts.bars.data.datasets[0].data[0]).toBeCloseTo(100 * 0.9 / 2);
  });

  it("keeps an older payload in ALGO with no price at all", () => {
    page();
    const payload = source();

    expect(historic.chartsInCurrency(payload, "EUR", null)).toBe(payload);
  });
});

describe("chartInCurrency with one rate", () => {
  it("divides every point by it", () => {
    const charts = historic.chartInCurrency({ data: { datasets: [{ data: [100, 50] }] } }, 0.25);

    expect(charts.data.datasets[0].data).toEqual([400, 200]);
  });
});

describe("a host without fiat.js", () => {
  afterEach(() => {
    global.Fiat = fiatStub();
  });

  it("reads everything as USD", () => {
    delete global.Fiat;

    const fallback = historic.fiat();

    expect(fallback.code()).toBe("USD");
    expect(fallback.rate()).toBe(1);
    expect(fallback.isFiatSide("USD")).toBe(true);
    expect(fallback.isFiatSide("ALGO")).toBe(false);
    expect(fallback.isFiatSide(null)).toBe(false);
    expect(historic.axisLabel("USD")).toBe("USD");
  });
});

describe("phone-width charts", () => {
  afterEach(() => {
    delete window.matchMedia;
  });
  it("narrowScreen is false without matchMedia", () => {
    delete window.matchMedia;
    expect(historic.narrowScreen()).toBe(false);
  });
  it("narrowScreen follows the media query", () => {
    window.matchMedia = jest.fn(() => ({ matches: true }));
    expect(historic.narrowScreen()).toBe(true);
    expect(window.matchMedia).toHaveBeenCalledWith("(max-width: 600px)");
  });
  it("bars get a tall shape and a bottom legend on a phone", () => {
    window.matchMedia = jest.fn(() => ({ matches: true }));
    historic.populateBarsChart({ data: { datasets: [] }, xmin: 0, xmax: 100 });
    historic.populateCandlesChart({ data: { datasets: [] }, xmin: 0, xmax: 100 });
    const bars = global.Chart.mock.calls[0][1].options;
    const candles = global.Chart.mock.calls[1][1].options;
    expect(bars.aspectRatio).toBe(0.9);
    expect(bars.plugins.legend.position).toBe("bottom");
    expect(bars.scales.y.ticks.autoSkip).toBe(true);
    expect(bars.scales.x.ticks.maxTicksLimit).toBe(6);
    expect(candles.aspectRatio).toBe(1.2);
  });
  it("bars keep the desktop shape on a wide screen", () => {
    window.matchMedia = jest.fn(() => ({ matches: false }));
    historic.populateBarsChart({ data: { datasets: [] }, xmin: 0, xmax: 100 });
    historic.populateCandlesChart({ data: { datasets: [] }, xmin: 0, xmax: 100 });
    const bars = global.Chart.mock.calls[0][1].options;
    expect(bars.aspectRatio).toBe(2);
    expect(bars.plugins.legend.position).toBe("top");
    expect(bars.scales.y.ticks.autoSkip).toBe(false);
    expect(global.Chart.mock.calls[1][1].options.aspectRatio).toBe(2);
  });
});

describe("dates and figures in the page's language", () => {
  const STAMP = 1721779200; // 2024-07-24 00:00 UTC
  const root = document.documentElement;
  let browser;

  const charts = (labels, timestamps) => ({
    bars: { data: { labels: labels, datasets: [] }, xmin: 0, xmax: 1 },
    candles: {},
    timestamps: timestamps,
  });
  const labelled = (label) =>
    historic.withLocalDates(charts([label], [STAMP])).bars.data.labels[0];

  beforeEach(() => {
    browser = jest.spyOn(navigator, "language", "get").mockReturnValue("en-GB");
    root.setAttribute("lang", "hr");
  });
  afterEach(() => {
    browser.mockRestore();
    root.removeAttribute("lang");
    delete global.luxon;
    delete global.Numbers;
  });

  it("the page's language wins over the browser's", () => {
    expect(historic.pageLocale()).toBe("hr");
    root.setAttribute("lang", "en");
    browser.mockReturnValue("de");
    expect(historic.pageLocale()).toBe("en");
  });
  it("an English page keeps the reader's own English", () => {
    root.setAttribute("lang", "en");
    expect(historic.pageLocale()).toBe("en-GB");
  });
  it("is English where neither says", () => {
    root.removeAttribute("lang");
    browser.mockReturnValue("");
    expect(historic.pageLocale()).toBe("en");
  });

  it.each([
    ["hr", "Jul 2024", "srp 2024."],
    ["de", "Jul 2024", "Juli 2024"],
    ["ja", "Jul 2024", "2024年7月"],
    ["de", "7/24/2024", "24.7.2024"],
    ["de", "7/24/24 00:00", "24.7.24, 00:00"],
    ["de", "7/24 00:00:00", "24.7., 00:00:00"],
    ["hr", "2024-07-24", "2024-07-24"],
  ])("in %s %s reads %s", (lang, label, expected) => {
    root.setAttribute("lang", lang);
    expect(labelled(label)).toBe(expected);
  });
  it("the payload it was given is not changed", () => {
    const source = charts(["Jul 2024"], [STAMP]);
    historic.withLocalDates(source);
    expect(source.bars.data.labels).toEqual(["Jul 2024"]);
  });
  it.each([
    ["without timestamps", charts(["Jul 2024"])],
    ["with another number of timestamps", charts(["Jul 2024"], [])],
    ["without labels", { bars: { data: {} }, timestamps: [STAMP] }],
    ["without bars' data", { bars: {}, timestamps: [STAMP] }],
    ["without bars", { timestamps: [STAMP] }],
  ])("is left alone %s", (_, source) => {
    expect(historic.withLocalDates(source)).toBe(source);
  });
  it("is left alone in English", () => {
    root.setAttribute("lang", "en");
    const source = charts(["Jul 2024"], [STAMP]);
    expect(historic.withLocalDates(source)).toBe(source);
  });

  it("the candles' dates follow the page", () => {
    global.luxon = { Settings: {} };
    historic.mainHistoric();
    expect(global.luxon.Settings.defaultLocale).toBe("hr");
  });
  it("figures are the site's numbers", () => {
    global.Numbers = { format: jest.fn(() => "4,65") };
    expect(historic.cur("4.65")).toBe("4,65");
    expect(global.Numbers.format).toHaveBeenCalledWith(4.65, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    expect(historic.dec6("4.65")).toBe("4,65");
  });
});
