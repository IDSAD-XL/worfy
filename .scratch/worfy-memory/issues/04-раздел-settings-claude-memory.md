# 04 — Раздел Settings → Claude memory: список по репозиториям, поиск, тип, кто записал, размер индекса

Type: task
Status: done 2026-12-01T17:16Z
PR: #2486
Branch: worfy-memory/04
Blocked by: 01
Source: [spec.md](../spec.md), «Ticket-ы», строка 4; «Решение», часть 3; «Решения владельца», Q10 и Q13; «Решено
советником» («Имя: Claude memory, не Memory», «Project из нескольких репозиториев», «Linked Machine», «Размер
индекса»); «Решения по реализации» («Модули» → renderer и IPC); «Решения по test-ам», Seam 3; истории 1–5, 8–11, 22;
«Волны», Wave 2

Кто: агент.

## Что строить

1. **Раздел Settings → Claude memory** рядом с Settings → Assistant → Memory. Сделан отдельным компонентом, чтобы потом
   встать во вкладку Context панели Project-а, если её примут (Q10).
2. **Что в разделе** (чтение — Ticket 01):
   - записи по репозиториям Project-а, у каждого репозитория своя группа;
   - поиск по слову в имени, описании или тексте;
   - фильтр по типу: user, feedback, project, reference;
   - кто записал файл (Session) и когда; эта Session открывается одним щелчком;
   - запись целиком, не выходя из worfy;
   - строки и знаки индекса против 200 строк и 25 000 знаков; знаки — после trim, как у runtime (Q13);
   - предупреждение, когда индекс подходит к пределу или перешёл его;
   - где лежит папка памяти репозитория, и кнопка, которая открывает её в Finder.
3. **IPC** между main и renderer.
4. **Имя — Claude memory, не Memory:** слово Memory в worfy уже значит память процесса в version popover и правила
   Assistant-а.
5. Раздел показывает память той машины, на которой открыт worfy.

## Где в коде

- `src/renderer/settings/AssistantSection.tsx` — вкладка Settings → Assistant → Memory: соседство раздела и образец
  его component test-ов.
- `src/shared/ipc/memory.ts` — домен IPC `memory` уже занят: это RAM процессов worfy.
- `src/renderer/settings/GeneralSection.tsx` — setting «Memory in the version popover», второе занятое значение слова.

## Готово, когда

- [ ] Settings → Claude memory стоит рядом с Settings → Assistant → Memory и показывает записи по репозиториям Project-а;
      у Project-а из двух репозиториев их память раздельно.
  - evidence: test-run pass · `pnpm test test/unit/settings-claude-memory.test.tsx test/unit/claude-memory-ipc.test.ts test/unit/settings-dialog.test.tsx` exit 0 · mac - · eea971da0dbb540d17c9815cc1abbdf302111213
  - evidence: test-run pass · `pnpm test test/unit/claude-memory-app.test.ts test/unit/settings-claude-memory.test.tsx` exit 0 (review round 1) · mac - · 482e180a4db1df3f5301a37c1c5ad2c9c8e12918
  - evidence: review pass · PR #2486 · - - · 64210ac1144735d82a83b0d9d2a44ffb663ec5fd
- [ ] Раздел — отдельный компонент, который можно поставить в другое место без переделки.
  - evidence: test-run pass · `pnpm test test/unit/settings-claude-memory.test.tsx` exit 0 (ClaudeMemoryPanel mounted alone with a projectId) · mac - · eea971da0dbb540d17c9815cc1abbdf302111213
  - evidence: review pass · PR #2486 · - - · 64210ac1144735d82a83b0d9d2a44ffb663ec5fd
- [ ] У записи видны тип, Session, которая её записала, и время; щелчок открывает эту Session; запись читается целиком.
  - evidence: test-run pass · `pnpm test test/unit/settings-claude-memory.test.tsx test/unit/claude-memory.test.ts` exit 0 · mac - · eea971da0dbb540d17c9815cc1abbdf302111213
  - evidence: review pass · PR #2486 · - - · 64210ac1144735d82a83b0d9d2a44ffb663ec5fd
- [ ] Видны строки и знаки индекса против 200 строк и 25 000 знаков; путь папки памяти виден и открывается в Finder.
  - evidence: test-run pass · `pnpm test test/unit/settings-claude-memory.test.tsx test/unit/claude-memory-ipc.test.ts` exit 0 · mac - · eea971da0dbb540d17c9815cc1abbdf302111213
  - evidence: test-run pass · `pnpm test test/unit/claude-memory-app.test.ts test/unit/claude-memory-ipc.test.ts test/unit/settings-claude-memory.test.tsx` exit 0 (Show in Finder, review round 1) · mac - · 482e180a4db1df3f5301a37c1c5ad2c9c8e12918
  - evidence: review pass · PR #2486 · - - · 64210ac1144735d82a83b0d9d2a44ffb663ec5fd
- [ ] Component test-ы, как у вкладки Settings → Assistant → Memory: список, поиск, фильтр по типу, предупреждение о
      пределе.
  - evidence: test-run pass · `pnpm test test/unit/settings-claude-memory.test.tsx` exit 0 · mac - · eea971da0dbb540d17c9815cc1abbdf302111213
  - evidence: review pass · PR #2486 · - - · 64210ac1144735d82a83b0d9d2a44ffb663ec5fd
- [ ] Индекс на кириллице не даёт предупреждения раньше настоящего предела runtime (знаки, не байты).
  - evidence: test-run pass · `pnpm test test/unit/settings-claude-memory.test.tsx test/unit/claude-memory.test.ts` exit 0 · mac - · eea971da0dbb540d17c9815cc1abbdf302111213
  - evidence: review pass · PR #2486 · - - · 64210ac1144735d82a83b0d9d2a44ffb663ec5fd
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46666983997/job/142712216395 · ci - · 64210ac1144735d82a83b0d9d2a44ffb663ec5fd
