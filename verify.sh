#!/bin/sh
set -eu
cd "$(dirname "$0")"
docker run --rm --network none --read-only --tmpfs /tmp:rw,nosuid,nodev --cap-drop ALL -e NODE_ENV=test -v "$PWD:/work:ro" -w /work node@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4 sh -ec 'for f in src/*.mjs test/*.mjs; do node --check "$f"; done; node --test --experimental-test-coverage --test-coverage-lines=95 test/*.test.mjs'
docker run --rm --network none --read-only --tmpfs /tmp:rw,nosuid,nodev --cap-drop ALL -v "$PWD:/work:ro" c00b6bd0aeb3 dir /work --no-banner --redact --exit-code 1
