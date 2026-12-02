#!/bin/sh
set -eu
umask 077

source_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
support_dir="$HOME/Library/Application Support/grwtsk-traffic"
agent_dir="$HOME/Library/LaunchAgents"
label=com.grwtsk.traffic
domain="gui/$(id -u)"
node_path=$(command -v node)
gh_path=$(command -v gh)
railway_path=$(command -v railway)

mkdir -p "$support_dir/scripts" "$agent_dir"
install -m 600 "$source_dir/../daily-traffic.mjs" "$support_dir/daily-traffic.mjs"
install -m 600 "$source_dir/publish-traffic.mjs" "$support_dir/scripts/publish-traffic.mjs"
temp_plist=$(mktemp "$agent_dir/.$label.XXXXXXXX")
trap 'rm -f "$temp_plist"' EXIT
cp "$source_dir/$label.plist" "$temp_plist"
plutil -replace ProgramArguments.0 -string "$node_path" "$temp_plist"
plutil -replace ProgramArguments.1 -string "$support_dir/scripts/publish-traffic.mjs" "$temp_plist"
plutil -replace EnvironmentVariables.PATH -string "$(dirname "$node_path"):$(dirname "$gh_path"):$(dirname "$railway_path"):/usr/bin:/bin:/usr/sbin:/sbin" "$temp_plist"
plutil -replace WorkingDirectory -string "$support_dir" "$temp_plist"
plutil -replace StandardErrorPath -string "$support_dir/publisher-errors.log" "$temp_plist"
plutil -lint "$temp_plist"

if launchctl print "$domain/$label" >/dev/null 2>&1; then
  launchctl bootout "$domain/$label"
fi
mv -f "$temp_plist" "$agent_dir/$label.plist"
launchctl enable "$domain/$label"
launchctl bootstrap "$domain" "$agent_dir/$label.plist"
