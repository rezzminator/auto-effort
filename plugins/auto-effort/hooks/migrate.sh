#!/bin/sh
# auto-effort was renamed thinking-harder. This shim, installed as auto-effort@professor, installs
# thinking-harder@professor at each scope it is installed at, moves the options saved for it to the new id, then
# uninstalls itself, through the claude CLI in the chat's own CLAUDE_CONFIG_DIR (inherited). The options move first
# because an uninstall deletes them. Each session start says what it did, or what failed with the commands to run by
# hand: a step that fails leaves the shim installed, so the next session tries and tells again. It acts on the user scope
# and on this project's installs; another project's are moved by a session there.

# say prints the hook's one systemMessage, the text escaped for JSON.
say() { printf '{"systemMessage": "%s"}\n' "$(printf '%s' "$1" | tr '\n\t' '  ' | tr -d '\000-\037\177' | sed 's/\\/\\\\/g; s/"/\\"/g')"; }
# scopes_of prints the scope of each install of plugin id $1 that `claude plugin list --json` ($2) names, in one line or
# many, without those whose "projectPath" is another project: an install's fields end where the next "id" starts.
scopes_of() { printf '%s\n' "$2" | here=$here awk -v id="$1" '
  function field(name) { return match(e, "\"" name "\": *\"[^\"]*\"") ? substr(e, RSTART + length(name) + 3, RLENGTH - length(name) - 3) : "" }
  function value(v) { sub(/^ *"/, "", v); sub(/"$/, "", v); return v }
  { all = all $0 " " }
  END {
    n = split(all, install, /"id": *"/)
    for (i = 2; i <= n; i++) {
      e = install[i]
      if (index(e, id "\"") != 1) continue
      path = value(field("projectPath"))
      if (path == "" || path == ENVIRON["here"]) print value(field("scope"))
    }
  }'; }
# move_options renames the key of the options saved in the user settings from the old id to the new one, the file
# replaced whole (through a symlink, to its target). Nothing to move is success. Where the new id has options of its own the
# old ones go to $kept, which outlives the uninstall: the plugin reads each option it has not from any auto-effort@ key.
move_options() {
  f=${CLAUDE_CONFIG_DIR:-${HOME:-}/.claude}/settings.json
  [ -f "$f" ] || return 0
  grep -q "\"$old\"[[:space:]]*:[[:space:]]*{" "$f" || return 0
  to=$new
  ! grep -q "\"$new\"[[:space:]]*:[[:space:]]*{" "$f" || to=$kept
  if [ -L "$f" ]; then f=$(readlink -f "$f") || return 1; fi
  tmp=$f.thinking-harder.$$
  cp -p "$f" "$tmp" && sed "s/\"$old\"\([[:space:]]*:[[:space:]]*{\)/\"$to\"\1/" "$f" > "$tmp" && mv "$tmp" "$f" || { rm -f "$tmp"; return 1; }
}

old=auto-effort@professor new=thinking-harder@professor kept=auto-effort@before-rename
here=${CLAUDE_PROJECT_DIR:-$PWD}
cd "$here" || exit 1
by_hand() { printf 'claude plugin install %s --scope %s; claude plugin uninstall %s --scope %s' "$new" "$1" "$old" "$1"; }
if ! list=$(claude plugin list --json 2>&1); then
  say "auto-effort is now thinking-harder, but listing the installed plugins failed ($(printf '%s' "$list" | head -n 1)). Run by hand: $(by_hand user), then /reload-plugins."
  exit 0
fi
scopes=$(scopes_of "$old" "$list") have=$(scopes_of "$new" "$list")
if [ -z "$scopes" ] && [ -n "$have" ]; then # moved already: this chat still runs the shim after a /clear or a compaction
  say "auto-effort is now thinking-harder (Thinking Harder): run /reload-plugins to load it."
  exit 0
fi
listed=$scopes
[ -n "$scopes" ] || scopes=user # loaded but not listed (a --plugin-dir copy): the user scope is the default install
done_msg='' fail_msg=''
for scope in $scopes; do
  case " $(printf '%s ' $have)" in
    *" $scope "*) ;;
    *) if ! out=$(claude plugin install "$new" --scope "$scope" 2>&1); then
         fail_msg="$fail_msg installing $new at scope $scope failed ($(printf '%s' "$out" | tail -n 1)); run by hand: $(by_hand "$scope")."
         continue
       fi ;;
  esac
  if ! out=$(move_options 2>&1); then
    fail_msg="$fail_msg $new is installed at scope $scope, but moving your $old options to it failed ($(printf '%s' "$out" | tail -n 1)), so $old stays: rename that key under pluginConfigs in your settings.json, then run: claude plugin uninstall $old --scope $scope."
    continue
  fi
  if [ -z "$listed" ]; then done_msg="$done_msg $new is installed at scope $scope."
  elif out=$(claude plugin uninstall "$old" --scope "$scope" 2>&1); then
    done_msg="$done_msg $new is installed at scope $scope and $old removed."
  else
    fail_msg="$fail_msg $new is installed at scope $scope, but removing $old failed ($(printf '%s' "$out" | tail -n 1)); run by hand: claude plugin uninstall $old --scope $scope."
  fi
done
if [ -n "$fail_msg" ]; then
  say "auto-effort is now thinking-harder.$done_msg$fail_msg Then run /reload-plugins."
else
  say "auto-effort is now thinking-harder (Thinking Harder):$done_msg Run /reload-plugins to load it; rename any AUTO_EFFORT_* variable to THINKING_HARDER_*."
fi
