# 206 — Иконки Copy и Fork под сообщением, как в Claude Code

Type: feature
Status: claimed 2026-12-03T08:42Z
Branch: worfy-polish/206
Blocked by: None — can start immediately
Source: владелец 2026-12-03 (screenshot строки действий Claude Code под сообщением), переделка worfy-polish 180.

Кто: агент. Глубина review — `medium`.

## Что происходит

- «Fork from here» — текстовая кнопка поверх строки сообщения, в верхнем углу (`.w-tr__fork`, `session.css`; `Transcript.tsx`).
- Копирования целого сообщения нет.

## Что строить

1. Под сообщением (prompt и text) в чате Session и Orchestrator-а — строка иконок, как в приложении Claude Code: Copy и Fork from here. Других кнопок
   нет. У каждой tooltip и имя для screen reader; прежняя текстовая кнопка уходит.
2. Место под строку зарезервировано всегда: при наведении ничего не сдвигается, высота строки не меняется. Отступ между
   сообщениями от этого почти не растёт: строка занимает нынешний промежуток, где он есть.
3. Показ — только CSS: `:hover` строки сообщения и `:focus-within`, `opacity` без сдвига; на `@media (hover: none)` видна всегда. Ни одного
   listener-а mouseenter/mouseleave и ни одного state на наведение. Клик — один обработчик на список (delegation по `data-*`), а
   не функция на каждую строку. Строк в длинном транскрипте тысячи: окно отрисовки (`rowWindow`) и `ROW_ESTIMATE` учитывают
   новую высоту, бюджет worfy-perf (50 ms) держится.
4. Copy кладёт в буфер исходный Markdown сообщения (у prompt — текст без служебных строк); иконка на 1,5 s становится галочкой, для
   screen reader — «Copied». У сообщения с идущим streaming-ом — текст на момент клика.
5. Fork виден там же, где сейчас (своя Session Claude Code); где его нет — внешняя Session, Subagent, Codex — только Copy.
   В чате Product Session под сообщением — только Copy.

## Где в коде

- `src/renderer/session/Transcript.tsx`, `src/renderer/session/session.css`, `src/renderer/session/fork.ts`, `src/renderer/session/transcript-view.ts`,
  `src/renderer/session/fold.ts`
- `test/unit/session-fork.test.tsx` и unit test-ы транскрипта
- `docs/features/sessions.md`
- `.scratch/worfy-polish/issues/206-иконки-copy-и-fork-под-сообщением.md`
- `.scratch/worfy-polish/stories/206-иконки-copy-и-fork-под-сообщением.md`

## Готово, когда

- [ ] Copy и Fork иконками под сообщением; Fork ведёт туда же, что раньше; Copy — исходный текст: test-ы.
- [ ] Нет listener-ов и state на наведение, один обработчик клика: test; высота строки с наведением и без одинакова (правила CSS).
- [ ] Внешняя Session, Subagent, Codex, Product Session: нужный набор иконок — test-ы. Клавиатура: иконки достижимы Tab-ом.
- [ ] Feature page; `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Сделай: в Stable worfy открой чат Orchestrator-а и проведи мышью по сообщениям → Должно быть: под сообщением появляются две
  иконки, текст не дёргается, Copy копирует, Fork открывает новую Session.
  - needs: mac stable
