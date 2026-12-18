#!/usr/bin/env bash
# Creates one GitHub issue per Markdown draft in a folder and skips titles that are already open.
# Needs only the GitHub CLI (gh) and Bash 3.2 or newer.
set -euo pipefail

available_label='status: available'
wave_pattern='^wave: [0-9]+$'

usage() {
  printf '%s\n' \
    "Usage: ${0##*/} [--hold] <folder>" \
    '' \
    "  --hold  Create the issues without '$available_label', so nobody can claim them yet." \
    '          Open claiming later with scripts/open-wave.sh <N>.' >&2
  exit 2
}

hold=false
folder=''
for arg in "$@"; do
  case "$arg" in
    --hold) hold=true ;;
    -*) usage ;;
    *) [[ -z "$folder" ]] || usage; folder=$arg ;;
  esac
done
[[ -n "$folder" ]] || usage
[[ -d "$folder" ]] || { printf 'Not a directory: %s\n' "$folder" >&2; exit 2; }
command -v gh >/dev/null 2>&1 || { printf 'GitHub CLI (gh) is required.\n' >&2; exit 1; }
gh auth status >/dev/null

shopt -s nullglob
files=("$folder"/*.md)
[[ ${#files[@]} -gt 0 ]] || { printf 'No Markdown issue drafts found in %s\n' "$folder" >&2; exit 1; }

draft_title() {
  awk '
    NR == 1 && $0 == "---" { in_front_matter = 1; next }
    in_front_matter && $0 == "---" { exit }
    in_front_matter && /^title:[[:space:]]*/ {
      sub(/^title:[[:space:]]*/, "")
      sub(/^"/, "")
      sub(/"$/, "")
      print
      exit
    }
  ' "$1"
}

draft_labels() {
  awk '
    NR == 1 && $0 == "---" { in_front_matter = 1; next }
    in_front_matter && $0 == "---" { exit }
    in_front_matter && /^labels:[[:space:]]*$/ { in_labels = 1; next }
    in_labels && /^  - / {
      sub(/^  - /, "")
      sub(/^"/, "")
      sub(/"$/, "")
      print
      next
    }
    in_labels && !/^[[:space:]]*$/ { exit }
  ' "$1"
}

lowercase() {
  printf '%s\n' "$1" | tr '[:upper:]' '[:lower:]'
}

# Check every draft and collect its wave labels before the first write.
wave_labels=()
for file in "${files[@]}"; do
  [[ -n "$(draft_title "$file")" ]] || { printf 'Missing title in front matter: %s\n' "$file" >&2; exit 1; }
  [[ -n "$(draft_labels "$file")" ]] || { printf 'Missing labels in front matter: %s\n' "$file" >&2; exit 1; }
  while IFS= read -r label; do
    [[ "$label" =~ $wave_pattern ]] || continue
    seen=false
    for known in ${wave_labels[@]+"${wave_labels[@]}"}; do
      [[ "$known" == "$label" ]] && seen=true
    done
    $seen || wave_labels+=("$label")
  done < <(draft_labels "$file")
done

# GitHub label names are case-insensitive, so compare them that way before creating one.
for wave_label in ${wave_labels[@]+"${wave_labels[@]}"}; do
  existing=$(gh label list --search "$wave_label" --limit 1000 --json name --jq '.[].name')
  if lowercase "$existing" | grep -Fqx -- "$(lowercase "$wave_label")"; then
    printf 'Label exists: %s\n' "$wave_label"
  else
    printf 'Creating label: %s\n' "$wave_label"
    gh label create "$wave_label" --color BFD4F2 --description "Issues released together in ${wave_label}"
  fi
done

status_labels=()
if $hold; then
  printf "Holding: the issues are created without '%s'.\n" "$available_label"
else
  status_labels=(--label "$available_label")
fi

for file in "${files[@]}"; do
  title=$(draft_title "$file")
  labels=()
  while IFS= read -r label; do
    [[ -n "$label" && "$label" != "$available_label" ]] && labels+=(--label "$label")
  done < <(draft_labels "$file")

  open_titles=$(gh issue list --state open --search "in:title \"$title\"" --json title --jq '.[].title')
  if printf '%s\n' "$open_titles" | grep -Fqx -- "$title"; then
    printf 'Skipping existing open issue: %s\n' "$title"
    continue
  fi

  printf 'Creating issue: %s\n' "$title"
  url=$(awk '
    NR == 1 && $0 == "---" { in_front_matter = 1; next }
    in_front_matter && $0 == "---" { in_front_matter = 0; next }
    !in_front_matter { print }
  ' "$file" | gh issue create --title "$title" ${status_labels[@]+"${status_labels[@]}"} ${labels[@]+"${labels[@]}"} --body-file -)
  printf '%s\n' "$url"
done
