import assert from "node:assert/strict";
import {describe, test} from "node:test";
import {
  archiveAutolandUrl,
  archiveNightlyUrl,
  barOf,
  buildIdOf,
  closureSummary,
  durationsOf,
  formatDuration,
  hgEdgePushlogUrl,
  inCohort,
  journeyOf,
  matchesQuery,
  mergesOf,
  nightliesOf,
  parseBackouts,
  parseRevision,
  PUBLISH_HORIZON_S,
  quantile,
  spansOf,
  STAGE_INFO,
  statusOf,
  UNMATCHED_AFTER_S,
  watermarksOf
} from "../../src/_journey.js";
import {HOUR, row, T0} from "../fixtures/journey-rows.js";

describe("quantile", () => {
  test("is nothing for no value", () => {
    assert.equal(quantile([], 0.5), undefined);
  });

  test("is the value itself for one value", () => {
    assert.equal(quantile([7], 0.95), 7);
  });

  test("interpolates between the values, like d3.quantile", () => {
    assert.equal(quantile([1, 2, 3, 4], 0.5), 2.5);
    assert.ok(Math.abs(quantile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9) - 9.1) < 1e-9);
    assert.equal(quantile([1, 2, 3, 4], 0), 1);
    assert.equal(quantile([1, 2, 3, 4], 1), 4);
  });

  test("does not need the values sorted, and leaves them as they were", () => {
    const values = [4, 1, 3, 2];
    assert.equal(quantile(values, 0.5), 2.5);
    assert.deepEqual(values, [4, 1, 3, 2]);
  });

  test("ignores a value that is not there", () => {
    assert.equal(quantile([1, null, 3, undefined, NaN], 0.5), 2);
  });
});

describe("journeyOf", () => {
  test("names what the row holds", () => {
    const journey = journeyOf(row());
    assert.equal(journey.revision, 345001);
    assert.equal(journey.bug, 2022026);
    assert.equal(journey.job, 85061);
    assert.equal(journey.requester, "alice");
    assert.equal(journey.requested, T0);
    assert.equal(journey.published, T0 + 10 * HOUR);
    assert.equal(journey.stack.size, 2);
    assert.equal(journey.stack.index, 1);
    assert.equal(journey.backedOut, false);
  });

  test("keeps a stage that has not happened as null", () => {
    const journey = journeyOf(row({merged_s: null, nightly_started_s: null, nightly_published_s: null, central_rev: null}));
    assert.equal(journey.merged, null);
    assert.equal(journey.published, null);
  });

  test("calls a requester that is not known by a name, so a search can still read it", () => {
    assert.equal(journeyOf(row({requested_by: null})).requester, "unknown");
  });
});

describe("durationsOf", () => {
  test("measures each stage between its two moments", () => {
    const durations = durationsOf(journeyOf(row()));
    assert.equal(durations.queue, 300);
    assert.equal(durations.lando, 120);
    assert.equal(durations.autoland, 6 * HOUR - 420);
    assert.equal(durations.waiting, 2 * HOUR);
    assert.equal(durations.build, 2 * HOUR);
    assert.equal(durations.total, 10 * HOUR);
  });

  test("has no duration for a stage that did not end, nor for one that did not begin", () => {
    const durations = durationsOf(journeyOf(row({merged_s: null, nightly_started_s: null, nightly_published_s: null})));
    assert.equal(durations.queue, 300);
    assert.equal(durations.autoland, null);
    assert.equal(durations.waiting, null);
    assert.equal(durations.build, null);
    assert.equal(durations.total, null);
  });
});

describe("statusOf", () => {
  const marks = {landoUntil: T0 + 30 * 86400};

  test("is shipped once a Nightly has published it", () => {
    assert.equal(statusOf(journeyOf(row()), marks), "shipped");
  });

  test("is backed out whatever else happened, because the backout ends its journey", () => {
    assert.equal(statusOf(journeyOf(row({backed_out: true, backout_by: "sheriff-b", backout_s: T0 + HOUR})), marks), "backed out");
  });

  test("is in flight while a stage is yet to come", () => {
    const journey = journeyOf(row({land_requested_s: marks.landoUntil - 2 * 86400, nightly_published_s: null}));
    assert.equal(statusOf(journey, marks), "in flight");
  });

  test("is unmatched when nothing came of it for more than 7 days", () => {
    const old = (seconds) => journeyOf(row({land_requested_s: marks.landoUntil - seconds, merged_s: null, nightly_started_s: null, nightly_published_s: null}));
    assert.equal(statusOf(old(UNMATCHED_AFTER_S), marks), "in flight");
    assert.equal(statusOf(old(UNMATCHED_AFTER_S + 1), marks), "unmatched");
  });
});

describe("inCohort", () => {
  test("keeps the landings that had the whole horizon to finish", () => {
    const until = T0;
    assert.equal(inCohort({requested: until - PUBLISH_HORIZON_S}, until, PUBLISH_HORIZON_S), true);
    assert.equal(inCohort({requested: until - PUBLISH_HORIZON_S + 1}, until, PUBLISH_HORIZON_S), false);
  });
});

describe("watermarksOf", () => {
  test("reads the newest row of each source", () => {
    const marks = watermarksOf([row()]);
    assert.equal(marks.landoUntil, T0 + 30 * 86400);
    assert.equal(marks.treeherderUntil, T0 + 30 * 86400 + 4 * HOUR);
    assert.equal(marks.fxciUntil, T0 + 30 * 86400 + 11 * HOUR);
    assert.equal(marks.commitMapsUntil, T0 + 30 * 86400 - HOUR);
  });
});

describe("mergesOf", () => {
  test("lists each merge to main once, whatever number of revisions it carried", () => {
    const journeys = [
      journeyOf(row({revision_id: 1, central_rev: "x"})),
      journeyOf(row({revision_id: 2, central_rev: "x"})),
      journeyOf(row({revision_id: 3, central_rev: "y", merged_s: T0 + 9 * HOUR}))
    ];
    assert.deepEqual(mergesOf(journeys).map(({rev, merged}) => [rev, merged]), [["x", T0 + 6 * HOUR], ["y", T0 + 9 * HOUR]]);
  });

  test("gives when the CI of each merge completed", () => {
    const journeys = [journeyOf(row({central_rev: "x", central_ci_done_s: T0 + 9 * HOUR})), journeyOf(row({central_rev: "y", merged_s: T0 + 9 * HOUR, central_ci_done_s: null}))];
    assert.deepEqual(mergesOf(journeys).map(({rev, ciDone}) => [rev, ciDone]), [["x", T0 + 9 * HOUR], ["y", null]]);
  });

  test("counts the revisions each merge carried", () => {
    const journeys = [
      journeyOf(row({revision_id: 1, central_rev: "x"})),
      journeyOf(row({revision_id: 2, central_rev: "x"})),
      journeyOf(row({revision_id: 3, central_rev: "y", merged_s: T0 + 9 * HOUR}))
    ];
    assert.deepEqual(mergesOf(journeys).map(({rev, landed}) => [rev, landed]), [["x", 2], ["y", 1]]);
  });

  test("leaves out the landings that are not merged yet", () => {
    assert.deepEqual(mergesOf([journeyOf(row({central_rev: null, merged_s: null}))]), []);
  });
});

describe("nightliesOf", () => {
  test("lists each Nightly once, when it started, with the revisions it published", () => {
    const journeys = [
      journeyOf(row({revision_id: 1, nightly_decision_id: "late", nightly_started_s: T0 + 9 * HOUR})),
      journeyOf(row({revision_id: 2, nightly_decision_id: "early"})),
      journeyOf(row({revision_id: 3, nightly_decision_id: "early"})),
      journeyOf(row({revision_id: 4, nightly_decision_id: "late", nightly_started_s: T0 + 9 * HOUR, nightly_published_s: null}))
    ];
    assert.deepEqual(nightliesOf(journeys).map(({decisionId, started, landed}) => [decisionId, started, landed]), [
      ["early", T0 + 8 * HOUR, 2],
      ["late", T0 + 9 * HOUR, 1]
    ]);
  });

  test("leaves out the landings that no Nightly has started on", () => {
    assert.deepEqual(nightliesOf([journeyOf(row({nightly_decision_id: null, nightly_started_s: null, nightly_published_s: null}))]), []);
  });
});

describe("the build ids and the links to the builds", () => {
  test("a build id is the UTC time of its push, for a Nightly and for an autoland push", () => {
    assert.equal(buildIdOf(Date.parse("2026-12-08T21:53:51Z") / 1000), "20261208215351");
    assert.equal(buildIdOf(Date.parse("2026-12-08T22:19:31Z") / 1000), "20261208221931");
  });

  test("a Nightly's archive directory is named after its build id", () => {
    assert.equal(archiveNightlyUrl("20261208215351"), "https://archive.mozilla.org/pub/firefox/nightly/2026/12/2026-12-08-21-53-51-mozilla-central/");
  });

  test("an autoland build's archive directory is named after its day and its push", () => {
    assert.equal(
      archiveAutolandUrl("20261208221931", "82cecff35acd6533f98ce5f555aebfec02aba1a5"),
      "https://archive.mozilla.org/pub/firefox/integration/autoland/2026/12/08/82cecff35acd6533f98ce5f555aebfec02aba1a5/"
    );
  });

  test("the build of the Nightly of 5 December 09:46:08 is in its archive directory", () => {
    assert.equal(archiveNightlyUrl("20261205094608"), "https://archive.mozilla.org/pub/firefox/nightly/2026/12/2026-12-05-09-46-08-mozilla-central/");
  });

  test("a push's pushlog on hg-edge is named after its revision", () => {
    assert.equal(
      hgEdgePushlogUrl("mozilla-central", "a10e231113a1fd1adeb65204bfa5f90ec41a1d22"),
      "https://hg-edge.mozilla.org/mozilla-central/pushloghtml?changeset=a10e231113a1fd1adeb65204bfa5f90ec41a1d22"
    );
  });

  test("a Nightly carries the build id and the revision it was built from", () => {
    const [nightly] = nightliesOf([journeyOf(row({nightly_build_id: "20261208215351", nightly_central_rev: "e".repeat(40)}))]);
    assert.deepEqual([nightly.buildId, nightly.centralRev], ["20261208215351", "e".repeat(40)]);
  });
});

describe("the stages", () => {
  test("have a title and a colour each, in the order of the journey", () => {
    assert.deepEqual(STAGE_INFO.map(({key}) => key), ["queue", "lando", "ciAutoland", "idleAutoland", "ciMain", "idleMain", "buildCi", "build"]);
    assert.ok(STAGE_INFO.every(({title, color}) => title && /^#[0-9a-f]{6}$/i.test(color)));
    assert.equal(new Set(STAGE_INFO.map(({color}) => color)).size, STAGE_INFO.length);
  });

  test("name the CI of each tree, the rest of the time on autoland idle, and the build that goes on with the CI on main", () => {
    const titles = Object.fromEntries(STAGE_INFO.map(({key, title}) => [key, title]));
    assert.equal(titles.ciAutoland, "CI on autoland");
    assert.equal(titles.idleAutoland, "Idle on autoland");
    assert.equal(titles.ciMain, "CI on main");
    assert.equal(titles.buildCi, "Nightly build and publish while CI is running");
  });
});

describe("parseRevision", () => {
  test("reads a D number, with or without the D", () => {
    assert.equal(parseRevision("D343744"), 343744);
    assert.equal(parseRevision("d343744"), 343744);
    assert.equal(parseRevision("343744"), 343744);
    assert.equal(parseRevision(" D343744 "), 343744);
  });

  test("reads nothing else", () => {
    for (const text of [null, undefined, "", "D", "Dabc", "12ab", "D1 D2", "-5", "D99999999999"]) assert.equal(parseRevision(text), null, String(text));
  });
});

describe("matchesQuery", () => {
  const journey = journeyOf(row({revision_id: 343744, bug_id: 2022026, requested_by: "Alice", git_rev: "a311ac37c550d7cc", hg_rev: "9f0e1d2c3b4a5968", autoland_rev: "31dcede4f177", central_rev: "c64776bf9a03"}));

  test("finds a landing by its D number, with or without the D", () => {
    assert.equal(matchesQuery(journey, "D343744"), true);
    assert.equal(matchesQuery(journey, "343744"), true);
    assert.equal(matchesQuery(journey, "d3437"), true);
    assert.equal(matchesQuery(journey, "D343745"), false);
  });

  test("finds a landing by its bug or its requester", () => {
    assert.equal(matchesQuery(journey, "2022026"), true);
    assert.equal(matchesQuery(journey, "ali"), true);
  });

  test("finds a landing by the start of its git or hg revision, or of its pushes", () => {
    assert.equal(matchesQuery(journey, "a311ac3"), true);
    assert.equal(matchesQuery(journey, "9f0e1d2c3b4a5968"), true);
    assert.equal(matchesQuery(journey, "31dcede"), true);
    assert.equal(matchesQuery(journey, "c64776"), true);
    assert.equal(matchesQuery(journey, "A311AC3"), true);
  });

  test("does not find a revision by its middle, or by too few characters", () => {
    assert.equal(matchesQuery(journey, "dcede"), false);
    assert.equal(matchesQuery(journey, "311ac3"), false);
    assert.equal(matchesQuery(journey, "c647"), false);
  });

  test("wants every word to match", () => {
    assert.equal(matchesQuery(journey, "alice 2022026"), true);
    assert.equal(matchesQuery(journey, "alice 1"), false);
    assert.equal(matchesQuery(journey, "alice bob"), false);
  });

  test("matches everything for an empty query, and copes with what is missing", () => {
    assert.equal(matchesQuery(journey, ""), true);
    assert.equal(matchesQuery(journey, "   "), true);
    const bare = journeyOf(row({bug_id: null, git_rev: null, hg_rev: null, autoland_rev: null, central_rev: null}));
    assert.equal(matchesQuery(bare, "zzz"), false);
    assert.equal(matchesQuery(bare, "abcdef"), false);
    assert.equal(matchesQuery(bare, "345001"), true);
  });
});

describe("barOf", () => {
  const marks = {landoUntil: T0 + 30 * 86400, treeherderUntil: T0 + 30 * 86400 - 5 * HOUR, fxciUntil: T0 + 30 * 86400 - 11 * HOUR, commitMapsUntil: T0 + 30 * 86400 - HOUR};
  const bar = (overrides = {}) => barOf(journeyOf(row(overrides)), marks);
  const backedOut = (at, overrides = {}) => bar({backed_out: true, backout_by: "sheriff-b", backout_s: at, ...overrides});
  const stages = ({spans}) => spans.map(({key, start, end}) => [key, start - T0, end - T0]);

  test("goes from the request to the publication through every stage, for a landing that shipped", () => {
    const shipped = bar();
    assert.deepEqual(stages(shipped), [
      ["queue", 0, 300],
      ["lando", 300, 420],
      ["ciAutoland", 420, 2 * HOUR + 420],
      ["idleAutoland", 2 * HOUR + 420, 6 * HOUR],
      ["ciMain", 6 * HOUR, 8 * HOUR],
      ["buildCi", 8 * HOUR, 9 * HOUR],
      ["build", 9 * HOUR, 10 * HOUR]
    ]);
    assert.equal(shipped.start, T0);
    assert.equal(shipped.end, T0 + 10 * HOUR);
    assert.equal(shipped.kind, "shipped");
  });

  test("ends a backed out landing at its backout, and drops what came after", () => {
    const early = backedOut(T0 + 5 * HOUR);
    assert.equal(early.kind, "backed out on autoland");
    assert.equal(early.end, T0 + 5 * HOUR);
    assert.deepEqual(stages(early).at(-1), ["idleAutoland", 2 * HOUR + 420, 5 * HOUR]);
    assert.equal(early.spans.length, 4);
  });

  test("tells a backout after the merge to main from one before it", () => {
    assert.equal(backedOut(T0 + 6 * HOUR - 1).kind, "backed out on autoland");
    assert.equal(backedOut(T0 + 6 * HOUR).kind, "backed out on main");
    assert.equal(backedOut(T0 + 9 * HOUR).kind, "backed out on main");
    assert.equal(backedOut(T0 + 5 * HOUR, {merged_s: null, nightly_started_s: null, nightly_published_s: null}).kind, "backed out on autoland");
  });

  test("cuts the stage that a backout interrupted", () => {
    assert.deepEqual(stages(backedOut(T0 + 9 * HOUR)).slice(-2), [
      ["ciMain", 6 * HOUR, 8 * HOUR],
      ["buildCi", 8 * HOUR, 9 * HOUR]
    ]);
    assert.deepEqual(stages(backedOut(T0 + 9 * HOUR + 1800)).slice(-2), [
      ["buildCi", 8 * HOUR, 9 * HOUR],
      ["build", 9 * HOUR, 9 * HOUR + 1800]
    ]);
  });

  test("tells the CI of a tree from the rest of the time on it, where the CI ended", () => {
    const {spans} = bar({autoland_ci_done_s: T0 + 3 * HOUR, central_ci_done_s: T0 + 7 * HOUR});
    assert.deepEqual(stages({spans}).slice(2), [
      ["ciAutoland", 420, 3 * HOUR],
      ["idleAutoland", 3 * HOUR, 6 * HOUR],
      ["ciMain", 6 * HOUR, 7 * HOUR],
      ["idleMain", 7 * HOUR, 8 * HOUR],
      ["build", 8 * HOUR, 10 * HOUR]
    ]);
  });

  test("ends the CI on main where the Nightly starts when it was not over, and the build goes on while it is", () => {
    const {spans} = bar({central_ci_done_s: T0 + 40 * HOUR});
    assert.deepEqual(stages({spans}).slice(4), [
      ["ciMain", 6 * HOUR, 8 * HOUR],
      ["buildCi", 8 * HOUR, 10 * HOUR]
    ]);
  });

  test("ends the CI on autoland where the landing was merged when it was not over, with no idle time after it", () => {
    const {spans} = bar({autoland_ci_done_s: T0 + 9 * HOUR});
    assert.deepEqual(stages({spans}).slice(2, 4), [["ciAutoland", 420, 6 * HOUR], ["ciMain", 6 * HOUR, 8 * HOUR]]);
  });

  test("leaves a time on a tree idle when its CI was not recorded, or ended before it began", () => {
    assert.deepEqual(stages(bar({autoland_ci_done_s: null, central_ci_done_s: null})).slice(2), [
      ["idleAutoland", 420, 6 * HOUR],
      ["idleMain", 6 * HOUR, 8 * HOUR],
      ["build", 8 * HOUR, 10 * HOUR]
    ]);
    assert.deepEqual(stages(bar({central_ci_done_s: T0 + 5 * HOUR})).slice(4), [
      ["idleMain", 6 * HOUR, 8 * HOUR],
      ["build", 8 * HOUR, 10 * HOUR]
    ]);
  });

  test("has no stage on main for a landing that was backed out before it was merged", () => {
    const keys = backedOut(T0 + 5 * HOUR).spans.map(({key}) => key);
    assert.ok(!keys.some((key) => ["ciMain", "idleMain", "buildCi", "build"].includes(key)));
  });

  test("keeps the length of each stage that is over, and none for one that is still going on", () => {
    assert.deepEqual(bar().times, {queue: 300, lando: 120, ciAutoland: 2 * HOUR, idleAutoland: 4 * HOUR - 420, ciMain: 2 * HOUR, buildCi: HOUR, build: HOUR});
    const open = bar({nightly_started_s: null, nightly_published_s: null, nightly_decision_id: null});
    assert.equal(open.times.idleMain, undefined);
    assert.equal(open.times.ciMain, 3 * HOUR);
  });

  test("runs a landing in flight up to what its next event's source has recorded", () => {
    const waiting = bar({nightly_started_s: null, nightly_published_s: null, nightly_decision_id: null});
    assert.equal(waiting.kind, "open");
    assert.equal(waiting.end, marks.treeherderUntil);
    assert.deepEqual(waiting.spans.at(-2), {key: "ciMain", start: T0 + 6 * HOUR, end: T0 + 9 * HOUR, open: false});
    assert.deepEqual(waiting.spans.at(-1), {key: "idleMain", start: T0 + 9 * HOUR, end: marks.treeherderUntil, open: true});

    const queued = bar({lando_started_s: null, autoland_pushed_s: null, merged_s: null, nightly_started_s: null, nightly_published_s: null});
    assert.equal(queued.end, marks.landoUntil);
    assert.deepEqual(queued.spans.map(({key}) => key), ["queue"]);

    assert.equal(bar({nightly_published_s: null}).end, marks.fxciUntil);
  });

  test("never ends before the stage began, when its source is behind", () => {
    const behind = barOf(journeyOf(row({lando_started_s: T0 + 300, autoland_pushed_s: null, merged_s: null, nightly_started_s: null, nightly_published_s: null})), {...marks, commitMapsUntil: T0 + 100});
    assert.equal(behind.end, T0 + 300);
    assert.deepEqual(behind.spans.map(({key}) => key), ["queue"]);
  });
});


describe("spansOf", () => {
  const marks = {landoUntil: T0 + 30 * 86400, treeherderUntil: T0 + 30 * 86400 - 5 * HOUR, fxciUntil: T0 + 30 * 86400 - 11 * HOUR, commitMapsUntil: T0 + 30 * 86400 - HOUR};
  const spans = (overrides = {}) => spansOf(journeyOf(row(overrides)), marks);

  test("lists the stages a landing went through, each beginning where the last ended", () => {
    const {spans: list, end, kind} = spans();
    assert.deepEqual(list.map(({key}) => key), ["queue", "lando", "ciAutoland", "idleAutoland", "ciMain", "buildCi", "build"]);
    for (let index = 1; index < list.length; index++) assert.equal(list[index].start, list[index - 1].end);
    assert.equal(list[0].start, T0);
    assert.equal(list.at(-1).end, end);
    assert.equal(kind, "shipped");
    assert.ok(list.every(({open}) => !open));
  });

  test("stops at the stage a landing is in, and draws it up to what is recorded", () => {
    const {spans: list, kind} = spans({nightly_started_s: null, nightly_published_s: null});
    assert.deepEqual(list.map(({key}) => key), ["queue", "lando", "ciAutoland", "idleAutoland", "ciMain", "idleMain"]);
    assert.equal(kind, "open");
    assert.equal(list.at(-1).open, true);
    assert.equal(list.at(-1).end, marks.treeherderUntil);
    assert.ok(list.slice(0, -1).every(({open}) => !open));
  });

  test("cuts the stage that a backout interrupted, and leaves out the ones after it", () => {
    const {spans: list, end} = spans({backed_out: true, backout_by: "sheriff-b", backout_s: T0 + 9 * HOUR});
    assert.deepEqual(list.map(({key}) => key), ["queue", "lando", "ciAutoland", "idleAutoland", "ciMain", "buildCi"]);
    assert.equal(list.at(-1).end, T0 + 9 * HOUR);
    assert.equal(end, T0 + 9 * HOUR);
    assert.ok(list.every(({open}) => !open));
    assert.deepEqual(spans({backed_out: true, backout_by: "sheriff-b", backout_s: T0 + 5 * HOUR}).spans.map(({key}) => key), ["queue", "lando", "ciAutoland", "idleAutoland"]);
  });

  test("leaves out a stage that has not begun when its source is behind", () => {
    const behind = spansOf(journeyOf(row({lando_started_s: T0 + 300, autoland_pushed_s: null, merged_s: null, nightly_started_s: null, nightly_published_s: null})), {...marks, commitMapsUntil: T0 + 100});
    assert.deepEqual(behind.spans.map(({key}) => key), ["queue"]);
  });
});

describe("formatDuration", () => {
  test("says seconds, minutes, or hours and minutes", () => {
    assert.deepEqual([0, 59, 60, 90, 3599, 3600, 11940, 70 * 3600 + 300].map(formatDuration), ["0 s", "59 s", "1 min", "2 min", "1 h 0 min", "1 h 0 min", "3 h 19 min", "70 h 5 min"]);
  });
});

describe("closureSummary", () => {
  const at = (overrides) => journeyOf(row(overrides));
  const journeys = [
    at({revision_id: 1, land_requested_s: T0 - 1800, lando_started_s: T0 - 1800 + 60, autoland_pushed_s: T0 - 1800 + 120, autoland_rev: "before"}),
    at({revision_id: 2, land_requested_s: T0 + HOUR, lando_started_s: T0 + 3 * HOUR, autoland_pushed_s: T0 + 2 * HOUR + 1800, autoland_rev: "during-a"}),
    at({revision_id: 3, land_requested_s: T0 + 2 * HOUR, lando_started_s: T0 + 3 * HOUR, autoland_pushed_s: T0 + 2 * HOUR + 2400, autoland_rev: "during-b"}),
    at({revision_id: 4, land_requested_s: T0 - 5 * HOUR, lando_started_s: T0 - 5 * HOUR + 60, autoland_pushed_s: T0 - 5 * HOUR + 120, autoland_rev: "long-before", backed_out: true, backout_by: "sheriff-a", backout_s: T0 + 2 * HOUR}),
    at({revision_id: 5, land_requested_s: T0 + 9 * HOUR, lando_started_s: T0 + 9 * HOUR + 60, autoland_pushed_s: T0 + 9 * HOUR + 120, autoland_rev: "after"})
  ];
  const closed = [T0, T0 + 3 * HOUR];

  test("counts the revisions that asked to land during it, and the longest wait of them", () => {
    const summary = closureSummary(journeys, ...closed);
    assert.equal(summary.requested, 2);
    assert.equal(summary.longestWait, 2 * HOUR);
  });

  test("lists the revisions that were backed out during it, once each", () => {
    const stack = [...journeys, at({revision_id: 4, backed_out: true, backout_by: "sheriff-a", backout_s: T0 + 2 * HOUR})];
    assert.deepEqual(closureSummary(stack, ...closed).backedOut, [4]);
  });

  test("has nothing to say about a closure that nothing happened in", () => {
    assert.deepEqual(closureSummary(journeys, T0 + 20 * HOUR, T0 + 21 * HOUR), {requested: 0, longestWait: null, backedOut: []});
  });

  test("does not count a wait for a landing that has not left the Lando queue", () => {
    const unpushed = [at({autoland_rev: null, autoland_pushed_s: null, land_requested_s: T0 + HOUR, lando_started_s: null})];
    const summary = closureSummary(unpushed, ...closed);
    assert.equal(summary.requested, 1);
    assert.equal(summary.longestWait, null);
  });
});

describe("parseBackouts", () => {
  test("pairs each push that was backed out with its backout", () => {
    assert.deepEqual(parseBackouts("aaa:bbb ccc:ddd"), [{broken: "aaa", fix: "bbb"}, {broken: "ccc", fix: "ddd"}]);
  });

  test("is nothing for a closure without any", () => {
    assert.deepEqual(parseBackouts(""), []);
    assert.deepEqual(parseBackouts(null), []);
  });

  test("keeps a push whose backout is not known, and leaves out a backout without its push", () => {
    assert.deepEqual(parseBackouts("aaa: :bbb ccc:ddd"), [{broken: "aaa", fix: ""}, {broken: "ccc", fix: "ddd"}]);
  });
});
