/**
 * @file www.asastats.com historic data widget browser side functions
 * @author Ivica Paleka
 */

/*
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 * SECTION: Initialization
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 */
var chartBars;
var chartCandles;
/**
 * The charts exactly as the engine sent them, which is always in ALGO.
 *
 * The engine does not know which currency this reader is looking at, so its
 * payload is the source and the drawn charts are a view of it. Kept because a
 * currency switch has to rescale from these original figures: converting the
 * drawn ones would divide by the price again on every flip of the switch, and
 * the charts would shrink towards zero as the reader played with it.
 */
var chartsSource;
var suppressZoom = false;
var shownTime;
var longPressTimeout = null;

/**
 * Call main function upon finished document loading
 *
 */
$(mainHistoric);

/*
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 * SECTION: Initialization
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 */

/**
 * Function called upon page load
 * @function initHistoric
 *
 */
function initHistoric() {}

/**
 * Assign window onload method to initIndex function.
 * That function will be triggered after all the page content has been already loaded.
 *
 */
window.onload = initHistoric;

/**
 * Main function of the historic data widget
 * @function mainHistoric
 *
 */
function mainHistoric() {
  $(".historic-progress").prop("hidden", false);
  // The candles' dates, which Luxon writes in the browser's language otherwise.
  if (typeof luxon !== "undefined") luxon.Settings.defaultLocale = pageLocale();
  // Once per page: consolidated.js fills `chartDatasets` again with every snapshot.
  ChartTheme.follow(chartDatasets);
  // Nothing to construct: the disclosures are native <details>, the
  // confirmation is a native <dialog>, and the tabs follow the same shape as
  // the login dialog's (static/js/authmodal.js) -- anchors carrying
  // `aria-selected` over panels toggled with `hidden`. This used to call
  // `.collapsible()`, `.modal()` and `.tabs()`, all Materialize, none of it
  // loaded on this page any more; the first threw and abandoned jQuery's
  // ready queue, taking every binding below it. The widget was inert.
  //
  // `.historic-tabs` and not `[role=tablist]`: this page is not the only thing
  // on it. base.html's login dialog is built to the same shape and carries a
  // tablist of its own, so the broader selector bound this handler to the
  // dialog's tabs as well -- and clicking Social or Wallet in the login dialog
  // ran `tabShow("modal-tab-social")`, which found that panel, decided none of
  // the four `.historic-tab-panel`s was it, and hid all of them. The charts
  // were gone when the reader closed the dialog. The stylesheet has always
  // scoped this way (`.historic-tabs [role="tab"]` in style.css); the script
  // was the part that did not.
  $(".historic-tabs").on("click", "[role=tab]", tabClick);
  // Delegated from the document, not bound to the thumbnails: rows arrive in
  // htmx websocket batches long after this runs, and anything bound directly
  // would cover only the rows that happened to exist at the time.
  $(document).on("mouseover", ".nfticon", nftShowPreview);
  $(document).on("mouseleave", ".nfticon", nftHidePreview);
  $(document).on("click", ".nfticon", nftHidePreview);
  $("body").on("htmx:ws:after:message:incoming", messageReceived);
  $(".switch").find("input[type=checkbox]").on("change", toggleCurrency);
  $(".totalnonft").find("input[type=checkbox]").on("change", toggleTotalNoNft);
  $("#id-reset").on("click", openModalConfirmReset);
  $("#id_confirm").on("click", resetData);
  $("#id_cclose").on("click", closeModalConfirmReset);
}

/**
 * Bound events and process initial data
 * @function resetHistoric
 *
 */
function resetHistoric() {
  // Same as mainHistoric: no accordion or tooltip widgets to construct. The
  // tooltips are CSS-only (`data-tip`), so they work in re-rendered markup
  // without being re-initialised -- which this function existed partly to do.
  $(".switch").find("input[type=checkbox]").on("change", toggleCurrency);
  $(".totalnonft").find("input[type=checkbox]").on("change", toggleTotalNoNft);
  $("#filter").on("keypress", filterChange);
  $(".copy").on("click", copyToClipboard);
  mainConsolidated();
  setCurrency(localStorage.getItem("hcur") || "ALGO");
  deferImages(document.getElementsByClassName("nft"));
  var label = $("#id-assets").data("label");
  scrollToUnit(label);
}

/*
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 * SECTION: Websocket communication
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 */

// True while the assets section streams in OOB fragments; suppresses the
// per-frame resetHistoric() so init runs once, on assets_end.
var assetsStreaming = false;

// Instant-feedback state for a segment click: a "request in flight" guard, a
// watchdog timer, and the pending-segment chart marker.
var requestPending = false;
var assetsTimeout = null;
var pendingMarker = null;

// Chart.js inline plugin: draws a dashed vertical line at the clicked segment
// while its timestamp is being fetched. Defensive so it can never break a chart.
var pendingMarkerPlugin = {
  id: "pendingMarker",
  afterDraw: function (chart) {
    if (!pendingMarker || pendingMarker.chart !== chart) {
      return;
    }
    try {
      var x = chart.scales.x.getPixelForValue(pendingMarker.value);
      if (x === null || isNaN(x)) {
        return;
      }
      var ctx = chart.ctx;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(x, chart.chartArea.top);
      ctx.lineTo(x, chart.chartArea.bottom);
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = "rgba(0, 0, 0, 0.45)";
      ctx.stroke();
      ctx.restore();
    } catch (e) {
      // Never let the marker interfere with chart rendering.
    }
  },
};

/**
 * Parse message received through websocket
 * @function messageReceived
 *
 * @param {object} event htmx:ws:after:message:incoming event object
 *
 */
function messageReceived(event) {
  // **`.data`, not the message itself.** htmx 2's ws extension put the raw
  // frame straight on `detail.message`; htmx 4 puts a wrapper there - `.data`
  // plus async `.text()` and `.json()` - and `.data` is the raw frame.
  //
  // Reading the wrapper instead would not throw here. `JSON.parse` would fail
  // on it, every frame would take the catch below, and every control message -
  // update_charts, show_update, the two locks, assets_begin/end - would be
  // treated as an HTML fragment and re-init the page. Silent, and wrong.
  var rawMessage = event.detail.message.data;

  try {
    var message = JSON.parse(rawMessage);
    if (message.type === "update_charts" && message.data) {
      populateCharts(message.data);
    } else if (message.type === "show_update") {
      showUpdate();
    } else if (message.type === "lock_interaction") {
      setUILockedBlur(message.locked);
    } else if (message.type === "lock_no_blur") {
      setUILocked(message.locked);
    } else if (message.type === "assets_begin") {
      // Server responded and streaming has started; stop the click watchdog.
      clearAssetsTimeout();
      // Scaffold + OOB batches follow as HTML frames; defer init to the end.
      assetsStreaming = true;
    } else if (message.type === "assets_end") {
      // Every assets fragment has arrived; clear the loading state and init
      // the now-complete #id-assets DOM.
      assetsStreaming = false;
      clearAssetsPending();
      resetHistoric();
    }
  } catch (e) {
    // A streamed HTML fragment (scaffold or OOB batch) is swapped by htmx and
    // init is deferred to assets_end; every other raw-HTML frame re-inits now.
    if (!assetsStreaming) {
      resetHistoric();
    }
  }
}

/**
 * Show an instant loading placeholder in the assets panel.
 *
 * Called synchronously on a segment click, before the WebSocket request is sent,
 * so the click is acknowledged with zero latency. The incoming scaffold frame
 * OOB-replaces #id-assets, so no explicit teardown is needed on success.
 *
 * @function showAssetsLoading
 * @param {String} [whenText] human label of the clicked point, echoed if given
 *
 */
function showAssetsLoading(whenText) {
  var message = whenText
    ? interpolate(gettext("Loading portfolio for %(when)s"), { when: whenText }, true)
    : gettext("Loading portfolio\u2026");
  $("#id-assets")
    .attr("aria-busy", "true")
    .html(
      '<div class="assets-loading">' +
        '<div class="assets-spinner" aria-hidden="true"></div>' +
        '<p class="assets-loading-text">' +
        message +
        "</p>" +
        "</div>",
    );
}

/**
 * Replace the loading placeholder with a retryable error message.
 * @function showAssetsError
 *
 */
function showAssetsError() {
  clearAssetsPending();
  $("#id-assets")
    .removeAttr("aria-busy")
    .html(
      '<div class="assets-loading">' +
        '<p class="assets-loading-text">' +
        gettext("Couldn't load this timestamp. Please try again.") +
        "</p>" +
        "</div>",
    );
}

/**
 * Start the click-to-response watchdog so the spinner never hangs.
 * @function startAssetsTimeout
 *
 */
function startAssetsTimeout() {
  clearAssetsTimeout();
  assetsTimeout = setTimeout(showAssetsError, 30000);
}

/**
 * Cancel the click-to-response watchdog.
 * @function clearAssetsTimeout
 *
 */
function clearAssetsTimeout() {
  if (assetsTimeout) {
    clearTimeout(assetsTimeout);
    assetsTimeout = null;
  }
}

/**
 * Redraw the chart holding the pending-segment marker.
 * @function drawPendingMarker
 *
 */
function drawPendingMarker() {
  if (
    pendingMarker &&
    pendingMarker.chart &&
    typeof pendingMarker.chart.render === "function"
  ) {
    // render() repaints (running the marker plugin) without the update
    // lifecycle, so it never fires zoom/pan-complete callbacks.
    pendingMarker.chart.render();
  }
}

/**
 * Clear the in-flight request state: pending flag, watchdog and chart marker.
 * @function clearAssetsPending
 *
 */
function clearAssetsPending() {
  requestPending = false;
  clearAssetsTimeout();
  // The loading bar goes with the pending state. `mainHistoric` starts it on
  // load and `setUILocked` drives it after that, but a bundle whose data is
  // already computed never gets an unlock message -- the assets simply stream
  // in and stop -- so nothing took it down and it swept for as long as the page
  // stayed open. It was invisible until the rules for it were written, which is
  // why it went unnoticed.
  $(".historic-progress").prop("hidden", true);
  if (pendingMarker) {
    var chart = pendingMarker.chart;
    pendingMarker = null;
    if (chart && typeof chart.render === "function") {
      chart.render(); // repaint to erase the marker (no zoom/pan callbacks)
    }
  }
}

/**
 * Send x-axis value and label to fetch data for
 * @function submitShow
 *
 * @param {Number} xVal chart's x-axis value
 * @param {Number} label label to reveal
 *
 */
function submitShow(xVal, label, whenText) {
  document.getElementById("show-x-val").value = xVal;
  document.getElementById("show-label").value = label;

  if (requestPending) {
    // A timestamp fetch is already in flight; the inputs are staged but we
    // don't send a duplicate request or restart the loading state.
    return;
  }
  requestPending = true;
  showAssetsLoading(whenText);
  drawPendingMarker();

  htmx.trigger("#id-show", "submit");
  startAssetsTimeout();
}

/**
 * Send minimum and maximum x-axis values message to the consumer using htmx
 * @function submitView
 *
 * @param {Number} xMin chart's minimum x-axis value
 * @param {Number} xMax chart's maximum x-axis value
 *
 */
function submitView(xMin, xMax) {
  document.getElementById("view-x-min").value = xMin;
  document.getElementById("view-x-max").value = xMax;

  htmx.trigger("#id-view", "submit");
}

/*
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 * SECTION: Charts helper functions
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 */

/**
 * Expand selected asset's data or send message to the consumer to fetch timestamp data
 * @function barChartClicked
 *
 * @param {object} evt click event object
 * @param {object} elements chart's elements collection
 *
 */
function barChartClicked(evt, elements) {
  var points = evt.chart.getElementsAtEventForMode(
    evt,
    "nearest",
    { intersect: true },
    true,
  );
  if (points.length) {
    var firstPoint = points[0];
    var selectedIdx = firstPoint.index;
    var datasetIndex = firstPoint.datasetIndex;
    var label = evt.chart.data.datasets[datasetIndex].label;

    console.log("Clicked dataset label:", label);
    console.log("Data index:", selectedIdx);
    if (shownTime != selectedIdx) {
      var whenLabel = (evt.chart.data.labels || [])[selectedIdx];
      pendingMarker = { chart: chartBars, value: selectedIdx };
      return submitShow(
        selectedIdx,
        label,
        typeof whenLabel === "string" ? whenLabel : null,
      );
    }

    scrollToUnit(label);
  }
}

/**
 * Return candle from dataset ccollectio nwhich is the nearestr to provided x point.
 * @function findNearest
 *
 * @param {Array.<object>} dataset candles collection
 * @param {Number} xValue pont on x-axis
 *
 */
function findNearest(dataset, xValue) {
  var nearest = null;
  var minDiff = Infinity;

  for (var i = 0; i < dataset.length; i++) {
    var candle = dataset[i];
    var candleX = candle.x;
    var diff = Math.abs(candleX - xValue);
    if (diff < minDiff) {
      minDiff = diff;
      nearest = candle;
    }
  }
  // console.log('Nearest candle:', nearest);
  return nearest;
}

/**
 * Send message to the consumer to fetch timestamp data if a candle is clicked
 * @function handleCandleClick
 *
 * @param {object} evt click event object
 * @param {object} xValue x-axis value of clicked point
 * @param {object} chart candlestick chart instance
 * @param {Number} button mosue button that is pressed
 *
 */
function handleCandleClick(evt, xValue, chart, button) {
  var timestamp;
  // console.log('Clicked x-axis value:', xValue);
  var nearest = findNearest(chart.data.datasets[0].data, xValue);
  // console.log('evt.ctrlKey, button:', evt.ctrlKey, button);
  if (evt.ctrlKey && button === 0) {
    timestamp = nearest.ot;
    console.log("Clicked x-axis value ot:", xValue, timestamp);
  } else if (evt.ctrlKey && button === 1) {
    timestamp = nearest.ct;
    console.log("Clicked x-axis value ct:", xValue, timestamp);
  } else if (button === 1) {
    timestamp = nearest.ht;
    console.log("Clicked x-axis value ht:", xValue, timestamp);
  } else {
    timestamp = nearest.lt;
    console.log("Clicked x-axis value lt:", xValue, timestamp);
  }

  pendingMarker = { chart: chartCandles, value: timestamp };
  return submitShow(timestamp, null);
  // evt.button === 2 // Right-click
  // evt.button === 0 // Left-click
  // evt.button === 1 // Middle-click

  // evt.ctrlKey    // true if Ctrl is held
  // evt.shiftKey   // true if Shift is held
  // evt.altKey     // true if Alt is held
  // evt.metaKey    // true if ⌘ Command (on Mac) is held
}

/**
 * Prevent or enable charts' zooming and panning
 * @function setUILocked
 *
 * @param {Boolean} locked value indicating chart lock state
 *
 */
function setUILocked(locked) {
  if (locked) {
    $(".historic-progress").prop("hidden", false);
    $("body").css("cursor", "progress");
    $(".process").hide();
    // $('.reset').hide();
  } else {
    $(".historic-progress").prop("hidden", true);
    $("body").css("cursor", "default");
    $(".process").show();
    // $('.reset').show();
  }
  $(".reset").prop("disabled", locked);
  // $('.process').prop('disabled', locked);

  [chartBars, chartCandles].forEach(function (chart) {
    // console.log(chart);
    chart.options.plugins.zoom.zoom.wheel.enabled = !locked;
    chart.options.plugins.zoom.zoom.pinch.enabled = !locked;
    chart.options.plugins.zoom.pan.enabled = !locked;
    chart.update();
  });
}

/**
 * Prevent or enable charts' zooming and panning and blur the charts
 * @function setUILockedBlur
 *
 * @param {Boolean} locked value indicating chart lock state
 *
 */
function setUILockedBlur(locked) {
  var canvas;
  var update = document.getElementById("tupdate");

  setUILocked(locked);
  // Charts after a processing run; never away from a tab the reader chose.
  if (!locked && update && !update.hidden) {
    showBars();
  }

  ["id-bars", "id-candles"].forEach(function (canvasId) {
    canvas = document.getElementById(canvasId);
    if (locked) {
      canvas.classList.add("chart-blurred");
    } else {
      canvas.classList.remove("chart-blurred");
    }
    // console.log(locked);
    // console.log(canvas.classList);
  });
}

/**
 * Send message to the consumer upon candles chart zoom or pan event
 * @function viewChanged
 *
 * @param {object} evt onZoomComplete/onPanComplete event object
 *
 */
function viewChanged(evt) {
  var xScale;

  if (suppressZoom) {
    return;
  }

  xScale = evt.chart.scales["x"];

  submitView(xScale.min, xScale.max);
}

/*
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 * SECTION: Currency functions
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 */

/**
 * The host's `Fiat` (website `static/js/fiat.js`), or USD where a host has none.
 * @returns {Object}
 */
function fiat() {
  return typeof Fiat !== "undefined"
    ? Fiat
    : {
        code: function () { return "USD"; },
        rate: function () { return 1; },
        isFiatSide: function (stored) { return !!stored && stored !== "ALGO"; },
      };
}

/**
 * Return the unit shown for the `hcur` choice: "ALGO" or the reader's fiat.
 * @param {String} code
 * @returns {String}
 */
function axisLabel(code) {
  return fiat().isFiatSide(code) ? fiat().code() : "ALGO";
}

/**
 * Return the shown snapshot's fiat: its code and its rate from USD on that date.
 * The rate is the snapshot's own (`data-snapshot-rate`), not today's; USD without it.
 * Not named `snapshotFiat`: consolidated.js, on the same page, has its own.
 * @param {Element} elem the snapshot's `.pricetip`
 * @returns {{code: String, rate: Number}}
 */
function historicFiat(elem) {
  var code = fiat().code();
  var rate = parseFloat(elem.dataset.snapshotRate);
  if (code === "USD" || !(rate > 0)) return { code: "USD", rate: 1 };
  return { code: code, rate: rate };
}

/**
 * Return the y axis title both charts are built with.
 *
 * **Read from storage rather than defaulted to ALGO**, because the switch is
 * remembered in `hcur` and the charts are built before `setCurrency` runs. A
 * title that always started at "ALGO" would be wrong on every visit by a
 * reader who last chose dollars - briefly, and then corrected, which is the
 * kind of flicker that reads as a bug in the figures themselves.
 *
 * @returns {Object} a Chart.js scale title configuration
 */
function axisTitle() {
  var code = "ALGO";
  try {
    code = localStorage.getItem("hcur") || "ALGO";
  } catch (e) {
    // Private mode or storage blocked. ALGO is what the engine sent.
  }
  return { display: true, text: axisLabel(code) };
}

/**
 * Put `code` on a chart's y axis.
 *
 * Guarded because this runs from `setCurrency`, which fires on a page where a
 * chart may not have been built - the bars and the candles are separate tabs
 * and a reader on an unprocessed page has neither.
 *
 * @param {Object} chart a Chart.js instance, or undefined
 * @param {String} code the currency the reader has chosen
 */
function setAxisTitle(chart, code) {
  if (!chart || !chart.options || !chart.options.scales) return;
  var y = chart.options.scales.y;
  if (!y) return;
  y.title = { display: true, text: axisLabel(code) };
}

/**
 * Return the number in the reader's format; numbers.js is the site's, and absent in jest.
 * @function figure
 *
 * @param {Number|String} num
 * @param {object} options Intl.NumberFormat options
 *
 * @returns {String}
 *
 */
function figure(num, options) {
  var value = parseFloat(num);
  return typeof Numbers !== "undefined"
    ? Numbers.format(value, options)
    : value.toLocaleString("en-US", options);
}

/**
 * Shows provided number as currency
 *
 * @param {jQuery} num
 *
 */
function cur(num) {
  return figure(num, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/**
 * Shows provided number as 6 digits decimal
 *
 * @param {jQuery} num
 *
 */
function dec6(num) {
  return figure(num, { minimumFractionDigits: 2, maximumFractionDigits: 6 });
}

/**
 * Give an element a tooltip carrying the given text.
 * @function setHistoricTip
 *
 * Named apart from `consolidated.js`'s `setTip`, which this page also loads.
 * Two different functions under one global name is decided by script order --
 * this file loads second, so its version silently replaced the other's for
 * every caller, including callers inside that other file. The behaviours happen
 * to be compatible today; the arrangement is not one to leave lying around.
 *
 * The class is added here rather than rendered into the templates because the
 * text is what makes the tooltip worth having, and it is written from here --
 * markup that carried the class without the text would offer an empty box.
 * Only `.pricetip` names `.htip` in a template, because it arrives with a tip
 * already rendered into it.
 *
 * This is also where the figures got their tooltip *payload* and no way to show
 * it: `data-tip` was written to every `span.val` while only `.pricetip` carried
 * the class DaisyUI styles, so every other figure computed a tip on each switch
 * that nothing could ever display. And the `data-position` written beside it
 * was Materialize's API, which has done nothing since the conversion --
 * `.htip-bottom` is this widget's own and actually moves the tip.
 *
 * @param {Element} element element to give a tooltip to
 * @param {String} text the tooltip's text
 *
 */
function setHistoricTip(element, text) {
  element.dataset.tip = text;
  element.classList.add("htip");
  // A tooltip drawn with `content: attr(data-tip)` is not reliably announced --
  // generated content is not in the accessibility tree in any dependable way --
  // so an element that wants its tip *read* points `aria-describedby` at a
  // visually hidden span and this keeps that span in step with the switch.
  // Only the total does; see the comment on it in `assets.html`.
  var describedBy = element.getAttribute("aria-describedby");
  if (describedBy) {
    var note = document.getElementById(describedBy);
    if (note) note.textContent = text;
  }
  // Below rather than above for the category row, which sits at the top of an
  // open card where an upward tip is clipped.
  element.classList.toggle(
    "htip-bottom",
    element.classList.contains("cons-value")
  );
}

/**
 * Calculate and set currency values based on provided currency code
 *
 * @param {String} code
 *
 */
function setCurrency(code) {
  var elem = $(".pricetip")[0];
  if (typeof elem === "undefined") return false;

  var price = elem.dataset.price;
  var pricealgo = elem.dataset.pricealgo;
  var total = elem.dataset.total;
  var shown = historicFiat(elem);
  if (fiat().isFiatSide(code)) {
    $(".pricetip").each(function () {
      setHistoricTip(this, cur(total * price) + " ALGO (" + dec6(price / shown.rate) + " ALGO/" + shown.code + ")");
      this.innerHTML = cur(total * shown.rate) + " " + shown.code;
    });
    $("span.val").each(function () {
      this.innerHTML = cur(this.dataset.val / price * shown.rate) + " " + shown.code;
      setHistoricTip(this, cur(this.dataset.val) + " ALGO");
    });
  } else {
    $(".pricetip").each(function () {
      setHistoricTip(this, cur(total * shown.rate) + " " + shown.code + " (" + dec6(pricealgo * shown.rate) + " " + shown.code + "/ALGO)");
      this.innerHTML = cur(total * price) + " ALGO";
    });
    $("span.val").each(function () {
      this.innerHTML = cur(this.dataset.val) + " ALGO";
      setHistoricTip(this, cur(this.dataset.val / price * shown.rate) + " " + shown.code);
    });
  }
  // The charts follow the switch too. This used to call `setTotalCharts()`,
  // which does not exist in this widget and never did: `setCurrency` was copied
  // from the website, where that function retitles the allocation doughnuts,
  // and the call came across while the function did not. So every switch threw
  // a ReferenceError here -- after the figures had been rewritten, before the
  // checkbox was synced -- and the candles and bars stayed in ALGO.
  setChartsCurrency(code, price);

  $(".switch")
    .find("input[type=checkbox]")
    .prop("checked", fiat().isFiatSide(code));
}

/**
 * Switch amounts from ALGO to the reader's fiat back and forth
 *
 */
function toggleCurrency() {
  var code = $(this).prop("checked") ? fiat().code() : "ALGO";
  localStorage.setItem("hcur", code);
  setCurrency(code);
}

/*
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 * SECTION: Helper functions
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 */

/**
 * Copy previous element's text to clipboard
 * @function copyToClipboard
 *
 * @param {jQuery} event Triggered click event object
 *
 */
function copyToClipboard(event) {
  var link = $(this).prev();
  if (navigator.clipboard) {
    var color = link.css("color");
    navigator.clipboard.writeText(link.text());
    link.css("color", "#ababab");
    setTimeout(function () {
      link.css("color", color);
    }, 500);
  }
}

/**
 * Assign src attribute from element's dataset src attribute.
 * This is done after all the page content has been already loaded.
 * Automatically handles 404 fallbacks for missing CDN images.
 * @function deferImages
 *
 * @param {Array.<object>} images Array of image elements
 *
 */
function deferImages(images) {
  for (var i = 0; i < images.length; i++) {
    var img = images[i];
    var dataSrc = img.getAttribute("data-src");

    if (dataSrc) {
      // Attach the error handler for large NFTs BEFORE setting the new source
      img.onerror = function () {
        this.onerror = null; // Prevent infinite loop if the fallback is missing
        this.src = "https://cdn.asastats.com/thumbnails/nft.png";
      };

      // Trigger the actual image load
      img.setAttribute("src", dataSrc);
    }
  }
}

/**
 * Change visibility of all accordions based on text entered
 *
 * @param {jQuery} evt
 */
function filterChange(evt) {
  var keys = [13, 32, 44, 108, 188];
  if (keys.indexOf(evt.keyCode) > -1) {
    var filter = $("#filter").val();
    if (filter == "") {
      $(".fitem").show();
      $(".collapsible").not(".consolidated").show();
      $(".nfticon").show();
    } else {
      var matches = [];
      var array = filter.split(" ");
      if (filter.split(",").length > array.length) array = filter.split(",");
      for (var i = 0; i < array.length; i++) {
        matches[i] = getNodesThatContain(array[i]);
      }
      showMatchedNodes(matches);
    }
  }
}

/**
 * Return array of list items that contain provided text
 *
 * @param {String} text
 */
function getNodesThatContain(text) {
  var ids = [];
  // var items = [];
  var textNodes = $(".fitem")
    .find(":not(iframe, script, style)")
    .contents()
    .filter(function () {
      return (
        this.nodeType == 3 &&
        this.textContent.toLowerCase().indexOf(text.toLowerCase()) > -1
      );
    });

  textNodes.parent().each(function (index) {
    var item = $(this).parents(".fitem");
    if (!isItemInArray(item.attr("id"), ids)) {
      ids.push(item.attr("id"));
      // items.push(item);
    }
  });
  // return items;
  return ids;
}

/**
 * Return true if provided item is inside output array
 *
 * @param {Number} item
 * @param {Array.Number} array
 */
function isItemInArray(item, array) {
  if (typeof item === "undefined") return true;

  for (var i = 0; i < array.length; i++) {
    if (array[i] === item) {
      return true;
    }
  }
  return false;
}

/**
 * Open modal dialog for user to confirm data reset.
 * @function openModalConfirmReset
 *
 * @param {Object} Triggered event
 *
 */
function openModalConfirmReset(event) {
  event.preventDefault();
  $("#id_pconfirm").text(
    gettext("Are you sure you want to delete all the existing data?"),
  );
  // snippets/modal_confirm.html is a native <dialog> now, so there is no
  // M.Modal instance to fetch. The guard is for jsdom, which implements
  // <dialog> as an ordinary element.
  var modal = document.querySelector("#id_modalconfirm");
  if (modal && modal.showModal)
    modal.showModal();
}

/**
 * Close the reset's confirmation dialog.
 * @function closeModalConfirmReset
 *
 */
function closeModalConfirmReset() {
  var modal = document.querySelector("#id_modalconfirm");
  if (modal && modal.close) modal.close();
}

/**
 * User has confirmed reset through the confirmation dialog.
 * @function resetData
 *
 * @param {jQuery} event Triggered event object
 *
 */
function resetData(event) {
  $("button[name='reset']").off("click");
  // $("button[name='reset']").trigger("click");
  document.getElementById("id-reset").submit();
}

/**
 * Return true on a phone-width screen, where the charts get a taller shape.
 * @function narrowScreen
 *
 * @returns {Boolean}
 *
 */
function narrowScreen() {
  return !!(window.matchMedia && window.matchMedia("(max-width: 600px)").matches);
}

/**
 * Create bars chart using retrieved data (labels and datasets) and scale boundaries
 * @function populateBarsChart
 *
 * @param {object} chartData bar chart's data and scale boundaries
 *
 */
function populateBarsChart(chartData) {
  var canvasBars = document.getElementById("id-bars");
  var ctxBars = canvasBars.getContext("2d");

  var narrow = narrowScreen();
  chartBars = new Chart(ctxBars, {
    type: "bar",
    data: chartData.data,
    plugins: [pendingMarkerPlugin],
    options: {
      indexAxis: "x",
      responsive: true,
      // A phone's 2:1 canvas left the plot ~30 px under a 12-entry legend.
      aspectRatio: narrow ? 0.9 : 2,
      animation: {
        duration: 300,
      },
      scales: {
        x: {
          stacked: true,
          min: chartData.xmin,
          max: chartData.xmax,
          ticks: narrow ? { maxRotation: 45, autoSkip: true, maxTicksLimit: 6 } : {},
        },
        y: {
          stacked: true,
          title: axisTitle(),
          ticks: {
            autoSkip: narrow,
          },
        },
      },
      plugins: {
        legend: {
          position: narrow ? "bottom" : "top",
          labels: narrow ? { boxWidth: 10, font: { size: 10 } } : {},
        },
        zoom: {
          pan: {
            enabled: true,
            mode: "x",
            modifierKey: "ctrl",
            scaleMode: "x",
            onPanComplete: viewChanged,
          },
          limits: {
            // axis limits
          },
          zoom: {
            wheel: {
              enabled: true,
              modifierKey: "ctrl",
              speed: 0.3,
            },
            pinch: {
              enabled: true,
            },
            mode: "x",
            scaleMode: "x",
            onZoomComplete: viewChanged,
          },
        },
      },
      interaction: {
        mode: "nearest",
        intersect: true,
      },
      onHover: function (evt, elem) {
        evt.native.target.style.cursor = elem[0] ? "pointer" : "default";
      },
      onClick: barChartClicked,
    },
  });
}

/**
 * Create candlestick chart using retrieved data (labels and datasets) and scale boundaries
 * @function populateCandlesChart
 *
 * @param {object} chartData candlestick chart's data and scale boundaries
 *
 */
function populateCandlesChart(chartData) {
  var canvasCandles = document.getElementById("id-candles");
  var ctxCandles = canvasCandles.getContext("2d");
  chartCandles = new Chart(ctxCandles, {
    type: "candlestick",
    data: chartData.data,
    plugins: [pendingMarkerPlugin],
    options: {
      responsive: true,
      aspectRatio: narrowScreen() ? 1.2 : 2,
      animation: {
        duration: 300,
      },
      scales: {
        x: {
          // type: 'time',
          min: chartData.xmin,
          max: chartData.xmax,
        },
        y: {
          type: "linear",
          title: axisTitle(),
        },
      },
      plugins: {
        legend: {
          display: false,
        },
        zoom: {
          pan: {
            enabled: true,
            mode: "x",
            modifierKey: "ctrl",
            scaleMode: "x",
            onPanComplete: viewChanged,
          },
          limits: {
            // axis limits
          },
          zoom: {
            wheel: {
              enabled: true,
              modifierKey: "ctrl",
              speed: 0.3,
            },
            pinch: {
              enabled: true,
            },
            mode: "x",
            scaleMode: "x",
            onZoomComplete: viewChanged,
          },
        },
      },
      onHover: function (evt, elem) {
        evt.native.target.style.cursor = elem[0] ? "pointer" : "default";
      },
    },
  });

  canvasCandles.addEventListener("mousedown", function (evt) {
    if (evt.button === 0 || evt.button === 1) {
      // middle click
      var xPixel = evt.offsetX;
      var xValue = chartCandles.scales.x.getValueForPixel(xPixel);
      handleCandleClick(evt, xValue, chartCandles, evt.button);
    }
  });

  canvasCandles.addEventListener(
    "touchstart",
    function (evt) {
      if (evt.touches.length !== 1) return;

      var rect = canvasCandles.getBoundingClientRect(); // fixed canvas -> canvasCandles
      var touch = evt.touches[0];
      var xPixel = touch.clientX - rect.left;
      var xValue = chartCandles.scales.x.getValueForPixel(xPixel); // fixed chart -> chartCandles

      longPressTimeout = setTimeout(function () {
        console.log("📱 Long press detected at x:", xValue);
        handleCandleClick(evt, xValue, chartCandles, 1);
      }, 600);
    },
    { passive: true },
  );

  canvasCandles.addEventListener("touchend", function () {
    clearTimeout(longPressTimeout);
  });

  canvasCandles.addEventListener("touchmove", function () {
    clearTimeout(longPressTimeout); // Cancel if finger moves
  });
}

/**
 * Create or update bars and candlesticks charts using retrieved charts data
 * @function populateCharts
 *
 * @param {object} chartsData bar and candlestick charts data and scale boundaries
 *
 */
function populateCharts(chartsData) {
  chartsSource = withLocalDates(chartsData);
  var charts = chartsInCurrency(chartsSource, currentCurrency(), currentPrice());

  if (typeof chartBars !== "undefined") {
    suppressZoom = true;
    updateChart(chartBars, charts.bars);
    updateChart(chartCandles, charts.candles);
    suppressZoom = false;
  } else {
    populateBarsChart(charts.bars);
    populateCandlesChart(charts.candles);
  }
}

/**
 * Return the language dates are written in: the page's, or the reader's own English.
 * @function pageLocale
 *
 * @returns {String} language tag, as Intl takes it
 *
 */
function pageLocale() {
  var lang = document.documentElement.getAttribute("lang") || "en";
  var own = navigator.language || "en";
  return /^en\b/.test(lang) && /^en\b/.test(own) ? own : lang;
}

// The engine's English labels (`DATE_FORMATS_FOR_TIMESTAMPS_INTERVAL` in its
// historic/constants.py), and what the same date shows in another language.
var BAR_LABELS = [
  [/^[A-Z][a-z]{2} \d{4}$/, { month: "short", year: "numeric" }],
  [/^\d+\/\d+\/\d{4}$/, { day: "numeric", month: "numeric", year: "numeric" }],
  [
    /^\d+\/\d+\/\d{2} \d+:\d+$/,
    { day: "numeric", month: "numeric", year: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
  ],
  [
    /^\d+\/\d+ \d+:\d+:\d+$/,
    { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" },
  ],
];

/**
 * Return the charts' data with the bars' labels in the page's language.
 * @function withLocalDates
 *
 * @param {object} chartsData charts payload as the consumer sent it
 *
 * @returns {object} a copy, or the same object where nothing changes
 *
 */
function withLocalDates(chartsData) {
  var stamps = chartsData.timestamps;
  var data = chartsData.bars && chartsData.bars.data;
  var labels = data && data.labels;
  var locale = pageLocale();
  if (/^en\b/.test(locale) || !stamps || !labels) return chartsData;
  if (stamps.length !== labels.length) return chartsData;

  var local = labels.map(function (label, index) {
    var known = BAR_LABELS.find(function (each) {
      return each[0].test(label);
    });
    if (!known) return label;
    var options = Object.assign({ timeZone: "UTC" }, known[1]);
    return new Intl.DateTimeFormat(locale, options).format(stamps[index] * 1000);
  });
  return Object.assign({}, chartsData, {
    bars: Object.assign({}, chartsData.bars, {
      data: Object.assign({}, data, { labels: local }),
    }),
  });
}

/**
 * Return the currency the reader has chosen.
 * @function currentCurrency
 *
 * @returns {String} "ALGO" or "USD"
 *
 */
function currentCurrency() {
  return localStorage.getItem("hcur") || "ALGO";
}

/**
 * Return the ALGO price of one USD, as the rendered page carries it.
 * @function currentPrice
 *
 * @returns {String|null} the price, or null when the page has no figures yet
 *
 */
function currentPrice() {
  var elem = $(".pricetip")[0];
  return typeof elem === "undefined" ? null : elem.dataset.price;
}

/**
 * Return both charts' data expressed in the given currency.
 * @function chartsInCurrency
 *
 * @param {object} source charts payload as the engine sent it, in ALGO
 * @param {String} code currency code the reader has chosen
 * @param {String|Number} price ALGO per USD
 *
 * @returns {object} charts payload to draw
 *
 */
function chartsInCurrency(source, code, price) {
  if (!fiat().isFiatSide(code)) return source;

  var unit = fiat().code();
  var fallback = parseFloat(price) / fiat().rate();
  var rates = source.fiat;
  if (!rates && !(fallback > 0)) return source;

  var bars = (rates && rates.bars) || [];
  var candles = (rates && rates.candles) || {};
  // ALGO per unit of fiat for one point; today's price where the engine sent none
  function algoPer(perAlgo) {
    var value = perAlgo && perAlgo[unit];
    return value > 0 ? 1 / value : fallback;
  }

  return {
    bars: chartInCurrency(source.bars, function (point, index) {
      return algoPer(bars[index]);
    }),
    candles: chartInCurrency(source.candles, function (point, index, key) {
      return algoPer(candles[point[key + "t"]]);
    }),
    fiat: rates,
  };
}

/**
 * Return one chart's data with every money figure divided by the ALGO price.
 * @function chartInCurrency
 *
 * @param {object} chartData one chart's data and scale boundaries
 * @param {Number|Function} rate ALGO per unit of fiat, or a function giving it per point
 *
 * @returns {object} a copy, scaled
 *
 */
function chartInCurrency(chartData, rate) {
  if (!chartData || !chartData.data) return chartData;

  var rateFor = typeof rate === "function" ? rate : function () { return rate; };
  var datasets = (chartData.data.datasets || []).map(function (dataset) {
    var scaled = Object.assign({}, dataset);
    scaled.data = (dataset.data || []).map(function (point, index) {
      return pointInCurrency(point, function (key) {
        return rateFor(point, index, key);
      });
    });
    return scaled;
  });

  // Copied rather than edited in place: `chartsSource` has to stay in ALGO for
  // the next switch, and Chart.js keeps a reference to whatever it is handed.
  return Object.assign({}, chartData, {
    data: Object.assign({}, chartData.data, { datasets: datasets }),
  });
}

/**
 * Money keys on a chart point.
 *
 * A candle carries `o`, `h`, `l` and `c` -- and also `x` and the four
 * `ot`/`ht`/`lt`/`ct` timestamps that `handleCandleClick` reads to ask the
 * server about a moment in time. Dividing one of those by the ALGO price would
 * ask for a date in 1970, so the list is explicit rather than "every number".
 */
var CHART_MONEY_KEYS = ["o", "h", "l", "c", "y"];

/**
 * Return one chart point with its money figures divided by the ALGO price.
 * @function pointInCurrency
 *
 * @param {Number|String|object} point a bar height or a candle
 * @param {Number|Function} rate ALGO per unit of fiat, or a function giving it per point
 *
 * @returns {Number|String|object} the point, scaled
 *
 */
function pointInCurrency(point, rate) {
  var rateFor = typeof rate === "function" ? rate : function () { return rate; };
  if (point === null || typeof point !== "object") {
    return scaleFigure(point, rateFor("y"));
  }

  var scaled = Object.assign({}, point);
  CHART_MONEY_KEYS.forEach(function (key) {
    if (key in scaled) scaled[key] = scaleFigure(scaled[key], rateFor(key));
  });
  return scaled;
}

/**
 * Divide one figure by the ALGO price, leaving anything unparseable alone.
 * @function scaleFigure
 *
 * @param {Number|String} value figure in ALGO
 * @param {Number} rate ALGO per unit of fiat
 *
 * @returns {Number|String|null} the figure in fiat, `value` if it is not a number, null without a rate
 *
 */
function scaleFigure(value, rate) {
  var figure = parseFloat(value);
  if (isNaN(figure)) return value;
  return rate > 0 ? figure / rate : null;
}

/**
 * Redraw both charts in the currency the reader has just chosen.
 * @function setChartsCurrency
 *
 * @param {String} code currency code the reader has chosen
 * @param {String|Number} price ALGO per USD
 *
 */
function setChartsCurrency(code, price) {
  if (typeof chartsSource === "undefined") return;
  if (typeof chartBars === "undefined") return;

  var charts = chartsInCurrency(chartsSource, code, price);
  // **The axis says which currency these are, and until now nothing did.**
  // The figures beside the charts carry their unit, the charts carried none -
  // so a reader who flipped the switch watched every bar change height with
  // nothing on the page saying what they were now reading. The switch is
  // remembered across visits in `hcur`, which makes it worse: they arrive at a
  // chart already in a currency they did not choose this time.
  setAxisTitle(chartBars, code);
  setAxisTitle(chartCandles, code);
  // The data only, not `updateChart`: that resets the zoom, and a reader who
  // has panned to a week in March did not ask to be sent back to the whole
  // range because they wanted to read the figures in dollars. The x axis is
  // time and a currency does not move it.
  //
  // Guarded for the same reason: whatever the redraw stirs up, this is not a
  // view change, and letting one escape would post the reader's unchanged
  // range back to the server on every flip of the switch.
  suppressZoom = true;
  chartBars.data = charts.bars.data;
  chartCandles.data = charts.candles.data;
  chartBars.update();
  chartCandles.update();
  suppressZoom = false;
}

/**
 * Show bar chart tab
 * @function showBars
 *
 */
function showBars() {
  selectTab("tbars");
}

/**
 * Show items found in all provided arrays
 *
 * @param {Array.Number} matches
 */
function showMatchedNodes(matches) {
  $(".collapsible").not(".consolidated").hide();
  $(".fitem").hide();
  $(".nfticon").hide();
  if (matches.length === 0) return false;

  var common = matches.shift().filter(function (v) {
    return matches.every(function (a) {
      return a.indexOf(v) !== -1;
    });
  });

  common.forEach(function (id, index) {
    $("#" + id).show();
    $("#" + id)
      .parents(".fitem")
      .show();
    $("#" + id)
      .parents(".collapsible")
      .show();
    $("#" + id)
      .parents(".collapsible")
      .find(".nfticon")
      .each(function (idx) {
        if ($(this).attr("id") === "t" + id) $(this).show();
      });
  });
}

/**
 * Show update tab
 * @function showUpdate
 *
 */
function showUpdate() {
  // The engine has no data for this timestamp yet: stop the loading state
  // and reveal the update tab.
  clearAssetsPending();
  $("#id-assets").removeAttr("aria-busy").empty();
  selectTab("tupdate");
}

/**
 * Locate unit element's parent and scroll browser to it
 *
 * @param {String} label
 *
 */
function scrollToUnit(label) {
  var duration = 250;
  var unit = $(".unit").filter(function () {
    return $(this).text() === label;
  });
  if (typeof unit.get(0) === "undefined") {
    if (label === "NFT") {
      scrollToView(document.getElementById("id-nft"), duration);
      return true;
    } else if (label === "LOFTY") {
      unit = $(".unit").filter(function () {
        return $(this).text().indexOf("LFTY") !== -1;
      });
    }
  }

  var unmoved = scrollToView(unit.get(0), duration);
  var header = unit.parent().parent();
  if (!header.parent().hasClass("active"))
    setTimeout(
      function () {
        header.trigger("click");
      },
      unmoved ? 0 : duration,
    );
}

/**
 * Resize chart if the related tab link is clicked
 * @function tabShow
 *
 * @param {object} tab tab list item link element
 *
 */
function tabShow(panelId) {
  var panel = document.getElementById(panelId);
  // Not merely "an element with this id exists". The login dialog's panels are
  // in the same document and share this shape, and revealing one of those means
  // hiding all four of these -- so the id has to name a panel this function
  // owns. The delegation in `mainHistoric` is scoped so nothing else calls here
  // with a foreign id; this is the second of the two locks.
  if (!panel || !panel.classList.contains("historic-tab-panel")) return false;

  Array.prototype.forEach.call(
    document.querySelectorAll(".historic-tab-panel"),
    function (child) {
      child.hidden = child !== panel;
    }
  );
  // Scoped for the same reason: unscoped, every `showBars()` -- which runs on
  // load and on every unlock -- reached into the login dialog and cleared
  // `aria-selected` on its Log in tab, leaving that dialog with no tab marked.
  Array.prototype.forEach.call(
    document.querySelectorAll('.historic-tabs [role="tab"]'),
    function (link) {
      link.setAttribute(
        "aria-selected",
        String(link.getAttribute("href") === "#" + panelId)
      );
    }
  );

  // Chart.js sizes a canvas to its container, and a container that was hidden
  // when the chart was built has no size -- so a chart revealed by a tab
  // switch has to be told to measure again.
  if (panelId === "tbars" && typeof chartBars !== "undefined") {
    chartBars.resize();
  } else if (panelId === "tcandles" && typeof chartCandles !== "undefined") {
    chartCandles.resize();
  }
  return true;
}


/**
 * Reveal the panel a clicked tab points at.
 * @function tabClick
 *
 * @param {jQuery} event Triggered click event object
 *
 */
function tabClick(event) {
  event.preventDefault();
  tabShow((this.getAttribute("href") || "").replace("#", ""));
}


/**
 * Select a tab by panel id, as the Materialize `tabs("select", id)` call did.
 * @function selectTab
 *
 * @param {String} panelId id of the panel to reveal
 *
 */
function selectTab(panelId) {
  tabShow(panelId);
}

/**
 * Switch total without NFTs on and off
 *
 */
function toggleTotalNoNft() {
  var value = $(this).prop("checked") ? "y" : "";
  localStorage.setItem("htotalnonft", value);
  setTotalNoNft(value);
}

/**
 * Create or update bars and candlesticks charts using retrieved charts data
 * @function updateChart
 *
 * @param {object} chart chart instance
 * @param {object} data chart data and scale boundaries
 *
 */
function updateChart(chart, data) {
  chart.data = data.data;
  chart.options.scales.x.min = data.xmin;
  chart.options.scales.x.max = data.xmax;
  chart.update();
  chart.resetZoom();
}

/**
 * Remove the NFT preview, if one is open.
 *
 */
function nftHidePreview() {
  var preview = document.getElementById("id-nft-preview");
  if (preview) preview.remove();
}


/**
 * Show the full-size NFT image while its thumbnail is hovered.
 *
 * The portfolio page has had this since before the conversion; these rows
 * carry the same `data-path`, so the only thing missing here was the handler.
 *
 * Built as elements rather than an HTML string: an engine-supplied path
 * containing a quote could close the attribute and inject markup. Setting
 * `.src` cannot do that whatever the value.
 *
 */
function nftShowPreview() {
  nftHidePreview();
  if (!this.dataset.path) return;

  var preview = document.createElement("div");
  preview.id = "id-nft-preview";
  preview.className = "nftpreview";
  var image = document.createElement("img");
  image.src = this.dataset.path;
  image.alt = this.alt || "";
  preview.appendChild(image);

  var box = this.getBoundingClientRect();
  preview.style.top = (box.bottom + window.scrollY + 8) + "px";
  preview.style.left = (box.left + window.scrollX) + "px";
  document.body.appendChild(preview);
}


/*
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 * SECTION: exports needed by jest testing framework
 * * * * * * * * * * * * * * * * * * * * * * * * * * *
 */

/* istanbul ignore next */
if (typeof exports !== "undefined") {
  module.exports = {
    // * SECTION: Initialization
    initHistoric,
    mainHistoric,
    resetHistoric,
    //  * SECTION: Websocket communication
    messageReceived,
    submitShow,
    submitView,
    showAssetsLoading,
    showAssetsError,
    clearAssetsPending,
    pendingMarkerPlugin,
    // * SECTION: Charts helper functions
    barChartClicked,
    handleCandleClick,
    setUILocked,
    setUILockedBlur,
    viewChanged,
    //  * SECTION: Currency functions
    cur,
    dec6,
    axisTitle,
    setAxisTitle,
    setHistoricTip,
    setCurrency,
    toggleCurrency,
    fiat,
    axisLabel,
    pageLocale,
    withLocalDates,
    historicFiat,
    chartInCurrency,
    chartsInCurrency,
    currentCurrency,
    currentPrice,
    pointInCurrency,
    scaleFigure,
    setChartsCurrency,
    //  * SECTION: Helper functions
    copyToClipboard,
    deferImages,
    filterChange,
    getNodesThatContain,
    isItemInArray,
    nftHidePreview,
    nftShowPreview,
    populateBarsChart,
    populateCandlesChart,
    narrowScreen,
    populateCharts,
    showBars,
    showMatchedNodes,
    showUpdate,
    scrollToUnit,
    tabShow,
    toggleTotalNoNft,
    updateChart,
  };
}
