# 12: Feature pages EN и RU, термин глоссария, статья Guide

Type: task
Status: done 2026-12-09T15:01Z
PR: #2860
Branch: worfy-agent-turn/12
Blocked by: 07, 08, 11
Source: [spec.md](../spec.md), «Ticket-ы», 12; «Слова»; «Решение»; «Решено советником»; «Не в этом Epic-е»; «Волны»,
Wave 6

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Английские страницы Feature правят Ticket-ы своего поведения (ADR-0088); перевод в `docs/features/ru/` в PR с
  поведением не считается и отстаёт.
- Страницы, которые меняет Epic: `docs/features/transcripts-and-usage.md` (Sequence, ход, разделы),
  `docs/features/sessions.md` (переключатель в Session view и view Subagent-а), `docs/features/flight-recorder.md`
  (вход из Links), `docs/features/work-track.md` (live Day и Week, «Open in Sequence»),
  `docs/features/storage-and-diagnostics.md` (папка `session-states`, 35 дней, без текста).
- Guide — Topic-и в `src/renderer/guide/topics/<id>/`, реестр — `src/shared/guide/registry.ts`; Topic `sessions` есть.

## Что строить

1. Пять английских страниц из «Что происходит» описывают поведение Epic-а так, как оно влито, и их переводы в
   `docs/features/ru/` говорят то же самое; оглавление — `docs/features/README.md`, если меняются названия разделов.
2. Что Epic не делает — словами раздела «Не в этом Epic-е» spec-а: Linked machine, Month без live, нет шагов Subagent-ов
   Codex в старых ходах.
3. `CONTEXT.md`: термин хода агента (Ход / Turn, раздел) и Sequence — с определениями из раздела «Слова» spec-а.
4. Статья Guide о Sequence и live Work track: раздел Topic-а `sessions` или новый Topic — выбор в «Итог»; en и ru.

## Где в коде

- `docs/features/transcripts-and-usage.md`, `docs/features/sessions.md`, `docs/features/flight-recorder.md`,
  `docs/features/work-track.md`, `docs/features/storage-and-diagnostics.md`, `docs/features/README.md` и их пары в
  `docs/features/ru/`
- `CONTEXT.md`
- `src/shared/guide/registry.ts`, `src/renderer/guide/topics/sessions/` (или новый Topic)
- `test/unit/guide.test.tsx`

## Готово, когда

- [ ] Страницы en и ru говорят одно и то же; `node scripts/check-feature-docs.mjs` — exit 0.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0; `node scripts/feature-docs-lag.mjs` exit 0, the five ru pages no longer behind · mac - · f686eaaa3ecbf61070e64b769eacf0aad8070734
  - evidence: review pass · PR #2860 · - - · aab7586dfa503180a01b91a343a37f08a72e61f5
- [ ] Страница Storage and diagnostics называет папку `session-states`, срок 35 дней и что текста в журнале нет.
  - evidence: commit pass · worfy-agent-turn/12: the Sequence and live Work track on the feature pages, in CONTEXT.md and in the Guide · - - · f686eaaa3ecbf61070e64b769eacf0aad8070734
  - evidence: review pass · PR #2860 · - - · aab7586dfa503180a01b91a343a37f08a72e61f5
- [ ] В `CONTEXT.md` есть термины хода и Sequence.
  - evidence: commit pass · worfy-agent-turn/12: the Sequence and live Work track on the feature pages, in CONTEXT.md and in the Guide · - - · f686eaaa3ecbf61070e64b769eacf0aad8070734
  - evidence: review pass · PR #2860 · - - · aab7586dfa503180a01b91a343a37f08a72e61f5
- [ ] Статья Guide есть в en и ru; `test/unit/guide.test.tsx` зелёный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx test/unit/guide.test.tsx` and 14 more Guide, palette and feature-docs files exit 0 · mac - · f686eaaa3ecbf61070e64b769eacf0aad8070734
  - evidence: review pass · PR #2860 · - - · aab7586dfa503180a01b91a343a37f08a72e61f5
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48324542440/job/148396679854 · ci - · aab7586dfa503180a01b91a343a37f08a72e61f5

## Итог

Английские страницы Ticket-ы 05–10 уже правили вместе с кодом. Здесь они сверены с кодом на main (`origin/main`
`588f57544`), а не с планами Ticket-ов, и дополнены тем, чего на них не было:

- **Transcripts and usage.** Новый абзац «What the Sequence does not show». Старый ход Codex читается только по просьбе
  человека, коротким `codex app-server` (`src/main/ipc/claude-home.ts`, `turnOf`). Subagent Codex в нём — одна lifeline
  без шагов. Журнала у такого хода нет, и вид о нём молчит: `noJournal` только для `vendor === 'claude'`
  (`src/renderer/agent-turn/SequenceView.tsx`). Окно на Project-е Linked machine старого хода не читает: каналы хода
  помечены `local` (`src/shared/ipc/claude-home.ts`), и окно спрашивает свою Machine. Модель Sequence не спрашивает.
  Пункт «Budgets» в How it works: чтение хода в 5638 вызовов держит main не дольше 50 мс, `test:frames` мерит части
  `sequence` и `live-turn` (Ticket 11). Оба test-а — в списке Main tests.
- **Sessions.** У Product Session в шапке нет ни переключателя, ни Hide tools (`SessionView.tsx`, `product`). Окно
  Subagent-а тоже с переключателем и открывается на Transcript. In work ссылается на страницу Epic overview.
- **Work track.** На Linked machine live Day и Week тоже идут: `workTrack.watch` — канал `project`, test «over the link»
  в `test/contract/work-track-service.test.ts`. Open in Sequence там хода не показывает. Строка test-а с частью
  `work-track` `test:frames`.
- **Flight Recorder.** Open in Sequence на Linked machine хода не показывает.
- **Storage and diagnostics.** Кто читает `session-states`: Sequence старого хода Claude Code и Work track; старый ход
  Codex его не читает. Папка, 35 дней и «без текста» на странице уже были (Ticket 02).

Ссылка на Epic overview в `sessions.md` из брифа добавлена и в английскую, и в русскую страницу.

Русские страницы всех пяти догнали английские целиком, не только по части Epic-а: `sessions` отставала на 55
commit-ов, `transcripts-and-usage` — на 14, `storage-and-diagnostics` — на 12. Строка перевода у всех — `same-pr`:
английская страница меняется в этом же PR. После commit-а `node scripts/feature-docs-lag.mjs` больше не называет ни
одну из пяти: отстающих стало 25 вместо 30. Число заголовков и строк таблиц у каждой пары совпадает.

`CONTEXT.md`: термины Turn (ход и раздел), Sequence и Journal of Session states — по разделу «Слова» spec-а. Термин
Work track теперь называет live Day и Week и журнал состояний среди источников.

Guide: выбран раздел Topic-а `sessions`, а не новый Topic, как Epic overview стал частью Topic-а Workflow (#2857).
Абзац в summary и в Under the hood на en и ru, строка в limits, два файла (`src/shared/agent-turn/model.ts`,
`src/main/work-track/service.ts`). Topic сверен и со страницей Work track: источник `docs/features/work-track.md` с
commit `30e04050`, последним, который менял её на main. Палитра находит Topic по `sequence`, `turn` и `work track`.
Test — `test/unit/guide-content.test.tsx`, рядом с test-ом Epic overview: проверки содержания Topic-ов живут там, а
`test/unit/guide.test.tsx` из следа проверяет чистые функции Guide и не менялся.

Расхождение со spec-ом. Spec выносит Linked machine из Epic-а целиком: и Sequence, и live Work track. В коде live Work
track по link работает (Ticket 09), поэтому страница Work track так и говорит. Sequence на Linked machine нет, как в
spec-е.

Не сделано: `pnpm test` целиком не запускался (бриф), `ci-ok` ждёт Orchestrator. Источники `sessions.md` и
`transcripts-and-usage.md` у Topic-а `sessions` остались на старых commit-ах: весь Topic против всех 108 и 33 commit-ов
этих страниц не сверялся, только новая часть.
