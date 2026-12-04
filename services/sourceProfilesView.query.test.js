const assert = require('assert');
const {
  resolveProfilesViewRange,
  isInstantInProfilesViewRange,
  buildSourceProfilesPipeline,
  persistedProfileStatus,
  normalizeProfileNameFilter,
  profileNameMatches,
  compareProfileRows,
  paginateProfileRows,
} = require('../utils/sourceProfilesViewQuery');

const decemberFourth = resolveProfilesViewRange('2026-12-04', '2026-12-04');
assert.strictEqual(decemberFourth.error, null);
assert.strictEqual(decemberFourth.start.toISOString(), '2026-12-03T18:30:00.000Z');
assert.strictEqual(decemberFourth.end.toISOString(), '2026-12-04T18:29:59.999Z');
assert.notStrictEqual(decemberFourth.start.toISOString(), '2026-12-04T00:00:00.000Z');

assert.strictEqual(
  isInstantInProfilesViewRange(new Date('2026-12-04T00:00:00+05:30'), decemberFourth),
  true,
  '00:00 IST is inside 4 Dec',
);
assert.strictEqual(
  isInstantInProfilesViewRange(new Date('2026-12-04T02:00:00+05:30'), decemberFourth),
  true,
  '02:00 IST is inside 4 Dec',
);
assert.strictEqual(
  isInstantInProfilesViewRange(new Date('2026-12-04T23:59:59.999+05:30'), decemberFourth),
  true,
  'end of 4 Dec IST is inclusive',
);
assert.strictEqual(
  isInstantInProfilesViewRange(new Date('2026-12-05T00:00:00+05:30'), decemberFourth),
  false,
  '00:00 IST the next day is outside 4 Dec',
);
assert.strictEqual(
  isInstantInProfilesViewRange(new Date('2026-12-03T23:59:59.999+05:30'), decemberFourth),
  false,
  'end of 3 Dec IST is outside 4 Dec',
);

const reversed = resolveProfilesViewRange('2026-12-05', '2026-12-04');
assert.strictEqual(reversed.empty, true);
assert.strictEqual(reversed.error, null, 'start after end stays an empty result, not an error');
assert.strictEqual(isInstantInProfilesViewRange(new Date('2026-12-04T10:00:00+05:30'), reversed), false);

const ambiguous = resolveProfilesViewRange('04/12/2026', '04/12/2026');
assert.ok(ambiguous.error, 'dd/mm/yyyy is rejected');
assert.ok(!ambiguous.start, '04/12/2026 is not parsed as 12 April');

const future = resolveProfilesViewRange('2099-01-01', '2099-01-01');
assert.strictEqual(future.error, null);
assert.strictEqual(future.empty, false);
assert.strictEqual(isInstantInProfilesViewRange(new Date('2026-12-04T10:00:00+05:30'), future), false);

const openEnded = resolveProfilesViewRange('', '');
assert.strictEqual(openEnded.unbounded, true);

const candidate = { firstName: 'Saravan', lastName: 'Kumar' };
assert.strictEqual(profileNameMatches(candidate, '  KUMAR  '), true);
assert.strictEqual(profileNameMatches(candidate, 'saravan   kumar'), true);
assert.strictEqual(profileNameMatches(candidate, 'van kum'), true);
assert.strictEqual(profileNameMatches(candidate, 'namrata'), false);
assert.strictEqual(profileNameMatches({ firstName: 'Mary  Ann', lastName: 'Lee' }, 'mary ann'), true);

const escaped = normalizeProfileNameFilter('.*');
assert.strictEqual(escaped.pattern, '\\.\\*');
assert.strictEqual(normalizeProfileNameFilter('a.b+c').pattern, 'a\\.b\\+c');
assert.ok(normalizeProfileNameFilter('x'.repeat(81)).error);

assert.strictEqual(persistedProfileStatus({ Status: [] }), 'No Action Taken');
assert.strictEqual(persistedProfileStatus({
  Status: [
    { _id: 'a', Status: 'Shared with Client', Date: '2026-12-04T10:00:00+05:30' },
    { _id: 'b', Status: 'L1 Selected', Date: '2026-12-03T10:00:00+05:30' },
  ],
}), 'Shared with Client', 'later status date wins');
assert.strictEqual(persistedProfileStatus({
  Status: [
    { _id: 'b', Status: 'Joined', Date: '2026-12-04T10:00:00+05:30' },
    { _id: 'a', Status: 'Offer Released', Date: '2026-12-04T10:00:00+05:30' },
  ],
}), 'Joined', 'same timestamp uses _id order');

const istRange = resolveProfilesViewRange('2026-12-01', '2026-12-04');
const pipeline = buildSourceProfilesPipeline({
  reqIds: ['req-created', 'req-assigned'],
  recruiterIds: ['tl-1', 'recruiter-1'],
  start: istRange.start,
  end: istRange.end,
  status: 'Joined',
  namePattern: escaped.pattern,
  skip: 20,
  limit: 20,
  userCollection: 'users',
});

assert.strictEqual(Object.keys(pipeline[0])[0], '$match');
assert.deepStrictEqual(pipeline[0].$match.reqId.$in, ['req-created', 'req-assigned']);
const earlyScope = JSON.stringify(pipeline[0].$match.$or);
assert.ok(earlyScope.includes('tl-1'));
assert.ok(earlyScope.includes('recruiter-1'));
assert.ok(!earlyScope.includes('outsider'), 'query params cannot add recruiters outside the team');
assert.strictEqual(pipeline[0].$match.candidates.$elemMatch.savedStatus, 'Uploaded');
assert.strictEqual(
  pipeline[0].$match.candidates.$elemMatch.uploadedOn.$gte.toISOString(),
  '2026-11-30T18:30:00.000Z',
);

const unwindAt = pipeline.findIndex((stage) => stage.$unwind);
const statusAt = pipeline.findIndex((stage) => stage.$match && stage.$match.latestStatus);
const nameAt = pipeline.findIndex((stage) => stage.$match && stage.$match.normalizedName);
assert.ok(unwindAt > 0 && unwindAt < statusAt, 'date and scope match before status');
assert.ok(statusAt < nameAt, 'status match before name match');
assert.strictEqual(pipeline[statusAt].$match.latestStatus, 'Joined');
assert.strictEqual(pipeline[nameAt].$match.normalizedName.$regex, '\\.\\*');
const earlyProject = pipeline.find((stage) => stage.$project && stage.$project.candidates);
assert.ok(earlyProject.$project.candidates.firstName);
assert.ok(earlyProject.$project.candidates.role);
assert.ok(earlyProject.$project.candidates.ectc);
assert.ok(earlyProject.$project.candidates.lwd);
assert.ok(earlyProject.$project.candidates.uploadedOn);
assert.strictEqual(earlyProject.$project.candidates.email, undefined);
assert.strictEqual(earlyProject.$project.candidates.mobileNumber, undefined);
assert.strictEqual(earlyProject.$project.candidates.updatedResume, undefined);
assert.strictEqual(earlyProject.$project.candidates.candidateImage, undefined);
assert.strictEqual(earlyProject.$project.candidates.assessments, undefined);
assert.ok(unwindAt < pipeline.indexOf(earlyProject) && pipeline.indexOf(earlyProject) < statusAt);

const sortStage = pipeline[pipeline.length - 2].$sort;
assert.strictEqual(sortStage._id, 1);
assert.ok(sortStage.recruiterSortName === 1 && sortStage.sortLast === 1 && sortStage.sortFirst === 1);
const facet = pipeline[pipeline.length - 1].$facet;
assert.strictEqual(facet.rows[0].$skip, 20);
assert.strictEqual(facet.rows[1].$limit, 20);
assert.ok(facet.meta[0].$count);

const rows = [
  { _id: 'c', recruiterName: 'Ada', lastName: 'Zoe', firstName: 'Ann' },
  { _id: 'a', recruiterName: 'Ada', lastName: 'Zoe', firstName: 'Ann' },
  { _id: 'b', recruiterName: 'Bea', lastName: 'Amy', firstName: 'Ann' },
];
const ordered = [...rows].sort(compareProfileRows);
const page1 = paginateProfileRows(ordered, 1, 2);
const page2 = paginateProfileRows(ordered, 2, 2);
assert.strictEqual(page1.total, 3);
assert.strictEqual(page2.total, 3);
assert.strictEqual(page1.rows.length + page2.rows.length, page1.total);
assert.deepStrictEqual(page1.rows.map((row) => row._id), ['a', 'c']);
assert.deepStrictEqual(page2.rows.map((row) => row._id), ['b']);
assert.deepStrictEqual(
  [...page1.rows, ...page2.rows].map((row) => row._id),
  ordered.map((row) => row._id),
  'pages are a stable split of the same filtered set',
);

const adminPipeline = buildSourceProfilesPipeline({
  start: decemberFourth.start,
  end: decemberFourth.end,
  skip: 0,
  limit: 20,
});
assert.ok(!adminPipeline[0].$match.reqId, 'admin scope is not limited to a team');
assert.ok(!adminPipeline[0].$match.$or, 'admin scope does not take a recruiter id from the query');

console.log(`sourceProfilesView.query.test.js passed (TZ=${process.env.TZ || 'default'})`);
