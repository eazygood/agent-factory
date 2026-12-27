#!/bin/sh
# Runs a command and stops it when its alive file stops changing (the worker that feeds it is
# gone) or a hard limit passes, so an agent container never outlives the worker that started it.
#
# usage: agent-watchdog <stale_seconds> <hard_limit_seconds> <alive_file> -- <command...>
#
# Every second it compares the file's content with the last one it saw. It exits with the
# command's exit code, or with 137 when it had to stop the command.

GRACE_SECONDS=5
KILLED_EXIT_CODE=137
USAGE_EXIT_CODE=2
TICK_SECONDS=1

usage() {
  echo "usage: agent-watchdog <stale_seconds> <hard_limit_seconds> <alive_file> -- <command...>" >&2
  exit "$USAGE_EXIT_CODE"
}

is_positive_integer() {
  case $1 in
    '' | *[!0-9]*) return 1 ;;
  esac

  [ "$1" -gt 0 ]
}

[ "$#" -ge 5 ] || usage
stale_seconds=$1
hard_limit_seconds=$2
alive_file=$3
is_positive_integer "$stale_seconds" || usage
is_positive_integer "$hard_limit_seconds" || usage
[ "$4" = "--" ] || usage
shift 4

stop_command() {
  killed=1
  echo "agent-watchdog: $1; stopping the command" >&2
  kill -TERM "$command_pid" 2>/dev/null

  waited=0
  while kill -0 "$command_pid" 2>/dev/null && [ "$waited" -lt "$GRACE_SECONDS" ]; do
    sleep "$TICK_SECONDS"
    waited=$((waited + TICK_SECONDS))
  done

  if kill -0 "$command_pid" 2>/dev/null; then
    kill -KILL "$command_pid" 2>/dev/null
  fi
}

# A shell gives a background command /dev/null as stdin, so ours goes through descriptor 3.
exec 3<&0
"$@" <&3 3<&- &
command_pid=$!
killed=
elapsed=0
stale=0
last_value=

# A signal sent to the watchdog itself, such as docker stop, is passed on to the command.
trap 'stop_command "received a stop signal"' TERM INT HUP

while kill -0 "$command_pid" 2>/dev/null; do
  sleep "$TICK_SECONDS"
  elapsed=$((elapsed + TICK_SECONDS))

  # A failed or empty read says nothing: a file just renamed over can show as missing for a
  # moment. It then counts as no change, but must not reset the clock or replace last_value.
  value=
  read -r value 2>/dev/null < "$alive_file" || :

  if [ -n "$value" ] && [ "$value" != "$last_value" ]; then
    last_value=$value
    stale=0
  else
    stale=$((stale + TICK_SECONDS))
  fi

  if [ "$stale" -ge "$stale_seconds" ]; then
    stop_command "the alive counter stopped changing"
    break
  fi

  if [ "$elapsed" -ge "$hard_limit_seconds" ]; then
    stop_command "the hard time limit passed"
    break
  fi
done

wait "$command_pid"
status=$?

[ -z "$killed" ] || status=$KILLED_EXIT_CODE
exit "$status"
