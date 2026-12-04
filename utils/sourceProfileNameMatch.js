const MIN_SOURCE_PROFILE_NAME_QUERY_LENGTH = 1;
const MAX_SOURCE_PROFILE_NAME_QUERY_LENGTH = 80;

function normalizeSourceProfileNameQuery(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function escapeSourceProfileNameRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isSearchableSourceProfileNameQuery(value) {
  const query = normalizeSourceProfileNameQuery(value);
  return query.length >= MIN_SOURCE_PROFILE_NAME_QUERY_LENGTH
    && query.length <= MAX_SOURCE_PROFILE_NAME_QUERY_LENGTH;
}

function candidateMatchesSourceProfileName(candidate, rawQuery) {
  const query = normalizeSourceProfileNameQuery(rawQuery);
  if (!query) return false;

  const first = String(candidate?.firstName || '').trim().toLowerCase();
  const last = String(candidate?.lastName || '').trim().toLowerCase();
  const full = `${first} ${last}`.trim().replace(/\s+/g, ' ');

  return first.includes(query) || last.includes(query) || full.includes(query);
}

function sourceProfileNameQueryWords(value) {
  const query = normalizeSourceProfileNameQuery(value);
  if (!query) return [];
  return query.split(' ').filter(Boolean);
}

function buildCandidateNameSearchFields(firstName, lastName) {
  const searchName = normalizeSourceProfileNameQuery(`${firstName || ''} ${lastName || ''}`);
  const nameTokens = searchName ? searchName.split(' ').filter(Boolean) : [];
  return { searchName, nameTokens };
}

function applyCandidateNameSearchFields(candidate) {
  if (!candidate || typeof candidate !== 'object') return candidate;
  const fields = buildCandidateNameSearchFields(candidate.firstName, candidate.lastName);
  candidate.searchName = fields.searchName;
  candidate.nameTokens = fields.nameTokens;
  return candidate;
}

function candidateNameTokens(candidate) {
  if (Array.isArray(candidate?.nameTokens) && candidate.nameTokens.length) {
    return candidate.nameTokens.map((token) => String(token || '').trim().toLowerCase()).filter(Boolean);
  }
  return buildCandidateNameSearchFields(candidate?.firstName, candidate?.lastName).nameTokens;
}

function nameTokenPrefixRegexes(value) {
  return sourceProfileNameQueryWords(value).map((word) => (
    new RegExp(`^${escapeSourceProfileNameRegex(word)}`)
  ));
}

function candidateMatchesNameTokenPrefixes(candidate, rawQuery) {
  const words = sourceProfileNameQueryWords(rawQuery);
  if (!words.length) return false;
  const tokens = candidateNameTokens(candidate);
  return words.every((word) => tokens.some((token) => token.startsWith(word)));
}

function candidateMatchesDashboardNameSearch(candidate, rawQuery) {
  return candidateMatchesNameTokenPrefixes(candidate, rawQuery)
    || candidateMatchesSourceProfileName(candidate, rawQuery);
}

module.exports = {
  MIN_SOURCE_PROFILE_NAME_QUERY_LENGTH,
  MAX_SOURCE_PROFILE_NAME_QUERY_LENGTH,
  normalizeSourceProfileNameQuery,
  escapeSourceProfileNameRegex,
  isSearchableSourceProfileNameQuery,
  candidateMatchesSourceProfileName,
  sourceProfileNameQueryWords,
  buildCandidateNameSearchFields,
  applyCandidateNameSearchFields,
  nameTokenPrefixRegexes,
  candidateMatchesNameTokenPrefixes,
  candidateMatchesDashboardNameSearch,
};
