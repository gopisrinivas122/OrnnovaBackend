const TEAM_COUNT_CANDIDATE_FIELDS = [
  'reqId',
  'recruiterId',
  'candidates._id',
  'candidates.firstName',
  'candidates.lastName',
  'candidates.email',
  'candidates.mobileNumber',
  'candidates.role',
  'candidates.ectc',
  'candidates.candidateSkills',
  'candidates.totalYoe',
  'candidates.lwd',
  'candidates.uploadedOn',
  'candidates.date',
  'candidates.savedStatus',
  'candidates.interviewDate',
  'candidates.interviewTime',
  'candidates.recruiterId',
  'candidates.recruiterName',
  'candidates.Status._id',
  'candidates.Status.Status',
  'candidates.Status.Date',
  'candidates.Status.Remark',
].join(' ');

function summarizeTeamRequirementCounts(candidateDocs = [], recruiters = [], now = new Date()) {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);

  let totalCandidatesCount = 0;
  let todaysCandidatesCount = 0;
  const totalCandidatesData = [];
  const todaysCandidatesData = [];
  const recruiterStats = [];

  recruiters.forEach((recruiterDetails) => {
    const recruiterId = recruiterDetails._id.toString();
    let recruiterTotalCandidates = 0;
    let recruiterTodaysCandidates = 0;
    const recruiterCandidatesData = [];
    const recruiterTodaysData = [];

    const recruiterRequirements = candidateDocs.filter(
      (doc) => doc.recruiterId.toString() === recruiterId
    );

    recruiterRequirements.forEach((doc) => {
      (doc.candidates || []).forEach((candidate) => {
        if (candidate.savedStatus !== 'Uploaded') return;

        recruiterTotalCandidates += 1;
        totalCandidatesCount += 1;
        recruiterCandidatesData.push(candidate);
        totalCandidatesData.push(candidate);

        const uploadedOn = new Date(candidate.uploadedOn);
        if (uploadedOn >= today) {
          recruiterTodaysCandidates += 1;
          todaysCandidatesCount += 1;
          recruiterTodaysData.push(candidate);
          todaysCandidatesData.push(candidate);
        }
      });
    });

    recruiterStats.push({
      recruiterId: recruiterDetails._id,
      recruiterCode: recruiterDetails.EmpCode,
      recruiterName: recruiterDetails.EmployeeName,
      recruiterEmail: recruiterDetails.Email,
      totalCandidates: recruiterTotalCandidates,
      todaysCandidates: recruiterTodaysCandidates,
      totalCandidatesData: recruiterCandidatesData,
      todaysCandidatesData: recruiterTodaysData,
    });
  });

  return {
    totalCandidatesCount,
    todaysCandidatesCount,
    totalCandidatesData,
    todaysCandidatesData,
    recruiterStats,
  };
}

module.exports = {
  TEAM_COUNT_CANDIDATE_FIELDS,
  summarizeTeamRequirementCounts,
};
