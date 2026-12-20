import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runAgent } from "../src/agent/loop.js";
import type { AgentEvent, AgentOptions } from "../src/agent/types.js";
import { denyAll } from "../src/permissions/types.js";
import { createProvider } from "../src/providers/index.js";
import type { StreamEvent } from "../src/providers/types.js";
import { scriptedProvider, textTurn, toolTurn } from "./scripted-provider.js";

vi.mock("../src/providers/index.js", async (importOriginal) => ({
	...(await importOriginal<typeof import("../src/providers/index.js")>()),
	createProvider: vi.fn(),
}));

let dir: string;

beforeEach(async () => {
	vi.stubEnv("GROQ_API_KEY", "test-key");
	dir = await mkdtemp(join(tmpdir(), "cogent-agent-"));
});

afterEach(async () => {
	vi.unstubAllEnvs();
	await rm(dir, { recursive: true, force: true });
});

async function run(turns: (StreamEvent[] | Error)[], options: Partial<AgentOptions> = {}) {
	const { provider, calls } = scriptedProvider(turns);
	vi.mocked(createProvider).mockReturnValue(provider);
	const events: AgentEvent[] = [];
	for await (const event of runAgent({
		providerName: "groq",
		model: "openai/gpt-oss-120b",
		system: "test",
		messages: [{ role: "user", content: "go" }],
		...options,
	})) {
		events.push(event);
	}
	return { events, calls, toolEnd: events.find((e) => e.type === "tool_end") };
}

describe("runAgent", () => {
	it("keeps a tool call's thought signature in the history it sends back", async () => {
		const turn = toolTurn("Ls", { path: dir }).map((e) =>
			e.type === "tool_use_end" ? { ...e, thought_signature: "sig" } : e,
		);
		const { calls } = await run([turn, textTurn("done")]);
		expect(calls[1]!.messages.at(-2)!.content).toEqual([expect.objectContaining({ thought_signature: "sig" })]);
	});

	it("runs a tool, feeds the result back, and stops when the model answers", async () => {
		const file = join(dir, "secret.txt");
		await writeFile(file, "banana");
		const { events, calls } = await run([toolTurn("Read", { file_path: file }), textTurn("It is banana")]);

		expect(calls).toHaveLength(2);
		expect(calls[1]!.messages.at(-1)).toEqual({
			role: "user",
			content: [{ type: "tool_result", tool_use_id: "call_1", content: "1\tbanana", is_error: false }],
		});
		expect(events.map((e) => e.type)).toEqual([
			"agent_start",
			"turn_end",
			"tool_start",
			"tool_end",
			"text_delta",
			"turn_end",
			"agent_end",
		]);
	});

	it("does not run a denied tool, and tells the model why", async () => {
		const file = join(dir, "denied.txt");
		const { events, toolEnd } = await run(
			[toolTurn("Write", { file_path: file, content: "x" }), textTurn("Understood")],
			{ canUseTool: denyAll },
		);
		await expect(readFile(file)).rejects.toThrow("ENOENT");
		expect(events.some((e) => e.type === "tool_denied")).toBe(true);
		expect(toolEnd).toMatchObject({ isError: true, result: expect.stringContaining("denied by policy") });
	});

	it("runs read-only tools without asking for permission", async () => {
		const canUseTool = vi.fn(denyAll);
		const { toolEnd } = await run([toolTurn("Ls", { path: dir }), textTurn("Done")], { canUseTool });
		expect(canUseTool).not.toHaveBeenCalled();
		expect(toolEnd).toMatchObject({ isError: false });
	});

	it("accepts a near-miss argument name", async () => {
		const file = join(dir, "alias.txt");
		await run([toolTurn("Write", { path: file, content: "ok" }), textTurn("Done")]);
		expect(await readFile(file, "utf-8")).toBe("ok");
	});

	it.each([
		["a missing argument", "Write", { content: "x" }, "missing required parameter(s) file_path"],
		["an unknown tool", "Teleport", {}, "Unknown tool: Teleport"],
	])("returns %s to the model as an error", async (_case, name, input, message) => {
		const { calls, toolEnd } = await run([toolTurn(name, input), textTurn("Sorry")]);
		expect(toolEnd).toMatchObject({ isError: true, result: expect.stringContaining(message) });
		expect(calls).toHaveLength(2);
	});

	it("stops at maxTurns when the model never stops calling tools", async () => {
		const turn = toolTurn("Ls", { path: dir });
		const { calls } = await run([turn, turn, turn], { maxTurns: 2 });
		expect(calls).toHaveLength(2);
	});

	it("turns a provider failure into a readable error", async () => {
		await expect(run([new Error('429 {"error":{"message":"Rate limit reached"}}')])).rejects.toThrow(
			"groq rate-limited or out of quota",
		);
	});
});
