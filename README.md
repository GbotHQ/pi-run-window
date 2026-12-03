# pi-run-window

Pi extension that keeps a session working until a wall-clock deadline. After each settled turn it sends a follow-up, so the agent continues without user input.

## Install

```sh
pi install git:github.com/GbotHQ/pi-run-window
```

Run `/reload` in an open session, or restart Pi.

## Usage

```
/run 3d finish the migration and run the tests
/run 90m
/run status
/run extend 12h
/run off
```

Durations: `ms`, `s`, `m`, `h`, `d`, `w`. With a task and an idle session, the task is sent as a user message. `extend` adds time from the current deadline, or from now if it has passed.

## Behavior

- Before each turn, a hidden note carries the remaining time.
- After each settled turn, a visible follow-up asks the agent to continue.
- The window stops at its deadline, on an aborted turn, or on `/run off`.
- The deadline, task and turn count are stored in the session; an unexpired window resumes with the session.

The deadline is the only stop condition; there is no goal tracking.

Tested with Pi 1.8.0.
