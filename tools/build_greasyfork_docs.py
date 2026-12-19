#!/usr/bin/env python3
"""Builds the Greasy Fork description of each script from its README section.

Writes greasyfork/<slug>.md for every script listed as active (✅) in the README table.
Greasy Fork syncs each script's "additional info" from these files, so the listing
pages stay the same as the README. Run from the repo root; the GitHub workflow runs
it on every push to main that touches the README or the previews.
"""
import re
import sys
from pathlib import Path

REPO = 'RMoura98/moura-userscripts'
RAW = f'https://raw.githubusercontent.com/{REPO}/main/'
BLOB = f'https://github.com/{REPO}'
DOWNLOAD = re.compile(r'\[⬇️ Download\]\(https://github\.com/' + re.escape(REPO) + r'/raw/main/scripts/([\w.-]+)\.user\.js\)')

root = Path(__file__).resolve().parent.parent
readme = (root / 'README.md').read_text(encoding='utf-8')
out_dir = root / 'greasyfork'
out_dir.mkdir(exist_ok=True)

# Table rows: status, anchor, slug.
active = set()
for line in readme.splitlines():
    if line.startswith('| ✅ |'):
        m = DOWNLOAD.search(line)
        if m:
            active.add(m.group(1))

# Sections: "## Name" up to the next "## ".
sections = re.split(r'^## ', readme, flags=re.M)[1:]
written = set()
for section in sections:
    title, _, body = section.partition('\n')
    m = DOWNLOAD.search(body)
    if not m or m.group(1) not in active:
        continue
    slug = m.group(1)
    anchor = re.sub(r'[^\w\- ]', '', title.strip().lower()).replace(' ', '-')
    body = DOWNLOAD.sub('', body)  # Greasy Fork has its own install button
    # Relative images and links → absolute GitHub URLs (Greasy Fork only allows https images).
    body = re.sub(r'\]\((previews/[^)\s]+)\)', lambda x: f']({RAW}{x.group(1)})', body)
    body = re.sub(r'\]\(#([^)\s]+)\)', lambda x: f']({BLOB}#{x.group(1)})', body)
    body = re.sub(r'\n{3,}', '\n\n', body).strip()
    text = (
        f'{body}\n\n---\n\n'
        f'Source, issues and more scripts: [{REPO}]({BLOB}#{anchor}). '
        'This description is synced from the README there.\n'
    )
    path = out_dir / f'{slug}.md'
    if not path.exists() or path.read_text(encoding='utf-8') != text:
        path.write_text(text, encoding='utf-8', newline='\n')
        print(f'updated {path.relative_to(root)}')
    written.add(slug)

missing = active - written
if missing:
    sys.exit(f'No README section with a Download link for: {", ".join(sorted(missing))}')
