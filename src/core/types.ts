// ===== 에러 타입 =====

export type ErrorCode =
  | 'AUTH_MISSING'
  | 'AUTH_INVALID'
  | 'TICKET_NOT_FOUND'
  | 'PERMISSION_DENIED'
  | 'INVALID_TRANSITION'
  | 'ASSIGNEE_NOT_FOUND'
  | 'NETWORK_ERROR'
  | 'BRANCH_NO_TICKET'
  | 'CONFIG_ERROR'
  | 'INVALID_ARGS'
  | 'UNKNOWN_ERROR';

export interface JiraError {
  success: false;
  error: {
    code: ErrorCode;
    message: string;
    details?: string;
  };
}

// ===== Config 타입 =====

export interface JiraConfig {
  auth?: {
    email: string;
    apiToken: string;
  };
  jira: {
    site: string;
    project: string;
    /** 스프린트 조회용 Agile 보드 목록. 첫 항목 또는 default:true 가 기본 보드. */
    boards?: Array<{ id: number; name: string; default?: boolean }>;
    fields?: {
      default?: string[];
      list?: string[];
      /** 사이트별 커스텀 필드 ID 매핑 */
      mapping?: {
        sprint?: string;
        startDate?: string;
        storyPoints?: string;
        /** Epic Link 커스텀 필드 ID(사이트별). create --epic 이 이 키로 fields 에 주입한다. */
        epicLink?: string;
      };
    };
    statusMapping: Record<string, string[]>;
    statusTransitions?: Record<string, string>;
    /**
     * 우선순위 이름 → Jira priority id 매핑(사이트별, 계정 비종속). create --priority 가
     * 전달된 이름을 이 맵으로 해석해 fields.priority.id 로 설정한다. 하드코딩 금지.
     */
    priorities?: Record<string, string>;
    /**
     * 이슈 링크 타입 이름 목록(사이트별). link 명령의 허용 목록이다.
     * 예: ["Relates", "Blocks", "Duplicates"].
     */
    linkTypes?: string[];
    /**
     * QA 백로그 스프린트 이름(계정 비종속, my-tickets 전용). 미지정 시 "QA Backlog".
     * 사이트마다 다를 수 있어 config 로 읽는다 — 하드코딩 금지.
     */
    qaBacklogSprintName?: string;
  };
  branch?: {
    patterns: string[];
    ticketRegex: string;
    recommended: string;
  };
  team?: {
    members: TeamMember[];
  };
  defaults?: {
    listLimit?: number;
    includeSubtasks?: boolean;
    includeComments?: number;
  };
  list?: {
    excludeStatuses?: string[];
    includeStatuses?: string[];
  };
}

export interface TeamMember {
  name: string;
  aliases?: string[];
  github?: string;
  jira?: string;
  accountId: string;
}

// ===== Jira API 응답 타입 =====

export interface JiraUser {
  accountId: string;
  displayName: string;
  emailAddress?: string;
  avatarUrls?: Record<string, string>;
}

export interface JiraStatus {
  id: string;
  name: string;
  statusCategory: {
    id: number;
    key: string;
    name: string;
  };
}

export interface JiraIssueType {
  id: string;
  name: string;
  subtask: boolean;
}

export interface JiraComment {
  id: string;
  author: JiraUser;
  body: any; // Atlassian Document Format
  created: string;
  updated: string;
}

export interface JiraIssueFields {
  summary: string;
  description?: any; // Atlassian Document Format
  status: JiraStatus;
  assignee: JiraUser | null;
  reporter: JiraUser | null;
  issuetype: JiraIssueType;
  priority?: { id: string; name: string };
  parent?: { key: string; fields: { summary: string } };
  subtasks?: Array<{ key: string; fields: { summary: string; status: JiraStatus } }>;
  created: string;
  updated: string;
  /** Jira REST `duedate` 필드. 형식은 ISO date `YYYY-MM-DD` (시각 없음). 미지정이면 undefined. */
  duedate?: string;
  labels?: string[];
  components?: Array<{ id: string; name: string }>;
  comment?: { comments: JiraComment[]; total: number };
  [field: `customfield_${string}`]: unknown;
}

export interface JiraIssue {
  id: string;
  key: string;
  self: string;
  fields: JiraIssueFields;
}

export interface JiraSearchResponse {
  issues: JiraIssue[];
  total?: number;
  maxResults?: number;
  startAt?: number;
  nextPageToken?: string;
}

export interface JiraTransition {
  id: string;
  name: string;
  /**
   * 이 전환이 도달하는 대상 상태. 대부분의 사이트가 채우지만 항상 보장되진 않으므로
   * (그리고 전환명 `name` 만으로도 매칭 가능하므로) optional 로 둔다 — 매칭은
   * transition.name 과 transition.to?.name 을 모두 후보로 statusNameMatches 로 흡수한다.
   */
  to?: JiraStatus;
}

export interface JiraTransitionsResponse {
  transitions: JiraTransition[];
}

// ===== 정규화된 출력 타입 =====

/**
 * 브랜치명 파싱 결과. ticket 이 null 이면 브랜치에 티켓 키가 없다.
 * 필드 이름은 config.branch.patterns 의 named group(type/ticket/desc)에서 온다.
 */
export interface ParsedBranch {
  branch: string;
  ticket: string | null;
  type: string | null;
  description: string | null;
}

/**
 * `get` 명령의 정규화 출력(토큰효율 계약).
 * Jira 원본 응답을 그대로 흘리지 않고 필요한 필드만 담는다.
 * name 은 team.members 로 해석하고 실패 시 displayName 으로 폴백한다.
 */
export interface IssueOutput {
  key: string;
  summary: string;
  /** ADF description 을 평문으로 변환한 값. 없으면 null. */
  description: string | null;
  status: string;
  statusCategory: string;
  assignee: { name: string; accountId: string } | null;
  reporter: { name: string; accountId: string } | null;
  issuetype: string;
  priority: string | null;
  /** Jira REST `duedate` (ISO date `YYYY-MM-DD`). 미지정이면 null. */
  duedate: string | null;
  parent: { key: string; summary: string } | null;
  subtasks: Array<{ key: string; summary: string; status: string }>;
  labels: string[];
  created: string;
  updated: string;
  /** 최근 N 건(config.defaults.includeComments). body 는 ADF → 평문. */
  comments: Array<{
    id: string;
    author: string;
    body: string;
    created: string;
  }>;
  url: string;
}

/**
 * 목록에 표시할 이슈 정보.
 */
export interface ListIssueRow {
  key: string;
  summary: string;
  status: string;
  statusCategory: string;
  /** team.members 로 해석한 이름, 실패 시 displayName 폴백, 미배정이면 null. */
  assignee: string | null;
  issuetype: string;
  updated: string;
  /** 활성 스프린트명(없으면 마지막), 스프린트 없으면 null(=백로그). */
  sprint: string | null;
  duedate: string | null;
  priority: string | null;
  parent: { key: string; summary: string } | null;
}

// ===== my-tickets 정규화 출력 타입 =====

/**
 * my-tickets 의 정규화된 행. 원본 Jira 봉투를 흘리지 않고 트리/섹션 렌더에
 * 필요한 필드만 담는다. statusCategoryKey 는 done 을 클라이언트 측에서 판정
 * (statusCategory.key === "done")하기 위한 원자 값.
 */
export interface MyTicketRow {
  key: string;
  summary: string;
  status: string;
  /** 상태 카테고리 표시명(예: "In Progress"). */
  statusCategory: string;
  /** 상태 카테고리 key(예: "done" | "indeterminate" | "new") — done 판정용. */
  statusCategoryKey: string;
  issuetype: string | null;
  /** team.members 로 해석한 이름(실패 시 displayName), 미배정이면 null. */
  assignee: string | null;
  parent: { key: string; summary: string } | null;
}

/**
 * 스토리트리 부모 노드. 롤업 done_cnt/total 은 done 을 포함해 세고,
 * children 은 표시용이라 done 을 제외한다.
 */
export interface StoryTreeNode {
  key: string;
  summary: string;
  status: string | null;
  issuetype: string | null;
  done_cnt: number;
  total: number;
  children: MyTicketRow[];
}

/** my-tickets 가 감지한 타깃 스프린트의 요약 정보. */
export interface SprintInfo {
  id?: number;
  name: string;
  state?: string;
  startDate?: string | null;
  endDate?: string | null;
}

/**
 * QA 백로그 섹션. 해당 스프린트가 없으면 output.qaBacklog = null(조용히 생략).
 * done 은 표시하지 않고 In Progress / To Do 두 버킷으로만 나눈다.
 */
export interface QaBacklogSection {
  sprintName: string;
  inProgress: MyTicketRow[];
  toDo: MyTicketRow[];
}

/**
 * `my-tickets --json` 출력 구조. query.jqls 는 실제 실행된 JQL 을 순서대로 담아
 * 계정 비종속 6단계 조회 동작을 검증 가능하게 한다(ListOutput.query 와 같은 취지).
 */
export interface MyTicketsOutput {
  sprintMode: 'active' | 'pending' | 'none';
  /** 타깃 스프린트(active=활성, pending=시작예정 future, none=빈 배열). */
  sprints: SprintInfo[];
  tree: {
    parents: StoryTreeNode[];
    /** MY_LEAVES: 부모 맵에 없는 독립 스토리/태스크. */
    leaves: MyTicketRow[];
  };
  qaBacklog: QaBacklogSection | null;
  unassigned: MyTicketRow[];
  query: { jqls: string[] };
}

// ===== my-sprint 정규화 출력 타입 =====

/**
 * my-sprint 정규화 행. current[] / carryover[] 공용.
 * carriedOver = 이 이슈 key 가 current ∩ carryover 교차집합에 있는가 — 즉 이전(closed)
 * 스프린트에서 넘어와 현재(open) 스프린트에도 남아있는 실제 이월 항목.
 */
export interface MySprintRow {
  key: string;
  summary: string;
  status: string;
  /** 상태 카테고리 표시명(예: "In Progress"). */
  statusCategory: string;
  /** 상태 카테고리 key("done" | "indeterminate" | "new"). */
  statusCategoryKey: string;
  issuetype: string | null;
  /** team.members 로 해석한 이름(실패 시 displayName), 미배정이면 null. */
  assignee: string | null;
  priority: string | null;
  updated: string;
  /** current ∩ carryover 교차 마킹 — 실제 이월 여부. */
  carriedOver: boolean;
}

/**
 * `my-sprint --json` 출력 구조: { activeSprint, current[], carryover[], … }.
 *
 * - activeSprint=null → 활성 스프린트 없음: current/carryover 는 빈 배열,
 *   diagnostic 에 진단 메시지, I/O 래퍼가 종료코드 1 로 종료한다.
 * - current  = assignee=currentUser() AND sprint in openSprints() (신규+이월 혼재).
 * - carryover = assignee=currentUser() AND sprint in closedSprints() AND statusCategory != Done.
 * - carriedKeys = current ∩ carryover 교차 key(이월 식별 결과). 각 행의
 *   carriedOver 플래그와 동일 집합을 요약해 검증 가능하게 노출한다.
 * - query.jqls = 실제 발행된 JQL 을 순서대로 담아 계정 비종속 조회를 검증 가능하게 한다.
 */
export interface MySprintOutput {
  activeSprint: SprintInfo | null;
  current: MySprintRow[];
  carryover: MySprintRow[];
  carriedKeys: string[];
  /** 활성 스프린트 없음 등 진단. 정상이면 null. */
  diagnostic: string | null;
  query: { jqls: string[] };
}

/**
 * `list --json` 출력 구조: { total, issues[], query }.
 * query 는 실제 실행된 JQL + 필터 에코를 담아 계정 비종속 동작을 검증 가능하게 한다.
 */
export interface ListOutput {
  total: number;
  issues: ListIssueRow[];
  query: {
    jql: string;
    subtaskJql: string | null;
    mine: boolean;
    assignee: string | null;
    status: string | null;
    type: string | null;
    sprint: string | null;
    backlog: boolean;
    empty: boolean;
    all: boolean;
    limit: number;
  };
}
