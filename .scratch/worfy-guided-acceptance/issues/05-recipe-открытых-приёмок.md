# 05: Recipe-ы открытых приёмок, «Prepare older checks» и страница документации

Type: task
Status: open
Blocked by: 03, 04
Source: [spec.md](../spec.md), «Что это даст, честно»; «Кто готовит проверку»; «Часть 1: Ticket-ы этого Epic-а», 05

Кто: агент. Глубина review — `medium`; у recipe-ов reviewer открывает каждый и сверяет раздел с пунктом. Номера строк — по main `71e350647`.

## Что получает человек

Первый настоящий подход. В Acceptance стоят решения открытых приёмок, их можно пройти подряд и отправить разом. У остальных пунктов написано, почему worfy их не
открывает. Для старых пунктов есть кнопка, которая просит агента их подготовить.

## Что строить

### 1. Recipe-ы

Пункты открытых приёмок 23 Epic-ов, на 2026-12-28 их 81. Сначала пересчитай: часть закрыта Ticket-ом 01 и самим владельцем.

| Что | Сколько было | Что пишем |
|---|---|---|
| Строка «Владелец принял Epic» | 18 | `text`, `from: epic` |
| Отдельное решение | 4 | `text` с разделом; `harness-eval` 21.2 и 21.4 — это отчёты: раздела нет — `cannot: live` и почему |
| Экран на выдуманных данных | 12 | ничего: пункт остаётся в сегодняшнем виде, recipe `app` пишет Ticket 06, если он строится |
| Живая работа | 14 | `cannot: live` |
| Аккаунт или сервер | 15 | `cannot: account` |
| Две машины или Windows | 4 | `cannot: machine` |
| Время | 11 | `cannot: time` |
| Сама macOS | 3 | `cannot: system` |

Ещё шестнадцать, вне приёмок: `auth-check` 10.52–10.59 (восемь «Подтверди решение без владельца») и до восьми картинок, если Ticket 01 сделал снимки. Восемь
решений — почти весь первый подход, в котором есть что решать.

- `why` — одна фраза для человека, без кодов: «Needs a pull request on a real test repository».
- `look` у решения — что прочитать и с чем согласиться; `see` — само решение одной фразой, а не «раздел открыт».
- Раздел проверен глазами: он говорит о том же, что пункт. Ссылка вела не туда — запиши в «Итог», пункт не переписывай: у него сменится hash.
- `check-recipe` по всем этим Epic-ам — exit 0. Recipe-ы с причиной «не этот вид» из Ticket-а 01 тоже получают `cannot`.
- Записей больше сорока файлов, поэтому PR из двух commit-ов: recipe-ы отдельно, код отдельно.

### 2. Отправка списком

- Итог Sitting-а зовёт `ActionLauncher.ownerChecks` из Ticket-а 04 вместо ряда `ownerCheck`. Одно сообщение на Project.
- `state` собирается из ответа: место, путь recipe-а, шаг, commit. «Yes» его не несёт.
- Отказ по одному пункту остаётся в итоге с причиной, ушедшие стираются.
- «May have been sent» здесь не бывает: каналы `local`.

### 3. «Prepare older checks»

- Кнопка под тремя группами, видна, когда в Project-е есть ждущие пункты без recipe-а. Окно: Project, список таких пунктов, `Checkbox` у каждого, до
  двадцати за раз; сначала отмечены пункты открытых приёмок.
- **Ask the agent** отправляет Orchestrator-у Project-а одно сообщение: пункты (Epic, номер Ticket-а, номер пункта, hash) и просьбу написать recipe-ы одним docs PR
  по `step-6-manual-gui-checks.md`. Сначала — правило 2026-12-09: доказанное test-ом идёт в Delegated check.
- Масштаб виден до нажатия: «The agent reads 12 Tickets. This spends Limits».
- Run Autopilot-а — кнопка неактивна с причиной. Нет Session Orchestrator-а — отказ с причиной. Codex получает тот же текст.
- Просьба помечена в окне «Asked today» до появления recipe-а или до перезапуска; на диск ничего не пишется.

### 4. Документация

- Раздел «Checking one by one» в `docs/features/acceptance.md` и `ru/acceptance.md`: очередь, места, ответы, хранение, что worfy не готовит и почему.
- `docs/features/evidence.md` — ссылка на формат. `CONTEXT.md` — слово Sitting. Topic Guide `evidence-and-acceptance`: один шаг, `en.json` и `ru.json`.
- `docs/features/README.md` и `ru/README.md` — если меняется список страниц.

## Чего здесь нет

- Recipe-ов `app` — 06. 89 пунктов с меткой `(manual)` и закрытых Ticket-ов до 2026-12-14: для них кнопка.
- Правки самих пунктов и их `needs:`.

## Где в коде

- `.scratch/<epic>/checks/` (новые), строки `check:` в `.scratch/<epic>/issues/`
- `src/renderer/acceptance/PrepareChecks.tsx` (новый), `SittingSummary.tsx`, `AcceptanceView.tsx`; `src/main/acceptance/sitting.ts`
- `src/shared/ipc/acceptance.ts`, `src/main/ipc/acceptance.ts`; `test/unit/link-access.test.ts`
- `docs/features/`, `src/renderer/guide/topics/evidence-and-acceptance/`
- Ticket 08 правит ту же страницу `acceptance.md` и `AcceptanceView.tsx`.

## Готово, когда

Каждый test красный без своего изменения; в «Итог» — какой mutant это показал. Компоненты только свои (`src/renderer/theme/`, `theme/kit/`).

- [ ] `check-recipe` по всем Epic-ам с новыми recipe-ами — exit 0; `evidence-check --changed` — exit 0.
- [ ] Таблица «пункт — recipe — причина» в «Итоге»; сумма равна пересчитанному числу пунктов.
- [ ] Через неделю Ticket-а 01 прошло; число сломанных recipe-ов названо и меньше половины, иначе работа остановлена и вопрос у владельца.
- [ ] Contract test: пять ответов двух Project-ов — два сообщения; `fail` несёт `state`, `pass` нет.
- [ ] Contract test: отказ одного пункта — он в итоге с причиной, остальных в файле подхода нет.
- [ ] Contract test: «Ask the agent» — одно сообщение с выбранными пунктами; во время Run-а ничего.
- [ ] Component test: двадцать первый пункт не отметить; окно работает с клавиатуры; фраза о Limits видна до нажатия.
- [ ] `link-access.test.ts`: новый канал — `local`, поимённо.
- [ ] e2e на fixture-ах с recipe-ами: решение, строка «принял Epic» и `cannot` стоят каждый в своей группе; снимки в обеих темах, 1280 и 700 px.
- [ ] `node scripts/check-feature-docs.mjs` — exit 0.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
- [ ] `ci-ok` зелёный на head PR.
