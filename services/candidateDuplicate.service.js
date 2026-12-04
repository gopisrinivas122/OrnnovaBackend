const NewRequirment = require('../models/Requirement');
const CandidateModel = require('../models/Candidate');

function normalizeEmail(email = '') {
  return String(email).trim().toLowerCase();
}

function normalizeMobile(mobile = '') {
  return String(mobile).replace(/\D/g, '');
}

async function resolveClientId({ clientId, reqId }) {
  if (clientId) return clientId.toString();
  if (!reqId) return null;
  const requirement = await NewRequirment.findById(reqId).select('clientId').lean();
  return requirement?.clientId?.toString() || null;
}

const DUPLICATE_CANDIDATE_FIELDS = [
  'reqId',
  'candidates._id',
  'candidates.firstName',
  'candidates.lastName',
  'candidates.email',
  'candidates.mobileNumber',
  'candidates.uploadedOn',
  'candidates.date',
].join(' ');

function findDuplicateMatch({
  candidateDocs = [],
  requirements = [],
  email,
  mobileNumber,
  excludeCandidateId,
  clientId,
  sixMonthsAgo,
}) {
  const normalizedEmail = normalizeEmail(email);
  const normalizedMobile = normalizeMobile(mobileNumber);
  const resolvedClientId = clientId ? String(clientId) : '';
  const clientByReqId = new Map(
    requirements.map((req) => [req._id.toString(), req.clientId?.toString()])
  );

  for (const doc of candidateDocs) {
    const docClientId = clientByReqId.get(doc.reqId?.toString());
    if (docClientId !== resolvedClientId) continue;

    for (const candidate of doc.candidates || []) {
      if (excludeCandidateId && candidate._id?.toString() === excludeCandidateId.toString()) continue;
      if (normalizeEmail(candidate.email) !== normalizedEmail) continue;
      if (normalizeMobile(candidate.mobileNumber) !== normalizedMobile) continue;

      const uploadedOn = new Date(candidate.uploadedOn || candidate.date);
      if (Number.isNaN(uploadedOn.getTime()) || uploadedOn < sixMonthsAgo) continue;

      const requirement = requirements.find((req) => req._id.toString() === doc.reqId?.toString());

      return {
        isDuplicate: true,
        message:
          'This candidate (same Mobile Number + Email ID) was already submitted for this client within the last 6 months.',
        match: {
          candidateName: `${candidate.firstName || ''} ${candidate.lastName || ''}`.trim(),
          client: requirement?.client || '—',
          uploadedOn,
          reqId: doc.reqId,
        },
      };
    }
  }

  return { isDuplicate: false };
}

async function checkDuplicateCandidate({ email, mobileNumber, clientId, reqId, excludeCandidateId }) {
  const resolvedClientId = await resolveClientId({ clientId, reqId });

  if (!resolvedClientId || !email || !mobileNumber) {
    return { isDuplicate: false };
  }

  const sixMonthsAgo = new Date();
  sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);

  const requirements = await NewRequirment.find({ clientId: resolvedClientId })
    .select('_id clientId client')
    .lean();
  if (!requirements.length) return { isDuplicate: false };

  const candidateDocs = await CandidateModel.find({
    reqId: { $in: requirements.map((requirement) => requirement._id.toString()) },
  }).select(DUPLICATE_CANDIDATE_FIELDS).lean();

  return findDuplicateMatch({
    candidateDocs,
    requirements,
    email,
    mobileNumber,
    excludeCandidateId,
    clientId: resolvedClientId,
    sixMonthsAgo,
  });
}

module.exports = {
  checkDuplicateCandidate,
  findDuplicateMatch,
  normalizeEmail,
  normalizeMobile,
  DUPLICATE_CANDIDATE_FIELDS,
};
