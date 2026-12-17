import { COMMIT_SUBJECT_MAX_LENGTH } from '../../../entities/run-constants.ts';
import type { RunContext } from './context.ts';

const WHITESPACE = /\s+/g;

export const commitSubject = ({ ctx }: { ctx: RunContext }): string => {
  const { issueNumber, title } = ctx.claim.ticket;
  const subject = `${issueNumber}: ${title.replace(WHITESPACE, ' ').trim()}`;

  return Array.from(subject).slice(0, COMMIT_SUBJECT_MAX_LENGTH).join('');
};
