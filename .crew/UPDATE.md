# Updating the crew

Follow this only when the user asks to update the crew ("update the crew", or yes to the update you reported). Run everything from the repo root.

1. Run `.crew/scripts/crew-version.sh check .`.
   - `crew: up to date <sha>`: tell the user; stop.
   - `crew: check unavailable (...)`: tell the user why; stop.
   - `crew: update available <short-sha>` (the version to apply, followed by `- <subject>` lines): show the user the subjects and ask whether to apply them. Stop unless they say yes (a yes given just before, to this same list, counts).
   - `crew: local edits <files>`: this copy was changed by hand. Tell the user which files, say step 4 will show each diff, and ask whether to go on.
2. The source is the one the check used: `$CREW_SOURCE` if set, else `~/src/agent-crew` if that checkout exists, else `dwfennell/agent-crew`.
3. Work in a temporary worktree. The user's checkout stays exactly as it is, on whatever branch, clean or not. `git status --porcelain -- .crew` lists uncommitted edits to `.crew/`: they aren't in the update and stay where they are, so just name them in your report (pulling the update later will ask about those files). If `git rev-parse --verify --quiet crew/update-<short-sha>` finds a branch, an earlier attempt left it behind, so stop, show the user `git log main..crew/update-<short-sha> --oneline` (use the default branch's name if it isn't `main`) and let them decide; never reset or reuse it. Otherwise create it once, with the version in its name: `tmp="$(mktemp -d)/crew" && git worktree add -b crew/update-<short-sha> "$tmp" <default branch>` (on GitHub, `git fetch origin` first and use `origin/<default branch>`).
4. Run `.crew/scripts/crew-version.sh install <source> "$tmp"`. It prints `crew: updated <short-sha>` and refreshes the AGENTS.md section (keeping its Tests line). If `git config crew.base` was unset it writes the default branch it finds (`crew.base: <branch>`); if `git config crew.base` still prints nothing, set it yourself: `git config crew.base <default branch>`.
   - If it prints `local edits: <files>` instead, nothing was changed. Rerun with `--force`, then for each listed file show the user `git -C "$tmp" diff -- .crew/<file>` (their edited copy against the new version) and ask keep or overwrite. Keep: `git -C "$tmp" checkout HEAD -- .crew/<file>`. Overwrite: leave it.
5. In `$tmp`, commit `.crew/`, `AGENTS.md`, `CLAUDE.md`, and `.gitignore` if it changed (`chore: update agent-crew to <short-sha>`), push, and open a PR whose body starts `**[crew lead]**` and lists the subjects and any files kept. The user merges. In local mode (no GitHub remote, or `git config crew.mode local`), commit only: no push, no PR; tell the user the branch. Either way, then `git worktree remove "$tmp"`.
6. Report: the PR (or the branch, in local mode), the new version, and any kept files. Never handle secrets.
