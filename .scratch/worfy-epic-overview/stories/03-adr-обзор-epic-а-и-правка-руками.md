# Code story — worfy-epic-overview 03: ADR «Обзор Epic-а и правка руками»; Amendment-ы ADR-0005 и ADR-0002 для Silent mode

Kind: pr · Epic: worfy-epic-overview · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

Epic даёт человеку править spec, Ticket-ы и материалы прямо в worfy. Но ADR-0005 говорит, что worfy ничего не пишет в
репозиторий Project-а, а ADR-0002 — что worfy только вид над workflow. Ticket-ы 10, 11 и 12 строят канал правки и
«Save», и им нужно одно записанное решение: где живёт несохранённая правка и кто и куда пишет файл в каждом режиме.

- Требование: [Что происходит](../issues/03-adr-обзор-epic-а-и-правка-руками.md#что-происходит)

## 2. Несохранённая правка и прежние версии — в папке данных worfy

Code: `docs/adr/0123-epic-overview-and-hand-edit.md:64-73` · key lines: 66, 67, 70

```md
4. **Несохранённая правка и прежние версии файлов — собственное состояние worfy в папке данных** (spec, «Решения
   владельца», возражение критика 1; «Решения по реализации», «Канал правки»).
   - **Full mode.** Несохранённая правка — путь файла, blob версии main, на которой она сделана, и новый текст — лежит в
     `WORFY_DATA_DIR`. В checkout и в репозиторий Project-а worfy её не пишет. Обзор показывает её поверх main с пометкой
     «not in main yet». Пометка и запись уходят, когда файл в main совпал с текстом правки (довод этого ADR: так правка
     живёт ровно до docs PR, который её влил).
   - **Прежняя версия.** Перед каждой записью файла (пункты 5 и 6) worfy кладёт прежний текст файла в `WORFY_DATA_DIR`. Так
     «Undo» работает в обоих режимах и без git.
   - В репозиторий Project-а эти записи не попадают, на другие Machine не синхронизируются. Имена файлов, сколько
     прежних версий держать и код записи — за Ticket-ом 10.
```

- Что делает: кладёт несохранённую правку Full mode и прежние версии файлов в папку данных worfy, а не в checkout.
- Почему здесь: файл — новый ADR, который называет тикет; правило — возражение критика 1, принятое владельцем (spec,
  «Решения владельца»). Когда правка уходит из папки данных, spec не говорит: это довод ADR, он так и помечен.
- Без него: Ticket 10 мог бы держать правку в checkout, который держит Orchestrator и который отстаёт от main.
- Требование: [Решения владельца](../spec.md#решения-владельца)
- Риски и пробелы test-ов: имена файлов и предел числа версий не выбраны; их проверят contract test-ы канала правки в
  Ticket-е 10.

## 3. «Save» в Full mode и в Silent mode

Code: `docs/adr/0123-epic-overview-and-hand-edit.md:75-89` · key lines: 76, 79, 85, 87

```md
5. **«Save» в Full mode — сообщение Orchestrator-у** (spec, «Решение», 5; «Решения по реализации», «Save» в Full mode).
   - «Save» отдаёт Orchestrator-у все несохранённые правки Project-а: путь, версия main и текст каждой. Orchestrator
     делает commit в ветку от main и открывает docs PR, как при `product_save`. Сигнал сохранения выходит за пределы
     `docs/product/` (Ticket 11). Сам worfy не commit-ит, не открывает PR и checkout не трогает (ADR-0107).
   - **Поверх никто не пишет.** Если main изменил файл после версии правки, Orchestrator этот файл не commit-ит и сообщает
     об этом; правка остаётся в папке данных, и человек видит обе версии — main и свою.
   - «Undo» несохранённой правки возвращает прежний текст из папки данных; правка, которую уже влил docs PR, отменяется
     новой правкой и новым «Save».

6. **«Save» в Silent mode — сама запись в Workflow folder** (spec, «Решение», 5; «Риски», первый пункт).
   - «Save» пишет файл в Workflow folder — без PR, без пометки «not in main yet» и без commit-а worfy: Workflow folder в
     Silent mode сама источник правды (ADR-0042), а `product_save` там ничего не отправляет.
   - **Сверка версии.** Перед записью worfy сравнивает файл на диске с версией, которую прочитал. Если файл изменили
     `bin/ticket`, агент или человек снаружи, worfy поверх не пишет: правка остаётся, и человек видит обе версии.
   - «Undo» пишет прежнюю версию из папки данных той же записью и с той же сверкой.
```

- Что делает: разводит «Save» по режимам: в Full mode — сообщение Orchestrator-у на docs PR, в Silent mode — запись файла
  со сверкой версии.
- Почему здесь: оба пути — spec, «Решение», пункт 5; правило Silent mode владелец принял словом «да». Что `product_save`
  в Silent mode ничего не отправляет, говорит `src/main/product/save-signal.ts` («Silent mode: nothing to save»).
- Без него: в Silent mode правка не дошла бы до файла, а запись без сверки вернула бы старый `Status:` после
  `bin/ticket`, который переписывает файл целиком.
- Требование: [Решение](../spec.md#решение)
- Риски и пробелы test-ов: между сверкой и записью остаётся короткое окно, у `bin/ticket` нет блокировки файла (ADR,
  «Последствия»); отказ при изменённом файле проверят contract test-ы Ticket-а 10.

## 4. Amendment ADR-0002 — в Silent mode worfy пишет файл по правке человека

Code: `docs/adr/0002-worfy-is-a-view-over-the-workflow.md:21-27` · key lines: 22, 24, 26

```md
- 2026-12-08 — исключение по [ADR-0123](0123-epic-overview-and-hand-edit.md) (Epic `worfy-epic-overview`, Ticket 03),
  только для Silent mode: по «Save» и «Undo» человека в обзоре Epic-а main пишет в Workflow folder файл, который человек
  поправил, — текст spec-а, Ticket-а или материала-документа, со сверкой версии. В Silent mode Workflow folder сама
  источник правды, и PR там нет. В Full mode commit делает Orchestrator, как сейчас: worfy отдаёт ему правки сообщением,
  он делает commit в ветку от main и открывает docs PR. Строки шапки Ticket-а (`Status:`, `Blocked by:`, `PR:` и другие)
  worfy не пишет ни в одном режиме: их пишет только `bin/ticket`. Статус Ticket-ов и Epic-ов worfy по-прежнему меняет
  только инструментами workflow.
```

- Что делает: дописывает к ADR-0002 датированное исключение только для Silent mode и оставляет Full mode как был.
- Почему здесь: файл назван в тикете; принятый текст ADR не переписывается, меняет его датированный Amendment (правило
  ADR проекта).
- Без него: Ticket 10 писал бы файлы Workflow folder вопреки ADR-0002.
- Требование: [Что строить](../issues/03-adr-обзор-epic-а-и-правка-руками.md#что-строить)
- Риски и пробелы test-ов: not recorded.

## 5. Amendment ADR-0005 — исключение только для Silent mode

Code: `docs/adr/0005-worfy-own-state-inventory.md:250-260` · key lines: 250, 253, 255, 258

```md
- 2026-12-08 — Epic `worfy-epic-overview`, Ticket 03 ([ADR-0123](0123-epic-overview-and-hand-edit.md)): исключение только
  для Silent mode — worfy пишет в Workflow folder правку человека, сделанную в обзоре Epic-а: по «Save» и «Undo» main
  пишет поправленный файл (spec, Ticket или материал-документ), только если файл на диске совпал с прочитанной версией, и
  без строк шапки Ticket-а. Больше ничего: других файлов Workflow folder, кроме `mind-map.json` по исключению 2026-11-07
  (ADR-0101), worfy не пишет, commit-ов и PR не делает.
  - Для Full mode исключения нет: в checkout и в репозиторий Project-а worfy не пишет, ADR-0107 не меняется. Несохранённая
    правка (путь, blob версии main, текст) — новое место состояния в `WORFY_DATA_DIR`; в репозиторий её приносит docs PR
    Orchestrator-а по «Save».
  - В обоих режимах прежнюю версию файла перед записью worfy кладёт в `WORFY_DATA_DIR`, для «Undo». Имена файлов и код
    записи — за Ticket-ом 10. На другие Machine эти записи не синхронизируются; Linked machine правит только при Full
    access, на Machine Project-а (ADR-0066).
```

- Что делает: вносит в инвентарь ADR-0005 исключение для Silent mode и два новых места состояния в папке данных.
- Почему здесь: файл назван в тикете; «исключение только для Silent mode, больше ничего» — «Что строить», 2. Оба места
  названы так же, как в Amendment-е 2026-11-07 про `mind-map.json`.
- Без него: ADR-0005 разрешал бы worfy в Workflow folder только `mind-map.json`.
- Требование: [Что строить](../issues/03-adr-обзор-epic-а-и-правка-руками.md#что-строить)
- Риски и пробелы test-ов: e2e test Silent Project-а пока требует «ничего не пишется»; правило меняет Ticket 10.

## 6. Что сознательно не меняли

ADR-0107 не тронут: Full mode по-прежнему читает main и не пишет в checkout. ADR-0066 и исключение ADR-0101 для
`mind-map.json` не меняются. Feature pages не тронуты: поведение пока прежнее, страницы — Ticket 14. Кода нет.

- Требование: [Что строить](../issues/03-adr-обзор-epic-а-и-правка-руками.md#что-строить)

## 7. Как проверено

`pnpm lint` — exit 0 (в нём `check-feature-docs`, `check-personal` и `evidence-check --changed`); `pnpm typecheck` —
exit 0; `node scripts/vitest-electron.mjs test/unit/docs-adr-order.test.ts test/contract/docs.test.ts
test/unit/adr-section.test.tsx` — exit 0. Форму и состав документов проверила отдельная проверка вне git: красная до
документов, зелёная после, три mutant-а красные. Gate fast не запускался: так велит бриф, полный набор test-ов идёт в CI.

- Требование: [Готово, когда](../issues/03-adr-обзор-epic-а-и-правка-руками.md#готово-когда)

## Проверить себя

1. Человек поправил абзац spec-а в Full mode и ещё не нажал «Save». Где лежит правка и что видят агенты?
   - Ответ: в папке данных worfy, с версией main; агенты её не видят, в checkout и в репозиторий она не попадает
   - Строки: `docs/adr/0123-epic-overview-and-hand-edit.md:66-67`
2. В Silent mode, пока человек правил Ticket, `bin/ticket` записал новый `Status:`. Что сделает «Save»?
   - Ответ: сверка версии не совпадёт, и worfy поверх не напишет; правка останется, человек увидит обе версии
   - Строки: `docs/adr/0123-epic-overview-and-hand-edit.md:87-88`
3. Почему исключение ADR-0005 касается только Silent mode?
   - Ответ: в Full mode worfy в репозиторий не пишет вовсе: правка живёт в папке данных, а в main её приносит docs PR
     Orchestrator-а
   - Строки: `docs/adr/0005-worfy-own-state-inventory.md:255-257`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Round 2 (head bef07be64), checked by the orchestrator on the delta since 65891c5e6:
> - The med finding of r1 is fixed: `docs/adr/0005-worfy-own-state-inventory.md` Amendment now reads "других файлов Workflow folder, кроме `mind-map.json` по исключению 2026-11-07 (ADR-0101), worfy не пишет", consistent with lines 41-43 of the same ADR. ADR-0002's Amendment has no such absolute wording (only the ticket header lines, in every mode) — unchanged, correct.
> - The low of r1 is fixed: ADR-0123 now says in Silent mode worfy "пишет теперь и правку человека" (before: only `mind-map.json`, ADR-0101).
> - The delta touches only these two lines and the code story's quote and line numbers; no other change.
>
> Review depth: medium — the ticket's review depth; round 2 checked on the delta by the orchestrator
> Review tokens: not measured
