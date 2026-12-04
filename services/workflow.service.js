const NewRequirment = require('../models/Requirement');
const { enrichRequirementsWithClientNames } = require('../utils/requirementClient');
const NewUser = require('../models/User');
const CandidateModel = require('../models/Candidate');
const {
  flattenUploadedCandidates,
  buildRequirementMap,
} = require('./adminAnalytics.service');
const {
  getLatestStatus,
  getLatestStatusActionDate,
  parseInterviewDate,
} = require('../utils/candidateStatusMap');
const { computeTodayMonitorPayload } = require('./todayMonitor.service');
const { isSameISTDay } = require('../utils/istDate');
const { getExcludedRequirementIdSet } = require('../utils/teamLeadRequirements');
const { isValidObjectId } = require('../middleware/validateObjectId');
const {
  listPersistedNotificationsForUser,
  countUnreadPersistedNotifications,
} = require('./statusRemarkNotification.service');

function formatInterviewLabel(interviewDate, interviewTime) {
  if (!interviewDate) return '—';
  const parsed = parseInterviewDate(interviewDate);
  if (!parsed) return '—';
  const dateLabel = parsed.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  return interviewTime ? `${dateLabel} ${interviewTime}` : dateLabel;
}

function buildUserMap(users = []) {
  const map = new Map();
  users.forEach((user) => map.set(user._id.toString(), user));
  return map;
}

function resolveRecruiterName(row, userMap) {
  if (row.candidate.recruiterName) return row.candidate.recruiterName;
  const recruiterId = row.recruiterIds[0];
  if (recruiterId && userMap.has(recruiterId)) {
    return userMap.get(recruiterId).EmployeeName || 'Unknown';
  }
  return 'Unknown';
}

function buildScope(user, requirements = []) {
  if (!user) {
    return { requirementIds: new Set(), recruiterIds: new Set() };
  }

  if (user.UserType === 'Admin') {
    return {
      requirementIds: new Set(requirements.map((req) => req._id.toString())),
      recruiterIds: null,
    };
  }

  if (user.UserType === 'TeamLead') {
    const clientIds = new Set((user.Clients || []).map(String));
    const assignedReqIds = new Set((user.Requirements || []).map(String));
    const excludedReqIds = getExcludedRequirementIdSet(user);
    const recruiterIds = new Set([user._id.toString(), ...(user.Team || []).map(String)]);
    const requirementIds = new Set();

    requirements.forEach((req) => {
      const reqId = req._id.toString();
      if (excludedReqIds.has(reqId)) return;
      if (clientIds.has(String(req.clientId)) || assignedReqIds.has(reqId)) {
        requirementIds.add(reqId);
      }
    });

    return { requirementIds, recruiterIds };
  }

  const requirementIds = new Set((user.Requirements || []).map(String));
  return {
    requirementIds,
    recruiterIds: new Set([user._id.toString()]),
  };
}

function rowInScope(row, scope) {
  if (!scope.requirementIds.has(row.reqId)) return false;
  if (!scope.recruiterIds) return true;
  return row.recruiterIds.some((id) => scope.recruiterIds.has(id));
}

function computeTodayMonitor(rows, reqMap, userMap, scope) {
  const payload = computeTodayMonitorPayload(
    rows,
    reqMap,
    userMap,
    scope,
    rowInScope,
    { formatInterviewLabel, resolveRecruiterName },
  );
  return payload.items;
}

function computeUpcomingInterviewsList(rows, reqMap, userMap, scope, days = 7) {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const end = new Date(now);
  end.setDate(end.getDate() + days);
  end.setHours(23, 59, 59, 999);

  return rows
    .filter((row) => rowInScope(row, scope))
    .map((row) => {
      const interviewDate = parseInterviewDate(row.candidate.interviewDate);
      if (!interviewDate) return null;
      if (interviewDate < now || interviewDate > end) return null;

      const req = reqMap.get(row.reqId);
      const name = `${row.candidate.firstName || ''} ${row.candidate.lastName || ''}`.trim();

      return {
        candidateId: row.candidate._id?.toString(),
        candidateName: name || '—',
        client: req?.client || '—',
        role: row.candidate.role || req?.role || '—',
        regId: req?.regId || row.reqId,
        requirementId: row.reqId,
        status: getLatestStatus(row.candidate),
        recruiter: resolveRecruiterName(row, userMap),
        interviewDate: interviewDate.toISOString(),
        interviewTime: row.candidate.interviewTime || '',
        interviewDateLabel: formatInterviewLabel(row.candidate.interviewDate, row.candidate.interviewTime),
      };
    })
    .filter(Boolean)
    .sort((a, b) => new Date(a.interviewDate) - new Date(b.interviewDate));
}

function computeNotifications(rows, reqMap, userMap, scope, user) {
  const notifications = [];
  const today = new Date();

  const monitorItems = computeTodayMonitor(rows, reqMap, userMap, scope);
  const highPriority = monitorItems.filter((item) => item.priority === 'high').length;
  if (monitorItems.length > 0) {
    notifications.push({
      id: 'today-monitor',
      type: 'monitor',
      title: `${monitorItems.length} profile(s) to monitor today`,
      message: highPriority > 0
        ? `${highPriority} need urgent follow-up (interviews, offers, or pending action).`
        : 'Review uploaded and updated candidates for today.',
      link: '/work/today',
      createdAt: today.toISOString(),
      unread: true,
      persisted: false,
    });
  }

  const interviewsToday = computeUpcomingInterviewsList(rows, reqMap, userMap, scope, 1)
    .filter((item) => isSameISTDay(parseInterviewDate(item.interviewDate), today));
  if (interviewsToday.length > 0) {
    notifications.push({
      id: 'interviews-today',
      type: 'interview',
      title: `${interviewsToday.length} interview(s) scheduled today`,
      message: interviewsToday.map((item) => `${item.candidateName} — ${item.client}`).slice(0, 3).join(', '),
      link: '/work/interviews',
      createdAt: today.toISOString(),
      unread: true,
      persisted: false,
    });
  }

  const upcoming = computeUpcomingInterviewsList(rows, reqMap, userMap, scope, 3);
  if (upcoming.length > interviewsToday.length) {
    notifications.push({
      id: 'interviews-upcoming',
      type: 'interview',
      title: `${upcoming.length} upcoming interview(s) in next 3 days`,
      message: 'Open the interview schedule to review dates and times.',
      link: '/work/interviews',
      createdAt: today.toISOString(),
      unread: true,
      persisted: false,
    });
  }

  if (user?.UserType === 'TeamLead') {
    const uploadedToday = rows.filter(
      (row) => rowInScope(row, scope) && isSameISTDay(row.candidate.uploadedOn, today)
    ).length;
    if (uploadedToday > 0) {
      notifications.push({
        id: 'team-uploads-today',
        type: 'upload',
        title: `${uploadedToday} new team upload(s) today`,
        message: 'Check candidate submissions from your recruiters.',
        link: '/team/profiles',
        createdAt: today.toISOString(),
        unread: true,
        persisted: false,
      });
    }
  }

  return notifications.slice(0, 8);
}

const WORKFLOW_REQUIREMENT_FIELDS = '_id client clientId role regId requirementtype';
const WORKFLOW_CANDIDATE_FIELDS = [
  'reqId',
  'recruiterId',
  'candidates._id',
  'candidates.firstName',
  'candidates.lastName',
  'candidates.recruiterName',
  'candidates.role',
  'candidates.interviewDate',
  'candidates.interviewTime',
  'candidates.uploadedOn',
  'candidates.date',
  'candidates.savedStatus',
  'candidates.Status.Status',
  'candidates.Status.Date',
].join(' ');
const WORKFLOW_USER_FIELDS = '_id UserType Clients Requirements Team excludedRequirements EmployeeName';

function buildWorkflowReadPlan(user) {
  if (!user) return null;
  const userId = user._id.toString();

  if (user.UserType === 'Admin') {
    return { requirementFilter: {}, candidateRecruiterIds: null };
  }

  if (user.UserType === 'TeamLead') {
    const clientIds = (user.Clients || []).map(String).filter(Boolean);
    const assignedIds = (user.Requirements || []).map(String).filter(Boolean);
    const excludedIds = [...getExcludedRequirementIdSet(user)];
    const or = [];
    if (clientIds.length) or.push({ clientId: { $in: clientIds } });
    if (assignedIds.length) or.push({ _id: { $in: assignedIds } });
    const candidateRecruiterIds = [userId, ...(user.Team || []).map(String)];
    if (!or.length) return { requirementFilter: null, candidateRecruiterIds };
    const requirementFilter = { $or: or };
    if (excludedIds.length) requirementFilter._id = { $nin: excludedIds };
    return { requirementFilter, candidateRecruiterIds };
  }

  const assignedIds = (user.Requirements || []).map(String).filter(Boolean);
  return {
    requirementFilter: assignedIds.length ? { _id: { $in: assignedIds } } : null,
    candidateRecruiterIds: [userId],
  };
}

function buildWorkflowCandidateFilter(requirementIds, recruiterIds) {
  const ids = [...requirementIds].map(String).filter(Boolean);
  if (!ids.length) return null;
  const filter = { reqId: { $in: ids } };
  if (Array.isArray(recruiterIds)) {
    filter.recruiterId = { $in: recruiterIds.map(String) };
  }
  return filter;
}

function collectRecruiterIdsForNameLookup(rows = []) {
  const ids = new Set();
  rows.forEach((row) => {
    if (row.candidate?.recruiterName) return;
    const recruiterId = row.recruiterIds?.[0];
    if (recruiterId) ids.add(String(recruiterId));
  });
  return [...ids];
}

async function loadWorkflowDataForUser(userId) {
  if (!userId || !isValidObjectId(userId)) return null;

  const user = await NewUser.findById(userId).select(WORKFLOW_USER_FIELDS).lean();
  if (!user) return null;

  const plan = buildWorkflowReadPlan(user);
  const rawRequirements = plan.requirementFilter
    ? await NewRequirment.find(plan.requirementFilter).select(WORKFLOW_REQUIREMENT_FIELDS).lean()
    : [];
  const requirements = await enrichRequirementsWithClientNames(rawRequirements);
  const scope = buildScope(user, requirements);
  const candidateFilter = buildWorkflowCandidateFilter(scope.requirementIds, scope.recruiterIds);
  const candidateDocs = candidateFilter
    ? await CandidateModel.find(candidateFilter).select(WORKFLOW_CANDIDATE_FIELDS).lean()
    : [];
  const rows = flattenUploadedCandidates(candidateDocs);

  const knownUserId = user._id.toString();
  const lookupIds = collectRecruiterIdsForNameLookup(rows).filter(
    (id) => id !== knownUserId && isValidObjectId(id)
  );
  const extraUsers = lookupIds.length
    ? await NewUser.find({ _id: { $in: lookupIds } }).select('_id EmployeeName').lean()
    : [];
  const users = [user, ...extraUsers];

  return {
    requirements,
    users,
    rows,
    reqMap: buildRequirementMap(requirements),
    userMap: buildUserMap(users),
    user,
  };
}

function isInDateRange(value, fromDate, toDate) {
  if (!fromDate && !toDate) return true;
  if (!value) return false;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return false;

  if (fromDate) {
    const from = new Date(fromDate);
    from.setHours(0, 0, 0, 0);
    if (date < from) return false;
  }

  if (toDate) {
    const to = new Date(toDate);
    to.setHours(23, 59, 59, 999);
    if (date > to) return false;
  }

  return true;
}

function computeRecruiterWorkLog(rows, reqMap, userMap, scope, fromDate, toDate) {
  const profiles = [];
  const requirementStats = new Map();

  const trackRequirement = (row, activityDate, activityType) => {
    const req = reqMap.get(row.reqId);
    const existing = requirementStats.get(row.reqId) || {
      requirementId: row.reqId,
      regId: req?.regId || row.reqId,
      client: req?.client || '—',
      role: req?.role || row.candidate.role || '—',
      profilesSubmitted: 0,
      statusUpdates: 0,
      lastWorkedOn: null,
    };

    if (activityType === 'upload') {
      existing.profilesSubmitted += 1;
    } else if (activityType === 'status') {
      existing.statusUpdates += 1;
    }

    const activity = activityDate ? new Date(activityDate) : null;
    if (activity && !Number.isNaN(activity.getTime())) {
      if (!existing.lastWorkedOn || activity > new Date(existing.lastWorkedOn)) {
        existing.lastWorkedOn = activity.toISOString();
      }
    }

    requirementStats.set(row.reqId, existing);
  };

  rows.forEach((row) => {
    if (!rowInScope(row, scope)) return;

    const uploadedOn = row.candidate.uploadedOn;
    const statusDate = getLatestStatusActionDate(row.candidate);
    const uploadedInRange = isInDateRange(uploadedOn, fromDate, toDate);
    const statusInRange = isInDateRange(statusDate, fromDate, toDate)
      && getLatestStatus(row.candidate) !== 'No Action Taken';

    if (uploadedInRange) {
      const req = reqMap.get(row.reqId);
      const name = `${row.candidate.firstName || ''} ${row.candidate.lastName || ''}`.trim();
      profiles.push({
        candidateId: row.candidate._id?.toString(),
        candidateName: name || '—',
        client: req?.client || '—',
        role: row.candidate.role || req?.role || '—',
        regId: req?.regId || row.reqId,
        requirementId: row.reqId,
        status: getLatestStatus(row.candidate),
        uploadedOn: uploadedOn ? new Date(uploadedOn).toISOString() : null,
        activity: 'Profile Submitted',
      });
      trackRequirement(row, uploadedOn, 'upload');
    }

    if (statusInRange) {
      trackRequirement(row, statusDate, 'status');
    }
  });

  const requirements = Array.from(requirementStats.values())
    .sort((a, b) => new Date(b.lastWorkedOn || 0) - new Date(a.lastWorkedOn || 0));

  return {
    profiles: profiles.sort((a, b) => new Date(b.uploadedOn || 0) - new Date(a.uploadedOn || 0)),
    requirements,
    summary: {
      profilesSubmitted: profiles.length,
      requirementsWorked: requirements.length,
    },
  };
}

async function getRecruiterWorkLogForUser(userId, fromDate, toDate) {
  const loaded = await loadWorkflowDataForUser(userId);
  if (!loaded) {
    return { status: 'Error', msg: 'User not found', profiles: [], requirements: [], summary: {} };
  }
  const { requirements, rows, reqMap, userMap, user } = loaded;

  const scope = buildScope(user, requirements);
  const workLog = computeRecruiterWorkLog(rows, reqMap, userMap, scope, fromDate, toDate);

  return {
    status: 'Success',
    generatedAt: new Date().toISOString(),
    role: user.UserType,
    fromDate: fromDate || null,
    toDate: toDate || null,
    ...workLog,
  };
}

async function getTodayMonitorForUser(userId) {
  const loaded = await loadWorkflowDataForUser(userId);
  if (!loaded) {
    return { status: 'Error', msg: 'User not found', items: [], summary: {} };
  }
  const { requirements, rows, reqMap, userMap, user } = loaded;

  const scope = buildScope(user, requirements);
  const monitorPayload = computeTodayMonitorPayload(
    rows,
    reqMap,
    userMap,
    scope,
    rowInScope,
    { formatInterviewLabel, resolveRecruiterName },
  );

  return {
    status: 'Success',
    generatedAt: new Date().toISOString(),
    role: user.UserType,
    timezone: 'Asia/Kolkata',
    summary: monitorPayload.summary,
    filterBuckets: monitorPayload.filterBuckets,
    items: monitorPayload.items,
  };
}

async function getUpcomingInterviewsForUser(userId, days = 7) {
  const loaded = await loadWorkflowDataForUser(userId);
  if (!loaded) {
    return { status: 'Error', msg: 'User not found', interviews: [] };
  }
  const { requirements, rows, reqMap, userMap, user } = loaded;

  const scope = buildScope(user, requirements);
  const interviews = computeUpcomingInterviewsList(rows, reqMap, userMap, scope, days);

  return {
    status: 'Success',
    generatedAt: new Date().toISOString(),
    role: user.UserType,
    days,
    total: interviews.length,
    interviews,
  };
}

async function getNotificationsForUser(userId) {
  const loaded = await loadWorkflowDataForUser(userId);
  if (!loaded) {
    return { status: 'Error', msg: 'User not found', notifications: [], unreadCount: 0 };
  }
  const { requirements, rows, reqMap, userMap, user } = loaded;

  const scope = buildScope(user, requirements);
  const computedNotifications = computeNotifications(rows, reqMap, userMap, scope, user);
  const [persistedNotifications, todayUnreadCount] = await Promise.all([
    listPersistedNotificationsForUser(userId, 10),
    countUnreadPersistedNotifications(userId, { todayOnly: true }),
  ]);

  const seenIds = new Set();
  const notifications = [...persistedNotifications, ...computedNotifications].filter((item) => {
    if (!item?.id || seenIds.has(item.id)) return false;
    seenIds.add(item.id);
    return true;
  }).slice(0, 12);

  return {
    status: 'Success',
    generatedAt: new Date().toISOString(),
    unreadCount: todayUnreadCount,
    todayUnreadCount,
    persistedUnreadCount: todayUnreadCount,
    notifications,
  };
}

module.exports = {
  getTodayMonitorForUser,
  getRecruiterWorkLogForUser,
  getUpcomingInterviewsForUser,
  getNotificationsForUser,
  formatInterviewLabel,
  WORKFLOW_REQUIREMENT_FIELDS,
  WORKFLOW_CANDIDATE_FIELDS,
  buildWorkflowReadPlan,
  buildWorkflowCandidateFilter,
  collectRecruiterIdsForNameLookup,
};
