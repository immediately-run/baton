---
name: baton-cloud-runner
description: Host one bounded run of a Baton process-mode runner in this Claude Code cloud session — preflight, start, watch until the runner exits by itself, report what it did, stop. Never do a leg yourself. Use when asked to host, run, watch or stop the Baton cloud runner from a cloud session.
---

# Hosting one run of the Baton cloud runner

This session is a Claude Code cloud container; Baton calls that a `cloud` host (BATON_SPEC §8.1).
It can host a process-mode runner: a plain `baton run` process that claims and works legs like any
other. A run is short. The runner leaves by itself once Baton has had nothing for it for a while,
or at its end time, and then this session's part is over. That part is only **hosting**:
preflight, start, watch, report. The package's script does the first two:

```sh
bash node_modules/@immediately-run/baton/scripts/cloud-runner.sh --home <a clean checkout> [--check]
```

In a checkout of Baton itself the script is `scripts/cloud-runner.sh`. An operator links this skill
into another repository once:
`ln -s ../../node_modules/@immediately-run/baton/skills/baton-cloud-runner .claude/skills/`.

## Before starting

- The environment must carry what its owner set: `BATON_HOSTNAME` (the name the key is registered
  under), `GH_TOKEN` (the GitHub identity the legs use) and a credential for Baton. The credential
  is `BATON_KEY_FILE`, `BATON_KEY` or `BATON_TOKEN`. `BATON_TOKEN` may be a placeholder: the
  environment's proxy can add the real credential to requests to Baton, and this session never
  sees it. If something is missing, the script names it and exits. Report that line. Do not ask
  the user for a key.
- Never run `baton runner register --token` to make a key: the container is reclaimed, and the
  key with it.

## 1. Preflight

Run the script with `--check`. It checks Baton's answer to the credential, GitHub access, a
dry-run push and the checkout, and prints what it would start. A failure exits non-zero and names
itself. Report the line and stop; do not work around it.

The script uses the same clean settings for preflight and launch: no injected Git URL rewrites,
a global Git configuration with only the container's name and email, and the Node proxy warning
disabled without disabling the proxy or dropping existing `NODE_OPTIONS`. `--check` reports these
settings without leaving files behind. The script sets the test gate's host bound to 3600 seconds
when `BATON_RUN_TESTS_TIMEOUT_S` is unset; the gate still applies its raise-only limits (BATON_SPEC §5.8).

The defaults are one leg, `run-tests`, which starts no agent and needs no model; an idle limit of
300 seconds; and an end time four hours ahead. Change them only when the user asks, with
`--legs a,b`, `--exit-when-idle-s <seconds>` and `--until <instant with a time zone>`. Any leg
other than `run-tests` may start an agent, so the preflight then checks everything the key is
granted. It tests a model only for `llm-call`, or for a name that `runner.json` has a check for. An
`unchecked` row does not stop the script and is not a pass: tell the user about each one before you
start the runner.

## 2. Start

Run the script again without `--check`, with the same flags. It starts the runner **detached** and
returns. The pid and the log are `runner.pid` and `runner.log` in
`~/.cache/immediately-run/baton/cloud-runner/`. If it says that the runner has already finished,
go to step 4. Never run `baton run` itself as a background task: the harness stops those at a
limit, and that would kill a leg in flight.

## 3. Watch until it exits

Run this as a background task:

```sh
D="$HOME/.cache/immediately-run/baton/cloud-runner"; PID="$(cat "$D/runner.pid")"; \
for i in $(seq 1 200); do kill -0 "$PID" 2>/dev/null || { echo "gone"; tail -n 8 "$D/runner.log"; exit 0; }; sleep 30; done; \
echo "still running after 100 minutes"
```

- **`still running after 100 minutes`**: start the same watcher again. The watcher stops before
  the harness's two-hour limit on background tasks; the runner is not affected.
- **`gone`**: the run is over. Go to step 4.

## 4. Report, and stop

Read the run's outcome from the log:

```sh
grep -E "claimed |finished: reached| (done|suspended:\S+|released:\S+) at |script bug|draining|exiting" \
  "$HOME/.cache/immediately-run/baton/cloud-runner/runner.log"
```

Tell the user which tickets it claimed and where each one ended, why the runner left, and its exit
code. A `draining` line gives the reason when it was idleness or a signal; with no such line it was
the end time. `code 0` is a run that ended as planned. For any other
code, or a log with no `exiting` line, quote the last line of the log and say that the run died.

Then stop. Do **not** start a second runner, whether the first ended well or died, unless the user
asks for one.

## Stopping early, on the user's request

```sh
kill -TERM "$(cat "$HOME/.cache/immediately-run/baton/cloud-runner/runner.pid")"
```

The runner finishes its current leg, ends the claim and exits. That takes minutes, not seconds, so
leave the watcher running, and report as in step 4 when it says `gone`.

## Never

- **Never do a leg yourself**: no claiming, advancing, ending or working a ticket from this
  session. The runner does that.
- **Never print a credential**: not `BATON_KEY`, `BATON_TOKEN`, the contents of `BATON_KEY_FILE`
  or `GH_TOKEN`, in a probe, a debug line or a command that dumps the environment. Name the
  variable, never its value.
- Never edit the `runner.json` the host already has. If the preflight says its `mask_env` lacks a
  name, report that line.
