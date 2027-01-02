#!/bin/bash
# crew-section.sh install|remove|status <repo_dir> [--test-command "<cmd>"]
# Manages the agent-crew section in AGENTS.md and the CLAUDE.md import (agy reads AGENTS.md itself, so no GEMINI.md).

. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/crew-lib.sh"

START='<!-- agent-crew:start -->'
END='<!-- agent-crew:end -->'

usage() {
  echo "usage: crew-section.sh install|remove|status <repo_dir> [--test-command \"<cmd>\"]" >&2
  exit 2
}

[ $# -ge 2 ] || usage
action="$1"
repo="$2"
shift 2
test_command=""
have_test_command=0
while [ $# -gt 0 ]; do
  case "$1" in
    --test-command)
      [ $# -ge 2 ] || usage
      test_command="$2"; have_test_command=1; shift 2 ;;
    *) usage ;;
  esac
done
[ -d "$repo" ] || { echo "not a directory: $repo" >&2; exit 2; }
repo="$(cd "$repo" && pwd -P)"
agents="$repo/AGENTS.md"

# marker_state: "none", "ok", or why the markers are malformed. A marker counts
# only as a line of its own; a marker line with stray whitespace or a CR is
# malformed. A marker quoted inside other text is ignored.
marker_state() {
  [ -f "$agents" ] || { echo none; return 0; }
  awk -v s="$START" -v e="$END" '
    { t=$0; gsub(/^[ \t]+|[ \t\r]+$/, "", t) }
    (t==s || t==e) && $0!=t { loose=1 }
    $0==s { starts++ }
    $0==e { ends++; if (!starts) bad_order=1 }
    END {
      if (loose) print "marker not on its own line"
      else if (!starts && !ends) print "none"
      else if (!ends) print "missing end marker"
      else if (!starts) print "missing start marker"
      else if (bad_order || starts > 1 || ends > 1) print "markers out of order or duplicated"
      else print "ok"
    }' "$agents"
}

has_section() {
  [ "$(marker_state)" = ok ]
}

# Exit 1 with a message, leaving the file untouched, if the markers are not a
# well-formed start...end pair (in that order, each exactly once).
check_markers() {
  local result
  result="$(marker_state)"
  case "$result" in
    none|ok) return 0 ;;
    *) echo "AGENTS.md: malformed ($result)"; exit 1 ;;
  esac
}

# existing block text including markers
existing_block() {
  awk -v s="$START" -v e="$END" '$0==s{p=1} p{print} $0==e{p=0}' "$agents"
}

existing_test_line() {
  existing_block | grep '^Tests: ' | head -n 1
}

# Print the full new block (markers included) for the given Tests: value.
build_block() {
  local value="$1" tpl
  tpl="$(crew_root)/templates/agents-section.md"
  [ -f "$tpl" ] || { echo "missing template: $tpl" >&2; return 1; }
  echo "$START"
  while IFS= read -r line; do
    case "$line" in
      *'{{TEST_COMMAND}}'*) echo "Tests: $value" ;;
      *) printf '%s\n' "$line" ;;
    esac
  done < "$tpl"
  echo "$END"
}

# write_back <awk_status> <tmp>: copy tmp into AGENTS.md in place (follows a
# symlink, keeps the mode), then remove the temp files. On a failed rewrite the
# file is left alone and the script exits 1.
write_back() {
  local rc="$1" tmp="$2"
  [ "$rc" -eq 0 ] && cat "$tmp" > "$agents"
  rc=$?
  rm -f "$tmp" "$tmp.block"
  [ "$rc" -eq 0 ] || { echo "AGENTS.md: could not rewrite"; exit 1; }
}

install_section() {
  local value block tmp current
  check_markers
  if [ "$have_test_command" = 1 ]; then
    value="\`$test_command\`"
  else
    value=""
    if has_section; then
      value="$(existing_test_line | sed 's/^Tests: //')"
    fi
    [ -n "$value" ] || value="none recorded"
  fi
  block="$(build_block "$value")" || exit 1

  if [ ! -f "$agents" ]; then
    printf '%s\n' "$block" > "$agents"
    echo "AGENTS.md: installed"
  elif has_section; then
    current="$(existing_block)"
    if [ "$current" = "$block" ]; then
      echo "AGENTS.md: unchanged"
    else
      tmp="$(mktemp "$repo/.agents-md.XXXXXX")" || exit 1
      printf '%s\n' "$block" > "$tmp.block"
      awk -v s="$START" -v e="$END" -v bf="$tmp.block" '
        $0==s { while ((getline l < bf) > 0) print l; skip=1; next }
        skip && $0==e { skip=0; next }
        !skip { print }
      ' "$agents" > "$tmp"
      write_back $? "$tmp"
      echo "AGENTS.md: updated"
    fi
  else
    [ -s "$agents" ] && printf '\n' >> "$agents"
    printf '%s\n' "$block" >> "$agents"
    echo "AGENTS.md: installed"
  fi

  ensure_import "CLAUDE.md"
  ensure_local_board
  ensure_base
}

# ensure_base: when `git config crew.base` is unset, write the base crew_base
# finds (origin/HEAD, else main, else master; never the checked-out branch).
# It lives in .git/config, never committed.
ensure_base() {
  local b
  git -C "$repo" config --get crew.base >/dev/null 2>&1 && return 0
  b="$(crew_base "$repo")" || return 0
  git -C "$repo" config crew.base "$b" && echo "crew.base: $b"
}

ensure_import() {
  local name="$1" file="$repo/$1"
  if [ -e "$file" ] && [ "$file" -ef "$agents" ]; then
    echo "$name: unchanged (same file as AGENTS.md)"
    return
  fi
  if [ -f "$file" ] && grep -q 'AGENTS\.md' "$file"; then
    echo "$name: unchanged"
    return
  fi
  if [ -s "$file" ]; then
    printf '\n@AGENTS.md\n' >> "$file"
    echo "$name: updated"
  else
    printf '@AGENTS.md\n' > "$file"
    echo "$name: installed"
  fi
}

ensure_local_board() {
  crew_uses_github "$repo" && return 0
  local home
  home="$(crew_home "$repo")" || exit 1
  if [ -d "$home/.agents/tasks" ]; then
    echo "local board: exists"
  else
    mkdir -p "$home/.agents/tasks"
    echo "local board: created"
  fi
  if ! { [ -f "$repo/.gitignore" ] && grep -qx '\.agents/' "$repo/.gitignore"; }; then
    if [ -s "$repo/.gitignore" ] && [ -n "$(tail -c 1 "$repo/.gitignore")" ]; then
      printf '\n' >> "$repo/.gitignore"
    fi
    echo '.agents/' >> "$repo/.gitignore"
  fi
}

remove_section() {
  check_markers
  if ! has_section; then
    echo "AGENTS.md: absent"
    return
  fi
  local tmp
  tmp="$(mktemp "$repo/.agents-md.XXXXXX")" || exit 1
  # Drop the block and the blank line(s) install put before it.
  awk -v s="$START" -v e="$END" '
    $0==s { blanks=0; skip=1; next }
    skip { if ($0==e) skip=0; next }
    $0=="" { blanks++; next }
    { while (blanks > 0) { print ""; blanks-- } print }
  ' "$agents" > "$tmp"
  write_back $? "$tmp"
  echo "AGENTS.md: removed"
}

case "$action" in
  install) install_section ;;
  remove) remove_section ;;
  status)
    case "$(marker_state)" in
      ok) echo "opted-in" ;;
      none) echo "not opted-in" ;;
      *) echo "malformed ($(marker_state))" ;;
    esac ;;
  *) usage ;;
esac
