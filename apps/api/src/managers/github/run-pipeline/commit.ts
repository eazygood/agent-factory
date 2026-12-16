import { COMMIT_SUBJECT_MAX_LENGTH } from '../../../entities/run-constants.ts';
import { halted, type RunContext } from './context.ts';
import { failRun } from './records.ts';

const WHITESPACE = /\s+/g;

export const commitSubject = ({ ctx }: { ctx: RunContext }): string => {
  const { issueNumber, title } = ctx.claim.ticket;
  const subject = `${issueNumber}: ${title.replace(WHITESPACE, ' ').trim()}`;

  return Array.from(subject).slice(0, COMMIT_SUBJECT_MAX_LENGTH).join('');
};

export const refuse = async ({ ctx, message }: { ctx: RunContext; message: string }) =>
  halted({ run: await failRun({ ctx, message }) });
