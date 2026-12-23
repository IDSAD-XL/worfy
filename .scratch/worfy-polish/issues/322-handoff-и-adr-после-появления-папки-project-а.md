# 322 — HANDOFF и ADR открываются сами, когда папка Project-а появилась после старта worfy

Type: task
Status: claimed 2026-12-23T04:40Z
Branch: worfy-polish/322
Blocked by: 312
Source: замечание implementer-а тикета 312, 2026-12-23; подтверждено его probe-ом в Full mode и Silent mode

Кто: агент. Глубина review — `low`.

## Что происходит

Папки Project-а нет, когда worfy стартует (диск ещё не подключён). `DocsWatcher.start` (`src/main/docs/watch.ts`) падает:
`fs.watch` отвечает ENOENT. Тикет 312 вернул Ticket-ы сами собой, а HANDOFF и ADR приходят, только когда сменится список
Project-ов или их попросит view (`src/main/ipc/docs.ts`). То же после папки, которая исчезла и вернулась.

## Что делаем

Watch документов начинается сам, когда папка появилась или вернулась, без перезапуска и без открытия view. Папку уже ищет
`WorkflowWatcher` (`awaitFolder`, `src/main/workflow/watch.ts`): второго поиска по времени не заводить, если можно
узнать от него.

## Готово, когда

- [ ] Test: папки нет при старте, потом есть — HANDOFF и ADR прочитаны и дальше отслеживаются, в обоих режимах.
- [ ] Test: папка исчезла и вернулась — то же; прежний watch закрыт.
- [ ] `docs/features/projects.md`: фраза «HANDOFF and the ADRs come when the list of Projects changes next» исправлена.
- [ ] Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/docs/watch.ts` — `DocsWatcher.start`
- `src/main/ipc/docs.ts`
- `src/main/workflow/watch.ts` — `awaitFolder`
