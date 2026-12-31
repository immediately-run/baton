#!/usr/bin/env bash
# cloud-runner.sh — make this Claude Code cloud session the host of one short run of a Baton
# process-mode runner (B-115, B-716; BATON_SPEC §8.1: a host of kind `cloud`, every container
# heartbeating under BATON_HOSTNAME). This script is the deterministic half: preflight, then
# start `baton run` detached and return. The runner ends by itself, when Baton has had nothing
# for it for a while or at its end time. The hosting half — watching until it exits and
# reporting what it did — is the skill that runs this script:
# skills/baton-cloud-runner/SKILL.md, linked into a consuming repository's .claude/skills/ from
# node_modules/@immediately-run/baton/skills/.
#
# Usage: scripts/cloud-runner.sh [--home <checkout>] [--legs a,b] [--exit-when-idle-s <seconds>]
#                                [--until <instant>] [--check]
#
#   --home   the checkout the runner works in (default: the working directory). One runner per
#            checkout — `baton run` takes the checkout's lock (R-BTN-131) and refuses a second.
#   --legs   the legs it takes (default: run-tests, the one create-pr leg that starts no agent).
#            With only run-tests the preflight asks for no model and the runner declares
#            create-pr alone. With any other leg the runner declares the grant and the preflight
#            checks all of it. Only llm-call has a model check built in: an inference:* name with
#            no check in runner.json is reported as unchecked, which is not a pass.
#   --exit-when-idle-s   leave once Baton has had nothing to claim for this long (default: 300)
#   --until  take no new claim from this instant on, an ISO timestamp with a time zone (default:
#            four hours from now). A leg in flight finishes.
#   --check  run the preflight and print what would start; nothing starts, nothing is kept.
#
# Environment (the cloud environment's, set by its owner — `baton runner register --token` is
# never run here: the container is reclaimed, and a key generated inside it with it):
#   BATON_KEY_FILE, BATON_KEY or BATON_TOKEN   the runner's credential, the first one set. Where
#                                the environment's proxy adds the real one to requests to Baton,
#                                BATON_TOKEN is a placeholder and the session never holds a key.
#                                Make it no ordinary word: its value is masked in leg output.
#   BATON_HOSTNAME               the name the key is registered under, shared by every container
#   CLAUDE_CODE_SESSION_ID       this session's id — the runner's session_name (R-BTN-3)
#   GH_TOKEN                     the GitHub identity a leg reads and writes with (R-BTN-144 keeps
#                                forge credentials in a leg's environment)
#   BATON_URL                    the Baton instance (default: production)
#   BATON_RUN_TESTS_TIMEOUT_S    the cloud host's test gate bound (default: 3600 seconds; §5.8)
#   BATON_CONFIG                 this host's runner.json, if it keeps one elsewhere than
#                                ~/.config/baton/runner.json. A host that has a runner.json runs
#                                with it as it stands; otherwise this script writes its own.
set -eu

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
HOME_DIR="$PWD"
LEGS="run-tests"
IDLE_S=300
UNTIL=""
CHECK_ONLY=0

die() { echo "cloud-runner: $*" >&2; exit 2; }
note() { echo "cloud-runner: $*"; }
# The runner starts in the home checkout, so a path given relative to this directory is resolved here.
absolute() { case "$1" in /*) printf '%s' "$1" ;; *) printf '%s' "$PWD/$1" ;; esac; }

while [ $# -gt 0 ]; do
  case "$1" in
    --home) HOME_DIR="${2:?--home needs a path}"; shift 2 ;;
    --legs) LEGS="${2:?--legs needs a list}"; shift 2 ;;
    --exit-when-idle-s) IDLE_S="${2:?--exit-when-idle-s needs a number of seconds}"; shift 2 ;;
    --until) UNTIL="${2:?--until needs an instant}"; shift 2 ;;
    --check) CHECK_ONLY=1; shift ;;
    *) die "unknown flag: $1 (see the header of this script)" ;;
  esac
done

# ---- preflight: every check names itself when it fails ----------------------------------
# §6.13: a leg session never claims — this script started from inside a leg (BATON_PARENT set)
# would be exactly that, and `baton run` refuses it anyway.
[ -z "${BATON_PARENT:-}" ] || die "this shell is a baton leg session (BATON_PARENT is set): a leg never claims — run the script from the session itself, not from inside a leg"

# The identity (§8.1): the credential, the hostname it is registered under, the session's name.
# The order is the CLI's own (envAuth). A variable is named here, never its value (R-BTN-144).
if [ -n "${BATON_KEY_FILE:-}" ]; then BATON_KEY_FILE="$(absolute "$BATON_KEY_FILE")"; export BATON_KEY_FILE; CRED="BATON_KEY_FILE ($BATON_KEY_FILE)"
elif [ -n "${BATON_KEY:-}" ]; then CRED="BATON_KEY (the cloud environment's secret)"
elif [ -n "${BATON_TOKEN:-}" ]; then CRED="BATON_TOKEN (it may be a placeholder: a cloud environment's proxy can add the real credential to requests to Baton)"
else die "no credential: BATON_KEY_FILE, BATON_KEY and BATON_TOKEN are all unset — the environment's owner sets one; where its proxy adds the credential, BATON_TOKEN set to any distinctive placeholder will do"
fi
[ -n "${BATON_HOSTNAME:-}" ] || die "BATON_HOSTNAME is not set — the name the key is registered under, shared by every container of this cloud environment (§8.1)"
SESSION="${CLAUDE_CODE_SESSION_ID:-}"
[ -n "$SESSION" ] || die "CLAUDE_CODE_SESSION_ID is not set — it is the runner's session_name (R-BTN-3: the harness's session id)"
[ -n "${HOME:-}" ] || die "HOME is not set — the runner's state and this script's pid and log live under \$HOME/.cache/immediately-run/baton"
case "$SESSION" in
  *[!A-Za-z0-9_.:-]*|'') die "CLAUDE_CODE_SESSION_ID is not a session_name (R-BTN-3: ^[A-Za-z0-9_.:-]{1,128}$)" ;;
esac
[ "${#SESSION}" -le 128 ] || die "CLAUDE_CODE_SESSION_ID is longer than a session_name's 128 characters (R-BTN-3)"

# The tools the preflight and the launch need (the agent and gh are checked by the doctor).
for tool in git node setsid; do
  command -v "$tool" >/dev/null 2>&1 || die "$tool is not on PATH — the cloud container needs it"
done

# Keep the proxy, but suppress its experimental Node warning (tests expect empty stderr).
export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--disable-warning=UNDICI-EHPA"
export BATON_RUN_TESTS_TIMEOUT_S="${BATON_RUN_TESTS_TIMEOUT_S-3600}"

# The run's bounds, checked here so --check finds a bad one too (baton run checks the rest).
[[ "$IDLE_S" =~ ^[0-9]{1,5}$ && $((10#$IDLE_S)) -le 86400 ]] || die "--exit-when-idle-s: an integer from 0 to 86400 (got: $IDLE_S)"
LEGS="${LEGS//[[:space:]]/}"
[[ "$LEGS" =~ ^[a-z][a-z0-9-]{0,39}(,[a-z][a-z0-9-]{0,39}){0,49}$ ]] || die "--legs: 1 to 50 comma-separated leg names (got: $LEGS)"
UNTIL="$(node -e '
  const given = process.argv[1];
  const at = given === "" ? Date.now() + 4 * 3600_000 : /(?:Z|[+-]\d\d:\d\d)$/i.test(given) ? Date.parse(given) : NaN;
  if (!(at > Date.now())) process.exit(1);
  process.stdout.write(given || new Date(at).toISOString());
' "$UNTIL")" || die "--until: an ISO timestamp with a time zone, still ahead (got: $UNTIL)"

# The CLI this script starts: a checkout runs cli/baton.mjs, the installed package dist/baton.mjs.
if [ -f "$ROOT/cli/baton.mjs" ]; then CLI="$ROOT/cli/baton.mjs"
elif [ -f "$ROOT/dist/baton.mjs" ]; then CLI="$ROOT/dist/baton.mjs"
else die "neither $ROOT/cli/baton.mjs (a checkout) nor $ROOT/dist/baton.mjs (the installed package) exists — run this from the package or a checkout of baton"
fi

# Drop the container's Git URL rewrites and global settings that leak into test fixtures.
unset GIT_CONFIG_COUNT
for name in "${!GIT_CONFIG_KEY_@}" "${!GIT_CONFIG_VALUE_@}"; do
  unset "$name"
done
HOME_DIR="$(absolute "$HOME_DIR")"
[ -d "$HOME_DIR/.git" ] || [ -f "$HOME_DIR/.git" ] || die "home: $HOME_DIR is not a git checkout"
# Keep staging out of the working tree even when TMPDIR points into it. Git resolves .git files
# for linked worktrees too. --check and failed preflights remove the staging directory.
GIT_DIR_PATH="$(GIT_CONFIG_GLOBAL=/dev/null git -C "$HOME_DIR" rev-parse --absolute-git-dir)" || die "home: git cannot read $HOME_DIR"
DRAFT_DIR="$(mktemp -d "$GIT_DIR_PATH/baton-cloud.XXXXXXXXXX")"
trap 'rm -rf "$DRAFT_DIR"' EXIT
DRAFT_GIT_CONFIG="$DRAFT_DIR/gitconfig"
: >"$DRAFT_GIT_CONFIG"
if [ -n "${GIT_CONFIG_GLOBAL:-}" ]; then
  export GIT_CONFIG_GLOBAL="$(absolute "$GIT_CONFIG_GLOBAL")"
fi
# Unlike --global, a normal config read visits both global files in precedence order. Read in
# the checkout for conditional includes, and keep only the last global value for each key.
for key in user.name user.email; do
  found=0
  while IFS= read -r -d '' scope && IFS= read -r -d '' value; do
    if [ "$scope" = global ]; then identity="$value"; found=1; fi
  done < <(env -u GIT_CONFIG git -C "$HOME_DIR" config --includes --show-scope --null --get-all "$key")
  if [ "$found" = 1 ]; then
    git config --file "$DRAFT_GIT_CONFIG" -- "$key" "$identity" || die "could not write this run's gitconfig"
  fi
done
export GIT_CONFIG_GLOBAL="$DRAFT_GIT_CONFIG"

# The home checkout: a clean clone of the registered repository — legs run in its working tree
# (R-BTN-131), so uncommitted changes are the next leg's to trip over.
STATUS="$(git -C "$HOME_DIR" status --porcelain 2>&1)" || die "home: git cannot read $HOME_DIR ($STATUS)"
[ -z "$STATUS" ] || die "home: $HOME_DIR has uncommitted changes — legs run in this working tree; commit or stash first"
ORIGIN="$(git -C "$HOME_DIR" remote get-url origin 2>/dev/null)" || die "home: $HOME_DIR has no origin remote — a cloud runner works a clone of the registered repository"
REPOSITORY="${ORIGIN%.git}"; REPOSITORY="${REPOSITORY##*/}"
[ -n "$REPOSITORY" ] || die "home: origin's url ($ORIGIN) names no repository"
if [ -n "${BATON_REPOSITORY:-}" ] && [ "$BATON_REPOSITORY" != "$REPOSITORY" ]; then
  die "home: origin ($ORIGIN) is a clone of $REPOSITORY, but BATON_REPOSITORY names $BATON_REPOSITORY — the checkout and the registered repository differ"
fi

# ---- the pid, log and runner.json this run owns (the skill's watcher reads the first two) ------
CACHE="$HOME/.cache/immediately-run/baton/cloud-runner"
LOG="$CACHE/runner.log"
PIDFILE="$CACHE/runner.pid"
RUN_GIT_CONFIG="$CACHE/gitconfig"
if [ -f "$PIDFILE" ]; then
  OLD_PID="$(tr -d '[:space:]' <"$PIDFILE")"
  if [ -n "$OLD_PID" ] && kill -0 "$OLD_PID" 2>/dev/null; then
    die "a cloud runner is already running (pid $OLD_PID, log $LOG) — stop it first (kill -TERM $OLD_PID; the skill does this on request)"
  fi
  note "replacing a stale pid file (pid ${OLD_PID:-?} is not running)"
fi

# The host's configuration (R-BTN-144). A runner.json the host already has is its owner's: this
# run uses it as it stands, and the doctor names what its mask_env lacks. Without one, the script
# writes its own, naming every variable of this session the CLI takes for a secret (the endings
# are mask.ts's namesASecret; a test holds the two together).
CONFIG="$(absolute "${BATON_CONFIG:-${XDG_CONFIG_HOME:-$HOME/.config}/baton/runner.json}")"
OWN_CONFIG=""
if [ -z "${BATON_CONFIG:-}" ] && [ ! -e "$CONFIG" ]; then
  OWN_CONFIG="$CACHE/runner.json"
  CONFIG="$DRAFT_DIR/runner.json"
  node -e '
    const secret = (name) => name === "PGPASSWORD" || /_(?:KEY|TOKEN|SECRET|PASSWORD|PAT)$/.test(name);
    const mask_env = Object.keys(process.env).filter((name) => process.env[name] && secret(name)).sort();
    process.stdout.write(JSON.stringify({ mask_env }, null, 2) + "\n");
  ' >"$CONFIG" || die "could not write this run's runner.json"
fi

# What the runner declares, and so what the doctor proves. run-tests is the one leg of create-pr
# that starts no agent. The course cannot say so: reconcile starts one and requires no model.
CAPS=(--capabilities create-pr)
DECLARES="create-pr (run-tests starts no agent, so no model is required)"
for leg in ${LEGS//,/ }; do
  if [ "$leg" != run-tests ]; then CAPS=(); DECLARES="what the key is granted ($leg may start an agent)"; fi
done

node "$CLI" doctor --role runner --harness claude-code --home "$HOME_DIR" --repository "$REPOSITORY" \
  --hostname "$BATON_HOSTNAME" --config "$CONFIG" ${CAPS[@]+"${CAPS[@]}"} || die "runner preflight failed — see the doctor report"

RUN=(run --harness claude-code --home "$HOME_DIR" --repository "$REPOSITORY" --hostname "$BATON_HOSTNAME"
  --session "$SESSION" --config "${OWN_CONFIG:-$CONFIG}" --legs "$LEGS" --exit-when-idle-s "$IDLE_S" --until "$UNTIL"
  ${CAPS[@]+"${CAPS[@]}"})

note "home:         $HOME_DIR (a clean clone of $ORIGIN)"
note "credential:   $CRED"
note "hostname:     $BATON_HOSTNAME (must match the grant; every container of this environment shares it)"
note "session:      $SESSION (CLAUDE_CODE_SESSION_ID — the runner's session_name, R-BTN-3)"
note "repository:   $REPOSITORY"
note "legs:         $LEGS"
note "ends:         after $IDLE_S s with nothing to claim, or at $UNTIL; a leg in flight finishes first"
note "declares:     $DECLARES"
if [ -n "$OWN_CONFIG" ]; then note "runner.json:  $OWN_CONFIG (this script's own: the names of the session's secret variables, no values)"
else note "runner.json:  $CONFIG (this host's, used as it stands)"
fi
note "Git:          GIT_CONFIG_COUNT and its indexed variables unset; GIT_CONFIG_GLOBAL=$RUN_GIT_CONFIG (only user.name and user.email)"
note "Node:         --disable-warning=UNDICI-EHPA appended to NODE_OPTIONS; proxy unchanged"
note "test bound:   BATON_RUN_TESTS_TIMEOUT_S=$BATON_RUN_TESTS_TIMEOUT_S (subject to the limits in §5.8)"
note "pid and log:  $PIDFILE / $LOG"

if [ "$CHECK_ONLY" = 1 ]; then
  note "--check: preflight passed; would run: node $CLI ${RUN[*]}"
  exit 0
fi

# ---- start, detached (§8.3's runner as its own session; the skill's watcher keeps it company) --
# The runner is NOT the harness's background task — a limit on those must never kill a leg in
# flight — so it leaves this process's session and outlives this script.
mkdir -p "$CACHE"
[ -z "$OWN_CONFIG" ] || mv -f "$CONFIG" "$OWN_CONFIG"
mv -f "$DRAFT_GIT_CONFIG" "$RUN_GIT_CONFIG"
export GIT_CONFIG_GLOBAL="$RUN_GIT_CONFIG"
cd "$HOME_DIR"
# A shell launched from a leg would carry its BATON_* leg environment down to the runner; only
# the credential, the endpoints and the identity pass through (start-runner.sh's scrub).
setsid nohup env -u BATON_COURSE -u BATON_LEG -u BATON_INSTRUCTIONS -u BATON_TICKET_FILE \
    -u BATON_ANSWER -u BATON_VERDICT -u BATON_AGENT_COMMAND -u BATON_TAKEN \
    -u BATON_ADVICE -u BATON_STATE \
    node "$CLI" "${RUN[@]}" >"$LOG" 2>&1 </dev/null &
RUNNER=$!
echo "$RUNNER" >"$PIDFILE"

# An instant death (a bad flag, a missing module) is the operator's commonest failure: catch it
# here, with the log's last lines, rather than leaving a watcher to find a pid that never lived.
sleep 1
if ! kill -0 "$RUNNER" 2>/dev/null; then
  rm -f "$PIDFILE"
  # With a short idle limit a runner can be done already: exit 0 is an end, not a death.
  if wait "$RUNNER"; then note "the runner has already finished; its log is $LOG"; exit 0; fi
  tail -n 20 "$LOG" >&2 || true
  die "the runner died at once (pid $RUNNER) — its last log lines are above"
fi
note "the runner is pid $RUNNER, detached; the log's first lines show the heartbeat — 'forbidden' there means the key, the hostname or the grant does not match (runbook step 5)"
note "it ends by itself; the session's skill (baton-cloud-runner) watches the pid and reports what the run did"
