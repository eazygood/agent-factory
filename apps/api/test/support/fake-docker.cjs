#!/usr/bin/env node
// A stand-in for the docker CLI, copied next to its own state files by fake-docker.ts.
// CommonJS on purpose: it runs as a bare executable with no package.json beside it.
const fs = require('node:fs');
const path = require('node:path');

const stateDirectory = __dirname;
const stateFile = (name) => path.join(stateDirectory, name);
const config = JSON.parse(fs.readFileSync(stateFile('config.json'), 'utf8'));
const [command, ...args] = process.argv.slice(2);

const env = Object.fromEntries(
  (config.recordEnv ?? []).map((name) => [name, process.env[name] ?? null]),
);

fs.appendFileSync(stateFile('calls.jsonl'), `${JSON.stringify({ command, args, env })}\n`);

if (config.recordStdin) {
  fs.writeFileSync(stateFile('stdin'), fs.readFileSync(0));
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const write = ({ stream, text }) => new Promise((resolve) => process[stream].write(text, resolve));

const KILLED_EXIT_CODE = 137;
const POLL_MS = 10;
const CHUNK_GAP_MS = 25;

const waitForKill = async () => {
  while (!fs.existsSync(stateFile('killed'))) {
    await sleep(POLL_MS);
  }
};

// Plays a Docker VM that sees the host: `test -s <path>`, the last argument, is answered from the
// host directory a `-v host:container` argument maps that path to.
const visibleThroughMounts = () => {
  const target = args[args.length - 1] ?? '';
  const mounts = args
    .filter((_, index) => args[index - 1] === '-v')
    .map((spec) => spec.split(':'))
    .map(([host, container]) => ({ host, container }));
  const mount = mounts.find(({ container }) => target.startsWith(`${container}/`));

  try {
    return (
      mount !== undefined && fs.statSync(mount.host + target.slice(mount.container.length)).size > 0
    );
  } catch {
    return false;
  }
};

const run = async () => {
  for (const chunk of config.output ?? []) {
    await write({ stream: chunk.stream ?? 'stdout', text: chunk.text.repeat(chunk.repeat ?? 1) });
    await sleep(CHUNK_GAP_MS);
  }

  if (config.emulateMounts && command === 'run') {
    process.exit(visibleThroughMounts() ? 0 : 1);
  }

  if (config.ignoreKill) {
    await new Promise(() => setInterval(() => undefined, 1_000));
  }

  if (config.hang) {
    await waitForKill();
    process.exit(KILLED_EXIT_CODE);
  }

  process.exit(config.exitCode ?? 0);
};

if (command === 'kill') {
  fs.writeFileSync(stateFile('killed'), args[0] ?? '');
  process.exit(0);
}

// `network` commands answer at once, whatever the containers are told to do.
if (command === 'network' && args[0] === 'ls') {
  process.stdout.write(config.networkList ?? '', () => process.exit(config.networkExitCode ?? 0));
} else if (command === 'network') {
  process.exit(config.networkExitCode ?? 0);
} else {
  void run();
}
