import type { AgentStep } from '../entities/coding-agent.ts';
import { STEP_MESSAGE_MAX_LENGTH } from '../entities/run-constants.ts';

type JsonObject = Record<string, unknown>;
type ToolSpec = { type: AgentStep['type']; fields: readonly string[] };

const FILE_FIELDS = ['file_path', 'path', 'pattern'];
const PATTERN_FIELDS = ['pattern', 'path', 'file_path'];
// Control characters go too: Postgres text and jsonb refuse NUL, which would fail the step insert.
const BLANK_RUN = /[\p{Cc}\s]+/gu;

// A Map, not an object: a tool called "constructor" must not find an inherited member.
const TOOLS = new Map<string, ToolSpec>([
  ['Read', { type: 'file_inspected', fields: FILE_FIELDS }],
  ['Glob', { type: 'file_inspected', fields: PATTERN_FIELDS }],
  ['Grep', { type: 'file_inspected', fields: PATTERN_FIELDS }],
  ['Edit', { type: 'edit_prepared', fields: FILE_FIELDS }],
  ['Write', { type: 'edit_prepared', fields: FILE_FIELDS }],
]);

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// The line is agent output: anything can arrive, and nothing here may throw on it.
const parseJson = ({ line }: { line: string }): unknown => {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
};

const contentBlocks = ({ event }: { event: unknown }): unknown[] => {
  if (!isObject(event) || event.type !== 'assistant' || !isObject(event.message)) {
    return [];
  }

  return Array.isArray(event.message.content) ? event.message.content : [];
};

const targetOf = ({ input, fields }: { input: unknown; fields: readonly string[] }) => {
  if (!isObject(input)) {
    return null;
  }

  for (const field of fields) {
    const value = input[field];

    if (typeof value !== 'string') {
      continue;
    }

    const flattened = value.replace(BLANK_RUN, ' ').trim();

    if (flattened !== '') {
      return flattened;
    }
  }

  return null;
};

const stepFromBlock = ({ block }: { block: unknown }): AgentStep | null => {
  if (!isObject(block) || block.type !== 'tool_use' || typeof block.name !== 'string') {
    return null;
  }

  const tool = TOOLS.get(block.name);
  const target = tool ? targetOf({ input: block.input, fields: tool.fields }) : null;

  if (!tool || target === null) {
    return null;
  }

  return {
    type: tool.type,
    message: `${block.name} ${target}`.slice(0, STEP_MESSAGE_MAX_LENGTH),
    payload: { source: 'agent_observed' },
  };
};

// One step per line: when a message holds several tool uses, the first recognised one wins and the
// rest are not reported, though the raw line still reaches the run log.
export const parseStreamLine = ({ line }: { line: string }): AgentStep | null => {
  for (const block of contentBlocks({ event: parseJson({ line }) })) {
    const step = stepFromBlock({ block });

    if (step) {
      return step;
    }
  }

  return null;
};

// Claude Code ends a run that used up --max-turns with this result event and a non-zero exit.
export const isMaxTurnsResult = ({ line }: { line: string }): boolean => {
  const event = parseJson({ line });

  return isObject(event) && event.type === 'result' && event.subtype === 'error_max_turns';
};

// The agent's final message, from the result event of a session that ended cleanly.
export const parseResultText = ({ line }: { line: string }): string | null => {
  const event = parseJson({ line });

  if (!isObject(event) || event.type !== 'result' || event.subtype !== 'success') {
    return null;
  }

  return typeof event.result === 'string' ? event.result : null;
};
