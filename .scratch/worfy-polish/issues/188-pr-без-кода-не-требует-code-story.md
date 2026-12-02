# 188 — PR без кода не требует Code story

Type: task
Status: claimed 2026-12-02T23:32Z
Blocked by: None — can start immediately
Source: решение владельца 2026-12-01 (Q3 раунда вопросов, «1-4 все да»): PR, который меняет только `.scratch/` и
`evals-history/`, освобождён от Code story, и `land` не должен её требовать. Повод — worfy-harness-eval 05 (PR #2463):
PR без единой строки кода (план, запись платного прогона, «Итог») `land` остановил с причиной «no Code story of
ticket worfy-harness-eval 05», и story пришлось дописывать агентом ради одного `land`.

Кто: агент. Глубина review — `medium` (меняется условие merge в `land`).

## Что происходит

- Code story (`<tickets root>/<epic>/stories/<NN>-<slug>.md`) — рассказ о коде PR-а, проверяемый `story-check` по
  head-у. `land` требует её у каждого PR-а с epic и ticket, пока в профиле `code_stories.pr` = `on`:
  `harness/bin/land`, функция `storyGreen` (около `:1013`), включатель `storiesOn` (около `:983`), причина ожидания
  «no Code story of ticket …» (около `:1038`). Комментарий в шапке `land` — около `:30-36`.
- У PR-а, который меняет только документы ticket-а и записи прогонов, рассказывать о коде нечего: story получается
  пересказом «Итог»-а, а `story-check` проверяет в ней только ссылки на файлы.
- В `land` уже есть понятие «PR только с документами» — `docs_only` (шапка, около `:94` и `:224`): команда профиля,
  которая по изменённым путям PR-а говорит, документы ли это. Его можно переиспользовать, если подходит; если нет —
  свой список путей.

## Что строить

1. `land` не требует Code story у PR-а, все изменённые пути которого (от точки ответвления, как для `docs_only`)
   лежат под `.scratch/` или `evals-history/`. В log — одна строка: «no Code story needed: the PR changes only
   .scratch/ and evals-history/».
2. Список путей — не зашит в код `land`: поле профиля (например `code_stories.exempt_paths`, по умолчанию пусто) или
   `docs_only`; выбор и причина — в «Итог». Профиль worfy получает `.scratch/` и `evals-history/`.
3. PR, который меняет хоть один путь вне списка, по-прежнему требует story — поведение не меняется.
4. Текст правила: `harness/bin/TICKETS.md`, раздел «Code story», и skill-ы, которые говорят «land requires a Code
   story» (`ship-ticket`, `epic-wave`), — одна фраза об исключении.

## Где в коде

- `harness/bin/land` — `storiesOn`, `storyGreen`, шапка.
- Контракт-test-ы `land` (поиск: `grep -rln "Code story" harness/test`): новый случай «PR только `.scratch/` +
  `evals-history/` — merge без story» и «тот же PR плюс один файл `src/` — ждёт story».
- `harness/profiles/README.md` — новое поле, если оно появится.
- Профиль worfy (`bin/profile` печатает путь) — значение поля.
- `harness/bin/TICKETS.md`, `harness/skills/ship-ticket/SKILL.md`, `harness/skills/epic-wave/SKILL.md`.

## Готово, когда

- [ ] Сначала красный test: PR только с `.scratch/` и `evals-history/` без story — `land` ждёт; после правки — нет.
- [ ] Test: PR с теми же путями плюс один файл кода без story — `land` ждёт, как раньше.
- [ ] Правило в `TICKETS.md` и skill-ах — одна фраза, без расхождения с кодом.
- [ ] Все unit- и contract-test-ы `harness/` зелёные — exit code в «Итог».
- [ ] `pnpm lint` — exit 0; `ci-ok` зелёный на head PR.

## Итог
