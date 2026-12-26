#!/usr/bin/env node
/**
 * jira-cli 진입점.
 *
 * 계정 비종속 Jira REST CLI. API 토큰 Basic 인증으로 Jira REST v3 를 호출한다.
 */

import { parseArgs } from 'node:util';
import { isJiraError, createError } from './core/errors.js';
import { fail, type OutputFormat } from './output.js';
import { whoami } from './commands/whoami.js';
import { get } from './commands/get.js';
import { list } from './commands/list.js';
import { myTickets } from './commands/my-tickets.js';
import { mySprint } from './commands/my-sprint.js';
import { create } from './commands/create.js';
import { transition } from './commands/transition.js';
import { comment } from './commands/comment.js';
import { worklog } from './commands/worklog.js';
import { link } from './commands/link.js';

const VERSION = '0.1.0';

const HELP = `jira — 계정 비종속 Jira REST CLI (v${VERSION})

Usage:
  jira <command> [options]

Commands:
  whoami            인증된 현재 사용자 조회
  get [<KEY>]       단일 이슈 조회 (KEY 생략 시 --from-branch 필요)
  list              프로젝트 이슈 목록 조회(JQL/상태정규화/스프린트/그룹출력)
  my-tickets        내 스프린트 작업 조회(스프린트 감지 + 스토리트리 + QA백로그)
  my-sprint         현재/이월 데이터 조립(activeSprint + current + carryover)
  create            새 이슈 생성(POST /rest/api/3/issue)
  transition        이슈 상태 전환(POST /rest/api/3/issue/{key}/transitions)
  comment           이슈에 마크다운 코멘트 추가(POST /rest/api/3/issue/{key}/comment)
  worklog           작업시간 기록(POST /rest/api/3/issue/{key}/worklog?adjustEstimate=auto)
  link              두 이슈 링크(POST /rest/api/3/issueLink)

Command options:
  get --from-branch 현재 git 브랜치명에서 티켓 키를 추출해 조회

  create --type <T>          이슈 타입 이름(필수). 하위작업 타입이면 --parent 와 함께
  create --summary <S>       요약(필수)
  create --description <md>  설명(마크다운 → ADF). 미지정 시 description 필드 생략
  create --labels a,b        라벨(콤마 구분). 전달값을 그대로 fields.labels 에 병합
  create --priority <name>   우선순위 이름(config.jira.priorities 로 id 해석)
  create --parent <KEY>      부모 이슈 키(하위작업 생성)
  create --epic <KEY>        Epic 키(config.jira.fields.mapping.epicLink 필드에 주입)
  create --assignee <NAME>   담당자(team.members 로 accountId 해석)
  create --format compact    사람용 렌더(기본은 구조화 JSON { key, url })

  transition <KEY> <target>  대상 상태/전환 이름으로 전환
                             (config.jira.statusTransitions 우선, 없으면 statusMapping 정규화)
  transition --format compact 사람용 렌더(기본은 구조화 JSON { key, status })

  comment <KEY> <md>         마크다운 본문을 ADF 로 변환해 코멘트 추가(빈 본문은 거부)
  comment --format compact   사람용 렌더(기본은 구조화 JSON { id })

  worklog <KEY> --time <t>   작업시간 기록(예: 3h). 빈/누락 --time 은 거부(fetch 이전)
  worklog --comment <md>     워크로그 코멘트(마크다운 → ADF). 미지정 시 comment 생략
  worklog --started <ISO>    시작시각(Jira Date-Time). 미지정 시 Jira 서버가 현재시각 기본값
  worklog --format compact   사람용 렌더(기본은 구조화 JSON { id })

  link <FROM> <TYPE> <TO>    FROM(inward)→TYPE→TO(outward) 링크 생성
                             (TYPE 은 config.jira.linkTypes 허용목록으로 대소문자 무시 검증)
  link --format compact      사람용 렌더(기본은 구조화 JSON { from, type, to })

  list --mine            내게 배정된 이슈(assignee = currentUser())
  list --assignee <NAME> 특정 담당자(team.members 로 accountId 해석)
  list --status <NAME>   상태 필터(config.jira.statusMapping 으로 정규화)
  list --type <NAME>     이슈 타입 필터
  list --empty           설명이 빈 이슈(description is EMPTY)
  list --jql <JQL>       JQL 전체 override
  list --limit <N>       최대 건수(기본 config.defaults.listLimit)
  list --all             excludeStatuses 필터 무시
  list --sprint <S>      current | next | "<스프린트명>"
  list --backlog         스프린트 미배정(sprint is EMPTY)
  list --json            JSON 출력({ total, issues[], query }); 기본은 그룹 트리

  my-tickets --json      JSON 출력({ sprintMode, sprints, tree, qaBacklog, unassigned, query });
                         기본은 섹션 트리(스프린트 헤더 → 트리 → QA백로그 → 미배정)

  my-sprint --json       JSON 출력({ activeSprint, current, carryover, carriedKeys, query });
                         기본은 컴팩트 섹션(Current / Carryover, 이월 교차 표시).
                         활성 스프린트 없으면 진단 + 종료코드 1

Global options:
  --format <fmt>    출력 포맷: json (기본) | compact  (get/whoami/create/transition/comment/worklog/link)
  --help            도움말 출력
  --version         버전 출력

Config:
  JIRA_EMAIL + JIRA_API_TOKEN 환경변수, 또는 jira-cli.config.json
  (config.example.json 을 복사해 사용).
`;

function parseFormat(value: string | undefined): OutputFormat {
  if (value === undefined) return 'json';
  if (value === 'json' || value === 'compact') return value;
  throw createError('INVALID_ARGS', `Invalid --format: ${value}`, "expected 'json' | 'compact'");
}

function parseLimit(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) {
    throw createError('INVALID_ARGS', `Invalid --limit: ${value}`, 'expected a positive integer');
  }
  return n;
}

/** `--labels a,b,c` → ['a','b','c']. 공백 트림 + 빈 토큰 제거. 미지정이면 undefined. */
function parseLabels(value: string | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  const labels = value
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return labels.length > 0 ? labels : undefined;
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      options: {
        format: { type: 'string' },
        help: { type: 'boolean' },
        version: { type: 'boolean' },
        'from-branch': { type: 'boolean' },
        // list 플래그
        mine: { type: 'boolean' },
        assignee: { type: 'string' },
        status: { type: 'string' },
        type: { type: 'string' },
        empty: { type: 'boolean' },
        jql: { type: 'string' },
        limit: { type: 'string' },
        all: { type: 'boolean' },
        sprint: { type: 'string' },
        backlog: { type: 'boolean' },
        json: { type: 'boolean' },
        // create 플래그
        summary: { type: 'string' },
        description: { type: 'string' },
        labels: { type: 'string' },
        priority: { type: 'string' },
        parent: { type: 'string' },
        epic: { type: 'string' },
        // worklog 플래그
        time: { type: 'string' },
        comment: { type: 'string' },
        started: { type: 'string' },
      },
      allowPositionals: true,
    });

    if (values.version) {
      console.log(VERSION);
      return;
    }

    const command = positionals[0];

    if (values.help || !command) {
      console.log(HELP);
      return;
    }

    const writes = {
      create: { count: 0, options: ['type', 'summary', 'description', 'labels', 'priority', 'parent', 'epic', 'assignee'] },
      transition: { count: 2, options: [] },
      comment: { count: 2, options: [] },
      worklog: { count: 1, options: ['time', 'started', 'comment'] },
      link: { count: 3, options: [] },
    } satisfies Record<string, { count: number; options: string[] }>;
    if (Object.hasOwn(writes, command)) {
      const spec = writes[command as keyof typeof writes];
      if (positionals.length > spec.count + 1 || positionals.slice(1).some((arg) => !arg.trim())) {
        throw createError('INVALID_ARGS', `Invalid arguments for ${command}`);
      }
      for (const [key, value] of Object.entries(values)) {
        if (!['format', 'json', ...spec.options].includes(key)) {
          throw createError('INVALID_ARGS', `Unsupported option for ${command}: --${key}`);
        }
        if (typeof value === 'string' && !value.trim()) {
          throw createError('INVALID_ARGS', `Empty value for --${key}`);
        }
      }
    }
    const format = parseFormat(values.format);

    switch (command) {
      case 'whoami':
        await whoami({ format });
        break;
      case 'get':
        await get({
          key: positionals[1],
          fromBranch: values['from-branch'] === true,
          format,
        });
        break;
      case 'list':
        await list({
          mine: values.mine === true,
          assignee: values.assignee,
          status: values.status,
          type: values.type,
          empty: values.empty === true,
          jql: values.jql,
          all: values.all === true,
          sprint: values.sprint,
          backlog: values.backlog === true,
          limit: parseLimit(values.limit),
          json: values.json === true,
        });
        break;
      case 'my-tickets':
        await myTickets({ json: values.json === true });
        break;
      case 'my-sprint':
        await mySprint({ json: values.json === true });
        break;
      case 'create': {
        if (!values.type) {
          throw createError('INVALID_ARGS', '--type 은 필수입니다', 'jira create --type <T> --summary <S>');
        }
        if (!values.summary) {
          throw createError('INVALID_ARGS', '--summary 는 필수입니다', 'jira create --type <T> --summary <S>');
        }
        await create({
          type: values.type,
          summary: values.summary,
          description: values.description,
          labels: parseLabels(values.labels),
          priority: values.priority,
          parent: values.parent,
          epic: values.epic,
          assignee: values.assignee,
          format,
        });
        break;
      }
      case 'transition': {
        const key = positionals[1];
        const target = positionals[2];
        if (!key) {
          throw createError('INVALID_ARGS', '이슈 키가 필요합니다', 'jira transition <KEY> <target>');
        }
        if (!target) {
          throw createError('INVALID_ARGS', '대상 상태가 필요합니다', 'jira transition <KEY> <target>');
        }
        await transition({ key, target, format });
        break;
      }
      case 'comment': {
        const key = positionals[1];
        if (!key) {
          throw createError('INVALID_ARGS', '이슈 키가 필요합니다', 'jira comment <KEY> "<markdown>"');
        }
        // 본문(positionals[2])의 빈/누락 가드는 comment() 가 fetch 이전에 수행한다.
        await comment({ key, body: positionals[2] ?? '', format });
        break;
      }
      case 'worklog': {
        const key = positionals[1];
        if (!key) {
          throw createError('INVALID_ARGS', '이슈 키가 필요합니다', 'jira worklog <KEY> --time <예: 3h>');
        }
        // 빈/누락 --time 가드는 worklog() 가 fetch 이전에 수행한다.
        await worklog({
          key,
          time: values.time ?? '',
          comment: values.comment,
          started: values.started,
          format,
        });
        break;
      }
      case 'link': {
        const from = positionals[1];
        const type = positionals[2];
        const to = positionals[3];
        if (!from || !type || !to) {
          throw createError('INVALID_ARGS', 'FROM TYPE TO 3개 인자가 필요합니다', 'jira link <FROM> <TYPE> <TO>');
        }
        // 링크타입 허용목록 가드는 link() 가 fetch 이전에 수행한다.
        await link({ from, type, to, format });
        break;
      }
      default:
        console.error(`Unknown command: ${command}\n`);
        console.log(HELP);
        process.exit(1);
    }
  } catch (e) {
    if (isJiraError(e)) {
      fail(e);
    }
    fail(createError('UNKNOWN_ERROR', 'Unhandled error', String(e)));
  }
}

main();
