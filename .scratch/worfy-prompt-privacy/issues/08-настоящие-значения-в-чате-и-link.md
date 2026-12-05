# 08 — Чат: настоящие значения через канал `local`; Link видит только placeholder-ы

Type: task
Status: claimed 2026-12-05T00:07Z
Blocked by: 04
Source: [spec.md](../spec.md), «Ticket-ы», строка 8; «Решения по реализации» → «Где маскируется» (вид чата, канал
`local`), «Интерфейс» (чат); решение советника 5; третий раунд решений владельца (канал, закрытый для Linked
machine); «Решения по test-ам», Seam 2 и Seam 2, Link; истории 18, 19, 20, 21; «Волны», Wave 3

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Чат Session — `src/renderer/session/Transcript.tsx`. Он показывает текст событий `agent.event`; канал помечен
  `project` (`src/shared/ipc/agent.ts:259`), его слышит и Linked machine.
- Метки доступа каналов — `link`, `project`, `desktop`, `local` (`src/shared/ipc/channels.ts:34`). Каналы `local` Link
  не открывает (`src/main/link/ipc-adapter.ts`).
- Ticket 04 хранит таблицу Session; Ticket 03 (в той же Wave) делает события только с placeholder-ами.

## Что строить

1. **Канал таблицы Session с меткой `local`**: вид чата берёт по нему «placeholder → значение» своей Session.
2. **Чат показывает настоящие значения** с пунктирным подчёркиванием; по наведению — placeholder, который получила
   модель.
3. **Переключатель «As the model saw it»** показывает текст с placeholder-ами.
4. После перезапуска worfy чат снова показывает настоящие значения (таблица читается из хранилища).
5. **Link** (решение советника 5): канал `local` ему закрыт, на Linked machine чат показывает placeholder-ы.

## Где в коде

- `src/renderer/session/Transcript.tsx` — чат
- `src/renderer/session/transcript-view.ts` — подстановка значений в текст чата
- `src/shared/ipc/agent.ts` — новый канал таблицы Session с меткой `local`
- `src/main/link/ipc-adapter.ts` — какие каналы открыты Linked machine
- `test/contract/masking-link.test.ts` — новый contract test Link
- `test/unit/masking-chat.test.tsx` — новый unit test чата

## Готово, когда

- [ ] Contract test Link: ни одно настоящее значение не доходит до Linked machine — ни в событиях Session, ни в
      ответах каналов `project`; канал таблицы для Link закрыт.
- [ ] Unit test-ы чата: настоящее значение с подчёркиванием, по наведению — placeholder; «As the model saw it»
      показывает placeholder-ы.
- [ ] Contract test: после перезапуска (новый экземпляр хранилища) канал таблицы отдаёт те же значения.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
