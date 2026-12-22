# 272 — Masking: вопросы агента и уведомления уходят на Linked machine без имён вместо значений

Type: task
Status: done 2026-12-22T15:56Z
PR: #3280
Branch: worfy-polish/272
Blocked by: —
Source: review PR #3230 (audit-2026-12-21/11), 2026-12-22. Начинать после merge этого PR-а: он вводит общее место,
где событие клиента маскируется.

Кто: агент. Глубина review — `high`: это выход данных с машины.

## Что происходит

Audit 11 закрывает живые события Session-а: Linked machine получает имена `‹TYPE_N›` вместо значений. Остались три пути:

- **`asks.get` и `asks.changed`** (`src/main/ipc/asks.ts`, `asksHandlers`): список вопросов уходит удалённому клиенту
  как есть. В нём команда из запроса разрешения и текст вопросов агента.
- **Уведомления** (`src/main/notify.ts`, `notify` → `this.link?.send(note)`): одна и та же запись показывается здесь и
  отправляется на Linked machines. В её тексте команда, вопрос или начало ответа агента.
- **Ошибка, на которой остановилась Session,** в `sessions.changed` и `orchestrator.changed`: её текст уходит как есть.

`docs/features/masking.md` перечисляет эти тексты в разделе «What Masking does not cover»; после тикета строка уходит.

## Что делаем

Все три пути маскируют текст для удалённого клиента тем же способом, что и живые события после audit 11. На своей машине
вопрос и уведомление показывают настоящие значения, как сейчас. Ответ, пришедший с Linked machine, переводится обратно
в значения до того, как попадёт агенту. Masking не сработал (нет словаря, ошибка) — текст на Linked machine не уходит,
вместо него короткая строка без содержания.

## Готово, когда

- [ ] Test: удалённый клиент получает от `asks.get` и в `asks.changed` имена вместо значений — команда запроса
      разрешения, вопрос, варианты ответа; местный клиент получает значения.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/linked-texts.test.ts test/contract/masking-link.test.ts` exit 0 · mac - · 922726fe38088a019bc0b7d27fd3675ec0a3d86a
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/linked-texts.test.ts test/contract/masking-link.test.ts --repeats 9` exit 0 · mac - · 25ef5d1f2f0baf0d4dc59889c9a6aef70291e319
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/client-events-senders.test.ts test/contract/orchestrator.test.ts test/contract/linked-texts.test.ts --repeats 9` exit 0 · mac - · 9cec57a75d90c8bfadae57d12407c0f0b7037da2
- [ ] Test: уведомление на Linked machine — с именами, показанное здесь — со значениями; виды `result`,
      `permission_request` и вопрос.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/linked-texts.test.ts test/unit/notify.test.ts` exit 0 · mac - · 922726fe38088a019bc0b7d27fd3675ec0a3d86a
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/linked-texts.test.ts test/unit/notify.test.ts --repeats 9` exit 0 · mac - · 25ef5d1f2f0baf0d4dc59889c9a6aef70291e319
- [ ] Test: ответ с Linked machine, в котором стоит имя, доходит до агента со значением.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-link.test.ts` exit 0 · mac - · 922726fe38088a019bc0b7d27fd3675ec0a3d86a
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/linked-texts.test.ts test/contract/masking-link.test.ts --repeats 9` exit 0 · mac - · 25ef5d1f2f0baf0d4dc59889c9a6aef70291e319
- [ ] Test: текст ошибки Session в `sessions.changed` и `orchestrator.changed` — с именами на Linked machine, со
      значениями здесь.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/client-events-senders.test.ts` exit 0 · mac - · 922726fe38088a019bc0b7d27fd3675ec0a3d86a
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/client-events-senders.test.ts --repeats 9` exit 0 · mac - · 25ef5d1f2f0baf0d4dc59889c9a6aef70291e319
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/client-events-senders.test.ts test/contract/orchestrator.test.ts test/contract/linked-texts.test.ts --repeats 9` exit 0 · mac - · 9cec57a75d90c8bfadae57d12407c0f0b7037da2
- [ ] Test: ошибка masking — текста на Linked machine нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/linked-texts.test.ts test/contract/client-events-senders.test.ts` exit 0 · mac - · 922726fe38088a019bc0b7d27fd3675ec0a3d86a
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/linked-texts.test.ts test/contract/client-events-senders.test.ts --repeats 9` exit 0 · mac - · 25ef5d1f2f0baf0d4dc59889c9a6aef70291e319
- [ ] `docs/features/masking.md` больше не называет эти тексты непокрытыми.
  - evidence: commit pass · worfy-polish/272: the docs of Masking, tests of a two-line value and of the Schedule's folder · - - · e4ea3106653b259dc48197a859c168802e4cf283
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3263 · - - · e6c03d7c7db88e1bfa44df7328fe97c155cee6ad

## Где в коде

- `src/main/ipc/asks.ts` — `asksGet`, `asksChanged`
- `src/main/notify.ts` — `notify`, `SharedNote`
- `docs/features/masking.md`

## Итог

- Общее место — `textForLinked` в `src/main/agent/client-events.ts`: текст идёт через тот же `HistoryMasker`, что история
  и живые события. Живая Session маскируется своей таблицей, закрытая — сохранённой, текст без Session (Run, Ticket,
  Schedule) — категориями и списком слов Project-а. Не вышло — `Not shown here: worfy could not mask this text`.
- Asks: hub хранит источники последней сборки и для Linked machine собирает из них тот же список с другими текстами
  (`src/main/asks/linked.ts`). Revision общая, список окон не меняется.
- Уведомления: запись для Linked machine делается отдельно и только когда её есть кому послать. Маскируется целый текст,
  обрезка потом и не внутри имени.
- Ошибка Session, причина обрыва при restart-е и status block Orchestrator-а замаскированы и в событиях, и в ответах
  `sessions.*` и `orchestrator.*`.
- Status block для Linked machine собирается заново из фактов, из которых построен (`Orchestrators.statusBlockThrough`):
  каждый текст маскируется до склейки в одну строку. Иначе таблица или значение на двух строках уходили как есть. Блок
  из transcript-а маскируется тем текстом, который написала model.
  Построенный блок пишет только `setView`, вместе с его фактами: показать блок без них нельзя.
- Имя инструмента и команда в Ask маскируются по отдельности: иначе таблицу в начале команды не узнать.
- Настройки Project-а не читаются — текст без Session не уходит: слова владельца известны только из них.
- Уведомление о переносе файла (пункт из worfy-polish/284) называет старый и новый путь; длинный путь обрезан с начала,
  после маскировки. Test: `test/contract/linked-texts.test.ts`, «of a file change that waits».
- Набранный на Linked machine ответ: имя заменяется значением, только если само значение стоит в этом вопросе. Имя,
  которое написал сам агент или которого в вопросе нет, остаётся именем: иначе агент получил бы скрытое от него.
- Уходит как есть: перечислено в `docs/features/masking.md`, раздел «What Masking does not cover».
- Кроме «Где в коде» изменены: `src/shared/asks/asks.ts`, `src/main/asks/`, `src/main/link/notes.ts`,
  `src/main/schedules/run.ts`, `src/main/agent/` (`client-events.ts`, `session/masking.ts`, `app-node-sessions.ts`,
  `app-orchestrators.ts`, `orchestrator.ts`), `src/shared/agent/app-status.ts`, `src/main/ipc/sessions.ts`,
  `src/main/ipc/orchestrator.ts`.
