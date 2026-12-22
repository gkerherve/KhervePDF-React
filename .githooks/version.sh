# KhervePDF-React — GPL-3.0-or-later. See LICENSE.
# Shared by the hooks: the version the commit being made should carry.
# kPDF's version is its commit count: the commit being made is number
# `git rev-list --count HEAD` + 1, plus KPDF_BASE. Sourced, not run.

# The Python KhervePDF had reached 96 commits (its v0.80) when this rewrite
# took over, so the numbers carry on from there: the first commit is v97.
KPDF_BASE=96
KPDF_BASE_FROM=1

# The number of the commit that is the Cth of the branch.
kpdf_number() {
  if [ "$1" -ge "$KPDF_BASE_FROM" ]; then echo $(($1 + KPDF_BASE)); else echo "$1"; fi
}

kpdf_git_dir() { git rev-parse --git-dir; }

# The command line of the git process that runs this hook (macOS / Linux
# `ps`; Git for Windows has /proc).
kpdf_parent_args() {
  ps -o args= -p "$PPID" 2>/dev/null || tr '\0' ' ' < "/proc/$PPID/cmdline" 2>/dev/null
}

# `git commit --amend` replaces HEAD instead of adding a commit.
kpdf_is_amend() {
  case " $(kpdf_parent_args) " in *" --amend "*|*" --amend="*) return 0 ;; esac
  return 1
}

kpdf_in_rebase() {
  d=$(kpdf_git_dir)
  [ -d "$d/rebase-merge" ] || [ -d "$d/rebase-apply" ]
}

kpdf_next_version() {
  if ! git rev-parse -q --verify HEAD >/dev/null; then kpdf_number 1; return; fi
  if kpdf_is_amend; then
    # The amended commit takes HEAD's place, so it keeps HEAD's number.
    kpdf_number "$(git rev-list --count HEAD)"
    return
  fi
  d=$(kpdf_git_dir)
  if [ -f "$d/MERGE_HEAD" ]; then
    # A merge commit counts the merged branch's commits too.
    n=$(git rev-list --count HEAD $(cat "$d/MERGE_HEAD"))
  else
    n=$(git rev-list --count HEAD)
  fi
  kpdf_number $((n + 1))
}
