import type { CreateResult } from '../commands/create.js';

export function renderCreateCompact(r: CreateResult): string {
  return [`Created ${r.key}`, `URL: ${r.url}`].join('\n');
}
