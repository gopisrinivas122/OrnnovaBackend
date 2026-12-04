const {
  normalizeSourceProfileNameQuery,
  escapeSourceProfileNameRegex,
  candidateMatchesSourceProfileName,
} = require('./sourceProfileNameMatch');

const IST_OFFSET = '+05:30';
const MAX_PROFILE_NAME_LENGTH = 80;
const MAX_PROFILE_STATUS_LENGTH = 80;
const EPOCH = new Date(0);

function parseCalendarDateKey(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year
    || probe.getUTCMonth() !== month - 1
    || probe.getUTCDate() !== day
  ) {
    return null;
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function istDayStart(dateKey) {
  return new Date(`${dateKey}T00:00:00.000${IST_OFFSET}`);
}

function istDayEnd(dateKey) {
  return new Date(`${dateKey}T23:59:59.999${IST_OFFSET}`);
}

/**
 * Interpret YYYY-MM-DD as Asia/Kolkata calendar days.
 * A reversed range matches nothing (same as the previous in-memory filter).
 * Any other shape is rejected so 04/12/2026 cannot be read as 12 April.
 */
function resolveProfilesViewRange(fromDate = '', toDate = '') {
  const fromRaw = String(fromDate || '').trim();
  const toRaw = String(toDate || '').trim();

  if (!fromRaw && !toRaw) {
    return {
      unbounded: true,
      empty: false,
      error: null,
      fromDate: null,
      toDate: null,
      start: null,
      end: null,
    };
  }

  const fromKey = fromRaw ? parseCalendarDateKey(fromRaw) : '';
  const toKey = toRaw ? parseCalendarDateKey(toRaw) : '';
  if (fromRaw && !fromKey) {
    return { error: 'From date must be YYYY-MM-DD.', statusCode: 400 };
  }
  if (toRaw && !toKey) {
    return { error: 'To date must be YYYY-MM-DD.', statusCode: 400 };
  }
  if (fromKey && toKey && fromKey > toKey) {
    return {
      unbounded: false,
      empty: true,
      error: null,
      fromDate: fromKey,
      toDate: toKey,
      start: null,
      end: null,
    };
  }

  return {
    unbounded: false,
    empty: false,
    error: null,
    fromDate: fromKey || null,
    toDate: toKey || null,
    start: fromKey ? istDayStart(fromKey) : null,
    end: toKey ? istDayEnd(toKey) : null,
  };
}

function isInstantInProfilesViewRange(value, range) {
  if (!range || range.error || range.empty) return false;
  const instant = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(instant.getTime())) return false;
  if (range.unbounded) return true;
  if (range.start && instant < range.start) return false;
  if (range.end && instant > range.end) return false;
  return true;
}

function dateBounds(start, end) {
  if (!start && !end) return null;
  const bounds = {};
  if (start) bounds.$gte = start;
  if (end) bounds.$lte = end;
  return bounds;
}

function buildEarlyMatch({ reqIds, recruiterIds, start, end } = {}) {
  const elem = { savedStatus: 'Uploaded' };
  const bounds = dateBounds(start, end);
  if (bounds) elem.uploadedOn = bounds;

  const match = { candidates: { $elemMatch: elem } };
  if (Array.isArray(reqIds)) match.reqId = { $in: reqIds };
  if (Array.isArray(recruiterIds)) {
    match.$or = [
      { recruiterId: { $in: recruiterIds } },
      { 'candidates.recruiterId': { $in: recruiterIds } },
    ];
  }
  return match;
}

function buildElementMatch({ recruiterIds, start, end } = {}) {
  const match = {
    'candidates.savedStatus': 'Uploaded',
    'candidates._id': { $exists: true },
  };
  const bounds = dateBounds(start, end);
  if (bounds) match['candidates.uploadedOn'] = bounds;
  if (Array.isArray(recruiterIds)) {
    match.$or = [
      { recruiterId: { $in: recruiterIds } },
      { 'candidates.recruiterId': { $in: recruiterIds } },
    ];
  }
  return match;
}

function replaceLiteral(input, find, replacement) {
  return { $replaceAll: { input, find, replacement } };
}

function normalizedUnwoundNameExpr() {
  let raw = {
    $toLower: {
      $trim: {
        input: {
          $concat: [
            { $ifNull: ['$candidates.firstName', ''] },
            ' ',
            { $ifNull: ['$candidates.lastName', ''] },
          ],
        },
      },
    },
  };
  raw = replaceLiteral(raw, '\t', ' ');
  raw = replaceLiteral(raw, '\n', ' ');
  raw = replaceLiteral(raw, '\r', ' ');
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

function entryInstant(path) {
  return { $ifNull: [path, EPOCH] };
}

function entryId(path) {
  return { $toString: { $ifNull: [path, ''] } };
}

function latestStatusEntryExpr() {
  return {
    $reduce: {
      input: { $ifNull: ['$candidates.Status', []] },
      initialValue: null,
      in: {
        $cond: [
          {
            $or: [
              { $eq: ['$$value', null] },
              { $gt: [entryInstant('$$this.Date'), entryInstant('$$value.Date')] },
              {
                $and: [
                  { $eq: [entryInstant('$$this.Date'), entryInstant('$$value.Date')] },
                  { $gte: [entryId('$$this._id'), entryId('$$value._id')] },
                ],
              },
            ],
          },
          '$$this',
          '$$value',
        ],
      },
    },
  };
}

function persistedProfileStatus(candidate) {
  const history = Array.isArray(candidate?.Status) ? candidate.Status : [];
  if (history.length) {
    const sorted = history
      .map((entry, index) => ({ entry, index }))
      .sort((a, b) => {
        const dateDiff = new Date(a.entry?.Date || 0) - new Date(b.entry?.Date || 0);
        if (dateDiff !== 0) return dateDiff;
        if (a.entry?._id && b.entry?._id) {
          return String(a.entry._id).localeCompare(String(b.entry._id));
        }
        return a.index - b.index;
      });
    const latest = sorted[sorted.length - 1].entry;
    const label = String(latest?.Status || latest?.status || '').trim();
    if (label) return label;
  }
  const fromApi = String(candidate?.currentStatus || '').trim();
  if (fromApi) return fromApi;
  return 'No Action Taken';
}

function normalizeProfileStatusFilter(status) {
  const normalized = String(status || '').trim();
  if (normalized.length > MAX_PROFILE_STATUS_LENGTH) {
    return { error: 'Status filter is too long.', statusCode: 400 };
  }
  return { status: normalized, error: null };
}

function normalizeProfileNameFilter(name) {
  const normalized = normalizeSourceProfileNameQuery(name);
  if (normalized.length > MAX_PROFILE_NAME_LENGTH) {
    return { error: 'Search text is too long.', statusCode: 400 };
  }
  return {
    name: normalized,
    pattern: normalized ? escapeSourceProfileNameRegex(normalized) : '',
    error: null,
  };
}

function profileNameMatches(candidate, name) {
  return candidateMatchesSourceProfileName(candidate, name);
}

function recruiterIdListExpr() {
  const asStrings = (input) => ({
    $map: {
      input: { $ifNull: [input, []] },
      as: 'id',
      in: { $toString: '$$id' },
    },
  });
  return {
    $let: {
      vars: {
        candidateIds: asStrings('$candidateRecruiterId'),
        docIds: asStrings('$docRecruiterId'),
      },
      in: {
        $cond: [
          { $gt: [{ $size: '$$candidateIds' }, 0] },
          '$$candidateIds',
          '$$docIds',
        ],
      },
    },
  };
}

function buildSourceProfilesPipeline({
  reqIds,
  recruiterIds,
  start = null,
  end = null,
  status = '',
  namePattern = '',
  skip = 0,
  limit = 20,
  userCollection = 'users',
} = {}) {
  const pipeline = [
    { $match: buildEarlyMatch({ reqIds, recruiterIds, start, end }) },
    { $unwind: '$candidates' },
    { $match: buildElementMatch({ recruiterIds, start, end }) },
    {
      $project: {
        reqId: 1,
        recruiterId: 1,
        candidates: {
          _id: '$candidates._id',
          firstName: '$candidates.firstName',
          lastName: '$candidates.lastName',
          role: '$candidates.role',
          ectc: '$candidates.ectc',
          lwd: '$candidates.lwd',
          uploadedOn: '$candidates.uploadedOn',
          savedStatus: '$candidates.savedStatus',
          recruiterName: '$candidates.recruiterName',
          recruiterId: '$candidates.recruiterId',
          Status: {
            $map: {
              input: { $ifNull: ['$candidates.Status', []] },
              as: 'entry',
              in: {
                _id: '$$entry._id',
                Status: '$$entry.Status',
                Date: '$$entry.Date',
              },
            },
          },
        },
      },
    },
    {
      $addFields: {
        latestStatusEntry: latestStatusEntryExpr(),
        normalizedName: normalizedUnwoundNameExpr(),
        statusHistory: '$candidates.Status',
      },
    },
    {
      $addFields: {
        latestStatus: {
          $let: {
            vars: {
              label: { $trim: { input: { $ifNull: ['$latestStatusEntry.Status', ''] } } },
            },
            in: {
              $cond: [{ $eq: ['$$label', ''] }, 'No Action Taken', '$$label'],
            },
          },
        },
      },
    },
  ];

  if (status) pipeline.push({ $match: { latestStatus: status } });
  if (namePattern) {
    pipeline.push({ $match: { normalizedName: { $regex: namePattern, $options: 'i' } } });
  }

  pipeline.push(
    {
      $group: {
        _id: '$candidates._id',
        firstName: { $first: '$candidates.firstName' },
        lastName: { $first: '$candidates.lastName' },
        role: { $first: '$candidates.role' },
        ectc: { $first: '$candidates.ectc' },
        lwd: { $first: '$candidates.lwd' },
        uploadedOn: { $first: '$candidates.uploadedOn' },
        savedStatus: { $first: '$candidates.savedStatus' },
        recruiterName: { $first: '$candidates.recruiterName' },
        candidateRecruiterId: { $first: '$candidates.recruiterId' },
        docRecruiterId: { $first: '$recruiterId' },
        reqId: { $first: '$reqId' },
        latestStatus: { $first: '$latestStatus' },
        statusHistory: { $first: '$statusHistory' },
      },
    },
    { $addFields: { recruiterIdStrings: recruiterIdListExpr() } },
    {
      $addFields: {
        recruiterObjectIds: {
          $filter: {
            input: {
              $map: {
                input: '$recruiterIdStrings',
                as: 'id',
                in: { $convert: { input: '$$id', to: 'objectId', onError: null, onNull: null } },
              },
            },
            as: 'oid',
            cond: { $ne: ['$$oid', null] },
          },
        },
      },
    },
    {
      $lookup: {
        from: userCollection,
        let: { ids: '$recruiterObjectIds' },
        pipeline: [
          {
            $match: {
              $expr: { $in: ['$_id', '$$ids'] },
              UserType: { $in: ['User', 'TeamLead'] },
            },
          },
          { $project: { EmployeeName: 1, UserType: 1 } },
        ],
        as: 'recruiterUsers',
      },
    },
    {
      $addFields: {
        chosenRecruiter: {
          $reduce: {
            input: '$recruiterObjectIds',
            initialValue: null,
            in: {
              $cond: [
                { $ne: ['$$value', null] },
                '$$value',
                {
                  $arrayElemAt: [
                    {
                      $filter: {
                        input: '$recruiterUsers',
                        as: 'user',
                        cond: { $eq: ['$$user._id', '$$this'] },
                      },
                    },
                    0,
                  ],
                },
              ],
            },
          },
        },
      },
    },
    { $match: { $expr: { $ne: [{ $ifNull: ['$chosenRecruiter._id', null] }, null] } } },
    {
      $project: {
        _id: 1,
        firstName: { $ifNull: ['$firstName', ''] },
        lastName: { $ifNull: ['$lastName', ''] },
        role: 1,
        ectc: 1,
        lwd: 1,
        uploadedOn: 1,
        savedStatus: 1,
        recruiterName: 1,
        reqId: 1,
        latestStatus: 1,
        statusHistory: 1,
        recruiter: {
          _id: '$chosenRecruiter._id',
          EmployeeName: { $ifNull: ['$chosenRecruiter.EmployeeName', '—'] },
          UserType: '$chosenRecruiter.UserType',
        },
        recruiterSortName: {
          $toLower: { $trim: { input: { $ifNull: ['$chosenRecruiter.EmployeeName', ''] } } },
        },
        sortLast: { $toLower: { $ifNull: ['$lastName', ''] } },
        sortFirst: { $toLower: { $ifNull: ['$firstName', ''] } },
      },
    },
    { $sort: { recruiterSortName: 1, sortLast: 1, sortFirst: 1, _id: 1 } },
    {
      $facet: {
        meta: [{ $count: 'total' }],
        rows: [{ $skip: skip }, { $limit: limit }],
      },
    },
  );

  return pipeline;
}

function compareProfileRows(a, b) {
  const recruiter = String(a.recruiterName || '').localeCompare(String(b.recruiterName || ''), undefined, { sensitivity: 'base' });
  if (recruiter) return recruiter;
  const last = String(a.lastName || '').localeCompare(String(b.lastName || ''), undefined, { sensitivity: 'base' });
  if (last) return last;
  const first = String(a.firstName || '').localeCompare(String(b.firstName || ''), undefined, { sensitivity: 'base' });
  if (first) return first;
  return String(a._id || '').localeCompare(String(b._id || ''));
}

function paginateProfileRows(rows, page, limit) {
  const total = rows.length;
  const safeLimit = limit;
  const start = (page - 1) * safeLimit;
  return {
    total,
    rows: rows.slice(start, start + safeLimit),
  };
}

module.exports = {
  parseCalendarDateKey,
  istDayStart,
  istDayEnd,
  resolveProfilesViewRange,
  isInstantInProfilesViewRange,
  buildEarlyMatch,
  buildSourceProfilesPipeline,
  persistedProfileStatus,
  normalizeProfileStatusFilter,
  normalizeProfileNameFilter,
  profileNameMatches,
  compareProfileRows,
  paginateProfileRows,
  MAX_PROFILE_NAME_LENGTH,
};
