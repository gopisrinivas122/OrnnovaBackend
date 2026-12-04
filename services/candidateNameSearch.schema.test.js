const assert = require('assert');
const CandidateModel = require('../models/Candidate');
const { applyCandidateNameSearchFields } = require('../utils/sourceProfileNameMatch');

function sampleCandidate(overrides = {}) {
  return {
    firstName: 'Rahul',
    lastName: 'Sharma',
    mobileNumber: '9999999999',
    email: 'rahul@example.com',
    ctc: '10',
    ectc: '12',
    totalYoe: '4',
    relevantYoe: '3',
    currentLocation: 'Bengaluru',
    prefLocation: 'Bengaluru',
    resignationServed: 'No',
    currentOrg: 'Example',
    candidateSkills: 'JavaScript',
    role: 'Engineer',
    educationalQualification: 'B.E.',
    recruiterId: ['507f1f77bcf86cd799439011'],
    ...overrides,
  };
}

async function run() {
  const created = applyCandidateNameSearchFields(sampleCandidate());
  assert.strictEqual(created.searchName, 'rahul sharma');
  assert.deepStrictEqual(created.nameTokens, ['rahul', 'sharma']);

  const doc = new CandidateModel({
    reqId: 'req-1',
    recruiterId: ['507f1f77bcf86cd799439011'],
    candidates: [sampleCandidate({ firstName: 'Rahul', lastName: 'Sharma' })],
  });
  await doc.validate();
  assert.strictEqual(doc.candidates[0].searchName, 'rahul sharma');
  assert.deepStrictEqual(doc.candidates[0].nameTokens, ['rahul', 'sharma']);

  const edited = {
    ...doc.candidates[0].toObject(),
    firstName: 'Neha',
    lastName: 'Iyer',
  };
  applyCandidateNameSearchFields(edited);
  doc.candidates[0].set(edited);
  await doc.validate();
  assert.strictEqual(doc.candidates[0].searchName, 'neha iyer');
  assert.deepStrictEqual(doc.candidates[0].nameTokens, ['neha', 'iyer']);

  console.log('candidateNameSearch.schema.test.js passed');
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
