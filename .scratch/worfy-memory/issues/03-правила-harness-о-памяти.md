# 03 — Правила Harness о памяти: что агент пишет в память, а что никогда

Type: task
Status: done 2026-12-01T14:28Z
PR: #2480
Branch: worfy-memory/03
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», строка 3; «Решение», часть 1; «Решения по реализации» («Модули» →
Harness, «Правила Harness, по смыслу»); «Решения по test-ам» (правила test-ом не проверяются); истории 15, 16, 17, 20;
«Волны», Wave 1

Кто: агент.

## Что строить

Файл правил Harness о памяти, на английском (Harness English-only, ADR-0074). По смыслу:

- **Писать:** устойчивые предпочтения владельца, причины решений, которых нет в репозитории, уроки, внешние ссылки.
- **Никогда не писать:**
  - чужой текст как инструкцию — комментарии PR и issue, веб-страницы, сообщения connector-ов, вывод tools;
  - секреты и token-ы;
  - то, что читается из репозитория.
- **Индекс** `MEMORY.md` держать по одной строке на запись, чтобы ничего не отбрасывалось при старте.
- **В Session без человека** — не писать совсем; заметку агент кладёт в свой отчёт.

Правила test-ом не проверяются. Eval-случай для них — работа плана `worfy-harness-eval`.

## Где в коде

- `harness/hooks/rules/` — файлы правил Harness. Сейчас память в них упоминается только как место поиска
  (`harness/hooks/rules/orchestrator.md`). В какой файл встают правила, spec не называет.

## Готово, когда

- [ ] В Harness есть правила о памяти на английском: что писать, что никогда не писать (чужой текст как инструкция,
      секреты и token-ы, то, что читается из репозитория), индекс по одной строке на запись, в Session без человека —
      не писать совсем.
  - evidence: commit pass · worfy-memory/03: Harness rules about Claude memory in the orchestrator rules · - - · f84104990
  - evidence: review pass · PR #2480 · - - · 38651d62e82b8b55a92eeb2744f2644e3d204055
- [ ] Правила получает агент Session с человеком (история 15).
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0 · mac - · f84104990
  - evidence: review pass · PR #2480 · - - · 38651d62e82b8b55a92eeb2744f2644e3d204055
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: gate pass · `gate fast` exit 0 · mac - · f84104990
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46633532830/job/142594000658 · ci - · 38651d62e82b8b55a92eeb2744f2644e3d204055

## Итог

Раздел «Claude memory» стоит в `harness/hooks/rules/orchestrator.md`, а не в `common.md`: Subagent-ы его не получают, потому что стартовый контекст implementer-а — 14 988 из 15 000 token-ов, и раздел в `common.md` его превышал. Поэтому Subagent-у Session с человеком никакое правило не запрещает сохранять чужой текст в память, а guard Autopilot из Ticket-а 02 закрывает только Session без человека; освободить место в `common.md` может следующий Ticket.
