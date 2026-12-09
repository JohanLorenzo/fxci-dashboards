// The pages the perf run opens and what it does on them. `charts` selects every
// chart of a page in document order, and `hover` and `zoom` name the ones to
// work on by their place in that list.

const PERF_BACKFILL_WAITS = {
  root: "#bw-charts",
  tiles: {item: ".bw-metric", title: ".bw-metric-title", value: ".bw-metric-value"},
  charts: "#bw-charts .bw-chart",
  tooltip: "#bw-tooltip",
  ring: "#bw-ring",
  stubs: {"https://firefox-ci-tc.services.mozilla.com/": {dates: []}},
  hover: [
    {name: "kpi", chart: 7},
    {name: "requests", chart: 8},
    {name: "candles", chart: 9}
  ],
  pin: {chart: 8},
  legend: {block: 2, entry: 1},
  zoom: {chart: 8, from: 0.1, to: 0.35}
};

// The top line is the first five charts, one tile each, and the timeline of the landings the
// sixth, in the second block of the page.
const SHIP_TO_NIGHTLY = {
  root: "#sn-charts",
  tiles: {item: ".bw-metric", title: ".bw-metric-title", value: ".bw-metric-value"},
  charts: "#sn-charts .bw-chart",
  tooltip: "#bw-tooltip",
  ring: "#bw-ring",
  hover: [
    {name: "landed", chart: 0},
    {name: "autoland closed", chart: 2},
    {name: "backed out", chart: 3},
    {name: "timeline", chart: 5},
    {name: "end to end", chart: 6},
    {name: "queue", chart: 7},
    {name: "CI on autoland", chart: 8},
    {name: "autoland", chart: 9},
    {name: "CI on main", chart: 10},
    {name: "waiting", chart: 11},
    {name: "build", chart: 12},
    {name: "revisions per Nightly", chart: 13}
  ],
  pin: {chart: 5},
  legend: {block: 1, entry: 1},
  zoom: {chart: 0, from: 0.1, to: 0.35}
};

export const SCENARIOS = [
  {name: "perf-backfill-waits, Linux talos, all days", path: "/perf-backfill-waits.html", ...PERF_BACKFILL_WAITS},
  {name: "perf-backfill-waits, mac M4, two weeks", path: "/perf-backfill-waits.html?platform=mac+M4&from=2026-09-01&to=2026-09-14", ...PERF_BACKFILL_WAITS},
  {name: "ship-to-nightly, the last 7 days", path: "/ship-to-nightly.html", ...SHIP_TO_NIGHTLY},
  {name: "ship-to-nightly, the last 90 days", path: "/ship-to-nightly.html?from=2026-08-29&to=2026-11-26", ...SHIP_TO_NIGHTLY},
  {name: "ship-to-nightly, 30 days", path: "/ship-to-nightly.html?from=2026-10-28&to=2026-11-26", ...SHIP_TO_NIGHTLY},
  {name: "ship-to-nightly, a revision by its D number", path: "/ship-to-nightly.html?revision=D350000", ...SHIP_TO_NIGHTLY},
  {name: "ship-to-nightly, a search that matches many revisions", path: "/ship-to-nightly.html?search=alice", ...SHIP_TO_NIGHTLY}
];
