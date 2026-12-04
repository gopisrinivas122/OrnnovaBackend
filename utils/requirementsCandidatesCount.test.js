const assert = require('assert');
const {
  attachRequirementCandidateCounts,
  countUploadedCandidatesWithFindOne,
} = require('./requirementCandidateCounts');

function countWithOriginalFindOne(requirements = [], candidateDocs = []) {
  return requirements.map((requirement) => {
    const plain = requirement && typeof requirement.toObject === 'function'
      ? requirement.toObject()
      : { ...(requirement || {}) };
    return {
      ...plain,
      candidateCount: countUploadedCandidatesWithFindOne(plain._id, candidateDocs),
    };
  });
}

const requirements = [
  {
    _id: 'req-1',
    regId: 'REG-1',
    client: 'Acme',
    role: 'Engineer',
    numberOfPositions: 2,
    claimedBy: [{ userId: 'user-1' }],
  },
  {
    _id: 'req-2',
    regId: 'REG-2',
    client: 'Beta',
    role: 'Analyst',
    assessments: [{ assessment: 'SQL', yoe: '2' }],
  },
  {
    _id: 'req-3',
    regId: 'REG-3',
    client: 'Gamma',
    role: 'Designer',
  },
];

const candidateDocs = [
  {
    _id: 'doc-1-first',
    reqId: 'req-1',
    recruiterId: 'recruiter-1',
    candidates: [
      { savedStatus: 'Uploaded' },
      { savedStatus: 'Saved' },
      { savedStatus: 'Uploaded' },
    ],
  },
  {
    _id: 'doc-1-later',
    reqId: 'req-1',
    recruiterId: 'recruiter-1',
    candidates: [
      { savedStatus: 'Uploaded' },
      { savedStatus: 'Uploaded' },
      { savedStatus: 'Uploaded' },
    ],
  },
  {
    _id: 'doc-2',
    reqId: 'req-2',
    recruiterId: 'recruiter-1',
    candidates: [
      { savedStatus: 'Saved' },
      { savedStatus: null },
    ],
  },
];

const batched = attachRequirementCandidateCounts(requirements, candidateDocs);
const original = countWithOriginalFindOne(requirements, candidateDocs);

assert.deepStrictEqual(batched, original);
assert.strictEqual(batched[0].candidateCount, 2);
assert.notStrictEqual(
  batched[0].candidateCount,
  5,
  'later documents for the same requirement are not added to the count',
);
assert.strictEqual(batched[1].candidateCount, 0);
assert.strictEqual(batched[2].candidateCount, 0);
assert.strictEqual(batched[0].client, 'Acme');
assert.strictEqual(batched[0].role, 'Engineer');
assert.strictEqual(batched[0].numberOfPositions, 2);
assert.deepStrictEqual(batched[0].claimedBy, [{ userId: 'user-1' }]);
assert.deepStrictEqual(batched[1].assessments, [{ assessment: 'SQL', yoe: '2' }]);
assert.strictEqual(batched[2].regId, 'REG-3');
assert.deepStrictEqual(Object.keys(batched[0]).sort(), [...Object.keys(requirements[0]), 'candidateCount'].sort());

const mongooseLike = {
  _id: 'req-1',
  client: 'Acme',
  jd: 'full text',
  toObject() {
    return { _id: this._id, client: this.client, jd: this.jd };
  },
};
const fromDocument = attachRequirementCandidateCounts([mongooseLike], candidateDocs);
assert.deepStrictEqual(fromDocument, [{
  _id: 'req-1',
  client: 'Acme',
  jd: 'full text',
  candidateCount: 2,
}]);

assert.deepStrictEqual(attachRequirementCandidateCounts([], candidateDocs), []);
assert.deepStrictEqual(
  attachRequirementCandidateCounts(requirements, []),
  requirements.map((requirement) => ({ ...requirement, candidateCount: 0 })),
);
assert.strictEqual(
  attachRequirementCandidateCounts([{ _id: 'req-4', role: 'Empty' }], [{
    reqId: 'req-4',
    candidates: null,
  }])[0].candidateCount,
  0,
);

console.log('requirements candidates count tests passed');
