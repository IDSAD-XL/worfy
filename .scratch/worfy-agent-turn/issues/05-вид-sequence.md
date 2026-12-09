# 05: Вид Sequence в Session view и в view Subagent-а

Type: task
Status: claimed 2026-12-09T05:55Z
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
- [ ] e2e `test/e2e/session-view.spec.ts` со сценарием Sequence зелёный в `ci-ok`.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Сделай: в Stable worfy открой Session Orchestrator-а, переключи на Sequence, листай ходы → Должно быть:
      chip tool и аргумент читаются, ответы на строке вызова, шапка не обрезана.
  - needs: mac stable
