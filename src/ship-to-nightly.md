---
title: Ship to Nightly faster
toc: false
---

# Ship to Nightly faster

How long a patch takes from "Land" in Phabricator to a shipped Nightly.

```js
import {inCohort, journeyOf, mergesOf, PUBLISH_HORIZON_S, statusOf, watermarksOf} from "./_journey.js";
import {collapsibleBlock, hiddenKeysState} from "./_legend.js";
import {metricsRow} from "./_metrics.js";
import {createTooltip} from "./_tooltip.js";
import {DAY_MS, formatWeekday, syncCharts} from "./_time-charts.js";
```

```js
const journeyRows = (await FileAttachment("data/nightly-journeys.parquet").parquet()).toArray();
const closureRows = (await FileAttachment("data/nightly-treestatus.parquet").parquet()).toArray();
```

```js
// The sources lag the present by different amounts, so each has its own watermark.
// A tile only counts the landings that had time to finish by the oldest of them.
const marks = watermarksOf(journeyRows);
const publishUntil = Math.min(marks.landoUntil, marks.commitMapsUntil);
const journeys = journeyRows.map((row) => journeyOf(row));
const secondsToDate = (seconds) => new Date(seconds * 1000);

const landings = journeys
  .map((journey) => ({
    kind: "landing",
    time: secondsToDate(journey.requested),
    journey,
    status: statusOf(journey, marks),
    publishCohort: inCohort(journey, publishUntil, PUBLISH_HORIZON_S)
  }))
  .sort((a, b) => a.time - b.time);
const merges = mergesOf(journeys).map((merge) => ({kind: "merge", time: secondsToDate(merge.merged), ...merge}));
const closures = closureRows
  .filter((row) => row.status === "closed" && row.end_s !== null)
  .map((row) => ({kind: "closure", time: secondsToDate(row.start_s), hours: (row.end_s - row.start_s) / 3600}));

const DATA_FIRST_DAY = d3.utcDay.floor(secondsToDate(d3.min(journeys, (journey) => journey.requested)));
const DATA_LAST_DAY = d3.utcDay.floor(secondsToDate(marks.landoUntil));
const dayAfter = (day) => new Date(+day + DAY_MS);
const inDomain = (domain, time) => time >= domain[0] && time < domain[1];
const DEFAULT_DAYS = 7;
const DEFAULT_FROM = new Date(Math.max(+DATA_FIRST_DAY, +DATA_LAST_DAY - (DEFAULT_DAYS - 1) * DAY_MS));
const DEFAULT_TO = DATA_LAST_DAY;
const publishCutoff = secondsToDate(publishUntil - PUBLISH_HORIZON_S);
const CUTOFFS = {
  publish: {date: publishCutoff, label: "Incomplete after"}
};
```

```js
const formatCount = (n) => Math.round(n).toLocaleString("en-US");
const formatPercent = (share) => `${Math.round(share * 1000) / 10}%`;
const formatDays = (days) => `${days.toFixed(1)}d`;
function formatWait(hours) {
  const seconds = Math.round(hours * 3600);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

const landingsOf = (items) => items.filter((item) => item.kind === "landing");
const settled = (items) => landingsOf(items).filter((landing) => landing.publishCohort && (landing.status === "shipped" || landing.status === "backed out"));
const closedHours = (items) => d3.sum(items.filter((item) => item.kind === "closure"), (item) => item.hours);

// Every tile counts its items by day: a landing by the day it was requested, a merge by
// the day it happened, a closure by the day it began.
const TOP_LINE = [
  {key: "landed", title: "Revisions landed", countless: true, format: formatCount, series: [{key: "landed", title: "revisions", value: (items) => landingsOf(items).length, color: "#8a4fb5"}]},
  {key: "merges", title: "Merges to main", countless: true, format: formatCount, series: [{key: "merges", title: "merges", value: (items) => items.filter((item) => item.kind === "merge").length, color: "#5b6abf"}]},
  {
    key: "closed",
    title: "Autoland tree closed",
    countless: true,
    format: formatWait,
    headline: {value: (items) => closedHours(items) / 24, format: formatDays},
    series: [{key: "closed", title: "closed", value: closedHours, color: "#b3202a"}]
  },
  {
    key: "backedout",
    title: "Revisions backed out",
    countless: true,
    cutoff: "publish",
    format: formatPercent,
    series: [{key: "backedout", title: "share", value: (items) => (settled(items).length ? settled(items).filter((landing) => landing.status === "backed out").length / settled(items).length : undefined), color: "#b3202a"}]
  },
  {
    key: "afternightly",
    title: "Backed out after a Nightly had published them",
    countless: true,
    format: formatCount,
    series: [{key: "afternightly", title: "revisions", value: (items) => landingsOf(items).filter(({journey}) => journey.backedOut && journey.published !== null && journey.published < journey.backout).length, color: "#7a1f26"}]
  }
];

const METRICS_TITLE = {chartKey: "chart-metrics", title: "Top line metrics"};
```

```js
// The tooltip is defined in the same cell as what uses it to filter by requester, as a
// cell may not depend on one that depends on it.
const tooltip = createTooltip({invalidation});
const blockCache = new Map();
```

```js
function itemsIn(domain, requester) {
  return [
    ...landings.filter((landing) => inDomain(domain, landing.time) && (!requester || landing.journey.requester === requester)),
    ...merges.filter((merge) => inDomain(domain, merge.time)),
    ...closures.filter((closure) => inDomain(domain, closure.time))
  ];
}

function metricsBlock(metrics, items, width, domain) {
  return metricsRow({
    items,
    metrics,
    domain,
    width,
    tooltip,
    dayLabel: formatWeekday,
    cutoffs: CUTOFFS
  });
}

function section(width, hidden, state, requester, domain) {
  const items = itemsIn(domain, requester);
  const block = (item) =>
    collapsibleBlock(item, {
      hidden,
      state,
      width,
      context: [width, +domain[0], +domain[1], requester],
      cache: blockCache,
      body: () => ({groups: null, content: metricsBlock(TOP_LINE, items, width, domain)})
    });
  const element = htl.html`<section class="sn-section">${[METRICS_TITLE].map(block)}</section>`;
  syncCharts(element, domain, (from, to) => setRange(d3.utcDay.floor(from), d3.utcDay.floor(new Date(Math.max(+from, +to - 1)))), tooltip);
  return element;
}
```

```js
// Limits the page to one requester, chosen here. It lists everyone, most landings first.
const requesterCounts = d3.rollups(landings, (group) => group.length, (landing) => landing.journey.requester).sort((a, b) => b[1] - a[1]);
const urlRequester = new URLSearchParams(window.location.search).get("requester");
const requesterInput = Inputs.select(new Map([["Everyone", ""], ...requesterCounts.map(([name, n]) => [`${name} (${n})`, name])]), {
  label: "Requested by",
  value: requesterCounts.some(([name]) => name === urlRequester) ? urlRequester : ""
});
const requester = Generators.input(requesterInput);
```

```js
// The days the charts show, from the date inputs, the presets or by dragging across a
// chart, and kept in the address as ?from= and ?to=. Both are days, so the last one
// is shown whole. The default is the last 7 days of data.
const dayParam = (name) => {
  const text = new URLSearchParams(window.location.search).get(name);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(text ?? "") ? new Date(`${text}T00:00:00Z`) : null;
  return day >= DATA_FIRST_DAY && day <= DATA_LAST_DAY ? day : null;
};
const dateInput = (label, value) => Inputs.date({label, value, min: DATA_FIRST_DAY, max: DATA_LAST_DAY});
const fromInput = dateInput("From", dayParam("from") ?? DEFAULT_FROM);
const toInput = dateInput("To", dayParam("to") ?? DEFAULT_TO);
const rangeFrom = Generators.input(fromInput);
const rangeTo = Generators.input(toInput);

const setRange = (from, to) => {
  for (const [input, day] of [[fromInput, from], [toInput, to]]) {
    input.value = day;
    input.dispatchEvent(new Event("input", {bubbles: true}));
  }
};
const presetButton = (days) => {
  const button = htl.html`<button type="button" class="bw-clear" title="The last ${days} day${days === 1 ? "" : "s"} of data">${days}d</button>`;
  button.onclick = () => setRange(new Date(Math.max(+DATA_FIRST_DAY, +DATA_LAST_DAY - (days - 1) * DAY_MS)), DATA_LAST_DAY);
  return button;
};
const presets = htl.html`<span class="sn-presets">${[1, 3, 7, 30, 90].map(presetButton)}</span>`;
const resetButton = htl.html`<button type="button" class="bw-clear" title="Show the days of the start again">Reset</button>`;
resetButton.onclick = () => setRange(DEFAULT_FROM, DEFAULT_TO);
```

```js
// [start, end) of the days chosen. Dates in the wrong order are put right.
const domain = (() => {
  const [first, last] = [rangeFrom ?? DEFAULT_FROM, rangeTo ?? DEFAULT_TO].sort((a, b) => a - b);
  return [first, dayAfter(last)];
})();
```

```js
resetButton.disabled = +domain[0] === +DEFAULT_FROM && +domain[1] === +dayAfter(DEFAULT_TO);
```

<div class="bw-filters"><div>${requesterInput}</div><div>${fromInput}${toInput}${presets}${resetButton}</div></div>

```js
{
  // Every parameter is always there, with its default when nobody chose, so that the
  // address says what the page shows.
  const params = new URLSearchParams(window.location.search);
  const isoDay = (day) => day.toISOString().slice(0, 10);
  params.set("requester", requester);
  params.set("from", isoDay(domain[0]));
  params.set("to", isoDay(new Date(+domain[1] - DAY_MS)));
  history.replaceState(null, "", `${window.location.pathname}?${params}${window.location.hash}`);
}
```

```js
// The keys of the collapsed charts. Every title writes them to this element, and the
// charts redraw when it changes.
const hiddenKeys = hiddenKeysState("sn-charts");
const hidden = Generators.input(hiddenKeys.input);
const {setHiddenKeys, setHidden} = hiddenKeys;
```

<div class="card" id="sn-charts">
  ${resize((width) => section(width, hidden, {setHidden, setHiddenKeys}, requester, domain))}
</div>

<style>
.bw-filters > div {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 0 2rem;
  margin: 0.25rem 0;
}
.bw-clear {
  margin-bottom: 0.4rem;
}
.sn-presets {
  display: inline-flex;
  gap: 0.4rem;
}
</style>
