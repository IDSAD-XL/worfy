# 04: Чат и история показывают сообщение без MODEL_LINE Masking-а

Type: task
Status: done 2026-12-22T03:05Z
PR: #3235
Branch: worfy-habits/04
Blocked by: 03
Source: [spec.md](../spec.md), «Что делаем», 3; ADR-0126, Amendment 2026-12-21

Кто: агент. Глубина review — `medium`.

Сужен 2026-12-21: Habit-ы идут через hook и текст владельца не меняют (ADR-0126, Amendment 2026-12-21), вырезать их
нечего. Остался пробел Masking, который прежний план закрывал тем же вырезом. Ждёт Ticket 03 только потому, что оба
правят `src/shared/transcript/parse.ts`.

## Что происходит

Masking дописывает строку `MODEL_LINE` (`src/main/agent/session/masking.ts:48`) в конец первого замаскированного
сообщения Session-а, только для модели. Transcript Claude и история Codex хранят текст, который получила модель, — с
этой строкой. Чат при повторном открытии читает его: `src/shared/transcript/parse.ts` (`userRecord`), Codex —
`src/main/vendors/codex/history.ts:192`. Никто `MODEL_LINE` при чтении не убирает: владелец видит в своём сообщении
чужую английскую фразу. Живой чат отбрасывает повтор своего эха по равенству текста
(`src/renderer/session/store.ts:549`): с `MODEL_LINE` в записи transcript-а равенство ломается, и сообщение может
показаться дважды.

## Что делаем

1. Одна точка выреза там, где запись пользователя становится `notice kind:'user'` (Claude и Codex): константа
   `MODEL_LINE` убирается из конца текста вместе с разделителем, который Masking ставит перед ней. Только из конца:
   `MODEL_LINE` в середине текста — слова владельца, их не трогать.
2. Сравнение эха — по тексту после выреза.
3. Функция выреза — одна, рядом с `MODEL_LINE` или в общем коде разбора; где она работает (main или renderer) — выбрать
   по коду и описать в «Итог».
4. Других читателей transcript-а (поиск, название Session-а, Run history, turns) сверить grep-ом: если они показывают
   `MODEL_LINE` владельцу — тот же вырез; если нет — строка в «Итог».

## Готово, когда

- [ ] Unit test `masking-model-line-history.test.ts`: запись transcript-а Claude с `MODEL_LINE` в конце → notice с
      текстом владельца; без неё — без изменений; `MODEL_LINE` в середине текста — не трогается.
  - evidence: review pass · PR #3217 · - - · 0ad8459fca5dee88d49b5618ac905ae427d260f5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-model-line-history.test.ts test/unit/masking-model-line-echo.test.tsx --repeats 9` exit 0 · mac - · 5ab4b955f74cc6b9f11a5ed1a8638dae1ec23018
- [ ] Test: история Codex — то же.
  - evidence: review pass · PR #3217 · - - · 0ad8459fca5dee88d49b5618ac905ae427d260f5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-model-line-history.test.ts test/unit/masking-model-line-echo.test.tsx --repeats 9` exit 0 · mac - · 5ab4b955f74cc6b9f11a5ed1a8638dae1ec23018
- [ ] Test: живое эхо + запись transcript-а с `MODEL_LINE` — одно сообщение, не два.
  - evidence: review pass · PR #3217 · - - · 0ad8459fca5dee88d49b5618ac905ae427d260f5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-model-line-history.test.ts test/unit/masking-model-line-echo.test.tsx --repeats 9` exit 0 · mac - · 5ab4b955f74cc6b9f11a5ed1a8638dae1ec23018
- [ ] Test: Session, созданная Fork from here из Session с Masking-ом (новый id), показывает текст владельца без
      `MODEL_LINE`.
  - evidence: review pass · PR #3217 · - - · 0ad8459fca5dee88d49b5618ac905ae427d260f5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-model-line-history.test.ts test/unit/masking-model-line-echo.test.tsx --repeats 9` exit 0 · mac - · 5ab4b955f74cc6b9f11a5ed1a8638dae1ec23018
- [ ] Свой mutant (вырез из любого места текста, а не из конца) — test красный.
  - evidence: review pass · PR #3217 · - - · 0ad8459fca5dee88d49b5618ac905ae427d260f5
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
- [x] (вручную) Владелец: Session с замаскированным значением, закрыть и открыть заново — в чате нет фразы «Values
      written as ‹TYPE_N› were hidden…».
  - needs: mac
  - evidence: owner-check pass · 2026-12-28: Delegated by the owner 2026-12-09 (Q4: keep only what needs the owner); checked by an agent (worfy-guided-acceptance 01), not by the owner, on 17d054100: test/unit/masking-model-line-history.test.ts:56,61,146,175 (a reopened transcript has no such line); test/unit/masking-model-line-echo.test.tsx:22,34; vitest of the cited files EXIT=0 · mac dev · 17d05410052bbe5f0bfd700a0b338d8c65f0fafe

## Test-ы

- `test/unit/masking-model-line-history.test.ts` (new)
- `test/unit/masking-model-line-echo.test.tsx` (new): store renderer-а проверяется в проекте jsdom — `tsconfig.test.node.json`
  не берёт `src/renderer`

## Где в коде

- `src/shared/transcript/parse.ts`, `src/main/vendors/codex/history.ts`, `src/renderer/session/store.ts`
- `src/main/agent/session/masking.ts` (`MODEL_LINE` и функция выреза)

## Итог

- Где вырез: `withoutModelLine` в `src/shared/masking/model-line.ts`, туда же переехал `MODEL_LINE` (masking.ts его
  реэкспортирует). Вырез работает и в main, и в renderer, а `src/shared` и `src/renderer` не импортируют `src/main`
  (process-boundary в `eslint.config.js`), поэтому не в masking.ts. Точки: `userString` в `src/shared/transcript/parse.ts`
  (Claude: текст и аргументы slash command-а, `commandArgsWithoutModelLine`), `userText` и `titleOf` в
  `src/main/vendors/codex/history.ts` (Codex), ветка `default` в `src/renderer/session/store.ts` (живое эхо: сравнение
  и с вырезанным, и с исходным текстом), `promptOf` в `src/shared/flight-recorder/from-transcript.ts`.
- Строка вырезается из конца набранного текста — перед строками `Attached files/images`, которые `messageText` пишет
  после неё, — и только когда в остальном тексте есть placeholder или строка `Attached files` (только тогда Masking её
  добавляет, `SessionMasker.modelLineFor`). Та же фраза последним абзацем сообщения без них — слова владельца.
- Другие читатели (п. 4): поиск (`claude-home/search.ts`), название Session-а Claude (`registry.ts` `firstPrompt`),
  turns (`usage/transcript-index/turns.ts`), Fork from here читают через `parse.ts` — уже без строки. Flight Recorder
  читает сырой текст сам (`from-transcript.ts`): вырез в `promptOf`, через него `wavePromptTimes` находит prompt Wave-а с
  Masking-ом; начало turn-а (`startTurn` из `userText`) ищет в тексте только Ticket-ы, а `MODEL_LINE` их не называет —
  не тронут. Название Session-а Codex (`thread.preview`) — тот же вырез в `titleOf`. `description` Subagent-а Codex
  (`subagents.ts`) — текст родительского агента, Masking туда строку не пишет.
