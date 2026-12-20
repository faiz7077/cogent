// A fake model for offline tests: each call to complete() plays the next scripted turn.

import type { CompletionOptions, Provider, StreamEvent } from "../src/providers/types.js";

const usage = { input_tokens: 1, output_tokens: 1 };

export function textTurn(text: string): StreamEvent[] {
	return [
		{ type: "text_delta", delta: text },
		{ type: "message_end", stop_reason: "end_turn", usage },
	];
}

// Splits the arguments in two, because real providers stream them in fragments.
export function toolTurn(name: string, input: Record<string, unknown>, id = "call_1"): StreamEvent[] {
	const json = JSON.stringify(input);
	const middle = Math.floor(json.length / 2);
	return [
		{ type: "tool_use_start", id, name },
		{ type: "tool_use_input_delta", id, delta: json.slice(0, middle) },
		{ type: "tool_use_input_delta", id, delta: json.slice(middle) },
		{ type: "tool_use_end", id },
		{ type: "message_end", stop_reason: "tool_use", usage },
	];
}

export function scriptedProvider(turns: (StreamEvent[] | Error)[]) {
	const calls: CompletionOptions[] = [];
	const provider: Provider = {
		name: "scripted",
		async *complete(options) {
			// Copy now: the agent loop keeps appending to the same messages array.
			calls.push(structuredClone(options));
			const turn = turns[calls.length - 1];
			if (!turn) throw new Error(`No scripted turn for call ${calls.length}`);
			if (turn instanceof Error) throw turn;
			yield* turn;
		},
	};
	return { provider, calls };
}
