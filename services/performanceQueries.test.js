const assert = require('assert');
const {
  WORKFLOW_CANDIDATE_FIELDS,
  buildWorkflowReadPlan,
  buildWorkflowCandidateFilter,
  collectRecruiterIdsForNameLookup,
} = require('./workflow.service');
const { summarizeRequirementWorkflowStats } = require('./requirementWorkflow.service');
const { summarizeTeamRequirementCounts } = require('./teamRequirementsCount.service');
const { findDuplicateMatch } = require('./candidateDuplicate.service');
const {
  indexCandidateDocsByReqId,
  relatedCandidateDocsForRequirement,
  buildAdminUploadedCandidatePipeline,
  ADMIN_CANDIDATE_SCALAR_FIELDS,
} = require('../utils/requirementCandidateCounts');

const recruiter = {
  _id: '64aaaaaaaaaaaaaaaaaaa1',
  UserType: 'User',
  Requirements: ['64bbbbbbbbbbbbbbbbbbb1'],
};

const recruiterPlan = buildWorkflowReadPlan(recruiter);
assert.deepStrictEqual(recruiterPlan.requirementFilter, { _id: { $in: ['64bbbbbbbbbbbbbbbbbbb1'] } });
assert.deepStrictEqual(recruiterPlan.candidateRecruiterIds, ['64aaaaaaaaaaaaaaaaaaa1']);
assert.notStrictEqual(recruiterPlan.requirementFilter, {});

const teamLead = {
  _id: '64aaaaaaaaaaaaaaaaaaa2',
  UserType: 'TeamLead',
  Clients: ['client-1'],
  Requirements: ['64bbbbbbbbbbbbbbbbbbb2'],
  Team: ['64aaaaaaaaaaaaaaaaaaa3'],
  excludedRequirements: ['64bbbbbbbbbbbbbbbbbbb9'],
};
const teamLeadPlan = buildWorkflowReadPlan(teamLead);
assert.deepStrictEqual(teamLeadPlan.candidateRecruiterIds, [
  '64aaaaaaaaaaaaaaaaaaa2',
  '64aaaaaaaaaaaaaaaaaaa3',
]);
assert.deepStrictEqual(teamLeadPlan.requirementFilter.$or, [
  { clientId: { $in: ['client-1'] } },
  { _id: { $in: ['64bbbbbbbbbbbbbbbbbbb2'] } },
]);
assert.deepStrictEqual(teamLeadPlan.requirementFilter._id, { $nin: ['64bbbbbbbbbbbbbbbbbbb9'] });

const adminPlan = buildWorkflowReadPlan({ _id: '64aaaaaaaaaaaaaaaaaaa4', UserType: 'Admin' });
assert.deepStrictEqual(adminPlan.requirementFilter, {});
assert.strictEqual(adminPlan.candidateRecruiterIds, null);

const emptyRecruiter = buildWorkflowReadPlan({ _id: '64aaaaaaaaaaaaaaaaaaa5', UserType: 'User', Requirements: [] });
assert.strictEqual(emptyRecruiter.requirementFilter, null);
assert.strictEqual(buildWorkflowCandidateFilter([], ['64aaaaaaaaaaaaaaaaaaa5']), null);

const adminCandidateFilter = buildWorkflowCandidateFilter(['req-1', 'req-2'], null);
assert.deepStrictEqual(adminCandidateFilter, { reqId: { $in: ['req-1', 'req-2'] } });
assert.ok(!Object.prototype.hasOwnProperty.call(adminCandidateFilter, 'recruiterId'));

const recruiterCandidateFilter = buildWorkflowCandidateFilter(['req-1'], ['64aaaaaaaaaaaaaaaaaaa1']);
assert.deepStrictEqual(recruiterCandidateFilter.recruiterId, { $in: ['64aaaaaaaaaaaaaaaaaaa1'] });

assert.deepStrictEqual(collectRecruiterIdsForNameLookup([
  { candidate: { recruiterName: 'Known' }, recruiterIds: ['skip-me'] },
  { candidate: {}, recruiterIds: ['need-me'] },
]), ['need-me']);

assert.ok(!WORKFLOW_CANDIDATE_FIELDS.includes('updatedResume'));
assert.ok(!WORKFLOW_CANDIDATE_FIELDS.includes('candidateImage'));
assert.ok(WORKFLOW_CANDIDATE_FIELDS.includes('candidates.Status.Status'));

const requirement = {
  _id: 'req-1',
  regId: 'REG-1',
  numberOfPositions: 1,
};
const stats = summarizeRequirementWorkflowStats([requirement], [
  {
    _id: 'doc-user',
    reqId: 'req-1',
    recruiterId: ['user-1'],
    candidates: [{ _id: 'c1', Status: [{ Status: 'Shared with Client' }] }],
  },
  {
    _id: 'doc-other',
    reqId: 'REG-1',
    recruiterId: ['user-2'],
    candidates: [{ _id: 'c2', Status: [{ Status: 'Joined' }] }],
  },
  {
    _id: 'doc-shared',
    reqId: 'req-1',
    recruiterId: ['user-1', 'user-2'],
    candidates: [
      { _id: 'c3', Status: [{ Status: 'No Action Taken' }] },
      { _id: 'c4', Status: [{ Status: 'Joined' }] },
    ],
  },
], 'user-1');

const userStat = stats.get('req-1');
assert.strictEqual(userStat.candidateCount, 3, 'user count includes every candidate on docs owned by the user');
assert.strictEqual(userStat.joinedCount, 2, 'position limit counts joined profiles for the requirement id and regId');
assert.strictEqual(userStat.positionLimitReached, true);

const unclaimedStats = summarizeRequirementWorkflowStats([requirement], [
  {
    _id: 'doc-other-only',
    reqId: 'req-1',
    recruiterId: ['user-2'],
    candidates: [{ _id: 'c5', Status: [{ Status: 'Joined' }] }],
  },
], 'user-1');
assert.strictEqual(unclaimedStats.get('req-1').candidateCount, 0);
assert.strictEqual(unclaimedStats.get('req-1').positionLimitReached, true);

const candidateDocs = [
  { _id: 'late', reqId: 'REG-1', candidates: [{ savedStatus: 'Uploaded', _id: 'late-c' }] },
  { _id: 'early', reqId: 'req-1', candidates: [{ savedStatus: 'Uploaded', _id: 'early-c' }] },
  { _id: 'other', reqId: 'req-2', candidates: [{ savedStatus: 'Uploaded', _id: 'other-c' }] },
];
const related = relatedCandidateDocsForRequirement(requirement, indexCandidateDocsByReqId(candidateDocs));
assert.deepStrictEqual(related.map((doc) => doc._id), ['late', 'early']);

const pipeline = buildAdminUploadedCandidatePipeline();
const projectedFields = pipeline[0].$project.candidates.$map.in;
assert.strictEqual(projectedFields.updatedResume, undefined);
assert.strictEqual(projectedFields.candidateImage, undefined);
assert.strictEqual(projectedFields.ornnovaProfile, undefined);
assert.ok(ADMIN_CANDIDATE_SCALAR_FIELDS.includes('recruiterId'));
assert.ok(ADMIN_CANDIDATE_SCALAR_FIELDS.includes('interviewDate'));
assert.deepStrictEqual(pipeline[0].$project.candidates.$map.input.$filter.cond, {
  $eq: ['$$candidate.savedStatus', 'Uploaded'],
});

const today = new Date('2026-10-12T15:00:00Z');
const startOfToday = new Date(today);
startOfToday.setHours(0, 0, 0, 0);
const uploadedToday = new Date(startOfToday.getTime() + (60 * 60 * 1000));
const uploadedOld = new Date(startOfToday.getTime() - (24 * 60 * 60 * 1000));
const report = summarizeTeamRequirementCounts([
  {
    recruiterId: ['rec-1'],
    candidates: [
      { _id: 'uploaded-today', savedStatus: 'Uploaded', uploadedOn: uploadedToday },
      { _id: 'uploaded-old', savedStatus: 'Uploaded', uploadedOn: uploadedOld },
      { _id: 'saved', savedStatus: 'Saved', uploadedOn: uploadedToday },
    ],
  },
  {
    recruiterId: ['rec-1', 'rec-2'],
    candidates: [
      { _id: 'shared-doc', savedStatus: 'Uploaded', uploadedOn: '2026-10-12T11:00:00+05:30' },
    ],
  },
], [
  { _id: 'rec-1', EmpCode: 'E1', EmployeeName: 'One', Email: 'one@example.com' },
  { _id: 'rec-2', EmpCode: 'E2', EmployeeName: 'Two', Email: 'two@example.com' },
], today);

assert.strictEqual(report.totalCandidatesCount, 2);
assert.strictEqual(report.todaysCandidatesCount, 1);
assert.strictEqual(report.recruiterStats[0].totalCandidates, 2);
assert.strictEqual(report.recruiterStats[1].totalCandidates, 0, 'comma-joined recruiter ids stay unmatched');
assert.strictEqual(report.recruiterStats.length, 2, 'recruiter rows come from the batched user list');

const sixMonthsAgo = new Date('2026-04-01T00:00:00Z');
const requirements = [
  { _id: 'req-a', clientId: 'client-a', client: 'Acme' },
  { _id: 'req-b', clientId: 'client-b', client: 'Other' },
];
const duplicateDocs = [
  {
    reqId: 'req-b',
    candidates: [{
      _id: 'other-client',
      email: 'ada@example.com',
      mobileNumber: '99999 00000',
      uploadedOn: '2026-09-01T00:00:00Z',
      firstName: 'Other',
      lastName: 'Client',
    }],
  },
  {
    reqId: 'req-a',
    candidates: [{
      _id: 'old-match',
      email: 'ada@example.com',
      mobileNumber: '9999900000',
      uploadedOn: '2025-01-01T00:00:00Z',
      firstName: 'Old',
      lastName: 'Match',
    }, {
      _id: 'current',
      email: 'ADA@example.com',
      mobileNumber: '99999-00000',
      uploadedOn: '2026-09-15T00:00:00Z',
      firstName: 'Ada',
      lastName: 'Lovelace',
    }],
  },
];

const duplicate = findDuplicateMatch({
  candidateDocs: duplicateDocs,
  requirements,
  email: 'ada@example.com',
  mobileNumber: '9999900000',
  clientId: 'client-a',
  sixMonthsAgo,
});
assert.strictEqual(duplicate.isDuplicate, true);
assert.strictEqual(duplicate.match.candidateName, 'Ada Lovelace');
assert.strictEqual(duplicate.match.client, 'Acme');

const excluded = findDuplicateMatch({
  candidateDocs: duplicateDocs,
  requirements,
  email: 'ada@example.com',
  mobileNumber: '9999900000',
  excludeCandidateId: 'current',
  clientId: 'client-a',
  sixMonthsAgo,
});
assert.strictEqual(excluded.isDuplicate, false);

console.log('performance query tests passed');
