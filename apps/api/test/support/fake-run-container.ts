import type {
  ContainerLine,
  RunContainer,
  RunContainerInput,
  RunContainerResult,
} from '../../src/entities/container-runner.ts';

export const EXITED_OK: RunContainerResult = { exitCode: 0, timedOut: false, aborted: false };

type Script = (input: RunContainerInput) => Promise<RunContainerResult> | RunContainerResult;

// A RunContainer that touches no Docker: it records every input it was given and answers with
// whatever the script does. The default script prints nothing and exits 0.
export const fakeRunContainer = ({ script = () => EXITED_OK }: { script?: Script } = {}) => {
  const inputs: RunContainerInput[] = [];
  const runContainer: RunContainer = async (input) => {
    inputs.push(input);

    return await script(input);
  };

  return { runContainer, inputs };
};

// Delivers the lines in order, then answers with the result.
export const printing =
  ({
    lines,
    result = EXITED_OK,
  }: {
    lines: ContainerLine[];
    result?: RunContainerResult;
  }): Script =>
  (input) => {
    lines.forEach((line) => input.onLine(line));

    return result;
  };

export const stdout = ({ lines }: { lines: string[] }): ContainerLine[] =>
  lines.map((line) => ({ stream: 'stdout', line }));

const BASE64_COLUMNS = 76;

// What `base64` prints in the container: the bytes in 76-column lines.
export const base64Lines = ({ bytes }: { bytes: Buffer }): string[] =>
  bytes.toString('base64').match(new RegExp(`.{1,${BASE64_COLUMNS}}`, 'g')) ?? [];
