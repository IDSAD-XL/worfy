# 598: Harness: второй заход при занятом файле, откат переименованного файла, долгий test

Type: task
Status: open
Blocked by: None — can start immediately
Source: замечания review Ticket-ов 594 и 596 (batch 67, PR #3666); gate на Mac 2026-12-30

Кто: агент. Глубина review — `medium`. Номера строк — по main `8d1f44428`.

## Что случилось

- На Windows файл, открытый другой программой, не даёт себя заменить. Ticket 596 дал второй заход шести местам, эти остались без него: `harness/bin/qmd-collections` (index.yml), `harness/bin/qmd-install:127`,
  `harness/bin/wave-brief:514`, `harness/lib/workflow-move.cjs:773`, `src/main/storage/json-file.ts`.
- `land`: файл переименован или удалён, а на старом месте появился новый — он считается уже лежащим в main; откат commit-а с нечитаемым SHA для переименованного и переписанного файла.
- `harness/skills/continuous-audit/SKILL.md:223` и `harness/skills/owner-check/SKILL.md:164` делают commit своими словами, хотя есть `harness/bin/workflow-commit`.
- `harness/bin/tests/profile-set-move-recover.test.sh` один идёт 122 секунды на Mac в Low Power Mode и под нагрузкой не укладывается в предел 360 секунд.

## Что делаем

1. Второй заход при EPERM, EACCES, EBUSY — той же функцией (`harness/lib/rename-busy.cjs`; в `src/` — та, что уже есть для этого). Где он уже есть или не нужен, назвать в «Итог» с доказательством.
2. Два случая `land` — сначала красный test, затем правка.
3. Два skill-а зовут `workflow-commit`.
4. Долгий test разделить по темам, как сделали с `profile.test.sh`, или убрать из него лишние запуски. Предел времени не поднимать, проверок не терять.

## Готово, когда

- [ ] На каждый пункт — test, красный без правки; mutant назван в «Итог».
- [ ] `profile-set-move-recover` (все части) — каждая быстрее 70 секунд на Mac в одиночку; число проверок до и после — в «Итог».
- [ ] Все `*.test.sh`, которые называют изменённый файл, `start-context.test.sh`, `plugin-neutral.test.sh`, `skill-blocks.test.sh` — exit 0.
- [ ] `ci-ok` зелёный на head PR.

## Где в коде

- `harness/bin/{land,qmd-collections,qmd-install,wave-brief}`, `harness/lib/{rename-busy,workflow-move}.cjs`, `src/main/storage/json-file.ts`, `harness/skills/{continuous-audit,owner-check}/SKILL.md`.
