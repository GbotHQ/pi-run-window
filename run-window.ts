/**
 * Run window driver for pi.
 *
 * /run <duration> [task]
 *   Run until wall-clock run window. After each settled turn, inject a follow-up
 *   so the agent keeps working. The run window, an aborted run, or /run off
 *   stops it. No goal semantics; the run window is the stop condition.
 *
 * /run status
 * /run off | clear
 * /run extend <duration>
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

interface RunState {
	endsAt: number;
	prompt: string;
	turns: number;
	startedAt: string;
	lastTurnAt?: string;
	done?: boolean;
	doneReason?: string;
}

const PERSIST_TYPE = "run-window-state";
const CONTEXT_TYPE = "run-window-context";
const CONTINUE_TYPE = "run-window-continue";

function customTypeOf(value: unknown): string | undefined {
	if (value === null || typeof value !== "object" || !("customType" in value)) return undefined;
	return typeof value.customType === "string" ? value.customType : undefined;
}

function isRunState(value: unknown): value is RunState {
	if (
		value === null ||
		typeof value !== "object" ||
		!("endsAt" in value) ||
		!("turns" in value) ||
		!("startedAt" in value)
	) {
		return false;
	}
	return typeof value.endsAt === "number" && typeof value.turns === "number" && typeof value.startedAt === "string";
}

function parseDuration(value: string): { ms: number; label: string } | null {
	const m = value.match(/^(\d+(?:\.\d+)?)(ms|s|m|h|d|w)$/i);
	if (!m) return null;
	const n = parseFloat(m[1]);
	const unit = m[2].toLowerCase();
	const mult =
		unit === "ms" ? 1 : unit === "s" ? 1_000 : unit === "m" ? 60_000 : unit === "h" ? 3_600_000 : unit === "d" ? 86_400_000 : 604_800_000;
	return { ms: Math.round(n * mult), label: value };
}

function formatRemaining(ms: number): string {
	if (ms <= 0) return "0s";
	const seconds = Math.ceil(ms / 1_000);
	const days = Math.floor(seconds / 86_400);
	const hours = Math.floor((seconds % 86_400) / 3_600);
	const minutes = Math.floor((seconds % 3_600) / 60);
	const secs = seconds % 60;
	return [
		days ? `${days}d` : "",
		hours ? `${hours}h` : "",
		minutes ? `${minutes}m` : "",
		!days && !hours ? `${secs}s` : "",
	]
		.filter(Boolean)
		.join(" ");
}

export default function runWindowExtension(pi: ExtensionAPI): void {
	let state: RunState | null = null;

	function active(): boolean {
		return !!state && !state.done;
	}

	function persist(): void {
		pi.appendEntry(PERSIST_TYPE, { state });
	}

	function setStatus(ctx: ExtensionContext): void {
		if (!active() || !state) {
			ctx.ui.setStatus("run window", undefined);
			ctx.ui.setWidget("run window", undefined);
			return;
		}
		const theme = ctx.ui.theme;
		const remaining = formatRemaining(state.endsAt - Date.now());
		ctx.ui.setStatus(
			"run window",
			`${theme.fg("accent", "⏳ run window")} ${theme.fg("muted", `${remaining} left`)} ${theme.fg("dim", `${state.turns} turns`)}`,
		);
		ctx.ui.setWidget("run window", [
			theme.fg("muted", "run window:"),
			theme.fg("text", `${new Date(state.endsAt).toISOString()} (${remaining} left)`),
			theme.fg("dim", `${state.turns} turns · /run off stops`),
		]);
	}

	function stop(ctx: ExtensionContext, reason: string): void {
		if (state) {
			state.done = true;
			state.doneReason = reason;
		}
		persist();
		setStatus(ctx);
		ctx.ui.notify(reason, "info");
	}

	function runWindowContext(d: RunState): string {
		const remaining = formatRemaining(d.endsAt - Date.now());
		return `[RUN WINDOW ACTIVE — ${remaining} left, until ${new Date(d.endsAt).toISOString()}]

Continue working in service of the intent. Do not invent busywork. Use subagents for independent heavy work. If you are blocked, say what you tried. The user can stop with /run off.`;
	}

	pi.registerCommand("run", {
		description: "Work until a wall-clock run window, auto-continuing after each settled turn",
		handler: async (args, ctx) => {
			const raw = args.trim();

			if (!raw || raw === "status") {
				if (!state) {
					ctx.ui.notify(
						"No run window active.\nUsage: /run <duration> [task]\ne.g. /run 3d improve the project",
						"info",
					);
					return;
				}
				const remaining = formatRemaining(state.endsAt - Date.now());
				ctx.ui.notify(
					[
						`Run window: ${new Date(state.endsAt).toISOString()} (${remaining} left)`,
						`Turns: ${state.turns}`,
						state.done ? `State: done (${state.doneReason ?? ""})` : "State: active",
						state.prompt ? `Task: ${state.prompt}` : "",
					]
						.filter(Boolean)
						.join("\n"),
					"info",
				);
				return;
			}

			if (raw === "off" || raw === "clear") {
				if (!state) {
					ctx.ui.notify("No run window active.", "info");
					return;
				}
				stop(ctx, "Run window cleared");
				state = null;
				setStatus(ctx);
				persist();
				return;
			}

			if (raw.startsWith("extend ")) {
				const value = raw.slice("extend ".length).trim();
				const parsed = parseDuration(value);
				if (!parsed) {
					ctx.ui.notify("Usage: /run extend <duration> (e.g. 1d, 12h)", "warning");
					return;
				}
				if (!state) {
					ctx.ui.notify("No run window active.", "info");
					return;
				}
				const base = Math.max(state.endsAt, Date.now());
				state.endsAt = base + parsed.ms;
				state.done = false;
				state.doneReason = undefined;
				persist();
				setStatus(ctx);
				ctx.ui.notify(`Run window extended by ${parsed.label}.`, "info");
				return;
			}

			const first = raw.split(/\s+/)[0] ?? "";
			const parsed = parseDuration(first);
			if (!parsed) {
				ctx.ui.notify(
					"Usage: /run <duration> [task]\nDurations: 30s, 90m, 12h, 3d, 1w",
					"warning",
				);
				return;
			}
			const prompt = raw.slice(first.length).trim();
			if (state && active()) {
				ctx.ui.notify("Replacing the active run window.", "info");
			}
			state = {
				endsAt: Date.now() + parsed.ms,
				prompt,
				turns: 0,
				startedAt: new Date().toISOString(),
			};
			persist();
			setStatus(ctx);
			ctx.ui.notify(
				`Run window set for ${parsed.label}. pi will continue after each settled turn until the run window, /run off, or an aborted run.`,
				"info",
			);
			if (prompt && ctx.isIdle()) {
				pi.sendUserMessage(prompt);
			}
		},
	});

	pi.on("before_agent_start", async (_event, ctx) => {
		if (!active() || !state) return;
		if (state.endsAt <= Date.now()) {
			stop(ctx, "Run window reached");
			return;
		}
		return {
			message: {
				customType: CONTEXT_TYPE,
				content: runWindowContext(state),
				display: false,
			},
		};
	});

	pi.on("agent_settled", async (event, ctx) => {
		if (!active() || !state) return;
		if (event.aborted) {
			stop(ctx, "Run window stopped: run aborted");
			return;
		}
		const now = Date.now();
		if (now >= state.endsAt) {
			stop(ctx, "Run window reached");
			return;
		}
		state.turns += 1;
		state.lastTurnAt = new Date().toISOString();
		persist();
		setStatus(ctx);
		pi.sendMessage(
			{
				customType: CONTINUE_TYPE,
				content: `[RUN WINDOW — ${formatRemaining(state.endsAt - now)} left]\n\nContinue working in service of the intent. Do not invent busywork. Use subagents for independent heavy work. If you are blocked, say what you tried. The run window is the time limit; /run off stops.`,
				display: true,
			},
			{ triggerTurn: true, deliverAs: "followUp" },
		);
	});

	pi.on("session_start", async (_event, ctx) => {
		const entries = ctx.sessionManager.getEntries();
		const last = [...entries]
			.reverse()
			.find((entry) => entry.type === "custom" && customTypeOf(entry) === PERSIST_TYPE);
		let restored: RunState | undefined;
		if (last && "data" in last && last.data && typeof last.data === "object" && "state" in last.data) {
			if (isRunState(last.data.state)) restored = last.data.state;
		}
		state = restored && !restored.done && restored.endsAt > Date.now() ? restored : null;
		setStatus(ctx);
	});

	pi.on("context", async (event) => {
		if (active()) return;
		const filtered = event.messages.filter((message) => {
			const type = customTypeOf(message);
			return type !== CONTEXT_TYPE && type !== CONTINUE_TYPE;
		});
		if (filtered.length !== event.messages.length) {
			return { messages: filtered };
		}
		return undefined;
	});
}
