#!/bin/bash
# crew-usage.sh            one line per agent: how much of its subscription
#                          limits is left, as far as can be read without
#                          spending anything.
# crew-usage.sh check gemini
#                          exit 1 and print "limit reached (<window>, resets
#                          <time>)" when a Gemini limit is used up; exit 0
#                          otherwise, unknown included (crew-run.sh then says
#                          "unavailable: gemini (limit reached, ...)").
#
# Sources, all read-only:
#   gemini  `agy usage` (the Gemini Models rows: 5-hour and weekly, % left).
#   codex   the newest Codex session log under ${CODEX_HOME:-~/.codex}/sessions,
#           which Codex writes after each run (5-hour and weekly % used, credits).
#           It is as of the last Codex run. Codex is never blocked here: past a
#           limit its runs use the plan's credits.
#   claude  no headless reading: see /usage in Claude Code.
# Times are local. Compatible with macOS /bin/bash 3.2 and Linux bash 5.x.

# when <iso|epoch>: a local time, "HH:MM" today, else "Mon HH:MM"
when() {
  perl -MTime::Piece -e '
    my $v = $ARGV[0]; my $e;
    if ($v =~ /^\d+$/) { $e = $v }
    else { my $t = eval { Time::Piece->strptime(substr($v, 0, 19), "%Y-%m-%dT%H:%M:%S") }; exit 0 unless $t; $e = $t->epoch }
    my $l = localtime($e); my $n = localtime;
    print $l->ymd eq $n->ymd ? $l->strftime("%H:%M") : $l->strftime("%a %H:%M");
  ' "$1" 2>/dev/null
}

# gemini_rows: "<window>\t<percent left>\t<reset>" per Gemini limit
gemini_rows() {
  command -v agy >/dev/null 2>&1 || return 1
  # bounded: a hung agy must not hold up crew-run (perl's alarm survives exec)
  perl -e 'alarm 15; exec { "agy" } "agy", "usage" or exit 127' < /dev/null 2>/dev/null | awk -F'\t' '
    $1 == "Gemini Models" && $3 ~ /^[0-9]+%$/ {
      w = ($2 ~ /Five Hour/) ? "5-hour" : (($2 ~ /Weekly/) ? "weekly" : "")
      if (w != "") { sub(/%/, "", $3); print w "\t" $3 "\t" $4 }
    }'
}

gemini_line() {
  local rows w left reset parts=""
  rows="$(gemini_rows)"
  [ -n "$rows" ] || { echo "gemini: unknown (agy usage gave nothing)"; return 0; }
  while IFS="$(printf '\t')" read -r w left reset; do
    parts="$parts${parts:+, }$left% of $w left"
    [ -n "$reset" ] && parts="$parts (resets $(when "$reset"))"
  done <<EOF
$rows
EOF
  echo "gemini: $parts"
}

check_gemini() {
  local rows w left reset
  rows="$(gemini_rows)" || return 0
  while IFS="$(printf '\t')" read -r w left reset; do
    if [ -n "$left" ] && [ "$left" -le 0 ]; then
      if [ -n "$reset" ]; then echo "limit reached ($w, resets $(when "$reset"))"
      else echo "limit reached ($w)"; fi
      return 1
    fi
  done <<EOF
$rows
EOF
  return 0
}

# codex_limits: the last rate_limits object in the newest Codex session log
# that has one (of the 5 newest logs)
codex_limits() {
  local dir="${CODEX_HOME:-$HOME/.codex}/sessions" f l
  [ -d "$dir" ] || return 1
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    l="$(grep '"rate_limits"' "$f" 2>/dev/null \
      | jq -c '.. | objects | select(has("rate_limits")) | .rate_limits | select(type == "object")' 2>/dev/null \
      | tail -n 1)"
    [ -n "$l" ] && { printf '%s\n' "$l"; return 0; }
  done <<EOF
$(perl -MFile::Find -e '
    my @f;
    find(sub { push @f, [$File::Find::name, (stat $_)[9]] if /\.jsonl$/ }, $ARGV[0]);
    print map { "$_->[0]\n" } grep { defined } (sort { $b->[1] <=> $a->[1] } @f)[0 .. 4];' "$dir" 2>/dev/null)
EOF
  return 1
}

codex_line() {
  local l now
  l="$(codex_limits)"
  [ -n "$l" ] || { echo "codex: unknown (no Codex session log with limits yet)"; return 0; }
  now="$(date +%s)"
  printf '%s' "$l" | jq -r --argjson now "$now" '
    def win($x; $name):
      if $x == null then empty
      elif ($x.resets_at // 0) > 0 and $x.resets_at < $now then "\($name) reset since"
      else "\(100 - ($x.used_percent // 0) | floor)% of \($name) left@\($x.resets_at // "")" end;
    [win(.primary; "5-hour"), win(.secondary; "weekly")] | .[]' \
  | while IFS= read -r part; do
      case "$part" in
        *@) printf '%s\n' "${part%@}" ;;
        *@*) printf '%s (resets %s)\n' "${part%@*}" "$(when "${part##*@}")" ;;
        *) printf '%s\n' "$part" ;;
      esac
    done | awk '{ printf "%s%s", (NR > 1 ? ", " : ""), $0 } END { print "" }' | {
      read -r parts
      credits="$(printf '%s' "$l" | jq -r 'if .credits.has_credits == true then "has credits (runs past a limit use them)" else empty end')"
      echo "codex: ${parts:-limits unknown}${credits:+, $credits}; as of the last Codex run"
    }
}

case "$1" in
  "")
    gemini_line
    codex_line
    echo "claude: not readable headless (see /usage in Claude Code)"
    ;;
  check)
    case "$2" in
      gemini) check_gemini; exit $? ;;
      claude|codex) exit 0 ;;
      *) echo "usage: crew-usage.sh [check gemini]" >&2; exit 2 ;;
    esac
    ;;
  *) echo "usage: crew-usage.sh [check gemini]" >&2; exit 2 ;;
esac
