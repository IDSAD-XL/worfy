# 625: Раунд вопросов рисуется опросом и тогда, когда skill `grilling` не вызывали

Type: task
Status: done 2027-01-01T01:47Z
PR: #3734
Blocked by: —
Source: владелец, 2027-01-01: «в соседней сессии не отрендерилась карточка, я думаю проблема с парсингом»

## Что делаем

Агент сам задал три вопроса в формате `❓ **Q1** - **…**: …` / `➡️ …`. Разбор (`src/shared/polls/round.ts`) прочитал их верно, но
`read-polls.ts` оставил сообщение текстом: в этой Session не вызывали `grilling`. Убрать это условие. Раунд остаётся текстом, только
если агент его показал, а не задал: вопрос стоит слово в слово в том, что Session прочитала раньше, или раунд стоит в code block,
в цитате, в списке.

## Готово, когда

- [ ] раунд без вызова skill-а — опрос в чате Session: test красный до правки;
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/poll-in-transcript.test.tsx` exit 0 · mac dev · 42199b2d84d36c2ba40e0d530396417213fe563b
- [ ] «Needs you» называет такой раунд так же, как чат;
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-polls.test.ts test/contract/asks-hub.test.ts` exit 0 · mac dev · 42199b2d84d36c2ba40e0d530396417213fe563b
- [ ] раунд, который Session прочитала раньше, остаётся текстом.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/poll-read.test.ts` exit 0 · mac dev · 42199b2d84d36c2ba40e0d530396417213fe563b

## Тесты

- `test/unit/poll-read.test.ts` — критерии 1, 3 (extend)
- `test/unit/poll-in-transcript.test.tsx` — критерий 1 (extend)
- `test/unit/session-polls.test.ts` — критерий 2 (extend)

## Где в коде

- `src/shared/polls/read-polls.ts` — какое сообщение считается опросом
- `src/main/asks/session-polls.ts` — то же для «Needs you»
- `src/renderer/polls/polls.ts`, `mobile/src/data/chat-lines.ts` — чат окна и телефона
- `docs/adr/0131-a-round-of-questions-is-read-from-the-format-of-the-skill.md` — Amendment

## Итог

Условие «`grilling` вызывали» убрано из `read-polls.ts`, а с ним `callsSkill`, параметр `whole` и `called` в `session-polls.ts`. Чат
окна, чат телефона, чат Assistant-а и «Needs you» читают раунд одним кодом, поэтому правка у них общая. Копия раунда остаётся
текстом. Причина и отклонённые варианты (отдельный tool, инструкция в каждой Session) — ADR-0131, Amendment 2027-01-01.

То же условие давало вспышку, которую увидел владелец: чат открывается с конца истории, и пока начало не загружено, раунд рисовался
опросом, а потом пропадал. Теперь ответ не зависит от того, сколько истории загружено.
