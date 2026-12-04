const CandidateModel = require('../models/Candidate');
const NewRequirment = require('../models/Requirement');
const NewUser = require('../models/User');
const { isValidObjectId } = require('../middleware/validateObjectId');
const { enrichRequirementsWithClientNames } = require('../utils/requirementClient');
const { activeUserFilter } = require('../utils/userStatus');
const { getRequirementsForTeamLead } = require('../utils/teamLeadRequirements');
const { buildVisibleRequirementIdSet, parseSearchPage, parseSearchLimit } = require('./sourceProfileSearch.service');
const {
  buildRequirementMap,
  resolveClientNameForCandidateRow,
} = require('./adminAnalytics.service');
const {
  resolveProfilesViewRange,
  buildSourceProfilesPipeline,
  normalizeProfileStatusFilter,
  normalizeProfileNameFilter,
} = require('../utils/sourceProfilesViewQuery');

const MAX_PAGE = 10000;

function emptyViewResult(range, page, limit) {
  return {
    status: 'Success',
    recruiters: [],
    total: 0,
    page,
    limit,
    period: {
      fromDate: range?.fromDate || null,
      toDate: range?.toDate || null,
    },
  };
}

function validationError(result) {
  return { status: 'Error', msg: result.error, statusCode: result.statusCode || 400 };
}

async function loadActiveTeamIds(user) {
  const teamIds = (user?.Team || [])
    .map((id) => String(id || '').trim())
    .filter((id) => isValidObjectId(id));
  if (!teamIds.length) return [];
  const teamUsers = await NewUser.find({
    _id: { $in: teamIds },
    ...activeUserFilter,
  }).select('_id').lean();
  return teamUsers.map((member) => String(member._id));
}

async function loadRequirementMapForRows(rows) {
  const reqIds = [...new Set(
    (rows || []).map((row) => String(row.reqId || '').trim()).filter(Boolean),
  )];
  if (!reqIds.length) return buildRequirementMap([]);

  const objectIds = reqIds.filter((id) => isValidObjectId(id));
  const orConditions = [{ regId: { $in: reqIds } }];
  if (objectIds.length) orConditions.push({ _id: { $in: objectIds } });

  const raw = await NewRequirment.find({ $or: orConditions })
    .select('_id regId client clientId role')
    .lean();
  return buildRequirementMap(await enrichRequirementsWithClientNames(raw));
}

function toListCandidate(row, reqMap) {
  const history = Array.isArray(row.statusHistory) ? row.statusHistory : [];
  return {
    _id: row._id,
    firstName: row.firstName || '',
    lastName: row.lastName || '',
    role: row.role || '',
    ectc: row.ectc || '',
    lwd: row.lwd || '',
    uploadedOn: row.uploadedOn || null,
    savedStatus: row.savedStatus || 'Uploaded',
    recruiterName: row.recruiterName || '',
    recruiterId: row.recruiter?._id ? [String(row.recruiter._id)] : [],
    currentStatus: row.latestStatus || 'No Action Taken',
    Status: history.map((entry) => ({
      _id: entry?._id,
      Status: entry?.Status || '',
      Date: entry?.Date || null,
    })),
    client: resolveClientNameForCandidateRow({ reqId: String(row.reqId || '') }, reqMap),
  };
}

function groupRows(rows, reqMap) {
  const groups = [];
  const indexByRecruiter = new Map();

  rows.forEach((row) => {
    const recruiterId = String(row.recruiter?._id || '');
    if (!indexByRecruiter.has(recruiterId)) {
      indexByRecruiter.set(recruiterId, groups.length);
      groups.push({
        recruiter: {
          _id: row.recruiter._id,
          EmployeeName: row.recruiter.EmployeeName || '—',
          UserType: row.recruiter.UserType,
        },
        candidates: [],
      });
    }
    groups[indexByRecruiter.get(recruiterId)].candidates.push(toListCandidate(row, reqMap));
  });

  groups.forEach((group) => {
    group.candidateCount = group.candidates.length;
  });
  return groups;
}

async function listFilteredSourceProfiles({
  reqIds,
  recruiterIds,
  fromDate,
  toDate,
  name,
  status,
  page,
  limit,
}) {
  const range = resolveProfilesViewRange(fromDate, toDate);
  if (range.error) return validationError(range);

  const statusFilter = normalizeProfileStatusFilter(status);
  if (statusFilter.error) return validationError(statusFilter);
  const nameFilter = normalizeProfileNameFilter(name);
  if (nameFilter.error) return validationError(nameFilter);

  const safeLimit = parseSearchLimit(limit);
  let safePage = Math.min(parseSearchPage(page), MAX_PAGE);

  if (range.empty || (Array.isArray(reqIds) && reqIds.length === 0)) {
    return emptyViewResult(range, 1, safeLimit);
  }

  const runPage = async (requestedPage) => {
    const pipeline = buildSourceProfilesPipeline({
      reqIds,
      recruiterIds,
      start: range.start,
      end: range.end,
      status: statusFilter.status,
      namePattern: nameFilter.pattern,
      skip: (requestedPage - 1) * safeLimit,
      limit: safeLimit,
      userCollection: NewUser.collection.name,
    });
    const [result] = await CandidateModel.aggregate(pipeline).allowDiskUse(true);
    return {
      total: result?.meta?.[0]?.total || 0,
      rows: result?.rows || [],
    };
  };

  let pageResult = await runPage(safePage);
  if (!pageResult.rows.length && pageResult.total > 0 && (safePage - 1) * safeLimit >= pageResult.total) {
    safePage = Math.max(1, Math.ceil(pageResult.total / safeLimit));
    pageResult = await runPage(safePage);
  }

  const { total, rows } = pageResult;
  const reqMap = await loadRequirementMapForRows(rows);

  return {
    status: 'Success',
    recruiters: groupRows(rows, reqMap),
    total,
    page: safePage,
    limit: safeLimit,
    period: {
      fromDate: range.fromDate,
      toDate: range.toDate,
    },
  };
}

async function assertDatabaseRole(actorId, actorRole, expectedRole) {
  if (!actorId || !isValidObjectId(String(actorId))) {
    return { status: 'Error', msg: 'Authentication required.', statusCode: 401 };
  }

  const user = await NewUser.findById(actorId)
    .select('_id EmployeeName UserType Team Requirements excludedRequirements')
    .lean();

  if (!user) {
    return { status: 'Error', msg: 'User not found.', statusCode: 404 };
  }
  if (user.UserType !== expectedRole || (actorRole && actorRole !== expectedRole)) {
    return { status: 'Error', msg: 'You do not have permission to view source profiles.', statusCode: 403 };
  }
  return { user };
}

async function listAdminSourceProfiles({
  actorId,
  actorRole,
  fromDate = '',
  toDate = '',
  name = '',
  status = '',
  page,
  limit,
} = {}) {
  const access = await assertDatabaseRole(actorId, actorRole, 'Admin');
  if (access.status === 'Error') return access;

  return listFilteredSourceProfiles({
    fromDate,
    toDate,
    name,
    status,
    page,
    limit,
  });
}

async function listTeamLeadSourceProfilesView({
  actorId,
  actorRole,
  fromDate = '',
  toDate = '',
  name = '',
  status = '',
  page,
  limit,
} = {}) {
  const access = await assertDatabaseRole(actorId, actorRole, 'TeamLead');
  if (access.status === 'Error') return access;

  const { user } = access;
  const [visibleRequirements, activeTeamIds] = await Promise.all([
    getRequirementsForTeamLead(user, { lean: true }),
    loadActiveTeamIds(user),
  ]);
  const visibleReqIds = [...buildVisibleRequirementIdSet(visibleRequirements)];
  const allowedRecruiterIds = [String(user._id), ...activeTeamIds];

  return listFilteredSourceProfiles({
    reqIds: visibleReqIds,
    recruiterIds: allowedRecruiterIds,
    fromDate,
    toDate,
    name,
    status,
    page,
    limit,
  });
}

module.exports = {
  listAdminSourceProfiles,
  listTeamLeadSourceProfilesView,
};
