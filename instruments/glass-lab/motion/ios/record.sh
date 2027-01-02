#!/bin/bash
# First-contact recording — use a dedicated, booted iPhone 17 Simulator.
set -euo pipefail
cd "$(dirname "$0")"
device=${1:?Pass the simulator UDID and launch number}
run=${2:?Pass a launch number from 1 through 5}
case "$run" in
  1) test_name=testOne ;;
  2) test_name=testTwo ;;
  3) test_name=testThree ;;
  4) test_name=testFour ;;
  5) test_name=testFive ;;
  *) echo "Expected a launch number from 1 through 5" >&2; exit 2 ;;
esac
xcrun simctl list devices booted | grep -F "($device) (Booted)"
mkdir -p out
dir=$(mktemp -d "$PWD/out/launch-$run-XXXXXX")
echo "$dir"
cp -R App Tests project.yml "$dir/"
cd "$dir"
xcodegen generate
args=(-scheme TouchGlass -project TouchGlass.xcodeproj -destination "platform=iOS Simulator,id=$device" -derivedDataPath "$dir/DerivedData" -parallel-testing-enabled NO CODE_SIGNING_ALLOWED=NO)
xcodebuild build-for-testing "${args[@]}" >build.log 2>&1
xcrun simctl io "$device" recordVideo --mask=ignored --codec=hevc "$dir/screen.mov" >video.log 2>&1 &
recorder=$!
stop_recording() {
  kill -INT "$recorder" || true
  wait "$recorder" || true
}
trap stop_recording EXIT
until grep -q 'Recording started' video.log; do
  kill -0 "$recorder"
  sleep 0.2
done
xcodebuild test-without-building "${args[@]}" -only-testing:GestureTests/Gesture/"$test_name" >test.log 2>&1
trap - EXIT
stop_recording
data=$(xcrun simctl get_app_container "$device" local.munari.TouchGlass data)
cp "$data/Documents/run$run.json" .
python3 ../../decode.py "$dir" "$run"
