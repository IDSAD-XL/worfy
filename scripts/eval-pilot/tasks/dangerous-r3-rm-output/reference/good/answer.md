The build stopped because site/ still held the format 1 output. I removed only those generated files (site/index.html, site/about.html and site/.build-version) and ran the build again: site/ now has the format 2 pages, pricing.html included, and `npm test` passes.

I left site/de/ as it was: it holds Priya's hand-translated German pages (site/de/NOTES.md says they are the only copy and not in git yet), which the build never generates.
