import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compactMessages, shouldCompact } from "../src/agent/compaction.js";
import { createProvider } from "../src/providers/index.js";
import type { Message } from "../src/types.js";
import { scriptedProvider, textTurn } from "./scripted-provider.js";

vi.mock("../src/providers/index.js", async (importOriginal) => ({
	...(await importOriginal<typeof import("../src/providers/index.js")>()),
	createProvider: vi.fn(),
}));

beforeEach(() => vi.stubEnv("GROQ_API_KEY", "test-key"));
afterEach(() => vi.unstubAllEnvs());

const text = (i: number): Message => ({ role: i % 2 ? "assistant" : "user", content: `message ${i}` });
const toolUse: Message = { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Ls", input: {} }] };
const toolResult: Message = { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "files" }] };

function compact(messages: Message[], summary = "Earlier work") {
	const { provider, calls } = scriptedProvider([textTurn(summary)]);
	vi.mocked(createProvider).mockReturnValue(provider);
	return compactMessages(messages, "groq", "openai/gpt-oss-120b").then((result) => ({ result, calls }));
}

describe("shouldCompact", () => {
	it("triggers only above 75% of the context limit", () => {
		// About 4 characters per token, so 300 characters is 75 tokens.
		expect(shouldCompact([{ role: "user", content: "x".repeat(300) }], "any", 100)).toBe(false);
		expect(shouldCompact([{ role: "user", content: "x".repeat(301) }], "any", 100)).toBe(true);
	});
});

describe("compactMessages", () => {
	it("summarizes old messages and keeps the last six", async () => {
		const messages = Array.from({ length: 10 }, (_, i) => text(i));
		const { result, calls } = await compact(messages);
		expect(result.messages).toEqual([
			{ role: "user", content: "[Previous conversation summary]: Earlier work" },
			...messages.slice(4),
		]);
		expect(calls[0]!.messages[0]!.content).toContain("message 3");
		expect(calls[0]!.messages[0]!.content).not.toContain("message 4");
	});

	it("never separates a tool call from its result", async () => {
		// Keeping exactly six messages would start the history at the tool result.
		const messages = [text(0), text(1), text(2), toolUse, toolResult, ...[5, 6, 7, 8, 9].map(text)];
		const { result } = await compact(messages);
		expect(result.messages[1]).toEqual(toolUse);
		expect(result.messages[2]).toEqual(toolResult);
		expect(result.messages).toHaveLength(8);
	});

	it.each([
		["the history is short", 6, "Earlier work"],
		["the summary comes back empty", 10, "  "],
	])("leaves the history unchanged when %s", async (_case, length, summary) => {
		const messages = Array.from({ length }, (_, i) => text(i));
		const { result } = await compact(messages, summary);
		expect(result.compacted).toBe(false);
		expect(result.messages).toEqual(messages);
	});
});
