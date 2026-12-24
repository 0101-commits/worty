#!/bin/bash
# 시뮬레이터에 견본 자료로 앱을 띄워 화면을 찍는다 → shots/*.png. 로그인이나 서버 없이 된다.
# 쓰는 법: tools/shots.sh [화면 이름 ...]
set -e
cd "$(dirname "$0")/.."
SCREENS=("$@"); [ $# -eq 0 ] && SCREENS=(login today session words word records settings)
mkdir -p build shots
[ -d Worty.xcodeproj ] || ./setup.sh --no-open
if ! xcodebuild -project Worty.xcodeproj -scheme Worty -configuration Debug -sdk iphonesimulator \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath build CODE_SIGNING_ALLOWED=NO build > build/build.log 2>&1; then
  grep -E "error:" build/build.log | sort -u | head -40; tail -5 build/build.log; exit 1
fi
grep -E "warning:.*App/|warning:.*Core/" build/build.log | sort -u | head -20 || true
UDID=$(xcrun simctl list devices available -j | python3 -c 'import json,sys
d=json.load(sys.stdin)["devices"]
c=[(k,x) for k,v in sorted(d.items()) if "iOS" in k for x in v if x["name"].startswith("iPhone")]
b=[x for k,x in c if x["state"]=="Booted"]
print((b or [c[-1][1]])[0]["udid"])')
xcrun simctl boot "$UDID" 2>/dev/null || true
xcrun simctl bootstatus "$UDID" -b >/dev/null
xcrun simctl status_bar "$UDID" override --time 9:41 2>/dev/null || true
xcrun simctl install "$UDID" build/Build/Products/Debug-iphonesimulator/Worty.app
for s in "${SCREENS[@]}"; do
  xcrun simctl terminate "$UDID" com.ecom0101.worty 2>/dev/null || true
  xcrun simctl launch "$UDID" com.ecom0101.worty -demo YES -screen "$s" >/dev/null
  sleep 6
  xcrun simctl io "$UDID" screenshot "shots/$s.png" >/dev/null 2>&1
  xcrun simctl spawn "$UDID" launchctl list | grep -q "com.ecom0101.worty" || { echo "$s 화면에서 앱이 꺼졌습니다"; exit 1; }
  echo "shots/$s.png"
done
