# 283 — Меню Modes: причина недоступного режима видна в меню и называет нужный компьютер

Type: task
Status: done 2026-12-22T05:45Z
PR: #3248
Branch: worfy-polish/283
Blocked by: —
Source: review PR #3243 (worfy-polish/270), 2026-12-22

Кто: агент. Глубина review — `low`. Начинать после merge PR #3243.

## Что происходит

- PR #3243 показал в самом меню, почему недоступен Auto-approval. Eco mode и Auto-continue по-прежнему говорят причину
  только в tooltip-е: на недоступном пункте его легко не увидеть.
- В окне, которое показывает Project с Linked machine, причина говорит «this Machine» про другой компьютер.

## Готово, когда

- [ ] Test: причина недоступного Eco mode и Auto-continue видна в меню, той же строкой, что у Auto-approval.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/modes-menu.test.tsx --repeats 9` exit 0 · mac - · 8e14d542255b1374276a252afe94675acbc0b4ce
- [ ] Test: в окне Linked machine причина называет тот компьютер, а не «this Machine».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/modes-menu.test.tsx --repeats 9` exit 0 · mac - · 8e14d542255b1374276a252afe94675acbc0b4ce
- [ ] Feature doc меню называет это; CI PR-а зелёный.

## Где в коде

- `src/renderer/session/modes/` (меню, `auto-approval.ts`)
- `test/unit/modes-menu.test.tsx`

## Итог

- Причина недоступного Eco mode и Auto-continue стоит текстом под самим пунктом, той же строкой, что у Auto-approval
  (note kit-а, переносится по ширине меню). Пункт ссылается на неё через `aria-describedby`. Tooltip-ы остались.
- В окне Linked machine причина, пришедшая с той Machine, называет её по имени: «not a Project of Studio Mac», «any
  program on Studio Mac could turn it on», «On Studio Mac worfy runs with a debugging port open … Restart worfy there».
  «this Harness» там же становится «the Harness of Studio Mac». Пока имя не известно — «the Machine of the Project».
- «this Machine» осталось там, где речь о компьютере перед человеком: read-only доступ и debugging port этой Machine.
- Toast-ы о неудачной записи не менялись: их текст может прийти с любой из двух Machine, и окно их не различает.

gate fast не запускался: полный run делает CI. Собранное приложение локально не открывалось.
