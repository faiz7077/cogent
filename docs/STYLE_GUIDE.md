# Documentation style guide

cogent's docs (`README.md`, `docs/`, `CHANGELOG.md`) follow the
[Google developer documentation style guide](https://developers.google.com/style). The rules used most:

- **Voice:** address the reader as "you", use active voice and present tense, and use the imperative for steps.
- **Headings:** sentence case ("Supported models", not "Supported Models").
- **Code font** for commands, flags, file names, paths, environment variables and identifiers.
- **Lists:** number the steps of a procedure; use bullets for everything else.
- **Punctuation:** no em dashes; use a colon, a comma or a new sentence instead.
- **Links:** link text says where it goes, never "click here".

## Accuracy rules

- **The code is the source of truth.** Model lists, defaults and flags are checked against the code before a
  docs change is merged: `cogent --list-models` for models, `src/cli/args.ts` for flags.
- **Run what you document.** Any command in the README is run before it is published.
- **Every user-visible change gets a changelog entry**, written for users: what changed and why it matters,
  not which file changed.

## Writing with AI

AI tools may draft and restructure docs. A person checks every statement against the code before it is
merged. In the review that added this guide, the README's model table turned out to list Groq models that
cogent never shipped; it is now checked against `--list-models`.
