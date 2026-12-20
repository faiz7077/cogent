# Changelog

All notable changes to cogent. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Sections are dated by commit; the package version is still 0.1.0.

## [Unreleased]

### Changed
- Gemini now defaults to `gemini-3.5-flash-lite`, with `gemini-3.8-flash` as the larger option. The 2.0 and 2.5
  models are removed because Google refuses them for new API keys.

### Fixed
- Newer Gemini models failed after the first tool call because cogent dropped the thought signature they require back.
  It is now kept in the conversation and in saved sessions.
- Tool results sent to Gemini were labelled with an internal id instead of the tool's name.
- Edit wrote the wrong text when `new_string` contained `$&`, `$$` or similar, and still reported success. The text is
  now inserted exactly as given.
- Grep failed with "not a directory" when `path` was a single file.
- `npm test` failed because the test files were standalone scripts with no Vitest suites. They are now offline Vitest
  tests that need no API key. The live API checks moved to `test/live/` and use the current default models.
- README: the supported-models table and examples listed Groq Llama models that cogent does not ship. They now
  match `cogent --list-models`, which is the source of truth.

### Docs
- README now explains where API keys are loaded from, how provider and model are resolved, and the
  `--dangerously-skip-permissions` alias for `--yolo`.
- Added a [documentation style guide](docs/STYLE_GUIDE.md) and this changelog.

## 2026-12-13

### Added
- **Run from any folder.** cogent loads API keys from your shell first, then `~/.cogent/.env`, then the `.env`
  in its install folder, so the CLI works outside the repository.
- **Tool calls written as text are recovered on Groq.** When a model writes a tool call as plain text
  (Llama `<function=…>` markup, gpt-oss `to=functions.…` text, or a bare JSON object), Groq rejects it with a
  400. cogent now parses the calls out of the error, accepts only known tool names, retries once if nothing
  can be recovered, and otherwise reports the error instead of ending the turn as if the task were done.
- **Forgiving tool arguments.** Near-miss argument names (`path` for `file_path`, `cmd` for `command`,
  `query` for `pattern`) are mapped to the right name. A call still missing a required argument gets a clear
  error the model can act on, before the permission prompt.

### Changed
- `--provider` without `--model` now selects that provider's default model, instead of a model remembered for
  another provider. When provider and model come from different sources and disagree, the model decides; an
  explicit `--provider` that contradicts an explicit `--model` is reported as an error.
- `.env.*` files are ignored by Git (except `.env.example`).

## 2026-10-03 (0.1.0)

First public version.

### Added
- Agent loop in a few hundred lines of TypeScript, with streaming from the HTTP response to the terminal.
- Three providers behind one interface: Anthropic, Gemini and Groq.
- Tools: `Read`, `Write`, `Edit`, `Bash`, `Grep`, `Find`, `Ls` and eight Git tools, with permission prompts
  before anything that writes, runs a command or touches Git (`--yolo` skips them).
- Three run modes: a full-screen terminal UI, one-shot print mode, and a plain REPL (`--classic`).
- Layered settings (global, project, environment), saved sessions (`--list-sessions`, `--session`) and
  context compaction near the model's context window.
