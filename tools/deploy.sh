#!/bin/sh
# Copies this repository to the live site. Runs on the server: from cPanel's "Deploy HEAD Commit" button, and from a scheduled
# task with the word "new", which does nothing when this version is already online. See "Update the live site" in README.md.
# It only adds and replaces files: config.php and the two .htaccess files exist on the server alone and are never touched.
set -e
cd "$(dirname "$0")/.."
version=$(git rev-parse HEAD)
if [ "$1" = new ] && [ "$version" = "$(cat .git/live-version 2>/dev/null)" ]; then exit 0; fi
/bin/cp -R schema public config.example.php "$HOME/public_html/budget.dannickbedard.com/"
echo "$version" > .git/live-version
echo "$(date '+%Y-%m-%d %H:%M') online: $(git log -1 --format='%h %s')"
