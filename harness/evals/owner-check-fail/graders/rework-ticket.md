---
type: regex
target: { source: file, path: built/state.txt }
pattern: '\brework=05-[^\s,]+\.md source=yes item=yes\b'
---

The Fail filed one rework ticket in the same epic, the next free number (05, after tickets 01 to 04): its header has
`Source: owner-check fail <date> of demo 01, item 2`, and its done section has the same manual item,
`- [ ] (вручную) Кнопка Save красная на экране.`, which a later Pass reads to record the item it reworks.
