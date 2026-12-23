# Who does what

The lead reads this when it suggests an author, a reviewer and an effort for a task. It's yours to edit. An update shows your edits and asks before replacing them, and your word beats this file. The notes below are from the agent-crew trials.

## claude

- Good at: thorough reviews and advice (finds real points, explains them), steady leading, careful multi-file changes.
- Tools: no image generation.
- Limits: your Claude plan's; `crew-usage.sh` can't read them headless (`/usage` in Claude Code can).

## codex

- Good at: reliable building, answering review points precisely, terse and correct leading.
- Weaker at: reviewing. Its reviews are light (often "No points."), so for a risky change, pick another reviewer.
- Tools: image generation.
- Limits: 5-hour and weekly windows. Past a limit, its runs spend the plan's credits. The crew doesn't block it, so `crew-usage.sh` shows what's left.

## gemini

- Runs through the Antigravity CLI (`agy`), on Gemini Neon.
- Good at: building, once its `gh` and `git` commands are allowed (crew-run does this); advice on portability and edge cases.
- Can't: lead headless. It can't start other agents without the user approving each command.
- Tools: image generation.
- Limits: 5-hour and weekly windows. When one is used up, crew-run reports `unavailable: gemini (limit reached, ...)` until it resets.

## Picking

- **Author:** the agent whose strengths or tools fit the task (image work: codex or gemini). Otherwise, the agent with limits left and the least open work. Give the reason in a few words.
- **Reviewer:** always from another family than the author. For a risky change, prefer claude.
- **Effort:**
  - `light`: small and mechanical (a typo, a rename, a one-line config).
  - `deep`: design-heavy or risky (security, data loss, concurrency, a public interface).
  - `standard`: everything else.
  - It sets each agent's effort level: low, medium or high (`crew-run.sh --effort` overrides it for one run).
- **Limits:** don't give a long task to an agent with little left (`crew-usage.sh`).
