#!/bin/bash
# 맥에서 처음 한 번, 그리고 project.yml 을 고친 뒤마다: ./setup.sh
set -e
cd "$(dirname "$0")"
if ! xcodebuild -version >/dev/null 2>&1; then
  echo "Xcode 가 없습니다. App Store 에서 Xcode 를 설치하고 한 번 연 뒤 다시 실행하세요."
  echo "설치했는데도 이 글이 나오면: sudo xcode-select -s /Applications/Xcode.app"
  exit 1
fi
if ! command -v xcodegen >/dev/null; then
  if ! command -v brew >/dev/null; then echo "Homebrew 가 없습니다. https://brew.sh 의 한 줄로 설치한 뒤 다시 실행하세요."; exit 1; fi
  brew install xcodegen
fi
if [ ! -f Config/Local.xcconfig ]; then
  # Xcode 에 Apple ID 로 로그인해 폰에 한 번 설치한 적이 있으면 팀 번호가 인증서에 들어 있다.
  TEAM=$(security find-certificate -c "Apple Development" -p 2>/dev/null | openssl x509 -noout -subject -nameopt multiline 2>/dev/null | sed -n 's/ *organizationalUnitName *= *//p' | head -1 || true)
  if [ -n "$TEAM" ]; then
    echo "DEVELOPMENT_TEAM = $TEAM" > Config/Local.xcconfig
    echo "서명 팀 $TEAM 을 Config/Local.xcconfig 에 적었습니다."
  else
    echo "서명 팀을 아직 모릅니다. 시뮬레이터는 그대로 됩니다. 폰에 설치하려면 README 의 「폰에 설치」를 보세요."
  fi
fi
xcodegen generate
[ "$1" = "--no-open" ] || open Worty.xcodeproj
