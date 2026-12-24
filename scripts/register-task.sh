#!/bin/bash
# 맥용 register-task.ps1: LaunchAgent 하나를 등록한다(맥이 잠자고 있었으면 깨어날 때 실행, 꺼져 있던 날은 건너뜀).
#   com.worty.daily 평일 12:00  node scripts/daily.mjs --no-text --no-image — DB 백업만
# 실행: bash scripts/register-task.sh   (시각: --at 08:30 · 지우기: --remove)
# 저장소는 문서·바탕화면·다운로드 밖 폴더에 둔다(맥이 자동 실행의 접근을 막음). node 를 옮기거나 버전 폴더가 바뀌면 다시 실행.
set -eu

label="com.worty.daily"
plist="$HOME/Library/LaunchAgents/$label.plist"
log="$HOME/Library/Logs/worty-daily.log"
at="12:00"
remove=0
while [ $# -gt 0 ]; do
  case "$1" in
    --remove) remove=1 ;;
    --at) at="${2:-}"; [ $# -gt 1 ] && shift ;;
    *) echo "모르는 옵션: $1" >&2; exit 1 ;;
  esac
  shift
done

if [ "$remove" = 1 ]; then
  launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
  rm -f "$plist"
  echo "removed: $label"
  exit 0
fi

[[ "$at" =~ ^([01]?[0-9]|2[0-3]):([0-5][0-9])$ ]] || { echo "--at 은 시:분 꼴(예: 12:00)" >&2; exit 1; }
hour=$((10#${BASH_REMATCH[1]}))
minute=$((10#${BASH_REMATCH[2]}))
root="$(cd "$(dirname "$0")/.." && pwd)"
node="$(command -v node)" || { echo "node 를 찾지 못함 — Node.js 설치 후 다시 실행" >&2; exit 1; }

xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }

days=""
for d in 1 2 3 4 5; do
  days="$days
    <dict><key>Weekday</key><integer>$d</integer><key>Hour</key><integer>$hour</integer><key>Minute</key><integer>$minute</integer></dict>"
done

mkdir -p "$(dirname "$plist")" "$(dirname "$log")"
cat > "$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key>
  <array>
    <string>$(xml "$node")</string>
    <string>scripts/daily.mjs</string>
    <string>--no-text</string>
    <string>--no-image</string>
  </array>
  <key>WorkingDirectory</key><string>$(xml "$root")</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>$(xml "$(dirname "$node"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin")</string></dict>
  <key>StartCalendarInterval</key>
  <array>$days
  </array>
  <key>StandardOutPath</key><string>$(xml "$log")</string>
  <key>StandardErrorPath</key><string>$(xml "$log")</string>
</dict>
</plist>
PLIST

launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$plist"
echo "registered: $label weekdays at $at ($root)"
