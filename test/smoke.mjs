import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

function cli(command) {
  return execFileSync(process.execPath, [
    '--require', './test/fixtures/mock-fetch.cjs', 'dist/cli.js', command,
  ], {
    encoding: 'utf8',
    env: {
      JIRA_CLI_CONFIG: fileURLToPath(new URL('./fixtures/smoke.json', import.meta.url)),
      JIRA_EMAIL: 'test@example.invalid',
      JIRA_API_TOKEN: 'mock',
    },
  });
}

assert.match(cli('--help'), /jira <command> /);
assert.deepEqual(JSON.parse(cli('whoami')), { accountId: '123', displayName: 'Test User' });
console.log(`CLI smoke passed on ${process.version}`);
