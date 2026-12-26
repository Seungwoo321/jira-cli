import type { TransitionResult } from '../commands/transition.js';
import type { CommentResult } from '../commands/comment.js';
import type { WorklogResult } from '../commands/worklog.js';
import type { LinkResult } from '../commands/link.js';

export function renderTransitionCompact(r: TransitionResult): string {
  return `Transitioned ${r.key} → ${r.status}`;
}

export function renderCommentCompact(r: CommentResult): string {
  return `Comment added: ${r.id}`;
}

export function renderWorklogCompact(r: WorklogResult): string {
  return `Worklog logged: ${r.id}`;
}

export function renderLinkCompact(r: LinkResult): string {
  return `Linked ${r.from} ${r.type} ${r.to}`;
}
