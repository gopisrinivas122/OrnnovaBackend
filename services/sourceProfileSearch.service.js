const CandidateModel = require('../models/Candidate');
const NewRequirment = require('../models/Requirement');
const NewUser = require('../models/User');
const { isValidObjectId } = require('../middleware/validateObjectId');
const { enrichRequirementsWithClientNames } = require('../utils/requirementClient');
const { candidateOwnedByUser } = require('../utils/candidateOwnership.util');
const { isRequirementVisibleToTeamLead, getRequirementsForTeamLead } = require('../utils/teamLeadRequirements');
const { activeUserFilter } = require('../utils/userStatus');
const { loadCandidateDocumentContext } = require('./candidateDocumentUpdate.service');
const { serializeCandidateStatusHistory } = require('../utils/statusRemarks');
const logger = require('../utils/logger');
const {
  MIN_SOURCE_PROFILE_NAME_QUERY_LENGTH,
  MAX_SOURCE_PROFILE_NAME_QUERY_LENGTH,
  normalizeSourceProfileNameQuery,
  escapeSourceProfileNameRegex,
  candidateMatchesSourceProfileName,
  nameTokenPrefixRegexes,
  candidateMatchesDashboardNameSearch,
} = require('../utils/sourceProfileNameMatch');
const {
  buildRequirementMap,
  resolveUploaderIds,
  resolveClientNameForCandidateRow,
  buildUserMap,
  isUploadedOnInRange,
} = require('./adminAnalytics.service');

const DEFAULT_SEARCH_LIMIT = 20;
const MAX_SEARCH_LIMIT = 50;
const SEARCH_COUNT_CAP = 1000;
const SEARCH_MAX_TIME_MS = 5000;

function buildVisibleRequirementIdSet(requirements = []) {
  const ids = new Set();
  requirements.forEach((req) => {
    if (req?._id) ids.add(String(req._id));
    if (req?.regId != null && String(req.regId).trim() !== '') {
      ids.add(String(req.regId).trim());
    }
  });
  return ids;
}

function rowMatchesVisibleRequirement(row, visibleReqIds) {
  const reqId = String(row?.reqId || '').trim();
  return Boolean(reqId) && visibleReqIds.has(reqId);
}

function rowOwnedByAllowedRecruiters(row, allowedRecruiterIds) {
  const ownerIds = resolveUploaderIds(row);
  return ownerIds.some((id) => allowedRecruiterIds.has(String(id)));
}

function groupRowsByRecruiter(scopedRows, users, reqMap) {
  const recruiterIdToCandidates = {};

  scopedRows.forEach((row) => {
    const serialized = serializeCandidateStatusHistory(row.candidate);
    const recruiterIds = Array.isArray(serialized.recruiterId) && serialized.recruiterId.length
      ? serialized.recruiterId.map(String)
      : (row.recruiterIds || []).map(String);

    recruiterIds.forEach((recruiterId) => {
      if (!recruiterId) return;
      if (!recruiterIdToCandidates[recruiterId]) {
        recruiterIdToCandidates[recruiterId] = [];
      }
      recruiterIdToCandidates[recruiterId].push({
        ...serialized,
        client: resolveClientNameForCandidateRow(row, reqMap),
      });
    });
  });

  const userMap = buildUserMap(users);
  const recruiters = Object.keys(recruiterIdToCandidates)
    .map((recruiterId) => {
      const recruiter = userMap.get(recruiterId);
      if (!recruiter) return null;
      return {
        recruiter: {
          _id: recruiter._id,
          EmployeeName: recruiter.EmployeeName || '—',
          UserType: recruiter.UserType,
        },
        candidateCount: recruiterIdToCandidates[recruiterId].length,
        candidates: recruiterIdToCandidates[recruiterId],
      };
    })
    .filter(Boolean)
    .sort((a, b) => (
      (a.recruiter.EmployeeName || '').localeCompare(b.recruiter.EmployeeName || '')
    ));

  const uniqueCandidateIds = new Set();
  scopedRows.forEach((row) => {
    const id = row.candidate._id?.toString();
    if (id) uniqueCandidateIds.add(id);
  });

  return {
    recruiters,
    total: uniqueCandidateIds.size,
  };
}

async function loadActiveTeamIds(user) {
  const teamIds = (user?.Team || []).filter((id) => id != null && String(id).trim());
  if (!teamIds.length) return [];
  const teamUsers = await NewUser.find({
    _id: { $in: teamIds },
    ...activeUserFilter,
  }).select('_id').lean();
  return teamUsers.map((member) => String(member._id));
}

function parseSearchPage(value) {
  const page = Number.parseInt(value, 10);
  if (!Number.isFinite(page) || page < 1) return 1;
  return page;
}

function parseSearchLimit(value) {
  if (value == null || value === '') return DEFAULT_SEARCH_LIMIT;
  const limit = Number.parseInt(value, 10);
  if (!Number.isFinite(limit) || limit < 1) return DEFAULT_SEARCH_LIMIT;
  return Math.min(limit, MAX_SEARCH_LIMIT);
}

function emptySearchResult(query, { page = 1, limit = DEFAULT_SEARCH_LIMIT } = {}) {
  return {
    status: 'Success',
    recruiters: [],
    total: 0,
    page,
    limit,
    query,
  };
}

function compareSourceProfileRows(a, b) {
  const last = String(a?.candidate?.lastName || '').localeCompare(
    String(b?.candidate?.lastName || ''),
    undefined,
    { sensitivity: 'base' },
  );
  if (last) return last;
  const first = String(a?.candidate?.firstName || '').localeCompare(
    String(b?.candidate?.firstName || ''),
    undefined,
    { sensitivity: 'base' },
  );
  if (first) return first;
  return String(a?.candidate?._id || '').localeCompare(String(b?.candidate?._id || ''));
}

function paginateSourceProfileRows(rows, page, limit) {
  const sorted = [...(rows || [])].sort(compareSourceProfileRows);
  const total = sorted.length;
  const safeLimit = parseSearchLimit(limit);
  const pageCount = Math.max(1, Math.ceil(total / safeLimit));
  const safePage = Math.min(parseSearchPage(page), pageCount);
  const start = (safePage - 1) * safeLimit;
  return {
    rows: sorted.slice(start, start + safeLimit),
    total,
    page: total === 0 ? 1 : safePage,
    limit: safeLimit,
  };
}

function scopeMatch({ reqIds, recruiterIds } = {}) {
  const match = {};
  if (Array.isArray(reqIds)) {
    match.reqId = { $in: reqIds };
  }
  if (Array.isArray(recruiterIds) && recruiterIds.length) {
    match.$or = [
      { recruiterId: { $in: recruiterIds } },
      { 'candidates.recruiterId': { $in: recruiterIds } },
    ];
  }
  return match;
}

function hasScopeMatch(match) {
  return Boolean(match && Object.keys(match).length);
}

function recruiterScopeOnUnwound(recruiterIds) {
  if (!Array.isArray(recruiterIds) || !recruiterIds.length) return null;
  return {
    $or: [
      { recruiterId: { $in: recruiterIds } },
      { 'candidates.recruiterId': { $in: recruiterIds } },
    ],
  };
}

function collapsedNameExpr(firstPath, lastPath) {
  const raw = {
    $toLower: {
      $trim: {
        input: {
          $concat: [
            { $ifNull: [firstPath, ''] },
            ' ',
            { $ifNull: [lastPath, ''] },
          ],
        },
      },
    },
  };
  return {
    $reduce: {
      input: { $split: [raw, ' '] },
      initialValue: '',
      in: {
        $cond: [
          { $eq: ['$$this', ''] },
          '$$value',
          {
            $cond: [
              { $eq: ['$$value', ''] },
              '$$this',
              { $concat: ['$$value', ' ', '$$this'] },
            ],
          },
        ],
      },
    },
  };
}

function containsNameExpr(escapedPattern) {
  const first = { $toLower: { $trim: { input: { $ifNull: ['$candidates.firstName', ''] } } } };
  const last = { $toLower: { $trim: { input: { $ifNull: ['$candidates.lastName', ''] } } } };
  const full = collapsedNameExpr('$candidates.firstName', '$candidates.lastName');
  const test = (input) => ({
    $regexMatch: { input, regex: escapedPattern, options: 'i' },
  });
  return { $or: [test(first), test(last), test(full)] };
}

function searchResultProject() {
  return {
    $project: {
      _id: '$candidates._id',
      reqId: 1,
      parentRecruiterIds: '$recruiterId',
      sortLast: { $toLower: { $trim: { input: { $ifNull: ['$candidates.lastName', ''] } } } },
      sortFirst: { $toLower: { $trim: { input: { $ifNull: ['$candidates.firstName', ''] } } } },
      firstName: '$candidates.firstName',
      lastName: '$candidates.lastName',
      role: '$candidates.role',
      ectc: '$candidates.ectc',
      lwd: '$candidates.lwd',
      uploadedOn: '$candidates.uploadedOn',
      savedStatus: '$candidates.savedStatus',
      recruiterId: '$candidates.recruiterId',
      recruiterName: '$candidates.recruiterName',
      Status: {
        $map: {
          input: { $ifNull: ['$candidates.Status', []] },
          as: 'entry',
          in: {
            Status: '$$entry.Status',
            Date: '$$entry.Date',
          },
        },
      },
    },
  };
}

function buildDashboardNameSearchPipeline({
  query,
  reqIds,
  recruiterIds,
  page = 1,
  limit = DEFAULT_SEARCH_LIMIT,
  mode = 'prefix',
} = {}) {
  const safeLimit = parseSearchLimit(limit);
  const safePage = parseSearchPage(page);
  const skip = (safePage - 1) * safeLimit;
  const prefixRegexes = nameTokenPrefixRegexes(query);
  const stages = [];
  const scope = scopeMatch({ reqIds, recruiterIds });

  if (hasScopeMatch(scope)) {
    stages.push({ $match: scope });
  }

  if (mode === 'prefix') {
    const tokenClause = prefixRegexes.length === 1
      ? prefixRegexes[0]
      : { $all: prefixRegexes };
    stages.push({
      $match: {
        'candidates.nameTokens': tokenClause,
        candidates: {
          $elemMatch: {
            savedStatus: 'Uploaded',
            nameTokens: { $all: prefixRegexes },
          },
        },
      },
    });
  }

  stages.push({ $unwind: '$candidates' });

  if (mode === 'prefix') {
    const unwound = {
      'candidates.savedStatus': 'Uploaded',
      'candidates.nameTokens': { $all: prefixRegexes },
    };
    const owner = recruiterScopeOnUnwound(recruiterIds);
    if (owner) unwound.$or = owner.$or;
    stages.push({ $match: unwound });
  } else {
    const escaped = escapeSourceProfileNameRegex(normalizeSourceProfileNameQuery(query));
    const unwound = {
      'candidates.savedStatus': 'Uploaded',
      $expr: containsNameExpr(escaped),
    };
    const owner = recruiterScopeOnUnwound(recruiterIds);
    if (owner) unwound.$or = owner.$or;
    stages.push({ $match: unwound });
    stages.push({ $limit: safeLimit });
  }

  stages.push(searchResultProject());
  stages.push({ $sort: { sortLast: 1, sortFirst: 1, _id: 1 } });

  if (mode === 'contains') {
    return stages;
  }

  stages.push({
    $facet: {
      page: [{ $skip: skip }, { $limit: safeLimit }],
      meta: [{ $limit: SEARCH_COUNT_CAP + 1 }, { $count: 'total' }],
    },
  });
  return stages;
}

function aggregationDocToRow(doc) {
  return {
    reqId: doc?.reqId != null ? String(doc.reqId) : '',
    recruiterIds: Array.isArray(doc?.parentRecruiterIds) ? doc.parentRecruiterIds.map(String) : [],
    candidate: {
      _id: doc?._id,
      firstName: doc?.firstName || '',
      lastName: doc?.lastName || '',
      role: doc?.role || '',
      ectc: doc?.ectc || '',
      lwd: doc?.lwd || '',
      uploadedOn: doc?.uploadedOn || null,
      savedStatus: doc?.savedStatus || '',
      recruiterId: doc?.recruiterId || [],
      recruiterName: doc?.recruiterName || '',
      Status: Array.isArray(doc?.Status) ? doc.Status : [],
    },
  };
}

function isMaxTimeError(error) {
  return error?.code === 50 || error?.codeName === 'MaxTimeMSExpired';
}

function runSearchAggregate(pipeline) {
  return CandidateModel.aggregate(pipeline).option({
    maxTimeMS: SEARCH_MAX_TIME_MS,
    allowDiskUse: true,
  });
}

function toPublicSearchCandidate(candidate) {
  const status = Array.isArray(candidate?.Status)
    ? candidate.Status.map((entry) => ({
      Status: entry?.Status || '',
      Date: entry?.Date || null,
    }))
    : [];

  return serializeCandidateStatusHistory({
    _id: candidate?._id,
    firstName: candidate?.firstName || '',
    lastName: candidate?.lastName || '',
    role: candidate?.role || '',
    ectc: candidate?.ectc || '',
    lwd: candidate?.lwd || '',
    uploadedOn: candidate?.uploadedOn || null,
    savedStatus: candidate?.savedStatus || '',
    recruiterId: Array.isArray(candidate?.recruiterId)
      ? candidate.recruiterId
      : (candidate?.recruiterId ? [candidate.recruiterId] : []),
    recruiterName: candidate?.recruiterName || '',
    Status: status,
  });
}

function requirementsForRows(requirements, rows) {
  const ids = new Set(
    (rows || []).map((row) => String(row.reqId || '').trim()).filter(Boolean),
  );
  return (requirements || []).filter((req) => {
    const id = req?._id ? String(req._id) : '';
    const regId = req?.regId != null ? String(req.regId).trim() : '';
    return (id && ids.has(id)) || (regId && ids.has(regId));
  });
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

async function resolveRequirementMap(pageRows, requirementSource) {
  if (!pageRows.length) return buildRequirementMap([]);
  const matched = requirementSource ? requirementsForRows(requirementSource, pageRows) : [];
  if (matched.length) {
    return buildRequirementMap(await enrichRequirementsWithClientNames(matched));
  }
  return loadRequirementMapForRows(pageRows);
}

function uploaderLookupQuery(recruiterIds) {
  return { _id: { $in: recruiterIds } };
}

function collectGroupedRecruiterIds(rows) {
  const ids = new Set();
  (rows || []).forEach((row) => {
    const candidateRecruiterId = row.candidate?.recruiterId;
    const fromCandidate = Array.isArray(candidateRecruiterId)
      ? candidateRecruiterId.map(String)
      : (candidateRecruiterId ? [String(candidateRecruiterId)] : []);
    const fromDoc = (row.recruiterIds || []).map(String);
    [...fromCandidate, ...fromDoc].forEach((id) => {
      if (id && isValidObjectId(id)) ids.add(id);
    });
  });
  return [...ids];
}

async function buildSearchResponse(rows, {
  query,
  page,
  limit,
  requirementSource,
  total,
  alreadyPaged = false,
} = {}) {
  const pageResult = alreadyPaged
    ? {
      rows,
      total: Number.isFinite(total) ? total : rows.length,
      page: parseSearchPage(page),
      limit: parseSearchLimit(limit),
    }
    : paginateSourceProfileRows(rows, page, limit);
  const pageRows = pageResult.rows.map((row) => ({
    ...row,
    candidate: toPublicSearchCandidate(row.candidate),
  }));
  const reqMap = await resolveRequirementMap(pageRows, requirementSource);
  const recruiterIdList = collectGroupedRecruiterIds(pageRows);
  const users = recruiterIdList.length
    ? await NewUser.find(uploaderLookupQuery(recruiterIdList))
      .select('_id EmployeeName UserType')
      .lean()
    : [];
  const grouped = groupRowsByRecruiter(pageRows, users, reqMap);
  const recruiters = grouped.recruiters.map((group) => ({
    ...group,
    candidates: [...group.candidates].sort((a, b) => compareSourceProfileRows(
      { candidate: a },
      { candidate: b },
    )),
  }));

  return {
    status: 'Success',
    recruiters,
    total: pageResult.total,
    page: pageResult.page,
    limit: pageResult.limit,
    query,
  };
}

function selectVisibleRequirementsForTeamLead(requirements, user) {
  return (requirements || []).filter((req) => isRequirementVisibleToTeamLead(user, req, 'all'));
}

function filterTeamLeadProfileRows(rows, {
  visibleReqIds,
  allowedRecruiterIds,
  fromDate = '',
  toDate = '',
  name = '',
} = {}) {
  return (rows || []).filter((row) => {
    if (!rowMatchesVisibleRequirement(row, visibleReqIds)) return false;
    if (!rowOwnedByAllowedRecruiters(row, allowedRecruiterIds)) return false;
    if ((fromDate || toDate) && !isUploadedOnInRange(row.candidate?.uploadedOn, fromDate, toDate)) {
      return false;
    }
    if (name && !candidateMatchesSourceProfileName(row.candidate, name)) return false;
    return true;
  });
}

function dedupeSourceProfileRows(rows = []) {
  const seen = new Set();
  const unique = [];
  rows.forEach((row) => {
    const id = row?.candidate?._id?.toString();
    if (id) {
      if (seen.has(id)) return;
      seen.add(id);
    }
    unique.push(row);
  });
  return unique;
}

function keepSearchRowsInScope(rows, { visibleReqIds, allowedRecruiterIds, query } = {}) {
  return (rows || []).filter((row) => {
    if (visibleReqIds && !rowMatchesVisibleRequirement(row, visibleReqIds)) return false;
    if (allowedRecruiterIds && !rowOwnedByAllowedRecruiters(row, allowedRecruiterIds)) return false;
    if (query && !candidateMatchesDashboardNameSearch(row.candidate, query)) return false;
    return true;
  });
}

async function loadNameSearchPage({
  query,
  reqIds,
  recruiterIds,
  page,
  limit,
  visibleReqIds,
  allowedRecruiterIds,
}) {
  const safeLimit = parseSearchLimit(limit);
  const safePage = parseSearchPage(page);
  const prefixAgg = await runSearchAggregate(buildDashboardNameSearchPipeline({
    query,
    reqIds,
    recruiterIds,
    page: safePage,
    limit: safeLimit,
    mode: 'prefix',
  }));
  const facet = prefixAgg[0] || { page: [], meta: [] };
  const prefixRows = dedupeSourceProfileRows(keepSearchRowsInScope(
    (facet.page || []).map(aggregationDocToRow),
    { visibleReqIds, allowedRecruiterIds, query },
  ));
  const rawTotal = facet.meta?.[0]?.total || 0;
  const capped = rawTotal > SEARCH_COUNT_CAP;
  let total = capped ? SEARCH_COUNT_CAP : rawTotal;
  let rows = prefixRows;

  if (safePage === 1 && prefixRows.length < safeLimit) {
    try {
      const fallbackDocs = await runSearchAggregate(buildDashboardNameSearchPipeline({
        query,
        reqIds,
        recruiterIds,
        page: 1,
        limit: safeLimit,
        mode: 'contains',
      }));
      const fallbackRows = dedupeSourceProfileRows(keepSearchRowsInScope(
        (fallbackDocs || []).map(aggregationDocToRow),
        { visibleReqIds, allowedRecruiterIds, query },
      ));
      const seen = new Set(prefixRows.map((row) => String(row?.candidate?._id || '')));
      const extra = fallbackRows.filter((row) => !seen.has(String(row?.candidate?._id || '')));
      rows = dedupeSourceProfileRows([...prefixRows, ...extra])
        .sort(compareSourceProfileRows)
        .slice(0, safeLimit);
      if (!capped) {
        total = Math.max(total, rows.length);
      }
    } catch (error) {
      if (!isMaxTimeError(error)) throw error;
      logger.warn('Source profile contains fallback timed out', { queryLength: String(query || '').length });
    }
  }

  return { rows, total, page: safePage, capped };
}

async function searchDashboardSourceProfiles({
  actorId,
  actorRole,
  name = '',
  page,
  limit,
} = {}) {
  const query = normalizeSourceProfileNameQuery(name);
  const safeLimit = parseSearchLimit(limit);
  const safePage = parseSearchPage(page);

  if (!query || query.length < MIN_SOURCE_PROFILE_NAME_QUERY_LENGTH) {
    return emptySearchResult(query, { page: 1, limit: safeLimit });
  }
  if (query.length > MAX_SOURCE_PROFILE_NAME_QUERY_LENGTH) {
    return { status: 'Error', msg: 'Search text is too long.', statusCode: 400 };
  }
  if (!actorId || !isValidObjectId(String(actorId))) {
    return { status: 'Error', msg: 'Authentication required.', statusCode: 401 };
  }

  const user = await NewUser.findById(actorId)
    .select('_id EmployeeName UserType Team Requirements excludedRequirements')
    .lean();

  if (!user) {
    return { status: 'Error', msg: 'User not found.', statusCode: 404 };
  }

  const dbRole = user.UserType;
  if ((dbRole !== 'Admin' && dbRole !== 'TeamLead')
    || (actorRole && actorRole !== 'Admin' && actorRole !== 'TeamLead')) {
    return { status: 'Error', msg: 'You do not have permission to search source profiles.', statusCode: 403 };
  }

  let requirementSource;
  let reqIds;
  let recruiterIds;

  if (dbRole === 'TeamLead') {
    const [visibleRequirements, activeTeamIds] = await Promise.all([
      getRequirementsForTeamLead(user, { lean: true }),
      loadActiveTeamIds(user),
    ]);
    if (!visibleRequirements.length) {
      return emptySearchResult(query, { page: safePage, limit: safeLimit });
    }

    const visibleReqIds = buildVisibleRequirementIdSet(visibleRequirements);
    const allowedRecruiterIds = new Set([String(user._id), ...activeTeamIds]);
    requirementSource = visibleRequirements;
    reqIds = [...visibleReqIds];
    recruiterIds = [...allowedRecruiterIds];
  }

  let pageResult;
  try {
    pageResult = await loadNameSearchPage({
      query,
      reqIds,
      recruiterIds,
      page: safePage,
      limit: safeLimit,
      visibleReqIds: reqIds ? new Set(reqIds) : null,
      allowedRecruiterIds: recruiterIds ? new Set(recruiterIds) : null,
    });
  } catch (error) {
    if (isMaxTimeError(error)) {
      logger.warn('Source profile search timed out', {
        actorId: String(user._id),
        role: dbRole,
        queryLength: query.length,
      });
      return {
        status: 'Error',
        msg: 'Search took too long. Try a more specific name.',
        statusCode: 503,
      };
    }
    throw error;
  }

  const result = await buildSearchResponse(pageResult.rows, {
    query,
    page: pageResult.page,
    limit: safeLimit,
    requirementSource,
    total: pageResult.total,
    alreadyPaged: true,
  });
  logger.info('Source profile search completed', {
    actorId: String(user._id),
    role: dbRole,
    queryLength: query.length,
    total: result.total,
    page: result.page,
  });
  return result;
}

async function listTeamLeadSourceProfiles(options = {}) {
  const { listTeamLeadSourceProfilesView } = require('./sourceProfilesView.service');
  return listTeamLeadSourceProfilesView(options);
}

async function canAuthenticatedUserViewSourceProfile(actorId, actorRole, candidateId) {
  if (!candidateId) {
    return { ok: false, statusCode: 400, message: 'Candidate id is required.' };
  }

  const context = await loadCandidateDocumentContext(candidateId);
  if (context.error) {
    return { ok: false, statusCode: context.error.statusCode || 404, message: context.error.message };
  }

  if (actorRole === 'Admin') {
    return { ok: true };
  }

  const user = await NewUser.findById(actorId)
    .select('_id UserType Team Requirements excludedRequirements')
    .lean();
  if (!user) {
    return { ok: false, statusCode: 401, message: 'Authentication required.' };
  }

  if (user.UserType === 'User' || actorRole === 'User') {
    const allowed = candidateOwnedByUser(context.candidate, context.docRecruiterIds, actorId);
    return allowed
      ? { ok: true }
      : { ok: false, statusCode: 403, message: 'You do not have permission to view this source profile.' };
  }

  if (user.UserType !== 'TeamLead') {
    return { ok: false, statusCode: 403, message: 'You do not have permission to view this source profile.' };
  }

  const rawReqId = String(context.reqId || '').trim();
  const orConditions = [];
  if (rawReqId) orConditions.push({ regId: rawReqId });
  if (rawReqId && isValidObjectId(rawReqId)) orConditions.push({ _id: rawReqId });
  const requirement = orConditions.length
    ? await NewRequirment.findOne({ $or: orConditions }).lean()
    : null;

  if (!isRequirementVisibleToTeamLead(user, requirement, 'all')) {
    return { ok: false, statusCode: 403, message: 'You do not have permission to view this source profile.' };
  }

  const activeTeamIds = await loadActiveTeamIds(user);
  const allowedRecruiterIds = new Set([String(user._id), ...activeTeamIds]);
  const owned = candidateOwnedByUser(context.candidate, context.docRecruiterIds, actorId)
    || (Array.isArray(context.docRecruiterIds)
      ? context.docRecruiterIds.some((id) => allowedRecruiterIds.has(String(id)))
      : allowedRecruiterIds.has(String(context.docRecruiterIds || '')))
    || (Array.isArray(context.candidate?.recruiterId)
      ? context.candidate.recruiterId.some((id) => allowedRecruiterIds.has(String(id)))
      : allowedRecruiterIds.has(String(context.candidate?.recruiterId || '')));

  return owned
    ? { ok: true }
    : { ok: false, statusCode: 403, message: 'You do not have permission to view this source profile.' };
}

module.exports = {
  normalizeSourceProfileNameQuery,
  candidateMatchesSourceProfileName,
  parseSearchPage,
  parseSearchLimit,
  paginateSourceProfileRows,
  buildDashboardNameSearchPipeline,
  uploaderLookupQuery,
  keepSearchRowsInScope,
  buildVisibleRequirementIdSet,
  rowMatchesVisibleRequirement,
  rowOwnedByAllowedRecruiters,
  selectVisibleRequirementsForTeamLead,
  filterTeamLeadProfileRows,
  dedupeSourceProfileRows,
  searchDashboardSourceProfiles,
  listTeamLeadSourceProfiles,
  canAuthenticatedUserViewSourceProfile,
};
