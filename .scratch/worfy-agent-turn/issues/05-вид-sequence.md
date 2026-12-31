# 05: Вид Sequence в Session view и в view Subagent-а

Type: task
Status: done 2026-12-09T08:13Z
PR: #2832
Blocked by: 03, 04
Source: [spec.md](../spec.md), «Ticket-ы», 5; «Решение», 1–3; «Решено советником» («Шапка», «Объём», «Privacy»);
«Решения по реализации» («Вид»); «Решения по test-ам», Component и e2e; решения владельца (вариант A, читаемость);
истории 2, 3; «Риски» («Шапка Session view»); «Волны», Wave 3

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Transcript — плоский список: вызов tool — строка с галочкой или ошибкой (`docs/features/transcripts-and-usage.md`).
- Шапка Session view — 44 px, одна строка, `overflow: hidden` (`src/renderer/session/session.css`, `.w-session__header`).
  Рядом — кнопка Hide tools (`src/renderer/session/HideToolsButton.tsx`).
- Переключатель — `SegmentedControl` (`src/renderer/theme/primitives.tsx:76`).
- View Subagent-а — read-only transcript из файла (`src/renderer/session/ExternalSessionPanel.tsx`; `OpenedSession` с
  `agentId`, `src/renderer/session/navigation.ts`).
- Модель старого хода даёт Ticket 04, окно строк — Ticket 03. Вид — вариант A
  [прототипа](../../../docs/product/affectui/prototype-agent-turn.html); данные прототипа выдуманы.

## Что строить

1. Переключатель `Transcript | Sequence` справа в шапке Session view, рядом с Hide tools, и в read-only view
   Subagent-а. В режиме Sequence Hide tools скрыт. Шапка помещается в одну строку при окне по умолчанию.
2. Выбор хода: `‹ Prompt 5 of 6 · 3 turns ›`. Разделы: `Turn 1 · you`, `Turn 2 · report from Explore`; раздел
   сворачивается в строку с длительностью и числом шагов.
3. Sequence diagram, вариант A:
   - lifeline-ы You, Agent, каждый Subagent, каждый вызванный tool;
   - вызов — сплошная стрелка, имя tool — цветной chip, аргумент моноширинным: у файла имя жирным и папка бледно, у
     команды программа жирным;
   - короткий удачный ответ — `✓ 0.4 s` на строке вызова; пунктирная стрелка — у ошибки, вызова от 10 с, отчёта
     Subagent-а, ожидания человека;
   - рамки `parallel ×N` и `retry ×N`; повторы подряд сворачиваются (`Read ×14`);
   - lifeline Subagent-а — от запуска до отчёта; Subagent после следующего сообщения — пунктиром за конец хода, с
     отметкой; compaction — полоса через все lifeline-ы.
4. Щелчок по шагу — панель: tool, аргумент, начало, длительность, первая строка результата или ошибки, «Show in
   Transcript» (переключает на Transcript и прокручивает к строке).
5. Строки рисуются через общий модуль Ticket-а 03, не больше 250 около видимой области. Текст — те же замаскированные
   события, что у Transcript.
6. Свой компонент на токенах worfy; код прототипа не берётся.

## Где в коде

- `src/renderer/agent-turn/` — новый вид Sequence (имена — предложение; PR называет файлы)
- `src/renderer/session/SessionView.tsx`, `src/renderer/session/session.css` — шапка и переключатель
- `src/renderer/session/HideToolsButton.tsx` — скрыт в режиме Sequence
- `src/renderer/session/ExternalSessionPanel.tsx` — переключатель в view Subagent-а
- `src/renderer/session/Transcript.tsx` — «Show in Transcript» прокручивает к строке
- `src/shared/ipc/claude-home.ts` — запрос модели хода (канал Ticket-а 04), только вызов
- `test/unit/sequence-view.test.tsx` (новый), `test/unit/session-view.test.tsx`, `test/unit/transcript-hide-tools.test.tsx`
- `test/e2e/session-view.spec.ts` — Session view → Sequence

## Test-ы

- Component: chip и аргумент (файл, команда); компактный ответ и пунктирные стрелки; рамки parallel и retry;
  сворачивание разделов и повторов; панель шага и «Show in Transcript»; переключатель и скрытый Hide tools; view
  Subagent-а с переключателем.
- e2e на fake agent: Session view → Sequence на ходе с вызовами и Subagent-ом; шапка в одну строку при окне по
  умолчанию.

## Готово, когда

- [ ] Component test-ы Sequence из «Test-ы» зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/sequence-view.test.tsx test/unit/session-view.test.tsx test/unit/transcript-hide-tools.test.tsx` exit 0 · mac - · f1aadb1dadc138b4f033b312f75946ed0bb6bf28
  - evidence: review pass · PR #2832 · - - · 22ebe8a45161265d5bce1ac08a96ecd89b47ba50
- [ ] e2e `test/e2e/session-view.spec.ts` со сценарием Sequence зелёный в `ci-ok`.
  - evidence: review pass · PR #2832 · - - · 22ebe8a45161265d5bce1ac08a96ecd89b47ba50
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48253386765/job/148141394526 · ci - · 22ebe8a45161265d5bce1ac08a96ecd89b47ba50
- [x] (вручную) Сделай: в Stable worfy открой Session Orchestrator-а, переключи на Sequence, листай ходы → Должно быть:
      chip tool и аргумент читаются, ответы на строке вызова, шапка не обрезана.
  - needs: mac stable
  - evidence: owner-check pass · 2026-12-31: все 3 норм (the three windows of the copy, trial of worfy-guided-acceptance/01) · mac stable · 38fb544d4

## Итог

**Вид.** Новая папка `src/renderer/agent-turn/`. `sequence.ts` — чистая раскладка хода в строки: lifeline-ы You, Agent,
каждый Subagent и каждый tool; разделы `Turn 1 · you` / `Turn 2 · report from Explore` со сворачиванием; вызов —
сплошная стрелка с chip-ом tool и аргументом (`argumentParts`: у файла имя жирным, папка бледно, путь Windows тоже; у
команды программа жирным); короткий удачный ответ `✓ 0.4 s` на строке вызова (`compactAnswer`, порог `LONG_CALL_MS`
10 с), у ошибки и длинного вызова — своя пунктирная стрелка; рамки `parallel ×N` и `retry ×N` из групп модели; три и
больше удачных вызова одного tool подряд — строка `Read ×N`, открывается щелчком; шаги Subagent-а — в разделе по своему
времени; всё, что после следующего сообщения человека, — после строки «Your next message», отчёт помечен; compaction
— полоса. `SequenceView.tsx` рисует это: выбор хода `‹ Prompt N of M · K turns ›`, строки через `rowWindow`
(`src/renderer/session/row-window.ts`, не больше 250; высоты строк фиксированы, поэтому без измерения), панель шага
(tool, аргумент, начало, длительность, первая строка результата или ошибки, «Show in Transcript»). `sequence.css` — на
токенах worfy.

**Откуда ход.** Ход Session — готовая модель канала Ticket-а 04: `turn-store.ts` подписывается на
`claudeHome.watchAgentTurn` через общий `pushedChannel`, пока ход на экране; ход Codex Session спрашивается один раз
`claudeHome.agentTurn`. Канал не менялся. Список ходов для «Prompt N of M» — сообщения человека среди событий, которые
держит Transcript, по правилу модели (`agentTurns`); пока у Transcript есть непрочитанное начало файла, подпись —
«of the last M», а ‹ на первом ходе читает его. Поле со счётом ходов в канал не добавлено: оно потребовало бы читать
весь transcript в worker-е при каждом push. View Subagent-а строит модель своего хода из уже прочитанных событий: канал
по `agentId` ход не отдаёт. Текст — тот же, что в событиях Transcript, с placeholder-ами Masking.

**Шапка и переключатель.** `ViewSwitch.tsx` — `SegmentedControl` `Transcript | Sequence` справа рядом с Hide tools в
`SessionView.tsx` и `ExternalSessionPanel.tsx` (у Product Session нет). В режиме Sequence Hide tools не рисуется, find
bar тоже; Transcript остаётся смонтированным, но скрытым (`.w-session__transcript-slot`). В окне по умолчанию сегменты —
иконки с именем в aria-label и tooltip, имена видны при шапке от 1400 px (`session.css`), как слово «← Orchestrator».
`session-mode.ts` держит режим и «Show in Transcript»: переключает на Transcript и передаёт ему `jump` с id вызова.
`Transcript.tsx` (`jumpsTo`) находит строку группы вызовов (свёрнутую Hide tools тоже) или строку Subagent-а, которого
вызов запустил; строку прокручивает в середину и на 1,6 с подсвечивает. Шаг Subagent-а ведёт к вызову, который его
запустил.

**Feature page.** `docs/features/transcripts-and-usage.md` — абзац «Sequence», пункт в «How it works», строка таблицы и
test; `docs/features/sessions.md` — шапка Session view. Русские страницы не правились (ADR-0088).

**Проверено.** `test/unit/sequence-view.test.tsx` (новый) красный до вида, зелёный после; `session-view.test.tsx` —
переключатель и скрытый Hide tools, у Product Session переключателя нет; `transcript-hide-tools.test.tsx` — прыжок к
вызову по id. 32 файла test-ов модулей — exit 0 (863 test-а); `pnpm typecheck`, `pnpm lint` — exit 0. Mutant-ы: без
порога 10 с, Hide tools в режиме Sequence, прыжок без строк вызовов, пропущенная группа parallel — все красные. e2e
`test/e2e/session-view.spec.ts` (Sequence на ходе с вызовами и Subagent-ом, шапка в 1280 px, «Show in Transcript»)
написан и проверен typecheck-ом, локально не запускался — его гоняет CI. Ручной пункт ждёт владельца.

**После review.** Первый раунд — REJECTED. Исправлено, каждое с test-ом, красным на mutant-е: «Show it» комментария в
режиме Sequence переключает на Transcript (новый `jump` панели в `session-mode.ts`); пустой вид, когда последнее
сообщение человека лежит до прочитанных 4 МБ, показывает «‹ Load earlier»; ошибка внутри серии одного tool не
сворачивается в `Read ×N`; закрытие вида снимает подписку. Комментарий `ViewSwitch.tsx` исправлен: `SessionPanel` не
пересоздаётся по Session, поэтому режим переходит к другой Session этой панели; окно Subagent-а открывается на
Transcript.

**После красного CI.** Цвет Subagent-а в виде Sequence берётся из token-а `--sequence-subagent` (`tokens.css`): вне
темы `kind-*` называют только три разрешённых файла. Шапка на Windows при 1280 px отдала переключателю всё место имени
модели. Слова «this session» у поля Week теперь показываются только в шапке от 1400 px, а tooltip поля по-прежнему
говорит, чья это доля.
