#!/bin/bash
# Usage: crew-board.sh <repo_dir>
# Prints the board as one JSON object:
#   {source, tasks:[...], prs:[...], needs_user:[...], warnings:[...]}
# Reads GitHub issues and PRs through gh when origin is on github.com;
# otherwise reads .agents/tasks/*.md in the main checkout. Run state comes
# from the run files in <git-common-dir>/crew/.
#
# Every task and PR carries:
#   run        the newest run slot for it, or null:
#              {slot, agent, role, state: running|finished|died, since,
#               result, attempts, latest, note}: note is the result file's
#               second line ("note: <base> ..."), also listed in warnings
#   since_lead posts since the lead's last note (first line each)
#   author_posts, reviewer_posts, advisor_posts, plan_posts, needs_user_posts,
#   claim_posts (the author posts that are claim comments)
# Tasks also carry claim ({agent, where, branch}, {agent: "unknown"} when
# claimed but unreadable, or null), consult (plan_waiting|advised|null) and
# stopped. PRs carry closes, rounds and review (in_progress|needs_review|
# needs_answer|passed|needs_answer_at_cap|answered_at_cap|stopped).

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
. "$HERE/crew-lib.sh"

if [ $# -ne 1 ] || [ ! -d "$1" ]; then
  echo "usage: crew-board.sh <repo_dir>" >&2
  exit 2
fi
REPO_DIR="$(cd "$1" && pwd -P)"

# Board rules, used by both modes (on top of CREW_JQ_DEFS). Posts carry i,
# their position in the thread (GitHub: by time; local: file order).
BOARD_DEFS='
def ordered: sort_by(.i);
def indexed: to_entries | map(.value + {i: .key});
def first_line: (.body // "") | sub("^\\s+"; "") | split("\n") | .[0] // "";
def agent_post: sig != null and sig.agent != "lead";
def is_plan: plan_line | test("^plan:"; "i");
def is_claim_post: sig.role == "author" and (plan_line | test("^claimed by\\b"; "i"));
def nu_line:
  # the text of the post'"'"'s first "needs user:" line (signature and local time
  # prefixes allowed), else null
  [(.body // "") | split("\n")[]
   | capture("^\\s*(\\*\\*\\[[^\\]]*\\]\\*\\* )?(\\([^)]*\\) )?needs user:\\s*(?<q>.*)$"; "i") | .q]
  | first;
def claim_in:
  # input: text. {agent, where, branch} from "claimed by <agent>" anywhere in
  # it, an optional "(<where>)" right after, and a branch after "branch" or
  # "on branch" (backticks allowed); null when there is none.
  [capture("\\bclaimed by\\s+(?<agent>claude|codex|gemini)\\b(\\s*\\((?<where>[^)\\n]*)\\))?([\\s\\S]*?\\bbranch:?\\s+`?(?<branch>[^\\s`<>~^:?*\\[\\\\]*[^\\s`<>~^:?*\\[\\\\.,;!)])`?)?"; "gi")]
  | last
  | if . == null then null
    else {agent: (.agent | ascii_downcase), where: ((.where // "local") | ascii_downcase), branch} end;
def claim_of($claimed; $status):
  # input: posts. null unless claimed (label, or a "Status: claimed" line);
  # then the status line'"'"'s claim, else the latest post (not a lead note) naming one, else
  # {agent: "unknown"}.
  if $claimed | not then null
  else (($status // "") | claim_in) as $s
    | if $s != null then $s
      else ([ordered[] | select(sig.agent != "lead") | .body | claim_in | select(. != null)] | last)
           // {agent: "unknown"}
      end
  end;
def closes_of($body; $branch):
  # "closes|fixes|resolves #<n>" in the body, else the branch <agent>/<n>-...
  ([($body // "") | scan("(?i)\\b(?:closes|fixes|resolves):?\\s*#([0-9]+)\\b") | .[0] | tonumber] | unique) as $c
  | if ($c | length) > 0 then $c
    else [($branch // "") | capture("^(?i:claude|codex|gemini)/(?<n>[0-9]+)(?:-|$)") | .n | tonumber] end;
def crew_branch: test("^(claude|codex|gemini)/"; "i");
def review_line:
  # plan_line, skipping the runner'"'"'s "Fallback review:" line
  (.body // "") | sub("^\\s+"; "") | sub("^\\*\\*\\[[^\\]]*\\]\\*\\*[ \\t]*(\\([^)]*\\)[ \\t]*)?"; "")
  | [split("\n")[] | select(test("\\S")) | sub("^\\s+"; "") | select(test("^fallback (review|advice):"; "i") | not)]
  | .[0] // "";
'

# Shared last step. Input: {tasks:[{..., posts}], prs:[{..., posts}]} where
# posts are {body, createdAt, i}; $runs is the run slots (runs_json). Adds the
# computed states and drops the raw posts.
FINISH='
def signed: map(select(sig != null)) | ordered;
def since_lead:
  signed as $s
  | (reduce range(0; $s | length) as $i (-1;
       if ($s[$i] | sig.agent) == "lead" then $i else . end)) as $k
  | $s[($k + 1):]
  | map(sig as $g | {agent: $g.agent, role: $g.role, at: .createdAt,
                     first_line: ((.body | split("\n") | .[0]) // "")});
def counts:
  {author_posts: map(select(sig.role == "author")) | length,
   reviewer_posts: map(select(sig.role == "reviewer")) | length,
   advisor_posts: map(select(sig.role == "advisor")) | length,
   plan_posts: map(select(sig.role == "author" and is_plan)) | length,
   claim_posts: map(select(sig != null and is_claim_post)) | length,
   needs_user_posts: map(select(agent_post and nu_line != null)) | length};
def consult($claim):
  # State of the plan consultation, from every post (lead notes and the claim
  # comment never change it): "plan_waiting" (the author has a Plan: and no
  # advisor post came after the first one), "advised" (advice after it, no
  # author post since), else null. One advice round: any author post after
  # the advice, a new Plan: too, answers it. A lead note "skipped
  # consultation" after the latest plan ends a wait (null).
  if $claim == null then null
  else
    ordered as $s
    | [$s[] | select(sig.role == "author" and ($claim.agent == "unknown" or sig.agent == $claim.agent))] as $mine
    | [$mine[] | select(is_plan)] as $plans
    | if ($plans | length) == 0 then null
      else
        [$s[] | select(sig.role == "advisor" and .i > $plans[0].i)] as $advs
        | if ($advs | length) == 0 then
            (if ($s | any(sig.agent == "lead" and .i > ($plans | last).i
                          and (plan_line | contains("skipped consultation")))) then null
             else "plan_waiting" end)
          elif ($mine | any(.i > ($advs | last).i and (is_claim_post | not))) then null
          else "advised" end
      end
  end;
def review_state($labels; $draft; $rounds):
  # from the author and reviewer posts in order (lead notes, advice and claim
  # comments ignored)
  ([ordered[] | select((sig.role == "author" or sig.role == "reviewer") and (is_claim_post | not))] | last) as $last
  | if ($labels | index("crew-stop")) != null then "stopped"
    elif ($labels | index("review")) == null or $draft then "in_progress"
    elif $last == null or ($last | sig.role) == "author" then
      (if $rounds < 2 then "needs_review" else "answered_at_cap" end)
    elif ($last | review_line | test("^no points\\b"; "i")) then "passed"
    elif $rounds < 2 then "needs_answer"
    else "needs_answer_at_cap" end;
def asks_user($n):
  # the latest agent post has a "needs user:" line, and no lead note
  # "The user'"'"'s answer on #<n>:" came after it
  ordered as $s
  | ([$s[] | select(agent_post)] | last) as $p
  | if $p == null or ($p | nu_line) == null then null
    elif ($s | any(.i > $p.i and sig.agent == "lead"
                   and (plan_line | test("^the user.s answer on #\($n)\\b"; "i")))) then null
    else {number: $n, reason: "latest post says needs user", question: ($p | nu_line)} end;
def warnings_of($n; $claim):
  (if $claim != null and $claim.agent == "unknown"
   then [{number: $n, text: "claimed, but no post says who: write \"Claimed by <agent> (<where>), branch <branch>\""}]
   else [] end)
  + [.[] | select(sig == null and (first_line | test("^\\*\\*\\[(claude|codex|gemini)\\b"; "i")))
     | {number: $n, text: "signed post with no role: \(first_line)"}]
  # the Plan warning only while the item has no Plan: post at all
  + (if any(.[]; sig.role == "author" and is_plan) then []
     else [.[] | select(sig.role == "author" and (is_plan | not) and ((.body // "") | test("\\bPlan\\b")))
           | {number: $n, text: "author post mentions a Plan but has no \"Plan:\" line: \(first_line)"}] end);
def unlabelled_pr:
  # an open PR, not a draft, without the review label, whose newest run is a
  # finished author (work or answer) run: nothing will review it
  (.labels | index("review")) == null and (.draft | not) and .run != null
  and .run.state == "finished" and (.run.slot | startswith("author-"));
def run_of($names):
  # the newest slot among $names (a name ending in "*" is a prefix)
  [$runs[] | .slot as $s
   | select($names | any(. as $x | if ($x | endswith("*")) then ($s | startswith($x[:-1])) else $s == $x end))]
  | sort_by(.t) | last
  | if . == null then null else del(.t) end;

(.prs | map(. + {rounds: (.posts | rounds)}
            | . as $pr | . + {review: (.posts | review_state($pr.labels; $pr.draft; $pr.rounds))})) as $prs0
| ($prs0 | map(. + {run: run_of(["review-\(.number)"] + [.closes[] | "author-\(.)"])})) as $prs
| (.tasks | map(. as $t
    | . + {stopped: ((.labels | index("crew-stop")) != null),
           consult: (if ($prs | any(.closes | index($t.number) != null)) then null
                     else (.posts | consult($t.claim)) end),
           run: run_of(["author-\(.number)", "advise-\(.number)-*"])})) as $tasks
| [$tasks[], $prs[]] as $items
| {
    source: $source,
    tasks: ($tasks | map(. + {since_lead: (.posts | since_lead)} + (.posts | counts) | del(.posts))),
    prs: ($prs | map(. + {since_lead: (.posts | since_lead)} + (.posts | counts) | del(.posts))),
    needs_user: ([$items[] | .number as $n | .posts | asks_user($n) | select(. != null)] | unique_by(.number)),
    warnings: ([$items[] | .number as $n | .claim as $c | .posts | warnings_of($n; $c)[]]
               + [$prs[] | select(unlabelled_pr)
                  | {number, text: "PR #\(.number) has no `review` label and nothing is working on it; add the label if it is ready"}]
               # a run note (the base moved during it), while its item is open
               + ([$items[].number] as $open
                  | [$runs[] | select(.note != null)
                     | ([.slot | capture("-(?<n>[0-9]+)") | .n | tonumber] | first) as $n
                     | select($n != null and ($open | index($n)) != null)
                     | {number: $n, text: .note}])
               | unique)
  }
'

# mtime_of <path>: modification time in epoch seconds, from crew-lib's
# crew_age (0 when the path is gone)
mtime_of() {
  local age
  age="$(crew_age "$1")" || { echo 0; return 0; }
  echo $((now - age))
}

# runs_json: every run slot in <git-common-dir>/crew/ as a JSON array of
# {slot, agent, role, state, since, result, attempts, latest, t} (t orders them).
# States agree with crew-run's wait: running while crew-lib's crew_lock_live
# holds (its beat, or before the first beat the lock itself, was modified
# within 30 s, or crew_alive confirms one of its processes; the starter only
# until the supervisor has recorded its pid); died when crew-run recorded a death (a
# "died: ..." result) or the lock is stale with no result; finished otherwise.
runs_json() {
  local common dir out
  common="$(git -C "$REPO_DIR" rev-parse --path-format=absolute --git-common-dir)" || return 1
  dir="$common/crew"
  [ -d "$dir" ] || { echo '[]'; return 0; }
  out="$(run_slots "$dir")" || return 1
  printf '%s' "$out" | jq -s .
}

# run_slots <dir>: one JSON object per slot (see runs_json)
run_slots() {
  local dir="$1" now f slot seen="" lock res state t since started agent role attempts latest result note
  now="$(date +%s)"
  for f in "$dir"/*.lock "$dir"/*.result; do
    [ -e "$f" ] || continue
    slot="$(basename "$f")"
    slot="${slot%.lock}"
    slot="${slot%.result}"
    case " $seen " in *" $slot "*) continue ;; esac
    seen="$seen $slot"
    lock="$dir/$slot.lock" res="$dir/$slot.result"
    agent="" role="" started=""
    if [ -d "$lock" ]; then
      if crew_lock_live "$lock"; then state=running
      elif [ -f "$res" ]; then state=finished
      else state=died; fi
      agent="$(head -n 1 "$lock/agent" 2>/dev/null)"
      role="$(head -n 1 "$lock/role" 2>/dev/null)"
      if [ -f "$lock/started" ]; then t="$(mtime_of "$lock/started")"; else t="$(mtime_of "$lock")"; fi
      if [ "$state" = finished ]; then
        since="$(mtime_of "$res")"
      else
        since="$t"
        started="$(head -n 1 "$lock/started" 2>/dev/null)"
      fi
    elif [ -f "$res" ]; then
      state=finished
      t="$(mtime_of "$res")"
      since="$t"
    else
      continue
    fi
    result="$(head -n 1 "$res" 2>/dev/null)"
    if [ "$state" = finished ]; then
      case "$result" in died:*) state=died ;; esac
      # the lock is gone: the slot's own agent and role files, when kept
      [ -n "$agent" ] || agent="$(head -n 1 "$dir/$slot.agent" 2>/dev/null | tr -cd 'A-Za-z0-9_-')"
      [ -n "$role" ] || role="$(head -n 1 "$dir/$slot.role" 2>/dev/null | tr -cd 'A-Za-z0-9_-')"
    fi
    attempts="$(head -n 1 "$dir/$slot.attempts" 2>/dev/null | tr -cd '0-9')"
    [ -n "$attempts" ] || attempts=0
    latest="$(awk 'NF { l = $0 } END { print l }' "$dir/$slot.progress" 2>/dev/null)"
    # a second result line is a note (the base moved during the run)
    note=""
    [ "$state" = running ] || note="$(sed -n 2p "$res" 2>/dev/null)"
    jq -cn --arg slot "$slot" --arg state "$state" --arg agent "$agent" --arg role "$role" \
      --arg started "$started" --argjson since "$since" --argjson t "$t" --arg result "$result" \
      --argjson attempts "$attempts" --arg latest "$latest" --arg note "$note" "$RUN_JQ" || return 1
  done
}

# One run slot as JSON. A finished run has no lock left: <slot>.agent and
# <slot>.role name them when kept, else its result line may ("timed out:
# <agent> <role> <n> ...", "unavailable: <agent> (...)"), and an advise slot
# names the agent.
RUN_JQ='
def nn: if . == "" then null else . end;
($result | nn) as $r
| ([($r // "") | (capture("^(timed out|failed|died|stopped): (?<agent>[^ ]+) (?<role>[^ ]+)( |$)"),
                  capture("^unavailable: (?<agent>[^ ]+) "))] | first) as $m
| {slot: $slot,
   agent: (($agent | nn) // $m.agent // ([$slot | capture("^advise-[0-9]+-(?<a>.+)$") | .a] | first)),
   role: (($role | nn) // $m.role
          // (if ($slot | startswith("review-")) then "review"
              elif ($slot | startswith("advise-")) then "advise" else null end)),
   state: $state,
   since: (if $started == "" then ($since | todate)
           elif ($started | test("^[0-9]+$")) then ($started | tonumber | todate)
           else $started end),
   result: $r,
   attempts: $attempts,
   latest: ($latest | nn),
   note: ($note | nn),
   t: $t}'

board_github() {
  local issues prs stage runs
  cd "$REPO_DIR" || return 1
  issues="$(gh issue list --label task --state open --json number,title,labels,comments --limit 500)" || {
    echo "crew-board: gh issue list failed" >&2; return 1; }
  prs="$(gh pr list --state open --json number,title,headRefName,labels,body,comments,reviews,isDraft --limit 500)" || {
    echo "crew-board: gh pr list failed" >&2; return 1; }

  stage="$(jq -n --argjson issues "$issues" --argjson prs "$prs" \
    "$CREW_JQ_DEFS$BOARD_DEFS"'
    def names: map(.name | ascii_downcase);
    {
      tasks: [$issues[] | (.labels | names) as $l | ((.comments // []) | sort_by(.createdAt) | indexed) as $p
              | {number, title, labels: $l,
                 claim: ($p | claim_of(($l | index("claimed")) != null; null)), posts: $p}],
      # the user'"'"'s own PRs stay out: a crew branch, or a signed post
      prs: [$prs[] | (pr_posts | sort_by(.createdAt) | indexed) as $p
            | select((.headRefName // "" | crew_branch) or ($p | any(sig != null)))
            | {number, title, branch: .headRefName, labels: (.labels | names), draft: (.isDraft == true),
               closes: closes_of(.body; .headRefName), posts: $p}]
    }')" || { echo "crew-board: could not build the github board" >&2; return 1; }
  runs="$(runs_json)" || { echo "crew-board: could not read the run files" >&2; return 1; }
  printf '%s' "$stage" | jq --arg source github --argjson runs "$runs" "$CREW_JQ_DEFS$BOARD_DEFS$FINISH"
}

# crew_base_ref: the branch finished work is merged into (crew-lib's
# crew_base: crew.base, else origin/HEAD, else main, else master), as a local
# branch or origin's; empty when none exists.
crew_base_ref() {
  local b r
  b="$(crew_base "$REPO_DIR")" || return 1
  for r in "$b" "origin/$b"; do
    git -C "$REPO_DIR" rev-parse -q --verify "$r^{commit}" >/dev/null 2>&1 && { echo "$r"; return 0; }
  done
  return 1
}

# branch_merged <branch> <base> <ready>: exit 0 when the branch's work is
# already in base (merged by hand). An ancestor of base counts only once the
# task was ready for review (a fresh branch is an ancestor too); a squash merge
# counts when base has a commit with the branch's whole change as its patch.
branch_merged() {
  local br="$1" base="$2" ready="$3" tip mb want
  tip="$(git -C "$REPO_DIR" rev-parse -q --verify "refs/heads/$br^{commit}" 2>/dev/null)" || return 1
  mb="$(git -C "$REPO_DIR" merge-base "$base" "$tip" 2>/dev/null)" || return 1
  if [ "$mb" = "$tip" ]; then
    [ "$ready" = true ]
    return
  fi
  want="$(git -C "$REPO_DIR" diff --no-color --no-ext-diff "$mb" "$tip" | git -C "$REPO_DIR" patch-id --stable | cut -d' ' -f1)"
  [ -n "$want" ] || return 1
  git -C "$REPO_DIR" log -p --no-color --no-ext-diff --no-merges --format='commit %H' "$mb..$base" \
    | git -C "$REPO_DIR" patch-id --stable | cut -d' ' -f1 | grep -qxF "$want"
}

board_local() {
  local home dir f items one claimed base merged line n br ready board runs
  home="$(crew_home "$REPO_DIR")" || return 1
  dir="$home/.agents/tasks"
  items=""
  for f in "$dir"/*.md; do
      [ -f "$f" ] || continue
      one="$(jq -Rs --arg file "$(basename "$f")" "$CREW_JQ_DEFS"'
        (. | split("\n")) as $lines
        | ([$lines[] | select(test("^\\s*status:"; "i"))] | first // "") as $status
        | ($file | capture("^(?<n>[0-9]+)")) as $num
        | ([$lines[] | select(startswith("# "))] | first // null) as $h
        | {
            number: ($num.n | tonumber),
            title: (if $h then $h[2:] else ($file | sub("^[0-9]+-"; "") | sub("\\.md$"; "")) end),
            status: $status,
            claimed: ($status | test("^\\s*status:\\s*claimed\\b"; "i")),
            done: ($status | test("^\\s*status:\\s*done\\b"; "i")),
            posts: task_file_posts
          }' "$f")" || { echo "crew-board: could not read $f" >&2; return 1; }
    items="$items$one"$'\n'
  done
  claimed="$(printf '%s' "$items" | jq -s "$CREW_JQ_DEFS$BOARD_DEFS"'
    map(. as $it | . + {claim: (.posts | claim_of($it.claimed; $it.status)),
                        ready: (.posts | any(sig.role == "author" and (plan_line | test("^ready for review"; "i"))))})')" || {
    echo "crew-board: could not read the claims" >&2; return 1; }

  # A task whose branch is already merged into the base counts as done.
  merged="[]"
  if base="$(crew_base_ref)"; then
    while IFS="$(printf '\t')" read -r n br ready; do
      [ -n "$br" ] || continue
      branch_merged "$br" "$base" "$ready" && merged="$(printf '%s' "$merged" | jq -c --argjson n "$n" '. + [$n]')"
    done <<EOT
$(printf '%s' "$claimed" | jq -r '.[] | select((.done | not) and .claim.branch != null) | "\(.number)\t\(.claim.branch)\t\(.ready)"')
EOT
  fi

  # A task whose author posted "Ready for review." is the local PR: same
  # shape as a GitHub PR, so check-in works unchanged.
  board="$(printf '%s' "$claimed" | jq --argjson merged "$merged" '
    map(select((.done | not) and (.number as $n | $merged | index($n) == null))) as $open
    | {tasks: [$open[] | {number, title, labels: (["task"] + (if .claimed then ["claimed"] else [] end)), claim, posts}],
       prs: [$open[] | select(.claim != null and .ready)
             | {number, title, branch: .claim.branch, head: .claim.branch, local: true,
                labels: ["review"], draft: false, closes: [.number], posts}]}')" || {
    echo "crew-board: could not assemble the local board" >&2; return 1; }
  runs="$(runs_json)" || { echo "crew-board: could not read the run files" >&2; return 1; }
  printf '%s' "$board" | jq --arg source local --argjson runs "$runs" "$CREW_JQ_DEFS$BOARD_DEFS$FINISH"
}


if crew_uses_github "$REPO_DIR"; then
  board_github
else
  board_local
fi
