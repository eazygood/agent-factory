import {
  CONTAINER_CPUS,
  CONTAINER_MEMORY,
  CONTAINER_PIDS_LIMIT,
} from '../../entities/run-constants.ts';

// The only writable places besides the workspace: a tool that needs another fails with a
// read-only error, and the place is added here.
// `exec`: test suites run programs they write to /tmp; the workspace already allows it.
const WRITABLE_TMPFS = ['/tmp:rw,exec,mode=1777', '/home/node:rw,uid=1000,gid=1000,mode=0700'];
// No capabilities, no privilege gain, a read-only root and the limits; swap equals memory, so the
// container cannot grow past its limit into swap.
export const HARDENING_ARGUMENTS = [
  '--cap-drop',
  'ALL',
  '--security-opt',
  'no-new-privileges',
  '--read-only',
  ...WRITABLE_TMPFS.flatMap((mount) => ['--tmpfs', mount]),
  '--pids-limit',
  String(CONTAINER_PIDS_LIMIT),
  '--memory',
  CONTAINER_MEMORY,
  '--memory-swap',
  CONTAINER_MEMORY,
  '--cpus',
  String(CONTAINER_CPUS),
];
