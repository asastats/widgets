# Widgets logbook

Why the code in this submodule is the way it is: the measurements, the outages,
the decisions taken and the ones reversed.

One section per module or template, under its path from this repository's root.
Inside it, `## Module` holds notes about the file as a whole and a subsection
per function, partial or block carries the rest.

The code carries what a reader needs to *use* it correctly. This carries what
they would need to *change* it safely.

Entries are dated where the date is known, and append-only: a note that turned
out to be wrong gets a correction beneath it rather than an edit.

The host repository keeps its own at `frontend/docs/logbook.md`. A note belongs
there when it is about the page, and here when it is about a widget.

---

## inhouse/liverefresh/templates/liverefresh/regroup.html

### Module

**Why whole groups rather than the rows that moved.** A row arriving changes
three things outside itself: the count beside the venue name, the subtotal in
the money column, and whether either of them is rendered at all. Sending the row
alone leaves a group of two labelled as a group of one.

**Why it renders the page's own partial.** A group carries a heading, a count, a
conditional subtotal, a pin control per row and a breakdown panel under it. A
second copy of all that in JavaScript would drift the first time any of it
changed, silently, because nothing renders both and compares.

---

## inhouse/historic/templates/historic/assets.html

### The metadata panels

These were `<span>`s with the label written into the text and a `<br />` after
each, so the panel announced no terms and no definitions - nothing tied "Total
supply" to its number for a reader who cannot see the layout. The gap between one
program and the next belongs to the list that holds them, not to a trailing break
inside the last one.

### The total heading

The heading was the number itself, so it announced a figure with nothing saying
what it counts.

**`.htip`, not `.tooltip`.** The latter is DaisyUI's, and it worked here only
because this widget renders inside the site's base template. `.htip` is defined
in the widget's own stylesheet and reads the same `data-tip`.

Making every figure focusable was the alternative and would be worse: it puts a
tab stop on each of several dozen numbers to expose something the currency switch
already offers in one keystroke. Only the total's tip carries the exchange rate,
which is available nowhere else.

---

## inhouse/swapcore/templates/swap/_swap_modal.html

### The router name

It was in the header, and hidden under 600px because the header is one row -
title, tag, slippage, close - and a phone has no room for a fourth thing. Which
hid it exactly where the reader is least likely to know which router they are on.

### The mode tabs

`[data-swap-mode]` replaced the Materialize `.tabs`, which also dropped the
zero-width-indicator workaround that tabs initialised inside a `display:none`
modal needed.

---

## inhouse/dustsweep/templates/dustsweep/_sweep_modal.html

### Module

The anatomy is the swap modal's, deliberately: the swap modal is the design the
rest of the site is moving onto, so this follows it rather than inventing a
second language. **What is not copied is the class names** - a sweep is not a
swap, and reusing `.swap-*` would tie this to rules that will be changed for swap
reasons.

The three figures are the three questions a reader has: what do I get back, how
many times must I sign, and how much of my account does this touch.

---

## inhouse/liverefresh/views.py

### `LiveRefreshView.get`

**Billing a reader for a page that could not move.** On 2026-09-16 the overnight
rotation shed 528 of 978 wanted pages at once. Each shed page's payload aged out
of the 120 s TTL behind it, and every reader of one was being charged wall-clock
seconds for a page the engine had stopped re-pricing. The "nothing published,
nothing charged" branch is that fix; the warm-set branch above it exists because
the same defect had already been shipped once in the other direction.

A deployment whose engine publishes nothing at all is the same shape. A fork can
host this widget - it reads its own Redis and spends none of our API - but with
no live pass behind it the payload never arrives, and charging an allowance down
to zero for a feature that never produced a figure is indefensible.

### `_reload_response`

**Narrowing the comparison to the asset digest was tried on 2026-09-19 and
reverted within the hour.** Fragments reached a row's aggregate and nothing
inside it: a row's positions - "Wallet balance", a farm, a lend - rendered with
no id, so nothing addressed them and the whole-page rebuild was the only thing
that ever corrected one. Removing it froze every position while the total above
it stayed live, which is a page disagreeing with itself about money. Observed as
1 USDC moved between two watched pages: the sender's "Wallet balance" sat at
3.7552 until F5.

What made it safe the second time is that a position is now addressable and
published - `pq-<pid>`/`pv-<pid>`, `positions` in the payload, and a handler
carrying the figure up to the `.position`'s own `data-value`. Narrowing this
again without all three is how the same bug comes back.

Note that the inline comment described the fingerprint as `<counter>:<digest>`
long after it had grown a third part. It is `<counter>:<assets>:<positions>`;
`_digest` and `_positions_digest` are the authority.

### The reload cooldown

Reported 2026-09-18 as "it took 60 seconds and an F5", which is this constant to
the second. The stamp lives in the session, so it survived the tab being closed:
a reader who was told to reload, closed the window, transacted and came back was
refused the reload they now genuinely needed, and sat on stale rows until the
clock ran out.

### `_log_reload_decision`

Written because a reader reported a page reloading within seconds of being
opened and nothing recorded which two fingerprints disagreed, so the cause could
only be reasoned about. That is how a day went on the previous live-page
detector; see the host's `live-log-two-pages-one-prefix` note.

### `_page_key`

**`force_bundle=False`.** Hashing a single address asks for a key nothing
writes, and the failure has the worst possible shape: the poll still runs and
still heartbeats, so the engine goes on re-pricing the page every block while
every response is a 204 - a live indicator over a page that never moves, with
nothing logged anywhere. A bundle worked throughout, because both sides hash
those.

---

## inhouse/liverefresh/views.py (timeout wrap, 2026-09-29)

2026-09-29: Wrapped `LiveRefreshView.get()` (inner renamed `_get`) and `LiveRegroupView.post()` (inner `_post`) to catch `redis.exceptions.TimeoutError` and `django_redis.exceptions.ConnectionInterrupted`, returning `HttpResponse(status=204)` instead of raising through Django's exception handler. The 204 tells htmx to leave the page unchanged; the next poll asks again. The `CONNECTION_POOL_KWARGS` `socket_keepalive` addition (see `frontend/website/config/settings/production.py`) reduces the timeout surface; this wrap ensures an occasional miss never becomes an Internal Server Error or changes the `500.html` title.

---

## inhouse/alerts/

### `models.AlertRule.subject`

Widened from 16 to 32 because `asa_price_percent` is 17 characters. A choice
field costs nothing for the width, and running out again would mean another
migration for a name.

### `models.PushSubscription.user_agent`

Kept only so a reader can tell two browsers apart in the settings list. It is
never parsed to decide behaviour — `alerts.js` asks the browser what it can do.

### `forms` — why an edit re-arms

`last_value` describes a comparison against the *previous* threshold. Carried
across an edit it makes a rule fire on the difference between two rules rather
than on a crossing: move a "falls below 100" to 50 while the last reading was
90, and the rule is suddenly on the other side of its own line through no
movement at all. An edited rule therefore behaves like a new one, which is also
what the reader means by changing it.

### `forms` — why an edit spends no slot

Counting the rule being edited refuses every edit made by a reader at their
limit — the reader most likely to want to change a rule rather than add one, and
with no way to see why the form kept saying they were full.

### `views` — `priceusdc` is ALGO per USD

It is how much ALGO one dollar buys, about 4 when ALGO is $0.25. The name says
the direction because calling it "algo_usd" is how this widget came to convert
it backwards in three places. Nothing converts a threshold with it any more; it
is there so the modal can show the reader the other currency.

### `views` — publishing on delete

A rule stores the page it was made from, and the modal lists every rule a reader
keeps rather than only the ones belonging to the page they are on. Publishing
the view's own bundle would leave the real page in `lvr` with no rules and take
one out that still has some.

### `display` — naming a threshold in the reader's currency

Thresholds used to be converted to ALGO when the rule was written, so a dollar
threshold was shown back as an ALGO figure the reader never typed.

The holding subject used to repeat the unit, which read "My ASASTATS holding
rises above 1,000,000 ASASTATS". The subject already names the asset.

### `evaluate` — depth is attached at the moment a rule fires

An asset that is deep today can be thin next month, so a rule cannot carry its
depth. A price out of a shallow pool moves several percent on one swap and back;
telling the reader what a trade could absorb lets them judge it. See
`notifications/DESIGN.md`.

### `evaluate._record_readings` — one write a pass, not one a rule (2026-09-27)

Both evaluators wrote every rule they looked at, one `UPDATE` each, because a
crossing is "past the line now, not past it before" and so `last_value` advances
whether or not the rule fired. That is the whole cost of a call that happens on
nearly every block, per page, for ever.

Measured on this machine, median of three warmed runs, `evaluate_page` against rule
count:

| rules | one save each | one bulk write | |
|---|---|---|---|
| 1 | 8.2 ms | 7.0 ms | |
| 2 | 12.5 ms | 7.7 ms | −38% |
| 5 | 31.9 ms | 9.2 ms | −71% |
| 10 | 51.1 ms | 11.5 ms | −77% |
| 25 | 134 ms | 19.8 ms | −85% |
| 50 | 279 ms | 37.9 ms | −86% |

Production's own figure for the whole request is 25.77 ms mean over 92,365 calls
(`nginx` logs `$upstream_response_time` on that vhost), so at today's ~2.5 rules a
page this is worth about a fifth of it, and at a Professional's twenty-five it is
most of it. The per-rule cost was the *dominant* term, which is why this is the
refinement worth having and batching the webhook is not — see
`post-deploy/alerts-tier-analysis.md`.

**`auto_now` does not fire for `bulk_update`.** Django applies it in `Model.save`,
so the helper sets `updated_at` itself; without that a row would keep claiming it
had not changed since creation while its `last_value` moved every block. A test
pins it, because nothing else would notice.

Two tests pin the write count rather than the timing — one per evaluator — since a
timing test on this hardware would be a flake generator and the count is the thing
that actually has to hold.

### Why the webhook is not batched

The engine posts `{"page": page}` once per page per block, inside `_live_page`, so
the pass waits for the website on every block for every rule page. One POST
carrying every page that moved would turn twenty requests a block into one and
twenty waits into one, for about thirty lines on each side.

**The measurement says not yet.** At 25.77 ms a call, one page notified every block
is 13.7 minutes of worker time a day, and the largest tier's twenty pages is 1.5%
of the site's request capacity (13 gunicorn workers). There is also nothing to
batch at today's ~1.8 pages a block. And it cannot be rolled out without
coordination: a new engine sending `pages` to an old website would have its calls
refused as "No page named", so the website has to accept both shapes a deploy
before the engine starts sending the new one. Recorded here so the design does not
have to be rediscovered when it is worth it.

### `tiers` — three tables, because there are three costs (2026-09-27)

Alerts were Asastatser and up, five rules, every subject. They now open to every
authenticated reader on the half that costs nothing, which is what advertises a
feature nobody outside the paid tiers had seen.

| tier | rules | subjects | pages |
|---|---|---|---|
| authenticated, no subscription | 2 | price only | 0 |
| Intro | 5 | price only | 0 |
| Asastatser | 5 | all six | 1 |
| Professional | 25 | all six | 5 |
| Cluster | 50 | all six | 20 |

**Why the split falls there.** Measured 2026-09-27: the per-asset half is 288
website requests a day for every asset and every reader *together*, because
`price_watched_assets` asks "who cares about this asset" once per asset. The
per-page half is about 29,000 a day **per page**, for ever, because the rule keeps
the page in `lvr` and the live pass values it every block whether or not anybody
is looking. Two rules on an obscure asset cost two cache reads every five
minutes; one portfolio rule costs three to four minutes of engine CPU a day and a
permanent subscription. `post-deploy/alerts-tier-analysis.md` has the measurements.

**`ALERT_PAGES_PER_TIER` is new because the rule count bounds the wrong
quantity.** Twenty-five rules on one page cost what one does; twenty-five rules on
twenty-five heavy bundles is 25,575 holdings against a 20,000-holding budget, and
`_live_pages` admits rule pages *ahead* of paying live-refresh readers - it passes
`paid | rule_pages` and walks them first. Nothing stopped one Professional
subscriber shedding every other reader. The numbers match the `liverefresh` bands
1 / 5 / 20 deliberately: the same quantity, bought twice. They are still written
out separately, because an alert page never expires while a watched address stops
costing anything when the tab closes.

**The gate is on the subject, not only on the count**, and it has to be: a count
cannot say "two rules, but only of these kinds", and `_live_pages`' invariant that
`lvr` is a subset of the paying readers is what would break.

### How the restrictions are presented

Four surfaces, and the principle is the one this file already had: the gate is on
the control, and below the tier the control is a link to the plans rather than a
dead input.

1. **The whole-panel upsell** in `modal.html` — "Alerts are available from the
   Asastatser tier" — is what this retires for authenticated readers. The branch
   stays for a tier that keeps none; no current one reaches it, and a patched
   table is how both test suites still cover it.
2. **The subject picker is rendered short**, filtered in the view, and
   `.alerts-tiernote` beneath it names the missing half: *"Portfolio alerts — your
   total, a holding, what a holding is worth — come with Asastatser."* A short list
   on its own reads as a small feature; the note is what makes it an offer.
   `alerts.js` mirrors the subject lists to decide which *fields* to show and never
   which subjects a reader may pick, so the filtering has to be server-side.
3. **The existing count line** now carries real numbers for a free reader, so the
   allowance reads as an allowance rather than as a broken control.
4. **`.alerts-pages`** shows the page cap before it is met. A cap a reader only
   ever meets as a rejection is a cap they experience as a bug.

Both refusals name what they buy rather than only saying no, and both surface in
the panel's existing `.alerts-error` paragraph.

### `population.publish_page` — a price rule must not publish its page (2026-09-27)

`publish_page` asked `filter(address=address, active=True).exists()`, which is
subject-blind, while the form stores `address` on **every** rule including a price
one. So an `asa_price` rule written from an address page put that page into `lvr`,
and the engine's live pass then valued it every block for ever — to answer a
question the periodic price task answers, and which `evaluate_page` immediately
skips (`SKIPPED` holds both priced subjects).

Measured on 2026-09-27, that mistake is not small. From the day's nginx log:

    22,493  POST /widgets/alerts/repriced      ~2,400 an hour
       112  POST /widgets/alerts/priced        ~12 an hour = the 5-minute crontab

At 1,333 blocks an hour, one page in `lvr` is about **1,200 website requests an
hour, 29,000 a day, permanently** — each a Django request, an indexed query and an
`UPDATE` per rule — plus 0.31 ms per holding per block in the engine and a full
account read every 60 blocks. The whole per-asset half costs 288 requests a day
**for every asset and every reader together**.

It now filters on `models.PAGE_SUBJECTS`, which is the *complement* of
`PRICED_SUBJECTS` rather than a second enumeration: a subject added later needs a
page until somebody says otherwise, because a forgotten entry that way costs a
page valued for nothing, where the other way round it is an alert that silently
never fires.

This also unblocks price-only alerts for the tiers below Asastatser. Until it
landed, "price alerts are the cheap tier" was false — a free price rule would have
cost exactly what a portfolio rule costs. See `post-deploy/alerts-tier-analysis.md`
for the tier table and for the two exposures it leaves open: `lvr` pages are
admitted *ahead* of paying live-refresh readers (`_live_pages` passes
`paid | rule_pages`), and the per-tier cap counts rules where the cost is per page.

---

## inhouse/alerts/static/alerts/alerts.js

### Module

**Why htmx plus a native `<dialog>`.** Almost everything is htmx: the modal is
fetched by the control, and creating or removing a rule swaps the panel the
server re-rendered. What is left for script is the part htmx has no opinion
about — a native `<dialog>` has to be opened by `showModal()`, and which fields
a subject needs is a question about the form rather than about the server.

**Subject lists mirror the server.** `ASSET_SUBJECTS`, `PERCENT_SUBJECTS` and
`UNITLESS_SUBJECTS` duplicate `models.ASSET_SUBJECTS`, `models.PERCENT_SUBJECTS`
and the inverted `models.CURRENCY_SUBJECTS`. A percentage is a proportion and
an amount is a count of the asset itself: "I hold more than 1,000 ASASTATS" is
true whatever an ASASTATS is worth. Neither has an ALGO/USD choice to make.

### `syncFields`

**Both fields stay mounted.** Removing and re-adding them would lose what the
reader had typed when they looked at another subject and came back, and would
need a request to put them back.

### `isApplePortable`

**Used only to choose the wording**, never to decide whether push works — that
is `supportState` below, and it asks the browser rather than reading its name.
A user agent is a claim; `PushManager` is a fact.

iPadOS 13 and later report themselves as "Macintosh", so the touch points are
what tell an iPad from a Mac. `navigator.platform` would be the obvious test
and is deprecated.

### `supportState`

**Feature detection first, and that is the whole design.** iOS Safari exposes
`PushManager` only to a site installed on the Home Screen, so its absence is
the same signal there as it is in any browser that cannot do push at all — and
asking the browser is right for every engine, including ones nobody has thought
to sniff for.

The user agent is consulted afterwards, and only to pick a sentence: "add this
to your Home Screen" is something a reader can act on, and "this browser
cannot" is not.

### `showSupport`

**The copy is in the template, not here.** The script decides which sentence is
true; where sentences live is a question about editing them.

### `vapidKeyBytes`

The key is published as base64url because it travels in JSON; the Push API
takes bytes. There is no browser helper for this, which is why every push
implementation carries these six lines.

### `markEnabled`

**The warning and the button label are server-rendered from
`subscribed_browsers`, which was false when this page was built.** Saying
"This browser is on." in the status line while the paragraph above still read
"No browser is set to receive these" left the modal contradicting itself, and
the button still inviting the reader to do what they had just done.

Only the warning inside this block is removed. The other `.alerts-warning` on
the modal belongs to a deployment that cannot send at all, and no button reaches
this code in that case.

### `enablePush`

**Four things that can each say no**, and the reader is told which: the browser
may not support push, they may refuse the prompt, the worker may fail to
register, or our own endpoint may reject the subscription. A single "something
went wrong" would leave them with no idea whether to try again.

**Not an error, and not retried.** A refusal is an answer, and a browser will
not prompt again anyway — so saying where to change it is the only useful thing
left.

### `handleSwap`

**`event.target` is not the swapped content.** htmx 4 fires this on the element
that made the request — the *button* — and names the region it replaced in
`detail.ctx.target`. Reading `event.target` therefore searched inside the
button, found no dialog, and left the modal sitting in the document unopened: a
control that fetched everything correctly and looked broken. The jest suite
could not see it, because it calls `openModal` directly; only a real browser
fires a real htmx event.

**Only these two swaps are acted on.** Other widgets swap fragments into this
same page all the time — live refresh does it every block — and reopening the
dialog on one of those would put the modal back in a reader's face after they
closed it.

**A create or a delete replaces the panel by `outerHTML`, which leaves
`ctx.target` pointing at the element that was replaced** — detached, and useless
to sync. It still carries the class, so the live panel is looked up in the
document and the detached one is only used to recognise the swap. By class
rather than by id, because that is what `syncFields` itself works from and what
the jest fixture and the template are guaranteed to agree on.

### `chooseUnit`

**The hidden input is what the form posts.** The buttons are the visible state
and `aria-pressed` is what a screen reader is told; neither is what the server
reads, so they cannot disagree with it.

### `trim`

A threshold of 0.0000123 is an ordinary ASA price, and `toFixed(2)` would show
it as 0.00 — a reference figure that says the asset is worthless.

### `currentFigure` / `showCurrent` / `suggest`

**A threshold is only meaningful next to the current value**, and a reader had
no way to see one without leaving the modal. Shown rather than filled in: a
threshold equal to the current value fires on the first wobble past it, because
a rule arms on its first reading and then triggers on any crossing. The
suggestion offered beside it is offset for that reason.

Above for "rises above" and below for "falls below", because the reader has
already said which way they are watching; offering a threshold on the wrong side
of the price would be offering a rule that fires immediately.

**Never over what the reader typed.** The field is written only while it is
empty or still holds exactly the last thing written here, which is what
`data-suggested` records. Changing the subject, the asset, the direction or the
unit re-offers; typing one character ends it for good.

Only the portfolio total is known here. An asset's price is not — the page
publishes the totals, not every asset's own price — so an asset subject shows
nothing rather than something borrowed from the wrong figure.

### `syncCount`

**The swap replaces the modal, and the badge is not in it.** Creating or
removing a rule re-renders `#id-alerts-panel`; the count sits out in the toolbar
beside the button, so nothing touched it and it went stale the moment a reader
added their first rule — the modal said "4 of 5 left" over a button that still
said none.

Read off the panel rather than counted here: the server already did this
arithmetic once, and a second place doing it is a second place to get it wrong.

### `placeToolbar`

**It renders where the partial lands, which is not where it belongs.**
`_swap_entry.html` arrives near the top of the page, so without this the button
sits in a strip of its own above the heading while Sweep dust — which does
exactly this — is down in the row with Historic data and CSV export. Two
controls of the same kind, in two different places.

The same slot the sweep uses, and appended after it, so the order is stable
rather than a race between two scripts.

**It is revealed here, and rendered hidden.** Moving something the browser has
already painted is a visible jump: the button appeared in a strip above the
heading and then hopped down into the action row on every page load. The partial
marks it `hidden` and this is what takes that off, so the first time a reader
sees the button it is already in place.

Revealed even when there is nothing to move — a page with no slot, or a second
call after an htmx swap — because a toolbar that stays hidden is worse than one
in the wrong row.

### `chooseAsset`

**The hidden field is what the form posts**, so nothing is chosen until this
runs: a reader who types "USDC" and presses Add without picking a row submits no
asset, and the form tells them to choose one. Typing is not choosing, and an id
guessed from a partial match would be the wrong asset rather than no asset.

**The unit travels with the id.** The notification is built server-side, where
this widget has no asset lookup, so "USDC" has to be stored when the reader
picks it or the alert says "an asset 31566704" for ever.

**The row is the only place this price exists.** `swap_assets` ranks assets and
hands back a USD price with each; nothing else in this modal knows one, so it is
kept here for `showCurrent` to convert.

### `resolveAsset`

**The reference price had one source and it was the search results.** A row
carries `data-usdc-price`, so picking an asset out of the picker gave
`showCurrent` something to show — and the two paths where the asset arrives
already chosen gave it nothing: editing an existing rule, and a form that came
back rejected. Exactly the two moments a reader is looking at a threshold they
are trying to adjust.

The id is all a bound form carries, so this asks the same endpoint the picker
asks, by id. Reusing `swap_assets` rather than adding an endpoint is what keeps
this widget's `capability = "public"` and its empty `engine_endpoints` honest —
the picker already calls it, and every reader who may keep an alert may search.

**Silent on every failure.** A reference figure is an aid; a modal that reports
its absence would be worse than one that shows nothing.

**Only an exact id match.** The endpoint ranks by name and unit too, so a loose
match would hang another asset's price off this rule.

### `window.asastatsAlerts`

**Published so the page can tell this script is listening.** The tag that loads
this file rides in `_swap_entry.html`, which is itself swapped in — so it is
fetched asynchronously, and for a moment the control is on the page while
nothing is listening for the swap it triggers. A press in that window fetches
the modal and leaves it closed, which is a reader pressing a button that does
nothing.

The same shape as `window.asastatsWallet` and `window.asastatsSwap`, and read
for the same reason: something that arrives late has to say when it has arrived.

---

## inhouse/liverefresh/static/liverefresh/liverefresh.js

### Module

**The subscriber half of "Auto-refresh".** The free half reloads the page. This
does not: it asks for the fragments the block changed and lets htmx swap them
out of band, so scroll position, open sections and filters all survive. That is
the whole reason the idle guard the free half needs does not apply here —
nothing is thrown out from under the reader, so there is nothing to wait for
them to stop doing.

**The poll is also the subscription.** Serving it is what tells the engine this
page is being read; there is no subscribe and no unsubscribe to keep in step
with a reader who closed the tab. They stop polling, the heartbeat expires, and
the engine stops re-pricing the page.

**Nothing to swap, nothing to ask for.** The band partials live in the dynamic
layout; the legacy one renders the same figures without the ids the out-of-band
swaps address. Polling there would apply nothing while still holding an `lvx`
subscription, which costs the engine a re-price of this page every block for a
reader who would see no difference.

**Correction, 2026-10-01.** The classic layout now carries stable position-value
targets as well, so its consolidated figures can be refreshed from the same live
position payload. The guard still requires one of the two band targets.

Asked of the page rather than told by the server, so that a layout gaining the
partials starts working without anything else being changed — and one losing
them stops, rather than quietly polling into the void. Either layout's band
counts. The dynamic one renders `#id-band-total` and the classic one
`#id-band-classic`; a reader is on one or the other, and a page with neither is
one the swaps cannot reach.

**No longer read once.** The reload stopped being the only answer. A regroup
replaces venue groups in a document that stays put, so the page is carrying
different positions than it was rendered with and this has to move with them —
see `regrouped`. Left at the rendered value it would ask for the same regroup
every three seconds for ever.

### `poll`

**Hidden past the grace period stops the poll entirely**, rather than polling
on quietly. Every polling tab holds a subscription the engine re-prices on
every block, and a tab nobody has looked at for five minutes is the clearest
case of work with no reader.

### `spent`

**Handing back to the free timer is the point.** A page that simply stopped
would leave the reader with neither the live updates nor the 60-second reload a
non-subscriber gets, which is worse than never having had it — and
indistinguishable from the feature being broken.

`address.js` stands its own timer down whenever `#id-liverefresh` is on the
page, and asks every tick rather than once, so removing the marker is the whole
handover. No coordination between the two scripts beyond that.

### `showLeft`

**The badge ships in the non-cached partial and is moved here.** The address
page is `cache_page`d across readers, so a balance rendered into it would show
whoever warmed the entry to everybody else — the same trap the Dust Sweep button
hit. Rendering it per-reader and relocating it keeps the figure private while
letting it read as part of the toolbar.

Hidden again once the control is disarmed: a number that keeps sitting there
while nothing is being spent invites the reader to watch it not move.

### `humanize`

Minutes below an hour and whole hours above it: a badge counting seconds down
beside a page that updates every block is two things moving for no reason, and
the number is an allowance rather than a stopwatch.

### `rememberExpanded` / `settlePosition`

**Two things travel with a position's value and neither is inside the element
being replaced.**

`aria-expanded` is live state: `dynamic.js` toggles it, and the `.dist` panel it
controls is a *sibling*, so the panel survives a swap that resets the control.
Without this a reader watching an open breakdown would see the button claim
closed over a panel still showing.

`data-value` sits on the `.position` itself and is what `toolbar.js` sums for
every category total and for the allocation band. A fragment cannot reach an
attribute without replacing the element holding it, so the page's headline
arithmetic would drift away from its own rows — the exact failure that made
narrowing the reload a mistake in the first place.

**Once per response, not once per element.** htmx 2 bracketed every out-of-band
element with `htmx:oobBeforeSwap`/`oobAfterSwap` and this ran per element. htmx
4 has neither event: `htmx:before:swap` carries the whole task list before
anything is swapped, and `htmx:after:swap` fires once all of them are in — so
the same work is two passes rather than 2N events.

Both still fire before the whole-response event `toolbar.js` repaints on, which
is the ordering that has to survive the port. Doing it later would repaint from
the figures this is here to correct.

**`true` is the capture phase, and it is load-bearing.** Under htmx 2 this ran
on `oobAfterSwap`, which fired during the swap and so always preceded the
whole-response event `toolbar.js` repaints on. In htmx 4 both are
`htmx:after:swap`, and bubble-phase listeners run in registration order — which
puts `toolbar.js` first, because it is loaded with the page while this arrives
later inside the swapped `_swap_entry.html` partial.

That order is the bug this whole mechanism exists to prevent: the toolbar would
recompute every category total and the allocation band from the `data-value`
attributes *before* the line below corrects them. Capturing on an ancestor runs
before any bubble listener on it, whatever registered first, so the ordering no
longer depends on which script loaded when.

### `regroup`

**The one thing the poll cannot work out for itself.** A position opening or
closing changes a row inside a row the page already has. The server knows the
reader's fingerprint, which is a digest and not a list, so it can tell that the
positions moved and not which ones — and the answer is a venue group, which the
diff has no way to describe. So it asks, and this replies with one token per
position: `<asset id>:<pid>`.

The asset is sent rather than parsed out of the pid on the server, because a
pid's internals belong to `api/position_id.py` and this already knows the asset
— `data-owner` is on every row for the toolbar's sake.

Ambiguous positions carry no `data-pid` at all, so they are absent from this by
construction and the server excludes them to match. Their groups keep being
corrected by the reload, as they always were.

**One at a time.** The trigger arrives on every poll until the page has caught
up, and a regroup takes longer than the three-second interval, so without this
a slow answer would stack three or four requests all sending the same stale pid
list.

### `regrouped`

**The fingerprint the page has now caught up to.** Without this the next poll
compares the fingerprint the page was *rendered* with, finds it stale, and asks
for a regroup again — every three seconds, for ever.

A group in the venue list whose asset was just re-rendered is the old copy of a
group the page now has twice. Dropping the moved copies and asking the toolbar
to lay itself out again is what makes the swap safe in either mode.

**Sent explicitly, because nothing else here would.** This is the only POST the
widget makes, and it is made by `htmx.ajax` from a `<span>` rather than
submitted from a form — so there is no `csrfmiddlewaretoken` field to pick up
and no `hx-headers` on an ancestor to inherit. Django refused it outright, and
the browser test is what found that: every unit test around it passed, because
none of them goes through the middleware. Same read as the swap and Dust Sweep
widgets do it.

---

## inhouse/dustsweep/static/dustsweep/dustsweep.js

### Module

**The loop is the whole design.** Ask the engine what to sign next, sign exactly
that, then ask again against whatever the chain now says. No plan held on
either side, so nothing to resume, invalidate, or order — "what is closeable
now" is just current state.

**The part that matters: inspecting what we are asked to sign.** A close-out
group is up to sixteen transactions that a user approves with one click, and
`asset_close_to` moves an entire balance. That is precisely the shape the
router contract's `_assert_group_is_clean` refuses to be bait for — and the
contract cannot help here, because these groups contain no application call for
it to refuse.

So the group is decoded and checked **in the browser, against the plan that
described it**, before it reaches the wallet. Not because the engine is
expected to lie, but because "the engine said so" is the only other assurance
on offer, and a control that consists of trusting the thing it is meant to
check is not a control. Concretely this catches a response whose human-readable
description and actual bytes disagree — which is what a compromised or confused
engine, a cached answer or a mangled proxy would produce.

There is no msgpack decoder on this page and pulling algosdk in for one is a
large dependency for a small job, so `decodeMsgpack` below reads the subset an
Algorand transaction actually uses. Addresses are compared as raw bytes, which
needs base32 only — encoding one back to text would need SHA-512/256, which
WebCrypto does not offer.

### `MAX_CLOSE_OUT_FEE`

**Expressed as a fraction of what a close-out returns, deliberately.** The
number happens to be ten times the protocol minimum of 1,000, which is the
headroom a congested network needs — the engine builds these from the node's
suggested parameters, and a bound pinned at the minimum would refuse honest
groups. But the property worth keeping is the other one: at the limit, a
close-out still returns nine tenths of the minimum balance it releases.

Writing it this way makes a whole-group rule unnecessary rather than merely
redundant. A group of `n` close-outs releases `n * HOLDING_MINIMUM_BALANCE`
and can pay at most a tenth of that, so "the fees exceed what the group
recovers" is unreachable by construction and there is nothing to check for it.
Raise this above `HOLDING_MINIMUM_BALANCE` and that stops being true.

### `MAX_GROUP_FEE`

**The contract's number, mirrored rather than chosen.** `MAX_GROUP_FEE` in
`router_app.py` is 1,000,000 and `_assert_group_is_clean` totals the group
against it. Picking a different one here would mean refusing groups the chain
accepts, or accepting groups it will reject — both worse than being a copy.
Raise it there and this must follow, which is what the check named after it in
`verify-sweep.sh` is for.

The seven groups in the audit's `evidence/` measure the headroom: the dearest
thing that has actually executed is a 13-transaction swap paying 71,000, and
the three convert groups pay 43,000 to 60,000. The ceiling is fourteen times
the worst of those, so it bounds a runaway without coming near honest traffic.

### `ROUTER_APP_ID`

**A default, not the only source.** The page supplies `data-router-app` and
that wins; this is what the check falls back to, so a missing attribute cannot
silently disable the rule. What matters either way is where it does *not* come
from: the plan response. An app id the engine supplied would make this check
agree with whatever the engine wanted, which is `S2` again.

The contract has been redeployed twice already — `3688554446` is retired and
`3689591968` superseded — so this number has a lifetime. When it changes, a
conversion refuses until this is updated, which is the safe direction but a
real outage; the `data-router-app` override exists so a deployment can move
first.

### `BUDGET_ONLY_SELECTORS`

`_assert_group_is_clean` runs from 13 of the contract's 15 entry points.
`verify_discount` and `pool_budget` are the exceptions — permissionless, no
state, no inner transactions — and the contract's own reasoning for exempting
them is that they ride alongside a `route` call which sweeps the group.

That reasoning is why they cannot count here. A group of `pool_budget` plus one
hostile transfer calls the router, so a rule that asked only "does this group
call the router?" would pass it, and the guard the call was supposed to bring
would never run. So the check looks for a router call that is *not* one of
these.

Computed from the method signatures rather than read off a group:
`verify_discount(byte[])void` and `pool_budget()void`, SHA-512/256, first four
bytes. `verify-sweep.sh` pins both against the contract.

### `planLines`

**Both checks below take `described` from an HTTP response, so its shape is not
theirs to assume.** They used to reach straight for `(described || []).forEach`,
which is fine for an array and throws for everything else — a string, a number,
a bare object. `closeOutProblems` already guarded the *group* with
`Array.isArray` and did not guard the description, and that asymmetry was the
whole of it.

Found by the property tests in `dustsweep.property.test.js` on their first run.
The example suite covers `undefined` and `[]`, which are the two ways an
*array* can be missing, and no way for the field to be something else.

An unreadable description yields no expected targets, so every transaction then
fails the "was not listed" rule and the group is refused. Degrading to a
refusal is the safe direction and the one the rest of this file takes.

### `CREATOR_LOOKUP_TIMEOUT`

**A hang was the one failure that neither refused nor accepted.** Every other
way `assetCreator` can fail already produces a refusal, but algosdk v3's client
sets no timeout of its own, so an unresponsive node left the reader on a
spinner with no signature prompt and no error — the sweep neither happening nor
visibly failing. Ten seconds is far past a healthy round trip and short enough
that the refusal arrives while the reader is still watching.

### `withTimeout`

Null rather than a rejection deliberately: the caller already treats "no
creator" as a refusal, so a timeout joins the unreachable node and the
unreadable asset instead of opening a fourth path.

### `isForfeit`

**One function because two callers must never disagree.** The safety of the
whole forfeit check rests on an invariant that spans both of them: a
transaction may close to an address other than the sweeper's *only* when this
returns true, and this returning true is *also* what sends the destination to
the chain to be confirmed. `closeOutProblems` picks the expected target with
it; `forfeitTargetProblems` picks what to look up with it. Written out twice,
the two could drift — a later `> 0`, or a `disposition` field consulted in one
place — and a forfeit would quietly stop being confirmed against anything.
That is `S2` reopening silently, with every test still passing, which is why
the predicate has a name.

It pairs with `planLines` rather than repeating its work: that one decides
which lines are readable at all, this one decides what a readable line means.

### `closeOutProblems`

Structural, not advisory: each rule refuses a transaction shape rather than
judging an amount, so passing all of them means the group can do nothing except
empty the holdings the plan listed into the targets the plan named.

The rules, and what each one is stopping:

- **`axfer` only, never `pay`.** A payment's `close` field drains the entire
  ALGO balance to whoever it names. It has no legitimate place in a sweep, and
  it is the single most damaging thing that could hide in a batch of sixteen.
- **zero amount.** `asset_close_to` moves the whole balance by itself, so a
  sweep never needs to name an amount — and one that did could send tokens
  somewhere the close-out then does not.
- **sender and receiver are both the holder.** The transfer half is a no-op and
  only the close is doing anything.
- **no rekey.** A rekey hands the account away permanently. It is the reason
  `_assert_group_is_clean` exists.
- **the close target is the one the plan named for that asset**, matched by
  asset id — self for an empty holding, the asset's creator for a forfeit. A
  group that closes a *different* asset, or the right asset to a different
  address, fails here even though it is a perfectly well-formed close-out.
- **the fee is bounded**, per transaction. Nothing else bounds it: the engine
  sets it from the node's suggested parameters and the bridge preserves whatever
  arrives. Mainnet will take a fee up to the account's entire spendable balance,
  so a sweep that emptied an account without moving a single token was a valid
  group. There is deliberately no whole-group rule to go with this one;
  `MAX_CLOSE_OUT_FEE` explains why it would be dead code rather than a second
  line of defence.

**What this function cannot do, and `forfeitTargetProblems` does.** For an
*empty* holding the expected close target is the connected account, which is
known independently of the response. For a *forfeit* it is
`described[].creator`, which arrives in the same payload as the bytes — so a
response that is internally consistent passes, whatever address it names. That
was the audit's `S2`. The rule below still earns its place, because it catches
bytes that disagree with what the reader was shown; but the forfeit destination
is confirmed against the chain, separately and asynchronously.

### `forfeitTargetProblems`

**This is the half of the check that does not come from the response.**
`closeOutProblems` compares a forfeit's `asset_close_to` against
`described[].creator`, and both halves of that comparison arrive in the same
JSON: an engine that names an address it controls in `holdings` and closes to
it in `transactions` is internally consistent, so the check passes. That was
the audit's `S2`, and it defeated the stated purpose of the whitelist — a
control that consists of trusting the thing it is meant to check.

So the creator is resolved from the chain instead, through the wallet bridge's
own algod connection, and the transaction is compared against *that*. One
lookup per distinct asset, all issued together, and only for holdings
`isForfeit` says still carry a balance — an empty holding closes to the
connected account, which was never in doubt. That predicate is shared with
`closeOutProblems` rather than repeated, because a forfeit that stops matching
it here stops being confirmed against anything.

**It fails closed.** A bridge too old to expose `assetCreator`, an unreachable
node, an asset whose parameters cannot be read, and a node that never answers
at all — see `CREATOR_LOOKUP_TIMEOUT` — all produce a problem rather than a
pass. Refusing to sign costs a reader one sweep; signing an unverifiable
forfeit costs them the holding. Empty holdings are unaffected either way, and
they are where most of what a sweep recovers is.

**One round trip, not one per asset.** The lookups are independent and already
at most one per distinct asset; awaiting them in the compare loop made a group
of sixteen forfeits wait sixteen times the node's latency before the wallet
prompt opened. A rejection folds to null here so the "could not be confirmed"
branch below stays the single refusal path.

### `routedGroupProblems`

**`_assert_group_is_clean`, mirrored in the browser.** The contract already
refuses a rekey, a `close_remainder_to`, an `asset_close_to` and a group fee
over `MAX_GROUP_FEE`, over the whole group, from 13 of its 15 entry points.
That guard is real, deployed and immutable, and this is a copy of it rather
than a second opinion about it: mirroring cannot refuse a group the contract
would accept.

**What the copy buys is that it runs.** An assertion inside an application only
executes if the application is called, and nothing off-chain required a
conversion group to call the router. `signAction` chose whether to inspect a
group by reading `action.kind` from the same response that carried the bytes,
so a group labelled `convert` reached the wallet unexamined — by the widget,
which skipped it, and by the contract, which was never in the group to object.
That was the audit's `S6`, and it is the same shape as `S2` moved up a level:
`S2` was a reference value the engine supplied, this was the switch deciding
whether any checking happened at all.

So the rule is applied to the bytes, whatever the response calls them, and
`action.kind` stops being a security decision.

**Why the decoder is up to it.** It reads the msgpack subset a *close-out*
uses, and a routed group carries application calls — larger, and carrying
argument and foreign-asset arrays a close-out never has. Run over the 97
transactions in the audit's `evidence/`, every one of which executed on mainnet,
it decodes all 97: the tags they use are `fixmap`, `fixarray`, `fixstr`, `bin8`
and `uint16/32/64`, all of them already supported. A transaction that will not
decode is refused rather than skipped, so a tag that does turn up costs a
conversion instead of passing one through.

**The rule that puts the contract back in the group.** Everything above is the
hygiene half of `_assert_group_is_clean`, and hygiene is not what a conversion
needs checking for: a plain transfer of the whole balance to a stranger carries
no close, no rekey and an ordinary fee. What refuses that is the router's own
logic — the input proven spent, the co-signed floor, the pairwise-distinct
assets — and none of it runs unless the router is called. This is the audit's
`S7`: mirroring the guard duplicated the half that was already cheap and left
the half that was load-bearing.

Totalled rather than checked per transaction, for the reason the contract
gives: the total is what a signer loses, and it is the bound that survives the
builder redistributing fees across the group, which it already does.

### `convertedInputProblems`

**`S8`'s Mitigation 1: bind the moved assets to what the plan described.**
`routedGroupProblems` asks whether a group is *hygienic* and whether the router
is in it to check it. It never asks whether the group does what the reader was
shown, because it is not given the plan — so a conversion described as "convert
BUSK, worth 0.0016 ALGO" could sell five thousand USDC and be accepted. The
close-out path refuses exactly that substitution ("closes asset N, which was
not listed"); this is the same rule for the other half.

**It does not close `S8`.** A compromised engine can still add a transfer
*alongside* a route, because that transfer moves an asset the plan does name.
What this stops is the substitution: the described trade being a different
trade. The audit is explicit that the two are separate and that this one is
worth taking on its own.

**Only what the connected account sends is judged**, and that is the whole of
the rule. A route's other transactions are the quote signer's authorisation and
the pools' payouts back to the reader; neither is the reader's to constrain,
and refusing them would refuse every honest group. Checked against the seven
executed mainnet groups in the audit's `evidence/`: in each, every transfer the
holder sends moves the *same* asset — the input, split one transfer per venue —
and the parts sum to exactly the holding the plan described.

**A separate function rather than another argument to `routedGroupProblems`.**
An optional parameter that silently disables a rule when a caller forgets it is
the exact failure this file has already had once — see `state`, where
`data-router-app` was assembled and then dropped. A missing call here is
visible in `signAction`.

### `DISPOSITIONS`

**`included` is the whole of the per-line policy**, and the asymmetry in it is
deliberate. Everything the engine could value is swept unless the reader says
otherwise; `unpriced` is the one disposition that starts *off*, because it is
the one where the engine is admitting it does not know what the token is worth.
Turning it on is the reader accepting that, line by line, which is the only way
an unvalued holding is ever given away.

`keep` has no entry: it is not actionable, so it carries no control at all
rather than a disabled one.

### `INERT`

**Deliberately a second map rather than `included: false` entries.** Anything
in `DISPOSITIONS` is *actionable*: the row grows a checkbox, and switching it
on puts the asset in `opted_in`. That is right for `unpriced`, which is a
holding the sweep could take if the reader vouches for it, and wrong for these
two, which the engine will refuse whatever the body says. A checkbox that
quietly does nothing is worse than no checkbox.

### `assetLabels`

**The id is shown, not just carried.** A unit name is not an identity — anyone
can mint a second "USDC" — and the asset id is the only handle a reader can
paste into an explorer to see what they are about to close out or give away. It
is also the fallback name: `_asset_facts` returns no unit for an asset whose
parameters could not be read, and a row labelled with nothing is a row nobody
can check.

### `destinationLabel`

**The audit's `S2` recommendation 2.** The row showed unit, id, badge, value
and reason, and never the address the tokens went to — so on the one
disposition that gives something away, the destination was the single fact the
reader was not shown. `forfeitTargetProblems` now confirms that address against
the chain, which is the control; this is the disclosure, and the audit is
explicit that it is a complement rather than a substitute. A reader who can see
the creator can compare it with the wallet prompt; one who cannot is trusting
two systems instead of checking one.

**Shortened, with the whole address kept for the title.** A 58-character
address on every line is why this was not done the first time. The short form
is enough to compare against a wallet prompt at a glance, and the full one is a
hover or a copy away.

Only a forfeit names somebody else. A close returns the holding to the account
it is already in, which is worth saying plainly rather than leaving blank —
"nothing leaves this account" is the reassurance a reader wants — and a
conversion has no close target at all, so it gets nothing.

### `choicePayload`

Only *deviations* from the default are sent, which is what lets the plan be
refetched after every signature without the reader's decisions being reset: a
holding that appears for the first time takes its default, and one they touched
keeps what they said.

The two lists are not mirror images. `opted_in` widens what the sweep gives
away and `excluded` narrows it, so a holding can only reach `opted_in` by being
unvalued and switched on, and can only reach `excluded` by being something the
engine would otherwise have swept.

### `visibleLines`

"sweeping" is the default view because a reader opening a sweep wants to see
what is about to happen, not an inventory. "all" exists so the holdings the
sweep decided to leave alone are still visible — a reader who cannot see why
their token was skipped has no way to tell "kept deliberately" from "missed".

### `partialGroup`

The wire format and the bridge's format are not the same thing, and it is
`swap.js`'s `AsastatsAdapter.buildSwapGroup` that says what the difference is:
JSON carries base64 and snake_case, `signAndSendPartial` wants decoded bytes
and camelCase. Written out here rather than borrowed, because the two widgets
ship separately and neither may import the other's module.

### `signAction`

**Both paths are inspected, and that is the fix for `S6`.** This used to inspect
only the close-out one, on the reasoning that a conversion carries a router
call the contract itself checks. Every honest conversion does. But `action.kind`
is a field of the same response as the bytes, so the engine chose which branch
ran — and a group labelled `convert` that contained no application call was
refused by nobody: not by this function, which returned early, and not by
`_assert_group_is_clean`, which cannot refuse a group that never calls the
contract. `routedGroupProblems` mirrors that guard here so the answer no longer
depends on what the response calls the group.

**Both bridge methods take decoded bytes, and this used to hand them the
base64.** `signAndSend(group: Uint8Array[])` passes each entry straight to
`decodeUnsignedTransaction`, which coerces a string array-like into one byte
per *character* — so a 340-character close-out arrived as 340 zero bytes and
msgpack read one complete object in the first of them:

    RangeError: Extra 339 of 340 byte(s) found at buffer[1]

which named neither base64 nor this widget. The conversion path had the same
fault in a second form, passing the whole JSON action where the bridge wants
three named fields, and would have failed its own way at the first signature.
Decoding is therefore done here, at the single point where the wire format
becomes an argument.

### `connectionSource`

**`asastatsWallet` first, and `asastatsSwap` only as a fallback.** Connection
state is a wallet fact; the sweep needs it and needs nothing else from the
swap. Reading it off the swap object is what made this button vanish for
readers whose swap bridge failed to start, and for readers whose page had no
swap on it at all.

The fallback stays because the wallet bundle and this widget ship from
different repositories: a deployment may carry a bundle older than this file,
and on one the sweep should keep working exactly as it used to.

### `sweepableAddress`

**A sweep is only ever offered for the account the wallet is connected to.**
Every other address is unofferable by construction: the group is signed by one
key, the wallet holds one active account, and a button for any other account
builds transactions that account cannot sign. The reader used to discover that
at the signature prompt.

Both halves of the question are asked here. `candidates` is what the server
knows — the reader's own addresses among those this page shows — and `active`
is what the browser knows. An account that is connected but not on this page is
not offered either: the sweep acts on what the reader is looking at.

### `summaryFigures`

`recoverable` is the minimum balance alone, net of fees — the certain half. The
planner subtracts them there (`sweep.py`: `(closes + conversions) *
HOLDING_MINIMUM_BALANCE - fees`). A close returns exactly 0.1 ALGO whatever the
token is worth, while conversion proceeds depend on quotes not taken yet, and
promising the uncertain half up front is how a sweep ends up having
under-delivered.

**Fees are shown, not folded away.** `summary.fees` was computed by the planner
and sent here from the beginning, and nothing rendered it: there was no number
on this screen that would have moved if every fee in the group had been a
thousand times larger, which is the reporting half of the audit's `S3`. It sits
beside what the sweep returns because the two are the same arithmetic.

**It reports; it does not verify.** Both figures are the planner's, and a sweep
spans several groups while this widget only ever holds the bytes of the next
one — so there is nothing here to check the total against, and a planner that
reported zero fees would render "0.00 ALGO" unchallenged. The row is honest
reporting, not a control: what bounds what a reader can lose is
`MAX_CLOSE_OUT_FEE`, applied to the bytes about to be signed. Read it as
telling a reader when an honest sweep is not worth signing.

### `degradedNotice`

**The evaluation outage is reported first, and says the more alarming thing**,
because it is the one a reader would otherwise misread as a fact about their
account rather than about the sweep. Somebody who sees three of their thirty
holdings offered needs to be told the sweep is degraded; being told only that
conversions are unavailable would explain the wrong half.

### `state`

**`routerApp` is a parameter rather than an assignment afterwards.** It used to
be one: `start` built a state, set `current.routerApp` on it, and then the open
handler replaced the whole object with a fresh `state()` before the modal was
ever shown. So `routedGroupProblems` was called with `undefined` on every
conversion any reader ever signed, fell back to the built-in `ROUTER_APP_ID`,
and `data-router-app` did nothing at all.

That is the escape hatch for a redeployment, and its whole purpose is to let
the deployment move before this file does — so the failure it was there to
prevent is exactly the one that would happen: the router is redeployed, the
built-in id goes stale, and every conversion is refused with "the group calls
no router method that would check it" until the JavaScript is updated. Safe
direction, real outage, and the mechanism to avoid it was disconnected.

Taking it as an argument is what stops the same omission recurring quietly: a
caller that forgets it now passes `undefined` visibly at the call site rather
than dropping a key from an object literal.

### `offerToConnectedAccount`

Only the address-page entry (`.dustsweep-toolbar`, one button whose account
this decides) is touched. The standalone sweep page lists the reader's
addresses as a directory with an account already on each button, and is not a
page they arrived at to read something else.

The toolbar is also moved into `#id-dustsweep-slot` when the page offers one,
so the button sits with Historic data and CSV export rather than above the page
in a strip of its own. Moved rather than rendered there: this markup arrives in
an htmx partial, because it is the one per-reader thing on a page whose cache
entry is shared, and the partial has one mount point.

### `boot`

**Not gated on the wallet bridge.** It used to be, and the modal then never
opened for anybody who had not already connected: `whenSweepReady` waits for
`window.asastatsSwap`, which ships with the wallet bundle and is absent in a
bare browser. Reading what a sweep would do is exactly the thing a reader wants
before connecting, so the gate belongs on the signature and nowhere else — see
`sign`.

## The alerts modal, four defects from the running site (2026-09-28)

Files: `widgets/inhouse/alerts/forms.py`, `views.py`, `display.py`,
`templates/alerts/_panel.html`, `static/alerts/alerts.js`, and
`static/css/input.css` in the host.

All four were reported by the user against the deployed modal. Three are bugs;
one is a question whose answer turned out to be in the wrong place.

### 1. ALGO could not be watched, because its asset id is 0

`clean()` tested `if not cleaned.get("asset_id")`. Asset 0 is ALGO — the one
asset every reader holds — so choosing it and pressing save answered "Choose an
asset to watch" about a rule that named an asset. `is None` is the test; the
field is already `IntegerField(required=False, min_value=0)`, so 0 was always a
value it accepted, and only the truth test refused it.

**The same defect twice**, and the second half is why this is worth an entry:
`_panel.html` labelled the picker button with
`{% if form.asset_id.value %}#{{ ... }}{% else %}Choose asset{% endif %}`, so
editing an ALGO rule showed "Choose asset" over a rule that had one. A falsy
id has to be handled in every place that asks "is one chosen", and a fix to the
validator alone would have left the button lying.

### 2. Editing a rule rewrote it

`AlertsRuleEditView.get` built `initial` with the subject, direction, threshold,
asset id and window — and **neither unit**. The consequences were not symmetric:

* `threshold_unit` missing meant the template's `|default:'algo'` won, so
  opening a `$500` rule and saving it stored **500 ALGO**. The reader changed
  nothing and the rule came to mean something else.
* `asset_unit` missing meant the hidden input rendered empty and `save()`'s
  `or ""` stored that, so the unit name the notification is built from was
  dropped on every edit — silently, because the sentence falls back to the id.

Both now come from the rule. `_settle_unit` deliberately stores the currency
without converting, which is what makes the first one a data loss rather than an
arithmetic error: nothing else on the row records what the reader meant.

### 3. The threshold input showed the column's scale

`threshold` is `decimal_places=10`, so an edit form rendered
`value="100.0000000000"` and a reader who had typed `100` was asked to edit ten
zeros. `display.py` already had this problem solved for *sentences* — its module
docstring names it — and the input was simply never wired to it. Now
`plain_threshold` reuses `_trimmed(amount, STORED_DECIMALS)`.

`Decimal.normalize()` is the obvious one-liner and is wrong here: it turns 100
into `1E+2`, which the input would post back and `DecimalField` would reject.
`_trimmed` renders with `:.10f` first, so an exponent is unreachable.

**The test was green through all of this.** It asserted
`'value="100.0000000000"' in html or 'value="100' in html` — an assertion
satisfied by both the bug and the fix. Tightened to the exact string plus
`assert "100.0000000000" not in html`.

### 4. The asset picker expanded instead of covering

The picker was an inline block under the button, inside `.alerts-panel`, which is
the modal's scrolling region. Opening it pushed the rest of the form down, and a
result list arriving pushed it further — so the Save button left the visible area
of a modal already capped at `min(40rem, 100vh - 4rem)`.

It is now the swap modal's shape: `position: absolute; inset: 0` over
`.alerts-shell`, which gains `position: relative`. The results list becomes
`flex: 1 1 auto; min-height: 0` and scrolls inside the sheet, so **the list's
length can no longer move anything behind it** — which is the property worth
having, rather than a bigger cap.

The markup stays inside `.alerts-asset-field` and does not move: `chooseAsset`
and `togglePicker` both scope to that field, and an absolutely positioned box is
not clipped by a scrolling ancestor that sits *below* its containing block, so
`.alerts-panel`'s `overflow-y: auto` does not cut the sheet off. The sheet gains
a head and a close button because it covers the button that opened it, and
`togglePicker` now restores focus to that button on close — hiding an ancestor of
the focused element otherwise drops focus to the body.

**A measurement, because the first assertion I wrote did not test anything.** I
asserted the picker's box was *inside* the shell's. It passed with the old CSS
too: `.alerts-shell` has `overflow: hidden`, so an inline picker never escapes
the card either. Measured in the browser, with `.alerts-shell` at 521px tall:

| | picker box | height |
|---|---|---|
| inline (before) | 406 → 493 | 87px |
| sheet (after) | identical to the shell | 426px of 426px |

So the test asserts the picker's box **equals** the card's, which is what "it is
a sheet" means and what fails on the old CSS. The containment version would have
been a test that could not fail.

### The 1-hour minimum window, which was the fourth question

`WINDOW_CHOICES` starts at one hour, and its note explains that as sitting above
"the measured sampling gaps - p50 five minutes, p90 68 minutes". Checking that
against what actually writes the two series:

* **Portfolio totals** are bucketed at `LIVE_TOTALS_HISTORY_TICK_SECONDS = 300`
  in the engine — one point per five minutes, deliberately, even though the live
  pass re-prices every block.
* **Asset prices** come from `core.tasks.price_alert_assets`, which is
  `@periodic_task(crontab(minute="*/5"))` — also five minutes, and its own
  docstring says five is a floor chosen for the reader rather than a limit of the
  data.

So both series are written at a five-minute resolution, and the p90 of 68 minutes
does not describe either of them today. What does justify a floor is
quantisation: `percent_move` compares against the newest point *at or before*
`now - window`, so the effective period carries up to one bucket of error. At one
hour that is 8%; at fifteen minutes it would be 33%.

**One hour is therefore more conservative than the data now requires** — thirty
minutes would carry 17% and is defensible. Left alone rather than changed,
because it is a product decision and not a defect, and recorded here so the next
reader does not re-derive it from a p90 that has moved. `LIVE_TOTALS_HISTORY_SECONDS
= 604800` is what sets the *longest* window at seven days.

## The allowance badge nobody below Intro could find (2026-09-28)

File: `widgets/inhouse/liverefresh/static/liverefresh/liverefresh.js`.

A reader signed up, switched on **Settings → Real-time refresh**, and could not
find the badge. Two separate things were wrong and only one of them is code.

### The badge was put beside the wrong layout's control

`showLeft` relocated the badge with `document.getElementById("tb-refresh")`, which
is the **dynamic** toolbar's id. `ADDRESS_LAYOUTS` gives `dynamic` a `tier` of
`"Intro"`, so the only readers who can select it are subscribers — and subscribers
from Asastatser up are *unmetered*, so `_with_left` sends them no figure at all
and the badge never appears for them either.

That leaves exactly one group the badge is for: readers below Asastatser, all of
whom are on **classic**, where `tb-refresh` does not exist. The badge therefore
stayed where `_swap_entry.html` renders it — inside `#id-swap-entry-container` at
the top of `address.html` — while the control it describes is 200 lines further
down. It was visible, and nowhere near the thing it was about.

Now: `#tb-refresh || .refresh label`. The insert is unchanged, because
`control.parentNode.insertBefore(badge, control.nextSibling)` appends inside
`.refresh` when the label is last, which it is.

**A test was pinning the defect.** `it("leaves the badge where it is when there is
no control")` said "The classic layout has no `tb-refresh`; the figure still
belongs on the page, just not relocated." The first clause is true and the
inference is not: classic has its own control, `.refresh label`, and the fixture
simply never rendered one. So the test asserted a fixture's shape and read as
though it asserted the page's. It is now two tests — one for classic's control,
one for a fragment with neither — and the fixture gained a `classicControl`
option that renders `address.html`'s actual markup.

### The other half is not a bug, and it is worse

There are **two switches**, and they are in different places with different names:

1. `Settings → Real-time refresh → "Refresh on every block"` sets
   `profile.live_refresh`, which is what puts `liverefresh_url` in the context.
2. The address page's **Auto-refresh** checkbox writes `localStorage.refresh`,
   which is what `armed()` reads — and `poll()` returns immediately when it is
   false.

So a reader who flips only the first gets no live refresh and no badge, and
nothing tells them why. The settings copy makes it worse by describing the
outcome as already settled: *"Update an address page as each block arrives,
instead of reloading it every minute."* Meanwhile the checkbox that actually
starts it is titled *"Reload this page about once a minute"* — the behaviour it
has when live refresh is **off**.

**Nothing tested the link**, which is why it survived. Every browser test calls
`arm()`, whose own docstring says "Tick the Auto-refresh checkbox" and which
instead does `localStorage.setItem('refresh', 'y')`. There is now a test that
clicks the real checkbox. There is still no free-tier (`permission = 0`) browser
test anywhere in that file — everything runs at Intro or above, so the exact
configuration the Medium article invites readers into is covered only by this
one addition.

Left for a decision rather than fixed here, because it is product copy and a
possible UI change, not a defect:

* the checkbox's title should say what it does when live refresh is on, or
* the settings switch should stop promising the behaviour and say it has to be
  turned on per page, or
* flipping the settings switch should arm it, and the checkbox become the only
  control.

The article's steps were corrected to name both switches in the meantime.

## A refused poll stands down (2026-09-28)

File: `widgets/inhouse/liverefresh/static/liverefresh/liverefresh.js`.

The other half of the marker/poll disagreement recorded under
`core/views.py` in the frontend's logbook. That change stops the case that
happened — a free reader on an unlinked address never starts a poll now — but the
poll itself still had no answer to a refusal, so a tier lapsing mid-session would
reproduce the same flood: **767 requests in 85 minutes against a 403 that cannot
change**, each one a 35-line traceback, 95% of `asgi.log`.

`handBack()` is `spent()` minus the notice: stop the timer, hide the badge, remove
the marker. Removing the marker *is* the handover, because `address.js` reads it
every tick to decide whether to stand its sixty-second reload down.

**No notice, by decision.** A spent allowance is the reader's own business and
says so; a refusal is a page they were never going to be served, and the honest
behaviour is the one they had before they asked for anything — a reload every
sixty seconds, silently.

### 4xx only

A refused request stays refused however often it is repeated. A 5xx is the
opposite: a worker recycling answers 502 for about a second — there are eight
`asastats.com.socket failed` and six `no live upstreams` in one week of nginx
error log — and standing down for that would cost the reader live refresh until
they reloaded the page. So `>= 400 && < 500`.

### The event name, and why a browser test was required

**`htmx:response:error`, not `htmx:responseError`.** This build is htmx 4 and the
v1/v2 name does not exist in it; a listener for the old spelling would never fire
and nothing would say so. That is the fourth htmx 4 silent no-op in this logbook.

Read off the minified source rather than guessed, and both facts matter:

```js
if (e.response.status >= 400 && this.#L(t, "htmx:response:error", { ctx: e }))
```

with `async #se(e) { let t = e.sourceElement, ... }` and
`trigger(e, t, r, i = !0) { ... bubbles: i ... }`. So it is dispatched **on the
element that issued the request** and it bubbles — which is what makes
`event.target === marker` the correct scope, and it has to be scoped: the swap,
the sweep and alerts all issue htmx requests on the same page, and any of their
4xx responses would otherwise stand live refresh down.

The jest tests fire the event with a detail the test file chose, so they prove the
handler and nothing about the event. `test_a_refused_poll_is_handed_back_to_the_free_reload`
patches `LiveRefreshView.test_func` to `False` and drives a real browser against a
real 403; it fails when the listener is removed.

### One guard deliberately absent

`event.detail.ctx.response.status` is read straight through with no `|| {}`
fallbacks. htmx assigns `ctx.response` *before* dispatching this event, so an
absent one is not an input production can produce — and the guards cost a branch
no test could reach honestly, which is the reasoning `alerts.display.format_count`
already records for a `try` it does not have. The 100% branch threshold caught
them.

---

## inhouse/alerts/templates/alerts/_toolbar.html

### 2026-09-30 - cross-browser count refresh

The alert list is fetched only when its modal opens, so a create or delete in
one browser cannot update another browser's badge by itself. The toolbar polls
the server-rendered count every 30 seconds and replaces only its own markup.
This uses the same authoritative `AlertRule` count as the modal, avoids
same-browser-only storage events, and leaves the modal's existing htmx swaps
unchanged.

### Correction, 2026-09-30

The polling trigger was initially placed on the toolbar itself. The toolbar is
moved into the action-row slot by `alerts.js`, and production showed no count
requests from that arrangement. The trigger now lives on the stable
`id-alerts-count-poll` marker in `_swap_entry.html`; its response still replaces
only `#id-alerts`.

---

## inhouse/liverefresh/views.py

### 2026-09-30 - carry identity and runaway-session guard

The carry is session state, so a position must occupy one slot even when its
value or rank changes. The page already has the correct stable identity in
`api.position_id`; the live payload supplies the same identifying fields and
links, so `_pid` uses that shared recipe. A legacy list carry is deduplicated on
load, and a current dict carry is re-keyed on load so changing `PID_VERSION`
cannot leave an old and new copy of the same row together.

Production carries reached roughly 600,000 fragments while the configured
response budget was 100. Each poll then loaded and rewrote a very large Django
session, which matched the Redis latency, socket timeouts and Daphne failures in
the 2026-09-28 to 2026-09-30 logs. A carry over `50 * MAX_FRAGMENTS` is treated
as corrupt backlog and discarded; the next full live payload repopulates it.

Redis connection failures are handled like timeouts for both poll paths. A live
poll is a heartbeat and a regroup is an optimization, so either can safely
answer 204 and let the next request retry instead of turning transient Redis
failure into a request 500.

### 2026-10-02 - catching up on payloads a tab missed (`_caught_up`, `since`)

Every engine payload is a diff against the one before it, and `lvp` is
overwritten each block. A tab that does not fetch a payload loses that
payload's row and position changes, while the band, which is absolute, moves
on. That happens when:

* the poll runs every 3 s against ~2.8 s blocks;
* htmx drops a poll whose source still has one in flight (p90 is 3.3 s);
* a background tab is throttled.

The rows then stay wrong until the next full payload (a re-read every 60
blocks, or a strike).

The engine now stamps each payload with a per-page `seq` and keeps the last 20
in `lvl:{bundle}` (engine logbook, `utils/transmitters.py`, same date). The
poll returns `liverefresh:seq` in `HX-Trigger` (204s included). The tab sends
it back as `since`, and the view folds every held payload with
`since < seq < latest` under the latest one, oldest first, positions keyed by
`_pid`, before `_chunked`. `since == seq` sends only the carry. A missing
`since` (first poll), a garbled one, one ahead of `seq` (the engine's baseline
expired and restarted at 1), or a payload without `seq` (older engine) means
the latest only, as before. A hole is logged at debug and still applies what
is held.

`since` is per tab, deliberately not in the session: `last_total` and the
carry are per session *and bundle*, so two tabs on one bundle already share
them. That is a known gap, not changed here.

The first poll after a page load still applies only the latest diff to rows
rendered some passes earlier. Anchoring that would need the page to render the
`seq` its data matches, which the address page's source cannot say.

### 2026-10-03 - per-tab carry and last total (`tab`, `_touch_tab`)

`last_total` (`liverefresh:{bundle}`) and the carry (`liverefresh:carry:{bundle}`)
lived in the session per bundle. Two tabs on one bundle share one session, so:

* the first tab to poll took a carry that was owed to the other, whose rows
  then stayed stale until the next full payload;
* one tab's poll recorded the total, and the other tab got a 204 for a band it
  had never been shown.

The page now sends `tab`, a random id from `liverefresh.js` that lives as long
as the page. Both keys get `:{tab}` appended. `liverefresh:tabs:{bundle}` maps
tab to its last poll. Each poll drops tabs idle for more than
`TAB_IDLE_SECONDS` (600, twice the hidden-tab grace) and keeps at most
`MAX_TABS` (8), together with their keys. Every page load mints a new id, and
the 2026-09-30 runaway session showed what unbounded session growth costs.

A missing or malformed `tab` (not `[A-Za-z0-9]{1,16}`), e.g. from a page still
running the old script, uses the old per-bundle keys, so nothing changes for
it. The reload cooldown stays per bundle on purpose: it limits how often a
*reader* is reloaded, not a tab.

### 2026-10-03 - per-tab state moved from the session to the cache (`LiveState`)

The last total, the carry and the tab registry now live in the Django cache under
`lvc:<user pk>:<key>`, with a `TAB_IDLE_SECONDS` (600) lifetime, behind
`LiveState`, which reads like a session so the code around it is unchanged.

Why: every poll wrote the session (the tab registry, and the last total on any
200), every 3 s per tab, and a resync's carry put ~0.5 MB into it (two such
sessions seen 2026-10-03), up to `MAX_TABS` times per bundle. That made the
session the largest and busiest key a reader has, and it blocks moving sessions
to `cached_db`, where each save is also a database write.

The reload-cooldown stamps (`_reload_key`, `_stale_key`) stay in the session on
purpose: they are per reader rather than per tab, and written only when a page
is found out of date. Tests put a plain dict in `live_state`, so the existing
assertions read the same keys; `TestLiveStateInTheCache` covers the store and
checks that a poll leaves the session untouched.

### 2026-10-03 - correction: `LiveState` under a `DummyCache`

The entry above assumed a working cache. Development's settings use
`DummyCache`, which drops every write, so a test run with those settings failed
(`state.get("a")` was None) and a local server would have lost the carry and
the last total on every poll. `_live` now falls back to the session when the
default cache is a `DummyCache`, which is how it behaved before.
`TestLiveStateInTheCache` sets its own `LocMemCache`, so it passes under any
settings module.

## inhouse/liverefresh/views.py, templates/liverefresh/fragments.html, static/liverefresh/liverefresh.js - live log: floor rows (2026-10-08)

The live log's first row kind is a floor move. The engine half is in
`engine/docs/logbook.md`; the decisions are in `live/LIVELOG-ANALYSIS.md`.
The shell and the stylesheet are in the frontend repo.

**Where the shell lives.** `_swap_entry.html` holds the `<details id="id-livelog">`,
because it is per-reader. The cached `address_dynamic.html` must not carry it.
`liverefresh.js` moves it beside `#charts` when a watch starts, inside a
`charts-row` grid (two columns from 1024px, stacked below), and hides it when the
watch hands back. Moving a DOM node keeps its listeners, so `dynamic.js`'s bindings
on the charts survive.

**Why a row is text, not a copy of a holding's row.** The plan's stage-2 problem
was that an inserted asset row needs context the poll does not have. A log row
carries its own name and figures from the engine, so the fragment needs nothing
from the page it lands on.

**Catch-up.** `_caught_up` concatenates `events` from every missed payload, the
same way it merges `values`. A tab that has already applied the latest payload
gets `events: []`, so a repeated poll does not repeat a row. An event-only
response is not a 204, because a floor can change what a holding is worth
without moving the account's total.

**Dynamic only.** `fragments.html` renders floor rows when the layout is not
`classic`, and the shell has nothing to attach to there.

**Not built.** The unread count on the summary, the 200-row cap, and the
sessionStorage restore. None is needed for floor rows, since they never trigger
a reload; they come with the kinds that do.

**Test status.** `widgets/inhouse/liverefresh/tests` passes, 221 tests with 4
skipped, including the new catch-up and rendering cases in `test_views.py`. The
Jest suite for `liverefresh.js` was not run: `website/` has no `package-lock.json`
and no `node_modules`, so `npm ci` cannot run here. `liverefresh.js` passes
`node --check`. The stylesheet was rebuilt from `input.css` with
`build-tailwind.sh`.

## inhouse/liverefresh/static/liverefresh/liverefresh.js, templates/snippets/dynamic/livelog.html - live log: two corrections (2026-10-08)

**The log showed whenever a watch was possible, not whenever one was running.**
`start()` ran once at load and revealed the log. It runs whenever the reader's
profile has live refresh on, so a reader with the Auto-refresh checkbox off saw
an empty log, and one who turned the checkbox on after load saw nothing until a
reload. `syncLog()` now follows the checkbox on every tick, so both cases are
right without a reload. Found by the browser test
`test_the_live_log_is_folded_and_hidden_until_the_reader_watches`, which asserts
the log is hidden before the checkbox is ticked. Jest covers the same two cases.

**A row on its own arrives without its `li`.** The first row partial put
`hx-swap-oob="afterbegin:#id-livelog-list"` on the `<li>`. The vendored htmx is
4.0.0 (the site moved to it on 2026-09-21, see `live/HTMX4.md`), and for any
strategy other than `outer…` it strips the out-of-band element and keeps only
its children. The rows arrived as bare `<span>`s in the list. The project's own
pattern in `historic/templates/historic/assets.html` is the fix: a wrapper that
carries the target's id and `hx-swap-oob="beforeend"`, with the rows inside. The
log uses `<ol id="id-livelog-list" hx-swap-oob="afterbegin"><li>…` and the
integration and unit assertions were updated to match. This was not caught by
any test until the browser suite ran against the real htmx.

## inhouse/liverefresh - live log: positions opened and closed (2026-10-08)

Rows for `position_open` and `position_close` events, rendered by
`livelogposition` in `snippets/dynamic/livelog.html`. Same wrapper pattern as the
floor row, for the reason logged above (htmx 4 strips the wrapper of an
out-of-band element). A close carries no figure: the position is gone, and the
row says which one went.

Tests: unit (rendering, classic exclusion), real-Redis integration (open
delivered; close delivered to a tab that missed its block, named from the
baseline), and one browser test in which an opened position arrives as a single
row with the position still in place.

## inhouse/liverefresh/views.py - live log: restored on load (2026-10-08)

**Why the log is restored from the backlog, not from `sessionStorage`.** The
poll answers a holdings change with `HX-Refresh` and no body, so the events
cannot be written anywhere before the reload. Writing them from an `HX-Trigger`
header would depend on htmx 4 running that before the reload, and nothing here
establishes that order. The engine already keeps the last twenty payloads per
page, each carrying its events, so the shell reads those back
(`recent_log_events`). Roughly a minute of rows, with no browser storage and no
ordering to rely on. A page that loads with a quiet backlog shows an empty log,
as before.

**Bug caught by the integration suite, not by the unit tests.** The first version
keyed the backlog by the bundle hash, which exists for several addresses only.
The pass publishes a single address under its own name, so the lookup found
nothing in production while every mocked test passed. It now uses
`force_bundle=False`, as the poll does. The integration test
`test_liverefresh_integration_a_reload_restores_the_recent_rows` puts the backlog
in real Redis and reads the swap entry back.

**One row partial for both paths.** `snippets/dynamic/livelog.html#livelogevent`
renders every kind, both when a row arrives live (inside the wrapper in
`fragments.html`) and when the shell is rendered on load, so the two cannot
drift.

**Tests.** Unit: newest-first order, skipped corrupt entries, Redis unavailable,
a value that is no address, bought and sold rows. Integration: the restore above.
Browser: an asset bought reloads the page and its row is still there afterwards.

## inhouse/liverefresh - live log: NFTs bought and sold (2026-10-08)

Rows for `nft_in` and `nft_out`, in the same shared partial as the other kinds.
An NFT purchase reloads the page like an asset, so it is restored on load from
the backlog too. Tests: unit rendering, integration restore, and one browser test
mirroring the asset-bought test.

## inhouse/liverefresh - live log: the ALGO price row (2026-10-09)

A `price` event renders as "ALGO price X to Y USD" with the signed move, and
red when it falls, in the shared partial. It arrives live, and it is restored
on load from the backlog like the other kinds. Tests: unit (rise, fall),
real-Redis integration (live and restored), and one browser test that the row
lands without a reload.

## inhouse/liverefresh - live log on the classic layout, and the dynamic alignment fix (2026-10-09)

**Alignment.** On the wide grid the charts panel carried its own 1rem top
margin, while the log's wide rule removed its margin, so the log's summary sat
16px higher than the charts' (the screenshot in `live/`). The row now supplies
the spacing and neither panel sets a top margin on that grid. The regression
test measures both summaries and fails at a 16px offset; it was run against the
old rule to confirm that.

**Classic.** The log is a card in a `livelog-section` directly after `#id-cons`,
the consolidated box, right aligned. It is a sibling of that box, not a child:
inside the details it would be hidden whenever the box is folded. `liverefresh.js`
places it there when a watch starts, and the fragments render its rows on both
layouts now. The log's CSS is no longer scoped to `.dynamic-page`.

**Tests.** Jest: the placement, and that the log is not moved twice. Browser: the
inherited log tests run on the classic layout too (floor, price, folded), and the
position test is skipped there because classic reloads for a new position rather
than regrouping it. A new classic test checks the section sits below the box and
its right edge lines up with the box.

## inhouse/liverefresh - live log: unread count, row cap, and the gap line (2026-10-09)

**Unread count.** A `MutationObserver` on the list counts rows added while the
log is closed, and the summary shows "N new". Opening the log clears it. It is
attached when the watch starts, after the rows restored on load are in the list,
so restored rows are not counted as new.

**Row cap.** The list keeps 200 rows; the observer drops the oldest beyond that.

**Gap line.** `_caught_up` reports the updates the backlog could no longer give:
`seq - since - 1` minus what was found. The fragments render "N updates not
received" once. A gap is news, so a response carrying one is not a 204.
Nothing is invented for the missing updates; the line only counts them.

**Tests.** Jest: counting, reset on open, restored rows not counted, the cap.
Unit: the gap count, and the line's wording (singular and plural). Integration:
a real backlog gap is reported. Browser: a row arriving while the log is folded
shows "1 new", and opening the log clears it, on both layouts.

## inhouse/alerts/tests/conftest.py - alert tests stay off the engine's Redis (2026-10-09)

Saving an alert rule publishes its page to `lvr`, the set the engine's live pass
fetches every block. The alert view tests saved rules against placeholder
addresses, so each test run wrote placeholders into the engine's watch set, and
they failed on every block. The conftest patches the population module's Redis
client for the unit suite. The integration suite still uses the real set, on
purpose. Verified: after the alert, asastats, folks, dustsweep and widgethost
test packages ran, the engine's `lvr` held no placeholder.

## config/settings/automated_tests.py - the suite uses Redis database 15 (2026-10-09)

Unit and functional tests wrote bundle mappings to database 0, the database the
engine's live pass reads. `create_bundle` stores a bundle's addresses on every
call, so a test that used placeholder addresses left them there for the engine
to fetch. All the integration suites already used database 15; the automated
settings now do too. Verified: after the widget, core and api suites ran, database
0 held no placeholder.

Nine tests in `core/tests` failed only in one combined invocation that passed
the widget config file; they pass with the project's own configuration, alone and
in the same run as the integration suite.

## inhouse/liverefresh/static/liverefresh/liverefresh.js - session storage and deduplication, 2026-10-09

### Session storage persistence

The live log is persisted across F5 (user refresh) using sessionStorage, keyed
by `pollUrl` (stable per address/bundle). Changing the key to `holdings`
(fingerprint) was broken: holdings change on reload and F5 is what reloads it,
so saved rows were under the old key and not restored.

Rows are saved as `{html, className, key}` to preserve gap styling (`livelog-gap`)
and the deduplication key for the next load.

### Keyed deduplication

F5 creates duplicates because rows arrive from three sources: server-rendered
backlog (from `recent_log_events`), saved rows from sessionStorage, and the
first poll's payload (no `since` query). Each copy has the same key. The template
renders each row with `data-key="{{ event.round }}|{{ event.kind }}|{{ event.asset }}|{{ event.name }}"`.

On restore, a set of existing server keys is built, and saved rows matching a key
are skipped. The observer checks for duplicate keys before counting new rows toward
the unread badge. Gap rows (no key) are never deduplicated.

### `logRestored` flag

`restoreLog()` runs only once per page load (before `watchLog` attaches the observer),
not every 3 seconds on each poll tick. Without the flag, the same saved rows would be
prepended repeatedly, climbing the unread badge and filling the 200-row cap with
duplicates by the first poll interval.

**Correction, 2026-10-09.** The deduplication described above did not work.
The observer skipped *counting* a row whose key was already on the page but
left the row in the list. On F5 the newest payload's rows appeared twice: once
restored at the bottom of the list, and once prepended by the first poll. The
duplicate was then saved. The key (`round|kind|asset|name`) also merged
distinct events: two positions with the same name opened in one round, or two
same-named collections whose floors moved in one round (floor events carry
`collection`, not `asset`). Both were reproduced in jest. The paragraph about
the `holdings` key means a switch *to* `holdings` was tried and broke. It does
not mean the original key was `holdings`.

## inhouse/liverefresh - the log cursor, ids and the event-kind filter, 2026-10-09

**The newest payload was usually lost on load.** `recent_log_events` left the
newest backlog payload out, expecting the first poll to deliver it. The engine
publishes every watched page on every block (about 2.8 s), and the first poll
fires on the first 3 s interval tick, sending no `since`. By then a newer
payload had usually replaced it, and `_caught_up` with no `since` does not
catch up. Its rows were dropped, including the "Bought X" row of the payload
that ordered a holdings reload, depending on how long the reload took.

Now:

- `recent_log_events` returns `(events, seq)` and includes the newest payload.
  The shell carries that `seq` as `data-log-seq`.
- Until the tab has a `since`, `liverefresh.js` sends `logsince=<data-log-seq>`.
  `_logged_after` keeps the first poll's figures exactly as before (the newest
  payload whole), and replaces only its events with those of payloads after
  `logsince`. A `logsince` ahead of `seq` means the engine restarted its
  sequence, and gets the latest events. The cursor is separate from `since` on
  purpose: the page HTML can be older than the backlog, and treating `logsince`
  as `since` would also fold value diffs into a page that needs the newest
  figures whole.
- Every event gets an `id`, `<seq>.<index in its payload>`, in `_events_of`. The
  same payload gives the same ids whether it is rendered on load or polled, and
  no two events share one. The row's `data-key` is that id. Payloads without
  `seq` (an older engine) give rows with no key, which are never deduplicated.
- `restoreLog` merges the saved rows into the rendered list instead of
  appending them. Both lists are newest first. A saved row already on the page
  moves a cursor to it, and any other saved row goes in after the cursor (or
  above the first rendered row, before any match). Gap lines keep their place.
- The observer removes an arriving row whose key is already on the page, and
  does not count it. Keys are compared by scanning the rows, not by building a
  selector out of them.
- Rows saved before this change carry the old `round|kind|…` keys, which never
  match an id. A tab open across the deploy shows its old rows once more after
  its next reload. It is a one-off and was left alone.

**`online` and `offline` rows never arrived live.** `fragments.html` kept its own
list of kinds, which lacked both. `LOG_EVENT_KINDS` in the view had them, so
they appeared only after a reload. The kinds are now filtered once, in
`_events_of`, for both the poll and the restore, and the template draws
whatever it is given. Filtering there also means an undrawable event no longer
turns a 204 into an empty 200.

**Jest coverage of this file** is measured with an explicit
`--collectCoverageFrom`. The website's `package.json` collects only
`static/js/*.js`, so without it the report says 0%:

    cd frontend/website && npx jest widgets/inhouse/liverefresh --coverage \
      --collectCoverageFrom='widgets/inhouse/liverefresh/static/liverefresh/liverefresh.js'

## inhouse/liverefresh - the `transfer` row, 2026-10-09

`transfer` joins `LOG_EVENT_KINDS`. The engine sends one per asset a page's own
accounts moved in a block (see the engine logbook, `utils/transmitters.py -
transfer rows from the block's transactions`). The row reads "Received 0.20
Coin" or "Sent 2.5000 ALGO". The amount uses `amount_repr`, so it shows the
asset's own decimal places capped at four, as everywhere else on the page. The
ALGO worth sits on the right. The second line shows the member's address
(first and last five characters) on a bundle, and the USD figure when there is
one. An asset with no name reads "an asset" and shows no amount, because
without its decimals the base units would be wrong by orders of magnitude.

## inhouse/liverefresh - currency, row times and the CSV copy, 2026-10-10

**The log follows the page's currency.** Both layouts keep the reader's
ALGO/USD choice in `localStorage` under `cur` (`toolbar.js` names it
`SHARED.ccy`). `liverefresh.js` copies it to the shell as `data-cur`, on every
tick, after any click (the page's control has written it by then), and on the
`storage` event from other tabs. CSS hides the other currency: the
`livelog-algo` / `livelog-usd` figure twins, and the asset price rows whose
`data-basis` is the other one. A separate setting just for the log was
considered and rejected (2026-10-10). It would disagree with the page, and a
switch would need a reload.

- The unread count counts only rows of the reader's currency. The other
  currency's rows are kept, but they are not news to this reader.
- The 200-row cap is per currency view (`trimLog`). A row with no basis is in
  both views, and stays while either view has room. Without this, a day of
  USD asset rows would push ALGO rows out of the log for a reader who never
  sees USD.

**Times.** Each row's first cell is `<time data-ts>`, and the browser writes
it with `Intl.DateTimeFormat(undefined, {hour, minute})`. That uses the
browser's own locale, so it is 12- or 24-hour as the reader prefers. A row
that arrives live without `ts` (a gap line, an older engine) is stamped with
its arrival. A row rendered on load without one is left blank, because its
time is not known.

**CSV copy.** The clipboard button in the summary (`#id-livelog-copy`)
copies what the reader sees: a `Time;Event;Value;Details` header, then one
line per row of their currency, newest first. The time is the local
`YYYY-MM-DD HH:MM`, date included, because a pasted log outlives the page it
came from. A field holding `;` or `"` is quoted, with quotes doubled, and
whitespace is flattened onto one line. The click must not open or close the
log, so it calls `preventDefault`. The button uses its own class, not
`.copy`: `site.js` binds `.copy` to copy the previous element's text.

## inhouse/liverefresh - `exchange` and `liquidity` rows, 2026-10-10

Two kinds join `LOG_EVENT_KINDS`: `exchange` (several legs in one
transaction group) and `liquidity` (LP added or removed). See the engine
logbook, `utils/transmitters.py - one row per transaction group`. The view
needed nothing else. The rows are rendered by `livelog.html`.

## inhouse/alerts/templates/alerts/_panel.html - the form first, the rules below (2026-10-10)

- The panel showed the rules first, then the count, then the form. With a
  handful of rules, the form and its Add button were below the visible part of
  the modal, and a reader had to scroll for the one thing they opened it to do.
  The order is now: any error, the form (or "That is all N of your alerts"),
  the count and page lines, then the list. A long list is what scrolls, and
  only when the reader wants to read it.
- The count stays directly under the form: at the limit it carries the reason
  the form is gone.
- Edit still swaps the whole panel by `outerHTML`, and the new panel starts
  scrolled to the top, so a rule chosen from far down the list opens in the
  form at the top.
- The browser test `test_a_long_list_leaves_the_form_in_view` (frontend
  `functional_tests/test_alerts_page.py`) goes through the address page because
  the modal's own URL renders without the site stylesheet, so its panel never
  scrolls. With 30 rules, the old order put Add 1,037 px below the visible panel.

## inhouse/alerts/static/alerts/alerts.js - `checkBrowser`; modal.html's button label (2026-10-10)

- **Reported:** Firefox was subscribed, and Chromium and Vivaldi, signed in as
  the same reader and never subscribed, also said "This browser is on". The
  label was rendered from `subscribed_browsers`, which counts the *account's*
  subscriptions; the server cannot tell which browser is asking. Alerts were
  always per browser, and only Firefox would have received them.
- The server now always renders "Notify this browser". It adds an account-wide
  line, "Alerts go to N browser(s) on your account.", which is the fact it does
  know. `checkBrowser` runs when the modal opens. With permission granted, it
  asks the worker's registration for `pushManager.getSubscription()`. Only a
  subscription held by *this* browser turns the button to "on".
- **It re-sends that subscription** to `alerts_subscribe`, which updates or
  creates by endpoint, so this is idempotent. This restores a row the server
  deleted, for example after a push service answered 410 or the account was
  re-homed on a shared machine. Without it, the browser would say "on" while
  the server sent it nothing. If the re-send is refused, the button stays
  "Notify this browser", so pressing it retries.
- Not asked without permission: with `Notification.permission` other than
  `granted` there is nothing to check, and asking would prompt.

## inhouse/alerts/static/alerts/alerts.js - `activated` before `subscribe()` (2026-10-10)

- **Reported:** in Chromium/Vivaldi, pressing "Notify this browser" failed with
  "Failed to execute 'subscribe' on 'PushManager': Subscription failed - no
  active Service Worker". `register()` resolves as soon as the worker is
  registered, and on a first visit it is still installing. Firefox let
  `subscribe()` through anyway; Chromium-based browsers refuse it.
- `activated(registration)` resolves at once when there is an active worker.
  Otherwise it waits for the installing or waiting worker's `statechange` to
  `activated`, and rejects on `redundant`. Not `navigator.serviceWorker.ready`:
  that only resolves for a registration whose scope controls the page. Our
  worker is at the root today (`core/urls.py`), but the wait should not depend
  on where it is served.

## inhouse/liverefresh/static/liverefresh/liverefresh.js - `showLog` puts the log above the charts (2026-10-11)

The log is now the row's first child and the charts the second, so it sits
above them. The two-column layout for wide screens has been removed from the
frontend's `input.css` (frontend logbook, same date).

## inhouse/liverefresh/views.py - `_adopting`: a page without a fingerprint is handed one (2026-10-11)

When the engine is not publishing a page, the frontend now renders it with
an empty `data-holdings` (frontend logbook, `utils/cache.py`, same date). A
poll without `holdings` is never reloaded, so such a page needs a baseline.
Every poll that arrives without one, and finds a published fingerprint, gets
`liverefresh:holdings` with it. That covers the 204 path and the body path.
`liverefresh.js` adopts it through `adopt`, which `regrouped` now uses too,
and the page then compares like any other.

### Correction, same day: below the charts

`showLog` appends the charts first and the log second, so the log sits below
the charts. "Above" came from a typo in the request (frontend logbook, same
date). The classic placement is unchanged.

## inhouse/historic/widget.toml

### The Cluster band: 10 → 20 addresses (2026-10-13)

Raised to match liverefresh's Cluster band and the planned profit and loss
widget, which will share historic's fetch-and-classify pass (see
`p-l/PLAN.md` in the workspace, §2.1 and §8). With one processing pass behind
both widgets, a bundle allowed in one and refused by the other would make no
sense to a reader. Decided by the account holder.

The band is only half the gate: the engine also enforces the deployment
credential's `limits.historic.max_addresses`, so that limit must be raised to
20 *before* this ships. Otherwise bundles of 11-20 addresses pass this band and
are refused by the engine with a 403.

## inhouse/pnl/

### Module (2026-10-13)

Profit and loss per bundle; the plan is the workspace's `p-l/PLAN.md`. The
engine half is `engine/pnl/`. Processing is historic's own pipeline:
`pnl:process` starts it and `pnl:events` reads its event records. So progress
reuses `historic.structs.UpdateStatus` and `historic.consumers._restore_event_phase_keys`
instead of a second copy.

**Polling, not a websocket.** The page shows one of three states (progress, a
process button, or the table) and changes state a handful of times per run.
`_progress.html` re-requests `pnl_status` every three seconds until the events
say finished. The table itself never needs pushing, so a channel and a
consumer would be machinery for nothing.

**Fragment URLs use the page's own URL value** (`path` in the context), not the
bundle hash. For a single address the hash resolves back to addresses only
through `check_bundle_addresses`, a cache that can be empty.

### widget.toml — bands and the total cap (2026-10-13)

The bands are 1 / 1 / 5 / 20 addresses: any authenticated reader, then
Asastatser, Professional and Cluster. The manifest gate checks one bundle;
`views.addresses_in_use` adds up the reader's `PnlBundle` rows, so the band is
also the total across all of a reader's P&L bundles. Liverefresh cannot
enforce that, because a watched page leaves no record; a processed P&L bundle
does.

Below Asastatser, Intro included, the one address must be linked to the reader
(`walletauth.gating.is_linked_to_user`), as liverefresh's free allowance
requires. Full-history processing is the engine's most expensive job, and a
free account costs nothing to create.

`PnlRemoveView` frees a bundle's addresses for the reader. It resets the
engine's P&L state only when no other reader keeps the bundle; historic's
ledger is never touched.

### Price alerts from the average cost (2026-10-13)

`PnlAlertView` creates an ordinary `asa_price` rule through the alerts
widget's own `AlertRuleForm`, so tier, rule count and validation are that
widget's, enforced in its one place. The engine's price task answers it per
asset, so a free reader's rule costs nothing extra.

The threshold arrives from the page rather than being recomputed from the
engine. That is safe because the alerts modal lets a reader type any threshold
anyway, and it saves a full evaluate per click. The presets in
`display.alert_presets` are per whole unit, as `Carrier.unit_price` is.

Known limit: the threshold is fixed when the rule is created; a later purchase
moves the average cost but not the rule.

### No CSS in the widget (2026-10-13)

The widget shipped `static/pnl/style.css` and used daisyUI classes (`btn`,
`badge`, `table`, `link`, `sr-only`) in its templates. Both broke the rule the
host's `static/css/input.css` states: widget templates are framework-free and
emit only semantic hooks, and the host styles those hooks. The templates now
name only `pnl-*` classes, the stylesheet and the manifest's `static` asset
are gone, and the styling lives in the frontend's `input.css`.
`tests/test_templates.py` fails on any class that is not a `pnl` hook, and on
a `static/` directory reappearing.

### From the first real page (2026-10-14)

Clicking an asset swapped its events in below a long table with no visible
response; the link now swaps with `show:top`, so the section scrolls into view,
and the section links back to the table. Cells carry `data-label`, which the
host's narrow-screen styles turn into labelled card lines. Values that round to
zero print as a plain `$0.00` / `0.0%` with no tone (`display.HALF_CENT`,
`HALF_PERMILLE`), instead of a red "-$0.00".

## inhouse/pnl — Spot/MVE valuation switch and the illiquid badge (2026-10-14)

Professional and up get a third switch, `valuation=spot|mve`, carried in every
switch link and in `query`, and passed to `pnl:evaluate`. A lower tier asking
for `mve` silently gets spot, like currency and period. Rows the engine flags
`illiquid` (MVE below 80% of spot) get a muted badge on every tier, because the
flag is a warning, not an analytics feature. The 80% in the template text must
follow the engine's `PNL_ILLIQUID_RATIO`.

## inhouse/pnl — correction: illiquid badge only in MVE mode; retry on engine failure (2026-10-14)

The engine flags `illiquid` only when MVE is requested (see the engine logbook,
same date), so the badge appears for Professional and up in MVE mode, not on
every tier. An engine error or timeout used to raise `BackendError` out of
`PnlStatusView`, and the 500 left `#id-pnl-body` on "Loading…". It now renders
`_unavailable.html` with a Retry button.

## inhouse/pnl — "valuing" state (2026-10-14)

The engine computes MVE in a background task and answers `valuing` until it is
saved; `_valuing.html` polls every 5 s like `_pricing.html`, keeping `query`
(and so `valuation=mve`).

## inhouse/pnl — cumulative P&L chart (2026-10-14)

Professional and up (`features["chart"]`). The table fragment holds
`#id-pnl-chart`, which loads `pnl_chart`. That view calls the engine's
`chart/` under the `pnl:evaluate` scope and renders `_chart.html`, or
`_chart_wait.html` polling every 5 s while the engine draws it, or a plain
note if the engine fails (no poll, so a broken engine is not hammered).
The chart is an inline SVG laid out in `display.chart`, with no JavaScript, so
the template stays framework-free. Hover titles come from `<title>` on
invisible points. The chart is all-time whatever period is selected, and in
the selected currency.

## inhouse/pnl — fees and divergence under "vs holding" (2026-10-14)

Cluster tier. When the engine returns `fees` for an LP row (ALGO constant-product
pools only, see the engine logbook), the vs-holding cell adds a small line
"fees +x · divergence −y" (`pnl-cell-note`) rather than two more columns, to
keep the table's width.

## inhouse/pnl — farm yield note (2026-10-14)

Cluster (`lp_analytics`). An asset that was staked in farms or staking dApps
shows "farm yield $x" under its Income cell: the rewards those dApps paid,
already counted as income of the tokens paid, so the note attributes them and
adds nothing to totals.

## inhouse/pnl — quieter notes and the drill-down's "no price" (2026-10-14)

Farm yield and the fees/divergence line are hidden when they would read $0.00.
Farm yield stays visible if some rewards had no price, and says how many. Its
tooltip names the tokens it was paid in, from the other rows' labels, so the
reward events can be found in those assets' drill-downs. The drill-down's
"no price" badge follows the engine's per-event `unpriced` flag.

## inhouse/liverefresh/views.py — the band in the reader's fiat (2026-10-15)

The fragments re-render the address page's own band partials (`classicband`,
`classictip`, `bandtotal`, `bandusd`). Since fiat F3 (`p-l/FIAT-PLAN.md`) those
print the USD figures in the reader's fiat through `{% fiat_figure %}`, so the
fragment context carries `fiat` from `utils.fiat.fiat_for_user`, the helper the
address page puts in its cache key. Without it the partials fall back to USD and
still render. An EUR reader would then see the band switch from EUR to USD at
the first block.

## inhouse/historic/static/historic/historic.js, consumers.py, templates — fiat per point (2026-10-15)

Fiat F4 (`p-l/FIAT-PLAN.md`). The charts used to divide every point by the
shown snapshot's ALGO/USD price. The engine now sends `charts_data.fiat`, with
fiat per ALGO for each bar (by index) and for each candle timestamp (engine
logbook, `historic/fiat.py`). `chartsInCurrency` converts each point with its
own entry, and each candle's o/h/l/c with the entry for its `ot`/`ht`/`lt`/`ct`.
Where an entry is missing it falls back to the old single price at today's rate.
A payload cached before this deploy has no `fiat` block and draws as before.
With no rate at all a point becomes null, a gap, rather than an ALGO figure
under a fiat label.

The snapshot (`assets.html`) converts at **its own date's** rate.
`_snapshot_fiat` takes the reader's fiat with the rate from the engine's
`fiat_rates` for that timestamp. It falls back to USD when the date has none.
The rate rides on the `.pricetip` as `data-snapshot-rate`, not as `data-fiat`,
so the website's `fiat.js`, which reads the first `[data-fiat]`, keeps the
page-level span from `index.html`.

`hcur` keeps "ALGO" or a fiat code; anything but "ALGO" is the fiat side.
`fiat()` falls back to a USD stand-in on a host without the website's `fiat.js`,
so the widget still works on such a host. The Jest helpers load the real
`fiat.js` from the website tree.

## inhouse/pnl/tiers.py, views.py, display.py — P&L in the reader's fiat (2026-10-15)

Fiat F5 (`p-l/FIAT-PLAN.md`). `features_for(permission, fiat)` puts the
reader's fiat where "usd" was. Below Asastatser it is the one currency, as the
user decided on 2026-10-14, and from Asastatser up it is paired with ALGO.
`PnlView.fiat()` comes from `utils.fiat.fiat_for_user`, so a reader whose fiat
has no published rate gets "usd", as everywhere else on the site.
`currency()` falls back to the first allowed currency, the fiat, so an EUR
reader asking for `?currency=usd` gets EUR (decision Q2: no USD for them).
Money is written with the fiat's symbol (`utils.fiat.FIAT_SYMBOLS`) or, for a
code without one, as a suffix like ALGO's. P&L-derived alerts pass the
currency as `threshold_unit`, which the alerts form accepts since F8; the two
ship together.

## inhouse/alerts/forms.py, evaluate.py, views.py, alerts.js — alerts in the reader's fiat (2026-10-15)

Fiat F8. `UNIT_CHOICES` is ALGO plus every `settings.FIAT_CURRENCIES` code in
lower case. `threshold_unit` (`max_length=4`) already fits "eur", so no
migration. The panel offers ALGO and the reader's fiat. An edited rule's own
unit stays on offer, so a USD rule kept by a reader who later chose EUR is not
silently rewritten.

`in_rule_currency` divides by ALGO per USD as before. For a unit other than USD
it then multiplies by the latest ECB rate (`utils.fiat.latest_rates`, the
engine's `fxrt` key read at most every five minutes). Without that rate the
rule reads nothing and logs it: the same refusal as a USD rule without an ALGO
rate, rather than comparing a EUR threshold with a USD figure.
`describe` names the rule's own unit, so notifications say "EUR".

The modal's "Now …" hint takes `data-usd-rate` (fiat per USD) and
`data-usd-symbol` from the panel. A panel cached before this deploy has neither
and shows USD, as it did.

## inhouse/liverefresh/static/liverefresh/liverefresh.js — any stored fiat is the fiat side (2026-10-15)

Fiat F6. The address page now stores the reader's fiat code in `cur` ("EUR",
not only "USD"). `currency()` reads anything but "ALGO" as the fiat side and
still answers "USD", the value the log's CSS and the `data-basis` rows bind to.
No dependency on the website's `fiat.js`.

## inhouse/swapcore/static/swap/swap.js — swap value in the reader's fiat (2026-10-15)

Fiat F7. `usdcHelper` shows the router's USD value of each leg in the host
page's fiat (`Fiat.fromUsd`, symbol or code suffix). On a host without
`fiat.js` it shows "$" as before. hogswap reuses swapcore's panel and has no
figure of its own.

## inhouse/historic/tests/javascript, inhouse/swapcore/tests/javascript — a fiat stub, not the host's file (2026-10-15)

Correction to the 2026-10-15 entries on `historic.js` and `swap.js` above, which
said the Jest helpers load the website's `fiat.js`. They did, through
`../../../../../static/js/fiat.js`. That path exists only inside the frontend
checkout. This repository's own CI checks out the widgets alone, so the require
failed: the swapcore EUR tests errored and `usdcHelper`'s `Fiat` branch
(swap.js 123–125) went uncovered. The widgets' tests had never run alone.

Downloading `fiat.js` from the frontend repository in the workflow was
rejected, and so was shipping a copy. Either would make these tests depend on
another repository's current file, or on a copy that drifts from it. What a
widget relies on is the API (`code`, `rate`, `fromUsd`, `symbol`, `isFiatSide`),
not how the host reads its page. So each suite's `test_helpers.js` defines
`fiatStub(code, rate, symbol)` and the tests set `global.Fiat` from it. The real
file is tested by the frontend's `javascript_tests/fiat.test.js`. Checked by
running historic, swapcore, alerts and liverefresh from copies outside the
frontend tree: all pass at 100%.

## inhouse/pnl/views.py — "Start from scratch" (`PnlResetView`) (2026-10-15)

P&L had no way out of a stuck run. A task that crashes mid-bundle (the LP token
with no pricer ledger, engine 7e46f7e) leaves `events.json` short of
`finished`, so `PnlStatusView` renders progress forever and never offers
Process again. Historic has its Reset for this; P&L now has the same.

The button sits in `_progress.html` (the stuck case) and under the table (to
rerun after a fix). It posts to `pnl_reset`, which calls the engine's
`pnl:reset` with `?scratch=1` and renders `_process.html`. Scratch deletes the
shared historic data as well as the P&L files, so the historic widget for the
same bundle starts over too. That is intended: both read the same ledger.
`PnlRemoveView` still calls `pnl:reset` without the flag and keeps historic's
data. No new engine scope was needed. As with historic's Reset, a task still
running when the reset lands can write some files again; the button is meant
for a run that has stopped.

## inhouse/pnl/views.py — "evaluating", and period starts on the hour (2026-10-16)

The engine now computes the P&L table in a background task and answers
`{"type": "evaluating"}` until the first result is saved (engine
`docs/logbook.md`, `pnl/evaluation.py`, 2026-10-16). For bundle `CE63DD…`,
`bundle_pnl` alone took 67.6 s, more than twice `ASASTATS_API_TIMEOUT`, so
every status poll ended in `_unavailable.html` and Retry could not help.
`PnlStatusView` renders `_evaluating.html` for that answer, which polls every
5 s like `_pricing.html`.

`period_start` now rounds "now" down to the hour for the 7- and 30-day periods.
The engine saves one result per currency, valuation and period bounds, and a
start that moved every second would never be found again. An hour's shift in
a 7- or 30-day window is negligible. YTD and all-time were already stable.

## inhouse/pnl/views.py — "processing" from the engine (2026-10-16)

The engine answers `{"type": "processing"}` while a bundle's run has been
queued but has not finished (engine `docs/logbook.md`, 2026-10-16). Before
that, a scratch reset followed by Process got stuck on "Pricing every
transaction". `PnlStatusView` renders `_progress.html` with empty bars and
keeps polling, the chart keeps its wait fragment, and the drill-down returns
404 as it does while pricing.

## inhouse/pnl/export.py, inhouse/pnl/views.py — P&L CSV export (`PnlExportView`) (2026-10-16)

Cluster readers get "Download CSV" under the table (`features["export"]`,
404 below Cluster, as `PLAN.md` §4 lists it). The view asks the engine's
`pnl:evaluate` with exactly the page's payload (`evaluate_payload`, shared with
`PnlStatusView`), so it reads the evaluation the engine has already saved for
that currency, valuation and period. No engine change and no new scope. If the
engine has no result yet (`evaluating`, `pricing`, …) or fails, the reader goes
back to the table's tab with a message instead of getting an error page; the
link only shows once the table has rendered, so this is a race, not the
normal path.

What the file holds, and why:
- One row per asset in the table's order, then a "Total" row. The period card
  is not in it: the per-asset table is all-time whatever the period, and the
  period figures are one bundle-level line that does not fit the columns. The
  filename names bundle, currency, valuation and date.
- Plain numbers in whole units with a decimal point, no symbols or thousands
  separators. Money keeps six decimals (the engine's micro-units, exactly), so
  the money columns add up to the Total row; on `4NN3HH…` (267 assets, real
  data) every money column matched to 0.000006 in USD and ALGO. Prices keep
  twelve, since many tokens trade far below a cent. Unknown figures are empty
  cells, as are NaN and infinity, which `Decimal.quantize` would raise on.
- The Total row's "Cost basis" is the summary card's, which leaves out holdings
  without a current price (so value - cost = unrealized). It is therefore less
  than the column's sum by `unvalued_cost` (182 USD on `4NN3HH…`). Kept so the
  CSV and the page agree.
- LP columns (vs holding, LP fees, divergence, farm yield) are always present:
  only Cluster exports, and Cluster has LP analytics.
- A UTF-8 BOM, so Excel reads asset names in UTF-8, and CRLF line ends.
- Asset names and units are anyone's to choose, so a text cell starting with
  `= + - @`, a tab or a CR gets a leading `'` (CSV formula injection). Numeric
  cells are not touched: negative numbers start with `-` legitimately.

The separator is a reader setting (`PnlSettings.csv_separator`: comma,
semicolon, tab). The decimal point stays a point whatever the separator; a
decimal comma with semicolons was not asked for and is easy to add.

## inhouse/pnl/models.py — `PnlSettings` (2026-10-16)

One row per reader (`OneToOneField`), created on the first save; until then the
views use an unsaved default (`reader_settings`). It is per reader, not per
bundle: a separator is a property of the reader's spreadsheet. Migration
`widgets/0007_pnlsettings`. The PDF report's page format (`PLAN.md` §17) is
meant to become its second field.

## inhouse/pnl/templates/pnl/index.html — the Settings tab (2026-10-16)

The handoff's decision: once a second setting existed, "Start from scratch"
moves into a P&L Settings tab. The tabs are links (`?tab=settings`) like the
currency and period switches, so the widget still needs no script of its own;
the Settings tab renders without `#id-pnl-body`, so nothing polls behind it.
It holds the CSV separator (Cluster only) and "Start from scratch" (everyone).

The button under the table moved there. The one in `_progress.html` stays: it
is the way out of a stuck run, and the reader is looking at the progress when
they need it. A reset from the Settings tab posts with `tab=settings`, and
`PnlResetView` answers with `HX-Redirect` to the table's tab instead of
rendering `_process.html`, whose target is not on the Settings page.

## inhouse/pnl/templates/pnl/_progress.html — Start from scratch only in Settings (2026-10-17)

Correction to the 2026-10-16 Settings tab entry, which kept a second "Start
from scratch" in `_progress.html` as the way out of a stuck run. The user wants
it in the Settings tab only; the tabs sit above the progress fragment, so a
stuck run is reset from there. `PnlResetView` still renders `_process.html`
when posted without `tab=settings`; nothing in the templates does that now.

## inhouse/pnl/templates/pnl/_pricing.html — a progress bar while pricing (2026-10-17)

The engine's "pricing" answer now carries `done` and `total` (assets priced so
far; engine `docs/logbook.md`, 2026-10-17). `PnlStatusView` passes them as
`pricing`, and `_pricing.html` draws "N of M assets priced" with a `<progress>`
bar, then "All M assets priced, finishing" while the fiat conversion that follows
the asset loop runs. Without them (the task has not reached the loop yet) the
fragment shows the old message alone. It polls every 3 s now, like
`_progress.html`, so the bar moves.

## inhouse/historic — what the 2026-10-16/17 engine work changes for this widget (2026-10-17)

Reviewed at the user's request after the P&L speed work. Unchanged for historic:
the ledger rows (`append_csv_row` writes the same bytes, checked with `cmp`), the
classifier's results (asc/box pre-check, airdrop index, lazy staked dApps: outputs
compared equal), the Folks escrow rows (searches cached, same events), and asset
values for assets whose pools give no data (now stamped, same files read).

Changed:
- Progress (engine `storage/utils.py`, 2026-10-17): intermediate FETCH, CHECK and
  PROCESS states reach `HistoricConsumer.historic_update` at most once a second
  per phase and address; INIT and the FETCHED/CHECKED/PROCESSED messages always
  do. `UpdateStatus.evaluate` keeps the highest value per phase and sets finished
  phases to 100, so bars only move less often; `events.json` (read by
  `_load_statuses` on a reload) lags by at most a second the same way. The unlock
  comes with `process_altogether`, which is never throttled. Pre-existing and
  unchanged: an address whose transaction count is an exact multiple of 1,000
  gets no PROCESSED message, so its Process bar ends below 100 until the charts
  replace the progress.
- STAMM LP positions (engine `pricer`, 2026-10-16/17): without pool data
  `_splitted_liquidity_tokens_data` skips an LP token's rows, so historic showed
  no value at all for STAMM liquidity. Once the STAMM pricer files are rebuilt
  per fee tier with the current code and the bundle is processed again, those
  positions are split into their two underlying assets: totals and charts rise
  from the deposit onwards, and the underlying assets appear in the breakdown.
- Fiat-paired asset prices (engine `pricer/process.py`, stale fiats, 2026-10-17):
  prices refreshed from now on use the fiat's current ALGO rate; stored prices
  are reused, so an asset priced across the old and new rate can show a small
  step at the boundary until the planned regeneration (`PLAN.md` §15).
- Speed: `ledger_data` 1,227 s -> 577.7 s measured on `CE63DD…` (then the third
  pass), fewer repeated pool refreshes in `pools_and_prices`.
- P&L's "Start from scratch" (now in its Settings tab) still resets historic's
  data for the bundle, as historic's own Reset does.
- Widget URLs with an invalid address or unknown bundle now go to the index with
  the error instead of a 500 (frontend `widgethost/enforcement.py`).

## inhouse/pnl/tiers.py, inhouse/pnl/widget.toml — tier changes (2026-10-17)

The user agreed to three changes from the tier review (`p-l/PLAN.md` §4):
- **Intro and above may use any address**, not only a linked one:
  `linked_only` is now "below Intro". The linked-address rule exists so free
  accounts cannot each have a whale wallet processed; it does not apply to a
  paying reader. Intro's address count is still 1 (the manifest's bands are
  unchanged).
- **LP analytics** (vs holding, fees vs divergence, farm yield) move from
  Cluster to **Professional**: Algorand DeFi is the widget's edge, and at the
  Cluster price almost no LP user would see it. Cluster keeps 20 addresses, the
  CSV export, the PDF (planned) and FIFO.
- The `illiquid` badge on every tier waits for the heavy-bundle timings: either
  MVE is valued for every bundle after pricing, or the badge stays MVE-only.

## inhouse/pnl/models.py, views.py, templates — FIFO cost basis setting (2026-10-17)

`PnlSettings.cost_method` ("average" default, "fifo"; migration
`widgets/0008_pnlsettings_cost_method`) is chosen in the Settings tab, Cluster
only (`features["cost_methods"]`). It is a saved setting rather than a switch
beside currency and period, because it is an accounting policy the reader sets
once. `cost_method()` reads it through `request.user.pnl_settings` (None for a
reader without saved settings) and falls back to average when the tier does not
allow the saved one, so a reader who drops below Cluster sees average cost
without editing anything. The method goes to the engine with every evaluate and
asset request and into the CSV file name; the table's footnote says which
method is in use. The settings form now has two sections, each shown only when
the tier has it, and the view saves whichever valid field arrives. Engine side:
engine logbook, `pnl/lots.py` (2026-10-17).

## inhouse/pnl/display.py — prices below a millionth (2026-10-17)

On the user's saved page (`CE63DD…`), 185 prices and 131 average costs read
`$0.000000` (PHEZZIES at about $0.0000000287 a unit, RECKT, CORVID…), and the
negative prices read `$-0.000000`. `unit_price` now shows enough decimals for
three significant digits below 0.000001 (at most 12, `PRICE_MAX_PLACES`), and
puts a minus before the symbol as `money` does. The engine no longer sends
negative prices (engine logbook, `pnl/process.py`, same date). The CSV export
already wrote 12 decimals.

## inhouse/pnl/display.py, templates/pnl/_table.html — issues view (R2) (2026-10-17)

R2 from `p-l/PLAN.md` §18, every tier (§20). Below the coverage sentence, a
closed `<details>` lists the assets behind it, in three groups: holdings
without a current price (amount: their cost, left out of value and
unrealized; LP tokens say "without a pool price"), sales beyond the known
history (amount: what they fetched, left out of realized; engine
`missing_proceeds`), and events without a price (count only). Largest first,
50 per group (`ISSUES_SHOWN`), then "And N more". Assets that never had a
market are left out, as they count for nothing. Built from the evaluate
response the table already has: no new request or engine endpoint. Names open
the drill-down where the tier has it. Group titles are `<strong>` inside the
`<h3>` because Tailwind's preflight strips heading styles; no CSS was added.
On the saved `CE63DD…` page this would list 2,343 unvalued holdings ($74.5k of
cost, largely NFTs until R1 and LP tokens of small non-ALGO pools), 8 assets
sold beyond history and the assets behind 1,494 unpriced events.

## inhouse/pnl/views.py, models.py, templates/pnl/_row*.html — collapsed and hidden rows (R4) (2026-10-18)

R4 from `p-l/PLAN.md` §18, as the user agreed on 2026-10-18 (every tier). The
user's saved `CE63DD…` page had 8,485 rows in 14 MB, most of them sold out or
never priced. The table now renders only held assets with a market; the rest
sit behind "Show N more: sold out or without a market", fetched on click from
`PnlRowsView` (`rows?group=collapsed`). The button swaps its own `<tbody>`
for `_rows.html`. htmx 4 parses responses inside a `<template>`, so `<tbody>`
and `<tr>` fragments come through. Rows render from `_row.html` in all three
places: the table, the extra rows and the unhide response.

Any row can be hidden (`PnlHideView`, `hide/<asset>`, a `PnlHiddenAsset` row per
reader, bundle and asset; migration `widgets/0009_pnlhiddenasset`). Hiding is
display only: hidden assets still count in every total, the issues view and the
CSV export, and the table says so. A hidden row is replaced in place by "X is
hidden … Undo". Hidden assets have their own "Show N hidden by you" group,
where "Show again" puts the row back as an ordinary row. Counts in the buttons
refresh on the next load. A separate model, not a field on `PnlBundle`,
because a reader may view a bundle they never processed, and a `PnlBundle` row
counts against their address allowance. `table_rows()` reads hidden assets
through `request.user.pnl_hidden_assets`, the related manager. The view tests'
fake user carries an empty queryset under that name. Clicking "Show more" on
a very large bundle still renders every collapsed row at once; paging it is
the next step if that turns out slow.

## inhouse/pnl/views.py, templates/pnl/_updating.html, _table.html — updating with the table in view (2026-10-18)

The table had no way to fetch new transactions, and every engine update showed
the progress screen for the whole run (8 minutes of processing plus, until
engine `772863d`, 13.6 of pricing on `CE63DD…`). Now:

- Above the summary: "Transactions processed <time> UTC" (the evaluation's
  `processed_at`) and an Update button. It posts to `pnl_process` with
  `update=1`, which processes as Process does but answers with the banner
  instead of the progress bars.
- `PnlStatusView` shows the table whenever the engine returns one, even while
  events say a run is going. The progress screen is only for a bundle with no
  saved table.
- `_updating.html` (`#id-pnl-updating`) polls `PnlUpdatingView` every 5 s
  and replaces itself. It reads queued, processing, pricing (assets done),
  evaluating, unknown (engine unreachable: keep polling), stalled (queued for
  `UPDATE_QUEUED_LIMIT`, 30 minutes: stop), and finally "New figures are
  ready. Show them". That swaps `#id-pnl-body`. It does not reload by itself,
  so a reader is not moved off the rows they opened. "Queued" is when the
  engine reports nothing running but its `rows_at` is older than the click
  (`since`).

## inhouse/pnl/templates/pnl/_row.html, views.py — lighter rows; unpriced holdings collapsed (2026-10-18)

The saved page after R4 was still 8.9 MB for 2,770 rows, about 3.2 KB each:
four alert forms and a hide form per row, each repeating its URL, plus
indentation (14% of the page). The four presets are now buttons of one form,
`name="preset" value="<direction> <threshold>"`. htmx 4 posts the clicked
submitter's name and value (`#C` in `htmx.min.js`). `PnlAlertView` splits the
preset. The alert response now replaces its `<details>` (it replaced the whole
cell, hide button included). The row template is written without
indentation.

Held assets without a current price (`table_row`'s `valued`) are a third
collapsed group, "Show N held without a current price", first of the three
(`MORE_ROWS`). On the saved page that is 2,353 of the 2,770 rows, mostly NFTs
until NFT valuation (`p-l/PLAN.md` Phase 3). They are still listed in the issues
view.

## inhouse/pnl/models.py, tiers.py — LIFO (2026-10-18)

`PnlSettings.cost_method` gains "lifo" (migration `widgets/0010`, choices only).
It is Cluster, like FIFO (`features["cost_methods"]`), with its own sentence
under the table. Engine side: engine logbook, `pnl/lots.py` (same date). The
subscriptions page says "FIFO and LIFO".

## inhouse/pnl/views.py, templates/pnl/_report.html — the PDF report (2026-10-18)

Cluster (`features["report"]`). Below "Download CSV", "Prepare PDF report",
with a checkbox for every asset in full (sold out, without a market, without a
price), posts to `PnlReportView`. That asks the engine's `report/` with the
evaluate switches, the reader's page size, `full` and their hidden assets.
`#id-pnl-report` then polls every 4 s while the engine prepares the report,
and ends on "Download PDF report". `PnlReportDownloadView` fetches the PDF from
the engine with `engine_request` (not `_engine`, which reads JSON). It serves
the PDF as `pnl-<bundle>-<currency>-<valuation>-<method>-<date>.pdf`, or
returns to the table with a message once the engine no longer has it (an hour,
or newer priced rows). The page size is `PnlSettings.page_format` (A4 or US
Letter, migration `widgets/0011`), in the Settings tab. Layout and rendering:
engine logbook, `pnl/report.py` (same date).

## inhouse/pnl — HIFO (2026-10-18)

`cost_method` gains "hifo" (migration 0012), offered to Cluster with FIFO and
LIFO (`tiers.cost_methods`); the table footnote explains it. The engine's
`pnl/lots.py:HifoLot` does the work: units leave from the parcel with the
highest cost per unit, oldest first on a tie.

## inhouse/pnl/display.py:summary, templates/pnl/_table.html — return on money brought in (2026-10-18)

The header's percentage is `total / invested`, and `invested` adds the cost
of every acquisition, so each swap counts the same money again. On `CE63DD…`
that was about $3.7M and gave −3.2% for a −$118,836.70 loss. The card now
labels it "of all purchases" and adds a second figure: total against net money
brought in (`inflows − outflows` from the engine's totals: transfers in from
outside the bundle at their value on arrival, minus transfers out). When more
went out than came in, the ratio means nothing, so only "Net brought in" with
the signed amount shows. Income is not money brought in: it is earned.

## inhouse/pnl/templates/pnl/_settings_form.html — settings stacked (2026-10-18)

The form was one wrapping row of headings and selects. Each setting is now a
`.pnl-setting` block (heading, then its labelled select), stacked, with Save
in its own row (`.pnl-setting-save`). CSS in the frontend's `input.css`.

## inhouse/pnl/display.py, templates/pnl/_row.html, _table.html, export.py — appraised NFTs (2026-10-18)

The engine now values held NFTs at the portfolio's appraisal (engine logbook,
`pnl/nfts.py`). A row valued that way carries `nft` and shows an "appraised"
badge; the CSV's notes column says "appraised". Under the coverage notes, one
line gives the NFTs' share of the value and says the chart leaves them out,
because the chart has no NFT values over time and ends at the total without
them. No tier gate: one NFT value is for every tier (`PLAN.md` §20).

## inhouse/pnl/models.py:PnlSettings.count_nfts, views.py, tiers.py — NFTs in or out of the totals (2026-10-18)

Professional and up (`nft_choice`). Settings has an "NFTs" checkbox, on by
default (`count_nfts`, migration 0013). Off, `evaluate_payload` adds
`"nfts": false`, so the evaluate, status and report requests all ask the
engine for an evaluation without NFT values (engine logbook, same date). A
default request is unchanged. A lower tier's saved "off" is ignored.

The checkbox is preceded by a hidden `count_nfts=0`, and the choice is saved
only when the field is posted. An unticked checkbox posts nothing, so
without the hidden field any save from Settings (a separator, say) would have
read as "off". The tests post partial forms, which caught it.

## inhouse/pnl/templates/pnl/_table.html — methodology link (2026-10-18)

The coverage notes end with "How these figures are made", linking the
frontend's public `/methodology/` page (R5).

## inhouse/pnl/templates/pnl/index.html — the Settings tab for Professional readers (2026-10-18)

The Settings tab included `_settings_form.html` only for readers with the CSV
export, the PDF report or several cost methods, which is Cluster only. The NFT
choice (`nft_choice`, Professional and up) therefore never reached a
Professional reader. The unit tests rendered the form fragment directly and
passed. The frontend's new functional test (`functional_tests/test_pnl_widget.py`)
opened the real page as a Professional reader and failed; it passes with
`features.nft_choice` added to the condition, and fails again without it.
`test_pnl_views_settings_tab_offers_the_nft_choice` now renders the page too.

## inhouse/pnl/display.py:reprocess_changes, templates/pnl/_table.html — what changed (2026-10-18)

R7, every tier. The engine's `changes` (engine logbook, same date) shows as a
closed block under the coverage notes: the count, realized and cost basis in
its summary line, then per asset quantity, cost basis, realized, income and
costs, all signed. An asset no longer in the table shows as `#<id>` without a
quantity. Same `pnl-issues` styling as the affected-assets block, so no CSS
change. Functional test: `functional_tests/test_pnl_widget.py`. No new engine
call, so no new integration test; the answer's shape is asserted in the engine.

## inhouse/pnl/display.py:event_row, export.py:events_csv, views.py:PnlEventsExportView — explorer links and the events CSV (2026-10-18)

R6. Drill-down (Asastatser and up, the drill-down's own tier): each event's id
links to the reader's chosen explorer (`Profile.preferred_explorer`, default
Allo). An event's id is a transaction id when it is 52 base32 characters,
otherwise its group's id (the base64 ids in the raw report), and is sent as a
`transaction=` or `group=` marker through `utils.explorers.marker_link`, which
falls back to Allo for explorers without a group page (Lora, Algo Surf).

Events CSV (Cluster, beside "Download CSV"): `events/` -> the engine's
`history/` (engine logbook, same date), written with the table CSV's helpers
and the reader's separator. Columns: date (UTC), transaction id, asset id and
name, event, description, quantity, value, unit price, cost, realized,
currency, and fiat per USD for the day. While the engine is still saving the
events, the reader goes back to the table with a message, as for the table CSV.

## inhouse/pnl/display.py:winners_and_losers, concentration, drawdown — R8 (2026-10-18)

R8 (`p-l/PLAN.md` §18; tiers per §20). All three are worked out here from what
the engine already sends, so no engine change and no new call.
- **Winners and losers** (Asastatser and up, `winners`): the five assets with
  the largest total gain and the five with the largest loss, side by side.
  Sold-out assets count, since their realized result is the point; hidden
  assets and no-market assets do not (a test fixture's no-market asset with a
  total showed why). This is the one place a sold-out asset's name appears
  before its group is opened, so the R4 test checks the table's rows only.
- **Concentration** (Professional and up, `concentration`): the five largest
  holdings by current value and their share of it. By asset only; R8's "by
  dApp" needs per-position values the evaluation does not carry.
- **Drawdown** (with the chart, Professional and up): the largest fall of the
  cumulative P&L line from a peak to a later low, with both dates, under the
  chart. The chart's last point is the table's total, so a fall into today
  counts.
The subscriptions page names them in the Asastatser and Professional lines.

## inhouse/alerts — the `outflow` subject (2026-10-18)

R10, first of two candidates. "Value sent out of the portfolio in one block":
a page subject (Asastatser and up, the page pinned like the others), reading
the `transfer` events the live pass already publishes in `lvp:{page}`. The
reading is minus the sum of their signed ALGO worth, floored at zero, so a move
between two addresses of one bundle (out on one, in on the other, same block)
sends nothing out, and exchanges and liquidity rows are not transfers. Only
rises: the form forces `up` and `alerts.js` hides the direction control.
Limits: per block, so an outflow split over several blocks is several smaller
readings; transfers below the pass's `LIVE_TRANSFER_LOG_MIN_ALGO` make no
event. Migration 0014 (choices only).
Not yet: jest test for the hidden direction control, functional and
integration tests, and the second candidate (NFT floor; see the handoff).

### Update, same day

The "Not yet" above is done: a jest test for the hidden direction control
(`alerts.js` 100%, 151 tests), functional tests in the frontend's
`test_alerts_page.py` (the control hides and stays "up"; a saved rule reads
"Value sent out of … rises above 1000.00 ALGO"), and integration tests in
`test_alerts_integration.py` (a published 500 ALGO transfer out fires through
the signed webhook; a move between two of the bundle's addresses does not).
Those two need only Redis and ran here. The NFT floor alert is still waiting
for a decision (handoff).

## inhouse/alerts — the `nft_floor` subject (2026-10-18)

R10's second candidate. "NFT collection floor": a page subject (Asastatser
and up), stored with `collection_id` and `collection_name` (migration 0015),
read from the `floor` event the live pass publishes for that collection on the
page (`floor_reading`), in ALGO or the reader's fiat. A rule with no reading
yet takes the event's old floor as its last, because floor events arrive only
when the floor moves: arming on the first event and waiting for a second move
would miss the first crossing. The modal's collection list is filled in the
browser from the address page's NFT rows (`data-collection-id`,
`data-collection-name`, which the engine's payload now carries), so opening it
costs no account evaluation. Tests: Python (alerts 416), jest (155, 100%),
functional (`test_alerts_page.py`), integration (`test_alerts_integration.py`,
Redis only, ran here; the API's collection id in `test_api_integration.py`
needs the engine).

## inhouse/pnl/models.py:PnlOverride; inhouse/pnl/views.py:PnlOverrideView, PnlAccessMixin.overrides; inhouse/pnl/forms.py; templates/pnl/_override_form.html — R3, the reader's own figures (2026-10-18)

The user chose to build two of the three R3 overrides now (a deposit's cost,
and a value for a holding without a price, today only) and "this outside
address is mine" later. Asastatser and up (`features["overrides"]`, the tier
decision of PLAN §20).

One row per reader, bundle, kind, asset and deposit id (`event`, empty for a
value), with the amount as entered and its currency, and when it was set and
changed. They stay in the website's database, like hidden assets, and go to the
engine with every request that depends on them: evaluate (so updating, the
table CSV and the report too), the drill-down, the events CSV and the chart.
The engine keys its saved results by them; see the engine's logbook under
`pnl/overrides.py`. Below the tier the saved rows are kept but not sent, so a
reader who drops a tier and comes back finds them again.

`PnlOverrideView` stores, changes or removes one figure and answers with
`HX-Redirect` to the table's address: every figure on the page may move, and
the engine evaluates the new request shape from scratch, so a reload through
the usual "evaluating" state is simpler and safer than patching fragments. An
invalid amount or currency, or the 1,000th figure of a kind (the engine's
limit), answers 200 with `_override_error.html`, which the form swaps into its
own error slot (htmx 4 swaps `find .pnl-override-error`).

Where the forms show: a deposit event in the drill-down ("Set cost", "you paid
… " under the cost once set), and a held asset without a value, or with the
reader's own value, in the table ("Set value"; "set by you" badge, its title
naming the figure). The table states how many of the reader's figures the
engine did not use (`unapplied_basis` and `unapplied_values`: the asset gained
a market price or is no longer held, or the deposit is gone after a reprocess).

## inhouse/pnl/views.py:PnlWalletsView; templates/pnl/_wallets.html; PnlOverride kind "own" — R3 step two (2026-10-18)

The reader lists their other wallets in Settings ("Your other wallets"),
Asastatser and up; the user chose marking by address over marking each
transfer. A wallet is a `PnlOverride` of kind "own" with the address in
`event` (asset empty, amount 0); `overrides()` sends them as `own`, so the
engine finds the transfers with them and carries the cost basis out and back
(engine logbook, `pnl/own.py`). The view refuses what is not an Algorand
address and an address already in the bundle, upper-cases and trims the
input, and re-renders the section; the table re-evaluates when next shown
because the request's key changes. Drill-down labels: "To your other wallet",
"From your other wallet". Wallets that matched no transfer count in the
table's "not used" note. Migration 0017 only changes the kind's choices.

## inhouse/historic/templates/historic/processing.html, update_status.html, address_locked.html, assets.html#scaffold — `hx-swap-oob` on every WebSocket frame (2026-10-20)

Reported 2026-10-20: the historic page showed its tabs for a second, then only
the Fetch/Analysis/Process bars at 100%, with no charts, tabs or settings. The
user suspected the P&L work; it was the htmx 4 port (`b1dd78e`, 2026-09-21),
which left `consumers.py` "untouched". htmx 2's ws extension swapped each HTML
frame by its id. htmx 4's `hx-ws` swaps a frame into the `hx-ws:connect`
element (`hx-target`/`hx-swap`, default `innerHTML`) unless the frame carries
`hx-swap-oob`. So the processing frame `_load_statuses` sends on every connect
(the engine keeps `events.json` after a run) replaced the whole widget, and
`update_charts` then had no canvases to draw on. The live update bars, the
"locked" note and the assets scaffold had the same fault. Only the three
`*_batch` partials already had `hx-swap-oob`.

Each frame's root now carries `hx-swap-oob="true"` (outer swap by id). The
`hx-ws` extension adds `swapEmpty:false`, so the empty remainder of an all-OOB
frame leaves the widget alone. Checked in headless Chrome with the vendored
`htmx.min.js` and `hx-ws.min.js`: the rendered frames now swap in place and
leave the title, canvas and Process button intact; without the attribute,
the content of `hx-ws:connect` becomes the frame. Tests:
`TestHistoricConsumersFramesSwapOutOfBand`. Any new HTML frame needs the
attribute on its root.

## inhouse/historic/consumers.py:_trigger_id, HistoricConsumer.receive — htmx 4's outgoing frame (2026-10-20)

Reported 2026-10-20: Process did nothing. htmx 2's ws extension sent
`{...values, "HEADERS": {"HX-Trigger": "<id>"}}`; htmx 4's `hx-ws:send` sends
`{...values, "headers": {"HX-Source": "form#<id>", "HX-Target": …}}` (captured
from the vendored `hx-ws.min.js` in headless Chrome). `receive` still read
`HEADERS`/`HX-Trigger`, so since `b1dd78e` (2026-09-21) it ignored every frame:
Process, zoom (`id-view`), Reset chart and loading a timestamp (`id-show`).
`_trigger_id` takes the id after `#` in `HX-Source`. The engine's process
endpoint receives the whole message as before; it reads no headers.

## inhouse/historic/static/historic/historic.js:setUILockedBlur — unlocking switched to Bars (2026-10-20)

Reported 2026-10-20: Settings opened, then Bars took over without a click.
`setUILocked(false)` called `showBars()` unless `$(".active")` was the Candles
tab, a Materialize leftover: no tab has had `.active` since the tabs moved to
`aria-selected`, so every unlock switched to Bars, including the one after the
first charts arrive. The switch exists to show the charts when a processing
run ends with the reader on Update. It now lives in `setUILockedBlur` (the
`lock_interaction` unlock that ends a run, a zoom or a reset) and fires only
while Update is showing. `lock_no_blur`'s unlock follows `show_update`, which
reveals Update on purpose, so `setUILocked` no longer switches tabs at all.

## inhouse/historic/templates/historic/index.html, style.css — Settings toggles aligned (2026-10-20)

The currency switch carried `.toolbar` (1rem padding, meant for the Update
form), its neighbour did not, so the two sat at different heights. The switch
drops `.toolbar`; `.historic-settings-toggles` centres its items and each
label is an inline flex row, so the checkboxes line up with their text.

## inhouse/historic/templates/historic/index.html — `pauseOnBackground: false` (2026-10-20)

htmx 4's `hx-ws` closes the socket when the tab is hidden and reconnects when
it is shown (`pauseOnBackground`, default on). htmx 2's extension kept it
open. Here a reconnect runs the consumer's `connect()` again, which redraws
both charts at full range and resets the reader's zoom, the consumer's range
and any lock state. So `hx-config='{"ws": {"pauseOnBackground": false}}'` on
the connect element. Checked in headless Chrome: a hidden tab closed the
socket without the attribute and left it open with it. The periodic redraw
reported the same day was a server-side close (frontend logbook,
`CHANNEL_LAYERS`); this one only bit on switching tabs.

## inhouse/historic/templates/historic/processing.html, update_status.html, index.html; static/historic/style.css — daisyUI progress bars (2026-10-20)

The bars were a copy of Materialize's: a `div.progress` track with an absolutely
positioned `div.determinate` fill (`style="width: N%"`), and a sweeping
`div.indeterminate` for the loading bar, drawn by this widget's own rules (from
`9b22ee5`, 2026-08-31, which brought back bars the Materialize removal had left
with no height). The compiled `style.tw.css` also carries daisyUI's `.progress`
(Tailwind scans `widgets/`), which landed on the same `div` and was partly
overridden: a Materialize-shaped bar with some daisyUI properties. The user's
direction: widgets render with the frontend's CSS and use daisyUI.

The phase bars are now `<progress class="progress progress-primary" max="100"
value="N">`, and the update frame replaces one by id as before
(`hx-swap-oob="true"`). The loading bar is the same element without `value`,
which daisyUI animates as indeterminate. `historic.js` toggles its `hidden`
where it used to add and remove `.progress` on the parent. Removed from
`style.css`: `.progress`, `.determinate`, `.indeterminate`, the
`.historic-progress` state rules and `historic-sweep`. Kept: the `.phase-rows`
grid and the loading bar's margin. `tests/test_stylesheet.py` declares
`progress` and `progress-primary` as daisyUI's. Its premise that the widget
names no framework class held until this entry; the module docstring now says
so. `progress-primary` needed a Tailwind rebuild (frontend `style.tw.css`).

## inhouse/historic/static/historic/style.css:.phase-rows — bars across the whole Update tab (2026-10-20)

The user asked for the Update tab to use the full width; the bars sat in its
right three quarters. `.phase-rows` split each row `1fr 2fr`, so a third of
the width went to right-aligned labels ("Fetch", "Analysis", "Process"). The
label column is now `max-content` and the bar takes the rest (`minmax(0, 1fr)`).
Each address is its own grid, but all of them carry the same three labels, so
the column comes out equally wide everywhere and every bar has the same width.
Measured in headless Chrome at 1100px: six bars, each 941px from the same x.

## inhouse/pnl/static/pnl/local-time.js — "Transactions processed" in the reader's timezone (2026-10-21)

The user: the line showed "21 Oct 2026, 07:04 UTC"; it should use the reader's
timezone and format. The server cannot know either, so `processed_time` still
renders the UTC text (the no-JavaScript fallback) inside
`<time datetime="<ISO UTC>" data-local-time>`, and `local-time.js` rewrites it
with `toLocaleString(undefined, …)`, which takes the browser's locale and zone
(en-US gives "Oct 21, 2026, 9:04 AM GMT+2"). It runs on load and after every
`htmx:after:swap`, since the table arrives as a fragment. The "Transactions
from before …" date of the What changed block is the same element. The widget
had no `static/` directory; `test_pnl_widget_ships_no_stylesheet` asserted that
there was none, and now asserts no `*.css` there, which is what its name says.
The block is loaded from `index.html`'s `otherfooter`. The PDF report keeps UTC.
Functional test: `test_the_processed_time_follows_the_readers_timezone`
(Chrome's timezone overridden to Asia/Tokyo through the DevTools protocol).

**Addition (2026-10-21):** `local-time.js` has a Jest suite like the other
widgets': `inhouse/pnl/package.json` (the same config, 100% thresholds) and
`tests/javascript/local-time.test.js`, run with `npx jest` from `inhouse/pnl/`.
`Date.prototype.toLocaleString` is mocked, since its output depends on the
machine's ICU data; the real timezone is the functional test's job.

---

## inhouse/pnl/templates/pnl/_report.html, _table.html — `data-app-download` (2026-10-24)

The PDF report link and the two CSV links carry `data-app-download`. Inside
the ASA Stats app (Capacitor), the WebView ignores
`Content-Disposition: attachment`, so a plain tap on them did nothing. The
app's `js/app.js` (`frontend/wallet/src/app/downloads.ts`) fetches a marked
link with the session cookie, writes the file to the app's cache and opens
the share sheet. In a browser the attribute does nothing. Keep it on any new
link that answers with a file. Test: `tests/test_views.py::test_pnl_views_report_ready`.

## inhouse/alerts (forms.py, views.py, templates), inhouse/historic/views.py, inhouse/pnl/views.py — no upgrade calls in the ASA Stats app (F10, 2026-10-24)

The app must not show links or calls to action towards buying a tier (Apple
3.1.1/3.1.3, Play payments policy; the app sells nothing). Where a browser
gets "Upgrade for more", "See the plans", or a link to `/subscriptions/`,
the app gets the same sentence without the link, or a neutral one:

- `_toolbar.html`: the locked Alerts control is a `<span>`, not a link.
- `_panel.html`: "come with Asastatser" loses its link. At the rule cap it
  says "Remove one to make room for another." Beside the count it says "the
  limit of your current plan." instead of "a larger plan keeps more".
- `modal.html`: "See the plans" is not rendered.
- `AlertRuleForm(purchase_hidden=...)`: the two cap errors drop "or upgrade".
  Only the two bound forms (create, edit) pass it; unbound forms never
  validate.
- historic and pnl `ADDRESSES_LIMIT_ERROR_APP`: the limit message without its
  link.

All of it is keyed on `core.appclient.purchase_hidden(request)`, so the
frontend's `APP_HIDE_PURCHASE` turns it off per platform without a new app
build. Tests: `alerts/tests/test_templates_app.py`,
`alerts/tests/test_forms.py::TestAlertRuleFormInApp`, and the
`*LimitMessageInApp` classes in historic and pnl `tests/test_views.py`.

## inhouse/alerts/models.py:drop_push_subscriptions (F6, 2026-10-24)

Closing an account only deactivates it. The weekly `deletedeactivated` cron
deletes it, within 7 days. Alerts must stop at once, so the receiver of
`core.signals.user_deactivated` deletes the user's `PushSubscription` rows
when the account is closed. It lives in `models.py` because that module is
imported at startup (through `widgets/models.py`); a receiver anywhere else
might never be connected. F8's `NativePushDevice` gets the same treatment.
Test: `tests/test_models.py::TestAlertsDropPushSubscriptionsOnDeactivation`.

## inhouse/alerts — native push to the ASA Stats app (F8, 2026-10-25)

The app is a Capacitor shell around the live site. Its WebView has no
`PushManager` (neither WKWebView nor Android WebView offers Web Push), so
alerts reach a phone through Firebase Cloud Messaging instead, beside the
existing Web Push. The plan is `capacitor/HANDOFF.md` §7 F8 in the workspace.

### inhouse/alerts/models.py:NativePushDevice

- One row per app install, keyed on the FCM registration token, which is
  `unique`. The token is a credential: whoever holds it can be sent to, so it
  is only written by the app and read by the sender.
- **Re-homed, not duplicated.** `AlertsDeviceRegisterView` uses
  `update_or_create(token=...)`. A phone handed to someone else (or one person
  signing out and another signing in) moves to whoever registered it last, so
  the previous account's alerts stop reaching a phone it no longer holds. The
  app also unregisters on logout; the re-home is the safety net when it could
  not (no network, app killed).
- `drop_native_push_devices` on `user_deactivated` deletes the rows at once,
  for the same reason as `drop_push_subscriptions` (the F6 entry above).
- `platform` and `app_version` are not used to send. They are there to tell
  which builds still register when an old one has to be retired.

### inhouse/alerts/push.py

- **FCM HTTP v1 with a service-account OAuth token.** Google shut down the legacy
  server-key API in 2024. The token comes from `google-auth`'s
  `service_account.Credentials`, imported lazily like `pywebpush`, so a
  deployment without the package still starts and only the phone sends fail
  (logged as "native push failed").
- **One credentials object per process (`_credentials`), refreshed only when
  `valid` is false.** Minting a token is a round trip to Google's OAuth
  endpoint and a token lasts an hour; loading the file and refreshing per
  message would double every send. Each worker process keeps its own, which
  is fine: they expire independently.
- **`requests.post`, not `google-auth`'s `AuthorizedSession`.** The session
  would refresh on a 401 by itself, but it ties the request to `google-auth`'s
  transport and makes every test patch two libraries. `requests` is already a
  host dependency, the refresh is three lines, and the tests mock one call.
- **Only 404 or `UNREGISTERED` deletes the row.** FCM says these mean the
  token will never work again (app uninstalled, token rotated). Everything
  else, including 400 `INVALID_ARGUMENT`, 401/403 (our credentials) and 429/5xx
  (FCM's load), says nothing reliable about the phone: deleting on them would
  silently drop every reader's phone the first time our key or FCM misbehaves.
  The cost: a malformed token (which the register view's checks make unlikely)
  stays until it is re-homed or the account is deleted.
- Any exception per phone is caught, so one phone cannot stop the rest of the
  fan-out, the same rule as for browsers.
- `notify()` counts browsers and phones together: its caller only needs
  "how many were reached".
- Payload: `notification{title, body}` and `data{url}` (FCM data values must be
  strings). The app opens `url` on a tap, same-origin only. `tag` becomes the
  Android notification tag and the APNs collapse id, so a rule that fires
  again replaces its previous notification, as `tag` does for Web Push.

### inhouse/alerts/evaluate.py:_with_delivery

A rule is deliverable when its reader has a browser **or** a phone. Counting
browsers only would hold every rule of a reader who uses the app alone, for
ever: held rules keep `last_value`, so they never fire.

### inhouse/alerts/templates/alerts/modal.html and views.py — the enable block in the app

- **The button follows the client.** In the app it is offered when FCM is
  configured (`native_push_configured`); in a browser when VAPID is
  (`push_configured`). Gating both on "either" would offer a browser a button
  with no VAPID key behind it (subscribe fails with a confusing error), or the
  app a button that registers a phone nothing will ever send to.
- **Counted apart.** `subscribed_browsers` and `subscribed_phones` are separate
  context values, so a browser does not read "2 browsers" when one of the two
  is a phone. The "nothing to send them to" warning appears only when both are
  zero, matching `_with_delivery`.
- In the app the wording says "device" ("Notify this device", "No device is
  set"); the browser wording is unchanged, as the functional tests assert it.
- `alerts.js` hands the two `data-device-*-url` values to
  `window.ASAStatsApp.enablePush` / `checkPush` (the frontend's `app.js`), and
  catches a rejection from either: a failure there is reported like the
  browser path's failures, never left as an unhandled rejection.
  Tests: `tests/javascript/alerts.test.js` ("inside the ASA Stats app"),
  `tests/test_views.py::TestInhouseAlertsEnableLabel`.

### requirements.txt

`requests` and `google-auth` declared, pinned to the host's
`website/requirements/base.txt`, for the reason given at the top of that
block: a direct import is a direct dependency. `TestAlertsAccessToken` fakes
the `google` modules through `sys.modules`, so it passes whether or not
`google-auth` is installed in the test venv.

## inhouse/pnl/templates/pnl/index.html, _table.html; inhouse/pnl/views.py:PnlView, download_url — the Download tab (2026-10-25)

The CSV links and the PDF report form moved from under the table to their own
tab, between "Profit and loss" and "Settings", at the user's request: at the
bottom of a long table they were easy to miss.

- The tab exists only for tiers with `export` or `report` (both Cluster
  today). `?tab=download` from any other tier falls back to the table.
- The currency/period/valuation switches stay on the tab and keep
  `tab=download`, because every file follows them.
- The CSV views' "not ready yet" redirects and the expired PDF redirect now
  land on the Download tab (`download_url()`), where the reader started.
- Tests: `tests/test_views.py` (`download_tab_*`, `table_leaves_*`) and the
  frontend's `functional_tests/test_pnl_download_tab.py`, which took over the
  two CSV tests from `test_pnl_widget.py`.

## inhouse/pnl/views.py (REPORT_SESSION_KEY, PnlView, PnlReportView), templates/pnl/_report.html — the Download tab remembers a report (2026-10-26)

Reported by the user: on the Download tab, "Prepare PDF report" worked, but
after a visit to the Profit and loss tab and back, the tab offered the form
again. The tab is a full page render, and nothing in it asked the engine,
because asking *is* preparing: the engine's `POST report/` answers "ready"
when the PDF is cached and otherwise queues it. Asking on every render would
start a PDF for every reader who only opens the tab.

So the widget remembers, per bundle in the session, the switches (`query`)
and the `full` choice a reader last prepared a report with (on the form's
POST only, not the poll). Reopening the tab with the same switches renders a
"checking" state that asks the engine once on load, which costs nothing for a
cached or queued report. Other switches show the form. Settings changed on
the Settings tab (cost method, page format, hidden assets) are not in
`query`; with those changed, the check starts the report under the new
settings, which is what the reader would get by pressing the button.

## inhouse/pnl/views.py (PnlView, PnlReportView), templates/pnl/_report_badge.html, index.html — the report's state on the other tabs (2026-10-27)

The user asked for a sign on the Profit and loss and Settings tabs that the
PDF report has finished, like the address page's CSV export ("Your tax report
is being processed", then "Download processed CSV file"). When the session
remembers a report for these switches (`_remembered_report`, the same rule the
Download tab uses), the Download tab link carries `#id-pnl-report-badge`. It
starts as "checking", asks `pnl_report` with `badge=1`, and polls every 4 s
while the engine says `preparing`. "PDF ready" stops the polling, and any
other state (failed, pricing, nothing) swaps the badge away. The badge poll is
a GET, so it never marks a report as asked for, and it makes the same engine
call the Download tab's own poll makes.

Styled with the existing `pnl-badge pnl-badge-muted` (preparing) and
`pnl-badge pnl-badge-illiquid` (ready, the info colour) because the templates
may name only `pnl-*` classes and a new class needs a Tailwind rebuild of
`style.tw.css`, which the user approves separately. A dedicated green
`pnl-badge-ready` is the obvious follow-up if wanted.

## docs/conf.py

### `django.setup()` runs under the host mock (2026-10-28)

Read the Docs build 35465187 failed in `conf.py` at `django.setup()` with
`No module named 'core'`: installing `widgets` imports `widgets.models`, which
imports `alerts.models`, which imports `core.signals`. `core` is the host's app
and is not in this repository. Locally it resolves through `../..`, so the
build passed on a developer's machine. `autodoc_mock_imports` only applies once
autodoc runs, which is after the configuration file has been evaluated, so the
list is now `HOST_MODULES` and `django.setup()` runs inside
`sphinx.ext.autodoc.mock.mock(HOST_MODULES)`.

The build before it (35291523) failed on `settings.FIAT_CURRENCIES`, which
`alerts/forms.py` reads at import; `settings.configure` now sets it to the
host's value (`("USD", "EUR")`, `config/settings/base.py`). Test the docs
from a copy of this repository outside `frontend/`, as Read the Docs checks it
out, or a host module on the path hides both failures.

### `inhouse/alerts/push.py` `send_push`: a 500 "permanent internal error" was transient (2026-10-28)

A test alert from the production shell logged `push failed (500):
WebPushException: Push failed: 500 Internal Server Error … permanent internal
error encountered, do not retry the request.` One of the reader's two browser
subscriptions answered it; minutes later both (`updates.push.services.mozilla.com`
and `jmt17.google.com`) delivered with `send_push` returning True. So the
wording does not mean the subscription is dead, and deleting on it would have
removed a working Chrome subscription. Unchanged on purpose: only
`GONE_STATUSES` (404, 410) delete; anything else logs and keeps it. If one
subscription keeps failing for days, delete after several failures spread over
more than a day (a failure count and a migration), not on the first.

## docs/widgets.rst: why alerts and pnl are addressed as `widgets.inhouse.<widget>.*` (2026-10-30)

These are the widgets that define Django models (`alerts`, and since it gained
`PnlBundle` and friends, `pnl`). The app registry knows a model by the path
`INSTALLED_APPS` named, which is `widgets`. Imported flat as `inhouse.alerts.*`,
the same file is executed a second time under a second module name, and
`ModelBase` rejects the class with "doesn't declare an explicit app_label and
isn't in an application in INSTALLED_APPS". Any widget that adds a models module
needs the prefixed form.

The comment in `widgets.rst` used to say alerts was "the one widget that defines
Django models". That stopped being true when `pnl` arrived; `pnl` was also
missing from the page until 2026-10-30.

## docs/widget_contract.rst: discovery and mounting caused a live bug (2026-10-30, incident date not recorded)

A widget left off `INHOUSE_WIDGETS` stopped its URLs being mounted but was still
offered, because `swap_routers()` discovers by manifest. `swap_routers()` sorts by
id, so the unmounted widget became the default router for every profile that had
never chosen one, and its entry URL resolved to empty. A widget is hidden only
when its manifest says so. The contract keeps the one-line rule; the runbook is
`inhouse/asastats/runbook.rst`.

## docs/runbooks.rst: why the toctree is a glob (2026-10-30, date of the change not recorded)

The explicit list had drifted to five of seven: `alerts` and `liverefresh`
shipped runbooks that were never published, and every build still succeeded,
because an unlisted document is silent rather than an error. With a glob, adding
`runbooks/<widget>.rst` is the whole step.

## Fixes from the 2026-10-31 check round (workspace capacitor/checks/)

### inhouse/historic/static/historic/historic.js: phone charts (B3, 2026-10-31)

At 393 px the Bars chart's 2:1 canvas was ~172 px high and the 12-entry legend
took most of it. The plot was a ~30 px strip, and the y labels "10,000" and "0"
overlapped. Below 600 px (`narrowScreen()`, read when the chart is created)
Bars now uses `aspectRatio: 0.9`, a bottom legend with 10 px boxes,
`autoSkip` on y, and at most 6 x ticks at 45°. Candles use 1.2. Desktop is
unchanged.

### inhouse/historic: zoom and pan on touch (B4, 2026-10-31)

The round reported that one-finger pan was impossible because of
`modifierKey: "ctrl"`. chartjs-plugin-zoom 2.2.0 checks the modifier only for
`pointerType === "mouse"` (the bundled `chartjs-plugin-zoom.min.js`, the pan
recognizer's enable test), so touch pan was never blocked by it. The failed
drag was most likely the synthetic CDP touches; not re-tested on the phone. The
modifier stays: on desktop a plain drag on Candles would also fire the candle
click on `mousedown`.

What changed: a one-line hint under each chart (`.historic-chart-hint`).
Whole-page pinch zoom in the app is now blocked by the host's viewport (frontend
logbook, `base.html`).

### inhouse/historic/templates/historic/index.html, processing.html: title (B9, 2026-10-31)

A single address was titled with its 40-character bundle hash (`C38DC...10748`),
which a reader never sees anywhere else. With one address the heading shows the
address, with the hash in `title`. The Update tab labels the bundle's row
"<address> total". Bundles keep the hash: the owner said that is the accepted
behaviour.

### inhouse/pnl/templates/pnl/index.html: bundle addresses (B5, 2026-10-31)

The shortened addresses were adjacent `<span>`s with no text between them, so
the line had no break opportunity (`scrollWidth` 606 at 393 px). A space now
separates them; inside the `<p>` the minifier keeps one space.

### Subscriptions redirects in historic/pnl views (A1, 2026-10-31)

The refusals that sent readers to `/subscriptions/` go through
`core.appclient.subscriptions_redirect`, because that page is a 404 in the app
now (frontend logbook).

### inhouse/liverefresh/views.py `_named_positions`: the "stable" band (2026-11-30)

Request #24 (frontend logbook, same date). The classic fragment replaces the
whole `.program-value` span, `data-cat` included, so the band computed here
must agree with `position_band`: a position whose engine payload carries
`category == "stable"` (engine a08d8d8, `_live_positions`) is "stable" whatever
its program. An older engine sends no `category` and the old rule applies.

## inhouse/liverefresh/static/liverefresh/liverefresh.js: flash on big moves (request #45, 2026-11-30)

#45 asked that a row flash red or green when its price moves more than 1-2%
between refreshes, "so you don't have to find which ASA moved the total".

- `rememberExpanded` (before swap) also keeps each position value's old
  `data-val` (`pv-` dynamic, `ppv-` classic); `settlePosition` (after swap)
  calls `flashMoves`, which compares it with the new one. It is the **value**,
  not the price: a fragment carries the value, and an amount change moving
  the total is also what the requester wanted to spot.
- The threshold is the frontend's display choice, read from `<html
  data-flash-move>` (frontend `display.js`); missing means 2, 0 means off. A
  zero or unreadable old value never flashes.
- What flashes is the asset row's `<summary>` (`details.fitem[id^="f"]`), so a
  collapsed row shows it; once per row per response even when several of its
  positions moved. A value outside any row flashes itself.
- Green `rgba(34, 197, 94, .35)` up, red `rgba(239, 68, 68, .35)` down, faded
  over 2.5 s with the Web Animations API (one keyframe at offset 0, so it
  fades back to whatever background the row has). With `prefers-reduced-motion:
  reduce`, or without `element.animate`, the tint is held for 2.5 s and
  removed, not faded. CSSOM only: no stylesheet change, nothing the CSP blocks.
  `data-moved="up|down"` marks the row while it lasts.

## inhouse/historic/tests/javascript/index.html: regenerated (2026-11-30)

The frontend's `base.html` gained `#id-notices` and `notices.js` (staff
notices, frontend logbook 2026-11-30), so `core/tests/test_jest_fixture.py`
regenerated this fixture. Only that box, the script and per-render tokens
changed.

Correction, same day: the easing is written `cubic-bezier(0, 0, 0.2, 1)`, not
by the CSS keyword for that curve. The frontend's Tailwind build scans
`widgets/` as a source, and the keyword is also the name of a Tailwind easing
utility, so the build emitted that utility for nobody. Any string in
`widgets/`, this logbook included, that reads like a Tailwind class name ends up
in `style.tw.css`, which is why the keyword is not spelled out here.

## inhouse/alerts/views.py `AlertsView`: a price rule pre-filled for a watched asset (2026-11-30)

The frontend's watchlist (#21, #22; frontend logbook, same date) has an "Alert
me" button per row. It loads this page's alerts modal with
`?asset_id=<id>&asset_unit=<unit>`, and `AlertsView` then puts an
`AlertRuleForm` with `subject=asa_price` and that asset in the context, as the
edit view does with a stored rule, so `alerts.js` shows the asset field and the
asset button's label on open. Not an edit: `editing` stays unset and the form
posts to the create URL. A non-numeric `asset_id` is ignored. Every tier keeps
priced rules, so the subject is always one the reader may choose.

## inhouse/dustsweep/static/dustsweep/dustsweep.js: leaving app opt-ins (requests #27, #15, 2026-11-30)

The engine's plan (`core/sweep.py`, engine 37e7b3c) now carries `apps`,
`apps_summary`, `apps_unavailable`, `refused_apps`, and once no holding is
next a `next` of kind `leave`: CloseOut or ClearState calls, simulated by the
engine first (a refused CloseOut falls back to ClearState, user's decision;
backend docs/logbook.md the same date). The widget view forwards the body
unchanged, so `excluded_apps` needs no server change.

- **`leaveProblems` checks the bytes against the plan's `apps`,** as
  `closeOutProblems` does for holdings: every transaction an `appl` from the
  swept account to a listed app, once, with the listed on-completion (2
  CloseOut, 3 ClearState), no args, references, programs, rekey or payment
  fields (`LEAVE_FORBIDDEN_FIELDS`), fee at most `MAX_CLOSE_OUT_FEE`. An opt-in
  releases at least 100,000, so that bound keeps its "nine tenths come back"
  property. `kind` is from the same response, so an app group labelled
  `close` still meets `closeOutProblems` and is refused there (tested).
- App lines render after the holdings, under "App opt-ins", with their own
  choice map (`appChoices`; app and asset ids share no namespace) and a keep
  checkbox on leavable ones only. Only unticked ones are sent, as
  `excluded_apps`.
- The summary strip adds the apps' recoverable, fees and prompts in
  (`combined`) and an "Apps" figure only when the plan has leavable ones, so
  an older engine's plan renders exactly as before.
- Fixtures are algosdk-encoded (`tests/javascript/make_leave_fixtures.py` ->
  `leave-groups.json`).
- No new CSS: the badges reuse the `close` and `keep` tones.

## inhouse/alerts/models.py, evaluate.py record_depths - pooled liquidity alerts (2026-12-02)

Wiki request #46 (Discord, 2024-01): a warning "if there is a major liquidity event or massive token purchase or
sell off". The liquidity half, as the plan proposed and the user agreed (BACKLOG-PLAN section 8, 2026-12-01).
- **Subject `asa_liquidity_percent`** ("Asset's pooled liquidity, percentage move"), in `ASSET_SUBJECTS`,
  `PRICED_SUBJECTS` and `PERCENT_SUBJECTS`. Being priced, the engine's alert price task already prices the asset and
  sends `depths` (`carrier.pooled_depth_algo`) with the prices, so no engine change. Tiers follow
  `asa_price_percent` (priced subjects are open to every tier with rules); the windows are the existing four (1 hour
  to 7 days), since the price task runs every 5 minutes.
- **The series is the website's own:** `record_depths` (called by `PricedView` before evaluating) writes
  `lvdh:{asset}` in the shape of the engine's `lvah` (`{bucket}:{depth}`, 5-minute buckets, one member per bucket,
  8 days kept). `percent_move` reads it with the same honesty rule: no answer until the series reaches back a
  whole window, so a new rule is quiet for its first window. "Falls below -30%" means liquidity pulled, "rises above
  50%" added.
- **Not built:** single big trades (needs swap parsing by size per block; engine/collector work, and a big trade
  usually moves the price, which `asa_price_percent` with a short window catches) and the address-page badge for
  assets with such a rule.
- Migration 0019 only adds the choice.

## inhouse/nftgroups - My NFT groups (2026-12-02)

Wiki request #30 (moloch10, issue #594, 2023-04): group NFTs "according to my own definitions" instead of the
collections the page shows. The user's answer on the issue was a user widget, not core; the plan's details and
limits were agreed on 2026-12-01 (BACKLOG-PLAN section 6 and 8).
- **No engine endpoint** (`capability = "public"`). A group is `{name, items: [{c, id} | {c, all: true}]}`: each
  member remembers its collection, because the engine serves NFTs a whole collection at a time
  (`fetch_collection_items`). `NftGroupItemsView` (POST, so a 500-item group fits; it changes nothing, so no CSRF)
  fetches each distinct collection once, keeps the members, and renders them with the layout's own item template,
  so they read exactly as in their collection. At most 10 collections a group, so opening one costs at most ten
  engine calls, and only when the reader opens it.
- **Storage:** localStorage `nftgroups:<page>` for everyone, including anonymous readers. Signed-in readers at
  Intro and up also keep them on the account (`NftGroupSet`, one row per reader and page; `NftGroupsView`). The
  account copy wins when it has groups; an empty account receives the browser's. Limits: 20 groups and 500 grouped
  NFTs a page, names 40 characters, checked in `clean_groups` and again in the script.
- **Page side:** `nftgroups.js` adds "My groups" at the top of `.nftsec` (both designs), an "Add to a group"
  choice on each NFT of an open collection (`details[data-collection-name] .fitem[id]`, numeric ids only) and one
  for the whole collection. A group's rendered NFTs get `g-<id>` ids, so the page never holds two elements with
  one NFT's id (the filter matches by id).
- **Not built:** "hide grouped NFTs from their collections" and group values (the sum would need every member
  loaded); both can follow if readers ask.
- Migration 0020 creates `NftGroupSet`. The frontend repo registers the widget (`INHOUSE_WIDGETS`) and loads the
  script from `_swap_entry.html`.

**Correction (2026-12-02, after the user's first try):** the user made a group, added two NFTs, added one of them
again and saw "(3)"; removing an NFT left "(3)", and reopening the group brought the NFT back. The add/remove
logic alone was right (replayed in jsdom with real events). What went wrong around it:
- **The script listened for `htmx:afterSwap`, the htmx 2 name.** This site runs htmx 4, which fires
  `htmx:after:swap`, so `onSwap` never ran. When a collection's items arrived by `innerMorph`, the per-NFT choosers
  added on `toggle` could be dropped, which left the whole-collection chooser as the only one visible. Picking it
  adds `{c, all: true}`: a third entry, and every NFT of the collection shows in the group. "Remove from group" on
  one of those removed nothing, because only the `all` entry held it. Now it listens for `htmx:after:swap`.
- **Whole-collection entries are explicit now.** The summary reads "G (2 + all of Al Goanna)". Adding a whole
  collection drops that collection's single NFTs, and adding a single NFT it already covers is refused with a
  message. `_items.html` wraps each row in `<div class="contents" data-nftgroups-collection="...">`, so an NFT that
  is in the group only through its collection gets "Remove all of <collection> from group" instead.
- **Account saves could fail without a sound.** The address page is cached and may set no CSRF cookie. The GET
  answer now carries `csrf` (`get_token`, as the watchlist does). A failed POST leaves `nftgroups:<page>:unsynced`
  in localStorage, and on the next load this browser's groups are sent up instead of being replaced by the stale
  account copy.
- **A second run of the file** (the partial swapped in again) now calls the first copy's `reset()`, so two closures
  with different state never both answer the same events.

**Correction (2026-12-02, second report):** "Remove from group" still left the NFT in place. The group closed, the
page jumped to the NFT's own collection, and the NFT was back on reopen. Production served the new script (checked
byte for byte; the page loads it under a hashed name). The user's group came from the first try and held the NFT
twice: as a single entry and through "all of" its collection. Removing the single entry left the other. Changes:
- `normalize` drops single NFTs that a group's "all of" entry covers, on load (browser and account copy), and
  `clean_groups` does the same on the server.
- "Remove from group" always removes just that NFT. For one held through "all of", that entry becomes the
  collection's other NFTs shown in the group, one by one (refused when that would pass the 500-NFT page limit). The
  "Remove all of X" button from the first correction is gone, and "Delete group" covers the rest.
- After a removal the same group is reopened (and reloads), so the block's redraw no longer closes it. A closed group
  shrinks the page, and that read as a jump to the original collection.

## Repository-wide - module constants just below the imports (2026-12-03)

User policy: module-level constants and variables go just below the imports, never between functions or classes
(e45ef21, liverefresh and pnl). The frontend logbook's entry of the same date has the tools and the exceptions.

## inhouse/historic/tests/javascript/index.html - regenerated for the new footer (2026-12-03)

The frontend's `base.html` footer gained the Explore and Developers columns (`sm:grid-cols-4` became
`sm:grid-cols-3`), and the frontend's own Jest fixture was regenerated with it, but this copy wasn't. The frontend
guard `core/tests/test_jest_fixture.py` failed on the class difference until it was regenerated with
`REGENERATE_JEST_FIXTURE=1`. The diff is the footer plus the CSRF token, which changes on every render. The widget's
`npx jest` wasn't run in the workspace (no node_modules); CI runs it.

## Repository-wide - widget pages are always English, for now (2026-12-03)

The frontend gained its i18n machinery (frontend logbook, `website/languages`): `LocaleMiddleware` now picks the
language from the reader's profile, cookie or browser. Every path under `/widgets/` is held to English by the
frontend's `languages.services.ENGLISH_ONLY_PREFIXES`, because Django localizes numbers in template output: under
German a `{{ value }}` in a data attribute renders `1,5`, and these templates have had no audit for that yet. The
widgets are also embedded on other sites, whose readers never chose a language. Plan step 4 (marking these
templates, `|unlocalize` on every machine-read number, a `locale/` of their own) lifts the rule.

## inhouse/historic/tests/javascript/index.html - fixture regenerated for the language switch (2026-12-03)

The frontend's `base.html` footer gained the language switch and loads `/jsi18n/` before `site.js`; the fixture was
regenerated with `REGENERATE_JEST_FIXTURE=1` from the frontend. Jest wasn't run in the workspace; CI runs it.

## Repository-wide - machine-read numbers unlocalized (2026-12-03)

First part of plan step 4. Django writes a float as "0,5" under German, so every decimal a script, an SVG or a
posted form reads now carries `|unlocalize`: swap `data-amount` and `data-usdc-price` (`_panel.html`,
`_assets.html`), alerts `data-current-total`, `data-algo-per-usd` and the threshold input, the pnl chart's
viewBox, zero line and point coordinates and the alert preset values, and historic's `data-val`. Whole numbers
needed nothing: `USE_THOUSAND_SEPARATOR` is off, so ids and counts render the same in every language. Found by
listing every `{{ }}` inside an attribute or a `<script>`; `holdings_json` is built with `json.dumps` and was safe.

Nothing changes for readers yet: `/widgets/` paths are still held to English (entry above). The three templates the
frontend's `_swap_entry.html` includes (swap modal, sweep modal, alerts toolbar) do render in the reader's
language already; they carry no decimals in attributes.

`tests/test_unlocalized_numbers.py` renders five templates under `de` with decimal values; each failed before the
change (checked 2026-12-03). The pnl alert preset in `_row.html` is not in it, because its `{% url %}` needs a real
pnl path.

## scripts/makemessages.py, locale/ - the widgets' own catalogues (2026-12-03)

Plan step 4. The widgets keep their strings in `locale/` here, not in the frontend's catalogue, so a widgets change
needs no frontend regeneration. Django finds `locale/` because `widgets` is an installed app, and the frontend's
`/jsi18n/` view merges every installed app's catalogue, so the widget scripts get theirs from the same URL.

`scripts/makemessages.py` exists because a plain `makemessages` cannot write here: it assigns a file to the first
locale directory whose parent is a prefix of the file's path, and the frontend's `LOCALE_PATHS` entry
`website/locale` is a prefix of everything under `website/`. The script empties `LOCALE_PATHS`, runs both domains
from this folder, and compiles. It forces `config.settings.automated_tests`, since the backend venv exports
`DJANGO_SETTINGS_MODULE=engine.settings`. Ignore patterns ending in `/*` match every directory of that name in
Django, so `static/*` would have skipped every widget's `static/` (checked 2026-12-03); the root `static/` and
`templates/` hold only a `.gitignore` and need no pattern. Commit `.mo` with every `.po`.

## inhouse/swapcore, inhouse/asastats, inhouse/folks, inhouse/haystack, inhouse/hogswap - strings marked (2026-12-03)

The swap modal, panel and asset search templates, the four router pages and `swap.js`. The scripts call
`gettext`, `ngettext`, `pgettext` and `interpolate` as globals, like the frontend's own scripts: every widget page
extends the frontend's `base.html`, which loads `/jsi18n/` first. That held for `_swap_entry.html` and the
historic page but not for the router pages, which loaded `swap.js` inside `{% block content %}`, before the
catalogue; they now load it in `{% block otherfooter %}`. `startSwap` runs at load and calls no `gettext` today,
but nothing would have stopped it. Module scripts (`bundle.js`) still run after these, as before.

"Swap" has two msgids by context: the title ("title") and the button ("button"); Croatian needs a noun and a
verb. Messages that were built by concatenation are whole msgids with named placeholders, and "Best route across N
venues" is an `ngettext`. In JavaScript a literal percent sign is a single `%`: neither `gettext` nor Django's
`interpolate` collapses `%%`. The "Swap is not available for this address." notice was an `innerHTML` string and is
now built with `textContent` (`showUnavailable`), so a translation can never be read as markup. The router names
("ASA Stats Smart Router", "Haystack Order Router"...) stay English inside the translated title. Engine error
details passed through by the asastats router stay English (frontend D3); its fallback "the router is unavailable"
is marked. Jest stubs the four globals in `tests/javascript/test_helpers.js`.

## inhouse/dustsweep - strings marked (2026-12-03)

The modal, the page and `dustsweep.js`, by the swap widgets' rules (entry above); the page now loads the script in
`{% block otherfooter %}`, after `/jsi18n/`. The badge tables (`DISPOSITIONS`, `INERT`, `APP_ACTIONS`) are built
when the script loads, so their `label` is a getter that translates at render time; the badges carry the context
"sweep badge", because the frontend's and the widgets' script catalogues are merged at runtime and a bare "Close"
or "Keep" would share one translation with any other "Close". Counts are `ngettext` ("%(count)s signatures to
recover about %(algo)s ALGO"). Left English: the plan's own texts from the engine (`plan.next.label`, `why` and
the `*_unavailable` reasons, D3) and `leaveProblems`/`sweepProblems`, the safety refusals of a malformed group,
which only a bug or a tampered plan produces. Jest gained `tests/javascript/test_helpers.js` with the four
`/jsi18n/` stubs, and one expectation for the "Close out" badge, the only getter no test read.

## inhouse/alerts - strings marked (2026-12-03)

`_toolbar.html` (also rendered on frontend pages), `modal.html`, `_panel.html`, `alerts.js`, the form's messages
and the `Subject`/`Direction`/window labels (`gettext_lazy`; no migration, choices labels are not in the schema).
Sentences that were assembled from pieces became whole ones: "No device/browser is set to receive these" is two
blocks rather than a swapped noun, the held-rules warning and "N of M portfolio pages" are `count` plurals, and
"Alerts go to ..." takes `browsers_text`/`phones_text` built by their own plural blocks, each inside an `if`
because `blocktranslate count` refuses a missing count (the view tests pass none for phones). The "3 of 5 left -"
endings carry translator notes. Left English: the push notifications (`push.py`, `evaluate.py`, `display.py`
sentences) - built in the engine's webhook path with no request and no reader language to translate into; doing
it needs a stored language per user. `templates/alerts/service-worker.js` makes xgettext warn "unterminated
string" (apostrophes in its comment block); it has no strings to extract.

## inhouse/nftgroups, inhouse/liverefresh - strings marked (2026-12-03)

nftgroups: `_items.html` and `nftgroups.js` (limits, choosers, prompt and confirm). The server's `clean_groups`
messages stay English: the script refuses the same things first, so a reader sees them only from a tampered or
stale script. liverefresh: the unread badge, the refresh control's title and the time-left badge (`humanize` is
gettext per unit: "%(hours)sh %(minutes)sm"). The livelog CSV header "Time;Event;Value;Details" stays English,
like the other exports' column names. The fragments carry no text of their own; they include frontend snippets.

## inhouse/historic - strings marked (2026-12-03)

`index.html`, `assets.html`, `processing.html`, `historic.js` and the phase labels in `structs.py` (eager `gettext`:
the dict may cross the channel layer, which cannot carry lazy strings). `assets.html` reuses the frontend's
msgids ("Show in {{ explorer }}", "Go to {{ name }} page", "Rarity: {{ rarity }}"). Inert for now twice over: the
page is under `/widgets/` (English-only, the user's decision), and `assets.html`/`processing.html` are rendered by
the websocket consumer, where `LocaleMiddleware` does not run - lifting the rule needs the consumer to activate
the language from the scope's cookie as well.

## inhouse/pnl - strings marked; historic's limit messages (2026-12-03)

All 23 templates, the labels `display.py` builds (event kinds, alert presets, the issue groups), the period labels
and messages in `views.py`, and the settings and override choices in `models.py` (`gettext_lazy`; no migration).
`data-label` values are translated: phones show them through CSS `content: attr(data-label)`. Pieced-together
sentences became whole ones (`count` plurals for every "N holding(s)", one block per variant for "Ready, with
every asset in full"); include arguments use `_("...")`, which makemessages extracts. The "Show N ..." button
branches on the group key rather than using `MORE_ROWS`' labels. The CSV stays English: `export._english` renders
the event kinds under `translation.override("en")`, as the header is English. `ADDRESSES_LIMIT_ERROR(_APP)` here
and in `historic/views.py` keep their "address(es)" wording inside `gettext_lazy`, because the tests compare
against `ADDRESSES_LIMIT_ERROR_APP % (5,)`. Like historic, pnl is under `/widgets/`, so all of this is inert until
`ENGLISH_ONLY_PREFIXES` changes.

## Repository-wide - widget pages follow the reader's language (2026-12-03)

Correction to "widget pages are always English, for now" above: the user wants the widgets translated, and both
reasons are gone - every machine-read number is `|unlocalize`d (with a test) and every widget is marked. The
frontend's `ENGLISH_ONLY_PREFIXES` is now `/api/` alone, so `/widgets/...` pages and fragments take the reader's
language like any page; a widget embedded on another site follows that reader's browser. `historic`'s websocket
consumer renders outside the middleware, so `HistoricConsumer.dispatch` finds the language once per connection
with the frontend's `languages.services.language_from_scope` (profile, cookie, Accept-Language) and handles every
event under `translation.override`. `address_locked.html` was missed in the first pass and is marked now.

## inhouse/historic/templates/historic/assets.html — engine text through the frontend's filters (2026-12-04)

Program types and names come from the engine in English. The template loads the frontend's `engine_text`
library (`languages/templatetags/engine_text.py`): `type|engine_text`, `program|engine_field:"name"`. The
msgids live in the frontend's catalogue (`languages/engine_msgids.py`), not in the widgets'; Django merges the
catalogues at runtime. Comparisons such as `program.type == "Balance"` keep the raw English. See the frontend
logbook entry of the same date.

## inhouse/historic/views.py, inhouse/pnl/views.py — limit messages as plurals (2026-12-06)

`ADDRESSES_LIMIT_ERROR` and `ADDRESSES_LIMIT_ERROR_APP` are now `ngettext_lazy` ("…up to %s address." /
"…addresses."), formatted with `% limit` (an int: a tuple raises "Plural value must be an integer"). The old
single msgid "…up to %s address(es)." forced bracket hacks or a colon-and-number form in most languages
(fluency decision E2, asastats_work/translations/DECISIONS-FLUENCY.md). Retranslated in all 14 languages.

## locale/*/LC_MESSAGES — fluency batch (2026-12-06)

Reviewed fluency edits in all 14 languages, applied together with the frontend's catalogues; see the frontend
logbook entry of the same date for the scope and what was left.

## inhouse/alerts/display.py, views.py — alert sentences and pushes translated (F7, 2026-12-06)

The alert sentence (`describe`, `disclosure`) was English everywhere: in the panel's rule list as well as in
the push body. Its pieces became gettext msgids: the subject phrases (`SENTENCES`, now `%(target)s`) and one
whole sentence per direction (`CROSSINGS`, "%(subject)s rises above %(amount)s"), so a language can put the
verb last (ja, ko, tr) instead of gluing `get_direction_display().lower()` between two pieces. The figures
keep their English formatting functions and `localized()` swaps the separators for the active language
(`plain_threshold`, the input's value, stays machine-readable). English output is unchanged.

The webhook path (`_notify_all`) has no request, so each rule's payload is built under
`translation.override(push_language(rule.user))`: `Profile.language` when it is an offered code, else
`settings.LANGUAGE_CODE`. A reader who never picked a language (profile "" = follow the browser) still gets
English pushes, because nothing records their browser's language; storing the language at push-subscribe time
would close that and needs a migration. The title stays "ASA Stats". `noticeadd` notices (frontend command)
are written by the operator and stay as typed. 12 msgids in all 14 languages, drafts/widgets/LANG/07.json in
the workspace.

## locale/*/LC_MESSAGES — fluency batch 25 remainder and single errors (2026-12-06)

Same batch as the frontend logbook entry of this date: the batch-25 terms reverted in dda705f re-applied as
substring edits (de "Transfer", nl "transfer", quotes in de/nl/pl/id/tr), plus single errors (uk P&L
"володіння"/"токени", pl alert devices sentence and swap error, nl/pt_BR/it/pl largest-holding singular, ko
quotes "무료로", id "Service worker", "Masuk bersih", tr "değeri hesaplanamadı" and the alerts list, zh
"项新变化"). Records: asastats_work/translations/drafts/fluency/LANG-a.json and LANG-b2.json.

## scripts/makemessages.py - Russian added to LANGUAGES (2026-12-08)

`ru` is in the list so the next full run keeps its catalogue, but Russian is not drafted or offered yet;
`locale/ru` was created with this script limited to `ru`, so the other catalogues were not rewrapped, and it stays
untracked until the draft is done (as the second-wave languages did). Plan and glossary:
asastats_work/translations/STYLE-GUIDE.md Part 6.

## inhouse/alerts, inhouse/pnl, inhouse/swapcore views — malformed requests and a failing engine (2026-12-10)

Found by the frontend's `config/tests/test_malformed_requests.py`; all were 500.

- alerts: subscribe, unsubscribe and the two device endpoints read the body with `text_body`; a body that isn't an
  object of texts, or a subscription longer than its columns, is 400. The signed webhooks are unchanged.
- pnl: removing a bundle asks the engine first. Before, the reader's row was deleted and then the engine failed, so
  the engine kept data nobody could reset. Now a failure answers 503 and keeps the row.
- swapcore: the assets and holdings panels answer 503 with "Values are unavailable.", which htmx swaps in.

## inhouse/historic/consumers.py — the websocket was open to anybody (2026-12-10)

**Security.** `HistoricView` checks the tier; the websocket it opens checked nothing. A signed-out client could connect
for any bundle and get the historic data that starts at Asastatser. "Process" also built the engine's path from the
`bundle` the browser sent, so it could POST to another engine endpoint with our key.

`connect` now applies the page's own gate (`_viewable_addresses`) before anything is read, and `_initiate_update` uses the
bundle of the socket's URL and its resolved addresses, not the browser's.

Also: `historic_reset`, `pnl_process` and `pnl_asset` no longer answer 500 while the engine is down.

Left for the user: `historic_reset` deletes on GET, and any reader of the tier may reset any bundle's data.

## inhouse/historic — private bundles and the reset (2026-12-10)

The websocket also applies `may_view_bundle`, as the frontend's `WidgetAccessMixin` now does for pages. `historic_reset`
is POST only, with the form's CSRF token: a GET that deletes can be fired by a link. Any Asastatser who may open a
bundle can still reset its data, since the data is shared and is processed again on request.

## inhouse/historic/static/historic/historic.js — every snapshot stopped half-loaded (2026-12-11)

Found by the frontend's new `functional_tests/test_historic_widget.py`. Since 2026-10-15 (`3aceb88` here and the
frontend's `606a45bf`) both this file and `consolidated.js`, on the same page, declared `snapshotFiat` and
`currencyLabel`. This file loads last, so its `snapshotFiat(elem)` took over, and `consolidated.js`, which calls it
with no argument, threw. `resetHistoric` died there on every snapshot: the currency switch and filter for it, the
copy buttons, the large NFT images and the scroll to the clicked asset never ran. Here they are now `historicFiat`
and `axisLabel`. The unit tests load each file alone, so they could not see it.

Also: the reset dialog's Close button did nothing (`emails.js` binds it on its own page only).

## inhouse/historic - NaN figures and English dates outside English (2026-12-11)

Reported by the user in Croatian with EUR: every figure of a snapshot read "NaN EUR".

- **NaN**: the scaffold's `.pricetip` gave the script its prices as `{{ data.total.priceusdc }}`, which a language with a
  decimal comma writes `5,25`. All of them but English, Chinese, Japanese and Korean. The attributes are `unlocalize`d and quoted now, the
  consolidated totals' too. The address pages already did this. It had been so since the languages came, but until
  `f8f40d1` `resetHistoric` died before rewriting the figures, so it showed only after the switch was pressed. The
  functional test ran in English alone.
- **Dates**: the engine writes the bars' labels and the snapshot's date in English ("Jul 2024", "7/24/2024"). The
  consumer now sends `extended_timestamps` with the charts, one per label, and `historic.js:withLocalDates` writes the
  labels with Intl in the page's language, in the engine's UTC. A label of a form it doesn't know, or a count that
  differs, is left alone: a new engine format needs a row in `BAR_LABELS`. The snapshot's date is Django's
  (`consumers._snapshot_date`). The candles followed the browser's language; Luxon's default locale is the page's now.
  English is as it was.
- `cur` and `dec6` wrote "en-US" figures on every language's page; they use the site's `numbers.js`.

## inhouse/historic, inhouse/nftgroups - two texts left in English (2026-12-11)

"Couldn't load this timestamp. Please try again." and, when taking an NFT out of a group would pass the page's limit,
"A page can hold ... grouped NFTs." were not marked for translation. The second uses the string `addItem` already had;
the first is new in all 15 catalogues, added by hand without makemessages, and not yet read by native readers.

## inhouse/historic/templates/historic/assets.html - text from the chain is escaped (2026-12-22)

The scaffold and the three batches were wrapped in `{% autoescape off %}`. Asset names, unit names, URLs, NFT titles and their
traits come from the chain, so whoever makes an asset writes them. A 53-byte asset URL and a 31-byte name arrived as working
HTML with htmx attributes: `<b hx-post=/accounts/logout/ hx-trigger=load>` would have logged the reader out. The site's CSP
blocks scripts, not that. Nothing in the parts needed the switch: the charts' JSON goes through `json_script`, and no value is
HTML. Old and new output were compared in English and French on the wire fixture, with an ampersand and an apostrophe in the
names: only the escaping and the links below differ.

The "Official URL" link used `asset.url`, which does not exist there, so its address was empty or a bare `https://`.
`tests/test_escaping.py` covers both.

## inhouse/historic/templates/historic/assets.html - five texts left in English (2026-12-22)

"Asset id", "Explorer", "... from", "Description:" and "... not evaluated" were not marked for translation. "Listed at" stood
before a marketplace's name and had been translated as a price in eleven languages; it is "Listed on" now, as on the site. The
site's catalogues already had all six, so their translations were copied into the 15 here, by hand without makemessages.
"Listed at" goes with the next makemessages.

## inhouse/swapcore/static/swap/swap.js:slippageWarning - a failed swap costs no fee (2026-12-22)

The advice under 0.1% ended with "and you pay the fee anyway". That is Ethereum's rule. On Algorand the node refuses a group
that a contract rejects: "A failed Smart Contract call to an ApprovalProgram is not a valid transaction, thus not written to the
blockchain" (https://dev.algorand.co/concepts/smart-contracts/avm/), and a fee is taken only from what is written. The clause
is gone, in English and in the 15 catalogues, where the first half stays as it was. An opt-in sent before the swap is a
transaction of its own and does cost its fee.

## locale/{es,ja,ru,uk}/LC_MESSAGES - eleven corrections (2026-12-22)

"Maximum sent" and "Minimum received" in the Ukrainian swap panel said that the amounts had already moved ("Максимум надіслано"), and
"farm yield" before an amount was a rate in Japanese. The others follow the glossary or the site's own texts; three Russian texts
still had "ты". Edited without makemessages, compiled with `msgfmt --check-format`, not read by native speakers.

## locale/uk/LC_MESSAGES/django.po - "What you paid" without a gender (2026-12-22)

"Скільки ти загалом заплатив" on the field for an own cost assumed a man; "сплачено" does not. The website's texts about the same field
changed on the same day. Edited without makemessages, not read by a native speaker.

## inhouse/historic/templates/historic/index.html, static/historic/historic.js - charts in the theme's colours (2026-12-23)

The page loads the website's `js/charttheme.js` before `js/consolidated.js`, which needs it since the same day. `mainHistoric` calls
`ChartTheme.follow` once, because `mainConsolidated` runs again with every snapshot and would add an observer each time. The text and
grid lines of the bars and candles follow the theme too; the colours of their data come from the engine and stay.
