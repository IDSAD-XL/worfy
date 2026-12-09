# 13: Имя Epic-а в разговоре с Orchestrator-ом открывает обзор

Type: task
Status: claimed 2026-12-09T08:56Z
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
- [ ] Component test: `<epic>/<NN>` открывает обзор с раскрытым Ticket-ом NN.
- [ ] Unit test: неизвестное имя, блок кода и текст ссылки не тронуты; в другой Session плагин не включён.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
