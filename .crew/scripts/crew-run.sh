#!/bin/bash
# Usage: crew-run.sh <agent> <role> <number> [--dry-run] [--fallback] [--take]
#        crew-run.sh <agent> work <number> --prepare [--take] [--worktree]
#        crew-run.sh <agent> review here [--about "<text>"]
#        crew-run.sh wait <agent> <role> <number>
#        crew-run.sh stop <agent> <role> <number>
#   agent: claude | gemini | codex. "gemini" runs the Antigravity CLI (`agy`),
#   which uses Gemini models; the agent keeps the name gemini everywhere else.
#   role:  work (issue) | answer (PR) | advise (issue or PR) | review (PR)
# Run it from inside the target repo. Starts one agent headless in its own git
# worktree (next to the main checkout, in <repo-name>-crew/), with the
# permissions from the crew's conventions, detached under a supervisor, and
# returns at once. Prints, one line each:
#   worktree: <path> (created|reused|would create)
#   branch: <name>
#   command: <the exact command>
#   started: <agent> <role> <n>
#   progress: <file>
# No role needs a clean checkout: nothing here stashes, resets or commits.
# --here (work, answer, advise) runs the agent in the checkout this is called
# from instead of its own worktree, uncommitted changes included: work on the
# current branch (on the base or a detached HEAD it first switches to
# <agent>/<n>-<slug>, which takes uncommitted changes along); answer in
# whichever checkout holds the PR's branch; advise reads the files as they are.
# "review here" reviews this checkout's changes against the base, committed or
# not, new files included, with no issue or PR; the text is not posted, only
# saved ("result: review ready", then "output: <file>" from wait). Files named
# like secrets (.env*, *.pem, *.key) are left out of the diff.
# A line "shared: ..." names other crew runs writing in the same checkout.
# --dry-run prints the first three lines and creates nothing: a missing
# worktree shows as "(would create)", and no lock, prompt or input file is
# written.
# Run files live in <git-common-dir>/crew/, keyed by a slot: author-<n> (work,
# and answer on the PR that closes #n), review-<pr>, advise-<n>-<agent>. One
# run per slot: a start while another run holds it prints
# "running: <agent> <role> <n> since <time>".
# The supervisor beats <slot>.lock/beat, enforces the time limit, and writes
# one line to <slot>.result when the agent ends. A review or advice run's
# signed text is posted by the supervisor (GitHub: a PR review comment or an
# issue comment; local mode: appended to the task file); --fallback adds the
# fallback line second.
# A work or answer run's result comes from the board item before the run
# (<slot>.before.json) and after it, by counts and states only, first match:
# "result: pr #<m> opened" (a PR that closes the task appeared), "result: needs
# user" (needs_user_posts grew), "result: plan posted" (consult became
# plan_waiting), "result: answered" (answer run) or "result: posted" (work run)
# when author posts other than claim comments grew, then the exit mapping
# ("timed out: ...", "unavailable: ...", "failed: ..."), else "result: nothing
# new". When the board cannot be read, the exit mapping, else "result: ended
# (board unavailable)". The prompt and CREW_PROGRESS name the progress file:
# for work and answer runs .crew-progress in the run's worktree (untracked,
# in info/exclude), which the supervisor copies to <slot>.progress.
# `wait` polls up to CREW_RUN_WAIT (540 s), returning early ("still running")
# after CREW_RUN_UPDATE (90 s) or when the agent appends a progress line; else
# the result line (plus "output: <file>" for review/advise), "died: ...", or
# "not started: <slot>". `stop` ends the run and records "result: stopped";
# with nothing running it prints "not started: <slot> (attempts reset)". Either
# way the slot's attempts go back to 0, which clears "stuck".
# Other outcomes, exit 0: "unavailable: <agent> (<prog> not found on PATH; a
# sandbox may hide it|not logged in|quota)",
# "claimed: <other-agent>", "busy: <path> holds <branch>", "capped: 2 rounds",
# "stuck: <agent> <role> <n> (<last result>, twice)". Without a GitHub remote
# the task file .agents/tasks/NNN-*.md stands in for the issue and the PR, and
# the branch is the local */<n>-*.
# Enforced here, not only in the prompts (all exit 0, nothing started):
#   "same family: <agent> is the author of #<n>": review or advice by the
#   author's family (the PR branch's <agent>/ prefix, else the task's claim),
#   unless --fallback.
#   "session: <agent> is building #<n> in a session": a work or answer run on
#   a task claimed "(session)", unless --take. Review and advice are allowed.
#   "claimed: unknown" / "claimed: <agent>": a work run on a task claimed
#   without a readable claim, or by another agent, unless --take. --take never
#   overrides "same family:" or a live run ("running:").
# --prepare (work only): the building session's workspace: this checkout, as
# with --here, or with --worktree the branch <agent>/<n>-<slug> from the base
# in <repo>-crew/<agent>-<n>. Prints "worktree: <path>" and "branch: <name>"
# (then "uncommitted:", "shared:" and "note:" lines if any), starts nothing. The
# session's own claim is no obstacle; another agent's session claim is, unless
# --take.
# Base: `git config crew.base`, else origin's default branch, else main, else
# master; new branches start from it and local reviews diff against it. The
# main checkout's HEAD is never used, and nothing is checked out there.
# Agents run in the user's normal environment; the crew coordinates, it does
# not restrict them. A GitHub-mode work or answer run during which a PR for
# the task was merged ends "result: merged during <agent>'s run (the user merges)".
# A base that moved during any run with no PR to explain it (a direct push, a
# force-push; in local mode any commit) adds a second line, "note: ...".
# Models: `git config crew.model.<agent> <model>` pins one (claude --model,
# codex -m, agy --model; agy defaults to gemini-4-neon-<level>). Effort:
# --effort light|standard|deep, else the brief's "Effort:" line, else
# standard; it maps to low|medium|high (claude --effort, codex
# model_reasoning_effort, the agy Neon model). Claude runs without the user's
# MCP servers. A Gemini limit used up (crew-usage.sh check gemini) prints
# "unavailable: gemini (limit reached, ...)".
# Exit 2 for bad arguments, 1 for real failures.
# Time limits: CREW_RUN_TIMEOUT_WORK (default 3600s), CREW_RUN_TIMEOUT_READ (900s).
# The limit counts the time the supervisor is awake: a pause between two of
# its polls longer than CREW_RUN_GAP (30s), a machine asleep, is not counted.
# Poll interval: CREW_RUN_POLL (2s). Test knobs: CREW_RUN_RECHECK (10s, the
# re-check before "died"), CREW_RUN_GRACE (10s, between TERM and KILL).

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
. "$HERE/crew-lib.sh"

usage() {
  echo "usage: crew-run.sh [wait|stop] claude|gemini|codex work|answer|advise|review <number> [--dry-run] [--fallback] [--take] [--prepare [--worktree]] [--here] [--effort light|standard|deep]" >&2
  echo "       crew-run.sh [wait|stop] claude|gemini|codex review here [--about <text>] [--dry-run] [--effort light|standard|deep]" >&2
  exit 2
}

die() {
  echo "crew-run: $*" >&2
  exit 1
}

poll="${CREW_RUN_POLL:-2}"
grace="${CREW_RUN_GRACE:-10}"
gap="${CREW_RUN_GAP:-30}"
recheck="${CREW_RUN_RECHECK:-10}"

# --- run-file helpers (start, supervisor, wait, stop) ---------------------------

# write_line <file> <line>: replace the file's content atomically
write_line() {
  printf '%s\n' "$2" > "$1.tmp.$$" && mv -f "$1.tmp.$$" "$1"
}

# record_result <slot_base> <line>: write <slot>.result and update
# <slot>.attempts: consecutive died, timed out, failed, nothing new and no
# signed text results count up; any other result resets it to 0.
record_result() {
  local n
  write_line "$1.result" "$2"
  case "$2" in
    died:*|"timed out:"*|failed:*|"result: nothing new"|"result: no signed text")
      n="$(cat "$1.attempts" 2>/dev/null)"
      case "$n" in ''|*[!0-9]*) n=0 ;; esac
      n=$((n + 1)) ;;
    *) n=0 ;;
  esac
  write_line "$1.attempts" "$n"
}

# lock_info <lockdir>: sets h_agent h_role h_number h_started from the lock
lock_info() {
  h_agent="$(cat "$1/agent" 2>/dev/null)"
  h_role="$(cat "$1/role" 2>/dev/null)"
  h_number="$(cat "$1/number" 2>/dev/null)"
  h_started="$(cat "$1/started" 2>/dev/null)"
}

# signal_run <lockdir> <signal>: send the signal to the run's process groups,
# or, before the supervisor has recorded its pid, to the crew-run starting it
signal_run() {
  local f v
  for f in pgid agent_pgid; do
    v="$(cat "$1/$f" 2>/dev/null)"
    case "$v" in ''|*[!0-9]*) ;; *) kill -s "$2" -- "-$v" 2>/dev/null ;; esac
  done
  [ -e "$1/pid" ] && return 0
  v="$(cat "$1/starter" 2>/dev/null)"
  case "$v" in ''|*[!0-9]*) ;; *) kill -s "$2" "$v" 2>/dev/null ;; esac
}

# end_run <lockdir>: TERM the run, give it CREW_RUN_GRACE seconds, then KILL
end_run() {
  local waited=0
  signal_run "$1" TERM
  while crew_alive "$1" && [ "$waited" -lt $((grace * 5)) ]; do
    sleep 0.2
    waited=$((waited + 1))
  done
  signal_run "$1" KILL
}

# release_held <lockdir>: remove the lock, unless a newer run took it since
release_held() {
  local pid
  pid="$(cat "$1/pid" 2>/dev/null)"
  if [ -n "$pid" ]; then
    crew_lock_release "$1" pid "$pid"
  else
    crew_lock_release "$1" starter "$(cat "$1/starter" 2>/dev/null)"
  fi
}

# mark_died <lockdir> <slot_base>: the run's heartbeat is stale and none of its
# processes is alive: end what may be left, record "died", drop the lock.
mark_died() {
  lock_info "$1"
  signal_run "$1" TERM
  signal_run "$1" KILL
  died_line="died: ${h_agent:-unknown} ${h_role:-unknown} ${h_number:-?}"
  record_result "$2" "$died_line"
  release_held "$1"
}

# ITEM_JQ: from the board, the item a run is about (a review or answer run's
# PR, else the task; the other kind when that one is missing) plus linked_prs,
# the open PRs that close the task, and found (the item is on the board).
# Args: $n (the run's number), $t (the task's number), $role.
ITEM_JQ='([.tasks[] | select(.number == $n)][0]) as $tk | ([.prs[] | select(.number == $n)][0]) as $p
  | (if $role == "review" or $role == "answer" then ($p // $tk) else ($tk // $p) end) as $x
  | ($x // {}) + {found: ($x != null), linked_prs: [.prs[] | select(.closes | index($t) != null) | .number]}'

# DIRECT_JQ: input the item's posts ({body, createdAt, i}); the counts and
# consult state the outcome needs, by the same rules as crew-board's counts
# (consult simplified: a Plan: post with no advice after the first one).
DIRECT_JQ='
def is_plan: plan_line | test("^plan:"; "i");
def is_claim_post: sig.role == "author" and (plan_line | test("^claimed by\\b"; "i"));
def nu_line:
  [(.body // "") | split("\n")[]
   | capture("^\\s*(\\*\\*\\[[^\\]]*\\]\\*\\* )?(\\([^)]*\\) )?needs user:\\s*(?<q>.*)$"; "i") | .q]
  | first;
sort_by(.i) as $s
| [$s[] | select(sig.role == "author" and is_plan)] as $plans
| {author_posts: ([$s[] | select(sig.role == "author")] | length),
   claim_posts: ([$s[] | select(sig != null and is_claim_post)] | length),
   needs_user_posts: ([$s[] | select(sig != null and sig.agent != "lead" and nu_line != null)] | length),
   consult: (if ($plans | length) == 0 then null
             elif any($s[]; sig.role == "advisor" and .i > $plans[0].i) then null
             else "plan_waiting" end)}'

# direct_item <repo_dir> <number> <role> <github> <task_file>: the counts of
# an item that is not on the board, read from the item itself (gh issue view,
# gh pr view for an answer run, or the task file); fails when it cannot be read.
direct_item() {
  local raw
  if [ "$4" = 1 ]; then
    if [ "$3" = answer ] || [ "$3" = review ]; then
      raw="$(cd "$1" && gh pr view "$2" --json comments,reviews 2>/dev/null)" || return 1
      printf '%s' "$raw" | jq -c "$CREW_JQ_DEFS"'
        if type == "object" then pr_posts | sort_by(.createdAt) | to_entries | map(.value + {i: .key})
        else error("no item") end' 2>/dev/null
    else
      raw="$(cd "$1" && gh issue view "$2" --json comments 2>/dev/null)" || return 1
      printf '%s' "$raw" | jq -c '
        if type == "object" then (.comments // []) | sort_by(.createdAt) | to_entries | map(.value + {i: .key})
        else error("no item") end' 2>/dev/null
    fi
  else
    [ -f "$5" ] || return 1
    jq -Rsc "$CREW_JQ_DEFS task_file_posts" "$5" 2>/dev/null
  fi | jq -c "$CREW_JQ_DEFS$DIRECT_JQ" 2>/dev/null
}

# board_item <repo_dir> <number> <task_number> <role> <github> <task_file>:
# the run's board item (ITEM_JQ) as one JSON line. An item missing from the
# board is read directly (direct_item). Prints nothing when the board, or a
# missing item, cannot be read.
board_item() {
  local board item direct
  board="$("$HERE/crew-board.sh" "$1" 2>/dev/null)" || return 1
  item="$(printf '%s' "$board" | jq -c --argjson n "$2" --argjson t "$3" --arg role "$4" "$ITEM_JQ" 2>/dev/null)" || return 1
  if [ "$(printf '%s' "$item" | jq -r '.found' 2>/dev/null)" != true ]; then
    direct="$(set -o pipefail; direct_item "$1" "$2" "$4" "$5" "$6")" || return 1
    [ -n "$direct" ] || return 1
    item="$(printf '%s' "$item" | jq -c --argjson d "$direct" '. + $d')" || return 1
  fi
  printf '%s\n' "$item"
}

# OUTCOME_JQ: input the board item after a work or answer run, $b the one
# before it; prints the outcome line of rules 1-5, or nothing.
OUTCOME_JQ='
def mine: (.author_posts // 0) - (.claim_posts // 0);
((.linked_prs // []) - ($b.linked_prs // [])) as $new
| if ($new | length) > 0 then "result: pr #\($new | min) opened"
  elif (.needs_user_posts // 0) > ($b.needs_user_posts // 0) then "result: needs user"
  elif .consult == "plan_waiting" and $b.consult != "plan_waiting" then "result: plan posted"
  elif mine > ($b | mine) then (if $role == "answer" then "result: answered" else "result: posted" end)
  else empty end'

# clean_text: control characters removed, at most 200 characters
clean_text() {
  LC_ALL=C tr -d '\000-\011\013-\037\177' | cut -c1-200
}

# --- supervisor ------------------------------------------------------------------

# sync_progress: (supervisor) copy the progress file the agent writes in its
# worktree (s_agent_progress) to <slot>.progress, which wait and the board read
sync_progress() {
  [ -n "$s_agent_progress" ] && [ "$s_agent_progress" != "$s_progress" ] || return 0
  [ -f "$s_agent_progress" ] || return 0
  cmp -s "$s_agent_progress" "$s_progress" && return 0
  cp "$s_agent_progress" "$s_progress.tmp.$$" 2>/dev/null && mv -f "$s_progress.tmp.$$" "$s_progress"
}

# supervise <slot>: runs detached in its own process group. Reads what start
# wrote to <slot>.lock/cmd and env, runs the agent (in a process group of its
# own), beats, enforces the limit, then records the result and drops the lock.
supervise() {
  local slot="$1" common lock entry k w rc apid t0 last now timed_out=0 kill_at="" line text auth quota denied=0
  common="$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)" || exit 1
  lock="$common/crew/$slot.lock"
  [ -f "$lock/env" ] && [ -f "$lock/cmd" ] || exit 1
  while IFS= read -r -d '' entry; do
    k="${entry%%=*}"
    case "$k" in s_[a-z_]*) printf -v "$k" '%s' "${entry#*=}" ;; esac
  done < "$lock/env"
  local cmd=()
  while IFS= read -r -d '' w; do cmd+=("$w"); done < "$lock/cmd"
  echo "$$" > "$lock/pid"
  echo "$$" > "$lock/pgid"
  touch "$lock/beat"
  # From here the lock is ours: start's pid is never trusted or signalled again,
  # and start's EXIT trap (which checks starter) can no longer release it.
  rm -f "$lock/starter"
  # the slot's agent and role, kept after the lock is gone (the board reads them)
  write_line "$s_base.agent" "$s_agent"
  write_line "$s_base.role" "$s_role"
  cd "$s_home" || exit 1

  export CREW_PROGRESS="${s_agent_progress:-$s_progress}"
  set -m
  if [ "$s_split" = 1 ]; then
    ( cd "$s_wt" && exec "${cmd[@]}" ) < "$s_stdin" > "$s_md" 2> "$s_log" &
  else
    ( cd "$s_wt" && exec "${cmd[@]}" ) < "$s_stdin" > "$s_log" 2>&1 &
  fi
  apid=$!
  set +m
  echo "$apid" > "$lock/agent_pgid"
  t0=$SECONDS
  last=$SECONDS
  while kill -s 0 "$apid" 2>/dev/null; do
    touch "$lock/beat" 2>/dev/null
    sync_progress
    # a long pause between polls is sleep, not run time: move the start on
    now=$SECONDS
    [ $((now - last)) -gt "$gap" ] && t0=$((t0 + now - last))
    last=$now
    if [ "$timed_out" -eq 0 ] && [ $((SECONDS - t0)) -ge "$s_limit" ]; then
      timed_out=1
      kill -s TERM -- "-$apid" 2>/dev/null
      kill_at=$((SECONDS + grace))
    elif [ -n "$kill_at" ] && [ "$SECONDS" -ge "$kill_at" ]; then
      kill -s KILL -- "-$apid" 2>/dev/null
      kill_at=""
    fi
    sleep "$poll"
  done
  wait "$apid"
  rc=$?
  # whatever the agent left running in its group goes with it
  kill -s TERM -- "-$apid" 2>/dev/null
  touch "$lock/beat" 2>/dev/null
  sync_progress

  line=""
  text="$(tail -n 40 "$s_log" 2>/dev/null; [ "$s_split" = 1 ] && tail -n 40 "$s_md" 2>/dev/null)"
  # a tool the agent could not use (agy exits 0 when it auto-denies one)
  printf '%s\n' "$text" | grep -Eiq 'auto-denied|permission denied|operation not permitted' && denied=1
  if [ "$timed_out" -eq 1 ]; then
    line="timed out: $s_agent $s_role $s_number after ${s_limit}s"
  elif [ "$rc" -ne 0 ] || [ "$denied" -eq 1 ]; then
    case "$s_agent" in
      claude) auth='Failed to authenticate'; quota='usage limit|limit reached' ;;
      codex) auth='Not logged in'; quota='usage limit|rate limit|quota' ;;
      gemini) auth='Authentication required'; quota='RESOURCE_EXHAUSTED|exceeded your current quota|exhausted your|quota' ;;
    esac
    if printf '%s\n' "$text" | grep -Eiq "$auth"; then
      line="unavailable: $s_agent (not logged in)"
    elif printf '%s\n' "$text" | grep -Eiq "$quota"; then
      line="unavailable: $s_agent (quota)"
    elif [ "$denied" -eq 1 ]; then
      line="failed: $s_agent $s_role $s_number (permission denied), see $s_log"
    else
      line="failed: $s_agent $s_role $s_number (exit $rc), see $s_log"
    fi
  fi
  if [ "$s_role" = work ] || [ "$s_role" = answer ]; then
    line="$(author_outcome "$line")"
  elif [ -z "$line" ] || { [ "$rc" -eq 0 ] && [ "$denied" -eq 1 ]; }; then
    # signed text is posted even when the log names a denial
    text="$(post_output)"
    [ "$text" = "result: no signed text" ] && [ -n "$line" ] || line="$text"
  fi
  record_result "$s_base" "$line"
  # a second line: the base moved during the run (the board warns about it)
  line="$(base_moved_note)"
  [ -n "$line" ] && printf '%s\n' "$line" >> "$s_base.result"
  case "$s_agent_progress" in */.crew-progress-*) rm -f "$s_agent_progress" ;; esac
  crew_lock_release "$lock" pid "$$"
}

# merged_during_run: (supervisor, GitHub mode) the number of a PR for the
# task that was merged after the run started (s_started): the task's open PRs
# before the run, the answered PR, and the run branch's merged PRs. Read with
# gh; prints nothing when none was, or gh cannot tell.
merged_during_run() {
  local before m
  before="$(cat "$s_base.before.json" 2>/dev/null)"
  {
    printf '%s' "$before" | jq -r '(.linked_prs // [])[]' 2>/dev/null
    [ "$s_role" = answer ] && echo "$s_number"
    [ -n "$s_branch" ] && gh pr list --head "$s_branch" --state merged --json number,mergedAt 2>/dev/null \
      | jq -r --arg t "$s_started" '.[]? | select((.mergedAt // "") >= $t) | .number' 2>/dev/null
  } | sort -un | while read -r m; do
    case "$m" in ''|*[!0-9]*) continue ;; esac
    gh pr view "$m" --json state,mergedAt 2>/dev/null \
      | jq -e --arg t "$s_started" 'type == "object" and .state == "MERGED" and (.mergedAt // "") >= $t' >/dev/null 2>&1 \
      && { echo "$m"; break; }
  done
}

# base_tip <github> <ref>: the base's commit now, from origin on GitHub
# (<ref> is the branch name), else the local ref; prints nothing when unknown.
base_tip() {
  if [ "$1" = 1 ]; then
    git ls-remote origin "refs/heads/$2" 2>/dev/null | awk 'NR == 1 { print $1 }'
  else
    git rev-parse --verify -q "$2^{commit}" 2>/dev/null
  fi
}

# base_moved_note: (supervisor) a "note:" line when the base moved during the
# run in a way no PR explains: a force-push, or on GitHub first-parent commits
# that no PR contains (a direct push); in local mode any new commit (the user
# merges locally, so they check it). Nothing when it did not move, or the
# move cannot be read. It cannot tell who moved it: every login is the user's.
base_moved_note() {
  local now name c direct="" n=0 shown=0 more=0 cnt
  [ -n "$s_base_ref" ] && [ -n "$s_base_tip" ] || return 0
  now="$(base_tip "$s_github" "$s_base_ref")"
  [ -n "$now" ] && [ "$now" != "$s_base_tip" ] || return 0
  name="${s_base_ref#refs/heads/}"
  name="${name#refs/remotes/}"
  if [ "$s_github" = 1 ]; then
    git fetch -q origin "+refs/heads/$s_base_ref:refs/remotes/origin/$s_base_ref" 2>/dev/null || return 0
  fi
  git cat-file -e "$now^{commit}" 2>/dev/null || return 0
  if ! git merge-base --is-ancestor "$s_base_tip" "$now" 2>/dev/null; then
    echo "note: $name was force-pushed during $s_agent's run (${s_base_tip:0:7} is no longer on it)"
    return 0
  fi
  for c in $(git rev-list --first-parent --reverse "$s_base_tip..$now" 2>/dev/null); do
    n=$((n + 1))
    if [ "$s_github" = 1 ]; then
      [ "$n" -le 20 ] || { more=1; break; }
      cnt="$(gh api "repos/{owner}/{repo}/commits/$c/pulls" 2>/dev/null | jq -r 'if type == "array" then length else empty end' 2>/dev/null)"
      [ -n "$cnt" ] || return 0
      [ "$cnt" -eq 0 ] || continue
    fi
    if [ "$shown" -lt 3 ]; then
      direct="$direct${direct:+, }$(git log -1 --format='%h %s' "$c" 2>/dev/null | cut -c1-72)"
      shown=$((shown + 1))
    else
      more=1
    fi
  done
  [ -n "$direct" ] || return 0
  [ "$more" -eq 1 ] && direct="$direct, ..."
  if [ "$s_github" = 1 ]; then
    echo "note: $name got commits with no PR during $s_agent's run: $direct"
  else
    echo "note: $name moved during $s_agent's run: $direct (check they are yours)"
  fi
}

# author_outcome <exit_line>: (supervisor) the result of a work or answer run:
# the board item now against <slot>.before.json (OUTCOME_JQ), else the exit
# line, else "result: nothing new". Without a board on either side it does not
# guess: the exit line, else "result: ended (board unavailable)".
author_outcome() {
  local before after out
  # A merge by the author is reported first; nothing is blocked (the user merges).
  if [ "$s_github" = 1 ] && [ -n "$(merged_during_run)" ]; then
    echo "result: merged during $s_agent's run (the user merges)"
    return 0
  fi
  before="$(cat "$s_base.before.json" 2>/dev/null)"
  after="$(board_item "$s_home" "$s_number" "$s_task" "$s_role" "$s_github" "$s_task_file")"
  if [ -n "$after" ] && printf '%s' "$before" | jq -e 'has("linked_prs")' >/dev/null 2>&1 \
     && out="$(printf '%s' "$after" | jq -r --argjson b "$before" --arg role "$s_role" "$OUTCOME_JQ" 2>/dev/null)"; then
    if [ -n "$out" ]; then echo "$out"
    elif [ -n "$1" ]; then echo "$1"
    else echo "result: nothing new"; fi
  elif [ -n "$1" ]; then
    echo "$1"
  else
    echo "result: ended (board unavailable)"
  fi
}

# post_output: (supervisor) keep the agent's output from its first line that
# starts with the signature, add the fallback line second if asked, save it
# back to the .md file and post it. Prints the result line.
post_output() {
  local kind tmp first rest when rc
  kind=review
  [ "$s_role" = advise ] && kind=advice
  tmp="$s_md.tmp.$$"
  # the first line that starts with the signature (any case, after leading
  # blanks) begins the text; the signature is written back in its own form
  LC_ALL=C awk -v s="$s_signature" '
    f { print; next }
    { l = $0; sub(/^[ \t]+/, "", l)
      if (tolower(substr(l, 1, length(s))) == tolower(s)) { f = 1; print s substr(l, length(s) + 1) } }' \
    "$s_md" 2>/dev/null > "$tmp"
  if [ ! -s "$tmp" ]; then
    rm -f "$tmp"
    echo "result: no signed text"
    return 0
  fi
  if [ "$s_fallback" = 1 ]; then
    {
      head -n 1 "$tmp"
      echo "Fallback $kind: a fresh $s_agent session, same family as the author, because no other family was available."
      tail -n +2 "$tmp"
    } > "$tmp.2" && mv -f "$tmp.2" "$tmp"
  fi
  mv -f "$tmp" "$s_md"
  # "review here": there is nowhere to post; wait names the file
  if [ "$s_number" = here ]; then echo "result: review ready"; return 0; fi
  if [ "$s_github" = 1 ]; then
    if [ "$s_role" = review ]; then
      gh pr review "$s_number" --comment --body-file "$s_md" >> "$s_log" 2>&1
    else
      gh issue comment "$s_number" --body-file "$s_md" >> "$s_log" 2>&1
    fi
    rc=$?
  else
    # local mode: a paragraph appended to the task file, "(<UTC time>)" after
    # the signature on its first line
    when="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    first="$(head -n 1 "$s_md")"
    rest="${first#"$s_signature"}"
    {
      [ -n "$(tail -c 1 "$s_task_file")" ] && echo
      echo
      printf '%s (%s)%s\n' "$s_signature" "$when" "$rest"
      tail -n +2 "$s_md"
    } >> "$s_task_file"
    rc=$?
  fi
  if [ "$rc" -ne 0 ]; then
    echo "failed: $s_agent $s_role $s_number (exit $rc), see $s_log"
  else
    echo "result: $kind posted"
  fi
}

# --- wait and stop -------------------------------------------------------------------
# These use the globals set below: agent role number slot base_file lock.

# print_progress: the progress lines not shown yet (complete lines only), as
# "progress: <line>"; remembers how many were shown in <slot>.seen. Exit 0
# when it printed any.
print_progress() {
  local seen total
  [ -f "$base_file.progress" ] || return 1
  seen="$(cat "$base_file.seen" 2>/dev/null)"
  case "$seen" in ''|*[!0-9]*) seen=0 ;; esac
  total="$(wc -l < "$base_file.progress" | tr -d ' ')"
  [ "$total" -gt "$seen" ] || return 1
  awk -v a="$seen" -v b="$total" 'NR > a && NR <= b' "$base_file.progress" | clean_text \
    | awk 'NF { print "progress: " $0 }'
  write_line "$base_file.seen" "$total"
}

# print_activity: the last non-empty log line, else the time running
print_activity() {
  local last epoch m
  last="$(awk 'NF { l = $0 } END { print l }' "$base_file.log" 2>/dev/null | clean_text)"
  if [ -n "$last" ]; then
    echo "activity: $last"
  else
    epoch="$(cat "$lock/epoch" 2>/dev/null)"
    case "$epoch" in ''|*[!0-9]*) epoch="$(date +%s)" ;; esac
    m=$(( ($(date +%s) - epoch) / 60 ))
    echo "activity: running ${m}m, no output yet"
  fi
}

# print_finished: the slot's result line (and output file), or "not started"
print_finished() {
  print_progress
  if [ -f "$base_file.result" ]; then
    cat "$base_file.result"
    case "$role" in
      review|advise) [ -f "$base_file.md" ] && echo "output: $base_file.md" ;;
    esac
  else
    echo "not started: $slot"
  fi
}

wait_run() {
  local t0=$SECONDS limit="${CREW_RUN_WAIT:-540}" update="${CREW_RUN_UPDATE:-90}" e
  while :; do
    if [ ! -d "$lock" ]; then
      print_finished
      return 0
    fi
    if crew_lock_live "$lock"; then
      if print_progress; then
        echo "still running"
        return 0
      fi
      e=$((SECONDS - t0))
      if [ "$e" -ge "$update" ] || [ "$e" -ge "$limit" ]; then
        print_activity
        echo "still running"
        return 0
      fi
      sleep "$poll"
      continue
    fi
    # stale heartbeat, no process confirmed alive: look again before calling it dead
    sleep "$recheck"
    [ -d "$lock" ] || continue
    crew_lock_live "$lock" && continue
    mark_died "$lock" "$base_file"
    print_progress
    echo "$died_line"
    return 0
  done
}

stop_run() {
  if [ ! -d "$lock" ]; then
    # nothing running: stop still clears a stuck slot
    rm -f "$base_file.attempts"
    echo "not started: $slot (attempts reset)"
    return 0
  fi
  lock_info "$lock"
  end_run "$lock"
  record_result "$base_file" "result: stopped"
  release_held "$lock"
  echo "stopped: ${h_agent:-$agent} ${h_role:-$role} ${h_number:-$number}"
}

if [ "$1" = --supervise ]; then
  [ -n "$2" ] || usage
  supervise "$2"
  exit 0
fi

# --- arguments ---------------------------------------------------------------------

action=start
case "$1" in
  wait|stop) action="$1"; shift ;;
esac
dry_run=0
fallback=0
take=0
prepare=0
here=0
worktree=0
about=""
want_about=0
effort=""
want_effort=0
args=()
for a in "$@"; do
  if [ "$want_effort" = 1 ]; then
    case "$a" in light|standard|deep) effort="$a" ;; *) usage ;; esac
    want_effort=0
    continue
  fi
  if [ "$want_about" = 1 ]; then about="$a"; want_about=0; continue; fi
  case "$a" in
    --effort) [ "$action" = start ] || usage; want_effort=1 ;;
    --dry-run) [ "$action" = start ] || usage; dry_run=1 ;;
    --fallback) [ "$action" = start ] || usage; fallback=1 ;;
    --take) [ "$action" = start ] || usage; take=1 ;;
    --prepare) [ "$action" = start ] || usage; prepare=1 ;;
    --here) [ "$action" = start ] || usage; here=1 ;;
    --worktree) [ "$action" = start ] || usage; worktree=1 ;;
    --about) [ "$action" = start ] || usage; want_about=1 ;;
    *) args+=("$a") ;;
  esac
done
[ "$want_effort" = 0 ] && [ "$want_about" = 0 ] || usage
[ "${#args[@]}" -eq 3 ] || usage
agent="${args[0]}"
role="${args[1]}"
number="${args[2]}"
case "$agent" in claude|gemini|codex) ;; *) usage ;; esac
case "$role" in work|answer|advise|review) ;; *) usage ;; esac
case "$number" in
  here) [ "$role" = review ] && [ "$here" -eq 0 ] && [ "$fallback" -eq 0 ] && [ "$take" -eq 0 ] || usage ;;
  ''|*[!0-9]*) usage ;;
  *) [ -z "$about" ] || usage
     # a numbered review reads the PR's head, never this checkout
     [ "$role" != review ] || [ "$here" -eq 0 ] || usage ;;
esac
if [ "$prepare" -eq 1 ]; then
  [ "$role" = work ] && [ "$dry_run" -eq 0 ] || usage
  # the session builds in this checkout unless it asks for its own worktree
  [ "$worktree" -eq 1 ] || here=1
fi
[ "$worktree" -eq 0 ] || { [ "$prepare" -eq 1 ] && [ "$here" -eq 0 ]; } || usage

# prog: the program that runs the agent
prog="$agent"
[ "$agent" = gemini ] && prog=agy

if [ "$action" = start ] && [ "$prepare" -eq 0 ] && ! command -v "$prog" >/dev/null 2>&1; then
  echo "unavailable: $agent ($prog not found on PATH; a sandbox may hide it)"
  exit 0
fi

repo_dir="$(git rev-parse --show-toplevel 2>/dev/null)" || die "not inside a git repo"
home="$(crew_home "$repo_dir")" || die "cannot find the main checkout"
common="$(git -C "$repo_dir" rev-parse --path-format=absolute --git-common-dir)" || die "cannot find the git dir"
wt_parent="$(dirname "$home")/$(basename "$home")-crew"
out_dir="$common/crew"

github=0
crew_uses_github "$repo_dir" && github=1

# answer_task <pr>: the task a PR closes (the board's link, else the head
# branch <agent>/<n>-...), else the PR number itself. In local mode the
# number already is the task's.
answer_task() {
  local n="" head
  if [ "$github" -eq 1 ]; then
    n="$("$HERE/crew-board.sh" "$repo_dir" 2>/dev/null \
      | jq -r --argjson m "$1" '[.prs[] | select(.number == $m)][0].closes[0] // empty' 2>/dev/null)"
    if [ -z "$n" ]; then
      head="$(gh pr view "$1" --json headRefName 2>/dev/null | jq -r '.headRefName // empty' 2>/dev/null)"
      case "$head" in */*-*) n="${head#*/}"; n="${n%%-*}" ;; esac
    fi
  fi
  case "$n" in ''|*[!0-9]*) n="$1" ;; esac
  echo "$n"
}

task_number="$number"
[ "$role" = answer ] && task_number="$(answer_task "$number")"
slot="$(crew_slot "$role" "$task_number" "$agent")"
[ "$number" = here ] && slot="review-here-$agent"
base_file="$out_dir/$slot"
lock="$base_file.lock"

case "$action" in
  wait) wait_run; exit 0 ;;
  stop) stop_run; exit 0 ;;
esac

# --- the slot's lock -------------------------------------------------------------
# Taken before anything is prepared; released on every exit until the
# supervisor has it.

lock_mine=0
release_start_lock() {
  [ "$lock_mine" -eq 1 ] && crew_lock_release "$lock" starter "$$"
  return 0
}

# report_holder: "running: ..." for the run that holds the lock
report_holder() {
  local i=0
  while [ -d "$lock" ] && [ ! -s "$lock/started" ] && [ "$i" -lt 20 ]; do
    sleep 0.1
    i=$((i + 1))
  done
  lock_info "$lock"
  echo "running: ${h_agent:-unknown} ${h_role:-unknown} ${h_number:-?} since ${h_started:-unknown}"
}

if [ "$prepare" -eq 1 ]; then
  # --prepare takes no lock and starts nothing, but never works beside a live run
  if crew_lock_live "$lock"; then report_holder; exit 0; fi
elif [ "$dry_run" -eq 0 ]; then
  mkdir -p "$out_dir" || die "cannot create $out_dir"
  crew_lock_take "$lock"
  case $? in
    0|3) ;;
    *) report_holder; exit 0 ;;
  esac
  lock_mine=1
  trap release_start_lock EXIT
  echo "$$" > "$lock/starter"
  echo "$agent" > "$lock/agent"
  echo "$role" > "$lock/role"
  echo "$number" > "$lock/number"
  date +%s > "$lock/epoch"
  date -u +%Y-%m-%dT%H:%M:%SZ > "$lock/started"
  if [ -n "$CREW_LOCK_STALE" ]; then
    # a run that died with nobody waiting on it still counts as an attempt
    mark_died "$CREW_LOCK_STALE" "$base_file"
    rm -rf "$CREW_LOCK_STALE"
  fi
  attempts="$(cat "$base_file.attempts" 2>/dev/null)"
  case "$attempts" in ''|*[!0-9]*) attempts=0 ;; esac
  if [ "$attempts" -ge 2 ]; then
    last="$(cat "$base_file.result" 2>/dev/null)"
    case "$last" in
      "result: "*) last="${last#result: }" ;;
      *:*) last="${last%%:*}" ;;
      '') last=unknown ;;
    esac
    echo "stuck: $agent $role $number ($last, twice); crew-run.sh stop $agent $role $number resets it"
    exit 0
  fi
fi

# git_quiet <args>: run git in the repo, showing its output only on failure.
git_quiet() {
  local out
  out="$(git -C "$repo_dir" "$@" 2>&1)" || { printf '%s\n' "$out" >&2; return 1; }
}

# slugify <title>: lowercase, runs of non-alphanumerics -> "-", max 40 chars.
slugify() {
  printf '%s' "$1" | LC_ALL=C tr 'A-Z' 'a-z' | LC_ALL=C tr -c 'a-z0-9' '-' | tr -s '-' \
    | sed 's/^-//' | cut -c1-40 | sed 's/-$//'
}

# The Tests: line of the AGENTS.md section in the main checkout, without the
# backticks; "none recorded" when there is none.
read_test_command() {
  local f="$home/AGENTS.md" line=""
  if [ -f "$f" ]; then
    line="$(awk '$0=="<!-- agent-crew:start -->"{p=1; next} $0=="<!-- agent-crew:end -->"{p=0}
                 p && /^Tests: /{print; exit}' "$f")"
  fi
  line="${line#Tests: }"
  case "$line" in '`'*'`') line="${line#\`}"; line="${line%\`}" ;; esac
  [ -n "$line" ] || line="none recorded"
  printf '%s\n' "$line"
}

# is_our_worktree <path>: the path is a checkout of this repo (not the main one)
is_our_worktree() {
  [ -d "$1" ] || return 1
  local c
  c="$(git -C "$1" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)" || return 1
  [ "$c" = "$common" ] && [ "$(cd "$1" && pwd -P)" != "$home" ]
}

# worktree_of_branch <branch>: path of any worktree that has the branch
# checked out, if any.
worktree_of_branch() {
  git -C "$repo_dir" worktree list --porcelain | awk -v b="refs/heads/$1" '
    /^worktree /{w=substr($0, 10)}
    $0=="branch " b {print w; exit}'
}

# The worktree helpers below set wt and wt_state. With --dry-run they change
# nothing and report "would create" for a worktree that does not exist yet.

# use_branch <path> <branch> <base> [track]: a worktree on <branch>. Reuses
# <path>, or another worktree of this agent already on the branch; checks out
# an existing local branch; otherwise creates the branch from <base> (tracking
# it when track is "track"). When another checkout holds the branch, prints
# "busy: <path> holds <branch>" and exits 0.
use_branch() {
  local path="$1" branch="$2" base="$3" track="$4" other
  if is_our_worktree "$path"; then
    wt="$path"; wt_state=reused; return 0
  fi
  [ -e "$path" ] && die "$path exists and is not a worktree of this repo"
  other="$(worktree_of_branch "$branch")"
  case "$other" in
    '') ;;
    "$wt_parent/$agent-"*) wt="$other"; wt_state=reused; return 0 ;;
    *) echo "busy: $other holds $branch"; exit 0 ;;
  esac
  wt="$path"
  if [ "$dry_run" -eq 1 ]; then
    wt_state="would create"; return 0
  fi
  git_quiet worktree prune || return 1
  mkdir -p "$wt_parent" || return 1
  if git -C "$repo_dir" show-ref --verify --quiet "refs/heads/$branch"; then
    git_quiet worktree add "$path" "$branch" || return 1
  elif [ "$track" = track ]; then
    git_quiet worktree add --track -b "$branch" "$path" "$base" || return 1
  else
    git_quiet worktree add -b "$branch" "$path" "$base" || return 1
  fi
  wt_state=created
}

# use_here <branch>: this checkout as it is, on its current branch (sets
# branch). On the base or a detached HEAD, switches to <branch>, creating it
# from HEAD if needed: git carries uncommitted changes along, or refuses and
# changes nothing.
use_here() {
  local cur other
  wt="$repo_dir"; wt_state=here
  cur="$(git -C "$wt" symbolic-ref --short -q HEAD)"
  if [ -n "$cur" ] && [ "$cur" != "${default_branch#origin/}" ] && [ "$cur" != main ] && [ "$cur" != master ]; then
    branch="$cur"
    return 0
  fi
  branch="$1"
  other="$(worktree_of_branch "$branch")"
  if [ -n "$other" ]; then echo "busy: $other holds $branch"; exit 0; fi
  [ "$dry_run" -eq 1 ] && return 0
  if git -C "$repo_dir" show-ref --verify --quiet "refs/heads/$branch"; then
    # git would otherwise replace ignored files (.env) the branch tracks
    git_quiet switch --no-overwrite-ignore "$branch"
  else
    git_quiet switch -c "$branch"
  fi
}

# here_lines: what the caller should know about the shared checkout $wt:
# uncommitted changes, other live crew runs writing in it, another task's branch
here_lines() {
  local n l env other=""
  n="$(git -C "$wt" status --porcelain 2>/dev/null | wc -l | tr -d ' ')"
  [ "$n" -eq 0 ] || echo "uncommitted: $n changed or new files, left as they are"
  for l in "$out_dir"/author-*.lock; do
    [ -f "$l/env" ] && [ "$l" != "$lock" ] || continue
    tr '\0' '\n' < "$l/env" | grep -qxF "s_wt=$wt" && crew_lock_live "$l" || continue
    other="$other${other:+, }$(basename "$l" .lock)"
  done
  [ -z "$other" ] || echo "shared: $other is writing in this checkout too"
  case "$branch" in
    */"$task_number"-*) ;;
    claude/[0-9]*|codex/[0-9]*|gemini/[0-9]*)
      echo "note: $branch looks like another task's branch; a PR from it carries that work too" ;;
  esac
}

# The diff leaves these out, tracked or not.
NOT_SHOWN=(':(exclude,glob)**/.env*' ':(exclude,glob)**/*.pem' ':(exclude,glob)**/*.key')

# here_diff <commit>: this checkout's changes since <commit>, committed or
# not, new files included (ignored ones not). Works on a copy of the index, so
# what is staged stays as it is.
here_diff() {
  local idx real rc
  real="$(git -C "$repo_dir" rev-parse --path-format=absolute --git-path index)" || return 1
  idx="$(mktemp -d)" || return 1
  [ ! -f "$real" ] || cp "$real" "$idx/index" || { rm -rf "$idx"; return 1; }
  GIT_INDEX_FILE="$idx/index" git -C "$repo_dir" add -N -- . "${NOT_SHOWN[@]}" 2>/dev/null \
    && GIT_INDEX_FILE="$idx/index" git -C "$repo_dir" diff --no-color --no-ext-diff "$1" -- . "${NOT_SHOWN[@]}"
  rc=$?
  rm -rf "$idx"
  return "$rc"
}

# use_detached <path> <commit>: a detached worktree at <commit>.
use_detached() {
  local path="$1" commit="$2"
  wt="$path"
  if is_our_worktree "$path"; then
    wt_state=reused
    [ "$dry_run" -eq 1 ] || git -C "$path" checkout -q --detach "$commit" || return 1
    return 0
  fi
  [ -e "$path" ] && die "$path exists and is not a worktree of this repo"
  if [ "$dry_run" -eq 1 ]; then
    wt_state="would create"; return 0
  fi
  git_quiet worktree prune || return 1
  mkdir -p "$wt_parent" || return 1
  git_quiet worktree add --detach "$path" "$commit" || return 1
  wt_state=created
}

# use_holder: with --here, the checkout that already has $branch, dirty or not
use_holder() {
  local other
  [ "$here" -eq 1 ] || return 1
  other="$(worktree_of_branch "$branch")"
  [ -n "$other" ] || return 1
  wt="$other"; wt_state=here
}

# use_readonly <commit>: where an advisor reads: this checkout with --here,
# its uncommitted changes added to the input, else a detached worktree
use_readonly() {
  local d
  [ "$here" -eq 1 ] || { use_detached "$wt_parent/$agent-$number-ro" "$1"; return; }
  wt="$repo_dir"; wt_state=here
  git -C "$wt" rev-parse --verify -q HEAD >/dev/null || return 0
  d="$(here_diff HEAD)" || return 1
  [ -z "$d" ] || input="$input"$'\n\n'"Uncommitted changes in the checkout you are reading (work in progress):"$'\n\n'"$d"
}

# fetch_branch <name>: update origin/<name> (skipped with --dry-run)
fetch_branch() {
  [ "$dry_run" -eq 1 ] && return 0
  git_quiet fetch -q origin "+refs/heads/$1:refs/remotes/origin/$1"
}

# pr_input <pr_json>: the PR's title and body; for a review also the linked
# issue's title and body and every signed comment and review on the PR, oldest
# first ($posts_json); then the diff
pr_input() {
  local t issue
  printf '%s' "$1" | jq -r --arg n "$number" '"PR #\($n): \(.title)\n\n\(.body // "")"' || return 1
  if [ "$role" = review ]; then
    t="$(pr_closes "$1")"
    if [ -n "$t" ]; then
      issue="$(gh issue view "$t" --json title,body 2>/dev/null)"
      echo
      printf '%s' "$issue" | jq -r --arg n "$t" \
        'if type == "object" and has("title") then "Issue #\($n): \(.title)\n\n\(.body // "")"
         else "Issue #\($n): (could not be read)" end' 2>/dev/null \
        || echo "Issue #$t: (could not be read)"
    fi
    echo
    echo "Signed comments and reviews on the PR, oldest first:"
    echo
    printf '%s' "$posts_json" | jq -r "$CREW_JQ_DEFS"'
      [pr_posts[] | select(sig != null)] | sort_by(.createdAt)
      | if length == 0 then "(none yet)" else map(.body) | join("\n\n") end' || return 1
    echo
    echo "Diff:"
  fi
  echo
  gh pr diff "$number" || return 1
}

# brief_effort <task>: light, standard or deep from the task brief's last
# "Effort:" line (the issue body, or the task file in local mode); nothing
# when there is none or it can't be read.
brief_effort() {
  local text="" f
  [ -n "$1" ] || return 0
  if [ "$github" -eq 1 ]; then
    text="$(gh issue view "$1" --json body 2>/dev/null | jq -r 'if type == "object" then .body // "" else "" end' 2>/dev/null)"
  else
    f="$(number="$1" local_task_file)" && text="$(cat "$f" 2>/dev/null)"
  fi
  printf '%s\n' "$text" | grep -Eio 'Effort\**:[[:space:]]*\**[[:space:]]*(light|standard|deep)' | tail -n 1 \
    | grep -Eio '(light|standard|deep)$' | tr 'A-Z' 'a-z'
}

# Local mode: the task file .agents/tasks/NNN-*.md in the main checkout whose
# number is $number.
local_task_file() {
  local f name digits
  for f in "$home/.agents/tasks/"*.md; do
    [ -f "$f" ] || continue
    name="$(basename "$f")"
    digits="${name%%[!0-9]*}"
    [ -n "$digits" ] || continue
    [ "$((10#$digits))" -eq "$number" ] && { printf '%s\n' "$f"; return 0; }
  done
  return 1
}

# Local mode: the local branch named */<number>-*. With several, the one the
# task file's claim names.
local_task_branch() {
  local b matches="" count=0 claim
  claim="$("$HERE/crew-board.sh" "$repo_dir" 2>/dev/null | jq -r --argjson n "$number" \
    '[.tasks[] | select(.number == $n)][0].claim.branch // empty' 2>/dev/null)"
  if [ -n "$claim" ] && git -C "$repo_dir" show-ref --verify --quiet "refs/heads/$claim"; then
    printf '%s\n' "$claim"
    return 0
  fi
  for b in $(git -C "$repo_dir" for-each-ref --format='%(refname:short)' refs/heads/); do
    case "$b" in
      */"$number"-*) matches="$matches$b"$'\n'; count=$((count + 1)) ;;
    esac
  done
  [ "$count" -eq 0 ] && return 1
  if [ "$count" -eq 1 ]; then
    printf '%s' "$matches"
    return 0
  fi
  echo "crew-run: several branches match */$number-*:" $matches >&2
  return 1
}

# --- repo facts --------------------------------------------------------------

if [ "$github" -eq 1 ]; then
  info="$(gh repo view --json nameWithOwner,defaultBranchRef)" || die "gh repo view failed"
  repo="$(printf '%s' "$info" | jq -r '.nameWithOwner // empty')"
  default_branch="$(printf '%s' "$info" | jq -r '.defaultBranchRef.name // empty')"
  [ -n "$repo" ] && [ -n "$default_branch" ] || die "gh repo view gave no name or default branch"
  # the base: crew.base when set, else GitHub's default branch (origin's HEAD)
  b="$(git -C "$repo_dir" config --get crew.base 2>/dev/null)"
  [ -n "$b" ] && default_branch="$b"
else
  repo="$home"
  # the base (crew-lib's crew_base), never the main checkout's HEAD; a branch
  # only origin has is used as origin/<name>
  b="$(crew_base "$repo_dir")" || die "no base branch: set one with git config crew.base <branch>"
  if git -C "$repo_dir" show-ref --verify --quiet "refs/heads/$b"; then
    default_branch="$b"
  elif git -C "$repo_dir" show-ref --verify --quiet "refs/remotes/origin/$b"; then
    default_branch="origin/$b"
  else
    die "the base branch $b does not exist"
  fi
fi
test_command="$(read_test_command)"
round=1

case "$role" in
  work|answer) signature="**[$agent · author]**" ;;
  review) signature="**[$agent · reviewer]**" ;;
  advise) signature="**[$agent · advisor]**" ;;
esac

# --- worktree and input per role -------------------------------------------

# stop_if_capped <rounds>: a PR gets at most 2 review rounds.
stop_if_capped() {
  if [ "$1" -ge 2 ]; then
    echo "capped: 2 rounds"
    exit 0
  fi
}

# author_of <branch> <task>: the author's agent. The <agent>/ prefix when the
# branch is <agent>/<task>-...; else the agent the task's claim names on the
# board (a session may build on any branch); else the prefix; else nothing.
author_of() {
  local prefix="" a=""
  case "$1" in claude/*|codex/*|gemini/*) prefix="${1%%/*}" ;; esac
  case "$2" in
    ''|*[!0-9]*) ;;
    *)
      case "$1" in "$prefix/$2"-*) a="$prefix" ;; esac
      [ -n "$a" ] || a="$("$HERE/crew-board.sh" "$repo_dir" 2>/dev/null | jq -r --argjson n "$2" \
        '[.tasks[] | select(.number == $n)][0].claim.agent // empty
         | select(. == "claude" or . == "codex" or . == "gemini")' 2>/dev/null)" ;;
  esac
  [ -n "$a" ] || a="$prefix"
  [ -z "$a" ] || echo "$a"
}

# check_family <author>: review and advice come from another family than the
# author's; --fallback is the only exception (--take is not one).
check_family() {
  if [ -n "$1" ] && [ "$1" = "$agent" ] && [ "$fallback" -eq 0 ]; then
    echo "same family: $agent is the author of #$number"
    exit 0
  fi
}

# pr_closes <pr_json>: the task a PR closes ("closes|fixes|resolves #<n>" in
# its body, else its branch <agent>/<n>-...), else nothing
pr_closes() {
  printf '%s' "$1" | jq -r '
    ([(.body // "") | scan("(?i)\\b(?:closes|fixes|resolves):?\\s*#([0-9]+)\\b") | .[0]]
     + [(.headRefName // "") | capture("^(?i:claude|codex|gemini)/(?<n>[0-9]+)(?:-|$)") | .n])
    | first // empty' 2>/dev/null
}

# Claims, for work and answer runs (by the board, on the task): a task a
# session is building is left to it; a work run leaves an unreadable claim or
# another agent's claim alone. --take overrides all three. --prepare is the
# session itself: its own session claim is no obstacle.
board=""
if [ "$role" = work ] || [ "$role" = answer ]; then
  if ! board="$("$HERE/crew-board.sh" "$repo_dir")"; then
    [ "$role" = work ] && die "could not read the board"
    board=""
  fi
  if [ -n "$board" ] && [ "$take" -eq 0 ]; then
    c_agent="$(printf '%s' "$board" | jq -r --argjson n "$task_number" \
      '[.tasks[] | select(.number == $n)][0].claim.agent // empty')"
    c_where="$(printf '%s' "$board" | jq -r --argjson n "$task_number" \
      '[.tasks[] | select(.number == $n)][0].claim.where // empty')"
    if [ "$c_where" = session ] && ! { [ "$prepare" -eq 1 ] && [ "$c_agent" = "$agent" ]; }; then
      echo "session: $c_agent is building #$task_number in a session"
      exit 0
    fi
    if [ "$role" = work ] && [ -n "$c_agent" ] && [ "$c_agent" != "$agent" ]; then
      echo "claimed: $c_agent"
      exit 0
    fi
  fi
fi

input=""
answer_note=""
if [ "$role" = work ]; then
  title="$(printf '%s' "$board" | jq -r --argjson n "$number" \
    '[.tasks[] | select(.number == $n)][0].title // empty')"
  if [ -z "$title" ] && [ "$github" -eq 1 ]; then
    title="$(gh issue view "$number" --json title | jq -r '.title // empty')" || die "gh issue view $number failed"
  fi
  [ -n "$title" ] || die "no task #$number"
  slug="$(slugify "$title")"
  [ -n "$slug" ] || slug=task
  branch="$agent/$number-$slug"
  base="$default_branch"
  if [ "$here" -eq 1 ]; then
    use_here "$branch" || die "could not switch to $branch with your changes in place; nothing was changed. Use another branch, or a worktree (--prepare --worktree; a run without --here)"
  elif [ "$github" -eq 1 ] && ! git -C "$repo_dir" show-ref --verify --quiet "refs/heads/$branch"; then
    fetch_branch "$default_branch" || die "git fetch origin $default_branch failed"
    base="origin/$default_branch"
  fi
  [ "$here" -eq 1 ] || use_branch "$wt_parent/$agent-$number" "$branch" "$base" || die "could not prepare the worktree"
  if [ "$prepare" -eq 1 ]; then
    echo "worktree: $wt"
    echo "branch: $branch"
    [ "$here" -eq 0 ] || here_lines
    exit 0
  fi

elif [ "$number" = here ]; then
  # this checkout's own changes: no issue, no PR, nothing posted
  wt="$repo_dir"; wt_state=here
  branch="$(git -C "$wt" symbolic-ref --short -q HEAD || echo "(detached)")"
  b="$default_branch"
  [ "$github" -eq 1 ] && git -C "$wt" show-ref --verify --quiet "refs/remotes/origin/$b" && b="origin/$b"
  head="$(git -C "$wt" merge-base "$b" HEAD 2>/dev/null)" || head="$(git -C "$wt" rev-parse --verify -q HEAD)" \
    || die "no commits yet: nothing to compare with"
  diff="$(here_diff "$head")" || die "could not read this checkout's changes"
  if [ -z "$diff" ]; then echo "nothing to review: no changes against $b"; exit 0; fi
  input="Changes in $wt (branch $branch) against $b, committed or not. Files named like secrets are left out."
  [ -z "$about" ] || input="$input"$'\n\n'"What they are for: $about"
  input="$input"$'\n\n'"Diff:"$'\n\n'"$diff"

elif [ "$github" -eq 0 ]; then
  # Local mode: the task file stands in for both the issue and the PR.
  task_file="$(local_task_file)" || die "no task file for #$number in $home/.agents/tasks"
  task_text="$(cat "$task_file")" || die "cannot read $task_file"
  if [ "$role" = advise ]; then
    check_family "$(author_of "$(local_task_branch 2>/dev/null)" "$number")"
    branch="$default_branch"
    input="$task_text"
    use_readonly "$default_branch" || die "could not prepare the worktree"
  else
    branch="$(local_task_branch)" || die "no local branch matches */$number-*"
    if [ "$role" = review ]; then
      check_family "$(author_of "$branch" "$number")"
      diff="$(git -C "$repo_dir" diff "$default_branch...$branch")" || die "git diff $default_branch...$branch failed"
      input="Task file $task_file:"$'\n\n'"$task_text"$'\n\n'"Diff ($default_branch...$branch):"$'\n\n'"$diff"
      rounds="$(jq -Rs "$CREW_JQ_DEFS task_file_posts" "$task_file" | count_rounds)" || die "could not count rounds in $task_file"
      stop_if_capped "$rounds"
      round=$((rounds + 1))
      use_detached "$wt_parent/$agent-$number-ro" "$branch" || die "could not prepare the worktree"
    else
      # The prompt is one argv word (Linux caps one at 128 KiB), so a local
      # answer gets pointers, not the file text or the diff.
      answer_note="Local mode: the review is in the task file $task_file (main checkout). Read it, and see the changes with: git diff $default_branch...$branch"
      use_holder || use_branch "$wt_parent/$agent-$number" "$branch" "" || die "could not prepare the worktree"
    fi
  fi

elif [ "$role" = answer ]; then
  pr="$(gh pr view "$number" --json headRefName)" || die "gh pr view $number failed"
  branch="$(printf '%s' "$pr" | jq -r '.headRefName // empty')"
  [ -n "$branch" ] || die "PR #$number has no head branch"
  fetch_branch "$branch" || die "git fetch origin $branch failed"
  use_holder || use_branch "$wt_parent/$agent-$number" "$branch" "origin/$branch" track || die "could not prepare the worktree"

else
  # review or advise on GitHub
  if [ "$role" = review ]; then
    posts_json="$(gh pr view "$number" --json comments,reviews)"
    rounds="$(printf '%s' "$posts_json" | jq "$CREW_JQ_DEFS pr_posts" | count_rounds)"
    case "$rounds" in ''|*[!0-9]*) die "could not count the review rounds on PR #$number" ;; esac
    stop_if_capped "$rounds"
    round=$((rounds + 1))
  fi
  if pr="$(gh pr view "$number" --json title,body,headRefName,headRefOid 2>/dev/null)"; then
    branch="$(printf '%s' "$pr" | jq -r '.headRefName // empty')"
    head="$(printf '%s' "$pr" | jq -r '.headRefOid // empty')"
    [ -n "$branch" ] && [ -n "$head" ] || die "PR #$number has no head"
    effort_task="$(pr_closes "$pr")"
    check_family "$(author_of "$branch" "$effort_task")"
    fetch_branch "$branch" || die "git fetch origin $branch failed"
    input="$(pr_input "$pr")" || die "could not read PR #$number"
  elif [ "$role" = review ]; then
    die "gh pr view $number failed"
  else
    check_family "$(author_of "" "$number")"
    issue="$(gh issue view "$number" --json title,body,comments)" || die "gh issue view $number failed"
    input="$(printf '%s' "$issue" | jq -r --arg n "$number" "$CREW_JQ_DEFS"'
      ([.comments[] | select(sig != null and sig.role == "author"
                             and ((.body | split("\n") | .[0]) | sub("^\\*\\*\\[[^\\]]*\\]\\*\\*\\s*"; "") | startswith("Plan:")))]
        | sort_by(.createdAt) | last | .body) as $plan
      | "Issue #\($n): \(.title)\n\n\(.body // "")\n\nPlan:\n\n\($plan // "(no plan posted yet)")"')" \
      || die "could not read issue #$number"
    branch="$default_branch"
    fetch_branch "$default_branch" || die "git fetch origin $default_branch failed"
    head="origin/$default_branch"
  fi
  use_readonly "$head" || die "could not prepare the worktree"
fi

# The progress file a work or answer agent appends to: in its own worktree
# (an untracked file, kept out of git by info/exclude), where every agent may
# write; the supervisor copies it to <slot>.progress for wait and the board.
agent_progress="$base_file.progress"
if [ "$role" = work ] || [ "$role" = answer ]; then
  agent_progress="$wt/.crew-progress"
  # a shared checkout may hold several runs, and the user's files: a name of
  # this run's own, which the supervisor removes when the run ends
  if [ "$wt_state" = here ]; then
    agent_progress="$wt/.crew-progress-$task_number-$$"
    [ ! -e "$agent_progress" ] || die "$agent_progress is in the way"
  fi
fi

# Wording that differs between GitHub and local mode, filled into the prompt.
if [ "$github" -eq 1 ]; then
  p_task="issue #$number in $repo"
  p_brief="Read issue #$number itself: it is the brief."
  p_claim="Claim the issue (label \`claimed\`, plus the claim comment)"
  p_deliver="Open a PR against $default_branch (\`gh pr create --base $default_branch\`) whose description says \`Closes #$number\`, and add the \`review\` label."
  p_pr="PR #$number in $repo"
  p_push="Push fixes to $branch."
  p_poststart="$signature"
elif [ "$number" = here ]; then
  p_task="" p_brief="" p_claim="" p_deliver="" p_push="" p_poststart="$signature"
else
  local_file="$(local_task_file)" || die "no task file for #$number in $home/.agents/tasks"
  p_task="task #$number (the task file $local_file, in the main checkout; local mode, no GitHub)"
  p_brief="Local mode, no GitHub: never use gh, never push, never open an issue or a PR. The task file is the brief. Every post is a paragraph appended to it that starts with $signature and \`(<UTC time>)\`."
  p_claim="Claim the task: set the first line of the task file to \`Status: claimed by $agent (local), branch $branch\`"
  p_deliver="Commit on $branch; don't push. Append \`$signature (<UTC time>) Ready for review.\` to the task file."
  p_pr="task #$number (the task file $local_file, in the main checkout; local mode, no GitHub)"
  p_push="Commit fixes on $branch; don't push. Append your answers to the task file."
  p_poststart="$signature (<UTC time>)"
fi
[ "$number" = here ] && p_pr="the changes in this checkout (no PR or issue: ignore what follows about them)"
prompt="$(fill_prompt "$(crew_root)/prompts/$role.md" REPO="$repo" NUMBER="$number" \
  AGENT="$agent" SIGNATURE="$signature" BRANCH="$branch" TEST_COMMAND="$test_command" \
  ROUND="$round" TASK="$p_task" BRIEF="$p_brief" CLAIM="$p_claim" DELIVER="$p_deliver" \
  PR="$p_pr" PUSH="$p_push" POSTSTART="$p_poststart" PROGRESS="$agent_progress")" \
  || die "could not fill the $role prompt"
if [ "$wt_state" = here ] && { [ "$role" = work ] || [ "$role" = answer ]; }; then
  prompt="$prompt"$'\n\n'"You are in a checkout shared with the user ($wt), on branch $branch. It may hold uncommitted changes that aren't yours: that is fine, work around them. Commit only the files you changed (\`git add\` your new files, then \`git commit -- <your files>\`). Never stash, reset, restore, clean or switch branches. Before you change a file, check \`git status --porcelain -- <file>\`: if it already has uncommitted edits that aren't yours, leave that file alone, do the rest, and post \`Needs user: <file> has uncommitted edits; may I change and commit it?\`"
fi
if [ "$wt_state" = here ] && { [ "$role" = review ] || [ "$role" = advise ]; }; then
  prompt="$prompt"$'\n\n'"You are reading the user's own checkout, uncommitted work included. Don't open files that may hold secrets (.env*, *.pem, *.key). Your text may be posted: don't quote or describe uncommitted work that has nothing to do with the question."
fi
if [ -n "$answer_note" ]; then
  prompt="$prompt"$'\n\n'"$answer_note"
fi
# A per-agent addition, only when a trial showed the shared prompt is not enough.
extra="$(crew_root)/prompts/$agent/$role.md"
if [ -f "$extra" ]; then
  extra_text="$(fill_prompt "$extra" REPO="$repo" NUMBER="$number" \
    AGENT="$agent" SIGNATURE="$signature" BRANCH="$branch" TEST_COMMAND="$test_command" \
    ROUND="$round" TASK="$p_task" BRIEF="$p_brief" CLAIM="$p_claim" DELIVER="$p_deliver" \
    PR="$p_pr" PUSH="$p_push" POSTSTART="$p_poststart" PROGRESS="$agent_progress")" || die "could not fill $extra"
  prompt="$prompt"$'\n\n'"$extra_text"
fi
# agy does not read stdin, so for advise/review it is told where the input file is.
input_file="$base_file.input"
if [ "$agent" = gemini ] && { [ "$role" = advise ] || [ "$role" = review ]; }; then
  prompt="$prompt"$'\n\n'"The input (the issue, plan or diff to read) is in the file $input_file. Read all of it before answering."
fi

# --- command ------------------------------------------------------------------

prompt_file="$base_file.prompt"
output_file="$base_file.md"
log_file="$base_file.log"
if [ "$dry_run" -eq 0 ]; then
  mkdir -p "$out_dir" || die "cannot create $out_dir"
  printf '%s\n' "$prompt" > "$prompt_file" || die "cannot write $prompt_file"
fi

# Model and effort: `git config crew.model.<agent>` pins a model; without
# one Claude and Codex use their CLI's default, and agy Gemini on Neon (the
# effort is in the model name). The effort is --effort, else the task brief's
# "Effort: light|standard|deep" line, else standard: low, medium or high for
# each agent. Claude starts without the user's MCP servers
# (--strict-mcp-config, no --mcp-config).
[ -n "$effort" ] || [ "$number" = here ] || effort="$(brief_effort "${effort_task:-$task_number}")"
case "$effort" in
  light) level=low ;;
  deep) level=high ;;
  *) effort=standard level=medium ;;
esac
model="$(git -C "$repo_dir" config --get "crew.model.$agent" 2>/dev/null)"
agy_model="${model:-gemini-4-neon-$level}"
claude_flags=(--effort "$level" --strict-mcp-config)
codex_flags=(-c "model_reasoning_effort=$level")
if [ -n "$model" ]; then
  claude_flags+=(--model "$model")
  codex_flags+=(-m "$model")
fi

stdin=/dev/null
stdin_text=""
if [ "$role" = work ] || [ "$role" = answer ]; then
  limit="${CREW_RUN_TIMEOUT_WORK:-3600}"
  case "$agent" in
    codex) cmd=(codex exec "${codex_flags[@]}" --approve-for-me -C "$wt" "$prompt") ;;
    gemini)
      # local mode: the task file is in the main checkout, outside the worktree
      agy_dirs=()
      [ "$github" -eq 0 ] && agy_dirs=(--add-dir "$home")
      # Auto mode judges each command in context and has refused gh writes
      # (claiming an issue); the crew's own tools are allowed outright.
      cmd=(agy --model "$agy_model" --mode auto ${agy_dirs[@]+"${agy_dirs[@]}"}
           --settings '{"permissions":{"allow":["command(gh)","command(git)"]}}' -p "$prompt") ;;
    claude) cmd=(claude -p --permission-mode auto "${claude_flags[@]}" "$prompt") ;;
  esac
else
  limit="${CREW_RUN_TIMEOUT_READ:-900}"
  stdin="$input_file"
  case "$agent" in
    codex)
      stdin_text="$prompt"$'\n\n'"$input"
      cmd=(codex exec "${codex_flags[@]}" -s read-only -C "$wt" -o "$output_file" -) ;;
    gemini)
      stdin_text="$input"
      stdin=/dev/null
      cmd=(agy --model "$agy_model" -p "$prompt" --add-dir "$out_dir"
           --settings '{"permissions":{"deny":["write_file(*)","command(*)"]}}') ;;
    claude)
      stdin_text="$input"
      # The prompt goes before --disallowedTools, which takes every following
      # word as a tool name.
      cmd=(claude -p "$prompt" "${claude_flags[@]}" --disallowedTools Edit Write NotebookEdit Bash) ;;
  esac
fi

if [ "$dry_run" -eq 0 ] && [ -n "$stdin_text" ]; then
  printf '%s\n' "$stdin_text" > "$input_file" || die "cannot write $input_file"
fi

# quote <word>: the word as shell input
quote() {
  case "$1" in
    *[!A-Za-z0-9_./:=@%+,-]*|'') printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")" ;;
    *) printf '%s' "$1" ;;
  esac
}

shown=""
for w in "${cmd[@]}"; do
  if [ "$w" = "$prompt" ]; then
    shown="$shown \"\$(cat $(quote "$prompt_file"))\""
  else
    shown="$shown $(quote "$w")"
  fi
done
if [ "$stdin" = /dev/null ]; then
  shown="$shown </dev/null"
else
  shown="$shown < $(quote "$stdin")"
fi

echo "worktree: $wt ($wt_state)"
echo "branch: $branch"
echo "command:$shown"
if [ "$wt_state" = here ] && { [ "$role" = work ] || [ "$role" = answer ]; }; then here_lines; fi

[ "$dry_run" -eq 1 ] && exit 0

# --- start --------------------------------------------------------------------

if command -v timeout >/dev/null 2>&1; then
  wrap=(timeout 20)
else
  wrap=(perl -e 'alarm shift @ARGV; exec { $ARGV[0] } @ARGV or exit 127' 20)
fi

if [ "$agent" = gemini ]; then
  # A logged-out `agy -p` opens a browser sign-in page, so check first.
  if ! ( "${wrap[@]}" agy login --status < /dev/null > "$log_file" 2>&1 ) 2>/dev/null; then
    echo "unavailable: gemini (not logged in)"
    exit 0
  fi
  # a used-up Gemini limit (crew-usage.sh reads `agy usage`); unknown or slow runs
  gemini_left="$("${wrap[@]}" "$HERE/crew-usage.sh" check gemini < /dev/null 2>/dev/null)"
  case "$gemini_left" in
    "limit reached"*) echo "unavailable: gemini ($gemini_left)"; exit 0 ;;
  esac
fi

# The board's item for this run before it starts (ITEM_JQ), the supervisor's
# baseline for the outcome; {} when the board cannot be read.
task_path=""
before=""
if [ "$number" != here ]; then
  [ "$github" -eq 0 ] && task_path="$(local_task_file)"
  before="$(board_item "$repo_dir" "$number" "$task_number" "$role" "$github" "$task_path")"
fi
[ -n "$before" ] || before='{}'
write_line "$base_file.before.json" "$before" || die "cannot write $base_file.before.json"
# the base's commit now, so the supervisor can tell if it moved during the run
if [ "$github" -eq 1 ]; then
  base_ref="$default_branch"
elif [ "${default_branch#origin/}" != "$default_branch" ]; then
  base_ref="refs/remotes/$default_branch"
else
  base_ref="refs/heads/$default_branch"
fi
base_tip0="$(cd "$home" && base_tip "$github" "$base_ref")"

rm -f "$base_file.result" "$base_file.progress" "$base_file.seen" "$output_file"
: > "$base_file.progress"
if [ "$agent_progress" != "$base_file.progress" ]; then
  rm -f "$agent_progress"
  : > "$agent_progress" || die "cannot write $agent_progress"
  exclude="$common/info/exclude"
  if ! grep -qxF '/.crew-progress*' "$exclude" 2>/dev/null; then
    mkdir -p "$common/info" || die "cannot create $common/info"
    { [ -s "$exclude" ] && [ -n "$(tail -c 1 "$exclude")" ] && echo; echo '/.crew-progress*'; } >> "$exclude" \
      || die "cannot write $exclude"
  fi
fi

split=0
if [ "$role" = review ] || [ "$role" = advise ]; then
  [ "$agent" = codex ] || split=1
fi
# Everything the supervisor needs, one NUL-terminated entry each.
printf '%s\0' "${cmd[@]}" > "$lock/cmd" || die "cannot write $lock/cmd"
printf '%s\0' "s_agent=$agent" "s_role=$role" "s_number=$number" "s_wt=$wt" \
  "s_stdin=$stdin" "s_split=$split" "s_limit=$limit" "s_github=$github" \
  "s_task_file=$task_path" "s_signature=$signature" "s_fallback=$fallback" \
  "s_progress=$base_file.progress" "s_agent_progress=$agent_progress" "s_log=$log_file" "s_md=$output_file" \
  "s_base=$base_file" "s_home=$home" "s_task=$task_number" \
  "s_branch=$branch" "s_started=$(cat "$lock/started")" \
  "s_base_ref=$base_ref" "s_base_tip=$base_tip0" \
  > "$lock/env" || die "cannot write $lock/env"

set -m
# Every inherited fd above 2 is closed first: a caller reading a pipe on fd 3+
# would otherwise wait for the agent to end.
( trap '' HUP
  exec perl -e 'use POSIX (); POSIX::close($_) for 3 .. 1023; exec { $ARGV[0] } @ARGV or exit 127' \
    "$HERE/$(basename "$0")" --supervise "$slot" ) </dev/null >/dev/null 2>&1 &
sup=$!
set +m
# (the supervisor writes these too; it may already have finished and removed the lock)
{ echo "$sup" > "$lock/pid"; echo "$sup" > "$lock/pgid"; } 2>/dev/null
lock_mine=0
echo "started: $agent $role $number"
echo "progress: $base_file.progress"
