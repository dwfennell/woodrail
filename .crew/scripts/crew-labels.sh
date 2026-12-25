#!/bin/bash
# Usage: crew-labels.sh <repo_dir>
# Creates the four crew labels that are missing; existing ones (any letter
# case, as GitHub compares names) are left alone.
# Prints "<label>: created|exists" per label.

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
. "$HERE/crew-lib.sh"

if [ $# -ne 1 ] || [ ! -d "$1" ]; then
  echo "usage: crew-labels.sh <repo_dir>" >&2
  exit 2
fi
cd "$1" || exit 1

if ! crew_uses_github .; then
  echo "labels: skipped (local mode or no github remote)"
  exit 0
fi

existing="$(gh label list --json name --limit 200)" || {
  echo "crew-labels: gh label list failed" >&2
  exit 1
}

# name|color|description
LABEL_SPECS='task|0e8a16|A unit of work the crew can claim
claimed|fbca04|An agent has claimed this task
review|1d76db|Pull request is awaiting review
crew-stop|d73a4a|Crew work on this item is stopped'

printf '%s\n' "$LABEL_SPECS" | while IFS='|' read -r name color desc; do
  if printf '%s' "$existing" | jq -e --arg n "$name" 'any(.[]; (.name | ascii_downcase) == $n)' >/dev/null; then
    echo "$name: exists"
  elif gh label create "$name" --color "$color" --description "$desc" >/dev/null; then
    echo "$name: created"
  else
    echo "crew-labels: could not create $name" >&2
    exit 1
  fi
done
