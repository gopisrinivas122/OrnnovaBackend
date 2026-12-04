const assert = require('assert');
const {
  normalizeSourceProfileNameQuery,
  escapeSourceProfileNameRegex,
  isSearchableSourceProfileNameQuery,
  candidateMatchesSourceProfileName,
  candidateMatchesNameTokenPrefixes,
  candidateMatchesDashboardNameSearch,
  buildCandidateNameSearchFields,
  nameTokenPrefixRegexes,
} = require('./sourceProfileNameMatch');

assert.strictEqual(normalizeSourceProfileNameQuery('  John   Doe  '), 'john doe');
assert.strictEqual(normalizeSourceProfileNameQuery(''), '');

const candidate = { firstName: 'Saravan', lastName: 'Kumar' };

assert.strictEqual(candidateMatchesSourceProfileName(candidate, 'sara'), true, 'partial first name');
assert.strictEqual(candidateMatchesSourceProfileName(candidate, 'KUMAR'), true, 'case-insensitive last name');
assert.strictEqual(candidateMatchesSourceProfileName(candidate, '  saravan kumar  '), true, 'padded full name');
assert.strictEqual(candidateMatchesSourceProfileName(candidate, 'van kum'), true, 'partial full name');
assert.strictEqual(candidateMatchesSourceProfileName(candidate, 'namrata'), false, 'unrelated name');
assert.strictEqual(candidateMatchesSourceProfileName(candidate, '   '), false, 'whitespace only');
assert.strictEqual(isSearchableSourceProfileNameQuery(' m '), true, 'single-letter last name is searchable');
assert.strictEqual(isSearchableSourceProfileNameQuery('  sa '), true, 'two characters after trim are searchable');
assert.strictEqual(candidateMatchesSourceProfileName({ firstName: 'A.B', lastName: 'C' }, 'a.b'), true);
assert.strictEqual(candidateMatchesSourceProfileName({ firstName: 'AB', lastName: 'C' }, 'a.b'), false);

const literalPattern = new RegExp(escapeSourceProfileNameRegex('.*'), 'i');
assert.strictEqual(escapeSourceProfileNameRegex('a.b+c'), 'a\\.b\\+c');
assert.strictEqual(literalPattern.test('zzzz'), false, 'escaped dot-star is not a wildcard');
assert.strictEqual(literalPattern.test('.*'), true);
assert.doesNotThrow(() => new RegExp(escapeSourceProfileNameRegex('(.*)'), 'i'));

const rahul = { firstName: 'Rahul', lastName: 'Sharma' };
assert.strictEqual(candidateMatchesNameTokenPrefixes(rahul, 'rah'), true);
assert.strictEqual(candidateMatchesNameTokenPrefixes(rahul, 'SHARMA'), true);
assert.strictEqual(candidateMatchesNameTokenPrefixes(rahul, '  sharma   rahul  '), true);
assert.strictEqual(candidateMatchesNameTokenPrefixes(rahul, 'rahul sha'), true);
assert.strictEqual(candidateMatchesNameTokenPrefixes(rahul, '.*'), false);
assert.strictEqual(candidateMatchesNameTokenPrefixes(rahul, 'hul'), false, 'mid-word is not a prefix');
assert.deepStrictEqual(buildCandidateNameSearchFields('Rahul', 'Sharma'), {
  searchName: 'rahul sharma',
  nameTokens: ['rahul', 'sharma'],
});
assert.deepStrictEqual(nameTokenPrefixRegexes('.*')[0].source, '^\\.\\*');
assert.strictEqual(isSearchableSourceProfileNameQuery('a'), true, 'single character');
assert.strictEqual(isSearchableSourceProfileNameQuery('a'.repeat(81)), false, '81 characters');
assert.strictEqual(isSearchableSourceProfileNameQuery('a'.repeat(80)), true, '80 characters');
assert.strictEqual(candidateMatchesSourceProfileName(rahul, 'hul'), true, 'old contains still matches mid-word');

const radhaStored = { firstName: 'radha', lastName: 'M', nameTokens: ['radha', 'm'], searchName: 'radha m' };
const radhaWithoutTokens = { firstName: 'radha', lastName: 'M' };
['radha', 'radha M', 'm', 'rad', 'RADHA m'].forEach((query) => {
  assert.strictEqual(candidateMatchesDashboardNameSearch(radhaStored, query), true, `tokens ${query}`);
  assert.strictEqual(candidateMatchesDashboardNameSearch(radhaWithoutTokens, query), true, `fallback ${query}`);
});
assert.deepStrictEqual(buildCandidateNameSearchFields('radha', 'M'), {
  searchName: 'radha m',
  nameTokens: ['radha', 'm'],
});

console.log('sourceProfileNameMatch.test.js passed');
