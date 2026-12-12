# 13: Имя Epic-а в разговоре с Orchestrator-ом открывает обзор

Type: task
Status: done 2026-12-09T10:20Z
PR: #2842
Blocked by: 05
Source: [spec.md](../spec.md), «Ticket-ы», 13; «Решение», 2 (вход «имя Epic-а в разговоре с Orchestrator-ом»); решение
владельца «Где открывается — Подходит»; история 15; «Волны», Wave 4

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Текст разговора рисует `src/renderer/markdown/Markdown.tsx`; ссылки — `src/renderer/markdown/links.ts`: worfy открывает
  только адрес http(s) и файл Project-а.
- Образец remark-плагина, который превращает слова текста в ссылки только там, где его включили, —
  `src/renderer/markdown/github.ts` (`#123`, `@login` в комментарии PR); код, ссылки и raw HTML он не трогает.
- Имена Epic-ов Project-а знает reader workflow (`src/renderer/workflow/useWorkflow.ts`).

## Что строить

1. В разговоре с Orchestrator-ом имя Epic-а этого Project-а (например `worfy-epic-overview`, в тексте или в `code`)
   становится ссылкой, которая открывает обзор этого Epic-а (вход Ticket-а 05). `<epic>/<NN>` открывает обзор с
   раскрытым Ticket-ом NN на вкладке Tickets.
2. Только имена Epic-ов, которые есть в Project-е; слово, похожее на имя, но не Epic, остаётся текстом. Внутри блока кода
   и внутри ссылки ничего не меняется.
3. В других Session-ах и в комментариях PR поведение прежнее (плагин включается только в разговоре с Orchestrator-ом).

## Где в коде

- `src/renderer/markdown/epic-links.ts` — новый remark-плагин (имя — предложение); `src/renderer/markdown/Markdown.tsx`,
  `src/renderer/markdown/links.ts`
- `src/renderer/session/Transcript.tsx` — включить плагин в разговоре с Orchestrator-ом
- `src/renderer/workflow/useWorkflow.ts` — только чтение имён Epic-ов
- `test/unit/markdown-epic-links.test.tsx` — новый; `test/unit/markdown.test.tsx`, `test/unit/markdown-github.test.tsx`,
  `test/unit/orchestrator-transcript.test.ts` — прогнать

## Test-ы

Unit и component test-ы: имя Epic-а и `<epic>/<NN>` становятся ссылками и открывают обзор; неизвестное имя, текст в
блоке кода и в ссылке не тронуты; в обычной Session ссылок нет.

## Готово, когда

- [ ] Component test: имя Epic-а в ответе Orchestrator-а — ссылка, щелчок открывает обзор этого Epic-а.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/markdown-epic-links.test.tsx` exit 0 · mac - · ac2a72ba846e2b2b4aeeef15d0f50306afd770d2
  - evidence: review pass · PR #2842 · - - · cfa779f0e9dbaddc66d16bfa2027e28bfd1fe215
- [ ] Component test: `<epic>/<NN>` открывает обзор с раскрытым Ticket-ом NN.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/markdown-epic-links.test.tsx` exit 0 · mac - · ac2a72ba846e2b2b4aeeef15d0f50306afd770d2
  - evidence: review pass · PR #2842 · - - · cfa779f0e9dbaddc66d16bfa2027e28bfd1fe215
- [ ] Unit test: неизвестное имя, блок кода и текст ссылки не тронуты; в другой Session плагин не включён.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/markdown-epic-links.test.tsx` exit 0 · mac - · ac2a72ba846e2b2b4aeeef15d0f50306afd770d2
  - evidence: review pass · PR #2842 · - - · cfa779f0e9dbaddc66d16bfa2027e28bfd1fe215
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48269440172/job/148189679392 · ci - · cfa779f0e9dbaddc66d16bfa2027e28bfd1fe215

## Итог

Имя Epic-а Project-а в ответе Orchestrator-а — ссылка на его обзор; `<epic>/<NN>` открывает обзор на вкладке Tickets с
раскрытым Ticket-ом NN. Esc возвращает в разговор.

- **Плагин** — `src/renderer/markdown/epic-links.ts` (`remarkEpicLinks`), по образцу `github.ts`. Ссылкой становится
  только имя из списка Epic-ов Project-а: в тексте — на границе слова (не после `/`, `.`, `-`, буквы; не перед `-`, `/`,
  буквой, `.<буква>`), в `code` — когда код целиком имя или `<epic>/<NN>`. Блок кода, ссылка, raw HTML не тронуты.
  Ссылка несёт Epic и Ticket в `data-epic`, `data-epic-ticket`; адрес — `#<epic>`, наружу ничего не открывается.
- **Markdown.tsx** — opt-in prop `epicLinks` (`epics`, `open`); без него плагин не включён, как `github`.
- **Transcript.tsx** — prop `epicLinks`; имена Epic-ов берёт из общей модели workflow (`useWorkflow`, только чтение) через
  компонент без разметки, который рисуется только при включённом prop: другие Transcript-ы не читают ни список Project-ов,
  ни workflow. Набор имён тот же, пока имена те же: delta модели по Ticket-у не разбирает ответы заново.
- **SessionView.tsx** — одна строка: `epicLinks` включён для Node Orchestrator-а (по Layout или по его view). Файла нет в
  «Где в коде», но Transcript сам не знает, чей он.
- **Обзор на Ticket-е** — `openEpicOverview(projectId, epic, from, ticket)` (тот же вход, второго нет), поле `ticket` в
  `useEpicOverview`; `EpicOverviewView` начинает с вкладки Tickets, `TicketsTab` рисует первую часть до этого Ticket-а,
  раскрывает его строку и прокручивает к ней. Этих файлов (`open.ts`, `EpicOverview.tsx`, `TicketsTab.tsx`) тоже нет в
  «Где в коде»: без них `<epic>/<NN>` не раскрыл бы Ticket.

Test-ы: `test/unit/markdown-epic-links.test.tsx` — 12 (плагин через Markdown, Transcript Orchestrator-а и щелчок, обзор
на Ticket-е 02, на Ticket-е 25 Epic-а из 30, который рисуется частями, Transcript без prop, SessionPanel Orchestrator-а и
другой Session). Mutant-ы — красные: `epicLinks` всегда включён в SessionView, всегда выключен, строка Ticket-а не
раскрыта, текст ссылки не исключён из разбора; после review r1 — первая часть списка всегда `TICKETS_PAGE`. Страница
`docs/features/epic-frames.md` дополнена.
