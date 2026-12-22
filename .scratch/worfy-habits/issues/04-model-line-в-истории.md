# 04: Чат и история показывают сообщение без MODEL_LINE Masking-а

Type: task
Status: claimed 2026-12-21T07:28Z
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-model-line-history.test.ts` exit 0 · mac - · cec27284f90b3acf20f14393e9d039060a6157f6
- [ ] Test: история Codex — то же.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-model-line-history.test.ts` exit 0 · mac - · cec27284f90b3acf20f14393e9d039060a6157f6
- [ ] Test: живое эхо + запись transcript-а с `MODEL_LINE` — одно сообщение, не два.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-model-line-history.test.ts` exit 0 · mac - · cec27284f90b3acf20f14393e9d039060a6157f6
- [ ] Test: Session, созданная Fork from here из Session с Masking-ом (новый id), показывает текст владельца без
      `MODEL_LINE`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-model-line-history.test.ts` exit 0 · mac - · cec27284f90b3acf20f14393e9d039060a6157f6
- [ ] Свой mutant (вырез из любого места текста, а не из конца) — test красный.
  - evidence: test-run pass · mutant cut-anywhere in src/shared/masking/model-line.ts: `node scripts/vitest-electron.mjs test/unit/masking-model-line-history.test.ts` exit 1 (2 red), restored exit 0 · mac - · cec27284f90b3acf20f14393e9d039060a6157f6
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
- [ ] (вручную) Владелец: Session с замаскированным значением, закрыть и открыть заново — в чате нет фразы «Values
      written as ‹TYPE_N› were hidden…».
  - needs: mac stable

## Test-ы

- `test/unit/masking-model-line-history.test.ts` (new)

## Где в коде

- `src/shared/transcript/parse.ts`, `src/main/vendors/codex/history.ts`, `src/renderer/session/store.ts`
- `src/main/agent/session/masking.ts` (`MODEL_LINE` и функция выреза)

## Итог

- Где вырез: `withoutModelLine` в `src/shared/masking/model-line.ts`, туда же переехал `MODEL_LINE` (masking.ts его
  реэкспортирует). Вырез работает и в main, и в renderer, а `src/shared` и `src/renderer` не импортируют `src/main`
  (process-boundary в `eslint.config.js`), поэтому не в masking.ts. Точки: `userString` в `src/shared/transcript/parse.ts`
  (Claude), `userText` и `titleOf` в `src/main/vendors/codex/history.ts` (Codex), ветка `default` в
  `src/renderer/session/store.ts` (живое эхо, сравнение после выреза).
- Строка вырезается из конца набранного текста — перед строками `Attached files/images`, которые `messageText` пишет
  после неё.
- Другие читатели (п. 4): поиск (`claude-home/search.ts`), название Session-а Claude (`registry.ts` `firstPrompt`),
  turns (`usage/transcript-index/turns.ts`), Flight Recorder, Fork from here читают через `parse.ts` — уже без строки.
  Название Session-а Codex (`thread.preview`) — тот же вырез в `titleOf`. `description` Subagent-а Codex
  (`subagents.ts`) — текст родительского агента, Masking туда строку не пишет.
