# jira-cli

Jira Cloud의 이슈와 스프린트를 터미널에서 관리합니다. Node.js 내장 모듈을 사용하며 별도의 런타임 패키지는 필요하지 않습니다.

## 시작하기

개발과 빌드에는 `.nvmrc`에 지정한 Node.js 26 LTS와 해당 버전에 포함된 npm을 사용합니다. nvm 사용자는 저장소 루트에서 `nvm install`로 개발 버전을 설치하고 선택할 수 있습니다. 빌드된 CLI는 Node.js 20 이상에서 실행할 수 있습니다.

```sh
npm ci
npm run build
node dist/cli.js --help
cp -n config.example.json jira-cli.config.json
chmod 600 jira-cli.config.json
export JIRA_CLI_CONFIG="$PWD/jira-cli.config.json"
```

설정 파일의 `jira.site`에 신뢰하는 Jira Cloud 사이트의 HTTPS 주소를, `jira.project`에 프로젝트 키를 입력하세요. 필드 ID, 스프린트 이름, 상태 매핑, 브랜치 패턴과 팀원 정보는 예시이므로 실제 프로젝트에 맞게 바꾸세요.

Jira 계정 이메일과 API 토큰은 각각 `JIRA_EMAIL`과 `JIRA_API_TOKEN` 환경변수로 전달합니다. 두 값이 모두 있으면 설정 파일의 기존 `auth.email`, `auth.apiToken`보다 우선합니다. 인증 정보가 담긴 파일은 공유하거나 Git에 추가하지 마세요.

설정 파일은 `JIRA_CLI_CONFIG`에 지정한 경로, 현재 디렉터리부터 상위로 탐색한 `jira-cli.config.json`, 사용자 설정 디렉터리의 `jira-cli/config.json` 순으로 찾습니다. 사용자 설정 디렉터리는 `XDG_CONFIG_HOME` 또는 기본값 `~/.config`입니다. 명시한 파일이 없으면 중단합니다. 프로젝트 설정과 환경변수 토큰을 함께 쓸 때는 사이트를 확인한 뒤 반드시 `JIRA_CLI_CONFIG`에 절대 경로를 지정하세요.

## 조회

```sh
node dist/cli.js whoami
node dist/cli.js get PROJ-123
node dist/cli.js get --from-branch
node dist/cli.js list --mine --sprint current --json
node dist/cli.js my-tickets --json
node dist/cli.js my-sprint --json
```

- `my-tickets`는 스토리와 하위 작업을 묶고 QA 백로그와 미배정 업무를 구분합니다.
- `my-sprint`는 현재 스프린트 업무와 이전 스프린트의 미완료 후보를 비교합니다.

## 변경

다음 명령은 연결된 Jira의 실제 데이터를 변경합니다. 실행 전 사이트와 이슈 키를 확인하세요.

| 명령 | 동작 |
| --- | --- |
| `create --type Task --summary "제목"` | 이슈 생성 |
| `transition PROJ-123 "In Progress"` | 상태 변경 |
| `comment PROJ-123 "검토 완료"` | 마크다운 댓글 추가 |
| `worklog PROJ-123 --time 30m` | 작업 시간 기록 |
| `link PROJ-123 Relates PROJ-456` | 이슈 연결 |

## 검증

`npm run typecheck`는 개발용 Node.js 26 타입과 별도로 Node.js 20 타입 별칭(`@node20/node`)을 사용해 소스를 한 번 더 검사합니다. 두 번째 검사에서 최신 Node.js 전용 API 사용을 확인합니다.

```sh
npm run typecheck
npm test
npm run build
npm run smoke
```

`npm run smoke`는 빌드된 CLI의 도움말과 모의 응답을 사용한 `whoami` 출력을 검사합니다. 실제 Jira 설정이나 토큰은 필요 없습니다. 최소 버전 검증은 같은 빌드 결과에 대해 Node.js 20.0.0으로 `node test/smoke.mjs`를 실행합니다.
