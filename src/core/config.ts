/**
 * 계정 비종속 CLI 의 config 탐색.
 *
 * 우선순위(높은 순):
 *   1. 환경변수 JIRA_CLI_CONFIG 로 지정한 명시 경로(없으면 중단)
 *   2. cwd 부터 home/root 까지 상위로 올라가며 찾은 `jira-cli.config.json`
 *   3. `$XDG_CONFIG_HOME/jira-cli/config.json`, 없으면 `~/.config/jira-cli/config.json`
 *
 * 테스트 용이성을 위해 cwd/env/home 을 주입 가능하게 한다.
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { homedir } from 'node:os';
import type { JiraConfig } from './types.js';
import { createError } from './errors.js';

export interface ConfigResolution {
  path: string | null;
  checked: string[];
}

interface ResolveOpts {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  home?: string;
}

/**
 * cwd 부터 home 또는 파일시스템 루트까지 상위로 올라가며 후보 경로를 나열한다.
 * home 에 도달하면 home 자체까지 포함하고 멈춘다.
 */
function walkUpCandidates(cwd: string, home: string): string[] {
  const candidates: string[] = [];
  let current = cwd;

  while (true) {
    candidates.push(join(current, 'jira-cli.config.json'));
    if (current === home) break;
    const parent = dirname(current);
    if (parent === current) break; // 루트 도달
    current = parent;
  }

  return candidates;
}

export function resolveConfigPath(opts: ResolveOpts = {}): ConfigResolution {
  const cwd = opts.cwd ?? process.cwd();
  const env = opts.env ?? process.env;
  const home = opts.home ?? homedir();

  const checked: string[] = [];

  // 1. 명시 경로
  const explicit = env.JIRA_CLI_CONFIG;
  if (explicit) {
    checked.push(explicit);
    return { path: existsSync(explicit) ? explicit : null, checked };
  }

  // 2. cwd → home/root 상위 탐색
  for (const candidate of walkUpCandidates(cwd, home)) {
    checked.push(candidate);
    if (existsSync(candidate)) {
      return { path: candidate, checked };
    }
  }

  // 3. XDG / 홈 config
  const xdgBase = env.XDG_CONFIG_HOME || join(home, '.config');
  const xdgPath = join(xdgBase, 'jira-cli', 'config.json');
  checked.push(xdgPath);
  if (existsSync(xdgPath)) {
    return { path: xdgPath, checked };
  }

  return { path: null, checked };
}

export function loadConfig(opts: ResolveOpts = {}): JiraConfig {
  const { path, checked } = resolveConfigPath(opts);
  if (path === null) {
    throw createError('CONFIG_ERROR', 'config not found', checked.join('\n'));
  }
  const env = opts.env ?? process.env;
  const userConfig = join(env.XDG_CONFIG_HOME || join(opts.home ?? homedir(), '.config'), 'jira-cli', 'config.json');
  // A checked-out project must not choose where an ambient token is sent.
  if (env.JIRA_API_TOKEN && (!isAbsolute(path) || (!env.JIRA_CLI_CONFIG && path !== userConfig))) {
    throw createError('CONFIG_ERROR', '환경변수 인증을 사용하려면 신뢰하는 설정 파일의 절대 경로를 JIRA_CLI_CONFIG로 지정하세요.');
  }
  try {
    const config = JSON.parse(readFileSync(path, 'utf-8')) as JiraConfig;
    const site = new URL(config.jira.site);
    if (site.protocol !== 'https:' || site.username || site.password || site.search || site.hash) {
      throw new Error();
    }
    config.jira.site = site.href.replace(/\/+$/, '');
    return config;
  } catch {
    // Parse exceptions can include fragments of the configuration.
    throw createError('CONFIG_ERROR', '설정 파일의 JSON 형식과 jira.site HTTPS 주소를 확인하세요.');
  }
}
