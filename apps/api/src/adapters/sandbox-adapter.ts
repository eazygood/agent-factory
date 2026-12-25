import { randomUUID } from 'node:crypto';

import { CONTAINER_NAME_PREFIXES, containerLabels } from '../entities/container-labels.ts';
import type { RunContainer, RunContainerResult } from '../entities/container-runner.ts';
import {
  AGENT_IMAGE,
  CHECK_OUTPUT_TAIL_CHARACTERS,
  EXPORT_PATCH_MAX_BYTES,
  EXPORT_PATCH_TIMEOUT_MS,
  STDERR_LOG_PREFIX,
} from '../entities/run-constants.ts';
import type { SandboxPort } from '../entities/run-ports.ts';
import { NO_NETWORK_ISOLATION } from '../entities/run-isolation.ts';
import { createOutputTailCollector } from './output-tail-collector.ts';
import { createPatchCollector } from './patch-collector.ts';

const OBJECT_NAME = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/u;
const STRICT_BASE64 = /^[A-Za-z0-9+/]*={0,2}$/u;
const BASE64_GROUP_CHARS = 4;
const PATCH_FILE = '/tmp/agent-factory.patch';
const GIT = 'git -c safe.directory=/workspace';

// The base commit arrives as "$1", never spliced into this text. The patch leaves as base64
// because the line splitter would cut a long line and strip a "\r" from a CRLF file.
const EXPORT_SCRIPT = [
  `${GIT} add -A`,
  `${GIT} diff --cached --binary --no-ext-diff --no-textconv "$1" -- > ${PATCH_FILE}`,
  `base64 ${PATCH_FILE}`,
].join(' && ');

// Fixed text only: it can reach the timeline, so nothing the container printed may ride along.
const EXPORT_ERRORS = {
  badBase: 'The base commit is not a full object name',
  failed: 'The patch export command failed',
  timedOut: 'The patch export timed out',
  stopped: 'The patch export was stopped',
  notBase64: 'The patch export did not return base64',
  notUtf8: 'The patch is not valid UTF-8',
  tooLarge: 'The patch is larger than the size limit',
} as const;

const decodePatch = ({
  result,
  encoded,
  stopped,
}: {
  result: RunContainerResult;
  encoded: string;
  stopped: boolean;
}): string => {
  if (stopped || result.aborted) {
    throw new Error(EXPORT_ERRORS.stopped);
  }

  if (result.timedOut) {
    throw new Error(EXPORT_ERRORS.timedOut);
  }

  if (result.exitCode !== 0) {
    throw new Error(EXPORT_ERRORS.failed);
  }

  if (!STRICT_BASE64.test(encoded) || encoded.length % BASE64_GROUP_CHARS !== 0) {
    throw new Error(EXPORT_ERRORS.notBase64);
  }

  const bytes = Buffer.from(encoded, 'base64');

  if (bytes.length > EXPORT_PATCH_MAX_BYTES) {
    throw new Error(EXPORT_ERRORS.tooLarge);
  }

  const text = bytes.toString('utf8');

  // R29: the patch is a string, so bytes that would not survive the round trip fail closed
  // instead of being silently replaced with U+FFFD.
  if (!Buffer.from(text, 'utf8').equals(bytes)) {
    throw new Error(EXPORT_ERRORS.notUtf8);
  }

  return text;
};

export const createSandbox = ({
  runContainer,
  instanceId,
  workerId,
}: {
  runContainer: RunContainer;
  instanceId: string;
  workerId: string;
}): SandboxPort => ({
  runCheck: async ({ runId, checkoutPath, command, timeoutMs, signal, writeLog, isolation }) => {
    const tailCollector = createOutputTailCollector({
      maxCharacters: CHECK_OUTPUT_TAIL_CHARACTERS,
    });
    const { exitCode, timedOut } = await runContainer({
      name: `${CONTAINER_NAME_PREFIXES.check}${randomUUID()}`,
      image: AGENT_IMAGE,
      workspacePath: checkoutPath,
      labels: containerLabels({ instanceId, workerId, runId }),
      network: isolation.network,
      env: isolation.env,
      command: ['sh', '-c', command],
      timeoutMs,
      signal,
      onLine: ({ stream, line }) => {
        const logLine = stream === 'stderr' ? `${STDERR_LOG_PREFIX}${line}` : line;

        writeLog(logLine);
        tailCollector.add({ line: logLine });
      },
    });

    return { exitCode, timedOut, rawOutputTail: tailCollector.text() };
  },

  exportPatch: async ({ runId, sessionCheckoutPath, baseCommit, signal }) => {
    if (!OBJECT_NAME.test(baseCommit)) {
      throw new Error(EXPORT_ERRORS.badBase);
    }

    const collector = createPatchCollector();
    const stopExport = new AbortController();
    const result = await runContainer({
      name: `${CONTAINER_NAME_PREFIXES.export}${randomUUID()}`,
      image: AGENT_IMAGE,
      workspacePath: sessionCheckoutPath,
      labels: containerLabels({ instanceId, workerId, runId }),
      // The export only runs git on a checkout; nothing it does needs a network.
      network: NO_NETWORK_ISOLATION.network,
      env: {},
      command: ['sh', '-c', EXPORT_SCRIPT, 'sh', baseCommit],
      timeoutMs: EXPORT_PATCH_TIMEOUT_MS,
      signal: AbortSignal.any([signal, stopExport.signal]),
      onLine: ({ stream, line }) => {
        if (stream !== 'stdout') {
          return;
        }

        collector.add({ line });

        if (collector.overflowed()) {
          stopExport.abort();
        }
      },
    });

    if (collector.overflowed()) {
      throw new Error(EXPORT_ERRORS.tooLarge);
    }

    return decodePatch({ result, encoded: collector.text(), stopped: signal.aborted });
  },
});
