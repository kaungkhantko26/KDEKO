#!/bin/bash
# Prints the CHANGELOG.md section for a version (e.g. 0.1.7), without its heading.
# Used as the GitHub release notes, which the Mac app shows in its update window.
set -euo pipefail
version=${1#v}
awk -v v="$version" '
  /^## / { if (found) exit; if ($2 == v) { found = 1; next } }
  found { print }
' "${2:-CHANGELOG.md}" | sed -e '/./,$!d' | sed -e ':a' -e '/^\n*$/{$d;N;ba' -e '}' \
  | sed -e 's/\*\*//g' -e 's/`//g'
# Bold and code marks are dropped: older KDEKO versions show these notes as plain text.
