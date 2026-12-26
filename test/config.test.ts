import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { resolveConfigPath, loadConfig } from '../src/core/config.js';
import { isJiraError } from '../src/core/errors.js';

const tmpDirs: string[] = [];

function mkTmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

function minimalConfig(project: string) {
  return JSON.stringify({
    jira: { site: 'https://jira.example.org/', project, statusMapping: {} },
  });
}

afterEach(() => {
  while (tmpDirs.length) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('config', () => {
  // CWD-local jira-cli.config.json wins over XDG (~/.config/jira-cli/config.json).
  it('resolveConfigPath prefers CWD-local config over XDG home config', () => {
    const cwd = mkTmp('jira-cwd-');
    const home = mkTmp('jira-home-');

    const localPath = path.join(cwd, 'jira-cli.config.json');
    fs.writeFileSync(localPath, minimalConfig('LOCAL'));

    const xdgDir = path.join(home, '.config', 'jira-cli');
    fs.mkdirSync(xdgDir, { recursive: true });
    fs.writeFileSync(path.join(xdgDir, 'config.json'), minimalConfig('XDG'));

    const result = resolveConfigPath({ cwd, env: {}, home });
    expect(result.path).toBe(localPath);

    // The chosen file must be the LOCAL one (distinguishing field).
    const chosen = loadConfig({ cwd, env: {}, home });
    expect(chosen.jira.project).toBe('LOCAL');
  });

  // no config anywhere -> path null, checked non-empty.
  it('resolveConfigPath returns null path with non-empty checked when no config exists', () => {
    const cwd = mkTmp('jira-cwd-');
    const home = mkTmp('jira-home-');

    const result = resolveConfigPath({ cwd, env: {}, home });
    expect(result.path).toBeNull();
    expect(Array.isArray(result.checked)).toBe(true);
    expect(result.checked.length).toBeGreaterThan(0);
  });

  // loadConfig throws CONFIG_ERROR when no config file is found.
  it('loadConfig throws CONFIG_ERROR when no config exists', () => {
    const cwd = mkTmp('jira-cwd-');
    const home = mkTmp('jira-home-');

    try {
      loadConfig({ cwd, env: {}, home });
      expect.unreachable('loadConfig should have thrown');
    } catch (err) {
      expect(isJiraError(err)).toBe(true);
      expect((err as any).error.code).toBe('CONFIG_ERROR');
    }
  });

  // explicit JIRA_CLI_CONFIG env path wins over CWD-local.
  it('resolveConfigPath honors explicit JIRA_CLI_CONFIG over CWD-local', () => {
    const cwd = mkTmp('jira-cwd-');
    const home = mkTmp('jira-home-');
    const explicitDir = mkTmp('jira-explicit-');

    const localPath = path.join(cwd, 'jira-cli.config.json');
    fs.writeFileSync(localPath, minimalConfig('LOCAL'));

    const explicitPath = path.join(explicitDir, 'my-config.json');
    fs.writeFileSync(explicitPath, minimalConfig('EXPLICIT'));

    const result = resolveConfigPath({
      cwd,
      env: { JIRA_CLI_CONFIG: explicitPath },
      home,
    });
    expect(result.path).toBe(explicitPath);

    const chosen = loadConfig({ cwd, env: { JIRA_CLI_CONFIG: explicitPath }, home });
    expect(chosen.jira.project).toBe('EXPLICIT');
  });
});

describe('credential destination', () => {
  it('does not fall back to another site if the requested file is missing', () => {
    const cwd = mkTmp('jira-config-');
    fs.writeFileSync(path.join(cwd, 'jira-cli.config.json'), minimalConfig('LOCAL'));
    expect(resolveConfigPath({cwd, env: {JIRA_CLI_CONFIG: path.join(cwd, 'missing')}}).path).toBeNull();
  });

  it('requires explicit trust before using an environment token with a project config', () => {
    const cwd = mkTmp('jira-config-');
    const file = path.join(cwd, 'jira-cli.config.json');
    fs.writeFileSync(file, minimalConfig('LOCAL'));
    const env = {JIRA_API_TOKEN: 'example', JIRA_EMAIL: 'user@example.org'};
    expect(() => loadConfig({cwd, env})).toThrow();
    expect(() => loadConfig({cwd, env: {...env, JIRA_CLI_CONFIG: 'config.example.json'}})).toThrow();
    expect(loadConfig({cwd, env: {...env, JIRA_CLI_CONFIG: file}}).jira.site).toBe('https://jira.example.org');
  });

  it('rejects insecure destinations and malformed settings without echoing input', () => {
    const cwd = mkTmp('jira-config-');
    for (const input of ['invalid-private-value', minimalConfig('LOCAL').replace('https:', 'http:')]) {
      fs.writeFileSync(path.join(cwd, 'jira-cli.config.json'), input);
      try {
        loadConfig({cwd, env: {}});
        expect.unreachable();
      } catch (error) {
        expect(error).toMatchObject({error: {code: 'CONFIG_ERROR'}});
        expect(JSON.stringify(error)).not.toContain('invalid-private-value');
      }
    }
  });
});
