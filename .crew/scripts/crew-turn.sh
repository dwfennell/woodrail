#!/bin/bash
# One independent text response. The caller owns history and turn ordering.
set -euo pipefail
case "${1:-}" in
  claude|gemini|codex) agent=$1 ;;
  *) echo 'usage: crew-turn.sh claude|gemini|codex [--image FILE.png] < prompt' >&2; exit 2 ;;
esac
model=$(git config --get "crew.model.$agent" || :)
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
cat > "$dir/input"
grep -q '[^[:space:]]' "$dir/input" || { echo 'empty prompt' >&2; exit 2; }
image_flags=()
claude_input=()
gemini_note='Answer using only the input. No tools.'
if [ "$#" -ne 1 ]; then
  if [ "$#" -ne 3 ] || [ "$2" != --image ] || [ ! -s "$3" ]; then
    echo 'expected --image FILE.png' >&2
    exit 2
  fi
  cp -- "$3" "$dir/preview.png"
  image_flags=(--image preview.png)
  gemini_note='Use view_file on preview.png in your current directory to see the supplied image. No other files or commands.'
  if [ "$agent" = claude ]; then
    claude_input=(--input-format stream-json --output-format stream-json --verbose)
    base64 < "$dir/preview.png" | tr -d '\n' > "$dir/b64"
    jq -n -c --rawfile prompt "$dir/input" --rawfile b64 "$dir/b64" \
      '{type:"user",message:{role:"user",content:[{type:"image",source:{type:"base64",media_type:"image/png",data:$b64}},{type:"text",text:$prompt}]}}' > "$dir/request"
    mv "$dir/request" "$dir/input"
  fi
fi
cd "$dir"

flags=()
if [ -n "$model" ]; then flags=(--model "$model"); fi
case "$agent" in
  claude)
    claude -p ${claude_input[@]+"${claude_input[@]}"} --tools '' --no-session-persistence --strict-mcp-config ${flags[@]+"${flags[@]}"} <input >reply
    if [ -f preview.png ]; then
      jq -er 'select(.type=="result" and .is_error==false) | .result | strings' reply >parsed
      mv parsed reply
    fi ;;
  gemini)
    agy --model "${model:-gemini-4-neon-medium}" --disable-slash-commands \
      --settings '{"permissions":{"deny":["write_file(*)","command(*)"]}}' \
      --output-format json -p "$gemini_note
$(cat input)" </dev/null >result
    jq -er 'select(.status=="SUCCESS") | .response | strings' result >reply ;;
  codex)
    codex exec ${image_flags[@]+"${image_flags[@]}"} --skip-git-repo-check --ephemeral -s read-only ${flags[@]+"${flags[@]}"} -o reply - <input >&2 ;;
esac
grep -q '[^[:space:]]' reply || { echo 'empty reply' >&2; exit 1; }
cat reply
