const assert = require('assert');
const {
  buildVisibleRequirementIdSet,
  rowMatchesVisibleRequirement,
  rowOwnedByAllowedRecruiters,
  selectVisibleRequirementsForTeamLead,
  filterTeamLeadProfileRows,
  dedupeSourceProfileRows,
  paginateSourceProfileRows,
  parseSearchLimit,
  buildDashboardNameSearchPipeline,
  uploaderLookupQuery,
  keepSearchRowsInScope,
} = require('./sourceProfileSearch.service');

const visible = buildVisibleRequirementIdSet([
  { _id: 'req-1', regId: '1001' },
  { _id: 'req-2', regId: '1002' },
]);

assert.ok(rowMatchesVisibleRequirement({ reqId: 'req-1' }, visible));
assert.ok(rowMatchesVisibleRequirement({ reqId: '1002' }, visible));
assert.ok(!rowMatchesVisibleRequirement({ reqId: 'req-other' }, visible));

const allowed = new Set(['tl-1', 'recruiter-1']);
assert.ok(rowOwnedByAllowedRecruiters({
  recruiterIds: ['recruiter-1'],
  candidate: { recruiterId: ['recruiter-1'] },
}, allowed));
assert.ok(!rowOwnedByAllowedRecruiters({
  recruiterIds: ['other-tl'],
  candidate: { recruiterId: ['other-tl'] },
}, allowed));

const teamLead = {
  _id: 'tl-1',
  UserType: 'TeamLead',
  Requirements: ['req-assigned'],
  excludedRequirements: [],
};

const requirements = [
  { _id: 'req-created', createdBy: 'tl-1', uploadedBy: 'tl-1', regId: 'C1' },
  { _id: 'req-assigned', createdBy: 'admin', uploadedBy: 'admin', regId: 'A1' },
  { _id: 'req-other-tl', createdBy: 'tl-2', uploadedBy: 'tl-2', regId: 'O1' },
];

const visibleReqs = selectVisibleRequirementsForTeamLead(requirements, teamLead);
const visibleIds = visibleReqs.map((req) => String(req._id)).sort();
assert.deepStrictEqual(visibleIds, ['req-assigned', 'req-created']);
assert.ok(!visibleIds.includes('req-other-tl'), 'unrelated TL requirements are excluded');

const allowedRecruiters = new Set(['tl-1', 'recruiter-1']);
const visibleReqIds = buildVisibleRequirementIdSet(visibleReqs);

const rows = [
  {
    reqId: 'req-created',
    recruiterIds: ['tl-1'],
    candidate: {
      _id: 'c-created',
      firstName: 'Created',
      lastName: 'ByTl',
      recruiterId: ['tl-1'],
      uploadedOn: '2026-10-09T10:00:00.000Z',
    },
  },
  {
    reqId: 'req-assigned',
    recruiterIds: ['recruiter-1'],
    candidate: {
      _id: 'c-team',
      firstName: 'Team',
      lastName: 'Recruiter',
      recruiterId: ['recruiter-1'],
      uploadedOn: '2026-09-16T10:00:00.000Z',
    },
  },
  {
    reqId: 'req-assigned',
    recruiterIds: ['outsider'],
    candidate: {
      _id: 'c-outsider',
      firstName: 'Other',
      lastName: 'Recruiter',
      recruiterId: ['outsider'],
      uploadedOn: '2026-10-09T10:00:00.000Z',
    },
  },
  {
    reqId: 'req-other-tl',
    recruiterIds: ['recruiter-1'],
    candidate: {
      _id: 'c-other-req',
      firstName: 'Wrong',
      lastName: 'Req',
      recruiterId: ['recruiter-1'],
      uploadedOn: '2026-10-09T10:00:00.000Z',
    },
  },
  {
    reqId: 'req-created',
    recruiterIds: ['tl-1'],
    candidate: {
      _id: 'c-created',
      firstName: 'Created',
      lastName: 'ByTl',
      recruiterId: ['tl-1'],
      uploadedOn: '2026-10-09T10:00:00.000Z',
    },
  },
];

const scoped = filterTeamLeadProfileRows(rows, {
  visibleReqIds,
  allowedRecruiterIds: allowedRecruiters,
});
assert.strictEqual(scoped.length, 3, 'created + team + duplicate created row before dedupe');
assert.ok(scoped.every((row) => row.candidate._id !== 'c-outsider'));
assert.ok(scoped.every((row) => row.candidate._id !== 'c-other-req'));

const unique = dedupeSourceProfileRows(scoped);
assert.strictEqual(unique.length, 2, 'duplicate created profile collapsed to one row');
assert.deepStrictEqual(
  unique.map((row) => row.candidate._id).sort(),
  ['c-created', 'c-team'],
);

const octoberOnly = filterTeamLeadProfileRows(rows, {
  visibleReqIds,
  allowedRecruiterIds: allowedRecruiters,
  fromDate: '2026-10-01',
  toDate: '2026-10-12',
});
assert.ok(octoberOnly.every((row) => row.candidate._id === 'c-created'));
assert.ok(!octoberOnly.some((row) => row.candidate._id === 'c-team'), 'date filter still applies to listing');

const allDates = filterTeamLeadProfileRows(rows, {
  visibleReqIds,
  allowedRecruiterIds: allowedRecruiters,
});
assert.ok(allDates.some((row) => row.candidate._id === 'c-team'), 'team recruiter profile on assigned req is included');

const named = filterTeamLeadProfileRows(rows, {
  visibleReqIds,
  allowedRecruiterIds: allowedRecruiters,
  name: 'team',
});
assert.deepStrictEqual(named.map((row) => row.candidate._id), ['c-team']);

const outsiderByName = filterTeamLeadProfileRows(rows, {
  visibleReqIds,
  allowedRecruiterIds: allowedRecruiters,
  name: 'other',
});
assert.strictEqual(outsiderByName.length, 0, 'name search cannot bypass team ownership');

const nameRows = [
  { candidate: { _id: 'b', firstName: 'Zoe', lastName: 'Adams' } },
  { candidate: { _id: 'a', firstName: 'Amy', lastName: 'Adams' } },
  { candidate: { _id: 'c', firstName: 'Bea', lastName: 'Adams' } },
];
const page = paginateSourceProfileRows(nameRows, 1, 2);
assert.strictEqual(page.total, 3);
assert.strictEqual(page.limit, 2);
assert.deepStrictEqual(page.rows.map((row) => row.candidate._id), ['a', 'c']);
assert.deepStrictEqual(
  paginateSourceProfileRows(nameRows, 2, 2).rows.map((row) => row.candidate._id),
  ['b'],
);
const tied = paginateSourceProfileRows([
  { candidate: { _id: 'b', firstName: 'Ann', lastName: 'Lee' } },
  { candidate: { _id: 'a', firstName: 'Ann', lastName: 'Lee' } },
], 1, 2);
assert.deepStrictEqual(tied.rows.map((row) => row.candidate._id), ['a', 'b']);
assert.strictEqual(parseSearchLimit('500'), 50);
assert.strictEqual(parseSearchLimit(''), 20);

const teamScope = {
  visibleReqIds,
  allowedRecruiterIds: allowedRecruiters,
  query: 'rahul',
};
const teamWithTokens = {
  reqId: 'req-assigned',
  recruiterIds: ['recruiter-1'],
  candidate: {
    _id: 'c-rahul',
    firstName: 'Rahul',
    lastName: 'Sharma',
    nameTokens: ['rahul', 'sharma'],
    recruiterId: ['recruiter-1'],
  },
};
const teamWithoutTokens = {
  reqId: 'req-assigned',
  recruiterIds: ['recruiter-1'],
  candidate: {
    _id: 'c-rahul-old',
    firstName: 'Rahul',
    lastName: 'Sharma',
    recruiterId: ['recruiter-1'],
  },
};
const outsiderWithTokens = {
  reqId: 'req-assigned',
  recruiterIds: ['outsider'],
  candidate: {
    _id: 'c-out',
    firstName: 'Rahul',
    lastName: 'Sharma',
    nameTokens: ['rahul', 'sharma'],
    recruiterId: ['outsider'],
  },
};
const outsiderWithoutTokens = {
  reqId: 'req-other-tl',
  recruiterIds: ['outsider'],
  candidate: {
    _id: 'c-out-old',
    firstName: 'Rahul',
    lastName: 'Sharma',
    recruiterId: ['outsider'],
  },
};
assert.deepStrictEqual(
  keepSearchRowsInScope([teamWithTokens, teamWithoutTokens, outsiderWithTokens, outsiderWithoutTokens], teamScope)
    .map((row) => row.candidate._id),
  ['c-rahul', 'c-rahul-old'],
);

const teamPipeline = buildDashboardNameSearchPipeline({
  query: 'rahul sha',
  reqIds: ['req-assigned', '1001'],
  recruiterIds: ['tl-1', 'recruiter-1'],
  page: 1,
  limit: 20,
  mode: 'prefix',
});
assert.deepStrictEqual(teamPipeline[0].$match.reqId.$in, ['req-assigned', '1001']);
assert.strictEqual(teamPipeline[0].$match.$or.length, 2);
assert.deepStrictEqual(
  teamPipeline[1].$match.candidates.$elemMatch.nameTokens.$all.map((pattern) => pattern.source),
  ['^rahul', '^sha'],
);
const projected = teamPipeline.find((stage) => stage.$project).$project;
['email', 'mobileNumber', 'ctc', 'updatedResume', 'candidateImage', 'searchName', 'nameTokens']
  .forEach((field) => assert.strictEqual(projected[field], undefined, `${field} is not returned`));

const adminPipeline = buildDashboardNameSearchPipeline({ query: 'rah', page: 1, limit: 20 });
assert.ok(adminPipeline[0].$match.candidates.$elemMatch.nameTokens.$all);
assert.strictEqual(adminPipeline[0].$match.reqId, undefined);

const radhaReqId = '6ac738c87a6690c628469089';
const palaviId = '6ad857c44d91e5720e8d95f9';
const leadWithAccess = new Set(['tl-with-access', palaviId]);
const visibleRadhaReq = new Set([radhaReqId, '8172']);
const radhaWithTokens = {
  reqId: radhaReqId,
  recruiterIds: [palaviId],
  candidate: {
    _id: '6b0526d1f678bb0111e8f124',
    firstName: 'radha',
    lastName: 'M',
    nameTokens: ['radha', 'm'],
    savedStatus: 'Uploaded',
    recruiterId: [palaviId],
  },
};
const radhaWithoutTokens = {
  reqId: radhaReqId,
  recruiterIds: [palaviId],
  candidate: {
    _id: 'radha-no-tokens',
    firstName: 'radha',
    lastName: 'M',
    savedStatus: 'Uploaded',
    recruiterId: [palaviId],
  },
};
['radha', 'radha M', 'm', 'rad', 'RADHA m'].forEach((query) => {
  const adminKept = keepSearchRowsInScope([radhaWithTokens, radhaWithoutTokens], { query });
  assert.deepStrictEqual(
    adminKept.map((row) => row.candidate._id),
    ['6b0526d1f678bb0111e8f124', 'radha-no-tokens'],
    `admin keeps radha for ${query}`,
  );
  const leadKept = keepSearchRowsInScope([radhaWithTokens, radhaWithoutTokens], {
    visibleReqIds: visibleRadhaReq,
    allowedRecruiterIds: leadWithAccess,
    query,
  });
  assert.deepStrictEqual(
    leadKept.map((row) => row.candidate._id),
    ['6b0526d1f678bb0111e8f124', 'radha-no-tokens'],
    `team lead with access keeps radha for ${query}`,
  );
  const leadPrefix = buildDashboardNameSearchPipeline({
    query,
    reqIds: [...visibleRadhaReq],
    recruiterIds: [...leadWithAccess],
    page: 1,
    limit: 20,
    mode: 'prefix',
  });
  assert.deepStrictEqual(leadPrefix[0].$match.reqId.$in, [...visibleRadhaReq]);
  assert.ok(leadPrefix.some((stage) => stage.$match?.['candidates.nameTokens']));
  const contains = buildDashboardNameSearchPipeline({
    query,
    reqIds: [...visibleRadhaReq],
    recruiterIds: [...leadWithAccess],
    page: 1,
    limit: 20,
    mode: 'contains',
  });
  const containsMatch = contains.find((stage) => stage.$match?.$expr);
  assert.ok(containsMatch, `contains fallback does not require nameTokens for ${query}`);
  assert.strictEqual(containsMatch.$match['candidates.nameTokens'], undefined);
});
const blockedLead = keepSearchRowsInScope([radhaWithTokens, radhaWithoutTokens], {
  visibleReqIds: new Set(['other-req']),
  allowedRecruiterIds: new Set(['other-lead']),
  query: 'radha',
});
assert.strictEqual(blockedLead.length, 0, 'team lead without access cannot see radha');
const assignedReqOutsideTeam = keepSearchRowsInScope([radhaWithTokens, radhaWithoutTokens], {
  visibleReqIds: visibleRadhaReq,
  allowedRecruiterIds: new Set(['tl-sees-req-only']),
  query: 'radha',
});
assert.strictEqual(
  assignedReqOutsideTeam.length,
  0,
  'seeing the requirement does not include an uploader outside the team',
);
const lookup = uploaderLookupQuery([palaviId]);
assert.deepStrictEqual(lookup, { _id: { $in: [palaviId] } });
assert.strictEqual(lookup.UserType, undefined, 'HR and Admin uploaders stay in the result');

console.log('sourceProfileSearch.service.test.js passed');
