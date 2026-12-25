#!/bin/bash
# Shared helpers for the crew scripts. Source this file; it runs nothing.
# Compatible with macOS /bin/bash 3.2.

# Real path of this file, following symlinks, without readlink -f.
_crew_lib_path() {
  local src="${BASH_SOURCE[0]}" dir link
  while [ -L "$src" ]; do
    dir="$(cd "$(dirname "$src")" && pwd -P)"
    link="$(readlink "$src")"
    case "$link" in /*) src="$link" ;; *) src="$dir/$link" ;; esac
  done
  echo "$(cd "$(dirname "$src")" && pwd -P)/$(basename "$src")"
}

# crew_root: the folder above scripts/ (crew/ in this repo, .crew/ in a project)
crew_root() {
  local lib
  lib="$(_crew_lib_path)"
  (cd "$(dirname "$lib")/.." && pwd -P)
}

# crew_home <repo_dir>: the main checkout's path, even from a worktree
crew_home() {
  local common
  common="$(git -C "$1" rev-parse --path-format=absolute --git-common-dir)" || return 1
  (cd "$common/.." && pwd -P)
}

# crew_uses_github <repo_dir>: exit 0 when the crew works through GitHub. Not
# when `git config crew.mode local` is set (in .git/config, so every worktree
# sees it); otherwise it follows has_github_remote.
crew_uses_github() {
  [ "$(git -C "$1" config --get crew.mode 2>/dev/null)" = local ] && return 1
  has_github_remote "$1"
}

# crew_base <repo_dir>: the branch new work starts from and reviews diff
# against: `git config crew.base`, else the branch origin/HEAD names, else
# main, else master (a local branch or origin's). Never the checked-out
# branch. Fails when none is found.
crew_base() {
  local b
  b="$(git -C "$1" config --get crew.base 2>/dev/null)"
  [ -n "$b" ] && { echo "$b"; return 0; }
  b="$(git -C "$1" symbolic-ref --short -q refs/remotes/origin/HEAD 2>/dev/null)"
  [ -n "$b" ] && { echo "${b#origin/}"; return 0; }
  for b in main master; do
    if git -C "$1" show-ref --verify --quiet "refs/heads/$b" \
       || git -C "$1" show-ref --verify --quiet "refs/remotes/origin/$b"; then
      echo "$b"
      return 0
    fi
  done
  return 1
}

# has_github_remote <repo_dir>: exit 0 if origin points at github.com
has_github_remote() {
  local url
  url="$(git -C "$1" remote get-url origin 2>/dev/null)" || return 1
  case "$url" in *github.com*) return 0 ;; *) return 1 ;; esac
}

# parse_signature <body>: prints "agent role", "lead", or nothing.
# Only the first line counts.
parse_signature() {
  local first
  first="$(printf '%s\n' "$1" | head -n 1)"
  case "$first" in
    '**[crew lead]**'*) echo "lead"; return 0 ;;
  esac
  case "$first" in
    '**[claude · '*|'**[codex · '*|'**[gemini · '*) ;;
    *) return 0 ;;
  esac
  local parsed
  parsed="$(printf '%s\n' "$first" | sed -n 's/^\*\*\[\([a-z]*\) · \([a-z]*\)\]\*\*.*/\1 \2/p')"
  case "$parsed" in
    *' author'|*' reviewer'|*' advisor') echo "$parsed" ;;
  esac
}

# jq definitions shared by count_rounds, crew-board.sh and crew-run.sh.
# sig: {agent, role} for a post ({body, createdAt}); agent is "lead" for the
# lead's posts; null when the first line carries no valid signature. Agent and
# role names are read in any case and given in lower case.
CREW_JQ_DEFS='
def sig:
  ((.body // "") | sub("^\\s+"; "") | split("\n") | .[0] // "") as $l
  | if ($l | test("^\\*\\*\\[crew lead\\]\\*\\*"; "i")) then {agent: "lead", role: "lead"}
    elif ($l | test("^\\*\\*\\[(claude|codex|gemini) · (author|reviewer|advisor)\\]\\*\\*"; "i"))
    then ($l | capture("^\\*\\*\\[(?<agent>[A-Za-z]+) · (?<role>[A-Za-z]+)\\]\\*\\*")
          | {agent: (.agent | ascii_downcase), role: (.role | ascii_downcase)})
    else null end;
def plan_line:
  # the first non-empty line of the text after the signature and the task-file
  # "(<time>) " prefix (the signature may stand on a line of its own)
  (.body // "") | sub("^\\s+"; "") | sub("^\\*\\*\\[[^\\]]*\\]\\*\\*[ \\t]*(\\([^)]*\\)[ \\t]*)?"; "")
  | [split("\n")[] | select(test("\\S"))] | (.[0] // "") | sub("^\\s+"; "");
def task_file_posts:
  # a task file (raw text): its log entries as {body, createdAt, i}, in file
  # order (i). An entry is a paragraph after the status line that starts with
  # a signature; unsigned paragraphs after it belong to it. createdAt is the
  # typed "(<time>)", for display only.
  split("\n") as $lines
  | reduce ($lines[1:] | join("\n") | split("\n\n")[] | sub("^\\s+"; "") | select(. != "")) as $p
      ([]; if ({body: $p} | sig) != null then . + [{body: $p}]
           elif length > 0 then (length - 1) as $k | .[$k].body += "\n\n" + $p
           else . end)
  | to_entries
  | map(.value + {i: .key,
        createdAt: ([.value.body | capture("^\\*\\*\\[[^\\]]*\\]\\*\\* \\((?<t>[^)]+)\\)").t] | first // "")});
def pr_posts:
  # a PR ({comments, reviews}) as posts; reviews carry submittedAt instead.
  (.comments // []) + ((.reviews // []) | map({body, createdAt: .submittedAt}));
def rounds:
  # in order: by position (i) when every post has one (task files), else by time
  (if all(.i != null) then sort_by(.i) else sort_by(.createdAt) end)
  | reduce (.[] | sig as $s | select($s != null and ($s.role == "author" or $s.role == "reviewer")) | $s.role) as $r
      ({prev: null, n: 0};
       (if $r == "reviewer" and .prev != "reviewer" then .n += 1 else . end) | .prev = $r)
  | .n;
'

# count_rounds: reads a JSON array of {body, createdAt} on stdin (comments and
# reviews, any order) and prints the number of review rounds. A round is a
# reviewer-signed post that is the first author/reviewer post or follows an
# author-signed one. Unsigned, lead and advisor posts are ignored.
count_rounds() {
  jq -r "$CREW_JQ_DEFS rounds"
}

# fill_prompt <template> [KEY=value ...]: prints the template with every
# {{KEY}} replaced by its value. Keys not in the template are ignored. A
# {{KEY}} with no value given is reported as "missing: KEY" on stderr (one line
# each), nothing is printed, and the exit code is 2.
fill_prompt() {
  local template="$1" text pair missing=0 found
  shift
  [ -f "$template" ] || { echo "fill_prompt: no such template: $template" >&2; return 1; }
  text="$(cat "$template")"
  for found in $(grep -o '{{[A-Z_]*}}' "$template" | sort -u | tr -d '{}'); do
    for pair in "$@"; do
      [ "${pair%%=*}" = "$found" ] && continue 2
    done
    echo "missing: $found" >&2
    missing=1
  done
  [ "$missing" -eq 0 ] || return 2
  # One left-to-right pass, no ${x//p/r}: values are never re-scanned, and
  # their characters (&, \, /) stay literal on every bash version.
  local out="" rest="$text" name
  while :; do
    case "$rest" in *"{{"*"}}"*) ;; *) break ;; esac
    out="$out${rest%%"{{"*}"
    rest="${rest#*"{{"}"
    name="${rest%%"}}"*}"
    found=0
    for pair in "$@"; do
      if [ "${pair%%=*}" = "$name" ]; then
        out="$out${pair#*=}"
        rest="${rest#*"}}"}"
        found=1
        break
      fi
    done
    [ "$found" -eq 1 ] || out="$out{{"
  done
  text="$out$rest"
  printf '%s\n' "$text"
}

# --- run files -----------------------------------------------------------------
# A run's files live in <git-common-dir>/crew/, keyed by a slot. The slot's
# lock is the directory <slot>.lock/ (files: starter, pid, pgid, agent_pgid,
# agent, role, number, started, epoch, beat, cmd, env).

# crew_slot <role> <number> <agent>: the slot name. work and answer share
# author-<n> (for answer, pass the task number the PR closes when known);
# review-<pr>; advise-<n>-<agent>.
crew_slot() {
  case "$1" in
    work|answer) echo "author-$2" ;;
    review) echo "review-$2" ;;
    advise) echo "advise-$2-$3" ;;
    *) return 1 ;;
  esac
}

# crew_age <path>: whole seconds since the path was last modified; fails when
# the path does not exist.
crew_age() {
  perl -e '@s = stat($ARGV[0]) or exit 1; my $a = time - $s[9]; print(($a < 0 ? 0 : $a), "\n")' "$1"
}

# crew_alive <lockdir>: exit 0 when a process recorded in the lock still runs
# (the supervisor's or the agent's process group; before the supervisor has
# recorded its pid, the starting crew-run). kill -0 only ever confirms a run
# is alive; failing it proves nothing alone.
crew_alive() {
  local f v
  for f in pgid agent_pgid; do
    v="$(cat "$1/$f" 2>/dev/null)"
    case "$v" in ''|*[!0-9]*) ;; *) kill -s 0 -- "-$v" 2>/dev/null && return 0 ;; esac
  done
  # The starter's pid is trusted only until the supervisor owns the lock: start
  # exits at once, and its pid may be reused by an unrelated process later.
  [ -e "$1/pid" ] && return 1
  v="$(cat "$1/starter" 2>/dev/null)"
  case "$v" in ''|*[!0-9]*) ;; *) kill -s 0 "$v" 2>/dev/null && return 0 ;; esac
  return 1
}

# crew_lock_live <lockdir>: exit 0 when the lock's run is live: its beat was
# touched within 30 s (a lock with no beat yet: the directory itself), or one
# of its processes is confirmed alive.
crew_lock_live() {
  local ref age
  [ -d "$1" ] || return 1
  ref="$1/beat"
  [ -e "$ref" ] || ref="$1"
  if age="$(crew_age "$ref")" && [ "$age" -le 30 ]; then
    return 0
  fi
  crew_alive "$1"
}

# crew_lock_take <lockdir>: take the lock. 0: taken; 1: held by a live run;
# 3: taken over from a stale run, whose old lock directory is left at
# $CREW_LOCK_STALE for the caller to read and remove. A takeover happens under
# a second lock (<lockdir>.takeover), so of two starts that both find the old
# lock stale, one wins and the other sees the winner's fresh lock.
crew_lock_take() {
  local lock="$1" mutex="$1.takeover" age
  CREW_LOCK_STALE=""
  mkdir "$lock" 2>/dev/null && return 0
  crew_lock_live "$lock" && return 1
  if ! mkdir "$mutex" 2>/dev/null; then
    age="$(crew_age "$mutex")" && [ "$age" -gt 30 ] || return 1
    rm -rf "$mutex"
    mkdir "$mutex" 2>/dev/null || return 1
  fi
  if [ -d "$lock" ] && crew_lock_live "$lock"; then
    rmdir "$mutex"
    return 1
  fi
  if [ -d "$lock" ] && mv "$lock" "$lock.stale.$$" 2>/dev/null; then
    CREW_LOCK_STALE="$lock.stale.$$"
  fi
  if mkdir "$lock" 2>/dev/null; then
    rmdir "$mutex"
    [ -n "$CREW_LOCK_STALE" ] && return 3
    return 0
  fi
  rmdir "$mutex"
  return 1
}

# crew_lock_release <lockdir> <file> <value>: remove the lock, only if its
# <file> (starter or pid) still holds <value>, so a lock taken over by a newer
# run is never removed by the old one.
crew_lock_release() {
  [ -d "$1" ] || return 0
  [ "$(cat "$1/$2" 2>/dev/null)" = "$3" ] || return 0
  rm -rf "$1"
}
