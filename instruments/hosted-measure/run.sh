#!/bin/bash
# Hosted measure — throwaway driver for the capture-storage measurements on a
# hosted runner. Lives only on the measurement branch; prints every result to
# the job log because the branch changes no workflow.
set -u
version="$(google-chrome --version | grep -oE '[0-9]+(\.[0-9]+){3}')"
echo "google-chrome $version"
npx --no -- @puppeteer/browsers install "chrome-headless-shell@$version" --path "$RUNNER_TEMP/browsers" --format '{{path}}' > "$RUNNER_TEMP/hs-path"
export CHROME_HEADLESS_SHELL="$(cat "$RUNNER_TEMP/hs-path")"
node instruments/hosted-measure/gpuStatus.mjs
M=packages/core/src/paint/captureMemory.ts
CHOICE="captureMemory = adapter?.info?.isFallbackAdapter ? 'cpu' : 'gpu'"
if [ -f instruments/capture-upload-stall/run.mjs ]; then
  echo "=== capture upload stall"
  node instruments/capture-upload-stall/run.mjs; echo "upload stall exit $?"
fi
if [ ! -f instruments/hosted-measure/skip-handoff ]; then
  for arm in chosen gpu chosen gpu; do
    git show HEAD:$M > $M
    if [ $arm = gpu ]; then sed -i "s|$CHOICE|captureMemory = 'gpu'|" $M; fi
    echo "=== handoff-fidelity arm $arm, forced-gpu marker $(grep -c "captureMemory = 'gpu'" $M)"
    out="$RUNNER_TEMP/hf-$arm-$SECONDS"
    HANDOFF_FIDELITY_PREVIOUS=/dev/null HANDOFF_FIDELITY_OUT="$out" node instruments/handoff-fidelity/run.mjs > "$out.txt" 2>&1
    echo "arm $arm exit $?"
    grep -E "^(FAIL|pass) |\[handoff-fidelity\]" "$out.txt"
    for f in fixture-gpu-whole-native-dpr1-5-selection-page-to-scene fixture-root-whole-snapdom-dpr2-1-plain-page-to-scene fixture-root-motion-live-native-dpr2-1-plain-page-to-scene fixture-gpu-offset-quarter-native-dpr1-1-plain-page-to-scene; do
      if [ -f "$out/$f.png" ]; then echo "PNG $arm $f $(base64 -w0 "$out/$f.png")"; fi
    done
  done
fi
git show HEAD:$M > $M
exit 0
