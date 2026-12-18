#!/usr/bin/env bash
# Opens claiming for a wave: adds 'status: available' to every open, unassigned issue labelled 'wave: N'.
# Safe to run twice: an issue that already has the label is only listed again.
# Needs only the GitHub CLI (gh) and Bash 3.2 or newer.
set -euo pipefail

number_pattern='^[1-9][0-9]*$'

usage() {
  printf 'Usage: %s <wave-number>\n' "${0##*/}" >&2
  exit 2
}

[[ $# -eq 1 && "$1" =~ $number_pattern ]] || usage
wave_label="wave: $1"
command -v gh >/dev/null 2>&1 || { printf 'GitHub CLI (gh) is required.\n' >&2; exit 1; }
gh auth status >/dev/null

# The paginated repository issues endpoint also returns pull requests.
rows=$(gh api --method GET --paginate 'repos/{owner}/{repo}/issues' \
  -f state=open -f labels="$wave_label" -F per_page=100 \
  --jq '.[] | select(.pull_request == null and (.assignees | length) == 0)
    | [.number, any(.labels[]; .name == "status: available"), .html_url, .title] | @tsv')

opened=0
already=0
while IFS=$'\t' read -r number available url title; do
  [[ -n "$number" ]] || continue
  if [[ "$available" == true ]]; then
    printf 'Already available #%s %s %s\n' "$number" "$title" "$url"
    already=$((already + 1))
  else
    gh issue edit "$number" --add-label 'status: available' >/dev/null </dev/null
    printf 'Opened #%s %s %s\n' "$number" "$title" "$url"
    opened=$((opened + 1))
  fi
done <<<"$rows"

if [[ $((opened + already)) -eq 0 ]]; then
  printf "No open, unassigned issues are labelled '%s'.\n" "$wave_label"
else
  printf "%s: %d opened, %d already available.\n" "$wave_label" "$opened" "$already"
fi
