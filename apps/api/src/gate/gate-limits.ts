// A request line and its headers are a few hundred bytes; past this it is not a CONNECT.
export const REQUEST_HEAD_MAX_BYTES = 16 * 1024;

// Covers a client that never finishes its request and a target that never answers.
export const REQUEST_TIMEOUT_MS = 10_000;

export const MAX_CONNECTIONS = 256;

// One line per refused name, and only this many names, so a loop over random names cannot
// fill the run log.
export const MAX_REPORTED_HOSTS = 50;

// Docker's file sharing on macOS shows a file replaced by rename as missing for up to about a
// second, so a missing hosts file is read again before it counts as an empty list.
export const HOSTS_FILE_WAIT_MS = 2_000;
export const HOSTS_FILE_POLL_MS = 20;

export const BIND_HOST = '0.0.0.0';
