#!/bin/sh
set -eu
cd "$(dirname "$0")"
exec /usr/bin/env -i HOME="$HOME" PATH=/usr/bin:/bin:/opt/homebrew/bin NODE_ENV=production /opt/homebrew/bin/node src/server.mjs
