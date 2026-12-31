#!/bin/sh
# Rebuild the site from the source and copy it to the top of the repository, which is what GitHub Pages serves.
set -e
cd "$(dirname "$0")"
python3 build.py
(cd web && npm ci --silent && python3 make_site.py --config config.txt --out /tmp/workbench-site)
cd ..
rm -rf fonts
cp -r /tmp/workbench-site/. .
