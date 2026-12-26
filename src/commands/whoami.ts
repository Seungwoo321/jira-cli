/**
 * whoami — 인증된 현재 Jira 사용자를 출력한다.
 */

import { loadConfig } from '../core/config.js';
import { getAuth } from '../core/auth.js';
import { getMyself } from '../core/api/users.js';
import { emit, type OutputFormat } from '../output.js';

export async function whoami(opts: { format: OutputFormat }): Promise<void> {
  const config = loadConfig();
  const auth = getAuth(config);
  const me = await getMyself(config.jira.site, auth);
  emit(
    {
      accountId: me.accountId,
      displayName: me.displayName,
      emailAddress: me.emailAddress,
    },
    opts.format
  );
}
