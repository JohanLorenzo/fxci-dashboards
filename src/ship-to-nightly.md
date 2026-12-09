---
title: Ship to Nightly faster
toc: false
---

# Ship to Nightly faster

How long a patch takes from "Land" in Phabricator to a shipped Nightly.

```js
import {archiveAutolandUrl, archiveNightlyUrl, barOf, buildIdOf, closureSummary, durationsOf, hgEdgePushlogUrl, inCohort, journeyOf, matchesQuery, mergesOf, nightliesOf, parseBackouts, parseRevision, PUBLISH_HORIZON_S, quantile, STAGE_INFO, statusOf, UNMATCHED_AFTER_S, watermarksOf} from "./_journey.js";
import {journeyProfile} from "./_journey-profile.js";
import {openProfile} from "./_profiler.js";
import {attachPlotHover, createTooltip, timelineLink} from "./_tooltip.js";
import {chartBox, cutoffMarks, dateAxis, DAY_MS, formatWeekday, formatWeekdayTime, MARGINS, syncCharts} from "./_time-charts.js";
import {collapsibleBlock, hiddenKeysState, LEGEND_MARKERS} from "./_legend.js";
import {countOf, metricsRow} from "./_metrics.js";
import {segmentLines} from "./_candles.js";
import {barAt, countSteps, packRows} from "./_rows.js";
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

// The chart keeps the newest when there are too many to draw, so the order is by request.
const landings = journeys
  .map((journey) => {
    const durations = durationsOf(journey);
    return {
      kind: "landing",
      time: secondsToDate(journey.requested),
      journey,
      durations,
      bar: barOf(journey, marks),
      status: statusOf(journey, marks),
      publishCohort: inCohort(journey, publishUntil, PUBLISH_HORIZON_S)
    };
  })
  .sort((a, b) => a.time - b.time);
// The CI of a push is only final once it had time to finish, so the tiles count the pushes that had.
const ciFinal = (pushedAt) => pushedAt <= marks.treeherderUntil - PUBLISH_HORIZON_S;
const merges = mergesOf(journeys).map(({merged, ciDone, ...merge}) => ({kind: "merge", time: secondsToDate(merged), ci: ciDone === null ? null : ciDone - merged, final: ciFinal(merged), ...merge}));
const autolandPushes = [...new Map(journeys.filter((journey) => journey.autolandRev && journey.pushed !== null).map((journey) => [journey.autolandRev, journey])).values()].map((journey) => ({
  kind: "push",
  time: secondsToDate(journey.pushed),
  ci: journey.autolandCiDone === null ? null : journey.autolandCiDone - journey.pushed,
  final: ciFinal(journey.pushed)
}));
const nightlies = nightliesOf(journeys).map((nightly) => ({kind: "nightly", time: secondsToDate(nightly.started), ...nightly}));
const nightlyEnds = nightlies.filter(({published}) => published !== null).map((nightly) => ({...nightly, time: secondsToDate(nightly.published), end: true}));
const closures = closureRows
  .filter((row) => row.status === "closed" && row.end_s !== null)
  .map((row) => ({kind: "closure", time: secondsToDate(row.start_s), hours: (row.end_s - row.start_s) / 3600}));
const closedPeriods = closureRows
  .filter((row) => row.status === "closed")
  .map((row) => {
    const endS = row.end_s ?? marks.landoUntil;
    return {start: secondsToDate(row.start_s), end: secondsToDate(endS), startS: row.start_s, endS, tag: row.reason_tag, backouts: parseBackouts(row.backouts)};
  });

const DATA_FIRST_DAY = d3.utcDay.floor(secondsToDate(d3.min(journeys, (journey) => journey.requested)));
const DATA_LAST_DAY = d3.utcDay.floor(secondsToDate(marks.landoUntil));
const dayAfter = (day) => new Date(+day + DAY_MS);
const inDomain = (domain, time) => time >= domain[0] && time < domain[1];
const overlaps = (domain, landing) => landing.time < domain[1] && landing.bar.end * 1000 > +domain[0];

// ?revision=D343744 picks a landing. The days around it are shown, unless the address
// says which days to show.
const urlRevision = parseRevision(new URLSearchParams(window.location.search).get("revision"));
const pickedRevision = Mutable(urlRevision);
const pickRevision = (revision) => (pickedRevision.value = revision);
const focusLanding = landings.find((landing) => landing.journey.revision === urlRevision);
const focusDay = focusLanding ? d3.utcDay.floor(focusLanding.time) : null;
const clampDay = (day) => new Date(Math.min(+DATA_LAST_DAY, Math.max(+DATA_FIRST_DAY, +day)));
const DEFAULT_DAYS = 7;
const DEFAULT_FROM = focusDay ? clampDay(new Date(+focusDay - 3 * DAY_MS)) : new Date(Math.max(+DATA_FIRST_DAY, +DATA_LAST_DAY - (DEFAULT_DAYS - 1) * DAY_MS));
const DEFAULT_TO = focusDay ? clampDay(new Date(+focusDay + 3 * DAY_MS)) : DATA_LAST_DAY;
```

```js
const selectedLandings = landings.filter((landing) => landing.journey.revision === pickedRevision);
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
const shippedIn = (cohort) => (items) => landingsOf(items).filter((landing) => landing[cohort] && landing.status === "shipped");
const hoursOf = (seconds) => (seconds === undefined ? undefined : seconds / 3600);
const percentile = (cohort, key, share) => (items) => hoursOf(quantile(shippedIn(cohort)(items).map((landing) => landing.durations[key]), share));
const settled = (items) => landingsOf(items).filter((landing) => landing.publishCohort && (landing.status === "shipped" || landing.status === "backed out"));
const stagePair = (key, color) => [
  {key: "p50", title: "p50", value: percentile("publishCohort", key, 0.5), color: color[0]},
  {key: "p95", title: "p95", value: percentile("publishCohort", key, 0.95), color: color[1]}
];
const ciPercentile = (kind, share) => (items) => hoursOf(quantile(items.filter((item) => item.kind === kind && item.final && item.ci !== null).map((item) => item.ci), share));
const ciPair = (kind, color) => [
  {key: "p50", title: "p50", value: ciPercentile(kind, 0.5), color: color[0]},
  {key: "p95", title: "p95", value: ciPercentile(kind, 0.95), color: color[1]}
];
const BLUES = ["#86b4ea", "#2f74d0", "#163f7a"];
const closedHours = (items) => d3.sum(items.filter((item) => item.kind === "closure"), (item) => item.hours);

// Every tile counts its items by day: a landing by the day it was requested, a merge by
// the day it happened, a closure by the day it began.
const METRICS = [
  {
    key: "endtoend",
    title: "Land to published in a Nightly",
    span: 3,
    countless: true,
    cutoff: "publish",
    format: formatWait,
    series: [
      {key: "p50", title: "p50", value: percentile("publishCohort", "total", 0.5), color: BLUES[0]},
      {key: "p90", title: "p90", value: percentile("publishCohort", "total", 0.9), color: BLUES[1]},
      {key: "p99", title: "p99", value: percentile("publishCohort", "total", 0.99), color: BLUES[2]}
    ]
  },
  {
    key: "landed",
    title: "Revisions landed",
    countless: true,
    format: formatCount,
    series: [{key: "landed", title: "revisions", value: (items) => landingsOf(items).length, color: "#8a4fb5"}]
  },
  {key: "queue", title: "Waiting in the Lando queue", span: 2, countless: true, cutoff: "publish", format: formatWait, series: stagePair("queue", ["#b9b4aa", "#6b665e"])},
  {key: "ciautoland", title: "CI on autoland", span: 2, countless: true, cutoff: "ci", format: formatWait, series: ciPair("push", ["#e8b07a", "#c46a10"])},
  {key: "autoland", title: "On autoland until merged to main", span: 2, countless: true, cutoff: "publish", format: formatWait, series: stagePair("autoland", ["#f1c27d", "#d98324"])},
  {key: "cimain", title: "CI on main", span: 2, countless: true, cutoff: "ci", format: formatWait, series: ciPair("merge", ["#e58aa6", "#b5365e"])},
  {key: "waiting", title: "Merged to main until its Nightly starts", span: 2, countless: true, cutoff: "publish", format: formatWait, series: stagePair("waiting", ["#f0a8bd", "#c2476f"])},
  {key: "build", title: "Nightly build and publish", span: 2, countless: true, cutoff: "publish", format: formatWait, series: stagePair("build", ["#9fb6e8", "#5b6abf"])},
  {
    key: "pernightly",
    title: "Revisions per Nightly",
    span: 2,
    countless: true,
    format: formatCount,
    points: {
      of: (items) => items.filter((item) => item.kind === "nightly" && item.end).map((nightly) => ({time: nightly.time, value: nightly.landed, nightly})),
      color: "#1b8a9e"
    }
  },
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

const TOP_LINE_KEYS = ["landed", "merges", "closed", "backedout", "afternightly"];
const TOP_LINE = METRICS.filter(({key}) => TOP_LINE_KEYS.includes(key));
const CHART_BLOCKS = METRICS.filter(({key}) => !TOP_LINE_KEYS.includes(key)).map((metric) => ({chartKey: `metric-${metric.key}`, title: metric.title, metric}));

const publishCutoff = secondsToDate(publishUntil - PUBLISH_HORIZON_S);
const ciCutoff = secondsToDate(marks.treeherderUntil - PUBLISH_HORIZON_S);
const CUTOFFS = {
  publish: {date: publishCutoff, label: "Incomplete after"},
  ci: {date: ciCutoff, label: "CI incomplete after"}
};
const METRICS_TITLE = {chartKey: "chart-metrics", title: "Top line metrics"};
const E2E_TITLE = {chartKey: "chart-endtoend", title: "From Land to a shipped Nightly"};
const MAX_BARS = 30000;
const MAX_MARKED = 300;
const MATCH_COLOR = "#0a84ff";
const SEARCH_PAUSE_MS = 250;
```

```js
// The tooltip is defined in the same cell as what uses it to filter by requester, as a
// cell may not depend on one that depends on it.
const tooltip = createTooltip({invalidation});
const blockCache = new Map();
const TREEHERDER_URL = "https://treeherder.mozilla.org";
const TREESTATUS_LOG_URL = "https://lando.moz.tools/treestatus/firefox-autoland/logs";
const external = (href, text) => htl.html`<a href="${href}" target="_blank" rel="noopener">${text}</a>`;

const BACKOUT_COLOR = "#b3202a";
const STAGE_LINK_TO = {
  lando: ({journey}) => ["→ Lando", `https://lando.moz.tools/D${journey.revision}/`],
  ciAutoland: ({journey}) => journey.autolandRev && ["→ Treeherder", `${TREEHERDER_URL}/jobs?repo=autoland&revision=${journey.autolandRev}`],
  ciMain: ({journey}) => journey.centralRev && ["→ Treeherder", `${TREEHERDER_URL}/jobs?repo=mozilla-central&revision=${journey.centralRev}`]
};
const stageLink = (key) => (landing) => {
  const target = STAGE_LINK_TO[key]?.(landing);
  return target ? external(target[1], target[0]) : null;
};
const hoursText = (seconds) => formatWait(seconds / 3600);
const STAGE_LINES = STAGE_INFO.map((stage) => ({...stage, applies: ({bar}) => bar.times[stage.key] !== undefined, link: stageLink(stage.key)}));

// The profile is built when the link is clicked, and the profiler is opened inside the
// click, which is the only time a browser lets a page open a window.
const journeyLink = ({journey}) =>
  timelineLink("→ Journey in the Firefox Profiler", () => openProfile(() => journeyProfile(journey, {marks, closures: closureRows})), `D${journey.revision}-journey.json`);

function requesterLink(name) {
  const link = htl.html`<a href="#" title="Show only the landings of ${name}">${name}</a>`;
  link.addEventListener("click", (event) => {
    event.preventDefault();
    document.dispatchEvent(new CustomEvent("sn-requester", {detail: name}));
    tooltip.hide();
  });
  return link;
}

function backoutLine({journey}) {
  const reached = journey.published !== null && journey.published < journey.backout;
  return htl.html`<span class="bw-tt-blocked"><b>Backed out</b> ${formatWeekdayTime(secondsToDate(journey.backout))}, ${hoursText(journey.backout - journey.pushed)} after it was on autoland, by ${journey.backoutBy}${reached ? ", after a Nightly had published it" : ""}</span>`;
}

function outcomeLine({durations, status}) {
  if (status === "shipped") return htl.html`<span><b>${hoursText(durations.total)}</b> from Land to published</span>`;
  if (status === "unmatched") return htl.html`<span>No Nightly has taken it, more than ${UNMATCHED_AFTER_S / 86400} days later</span>`;
  return htl.html`<span>Still on its way</span>`;
}

function landingLines(landing, linkRequester = true) {
  const {journey, status} = landing;
  return htl.html`<span class="bw-tt-links"><b>${external(`https://phabricator.services.mozilla.com/D${journey.revision}`, `D${journey.revision}`)}</b>${journey.bug ? [" · ", external(`https://bugzilla.mozilla.org/show_bug.cgi?id=${journey.bug}`, `bug ${journey.bug}`)] : ""}</span>
    <span>land requested ${formatWeekdayTime(landing.time)}</span>
    <div class="bw-tt-links">by ${linkRequester ? requesterLink(journey.requester) : journey.requester}${journey.stack.size > 1 ? `, revision ${journey.stack.index + 1} of a stack of ${journey.stack.size}` : ""}</div>
    ${status === "backed out" ? backoutLine(landing) : outcomeLine(landing)}
    <div class="bw-tt-sep"></div>
    ${segmentLines(STAGE_LINES, {durations: landing.bar.times, subject: landing, format: formatWait})}
    ${journey.queueClosed ? htl.html`<span class="bw-tt-pool">autoland was closed for ${hoursText(journey.queueClosed)} of the Lando queue</span>` : ""}
    ${journey.autolandClosed ? htl.html`<span class="bw-tt-pool">autoland was closed for ${hoursText(journey.autolandClosed)} of the time on autoland</span>` : ""}
    ${journey.failedAttempts ? htl.html`<span class="bw-tt-pool">${countOf(journey.failedAttempts, "attempt")} to land it failed before</span>` : ""}
    ${autolandBuildLines(journey)}
    <div class="bw-tt-sep"></div>
    <div class="bw-tt-links">${journeyLink(landing)}</div>`;
}

const buildIdOut = (buildId, url) => external(url, buildId);

function nightlyBuildLines({buildId}) {
  if (!buildId) return "";
  return htl.html`<span class="bw-tt-pool">${buildIdOut(buildId, archiveNightlyUrl(buildId))}</span>`;
}

function autolandBuildLines({autolandRev, pushed}) {
  if (!autolandRev || pushed === null) return "";
  const buildId = buildIdOf(pushed);
  return htl.html`<span class="bw-tt-pool">${buildIdOut(buildId, archiveAutolandUrl(buildId, autolandRev))}</span>`;
}

function nightlyLines({started, published, landed, end, buildId, centralRev}) {
  const revisions = countOf(landed, "revision");
  return htl.html`${landed ? htl.html`<span><b>${centralRev ? external(hgEdgePushlogUrl("mozilla-central", centralRev), revisions) : revisions}</b> published in it</span>` : ""}
    <span><b>${end ? "Nightly published" : "Nightly started"}</b></span>
    <span>${formatWeekdayTime(secondsToDate(end ? published : started))}</span>
    ${published !== null ? htl.html`<span class="bw-tt-pool">${end ? `${hoursText(published - started)} after it started` : `published ${hoursText(published - started)} later`}</span>` : ""}
    <div class="bw-tt-sep"></div>
    ${nightlyBuildLines({buildId})}
    ${centralRev ? htl.html`<div class="bw-tt-links">${external(`${TREEHERDER_URL}/jobs?repo=mozilla-central&revision=${centralRev}`, "→ Treeherder, its push")}</div>` : ""}`;
}

function mergeLines({rev, time, by, landed}) {
  return htl.html`<span><b>Merged to main</b></span>
    <span>${formatWeekdayTime(time)}</span>
    <span class="bw-tt-pool">${by ? `by ${by}, ` : ""}${countOf(landed, "revision")} from autoland</span>
    <div class="bw-tt-sep"></div>
    <div class="bw-tt-links">${external(`${TREEHERDER_URL}/jobs?repo=mozilla-central&revision=${rev}`, "→ Treeherder, its push")}</div>`;
}

function revisionLink(revision) {
  const link = htl.html`<a href="?revision=D${revision}">D${revision}</a>`;
  link.addEventListener("click", (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    document.dispatchEvent(new CustomEvent("sn-revision", {detail: revision}));
    tooltip.hide();
  });
  return link;
}
const MAX_LISTED = 6;

const autolandPush = (rev) => `${TREEHERDER_URL}/jobs?repo=autoland&revision=${rev}`;
const shortRev = (rev) => rev.slice(0, 12);
const backoutLinks = ({broken, fix}) =>
  htl.html`<div class="bw-tt-links">${external(autolandPush(broken), shortRev(broken))} backed out${fix ? [" by ", external(autolandPush(fix), shortRev(fix))] : ""}</div>`;

function closureLines({startS, endS, start, tag, backouts}) {
  const {requested, longestWait, backedOut} = closureSummary(journeys, startS, endS);
  return htl.html`<span><b>Autoland closed</b>${tag ? `, ${tag.replaceAll("_", " ")}` : ""}</span>
    <span>${formatWeekdayTime(start)}, for ${hoursText(endS - startS)}</span>
    ${requested ? htl.html`<span class="bw-tt-pool">${countOf(requested, "revision")} asked to land during it${longestWait ? `, the longest waited ${hoursText(longestWait)} in the Lando queue` : ""}</span>` : ""}
    ${backedOut.length ? htl.html`<div class="bw-tt-links">backed out during it: ${backedOut.slice(0, MAX_LISTED).map(revisionLink)}${backedOut.length > MAX_LISTED ? ` and ${backedOut.length - MAX_LISTED} more` : ""}</div>` : ""}
    ${backouts.length ? htl.html`<div class="bw-tt-sep"></div><span class="bw-tt-pool">On Treeherder</span>${backouts.map(backoutLinks)}` : ""}
    <div class="bw-tt-sep"></div>
    <div class="bw-tt-links">${external(TREESTATUS_LOG_URL, "→ Lando, the tree status log")}</div>`;
}
```

```js
function itemsIn(domain, requester) {
  return [
    ...landings.filter((landing) => inDomain(domain, landing.time) && (!requester || landing.journey.requester === requester)),
    ...merges.filter((merge) => inDomain(domain, merge.time)),
    ...nightlyEnds.filter((nightly) => inDomain(domain, nightly.time)),
    ...autolandPushes.filter((push) => inDomain(domain, push.time)),
    ...closures.filter((closure) => inDomain(domain, closure.time))
  ];
}

function metricsBlock(metrics, items, width, domain, {titled = true, inset, headline = true, axes = false, describePoint} = {}) {
  return metricsRow({
    items,
    metrics,
    domain,
    width,
    tooltip,
    noun: "item",
    dayLabel: formatWeekday,
    cutoffs: CUTOFFS,
    titled,
    headline,
    axes,
    inset,
    describePoint
  });
}

// How a landing ends is part of what its bar says: it was backed out before or after it was
// merged to main, or it is still on its way and is drawn up to the last thing recorded. The
// mark of each is what the chart draws at the end and the legend shows. A landing that a
// Nightly published ends at the line of that Nightly, so it has no mark of its own.
const MAIN_BACKOUT_COLOR = "#7a1f26";
const END_KINDS = [
  {key: "end-backed-out-autoland", kind: "backed out on autoland", title: "was backed out while it was on autoland, a red bar", mark: {symbol: "cross", r: 5, stroke: BACKOUT_COLOR, strokeWidth: 2}},
  {key: "end-backed-out-main", kind: "backed out on main", title: "was backed out after it was merged to main, a dark red bar", mark: {symbol: "times", r: 5, stroke: MAIN_BACKOUT_COLOR, strokeWidth: 2}},
  {key: "end-open", kind: "open", title: "still on its way, drawn up to what is recorded", mark: {r: 3, fill: "white", stroke: "currentColor"}}
];
const BACKED_OUT_BARS = {
  "backed out on autoland": {key: "red-autoland", color: BACKOUT_COLOR},
  "backed out on main": {key: "red-main", color: MAIN_BACKOUT_COLOR}
};
const swatch = ({key, title, color}) => ({key, title, marker: () => LEGEND_MARKERS.swatch(color, 0.8)});
const CLOSURES_KEY = "closures";
const NIGHTLY_KEY = "nightly-starts";
const MERGE_KEY = "merges-to-main";
const IN_FLIGHT_KEY = "in-flight";
const PUBLISHED_KEY = "nightly-ends";
const MARKS = {
  merge: {key: MERGE_KEY, row: 1, color: "#8a4fb5", opacity: 0.4, width: 1},
  nightly: {key: NIGHTLY_KEY, row: 2, color: "#1b8a9e", opacity: 0.6, width: 1.5},
  published: {key: PUBLISHED_KEY, row: 3, color: "#5b6abf", opacity: 0.6, width: 1.5}
};
const MARK_ITEMS = new Map([
  [MARKS.merge, merges],
  [MARKS.nightly, nightlies],
  [MARKS.published, nightlyEnds]
]);
const closuresIn = ([from, to]) =>
  closedPeriods
    .filter(({start, end}) => start < to && end > from)
    .map(({start, end}) => ({start: new Date(Math.max(+start, +from)), end: new Date(Math.min(+end, +to))}));
const timelineGroups = () => [
  {title: "Stage", entries: STAGE_INFO.map(swatch)},
  {
    title: "Over time",
    entries: [
      {key: CLOSURES_KEY, title: "autoland was closed", marker: () => LEGEND_MARKERS.swatch(BACKOUT_COLOR, 0)},
      {key: MERGE_KEY, title: "a merge to main", marker: () => LEGEND_MARKERS.rule(MARKS.merge.color, MARKS.merge.opacity)},
      {key: NIGHTLY_KEY, title: "a Nightly started", marker: () => LEGEND_MARKERS.rule(MARKS.nightly.color, MARKS.nightly.opacity)},
      {key: PUBLISHED_KEY, title: "a Nightly was published", marker: () => LEGEND_MARKERS.rule(MARKS.published.color, MARKS.published.opacity)},
      {key: IN_FLIGHT_KEY, title: "landings in flight", marker: () => LEGEND_MARKERS.line("currentColor")}
    ]
  },
  {title: "A bar ends when it", entries: END_KINDS.map(({key, title, mark}) => ({key, title, marker: () => LEGEND_MARKERS.symbol(mark)}))}
];
const STAGE_KEYS = new Set(STAGE_INFO.map(({key}) => key));
const TIMELINE_HIDDEN_BY_DEFAULT = timelineGroups()
  .flatMap(({entries}) => entries.map(({key}) => key))
  .filter((key) => !STAGE_KEYS.has(key))
  .map((key) => `${E2E_TITLE.chartKey}:${key}`);

function showBar(event, point, chartRect) {
  if (point.marker) {
    const lines = point.marker.kind === "nightly" ? nightlyLines(point.marker) : mergeLines(point.marker);
    if (tooltip.open(event, point.marker, lines)) tooltip.hideRing();
    return;
  }
  if (point.band) {
    if (tooltip.open(event, point.band, closureLines(point.band))) tooltip.hideRing();
    return;
  }
  if (!tooltip.open(event, point.item, landingLines(point.item))) return;
  tooltip.showRing(chartRect, point, 12);
}

// The rows share ROWS_HEIGHT pixels, as thick as they can be within these limits.
const ROWS_HEIGHT = 640;
const ROW_MIN = 1;
const ROW_MAX = 8;
const STRIP_ROW = 8;
const STRIP_ROWS = 4;
const STRIP = STRIP_ROW * STRIP_ROWS;
const TIMELINE_LEFT = 60;
const HIT_REACH = 3;
const MARKER_REACH = 4;
const RULE_MIN_GAP = 16;

// The marker within reach of a time, the nearest if there are several.
function nearestMarker(markers, time, reach) {
  let nearest = null;
  let nearestGap = reach;
  for (const marker of markers) {
    const gap = Math.abs(+marker.time - time);
    if (gap <= nearestGap) [nearest, nearestGap] = [marker, gap];
  }
  return nearest;
}

// A vertical line at each time from y1 to y2, as one path.
function verticalLines(times, y1, y2, {color, opacity, width}) {
  const points = times.flatMap((time) => [{time, y: y1}, {time, y: y2}, {time, y: null}]);
  return Plot.line(points, {x: "time", y: "y", stroke: color, strokeOpacity: opacity, strokeWidth: width});
}

// Each landing is a bar from when it was requested to where it ends, on the time axis, in a
// row of its own that no other landing is in at the same time, so how many rows are filled at
// a moment is how many landings are on their way. The line says it exactly. The stages, with
// the CI of the pushes among them, are what the bar is made of, and what autoland being closed
// and a merge to main or a Nightly starting do to all the landings at once is the same moment
// in each row. A bar is a line for each stage, so only the most recent are drawn.
function timelineChart({shown, width, hidden, domain}) {
  const landed = shown.filter(({bar}) => bar.end > bar.start);
  const bars = landed.slice(-MAX_BARS);
  const startOf = ({bar}) => bar.start;
  const endOf = ({bar}) => bar.end;
  const rows = packRows(bars, {startOf, endOf});
  const rowCount = Math.max(1, rows.length);
  const plotHeight = Math.round(Math.min(ROW_MAX * rowCount, Math.max(ROW_MIN * rowCount, ROWS_HEIGHT)));
  const pitch = plotHeight / rowCount;
  const height = MARGINS.top + STRIP + plotHeight + MARGINS.bottom;
  const carpetTop = MARGINS.top + STRIP;
  const carpetBottom = carpetTop + plotHeight;
  const [from, to] = [+domain[0], +domain[1]];
  const msPerPx = (to - from) / (width - TIMELINE_LEFT - MARGINS.right);
  const clamp = (seconds) => Math.min(to, Math.max(from, seconds * 1000));
  const within = (seconds) => seconds * 1000 >= from && seconds * 1000 <= to;

  const stages = STAGE_INFO.filter(({key}) => !hidden.has(key));
  const barHeight = pitch;
  const markScale = Math.min(1, Math.max(0.4, pitch / 5));
  const sizeOf = (mark) => mark.r * markScale;
  const rowY = (index) => index + 0.5;
  const entries = rows.flatMap((row, index) => row.map((landing) => ({landing, index})));
  const matched = entries.filter(({landing}) => found.has(landing)).slice(-MAX_MARKED);
  const chosen = new Set(selectedLandings);
  const picked = entries.filter(({landing}) => chosen.has(landing));
  const dimmed = matched.length > 0;

  const run = (key, index, start, end) =>
    end * 1000 <= from || start * 1000 >= to ? [] : [{t: clamp(start), key, y: rowY(index)}, {t: clamp(end), key, y: rowY(index)}, {t: null, key, y: null}];
  const stagePoints = (list) => list.flatMap(({landing, index}) => landing.bar.spans.filter(({key}) => !hidden.has(key)).flatMap(({key, start, end}) => run(BACKED_OUT_BARS[landing.bar.kind]?.key ?? key, index, start, end)));
  const halo = (list, color) => Plot.line(list.flatMap(({landing, index}) => run("", index, landing.bar.start, landing.bar.end)), {x: "t", y: "y", stroke: color, strokeWidth: barHeight + 4, strokeOpacity: 0.9, strokeLinecap: "butt"});
  const endMarks = (list, opacity) =>
    END_KINDS.filter(({key}) => !hidden.has(key)).map(({kind, mark}) => {
      const points = list.filter(({landing}) => landing.bar.kind === kind && within(landing.bar.end)).map(({landing, index}) => ({t: landing.bar.end * 1000, y: rowY(index)}));
      return Plot.dot(points, {x: "t", y: "y", ...mark, r: sizeOf(mark), strokeWidth: Math.max(1, (mark.strokeWidth ?? 1.5) * markScale), opacity});
    });

  const stripY = (row) => rowCount + (STRIP - (row + 0.5) * STRIP_ROW) / pitch;
  const stripHalf = 3 / pitch;
  const closed = hidden.has(CLOSURES_KEY) ? [] : closuresIn(domain);
  const marked = Object.values(MARKS)
    .filter(({key}) => !hidden.has(key))
    .map((mark) => ({...mark, items: MARK_ITEMS.get(mark).filter(({time}) => inDomain(domain, time))}));
  const stageOptions = {x: "t", y: "y", z: "key", stroke: "key", strokeWidth: barHeight, strokeLinecap: "butt"};
  const paintedColors = [...STAGE_INFO, ...Object.values(BACKED_OUT_BARS)];

  const plot = Plot.plot({
    width,
    height,
    marginTop: carpetTop,
    marginBottom: MARGINS.bottom,
    marginLeft: TIMELINE_LEFT,
    marginRight: MARGINS.right,
    x: dateAxis(domain, width),
    y: {domain: [0, rowCount], grid: true, label: "↑ in flight"},
    color: {domain: paintedColors.map(({key}) => key), range: paintedColors.map(({color}) => color)},
    marks: [
      Plot.ruleY([0], {strokeOpacity: 0.3}),
      ...cutoffMarks(domain, {...CUTOFFS.publish, y: rowCount, dy: 12}),
      ...(dimmed ? [halo(matched, MATCH_COLOR)] : []),
      ...(picked.length ? [halo(picked, BACKOUT_COLOR)] : []),
      Plot.line(stagePoints(entries), {...stageOptions, strokeOpacity: dimmed ? 0.2 : 1}),
      ...(dimmed ? [Plot.line(stagePoints(matched), stageOptions)] : []),
      ...(closed.length
        ? [
            Plot.rectX(closed, {x1: "start", x2: "end", fill: BACKOUT_COLOR, fillOpacity: 0.1}),
            Plot.line(closed.flatMap(({start, end}) => [{t: start, y: stripY(0)}, {t: end, y: stripY(0)}, {t: null, y: null}]), {x: "t", y: "y", stroke: BACKOUT_COLOR, strokeOpacity: 0.85, strokeWidth: STRIP_ROW - 3, strokeLinecap: "butt"})
          ]
        : []),
      ...marked.flatMap(({items, row, ...style}) => {
        const times = items.map(({time}) => time);
        const sparse = (width - TIMELINE_LEFT - MARGINS.right) / Math.max(1, times.length) >= RULE_MIN_GAP;
        return [...(sparse ? [verticalLines(times, 0, rowCount, style)] : []), verticalLines(times, stripY(row) - stripHalf, stripY(row) + stripHalf, {...style, opacity: 1, width: 2})];
      }),
      ...(hidden.has(IN_FLIGHT_KEY) ? [] : [Plot.line(countSteps(bars, {from: from / 1000, to: to / 1000, startOf, endOf}), {x: ({time}) => time * 1000, y: "count", curve: "step-after", stroke: "currentColor", strokeWidth: 1.25})]),
      ...(stages.length ? [...endMarks(entries, dimmed ? 0.25 : 1), ...(dimmed ? endMarks(matched, 1) : [])] : [])
    ]
  });

  const find = (px, py) => {
    if (px < TIMELINE_LEFT || px > width - MARGINS.right || py < MARGINS.top || py > carpetBottom) return null;
    const time = from + (px - TIMELINE_LEFT) * msPerPx;
    const closureAt = () => {
      const band = closed.length ? closedPeriods.find(({start, end}) => +start <= time && time < +end) : null;
      return band ? {band, x: px, y: py} : null;
    };
    if (py < carpetTop) {
      const row = Math.floor((py - MARGINS.top) / STRIP_ROW);
      if (row === 0) return closureAt();
      const marker = nearestMarker(marked.find((mark) => mark.row === row)?.items ?? [], time, MARKER_REACH * msPerPx);
      return marker && {marker, x: px, y: py};
    }
    const index = Math.floor((carpetBottom - py) / pitch);
    const landing = stages.length && rows[index] ? barAt(rows[index], time / 1000, (HIT_REACH * msPerPx) / 1000, {startOf, endOf}) : null;
    return landing ? {item: landing, x: px, y: carpetBottom - (index + 0.5) * pitch} : closureAt();
  };
  attachPlotHover(tooltip, plot, find, showBar);

  const cut = landed.length - bars.length;
  return htl.html`${chartBox(plot, height, {left: TIMELINE_LEFT})}${cut ? htl.html`<p class="bw-note">Only the ${formatCount(MAX_BARS)} most recent are drawn, of ${formatCount(landed.length)}.</p>` : ""}`;
}

function section(width, hidden, state, requester, domain) {
  const items = itemsIn(domain, requester);
  const shown = landings.filter((landing) => overlaps(domain, landing) && (!requester || landing.journey.requester === requester));
  const none = () => htl.html`<p class="bw-note">No revisions in this range.</p>`;
  const bodies = {
    "chart-endtoend": {
      groups: () => (shown.length ? timelineGroups() : null),
      draw: (ownHidden) => (shown.length ? timelineChart({shown, width, hidden: ownHidden, domain}) : none())
    },
    "chart-metrics": {groups: () => null, draw: () => metricsBlock(TOP_LINE, items, width, domain)},
    ...Object.fromEntries(CHART_BLOCKS.map(({chartKey, metric}) => [chartKey, {groups: () => null, draw: () => metricsBlock([metric], items, width, domain, {titled: false, headline: false, axes: true, inset: {left: TIMELINE_LEFT, right: MARGINS.right}, describePoint: ({nightly}) => nightlyLines(nightly)})}]))
  };
  const block = (item) =>
    collapsibleBlock(item, {
      hidden,
      state,
      width,
      context: [width, +domain[0], +domain[1], requester, ...(item.chartKey === E2E_TITLE.chartKey ? [search, pickedRevision] : [])],
      cache: blockCache,
      body: ({chartKey}, ownHidden) => ({groups: bodies[chartKey].groups(), content: bodies[chartKey].draw(ownHidden)})
    });
  const element = htl.html`<section class="sn-section">${[METRICS_TITLE, E2E_TITLE, ...CHART_BLOCKS].map(block)}</section>`;
  syncCharts(element, domain, (from, to) => setRange(d3.utcDay.floor(from), d3.utcDay.floor(new Date(Math.max(+from, +to - 1)))), tooltip);
  return element;
}
```

<style>
.bw-note {
  margin: 1rem 0 0;
  color: var(--theme-foreground-muted, #888);
}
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
.sn-search-count {
  margin-bottom: 0.4rem;
  color: var(--theme-foreground-muted, #888);
}
.sn-presets {
  display: inline-flex;
  gap: 0.4rem;
}
.sn-banner-close {
  position: absolute;
  top: 0.2rem;
  right: 0.4rem;
  padding: 0 0.3rem;
  border: 0;
  background: none;
  font-size: 1.3rem;
  line-height: 1.2;
  color: var(--theme-foreground-muted, #888);
  cursor: pointer;
}
.sn-banner {
  position: relative;
  margin: 0.75rem 0;
  padding: 0.6rem 0.9rem;
  border: 1px solid var(--theme-foreground-faintest, #ddd);
  border-radius: 6px;
}
.sn-banner span,
.sn-banner div {
  display: block;
}
.sn-banner .bw-tt-links a {
  display: inline;
  margin-right: 0.6em;
}
.sn-banner .bw-tt-sep {
  margin: 4px 0;
  border-top: 1px solid var(--theme-foreground-faintest, #ddd);
}
.sn-banner .bw-swatch {
  display: inline-block;
  width: 10px;
  height: 10px;
  margin-right: 6px;
  border-radius: 2px;
}
.sn-banner .bw-tt-blocked {
  color: #b3202a;
}
.sn-banner .bw-tt-pool {
  color: var(--theme-foreground-muted, #888);
}
</style>

```js
// What to look for among the revisions: a D number, a bug, a requester, or the start of a
// git or hg revision. The bars of the ones that match are outlined, once typing pauses.
const searchBox = Inputs.text({
  label: "Search",
  placeholder: "D number, bug, requester, git or hg revision",
  value: new URLSearchParams(window.location.search).get("search") ?? "",
  width: 420,
  autocomplete: "off",
  spellcheck: false
});
const searchState = Object.assign(document.createElement("div"), {value: searchBox.value.trim()});
{
  let timer;
  searchBox.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      searchState.value = searchBox.value.trim();
      searchState.dispatchEvent(new Event("input"));
    }, SEARCH_PAUSE_MS);
  });
  invalidation.then(() => clearTimeout(timer));
}
const search = Generators.input(searchState);
const searchCount = htl.html`<span class="sn-search-count"></span>`;
```

```js
const matched = search ? landings.filter(({journey}) => matchesQuery(journey, search)) : [];
const found = new Set(matched);
```

```js
// Among the days and the requester shown, and beyond them.
{
  const here = matched.filter((landing) => overlaps(domain, landing) && (!requester || landing.journey.requester === requester));
  const away = matched.length - here.length;
  const count = countOf(here.length, "match", "matches");
  searchCount.textContent = !search ? "" : !matched.length ? "No match" : `${count}${here.length > MAX_MARKED ? `, the ${MAX_MARKED} newest circled` : ""}${away ? `, ${away} elsewhere` : ""}`;
}
```

```js
// Limits the page to one requester, chosen here or by clicking a name in a tooltip. It
// lists everyone, most landings first.
const requesterCounts = d3.rollups(landings, (group) => group.length, (landing) => landing.journey.requester).sort((a, b) => b[1] - a[1]);
const urlRequester = new URLSearchParams(window.location.search).get("requester");
const requesterInput = Inputs.select(new Map([["Everyone", ""], ...requesterCounts.map(([name, n]) => [`${name} (${n})`, name])]), {
  label: "Requested by",
  value: requesterCounts.some(([name]) => name === urlRequester) ? urlRequester : ""
});
const requester = Generators.input(requesterInput);
const chooseRequester = ({detail}) => {
  requesterInput.value = detail;
  requesterInput.dispatchEvent(new Event("input", {bubbles: true}));
};
document.addEventListener("sn-requester", chooseRequester);
invalidation.then(() => document.removeEventListener("sn-requester", chooseRequester));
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
// Picks the revision of a link in a tooltip without leaving the page, and shows the days
// around it if it is not among the ones shown.
{
  const pick = ({detail: revision}) => {
    const params = new URLSearchParams(window.location.search);
    params.set("revision", `D${revision}`);
    history.replaceState(null, "", `${window.location.pathname}?${params}${window.location.hash}`);
    pickRevision(revision);
    const landing = landings.find((candidate) => candidate.journey.revision === revision);
    if (landing && !inDomain(domain, landing.time)) {
      const day = d3.utcDay.floor(landing.time);
      setRange(clampDay(new Date(+day - 3 * DAY_MS)), clampDay(new Date(+day + 3 * DAY_MS)));
    }
  };
  document.addEventListener("sn-revision", pick);
  invalidation.then(() => document.removeEventListener("sn-revision", pick));
}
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

<div class="bw-filters"><div>${searchBox}${searchCount}</div><div>${requesterInput}</div><div>${fromInput}${toInput}${presets}${resetButton}</div></div>

```js
{
  // Every parameter is always there, with its default when nobody chose, so that the
  // address says what the page shows.
  const params = new URLSearchParams(window.location.search);
  const isoDay = (day) => day.toISOString().slice(0, 10);
  params.set("search", search);
  params.set("requester", requester);
  params.set("from", isoDay(domain[0]));
  params.set("to", isoDay(new Date(+domain[1] - DAY_MS)));
  history.replaceState(null, "", `${window.location.pathname}?${params}${window.location.hash}`);
}
```

```js
// The landing that ?revision= picks, with what a tooltip says about it, until it is closed.
{
  const close = htl.html`<button type="button" class="sn-banner-close" title="Close" aria-label="Close">×</button>`;
  close.onclick = () => {
    const params = new URLSearchParams(window.location.search);
    params.delete("revision");
    history.replaceState(null, "", `${window.location.pathname}?${params}${window.location.hash}`);
    pickRevision(null);
  };
  const card = (content) => htl.html`<div class="sn-banner">${close}${content}</div>`;
  // Something is always displayed, as what a cell showed before stays if it shows nothing.
  display(
    selectedLandings.length
      ? card(selectedLandings.map((landing, index) => htl.html`${index ? htl.html`<div class="bw-tt-sep"></div>` : ""}${landingLines(landing, false)}`))
      : pickedRevision !== null
        ? card(`D${pickedRevision} is not among the revisions landed since ${DATA_FIRST_DAY.toISOString().slice(0, 10)}.`)
        : htl.html`<div></div>`
  );
}
```

```js
// The keys of the collapsed charts and of the hidden dots. Every title and legend
// button writes them to this element, and the charts redraw when it changes.
const hiddenKeys = hiddenKeysState("sn-charts", TIMELINE_HIDDEN_BY_DEFAULT);
const hidden = Generators.input(hiddenKeys.input);
const {setHiddenKeys, setHidden} = hiddenKeys;
```

<div class="card" id="sn-charts">
  ${resize((width) => section(width, hidden, {setHidden, setHiddenKeys}, requester, domain))}
</div>
