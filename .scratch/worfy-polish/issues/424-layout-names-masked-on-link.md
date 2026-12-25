# 424 — Linked machine получает имя внешней Session в Layout через Masking

Type: task
Status: claimed 2026-12-25T01:38Z
Branch: worfy-polish/424
Blocked by: 412
Source: отчёт агента тикета 418, 2026-12-25; прочитано в коде

Кто: агент. Глубина review — `medium`.

## Что происходит

Node Session, начатой вне worfy, хранит её имя (`data.name`). Список Session (`claudeHome.sessions`) уходит на Linked machine через Masking, а `layout.get` и `layout.changed` (`src/main/ipc/layout.ts`) отдают Layout как есть, вместе с этим именем. Имя часто взято из первого сообщения, в нём может стоять то, что Masking в этом Project-е прячет.

## Что делаем

- Сначала проверь test-ом, что это так: Project с Masking, внешняя Session с именем, в котором есть спрятанное значение, вызов от Linked machine. Окажется, что имя уже скрыто или на Linked machine не уходит, — напиши и остановись.
- Имя в ответах и событиях Layout для Linked machine проходит через Masking той же функцией, что в `claudeHome.sessions` и в Trash (418). Другие пути, которыми Layout уходит (Trash, архив, Undo), проверь и назови.
- Окна этой Machine получают Layout без изменений; файл Layout не меняется.
- Возврат с Linked machine: операция, которая несёт Node целиком (undo, restore, duplicate), не должна записать placeholder вместо имени. Если такой путь есть, main берёт имя из своего Layout.
- Цена: `layout.changed` идёт часто (перетаскивание). Не маскируй заново то, что не изменилось.
- Текст заметки и имя Card уходят как есть: так решено, их человек положил на Canvas сам. Это не меняем.

## Готово, когда

- [ ] Test-ы, красные без исправления: `layout.get`, `layout.changed`, Undo с Linked machine, Project без Masking, имя без спрятанных значений.
- [ ] Прежние test-ы Layout и связи зелёные, mutant-ы красные. `docs/features/masking.md` говорит то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/ipc/layout.ts`
- `src/main/agent/client-events.ts` — `linkedAnswer`
- `src/main/browser/read-only.ts` — так уже убирают адреса Browser-ов
