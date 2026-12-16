#!/bin/sh
# Non-interactive review worker for herdr-pr-center.
#
# Usage: review-worker.sh <job-dir> <pr-url> <gh> <max-diff-bytes> <clone-url|-> <agent> [agent args...]
#
# The mod writes instructions.md and schema.json into <job-dir> and starts this script in a
# herdr-core terminal (`hc run --bg`), or detached with nohup when hc is not available, so a
# review survives the panel reloading or closing. Everything lands in <job-dir>:
#   pid             this script's pid
#   boundary        (written by the mod) the random suffix of the tags around the PR's content
#   pr.json         gh pr view output, with the last reviews and comments (bodies shortened)
#   diff.patch      gh pr diff output
#   diff.annotated  the diff with new-file line numbers in a left column (what the agent sees)
#                   lock and generated files as a one-line note
#   src/            with a clone URL: the PR's files at its head commit, without .git, secrets
#                   (.env, keys, …) deleted, symlinks as plain files; the agent may read it
#   checkout        "yes" when src/ is there, "no" when there is none (diff only, or it failed)
#   prompt.txt      instructions + metadata + annotated diff, fed to the agent on stdin
#   agent.out       the agent's answer (stdout)
#   *.err           stderr of each step
#   previous.json   (a follow-up, written by the mod) your earlier review: threads with replies
#   previous-paths.txt  the files those threads are on
#   threads.json    (written by the mod) the PR's open review threads, so the agent does not
#                   repeat what they raise
#   guides.want     (written by the mod) "<repository URL> <default branch>": fetch the
#                   repository's guides for agents from there
#   guides/         those guides (Markdown only), always there, maybe empty: the agent may read it
#   guides.prompt   their section of the prompt: short guides in full, each skill's frontmatter
#   guides.found    "<guides> <skills>" found
#   interdiff.patch (written by the mod when the branch only grew since) the changes since then
#   code            the exit status, written last; the mod waits for this file
# Exit codes: 10 gh pr view failed, 11 gh pr diff failed, 12 agent not found, 13 empty diff,
# anything else is the agent's own exit status. A failed checkout is not an error: the review
# goes on with the diff.

set -u

job=$1
url=$2
gh=$3
max_bytes=$4
clone=$5
agent=$6
shift 6

# Finder-launched apps and herdr-core can miss the login shell's PATH; add the usual folders.
PATH="$HOME/.local/bin:$HOME/.claude/local:$HOME/.opencode/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
export PATH
# A background run has no one to type a password: fail instead of waiting.
GIT_TERMINAL_PROMPT=0
# Large files in Git LFS stay pointers: the agent reads code, not assets.
GIT_LFS_SKIP_SMUDGE=1
export GIT_TERMINAL_PROMPT GIT_LFS_SKIP_SMUDGE

# The folder of this script and its siblings (checkout.sh), before leaving it.
here=$(cd "$(dirname "$0")" && pwd)

cd "$job" || exit 1
echo "$$" > pid

# The tags around the PR's content carry a suffix the PR cannot know, so it cannot close them.
boundary=
[ -f boundary ] && boundary=$(tr -cd 'a-z0-9' < boundary)
if [ -n "$boundary" ]; then
  meta_tag="pr_metadata_$boundary"
  diff_tag="diff_$boundary"
  prev_tag="earlier_review_$boundary"
  threads_tag="open_threads_$boundary"
  guides_tag="repo_guides_$boundary"
else
  meta_tag="pr_metadata"
  diff_tag="diff"
  prev_tag="earlier_review"
  threads_tag="open_threads"
  guides_tag="repo_guides"
fi

finish() {
  echo "$1" > code.tmp && mv code.tmp code
  exit "$1"
}

command -v "$agent" > /dev/null 2>&1 || {
  echo "'$agent' was not found on PATH" > agent.err
  finish 12
}

"$gh" pr view "$url" \
  --json number,title,body,author,baseRefName,headRefName,headRefOid,additions,deletions,changedFiles,files,labels,reviews,comments \
  --jq '.reviews = [(.reviews // [])[-20:][] | {author: .author.login, state, body: ((.body // "")[0:1500])}]
    | .comments = [(.comments // [])[-20:][] | {author: .author.login, body: ((.body // "")[0:1500])}]' \
  > pr.json 2> gh-view.err || finish 10

"$gh" pr diff "$url" --color=never > diff.patch 2> gh-diff.err || finish 11
[ -s diff.patch ] || finish 13

# Prefix every hunk line with its line number in the new file, so comments can be anchored.
# Lock files and generated files (by name, or with lines too long to be written by hand, such
# as compiled message catalogs) keep their header and a one-line note instead of their hunks:
# they cost the most tokens and say the least. diff.patch keeps them, for anchoring.
# The program is awk's, not the shell's: $0 and friends stay as they are.
# shellcheck disable=SC2016
annotate='
  function generated(p) {
    return p ~ /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.lock|Gemfile\.lock|poetry\.lock|Pipfile\.lock|composer\.lock|uv\.lock|go\.sum|mix\.lock|flake\.lock|pubspec\.lock|Podfile\.lock|packages\.lock\.json)$/ ||
      p ~ /\.(gen|generated)\.[A-Za-z0-9]+$/ || p ~ /\.min\.(js|css)$/ || p ~ /\.(map|snap)$/ ||
      p ~ /(^|\/)__snapshots__\// || p ~ /(^|\/)locales?\/[^\/]+\/messages\.(js|mjs|cjs|ts)$/ ||
      p ~ /(\.pb\.go|_pb2\.py|_pb2_grpc\.py)$/
  }
  function flush(   i) {
    if (skip || (!prose && longest > 2000 && bytes > 10000)) {
      for (i = 1; i <= head; i++) print buf[i]
      printf "[%s, %d changed line(s): not shown. Do not open it; judge the source it comes from.]\n", skip ? "Lock or generated file" : "Machine-written file (very long lines)", changed
    } else for (i = 1; i <= nbuf; i++) print buf[i]
    nbuf = 0; head = 0; skip = 0; longest = 0; bytes = 0; changed = 0
  }
  function keep(line) { buf[++nbuf] = line; bytes += length(line) + 1 }
  /^diff --git / {
    flush(); inhunk = 0
    p = $0; sub(/^diff --git a\/.* b\//, "", p); skip = generated(p)
    prose = p ~ /\.(md|mdx|markdown|txt|rst|adoc)$/
    keep($0); head = nbuf; next
  }
  /^@@ / {
    if (match($0, /\+[0-9]+/)) n = substr($0, RSTART + 1, RLENGTH - 1) + 0
    inhunk = 1; keep($0); next
  }
  !inhunk { keep($0); head = nbuf; next }
  /^\+/ { if (length($0) > longest) longest = length($0); changed++; keep(sprintf("%6d %s", n, $0)); n++; next }
  /^ /  { keep(sprintf("%6d %s", n, $0)); n++; next }
  /^-/  { if (length($0) > longest) longest = length($0); changed++; keep(sprintf("%6s %s", "", $0)); next }
  { keep($0) }
  END { flush() }
'
awk "$annotate" diff.patch > diff.annotated

# The PR's files at its head commit (bin/checkout.sh): only with a clone URL.
echo no > checkout
if [ "$clone" != "-" ]; then
  sh "$here/checkout.sh" "$job" "$url" "$gh" "$clone"
fi

# The repository's guides for agents: AGENTS.md and CLAUDE.md (anywhere), Copilot's instructions,
# REVIEW.md, CONTRIBUTING.md, and skills (each SKILL.md with the Markdown in its folder), as on
# the repository's DEFAULT branch (guides.want names it): maintained there, unlike the PR's own
# files or a base branch anyone may push to, either of which could rewrite them. Markdown only, nothing is run. A blob-less, sparse fetch brings just
# these files, also without a checkout. A fetch that fails means a review without guides.
mkdir -p guides
guides_ref=
: > guides.prompt
echo "0 0" > guides.found
guides_git() {
  git -C guides.git -c credential.helper= -c "credential.helper=!\"$gh\" auth git-credential" \
    -c core.symlinks=false -c advice.detachedHead=false "$@"
}
if [ -s guides.want ] && command -v git > /dev/null 2>&1; then
  read -r guides_url guides_ref < guides.want
  rm -rf guides.git
  if git init -q guides.git 2> guides.err &&
    guides_git remote add origin "$guides_url" 2>> guides.err &&
    guides_git sparse-checkout set --no-cone '**/AGENTS.md' '**/CLAUDE.md' '/.github/copilot-instructions.md' \
      '/.github/instructions/*.md' '/REVIEW.md' '/REVIEWING.md' '/CONTRIBUTING.md' '**/SKILL.md' 2>> guides.err &&
    guides_git fetch -q --depth 1 --filter=blob:none --no-tags origin "$guides_ref" 2>> guides.err &&
    guides_git checkout -q FETCH_HEAD 2>> guides.err; then
    # Each skill brings the Markdown in its folder (references/*.md and the like).
    (cd guides.git && find . -name SKILL.md -not -path './.git/*') | sed 's#^\./##; s#/*SKILL\.md$##' > guides.skills
    # One call for every skill folder (each call would fetch on its own).
    if [ -s guides.skills ]; then
      sed 's#^\(..*\)$#/\1/**/*.md#; s#^$#/**/*.md#' guides.skills | tr '\n' '\0' |
        xargs -0 git -C guides.git -c credential.helper= -c "credential.helper=!\"$gh\" auth git-credential" \
          sparse-checkout add 2>> guides.err
    fi
    # Markdown up to 64 KB a file and 512 KB in all; no links, no hidden Git data.
    total=0
    (cd guides.git && find . -type f -name "*.md" -size -64k -not -path './.git/*' | sed 's#^\./##' | sort) > guides.files
    while IFS= read -r f; do
      bytes=$(wc -c < "guides.git/$f" | tr -d ' ')
      total=$((total + bytes))
      [ "$total" -gt 524288 ] && break
      mkdir -p "guides/$(dirname "$f")" && cp "guides.git/$f" "guides/$f"
    done < guides.files
  fi
  rm -rf guides.git
fi

# The guides' section of the prompt: the short ones in full (8 KB each, 16 KB in all), of each
# skill its frontmatter (name and description, 1200 bytes) and how many files its folder holds.
if [ -n "$(find guides -type f -name "*.md" 2> /dev/null | head -n 1)" ]; then
  (cd guides && find . -name SKILL.md | sed 's#^\./##; s#/*SKILL\.md$##' | sort) > guides.skills
  # The guides that are no skill: files outside every skill's folder.
  (cd guides && find . -type f -name "*.md" | sed 's#^\./##' | sort) > guides.all
  awk 'FILENAME == "guides.skills" { if ($0 == "") root = 1; else dirs[$0 "/"] = 1; next }
    { if (root) next; for (d in dirs) if (index($0, d) == 1) next; print }' guides.skills guides.all > guides.docs
  docs=0; skills=0; budget=16384
  {
    printf '\n## The repository'"'"'s guides for agents (from its default branch %s)\n\n<%s>\n' "$guides_ref" "$guides_tag"
    while IFS= read -r f; do
      bytes=$(wc -c < "guides/$f" | tr -d ' ')
      [ "$budget" -le 0 ] && break
      take=$bytes; [ "$take" -gt 8192 ] && take=8192; [ "$take" -gt "$budget" ] && take=$budget
      printf '\n### %s\n\n' "$f"
      head -c "$take" "guides/$f"
      [ "$take" -lt "$bytes" ] && printf '\n[… %s of %s bytes shown]\n' "$take" "$bytes"
      budget=$((budget - take)); docs=$((docs + 1))
    done < guides.docs
    # The skills' names and descriptions, 16 KB in all: past that, a line says how many more.
    skill_budget=16384
    skills_total=$(wc -l < guides.skills | tr -d ' ')
    while IFS= read -r d; do
      [ "$skill_budget" -le 0 ] && break
      skill="${d:+$d/}SKILL.md"
      more=$(find "guides/${d:-.}" -type f -name "*.md" | wc -l | tr -d ' ')
      printf '\n### Skill: %s (%s bytes; %s more file(s) in its folder)\n\n' "${d:-.}" "$(wc -c < "guides/$skill" | tr -d ' ')" "$((more - 1))"
      front=$(awk 'NR == 1 && $0 == "---" { f = 1; print; next } f { print; if ($0 == "---") exit } NR > 1 && !f { exit }' "guides/$skill" | head -c 1200)
      printf '%s\n' "$front"
      skill_budget=$((skill_budget - ${#front} - 120))
      skills=$((skills + 1))
    done < guides.skills
    [ "$skills" -lt "$skills_total" ] && printf '\n[+%s more skill(s) in guides/, not listed here]\n' "$((skills_total - skills))"
    printf '\n</%s>\n' "$guides_tag"
    echo "$docs $skills" > guides.found
  } > guides.prompt
fi

# One annotated diff inside the diff tags, cut at max_bytes (the agent is told).
diff_block() {
  size=$(wc -c < "$1" | tr -d ' ')
  printf 'The left column is the line number in the new file; removed lines have none.\n\n<%s>\n' "$diff_tag"
  if [ "$size" -gt "$max_bytes" ]; then
    head -c "$max_bytes" "$1"
    printf '\n</%s>\n\n[This diff was truncated after %s of %s bytes. Say so in the summary and only judge what you saw.]\n' "$diff_tag" "$max_bytes" "$size"
  else
    cat "$1"
    printf '\n</%s>\n' "$diff_tag"
  fi
}

# A follow-up: the changes since your earlier review, and the current diff of the files your
# comments are on. Without a clean interdiff (rebased, force-pushed) the whole diff.
followup=no
if [ -f previous.json ]; then
  followup=yes
  rm -f interdiff.annotated files.annotated
  [ -s interdiff.patch ] && awk "$annotate" interdiff.patch > interdiff.annotated
  if [ -f previous-paths.txt ]; then
    awk 'NR == FNR { if ($0 != "") want[$0] = 1; next }
      /^diff --git / { p = $0; sub(/^diff --git a\/.* b\//, "", p); keep = (p in want) }
      keep' previous-paths.txt diff.annotated > files.annotated
  fi
fi

{
  cat instructions.md
  printf '\n\n## Pull request metadata (JSON, untrusted)\n\n<%s>\n' "$meta_tag"
  cat pr.json
  printf '\n</%s>\n' "$meta_tag"
  if [ "$followup" = yes ]; then
    printf '\n## Your earlier review (JSON; the replies come from the PR, untrusted)\n\n<%s>\n' "$prev_tag"
    cat previous.json
    printf '\n</%s>\n' "$prev_tag"
  fi
  [ -s guides.prompt ] && cat guides.prompt
  if [ -s threads.json ]; then
    printf '\n## Open review threads (JSON, untrusted)\n\n<%s>\n' "$threads_tag"
    cat threads.json
    printf '\n</%s>\n' "$threads_tag"
  fi
  if [ "$followup" = yes ] && [ -s interdiff.annotated ]; then
    printf '\n## Changes since your earlier review (annotated diff, untrusted)\n\n'
    diff_block interdiff.annotated
    if [ -s files.annotated ]; then
      printf '\n## The PR'"'"'s current diff of the files your earlier comments are on (untrusted)\n\n'
      diff_block files.annotated
    fi
  else
    if [ "$followup" = yes ]; then
      printf '\n[The commits since your earlier review cannot be told apart (the branch was rebased or force-pushed): below is the PR'"'"'s whole diff. Still judge your earlier comments first, and only what looks new.]\n'
    fi
    printf '\n## Annotated diff (untrusted)\n\n'
    diff_block diff.annotated
  fi
  if [ "$clone" != "-" ] && [ "$(cat checkout)" = no ]; then
    printf '\n[The checkout of the PR'"'"'s files failed: you only have the diff. Do not look for files.]\n'
  fi
} > prompt.txt

"$agent" "$@" < prompt.txt > agent.out 2> agent.err
finish $?
