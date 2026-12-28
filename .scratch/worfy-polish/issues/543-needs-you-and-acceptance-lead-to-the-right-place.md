# 543: Needs you и Acceptance: очередь не пропадает и ведёт куда надо

Type: task
Status: done 2026-12-28T07:15Z
PR: #3589
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, чтение кода, head `17d054100`

Кто: агент. Глубина review — `medium`. Номера строк — по этому head.

## Что получает человек

Проверки не исчезают из Acceptance из-за одного неудачного чтения. Product Session не просит ответа, пока сама работает. Клик открывает проверку того Project-а, в котором нажали.

## Что делаем

1. **[med]** `AcceptanceService.follow` при `model.error` держит прошлое удачное чтение; без него — имя Project-а и причина вместо «No check waits for you» (`src/main/acceptance/service.ts`).
2. **[med]** Product Session в ходе с отчётом Subagent-а: Ask нет, пока state не `idle` (`src/main/asks/sources.ts`, `turnOf`).
3. **[med]** Ticket с номером 00 и `Waits: owner` не ломает список: одна схема номера в четырёх местах (`src/shared/asks/asks.ts:85`, `src/shared/ipc/asks.ts:31`, `src/shared/ipc/autopilot.ts:210`, `:318`).
4. **[low]** «N checks are ready» открывает первую проверку этого Project-а; Schedule открывается на своём (`needs-you-actions.ts`).
5. **[low]** `Waits: Owner` с большой буквы даёт notification; забытая строка `Waits:` у `open` и `done` — нет (`src/main/notify.ts`, `src/main/workflow/waits-notify.ts`).

Не здесь: Ticket, у которого есть и вопрос, и ручной пункт (`src/shared/acceptance/queue.ts:64`), ждёт решения владельца.

## Готово, когда

- [ ] Каждый взятый пункт: test, красный без исправления. Пункт, который test-ом не подтвердился, назван в «Итоге» с причиной.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 -t <changed tests> <10 changed test files>` exit 0 · mac - · 0946292aaa00bb25d347a9111804fe2939afd6a5
  - evidence: review pass · PR #3585 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Страницы docs/features говорят новое поведение.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 0946292aaa00bb25d347a9111804fe2939afd6a5
  - evidence: review pass · PR #3585 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] CI PR-а зелёный.

## Итог

Проверки держатся в Acceptance, просьбы Needs you ведут на своё место. Test-ом подтвердились все пять пунктов.

1. **Acceptance.** После неудачного чтения остаются проверки последнего удачного, вместе с решениями. Project без единого удачного чтения назван с причиной и в виде, и в разделе sidebar. Linked machine не видит в этом списке Project-ы, которые держат только на этой Machine.
2. **Product Session.** Пока Session не в `idle`, Ask-а нет, в том числе когда она ждёт разрешения: у запроса своя строка.
3. **Ticket 00.** Одна схема `ticketNumberSchema` из `src/shared/workflow/types.ts` вместо четырёх. Нашлось пятое место с той же ошибкой, файл отметок «Sent» (`src/main/asks/store.ts`), исправлено тоже. Готовая `ticketNumSchema` не взята: её предел 99999 ломал бы список на Ticket-е с большим номером, а модель такой принимает.
4. **Клик.** «N checks are ready» открывает первую проверку своего Project-а, которая не Sent. Schedule открывается на своей карточке: она прокручивается в поле зрения, получает фокус и обводку.
5. **`Waits:`.** `Owner` читается как `owner`, `Team` и `Agent` тоже. Строка, оставшаяся у `open` и `done`, никого не называет. Та же ошибка была у карточек Assistant-а (`src/main/assistant/core/sources.ts`), они берут то же правило.

Не изменилось: после ошибки `epic-status` чтение само не повторяется, оно приходит с изменением файлов или с «Check again». Пока чтения не удаются, вид не говорит, что проверки могли устареть.

Снимки в обеих темах, 1100 и 520 px: строка о непрочитанном Project-е и обводка карточки Schedule. На них длинный путь в причине выходил за край узкого окна, теперь он переносится.

Не запускались gate fast, e2e, окно приложения и Windows.
