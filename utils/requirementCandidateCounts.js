const {
  isUploadedCandidate,
  getLatestStatus,
  isRejectedStatus,
  isActiveCandidate,
  isNoActionTakenCandidate,
} = require('./candidateStatusMap');

function buildRequirementReqIdIndex(requirements = []) {
  const index = new Map();

  requirements.forEach((req) => {
    const canonical = req?._id?.toString?.();
    if (!canonical) return;

    index.set(canonical, canonical);

    if (req.regId != null && String(req.regId).trim() !== '') {
      index.set(String(req.regId).trim(), canonical);
    }
  });

  return index;
}

function resolveCanonicalReqId(rawReqId, reqIdIndex = new Map()) {
  const raw = rawReqId?.toString?.() || String(rawReqId || '').trim();
  if (!raw) return '';
  return reqIdIndex.get(raw) || raw;
}

function groupCandidateDocsByRequirement(candidateDocs = [], reqIdIndex = new Map()) {
  const grouped = {};

  candidateDocs.forEach((doc) => {
    const canonical = resolveCanonicalReqId(doc?.reqId, reqIdIndex);
    if (!canonical) return;

    if (!grouped[canonical]) grouped[canonical] = [];
    grouped[canonical].push(doc);
  });

  return grouped;
}

function collectUploadedCandidates(relatedDocuments = []) {
  return relatedDocuments.reduce((acc, doc) => {
    const uploaded = (doc.candidates || []).filter(isUploadedCandidate);
    return acc.concat(uploaded);
  }, []);
}

function summarizeRequirementCandidates(relatedDocuments = []) {
  const uploadedCandidates = collectUploadedCandidates(relatedDocuments);
  const rejectedCandidates = uploadedCandidates.filter((candidate) =>
    isRejectedStatus(getLatestStatus(candidate))
  );
  const activeCandidates = uploadedCandidates.filter(isActiveCandidate);

  const noactionCandidates = activeCandidates.filter(
    (candidate) => isNoActionTakenCandidate(candidate)
  );

  const actionTakenCandidates = activeCandidates.filter((candidate) =>
    Array.isArray(candidate.Status)
    && candidate.Status.length > 0
    && candidate.Status.some((status) => status?.Status)
    && getLatestStatus(candidate) !== 'No Action Taken'
  );

  return {
    uploadedCandidates,
    uploadedCandidatesCount: uploadedCandidates.length,
    rejectedCandidates,
    rejectedCandidatesCount: rejectedCandidates.length,
    activeCandidates,
    activeCandidatesCount: activeCandidates.length,
    noactionCandidates,
    noactionCandidatesCount: noactionCandidates.length,
    actionTakenCandidatesCount: actionTakenCandidates.length,
  };
}

function indexCandidateDocsByReqId(candidateDocs = []) {
  const index = new Map();

  candidateDocs.forEach((doc, position) => {
    const key = String(doc?.reqId || '').trim();
    if (!key) return;
    if (!index.has(key)) index.set(key, []);
    index.get(key).push({ doc, position });
  });

  return index;
}

function relatedCandidateDocsForRequirement(requirement, index = new Map()) {
  const values = buildCandidateReqIdValues(requirement?._id, requirement);
  const seen = new Set();
  const matches = [];

  values.forEach((value) => {
    (index.get(value) || []).forEach((entry) => {
      const marker = entry.doc?._id != null ? String(entry.doc._id) : entry.position;
      if (seen.has(marker)) return;
      seen.add(marker);
      matches.push(entry);
    });
  });

  matches.sort((left, right) => left.position - right.position);
  return matches.map((entry) => entry.doc);
}

const ADMIN_CANDIDATE_SCALAR_FIELDS = [
  'firstName',
  'lastName',
  'email',
  'mobileNumber',
  'role',
  'ectc',
  'ctc',
  'totalYoe',
  'relevantYoe',
  'candidateSkills',
  'lwd',
  'currentLocation',
  'prefLocation',
  'currentOrg',
  'uploadedOn',
  'date',
  'savedStatus',
  'interviewDate',
  'interviewTime',
  'recruiterId',
  'recruiterName',
  'offerInHand',
  'remark',
  'rejectionStage',
  'rejectedDate',
  'rejectedBy',
  'rejectedByName',
  'rejectionReason',
];

function buildAdminUploadedCandidatePipeline() {
  const projectedCandidate = {
    _id: '$$candidate._id',
  };

  ADMIN_CANDIDATE_SCALAR_FIELDS.forEach((field) => {
    projectedCandidate[field] = `$$candidate.${field}`;
  });

  projectedCandidate.Status = {
    $map: {
      input: { $ifNull: ['$$candidate.Status', []] },
      as: 'status',
      in: {
        _id: '$$status._id',
        Status: '$$status.Status',
        Date: '$$status.Date',
        Remark: '$$status.Remark',
      },
    },
  };

  return [
    {
      $project: {
        reqId: 1,
        candidates: {
          $map: {
            input: {
              $filter: {
                input: { $ifNull: ['$candidates', []] },
                as: 'candidate',
                cond: { $eq: ['$$candidate.savedStatus', 'Uploaded'] },
              },
            },
            as: 'candidate',
            in: projectedCandidate,
          },
        },
      },
    },
  ];
}

function attachStoredDocumentId(value) {
  if (!value || typeof value !== 'object') return value;
  if (value._id != null && value.id == null) {
    value.id = String(value._id);
  }
  return value;
}

function prepareAdminCandidateDocs(candidateDocs = []) {
  return candidateDocs.map((doc) => {
    const candidates = Array.isArray(doc.candidates) ? doc.candidates : [];
    candidates.forEach((candidate) => {
      attachStoredDocumentId(candidate);
      (candidate.Status || []).forEach((entry) => attachStoredDocumentId(entry));
    });
    return doc;
  });
}

function countUploadedCandidatesOnDoc(candidateDoc) {
  if (!candidateDoc || !Array.isArray(candidateDoc.candidates)) return 0;
  return candidateDoc.candidates.filter((candidate) => candidate && candidate.savedStatus === 'Uploaded').length;
}

function selectFirstCandidateDocPerRequirement(candidateDocs = []) {
  const firstByReqId = new Map();
  (candidateDocs || []).forEach((doc) => {
    if (!doc || doc.reqId == null) return;
    const key = String(doc.reqId);
    if (!key || firstByReqId.has(key)) return;
    firstByReqId.set(key, doc);
  });
  return firstByReqId;
}

function countUploadedCandidatesWithFindOne(requirementId, candidateDocs = []) {
  if (requirementId == null) return 0;
  const key = String(requirementId);
  const match = (candidateDocs || []).find((doc) => doc && doc.reqId != null && String(doc.reqId) === key);
  return countUploadedCandidatesOnDoc(match);
}

function attachRequirementCandidateCounts(requirements = [], candidateDocs = []) {
  const firstByReqId = selectFirstCandidateDocPerRequirement(candidateDocs);
  return (requirements || []).map((requirement) => {
    const plain = requirement && typeof requirement.toObject === 'function'
      ? requirement.toObject()
      : { ...(requirement || {}) };
    const key = plain._id == null ? '' : String(plain._id);
    return {
      ...plain,
      candidateCount: countUploadedCandidatesOnDoc(key ? firstByReqId.get(key) : undefined),
    };
  });
}

function buildCandidateReqIdValues(reqId, requirement = null) {
  const values = new Set();

  if (reqId != null && String(reqId).trim() !== '') {
    values.add(String(reqId).trim());
  }

  if (requirement) {
    if (requirement._id) values.add(requirement._id.toString());
    if (requirement.regId != null && String(requirement.regId).trim() !== '') {
      values.add(String(requirement.regId).trim());
    }
  }

  return [...values];
}

module.exports = {
  buildRequirementReqIdIndex,
  resolveCanonicalReqId,
  groupCandidateDocsByRequirement,
  collectUploadedCandidates,
  summarizeRequirementCandidates,
  countUploadedCandidatesOnDoc,
  selectFirstCandidateDocPerRequirement,
  countUploadedCandidatesWithFindOne,
  attachRequirementCandidateCounts,
  buildCandidateReqIdValues,
  indexCandidateDocsByReqId,
  relatedCandidateDocsForRequirement,
  ADMIN_CANDIDATE_SCALAR_FIELDS,
  buildAdminUploadedCandidatePipeline,
  prepareAdminCandidateDocs,
};
