const assert = require('node:assert/strict');

assert.equal(typeof globalThis.fetch, 'function');
globalThis.fetch = async (url, options) => {
  assert.equal(url, 'https://jira.invalid/rest/api/3/myself');
  assert.equal(options.method, 'GET');
  return Response.json({ accountId: '123', displayName: 'Test User' });
};
