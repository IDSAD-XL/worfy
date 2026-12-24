# 375 — Окно Session только для чтения верно говорит, где она запущена и работает ли

Type: task
Status: done 2026-12-24T02:49Z
PR: #3365
Branch: worfy-polish/374
Blocked by: None — can start immediately
Source: проверка кода на дефекты, 2026-12-24 (scan install, находка 3)

Кто: агент. Глубина review — `low`.

## Что происходит

Command palette → «In transcripts»: разговор Orchestrator-а и Session Claude desktop подписаны «Read-only: started in terminal». Session worfy, продолженная в terminal,
показывает chip `busy` и строку «Not running — Resume to continue» (`src/renderer/session/ExternalSessionPanel.tsx:144`, `:172`).

## Что делаем

- Место запуска берётся тем же правилом, что в History (`historySource` в `HistoryPopover.tsx`), одно на оба места.
- Текущий разговор Orchestrator-а: Open, как у Session с Node. Прежний — как его показывает History.
- Живой процесс вне worfy: строка говорит, что Session работает в другом месте, и Resume не предлагается, пока он жив.

## Готово, когда

- [x] Test: Orchestrator текущий и прежний, Claude desktop, terminal, Session worfy, живой процесс вне worfy.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-read-only-resume.test.tsx test/unit/history-popover.test.tsx --repeats 9` exit 0 · mac - · 08fa06298dce4860048dc08e6d4ca58aad954203
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-read-only-resume.test.tsx test/unit/history-popover.test.tsx --repeats 9` exit 0 · mac - · 81ac909a163296beb04b67d097eecf7424bca450
- [x] `docs/features/sessions.md` говорит то же. Mutant-ы красные.
  - evidence: test-run pass · `pnpm lint` exit 0 with check-feature-docs, 18 mutants red · mac - · 08fa06298dce4860048dc08e6d4ca58aad954203
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3361 · - - · c4822f10739226449e1a23267fca85304c1ebab8

## Где в коде

- `src/renderer/session/ExternalSessionPanel.tsx`, `src/renderer/session/HistoryPopover.tsx`

## Итог

**Одно правило на оба места.** Правило History вынесено в `src/renderer/session/session-source.ts`, по нему говорит и окно Session только для чтения.
Session Claude desktop без Node больше не называется «started in terminal». Transcript без `entrypoint` или с `sdk-ts` в обоих местах берёт место у своего
read-only Node, без него у живого процесса; раньше History в этих случаях всегда говорила «terminal».

**Orchestrator.** Текущий разговор: «The Orchestrator's conversation» (пока он работает, «Running in worfy») и Open, который ведёт к Orchestrator-у.
Прежний: `worfy` и Resume, как его строка в History.

**Процесс вне worfy.** Session worfy, которую продолжили в terminal или Claude desktop, говорит «Still running in terminal» или «Still running in
Claude desktop». Это те же слова, которыми main отказывает в Resume; кнопки нет, пока процесс жив. У Session, начатой в terminal и ещё живой, строка
прежняя, «Read-only: started in terminal»: она верна, а Resume там никогда не было.

**До загрузки.** Пока не прочитаны Layout и список живых Session-ов, строка просто «Read-only» без кнопки: иначе текущему разговору Orchestrator-а или
Session, живой в terminal, на миг предлагался бы Resume.

**Codex.** Thread, начатый в worfy, имеет Resume, пока его называет Node, в том числе read-only после Show. Без Node он говорит «Read-only: started in
worfy» без Resume: main ищет Session без Node только у Claude Code, Node для такого thread-а ставит Resume в History.

Test-ы: `test/unit/session-read-only-resume.test.tsx`, `test/unit/history-popover.test.tsx`. 25 mutant-ов, все красные. Описание: `docs/features/sessions.md`
и `docs/features/transcripts-and-usage.md`. Приложение и e2e не запускались, gate fast не запускался: полный run делает CI. Windows не проверялась.
