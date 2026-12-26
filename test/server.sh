#!/bin/sh
# Starts a throwaway server with an empty database on port 8799, for test/api.mjs
rm -rf .wrangler/test
npx wrangler d1 migrations apply DB --local --persist-to .wrangler/test >/dev/null 2>&1
exec npx wrangler dev --port 8799 --persist-to .wrangler/test --var SETUP_CODE:TEST-CODE --show-interactive-dev-session=false
