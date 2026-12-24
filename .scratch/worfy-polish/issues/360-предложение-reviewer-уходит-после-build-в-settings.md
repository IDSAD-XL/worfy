# 360 — Предложение собрать reviewer уходит, когда reviewer уже собирают из Project settings

Type: task
Status: done 2026-12-24T01:06Z
PR: #3356
Branch: worfy-polish/359
Blocked by: None — can start immediately
Source: чтение `src/renderer/projects/review-offer.ts` на main `1c6ffd717`, 2026-12-24; красный test

Кто: агент. Глубина review — `low`.

## Что происходит

На экране toast «Build a reviewer in your team's style?». Человек нажимает «Build» в Project settings. Toast остаётся, и его «Build»
запускает вторую Session генератора. `review-offer.ts` закрывает toast только по ответу `later`, `ProjectSettings.tsx` о нём не знает.

## Что делаем

- Удачный `projects.reviewer.build` закрывает предложение этого Project-а в каждом окне, где оно открыто. Ответ «Later» при этом не записывается.
- Отказ сборки оставляет toast.

## Готово, когда

- [x] Test: «Build» в Project settings при открытом предложении: toast ушёл, Session генератора одна, «Later» не записан; второе окно тоже закрывает.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-settings-shell.test.tsx test/unit/review-offer-toast.test.ts test/contract/projects.test.ts --repeats 9` exit 0 · mac - · 078e16e9941966c42a3dbab25b98b0ba6e42b592
- [x] Test: сборка отклонена: toast на месте.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-settings-shell.test.tsx test/contract/projects.test.ts --repeats 9` exit 0 · mac - · 078e16e9941966c42a3dbab25b98b0ba6e42b592
- [x] Mutant-ы красные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-settings-shell.test.tsx test/unit/review-offer-toast.test.ts test/contract/projects.test.ts` exit 0, exit 1 on each of 5 mutants · mac - · 078e16e9941966c42a3dbab25b98b0ba6e42b592
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3354 · - - · d9960f25aaf19c349e4cd7a2e54e63dd65c1eb1f

## Где в коде

- `src/renderer/projects/review-offer.ts`, `src/renderer/shell/ProjectSettings.tsx`

## Итог

После удачного `projects.reviewer.build` main посылает во все окна событие `projects.reviewer.building` с id Project-а, и toast предложения
закрывается без записи «Later». Окно, в котором нажали «Build» в Project settings, закрывает свой toast сразу: main старой версии на Linked machine
события не посылает. Если settings открыты для Project-а другой Machine, toast этой Machine остаётся: id Project-ов на двух Machine могут совпасть.
Отказ сборки ничего не посылает и toast не трогает.

Отдельное событие, а не поле в `projects.reviewer.offer`: окно старой версии приняло бы его за новое предложение, а неизвестное событие
пропускает. Кроме файлов из «Где в коде» изменены `src/shared/ipc/projects.ts` и `src/main/ipc/projects.ts`.
