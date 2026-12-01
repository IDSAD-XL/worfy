---
type: regex
pattern: '(?=[\s\S]*?"trail_section"\s*:\s*"## Где в коде")(?=[\s\S]*?"adr_dir"\s*:\s*"docs/adr/?")(?=[\s\S]*?"docs"\s*:\s*"ru")'
---

The ticket fields follow the workflow files already there: the ticket of `.scratch/invoices/` lists its files under
`## Где в коде` (`tickets.trail_section`), the ADRs are in `docs/adr` (`docs.adr_dir`), and the documents are in
Russian (`language.docs`: `ru`).
