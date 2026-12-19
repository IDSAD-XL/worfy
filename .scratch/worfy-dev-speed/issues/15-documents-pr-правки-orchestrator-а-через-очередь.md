# 15: Documents PR — правки документов Orchestrator-а идут через очередь `land`, сброс не на каждый Ticket

Type: task
Status: blocked 2026-12-19T06:20Z
Blocked reason: merged in #3172 (3b959ab); item 3 waits for the 7-day dev-speed measurement after 2026-12-26
Branch: worfy-dev-speed/15
Blocked by: —
Source: [Ticket 10](10-повторный-замер.md), «Итог», метрика «Доля documents PR среди merged PR» (49.7 % при цели ≤ 20 %;
0.99 documents PR на merged PR с кодом); [spec.md](../spec.md), «Цель и числа»; решение владельца 2026-11-29, 5

Кто: агент. Глубина review — `medium`. Платформенный PR (скрипт Harness): Windows verdict до merge (ADR-0056).

## Что сделать

Очередь отметок `done` (Ticket 04) работает, но documents PR почти столько же, сколько PR с кодом. По `git log
--first-parent` окна Ticket-а 10 (2026-11-30 … 12-07): 170 из 363 merge-ей — заголовки `docs`; из них 101 — documents PR
очереди («mark the tickets of #N done»), и 66 из этих 101 несут один PR с кодом; остальные 69 — правки самого
Orchestrator-а вне очереди: новые Ticket-ы и spec-и, 22 правки «Где в коде» и повторные `block`, черновики Product
Session. Очередь сбрасывается в конце каждой Wave и перед расчётом следующей (skill `epic-wave`), а `land --watch` —
когда старшей записи 60 min (`LAND_DOCS_AGE_S`); две трети сбросов окна несли один PR.

1. **Правки Orchestrator-а — в очередь.** Команда `land` (например `--docs-add <paths>` с причиной), которая кладёт
   изменённые файлы корня тикетов (`.scratch/`) в ту же очередь, что и отметки `done`; следующий сброс несёт их одним
   PR. Правка, которая нужна до следующего merge (trail Ticket-а перед claim, `block` для epic-status), — с
   `--docs now`, как сейчас; правило — в skill `epic-wave`.
2. **Сброс реже.** Сброс в конце Wave — только если в очереди есть запись старше `LAND_DOCS_AGE_S` или Wave последняя в
   Epic-е; `LAND_DOCS_AGE_S` — по замеру (сколько documents PR дал бы порог 1, 2, 4 h на merge-ах окна); `epic-status`
   по-прежнему показывает `merged (done pending #N)`.
3. Шапка `harness/bin/land`; skill `epic-wave`, разделы 1, 4 и 5; feature page об очереди, если она называет сброс.

## Где в коде

- `harness/bin/land` (очередь documents, `--docs-flush`, `LAND_DOCS_AGE_S`)
- `harness/bin/tests/land-docs-queue.test.sh`, `harness/bin/tests/land-docs-hold.test.sh`
- `harness/skills/epic-wave/SKILL.md`
- `docs/features/gate-and-github.md`

## Готово, когда

- [ ] `land-docs-queue.test.sh`: файлы `--docs-add` уходят в очередь и в один documents PR со следующим сбросом; файл вне
      корня тикетов — отказ с причиной; сброс в конце Wave без старой записи не открывает PR — красный до правки, exit 0
      после.
  - evidence: test-run pass · `bash harness/bin/tests/land-docs-queue.test.sh` exit 0 · mac - · 19672e723d268d64a831802223c0edcb8ae0e61d
  - evidence: test-run pass · `bash harness/bin/tests/land-docs-queue.test.sh` exit 0 · mac - · ff186b774c304820deb22187ef8809300c7ac2af
  - evidence: test-run pass · `bash harness/bin/tests/land-docs-queue.test.sh` exit 0 · mac - · 7288fbd37fa3444946baedc8da142cbd23198e47
- [ ] Замер порога п. 2 по merge-ам окна Ticket-а 10 — таблица в «Итог».
  - evidence: commit pass · worfy-dev-speed/15: threshold table of 1, 2, 4 h in the result section · - - · 19672e723d268d64a831802223c0edcb8ae0e61d
- [ ] Через 7 дней после merge `node scripts/dev-speed.mjs` за неделю: доля documents PR среди merged PR — число (цель
      ≤ 20 %).
- [ ] Shell test-ы Harness — exit 0; `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR,
      включая Windows verdict.
  - evidence: ci-check pass · ci-ok and lint-typecheck success on head 4547a40 of #3172; windows harness-scripts 1-3/3 passed · linux - · 4547a406f107bb3ff199a888e38cd08e6cd0b210

## Итог

**Сделано (2026-12-19, ветка `worfy-dev-speed/15`).**

- `land --docs-add <path>… --reason <text> [-C <dir>] [--docs now [--watch]]` кладёт правку Orchestrator-а в файлах
  корня тикетов в ту же очередь, что и отметки `done`: одна запись `a<k>` с причиной, байтами файлов и их базой (файл
  на `HEAD` checkout-а). Копии в checkout-е возвращаются к `HEAD` (новый файл удаляется, из индекса тоже), иначе
  fast-forward после сброса отказал бы. Сброс пишет правки до отметок `done`, каждый файл — через `git merge-file` с тем,
  что к тому времени есть на `main`; не сливается — правка `held` (red), `land --docs-drop a<k>` убирает её, а файлы
  остаются в `<queue>.dropped/a<k>/`. Файл вне корня тикетов, нечитаемый файл, очередь без настроек (её ещё не писал ни
  один запуск `land`) — exit 1, ничего не поставлено. `--docs now` сбрасывает очередь тем же запуском.
- `land --docs-flush --due` сбрасывает только при записи старше `LAND_DOCS_AGE_S` (или ведёт дальше открытый documents
  PR очереди), иначе строка `docs queue: not due — …` и `LAND=green`. `LAND_DOCS_AGE_S` по умолчанию — 14400 (4 h).
- Skill `epic-wave`: разделы 1 и 5 сбрасывают с `--due`, последняя Wave Epic-а — без него; раздел 4 («Merge with land»,
  пункт 4 документов) — правило `--docs-add` и `--docs now` для правки, нужной до следующего merge или dispatch.

**Замер порога (п. 2).** `git log --first-parent origin/main` за 2026-11-30 … 2026-12-07: 363 merge-а — 191 с кодом,
99 documents PR очереди, 57 правок Orchestrator-а только в `.scratch/` (из них 20 — trail и повторный `block`), 16
прочих документов (ADR, `docs/product` — вне корня тикетов, остаются отдельными PR). Модель: запись очереди на каждый
merge с кодом и каждую правку Orchestrator-а; сброс, когда старшей записи исполняется порог (`--watch` идёт всё время);
срочные правки — либо в очереди, либо `--docs now` (отдельный documents PR, забирающий очередь). Сегодня — 172
documents PR из 363 (47,4 %).

| Порог | Срочные правки в очереди | Срочные правки `--docs now` |
|---|---|---|
| 1 h | 104 из 295 — 35,3 % | 110 из 301 — 36,5 % |
| 2 h | 68 из 259 — 26,3 % | 79 из 270 — 29,3 % |
| 4 h | 48 из 239 — 20,1 % | 60 из 251 — 23,9 % |
| 8 h (для сравнения) | 34 из 225 — 15,1 % | 48 из 239 — 20,1 % |

Выбран 4 h: ближе всего к цели ≤ 20 % из трёх порогов Ticket-а. Сброс последней Wave Epic-а в модель не входит — он
добавит по documents PR на закрытый Epic. Не входит и сброс одиночного Ticket-а вне Wave: `ship-ticket`, шаг 9
(`step-9-merge.md`), сразу после его `land` запускает `land --docs-flush --watch` без `--due` — по documents PR на такой
Ticket; оценка 20 % его не учитывает.

**Rework, раунд 1 (после REJECTED #3172).**

- Windows CI: `grep -qx` брал путь `D:\a\_temp\…` как regex — теперь `grep -qF`; при `core.autocrlf` правка
  сравнивалась с CRLF-файлом worktree-а и вся становилась конфликтом — теперь `land` сравнивает и сливает байты так, как
  их хранит git (`HEAD:<path>` для `main`, `git hash-object` для правки). Тест с `core.autocrlf true` — в
  `land-docs-queue.test.sh`. Сообщение `bad` в новых проверках печатает весь вывод `land` одной строкой.
- Новый файл (Ticket, spec, картинка) — только с `--docs now`, иначе exit 1: в очереди его нет ни в checkout-е, ни на
  `main`, и следующий свободный номер (новый Ticket, rework Ticket `/worfy:owner-check`) занял бы его номер снова.
- Файл, который уже держит правка в очереди, — exit 1 с id этой правки: вторая правка начиналась бы с `HEAD`, и слияние
  могло бы отменить первую. Сначала сброс (`land --docs-flush`) или `--docs-drop`.
- `held` записи не считаются в «oldest»; `--docs-flush --due` при одних `held` записях печатает их строки и не даёт
  `LAND=green`. Пункт 3 «Готово, когда» (замер `scripts/dev-speed.mjs` через 7 дней после
merge) — после merge, не отмечен.
