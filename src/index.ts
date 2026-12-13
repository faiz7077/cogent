#!/usr/bin/env node
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { main } from "./main.js";

// Load API keys so `cogent` works from any folder, like a normal CLI.
// Keys already set in the shell win; then ~/.cogent/.env; then the .env
// in the cogent install folder (one level above src/ or dist/).
const installDir = join(dirname(fileURLToPath(import.meta.url)), "..");
for (const file of [join(homedir(), ".cogent", ".env"), join(installDir, ".env")]) {
	if (!existsSync(file)) continue;
	try {
		process.loadEnvFile(file);
	} catch {
		// An unreadable env file should not stop the CLI; the provider will report a missing key.
	}
}

main(process.argv.slice(2)).catch((err) => {
	console.error("Fatal error:", err instanceof Error ? err.message : err);
	process.exit(1);
});
