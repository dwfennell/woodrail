#!/bin/bash
# crew-version.sh install <source> <project_dir> [--force] [--test-command "<cmd>"]
# crew-version.sh check <project_dir> [--source <source>]
# Copies agent-crew's crew/ into a project as .crew/ and reports whether the
# project's copy is current. <source> is a local agent-crew checkout or an
# owner/name GitHub repo (cloned into a temp dir with gh).
# Compatible with macOS /bin/bash 3.2 and Linux bash 5.x.

. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/crew-lib.sh"

DEFAULT_UPSTREAM="dwfennell/agent-crew"
WORK=""
cleanup() { [ -z "$WORK" ] || rm -rf "$WORK"; }
trap cleanup EXIT
WORK="$(mktemp -d)"

usage() {
  echo "usage: crew-version.sh install <source> <project_dir> [--force] [--test-command \"<cmd>\"]" >&2
  echo "       crew-version.sh check <project_dir> [--source <source>]" >&2
  exit 2
}

# version_field <crew_dir> commit: value from <crew_dir>/VERSION (an older
# install may carry a second "files" line; it is ignored)
version_field() {
  sed -n "s/^$2 //p" "$1/VERSION" 2>/dev/null | head -n 1
}

# resolve_source <source>: sets SRC (a checkout) and REF (the ref to read) and
# COMMIT (REF's full sha). On failure returns 1 with REASON set.
SRC="" REF="" COMMIT="" REASON=""
resolve_source() {
  local source="$1"
  if [ -d "$source" ]; then
    SRC="$(cd "$source" && pwd -P)"
    git -C "$SRC" rev-parse --git-dir >/dev/null 2>&1 || { REASON="not a git checkout: $source"; return 1; }
    if git -C "$SRC" remote get-url origin >/dev/null 2>&1; then
      git -C "$SRC" fetch --quiet origin >/dev/null 2>&1 || { REASON="fetch failed"; return 1; }
    fi
  else
    case "$source" in
      */*/*|/*|.*|*[!A-Za-z0-9_./-]*|*/|"") REASON="source not found: $source"; return 1 ;;
      */*) ;;
      *) REASON="source not found: $source"; return 1 ;;
    esac
    SRC="$WORK/clone-$$"
    gh repo clone "$source" "$SRC" -- --filter=blob:none --quiet >/dev/null 2>&1 \
      || { REASON="could not clone $source"; return 1; }
  fi
  if git -C "$SRC" rev-parse --verify -q 'origin/main^{commit}' >/dev/null 2>&1; then
    REF="origin/main"
  else
    REF="HEAD"
  fi
  COMMIT="$(git -C "$SRC" rev-parse --verify -q "$REF^{commit}")" || { REASON="no commits in $source"; return 1; }
  git -C "$SRC" rev-parse --verify -q "$COMMIT:crew" >/dev/null 2>&1 || { REASON="no crew/ folder in $source"; return 1; }
}

# local_edits <crew_dir> <commit>: files under <crew_dir> (except VERSION) that
# differ from crew/ at <commit> in $SRC (changed, added or deleted), relative
# to <crew_dir>, sorted, space-separated.
local_edits() {
  local dir="$1" commit="$2" upstream local_list
  upstream="$(git -C "$SRC" ls-tree -r "$commit" crew/ | sed 's|^[0-7]* blob \([0-9a-f]*\)	crew/\(.*\)$|\2 \1|')"
  local_list="$(
    cd "$dir" || exit 1
    find . -type f ! -path ./VERSION | sed 's|^\./||' | while IFS= read -r f; do
      printf '%s %s\n' "$f" "$(git hash-object --no-filters "$f")"
    done
  )"
  printf '%s\n%s\n' "$upstream" "$local_list" | grep -v '^$' | LC_ALL=C sort | uniq -u \
    | sed 's/ [0-9a-f]\{40\}$//' | LC_ALL=C sort -u | tr '\n' ' ' | sed 's/ $//'
}

short_sha() { printf '%s' "$1" | cut -c1-7; }

cmd_install() {
  local source="" project="" force=0 test_command="" have_test=0
  while [ $# -gt 0 ]; do
    case "$1" in
      --force) force=1; shift ;;
      --test-command) [ $# -ge 2 ] || usage; test_command="$2"; have_test=1; shift 2 ;;
      -*) usage ;;
      *)
        if [ -z "$source" ]; then source="$1"
        elif [ -z "$project" ]; then project="$1"
        else usage; fi
        shift ;;
    esac
  done
  [ -n "$source" ] && [ -n "$project" ] || usage
  [ -d "$project" ] || { echo "not a directory: $project" >&2; return 2; }
  project="$(cd "$project" && pwd -P)"
  resolve_source "$source" || { echo "crew: cannot read $source ($REASON)" >&2; return 1; }

  local crew="$project/.crew" old_commit="" edits="" base state
  if [ -d "$crew" ]; then
    old_commit="$(version_field "$crew" commit)"
    # Local edits are measured against the version that was installed; without
    # a usable VERSION, against what is about to be installed.
    base="$COMMIT"
    if [ -n "$old_commit" ] && git -C "$SRC" cat-file -e "$old_commit^{commit}" 2>/dev/null; then
      base="$old_commit"
    fi
    edits="$(local_edits "$crew" "$base")"
    if [ -n "$edits" ] && [ "$force" -eq 0 ]; then
      echo "local edits: $edits"
      return 0
    fi
  fi

  mkdir -p "$WORK/new" || return 1
  git -C "$SRC" archive "$COMMIT" crew | tar -x -C "$WORK/new" || { echo "crew: could not read crew/ from $source" >&2; return 1; }
  printf 'commit %s\n' "$COMMIT" > "$WORK/new/crew/VERSION" || return 1

  if [ ! -d "$crew" ]; then state="installed"
  elif [ "$old_commit" = "$COMMIT" ] && [ -z "$edits" ]; then state="unchanged"
  else state="updated"; fi

  # Swap the whole folder, so files gone upstream disappear.
  rm -rf "$project/.crew.old"
  [ ! -d "$crew" ] || mv "$crew" "$project/.crew.old" || return 1
  mv "$WORK/new/crew" "$crew" || return 1
  rm -rf "$project/.crew.old"

  echo "crew: $state $(short_sha "$COMMIT")"
  [ -z "$edits" ] || echo "local edits: $edits"
  if [ "$have_test" -eq 1 ]; then
    "$crew/scripts/crew-section.sh" install "$project" --test-command "$test_command"
  else
    "$crew/scripts/crew-section.sh" install "$project"
  fi
}

# cmd_check prints exactly one line and always returns 0.
cmd_check() {
  local project="" source=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --source) [ $# -ge 2 ] || { echo "crew: check unavailable (usage)"; return 0; }; source="$2"; shift 2 ;;
      -*) echo "crew: check unavailable (usage)"; return 0 ;;
      *) [ -z "$project" ] || { echo "crew: check unavailable (usage)"; return 0; }; project="$1"; shift ;;
    esac
  done
  [ -d "$project" ] || { echo "crew: check unavailable (not a directory: $project)"; return 0; }
  local crew="$project/.crew" old
  old="$(version_field "$crew" commit)"
  [ -n "$old" ] || { echo "crew: check unavailable (no .crew/VERSION)"; return 0; }

  if [ -z "$source" ]; then
    if [ -n "${CREW_SOURCE:-}" ]; then source="$CREW_SOURCE"
    elif git -C "$HOME/src/agent-crew" rev-parse --git-dir >/dev/null 2>&1; then source="$HOME/src/agent-crew"
    else source="${CREW_UPSTREAM:-$DEFAULT_UPSTREAM}"; fi
  fi
  resolve_source "$source" || { echo "crew: check unavailable ($REASON)"; return 0; }
  git -C "$SRC" cat-file -e "$old^{commit}" 2>/dev/null \
    || { echo "crew: check unavailable (unknown version $(short_sha "$old"))"; return 0; }

  local edits subjects
  edits="$(local_edits "$crew" "$old")"
  if [ -n "$edits" ]; then
    echo "crew: local edits $edits"
    return 0
  fi

  subjects="$(git -C "$SRC" log --reverse --format=%s "$old..$COMMIT" -- crew/)"
  if [ -z "$subjects" ]; then
    echo "crew: up to date $(short_sha "$old")"
    return 0
  fi
  echo "crew: update available $(short_sha "$COMMIT")"
  printf '%s\n' "$subjects" | sed 's/^/- /'
}

[ $# -ge 1 ] || usage
action="$1"
shift
case "$action" in
  install) cmd_install "$@" ;;
  check) cmd_check "$@" ;;
  *) usage ;;
esac
