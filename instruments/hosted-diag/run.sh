#!/bin/bash
# Throwaway: diagnose the hosted handoff-fidelity scenes that never record.
set -u
version="$(google-chrome --version | grep -oE '[0-9]+(\.[0-9]+){3}')"
echo "google-chrome $version"
npx --no -- @puppeteer/browsers install "chrome-headless-shell@$version" --path "$RUNNER_TEMP/browsers" --format '{{path}}' > "$RUNNER_TEMP/hs-path"
export CHROME_HEADLESS_SHELL="$(cat "$RUNNER_TEMP/hs-path")"
out="$RUNNER_TEMP/hf-diag"
HANDOFF_FIDELITY_ONLY="$(cat instruments/hosted-diag/only)" HANDOFF_FIDELITY_PREVIOUS=/dev/null HANDOFF_FIDELITY_OUT="$out" node instruments/handoff-fidelity/run.mjs > "$out.txt" 2>&1
echo "gate exit $?"
grep -E "^(FAIL|pass|recorded) |\[handoff-fidelity\]|\[diag\]" "$out.txt" | cut -c1-600
exit 0
