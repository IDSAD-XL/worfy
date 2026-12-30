# 12: Вид с аналитикой недели в самой worfy

Type: task
Status: open
Blocked by: 08
Source: [spec.md](../spec.md), «Решено владельцем» 2026-12-29; «Digest и Promise»

Кто: агент. Глубина review — `medium`. Вид экрана выбирает владелец из трёх вариантов: это первый настоящий набор `/worfy:variants` (`worfy-variants/08`). Набор делает
Orchestrator до начала Ticket-а; выбранное записывается сюда.

**Владелец выбрал 2026-12-30 вариант «B · Areas» целиком, без смеси.** Все шесть частей видны сразу: Week сверху во всю ширину, под ней по две области в ряд — Errors и Promises, Usage и Totals, внизу во всю ширину Details
того, что выбрано выше. Каждая область прокручивается сама, страница нет. Числа набора выдуманные (`test/fixtures/insights/week.json`): настоящих нет, пока сервер не развёрнут.
Страница набора — картинка и список требований; экран пишется заново на компонентах worfy.
Части: Week, Errors, Promises, Usage, Totals, Details.

## Что получает человек

Владелец: отдельный вид рядом с Acceptance и Pull requests — что ломается, чем пользуются, сколько кода слито, что дали новые Feature. Можно листать недели.
Друзья: ничего. Без ключа вида нет ни в переключателе видов, ни в Command palette, ни у Assistant-а.

## Что строить

1. **Ключ.** Settings → Diagnostics → «Owner key»: поле, куда владелец вставляет ключ сервера, видно после команды «Show weekly analytics» в Command palette. Хранится только на этой Machine,
   в своём `FileSecretStore` (0600), как остальные ключи worfy (ADR-0052, ADR-0111); в окно, log, Report и Assistant не попадает. «Remove» убирает и ключ, и вид.
2. **Чтение.** `src/main/insights/week/`: `GET /v1/week` из main, схема `src/shared/insights/week.ts`. Прошлые недели хранятся на диске, поэтому без сети видна последняя прочитанная, с её датой.
   401 — «The key does not fit», вид остаётся. Сервер новее схемы — незнакомые поля пропускаются.
3. **Экран.** Feature с нулём в `used` — «кто-то пользовался один день», а не «никто»: на карточках набора это не показано. Разделы: Errors, Features, Code, Promises, Diagnoses, Server. Шаблон ошибки — plain text. Номер issue ведёт в приватный репозиторий. Предложение по Promise показано словами;
   решает владелец, экран ничего не меняет.
4. Вид есть только в окне своей Machine: через Link он не открывается.

## Чего здесь нет

- Графиков по месяцам, выгрузки, уведомления по понедельникам.

## Где в коде

- `src/main/insights/week/`, `src/main/ipc/` (новый handler), `src/shared/ipc/`, `src/renderer/insights/week/`, переключатель видов, `src/renderer/settings/DiagnosticsSection.tsx`,
  `src/main/assistant/calls/{effects,outcomes,closed}.ts`, `docs/features/storage-and-diagnostics.md` и русская страница, ADR-0005 (новые файлы).

## Готово, когда

- [ ] Unit test: без ключа вида нет в трёх местах; ключ добавлен — есть; удалён — нет, и файлов недели тоже.
- [ ] Contract test: 401, нет сети, ответ новее схемы, пустая неделя; ключа нет в log-е, Report-е и ответах каналов.
- [ ] Contract test: канал закрыт для Linked machine и Assistant-а.
- [ ] Снимки 900 и 1440 px в обеих темах: полная неделя, пустая, без сети.
- [ ] (вручную) Сделай: вставь ключ и открой вид → Должно быть: числа последней недели, те же, что отдаёт сервер.
  - needs: mac stable
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0. `ci-ok` зелёный на head PR.
