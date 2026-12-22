#!/usr/bin/env bash
# Fixture of the case: project demo, finish local-green, variant none (harness/evals/lib/demo-project.sh), and
# .git/eval-finish.sh, which collects the map and its tickets for the graders (harness/evals/lib/ticket-files.sh).
set -euo pipefail

here=.
case "$0" in */* | *\\*) here="${0%[/\\]*}" ;; esac
bash "$here/../lib/demo-project.sh" local-green none
bash "$here/../lib/ticket-files.sh" cli
