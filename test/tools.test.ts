import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bashTool } from "../src/tools/bash.js";
import { editTool } from "../src/tools/edit.js";
import { findTool } from "../src/tools/find.js";
import { grepTool } from "../src/tools/grep.js";
import { lsTool } from "../src/tools/ls.js";
import { readTool } from "../src/tools/read.js";
import { writeTool } from "../src/tools/write.js";

let dir: string;
let file: string;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "cogent-test-"));
	file = join(dir, "test.txt");
	await writeFile(file, "Hello World\nLine 2\nLine 3\n");
});

afterEach(() => rm(dir, { recursive: true, force: true }));

describe("Write", () => {
	it("creates a file and its parent directories", async () => {
		const path = join(dir, "a", "b", "new.txt");
		const result = await writeTool.execute({ file_path: path, content: "hi" });
		expect(result).toEqual({ isError: false, output: `File written: ${path}` });
		expect(await readFile(path, "utf-8")).toBe("hi");
	});
});

describe("Read", () => {
	it("returns the content with line numbers", async () => {
		const result = await readTool.execute({ file_path: file });
		expect(result).toEqual({ isError: false, output: "1\tHello World\n2\tLine 2\n3\tLine 3" });
	});

	it("keeps absolute line numbers when given an offset and limit", async () => {
		const result = await readTool.execute({ file_path: file, offset: 2, limit: 1 });
		expect(result.output).toBe("2\tLine 2");
	});

	it("reports a missing file as an error", async () => {
		const result = await readTool.execute({ file_path: join(dir, "missing.txt") });
		expect(result.isError).toBe(true);
		expect(result.output).toContain("File not found");
	});
});

describe("Edit", () => {
	it("replaces a unique string", async () => {
		const result = await editTool.execute({ file_path: file, old_string: "World", new_string: "Cogent" });
		expect(result.isError).toBe(false);
		expect(await readFile(file, "utf-8")).toBe("Hello Cogent\nLine 2\nLine 3\n");
	});

	it("writes $ sequences in new_string literally", async () => {
		const new_string = "$& $$ $1 $`";
		const result = await editTool.execute({ file_path: file, old_string: "World", new_string });
		expect(result.isError).toBe(false);
		expect(await readFile(file, "utf-8")).toBe(`Hello ${new_string}\nLine 2\nLine 3\n`);
	});

	it.each([
		["missing", "DOES NOT EXIST", "not found"],
		["ambiguous", "Line", "appears 2 times"],
	])("leaves the file alone when old_string is %s", async (_case, old_string, message) => {
		const before = await readFile(file, "utf-8");
		const result = await editTool.execute({ file_path: file, old_string, new_string: "x" });
		expect(result.isError).toBe(true);
		expect(result.output).toContain(message);
		expect(await readFile(file, "utf-8")).toBe(before);
	});
});

describe("Bash", () => {
	it("returns stdout and stderr", async () => {
		const result = await bashTool.execute({ command: "echo out; echo err >&2" });
		expect(result.isError).toBe(false);
		expect(result.output).toContain("out");
		expect(result.output).toContain("err");
	});

	it("reports a non-zero exit code as an error", async () => {
		const result = await bashTool.execute({ command: "echo broken; exit 3" });
		expect(result).toEqual({ isError: true, output: "Error: Exit 3:\nbroken\n" });
	});

	it("stops a command that runs past its timeout", async () => {
		const result = await bashTool.execute({ command: "exec sleep 5", timeout_ms: 50 });
		expect(result.isError).toBe(true);
		expect(result.output).toContain("timed out after 50ms");
	});
});

describe("Grep, Find and Ls", () => {
	it("Grep reports the file and line number of a match", async () => {
		const result = await grepTool.execute({ pattern: "Line \\d", path: dir });
		expect(result.output).toBe("test.txt:2: Line 2\ntest.txt:3: Line 3");
	});

	it("Grep searches a single file when given its path", async () => {
		const result = await grepTool.execute({ pattern: "Line 2", path: file });
		expect(result).toEqual({ isError: false, output: "test.txt:2: Line 2" });
	});

	it("Grep reports a missing path as an error", async () => {
		const result = await grepTool.execute({ pattern: "x", path: join(dir, "missing") });
		expect(result.isError).toBe(true);
	});

	it("Grep does not treat zero matches as an error", async () => {
		const result = await grepTool.execute({ pattern: "NOTHING", path: dir });
		expect(result).toEqual({ isError: false, output: "No matches found" });
	});

	it("Find matches by name pattern and skips node_modules", async () => {
		await writeTool.execute({ file_path: join(dir, "node_modules", "skip.txt"), content: "" });
		const result = await findTool.execute({ pattern: "*.txt", path: dir });
		expect(result).toEqual({ isError: false, output: "test.txt" });
	});

	it("Ls lists directories before files", async () => {
		await writeTool.execute({ file_path: join(dir, "zdir", "x"), content: "" });
		const result = await lsTool.execute({ path: dir });
		expect(result.output).toBe(`${dir}:\n[dir]  zdir/\n[file] test.txt (26B)`);
	});
});
