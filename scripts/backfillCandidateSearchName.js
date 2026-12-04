/**
 * Fill candidates.searchName and candidates.nameTokens.
 * Safe to run more than once. Updates only those two fields.
 *
 * Run after the backend with the new schema is deployed, and before the
 * dashboard search UI goes live:
 *   npm run backfill:candidate-search-name
 */
require('dotenv').config();
const mongoose = require('mongoose');
const connectDB = require('../config/db');
const CandidateModel = require('../models/Candidate');
const { buildCandidateNameSearchFields } = require('../utils/sourceProfileNameMatch');

const BATCH_SIZE = 500;

function tokensMatch(left, right) {
  if (!Array.isArray(left) || left.length !== right.length) return false;
  return left.every((token, index) => token === right[index]);
}

async function backfillCandidateSearchName() {
  await connectDB();
  if (mongoose.connection.readyState !== 1) {
    console.error('Database is not connected. Set MONGO_URI and try again.');
    process.exit(1);
  }

  let lastId = null;
  let scanned = 0;
  let updated = 0;

  while (true) {
    const query = lastId ? { _id: { $gt: lastId } } : {};
    const docs = await CandidateModel.find(query)
      .sort({ _id: 1 })
      .limit(BATCH_SIZE)
      .select('candidates._id candidates.firstName candidates.lastName candidates.searchName candidates.nameTokens')
      .lean();

    if (!docs.length) break;

    for (const doc of docs) {
      scanned += 1;
      const $set = {};
      (doc.candidates || []).forEach((candidate, index) => {
        const fields = buildCandidateNameSearchFields(candidate.firstName, candidate.lastName);
        const unchanged = candidate.searchName === fields.searchName
          && tokensMatch(candidate.nameTokens, fields.nameTokens);
        if (unchanged) return;
        $set[`candidates.${index}.searchName`] = fields.searchName;
        $set[`candidates.${index}.nameTokens`] = fields.nameTokens;
      });

      if (Object.keys($set).length) {
        await CandidateModel.updateOne({ _id: doc._id }, { $set });
        updated += 1;
      }
    }

    lastId = docs[docs.length - 1]._id;
    console.log(`Scanned ${scanned} candidate documents, updated ${updated}`);
  }

  await CandidateModel.collection.createIndex(
    { 'candidates.nameTokens': 1 },
    { name: 'candidates_nameTokens', background: true },
  );
  console.log(`Backfill finished. Scanned ${scanned}, updated ${updated}.`);
  await mongoose.disconnect();
}

backfillCandidateSearchName().catch(async (error) => {
  console.error('Backfill failed:', error.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
