/**
 * Explain the dashboard name search and print timings.
 * Usage: node scripts/explainCandidateNameSearch.js [query]
 */
require('dotenv').config();
const mongoose = require('mongoose');
const connectDB = require('../config/db');
const CandidateModel = require('../models/Candidate');
const NewUser = require('../models/User');
const { getRequirementsForTeamLead } = require('../utils/teamLeadRequirements');
const { buildDashboardNameSearchPipeline } = require('../services/sourceProfileSearch.service');

function summarizePlan(explain) {
  const stats = explain?.executionStats || explain?.stages?.[0]?.$cursor?.executionStats || {};
  const plan = [];
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.stage || node.inputStage) {
      plan.push({
        stage: node.stage,
        indexName: node.indexName,
        docsExamined: node.docsExamined,
        keysExamined: node.keysExamined,
      });
    }
    visit(node.inputStage);
    (node.inputStages || []).forEach(visit);
  };
  visit(stats.executionStages || explain?.queryPlanner?.winningPlan);
  return {
    nReturned: stats.nReturned,
    executionTimeMillis: stats.executionTimeMillis,
    totalDocsExamined: stats.totalDocsExamined,
    totalKeysExamined: stats.totalKeysExamined,
    stages: plan.filter((entry) => entry.stage),
  };
}

async function explainPipeline(label, pipeline) {
  const started = Date.now();
  const explain = await mongoose.connection.db.command({
    explain: {
      aggregate: CandidateModel.collection.name,
      pipeline,
      cursor: {},
    },
    verbosity: 'executionStats',
  });
  const elapsed = Date.now() - started;
  const summary = summarizePlan(explain);
  console.log(`\n${label}`);
  console.log(JSON.stringify({ elapsedMs: elapsed, ...summary }, null, 2));
  return summary;
}

async function main() {
  const query = process.argv[2] || 'ra';
  await connectDB();
  if (mongoose.connection.readyState !== 1) {
    console.error('Database is not connected.');
    process.exit(1);
  }

  await CandidateModel.collection.createIndex(
    { 'candidates.nameTokens': 1 },
    { name: 'candidates_nameTokens', background: true },
  );

  const docCount = await CandidateModel.estimatedDocumentCount();
  console.log(`Candidate documents: ${docCount}`);

  const adminPipeline = buildDashboardNameSearchPipeline({
    query,
    page: 1,
    limit: 20,
    mode: 'prefix',
  });
  await explainPipeline(`Admin prefix query "${query}"`, adminPipeline);

  const oldContains = [
    { $match: { 'candidates.savedStatus': 'Uploaded' } },
    { $unwind: '$candidates' },
    {
      $match: {
        'candidates.savedStatus': 'Uploaded',
        $expr: {
          $regexMatch: {
            input: {
              $concat: [
                { $toLower: { $ifNull: ['$candidates.firstName', ''] } },
                ' ',
                { $toLower: { $ifNull: ['$candidates.lastName', ''] } },
              ],
            },
            regex: query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
            options: 'i',
          },
        },
      },
    },
    { $limit: 20 },
  ];
  const beforeStarted = Date.now();
  try {
    await CandidateModel.aggregate(oldContains).option({ maxTimeMS: 15000 });
    console.log(`\nBefore (unanchored contains, limit 20): ${Date.now() - beforeStarted} ms`);
  } catch (error) {
    console.log(`\nBefore (unanchored contains, limit 20): stopped after ${Date.now() - beforeStarted} ms (${error.codeName || error.message})`);
  }

  const afterStarted = Date.now();
  await CandidateModel.aggregate(adminPipeline).option({ maxTimeMS: 5000, allowDiskUse: true });
  console.log(`After (indexed prefix, page of 20): ${Date.now() - afterStarted} ms`);

  const teamLead = await NewUser.findOne({ UserType: 'TeamLead' }).select('_id Team Requirements excludedRequirements UserType').lean();
  if (!teamLead) {
    console.log('\nNo Team Lead user found. Skipped the Team Lead explain.');
  } else {
    const requirements = await getRequirementsForTeamLead(teamLead, { lean: true });
    const reqIds = [];
    requirements.forEach((req) => {
      if (req?._id) reqIds.push(String(req._id));
      if (req?.regId != null && String(req.regId).trim()) reqIds.push(String(req.regId).trim());
    });
    const teamPipeline = buildDashboardNameSearchPipeline({
      query,
      reqIds,
      recruiterIds: [String(teamLead._id)],
      page: 1,
      limit: 20,
      mode: 'prefix',
    });
    await explainPipeline(`Team Lead prefix query "${query}" (${reqIds.length} requirement keys)`, teamPipeline);
    const teamStarted = Date.now();
    await CandidateModel.aggregate(teamPipeline).option({ maxTimeMS: 5000, allowDiskUse: true });
    console.log(`Team Lead indexed prefix timing: ${Date.now() - teamStarted} ms`);
  }

  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error('Explain failed:', error.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
