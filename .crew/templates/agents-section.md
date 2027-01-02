## Working with other agents (agent-crew)

Claude, Codex and Gemini (via the Antigravity CLI, `agy`) share this repo and coordinate through GitHub
issues and PRs, or through task files in local mode. Follow these rules.

**Mode.** Run `git config --get crew.mode`. If it prints `local`, or `origin` isn't on github.com, this repo uses local mode: tasks are `.agents/tasks/NNN-*.md` in the main checkout, `#N` means that task file, and you never use `gh`, push, or open issues or PRs. See "Local mode" at the end. The rules below are for GitHub mode.

To lead the crew (when the user says "lead the crew" or "check in"), read `.crew/LEAD.md`.

Tests: {{TEST_COMMAND}}

### Conventions

- **Where things go.** All work goes in this repo, on a branch, or on GitHub. Never write project files outside the repo.
- **The board.** Open issues labelled `task` are the work available. The issue is the brief; read the issue itself, never a pasted copy.
- **Claiming.** Check the issue isn't labelled `claimed`, add the label, and comment `Claimed by <agent> (<session|local|cloud>), branch <name>`: `session` when you build it in a conversation with the user, `local` for a headless run. To give it up, comment and remove the label.
- **Signing.** Start every comment, review and PR description you write with `**[<agent> · <role>]**`. Agent is `claude`, `codex` or `gemini`. Role is `author`, `reviewer` or `advisor`. Local agents all post as the user, so the signature is how people tell you apart.
- **Branches and PRs.** One branch per issue, named `<agent>/<issue>-<slug>`, for example `gemini/12-fix-export`; if you are already on a branch of the user's, stay on it. Open a PR that says `Closes #12`, and add the `review` label when it is ready.
- **Work asked of you directly.** One-line fixes need no task: work on a branch of your own, and don't touch work another agent has claimed. For multi-step work (or "take issue #N"): create the task if there is none (an issue labelled `task`, or a task file in local mode) with the brief template in `.crew/LEAD.md` (Hand this out), run `.crew/scripts/crew-run.sh <agent> work <n> --prepare` (it uses the checkout you are in, uncommitted changes and all), then post the claim `Claimed by <agent> (session), branch <printed branch>` right away and follow "You are the builder" in `.crew/LEAD.md`. If the user names another agent for it, see `.crew/LEAD.md` instead.
- **Shared checkouts.** You never need a clean tree or a new worktree, and never ask the user to commit or stash. Uncommitted changes that aren't yours stay exactly as they are: don't stash, reset, restore or clean them. Commit only the files you changed (`git add` new ones, then `git commit -- <files>`). If one of them also holds uncommitted edits that aren't yours, ask the user before you commit it.
- **Quick second opinion.** `.crew/scripts/crew-run.sh <other agent> review here --about "<what it's for>"` reviews this checkout's changes, committed or not, with no issue or PR. `wait <other agent> review here` prints where the review is saved.
- **Answers.** If a `**[crew lead]**` note after your question gives the user's answer, follow it.
- **Never merge.** The user merges, unless they say otherwise for a specific PR.
- **The user decides**: scope changes, anything that costs money or quota beyond the task, merging, and disagreements left after two review rounds. Stop and ask.

### Checkpoint 1: consult on the plan

For multi-step work. Quick fixes skip it. The user can say "consult on this" or "skip it".

1. Post your plan before you start, as a comment on the issue that starts with your signature and `Plan:` (a long plan may link to a file on your branch). Then stop until other agents have advised (as the builder in a session, start them and wait: see `.crew/LEAD.md`).
2. One or two other agents advise in comments. They advise; they don't rewrite the plan.
3. Answer each point (taken or not taken, and why) and decide.
4. Anything unresolved, and any change to scope or cost, goes to the user. Otherwise proceed.

### Checkpoint 2: review the work

1. When the PR is ready, a different agent from the author reviews it. The reviewer comments only and never pushes to the author's branch.
2. The author answers every point: `fixed in <sha>` or `disagree: <reason>`.
3. The reviewer does a second round on the answers and new changes only.
4. After two rounds, summarise what is still open for the user, who decides.

### Local mode

For local mode (see Mode), the same steps run on the task file `.agents/tasks/NNN-slug.md` in the main checkout (find it with `git rev-parse --git-common-dir`). Never use `gh`, never push, never open a PR.

- **Claim:** set the file's first line to `Status: claimed by <agent> (local), branch <name>` (`(session)` when you build it in a conversation).
- **Posts** (plan, advice, review points, answers, `needs user: <question>`): append a paragraph that starts `**[<agent> · <role>]** (<UTC time, like 2026-12-15T10:00:00Z>) `, then the text. A plan starts `Plan:` after that.
- **Ready for review:** commit on your branch, then append `**[<agent> · author]** (<UTC time>) Ready for review.`
- **Review:** the reviewer reads `git diff <default-branch>...<branch>` and the task file; its points are a post.
- **Answers:** `fixed in <sha>` or `disagree: <reason>`, as a post. Commit fixes on the branch.
- **Merging:** the user merges locally.
