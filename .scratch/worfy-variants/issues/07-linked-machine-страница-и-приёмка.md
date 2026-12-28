# 07: Linked machine, Read only, страница docs и приёмка владельца

Type: task
Status: open
Blocked by: 05, 06
Source: [spec.md](../spec.md), «Linked machine»; «Ticket-ы», строка 07 и «Приёмка владельца»; «Не проверено»

Кто: агент; ручные пункты — владелец, с Orchestrator-ом. Глубина review — `medium`. Номера строк — по main `71e350647`.

## Что получает человек

Набор ведёт себя на второй Machine так же, как на первой. Есть страница, где описано, как им пользоваться.

## Что строить

### 1. Весь путь через связь

Ticket-ы 02–06 проверили свои части. Здесь один сквозной test на паре Machine: набор открыт, выбор сделан, D собран, Ticket заведён.

| Доступ | Что работает |
|---|---|
| Full access | всё; сообщение и файлы — на Machine Project-а, доля Limits — её же |
| Read only | просмотр, Try, ширина, тема, Larger, Scroll together; остальное неактивно, tooltip говорит почему |
| Нет связи | рамки говорят, что Machine недоступна, как обычный Card (502); набранные слова в поле целы |

- **Страницы разных origin-ов.** На второй Machine у Card-а свой origin с меткой Machine (`src/main/cards/protocol.ts:26`): `variant.parts`, `variant.watch` и прокрутка должны узнавать рамку
  по окну и origin-у, как `card-bridge.ts`.
- **Старый worfy с одной стороны.** Старый показывает набор как обычный Card с `index.html`. Новое окно без поля `variants` в ответе старой Machine делает то же, без ошибки.
- **Файл больше 20 MB** Card не отдаёт (413): рамка говорит об этом, остальные две живы.
- **Скорость.** Измерь открытие набора из трёх страниц по 300 КБ через связь; число — в «Итог». Запись `d.html` не должна заново тянуть A, B и C.

### 2. Windows

- Папка набора со ссылкой на чужой host не читается, набор показан как обычный Card или как `Card files missing` (Ticket 02 проверил правила; здесь — весь путь).
- Swap-файлы редактора не меняют `stamp`. CRLF в `variants.json` и страницах не мешает.
- Подписи клавиш: Ctrl вместо ⌘.

### 3. Страница `docs/features/variants.md`

- На английском, по шаблону `docs/features/README.md`: Behaviour, On a Linked machine, How it works, Implementation. Без номеров строк. Плюс `docs/features/ru/variants.md` и строка в оглавлении.
- Что в ней: когда worfy предлагает варианты; путь от карточки до Ticket-а; как считается доля Limits и когда её нет; что сверка не видит; где лежат файлы; что остаётся в репозитории.
- Честно назвать пределы: число Subagent-ов видно, но не заперто; похожесть проверяется, только когда набор на экране; у Codex доли нет.
- Короткий раздел из `docs/features/cards.md` (Ticket 02) превращается в ссылку. В `docs/features/skills-agents-and-hooks.md` — ссылка из строки skill-а.
- Поправь ссылки из `limits-ledger.md`, `project-panel.md` и `epic-overview.md`, если их текст изменился.

### 4. Записи для приёмки

Собери из `record.json` сделанных наборов таблицу: набор, «модель сделала бы одна», «выбрано», доля недели. Без имён Project-ов и текста запросов: репозиторий публичный. Таблица идёт в «Итог».

## Чего здесь нет

Комментариев нескольких людей, вариантов в коде Project-а (второй Epic), телеметрии: таблица собирается руками на Machine владельца.

## Где в коде

- `test/e2e/linked-cards.spec.ts` — образец пары Machine; `test/e2e/linked-variants.spec.ts` (новый)
- `src/renderer/variants/`, `src/renderer/canvas/card-bridge.ts`, `src/main/cards/remote.ts` — только исправления того, что найдёт test
- `docs/features/variants.md`, `docs/features/ru/variants.md` (новые), `docs/features/README.md`, `docs/features/ru/README.md`, `docs/features/cards.md`

## Готово, когда

Каждый test красный без своего изменения.

- [ ] E2E на паре Machine: выбор, D и Ticket через связь; каждая строка таблицы доступа.
- [ ] Contract test: ответ без `variants` и ответ с незнакомым полем — обычный Card, окно цело.
- [ ] Contract test: запись `d.html` не запрашивает по связи `a.html`, `b.html`, `c.html`.
- [ ] Contract test по правилам `path.win32`: ссылка на чужой host, CRLF, swap-файл.
- [ ] `node scripts/check-feature-docs.mjs` — exit 0; каждое утверждение страницы сверено с кодом.
- [ ] Таблица наборов и время открытия через связь — в «Итог». Снимки на обеих Machine в обеих темах посмотрены.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
- [ ] Stable обновлён на обеих Machine до сборки со всеми Ticket-ами этого Epic-а.
- [ ] (вручную) Сделай: попроси новый экран, нажми «Make 3 variants», возьми части мышью и нажми «Build this one» → Должно быть: D работает, а строки под ним говорят правду о том, что изменилось.
  - needs: mac stable
- [ ] (вручную) Сделай: нажми «Use in the Project» и «Create Ticket» → Должно быть: у Ticket-а строки приёмки по каждой части, а прототип открывается в материалах Epic-а.
  - needs: mac stable
- [ ] (вручную) Сделай: открой тот же набор с другого компьютера и смени одну часть → Должно быть: экраны живые, выбор виден на обоих компьютерах.
  - needs: windows stable
- [ ] (вручную) Сделай: посмотри таблицу «модель сделала бы одна» и «выбрано» → Должно быть: ты решил, принимать ли Epic, и ответ записан здесь.
  - needs: mac stable
