#!/bin/zsh
# Runs the iPhone app's UI tests (ios/ThreadbearUITests: real taps and scrolls
# on the sample threads) in simulators of this checkout's own on Tinker Desk,
# never on this Mac. Waits its turn there, as every heavy job does.
#
#   ios/scripts/ui-tests.sh [test]     all of them, or one, as Suite/test
#
# DuoTests, which fold and unfold it, run on an iPhone Duo and the rest on a
# Pro Max. SIM_DEVICE runs the ones asked for on that kind of iPhone instead.
set -euo pipefail

if [[ "${1:-}" == --here ]]; then
  # On Tinker Desk, from this script's copy there.
  ROOT=$2 ONLY=$3 NAME=$4 DEVICE=${5:-}
  cd "$ROOT/src/ios"
  # run <kind of iPhone, or none for a Pro Max> <xcodebuild's choice of tests>...
  run() {
    local device=$1 sim result=$ROOT/result${1:+-duo}.xcresult log=$ROOT/log${1:+-duo} ok=0
    shift
    sim=$(SIM_NAME="$NAME${device:+ $device}" SIM_DEVICE=$device scripts/sim.sh)
    # In a function, zsh runs this as the function ends.
    trap "xcrun simctl shutdown $sim 2>/dev/null || true" EXIT
    rm -rf "$result"
    ../scripts/one-build.sh xcodebuild -project Threadbear.xcodeproj -scheme Threadbear -configuration Debug -destination "id=$sim" \
      -derivedDataPath "$ROOT/dd" -resultBundlePath "$result" "$@" -parallel-testing-enabled NO test >"$log" 2>&1 || ok=$?
    grep -iE "error:|Test Case .*(passed|failed|skipped)|\*\* TEST" "$log" || tail -40 "$log"
    return $ok
  }
  duo=ThreadbearUITests/DuoTests failed=0
  case "$DEVICE:$ONLY" in
    :$duo*) run "iPhone Duo" -only-testing:"$ONLY" || failed=1 ;;
    :ThreadbearUITests)
      run "" -only-testing:"$ONLY" -skip-testing:"$duo" || failed=1
      run "iPhone Duo" -only-testing:"$duo" || failed=1 ;;
    *) run "$DEVICE" -only-testing:"$ONLY" || failed=1 ;;
  esac
  exit $failed
fi

cd "$(dirname "$0")/../.."
HOST=${THREADBEAR_STORIES_IOS_HOST:-tinker-desk}
NAME="ui-tests-$(basename "$PWD")"
ROOT=/Volumes/TinkerSSD/threadbear-stories/$NAME
ssh "$HOST" "mkdir -p '$ROOT/src/scripts'"
rsync -az --delete --exclude .build --exclude xcuserdata ios shared "$HOST:$ROOT/src/"
rsync -az scripts/one-build.sh "$HOST:$ROOT/src/scripts/"
ssh -o ServerAliveInterval=30 "$HOST" "\$HOME/.local/bin/heavy /bin/zsh '$ROOT/src/ios/scripts/ui-tests.sh' --here '$ROOT' 'ThreadbearUITests${1:+/$1}' 'Threadbear Stories $NAME' '${SIM_DEVICE:-}'"
