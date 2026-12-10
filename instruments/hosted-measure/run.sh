#!/bin/bash
# Hosted measure — throwaway driver for the capture-storage measurements on a
# hosted runner. Lives only on the measurement branch; prints every result to
# the job log because the branch changes no workflow.
set -u
version="$(google-chrome --version | grep -oE '[0-9]+(\.[0-9]+){3}')"
echo "google-chrome $version"
npx --no -- @puppeteer/browsers install "chrome-headless-shell@$version" --path "$RUNNER_TEMP/browsers" --format '{{path}}' > "$RUNNER_TEMP/hs-path"
export CHROME_HEADLESS_SHELL="$(cat "$RUNNER_TEMP/hs-path")"
node instruments/hosted-measure/gpuStatus.mjs; echo "gpu status exit $?"
M=packages/core/src/paint/captureMemory.ts
CHOICE="captureMemory = adapter?.info?.isFallbackAdapter ? 'cpu' : 'gpu'"
if [ ! -f instruments/hosted-measure/skip-upload ]; then
  echo "=== capture upload stall, Chrome for Testing 159.0.8154.33"
  npx --no -- @puppeteer/browsers install chrome@159.0.8154.33 --path "$RUNNER_TEMP/cft" --format '{{path}}' > "$RUNNER_TEMP/cft-path"
  CHROME_PATH="$(cat "$RUNNER_TEMP/cft-path")" node instruments/capture-upload-stall/run.mjs; echo "upload stall exit $?"
fi
if [ ! -f instruments/hosted-measure/skip-handoff ]; then
  for arm in gpu chosen gpu; do
    git show HEAD:$M > $M
    if [ $arm = gpu ]; then sed -i "s|$CHOICE|captureMemory = 'gpu'|" $M; fi
    for part in fixture scenes; do
      if [ $part = fixture ]; then only='^fixture/'; else only='^scene/(?!home )'; fi
      echo "=== handoff-fidelity arm $arm part $part, forced-gpu marker $(grep -c "captureMemory = 'gpu'" $M)"
      out="$RUNNER_TEMP/hf-$arm-$part-$SECONDS"
      HANDOFF_FIDELITY_ONLY="$only" HANDOFF_FIDELITY_PREVIOUS=/dev/null HANDOFF_FIDELITY_OUT="$out" node instruments/handoff-fidelity/run.mjs > "$out.txt" 2>&1
      echo "arm $arm part $part exit $?"
      grep -E "^(FAIL|pass) |\[handoff-fidelity\]" "$out.txt" | cut -c1-400
    done
  done
fi
git show HEAD:$M > $M
exit 0
