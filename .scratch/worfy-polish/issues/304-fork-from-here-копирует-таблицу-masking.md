# 304 — Fork from here копирует таблицу Masking

Type: task
Status: claimed 2026-12-22T22:18Z
Branch: worfy-polish/304
Blocked by: 301
Source: review PR #3290 (worfy-polish/301), сосед вне diff-а, 2026-12-22

Кто: агент. Глубина review — `medium`.

## Что происходит

«Fork from here» копирует transcript Session-и под новым id (`fork`, `src/main/agent/node-sessions.ts`), а таблица
Masking остаётся у прежнего id. В transcript-е копии стоят placeholder-ы, а таблица копии пуста. Найдено чтением кода,
запуском не воспроизведено. Отсюда три следствия, каждое проверить:

- placeholder из перенесённой истории в копии ничему не соответствует: чат показывает его вместо значения, а в ответе
  и вызове tool-а он не раскрывается;
- новое значение в копии получает номер, который в истории уже занят другим: `‹EMAIL_1›` означает для модели двух людей;
- в папке без Project-а копия идёт без Masking: 301 узнаёт прежнюю Session по таблице, а у копии её нет.

## Что делаем

Таблица копируется вместе с transcript-ом, до первого сообщения копии. Дальше таблицы живут отдельно. Fork Session-и без
таблицы ведёт себя, как раньше. Если таблицу не удалось прочитать или записать, fork отказывает и Node не появляется.

## Готово, когда

- [ ] Contract test сначала воспроизводит следствия на Claude Code и на Codex, если его driver умеет fork.
- [ ] Contract test: прежний placeholder в копии раскрывается, новое значение получает свободный номер, таблица источника не меняется.
- [ ] Contract test: копия в папке без Project-а маскируется, как Resume (301).
- [ ] Contract test: ошибка таблицы — отказ, без Node и без лишних файлов.
- [ ] Mutant-ы (не копируется; копируется ссылкой; ошибка проглочена) — test-ы красные.
- [ ] `docs/features/masking.md` и `docs/features/sessions.md` говорят об этом.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/agent/node-sessions.ts` — `fork`
- `src/main/masking/store.ts`
- `src/main/agent/session/masking.ts`
