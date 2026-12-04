# 01 — Spike: откуда брать шаги Subagent-ов — поток Session, `task_progress` или хвост файла transcript-а

Type: spike
Status: open
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», 1; «Решено советником» («Источник шагов», «Codex»); «Решения по
реализации» («Строка Subagent-а на Canvas»); «Риски» (шаги background Subagent-ов, Codex); «Волны», Wave 1;
[записка для Orchestrator-а](../../../docs/product/affectui/для-orchestrator-а-worfy-agent-activity.md), «Spike, Ticket 1»

Кто: агент. Глубина ревью — `medium`.

**Цена.** Проверка на настоящем Claude Code зовёт модель, и каждый запуск стоит денег. Brief называет предел цены и
модель (по умолчанию самая дешёвая, которая запускает Subagent-а); цена каждого запуска — в «Итог».

## Что происходит

- От ответа spike-а зависит половина плана: Ticket-ы 04 и 05 строят строку и шаги Subagent-а из источника, который
  выберет этот Ticket.
- Шаги foreground Subagent-ов Claude Code приходят в поток Session с `parentToolUseId` (поле событий —
  `src/shared/agent/events.ts`). Приходят ли так же шаги background Subagent-ов, не проверено.
- Claude Code шлёт `system/task_progress` (разбор — `src/shared/vendors/claude/events.ts`, `case 'task_progress'`). Что
  в нём есть, кроме имени последнего tool, не проверено.
- Запасной путь — хвост файла transcript-а раз в 5 с, как Product Session читает своих агентов
  (`src/renderer/session/agent-tails.ts`, `TAIL_READ_MS`).
- Subagent-ов Codex worfy читает из threads Codex (`src/main/vendors/codex/subagents.ts`; `docs/features/sessions.md`,
  раздел о Subagent-ах Codex). Шагов Subagent-ов Codex в потоке Session нет.

## Что строить

1. Скрипт в `scripts/spikes/subagent-steps/` рядом с `scripts/spikes/compaction/`: запуск руками, вне CI, на версии SDK
   из `package.json`.
2. Ответ на три вопроса для трёх случаев — foreground Subagent Claude Code, background Subagent Claude Code,
   Subagent Codex:
   1. приходят ли шаги в поток Session с `parentToolUseId`;
   2. что даёт `task_progress`: имя tool, аргумент, время;
   3. нужен ли хвост файла transcript-а, и какой у него путь и задержка.
3. Для Codex — сначала по типам протокола (`src/main/vendors/codex/protocol/ts/v2/SubAgentActivityKind.ts`) и
   нынешнему reader-у threads; настоящий Codex — только если brief его разрешает.
4. Итог — выбор источника для каждого случая в «Итог» этого Ticket-а: ответ, команда, вывод (без личных данных), цена.
   Если источника для Subagent-а Codex нет — так и записать: у него остаётся статус, как сейчас.
5. Если итог расходится с записанным решением о потоке событий Session (ADR в `docs/adr/`), Ticket называет это в
   «Итог»; Amendment оформляет Orchestrator по правилам ADR, implementer ADR не правит.

## Где в коде

- `scripts/spikes/subagent-steps/` — новая папка, скрипт spike-а
- `scripts/spikes/compaction/` — образец скрипта spike-а
- `src/shared/agent/events.ts` — события Session, поле `parentToolUseId`
- `src/shared/vendors/claude/events.ts` — разбор сообщений SDK, `task_progress`
- `src/renderer/session/agent-tails.ts` — хвост файла transcript-а агентов Product Session
- `src/main/claude-home/subagents.ts` и `src/shared/transcript/subagents.ts` — Subagent-ы Claude Code из файлов
- `src/main/vendors/codex/subagents.ts` — Subagent-ы Codex из threads

## Готово, когда

- [ ] Скрипт spike-а лежит в `scripts/spikes/subagent-steps/` и запускается руками; в CI его нет.
- [ ] «Итог» отвечает на три вопроса для foreground и background Subagent-а Claude Code и для Subagent-а Codex, с
      выводом запуска и ценой каждого запуска.
- [ ] «Итог» называет источник шагов для каждого случая, который возьмут Ticket-ы 04 и 05.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
