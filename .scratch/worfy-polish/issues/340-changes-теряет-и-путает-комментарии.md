# 340 — Changes теряет набранный текст и пишет комментарию чужой commit

Type: task
Status: claimed 2026-12-23T16:21Z
Branch: worfy-polish/340
Blocked by: —
Source: поиск дефектов 2026-12-23 на 68c2c060f; воспроизведено красными test-ами

Кто: агент. Глубина review — `medium`.

## Что происходит

1. В Changes набраны общее сообщение внизу или комментарий к строке, не сохранены. Человек открыл Changes другого Ticket-а и вернулся:
   текста нет. Он лежит в `useState` (`src/renderer/changes/line-comments.tsx`), а смена Ticket-а размонтирует экран.
2. Popover открыт на строке из рабочего дерева, человек выбрал Commit в меню scope и нажал Save: строка прежняя, а в комментарии
   записан выбранный commit. То же после Refresh: старый номер строки и новый commit. Файла в выбранном commit-е нет — Save молчит.
3. Edit у неотправленного комментария, текст изменён, нажат Send внизу, потом Save: агент получил старый текст, popover закрылся,
   правка пропала.
4. С `log.showSignature=true` в настройках git подписанные commit-ы читаются неверно: git печатает текст подписи в stdout, а
   `parseCommits` принимает его за часть hash-а.

## Что делаем

- Оба текста хранятся по Ticket-у в store окна, как уже хранится scope. Отправленный, сохранённый или отменённый текст уходит.
- Popover запоминает commit, repository и строки при открытии и сохраняется на них. Refresh переносит его так же, как сохранённые
  комментарии. Не вышло — текст остаётся, причина в popover-е. Образец правила — Review mode (тикет 327).
- Save правки, чей черновик уже отправлен: popover остаётся и говорит об этом; текст можно сохранить новым комментарием.
- `-c log.showSignature=false` в `READ_CONFIG`. Проверить соседние настройки, которые меняют вывод команд чтения.

## Готово, когда

- [ ] Test-ы на каждый из случаев 1–3, случай «файла нет в commit-е» тоже.
- [ ] Contract test с подписью в выводе git; настоящий ключ не нужен, если подпись можно подставить.
- [ ] `docs/features/` о Changes обновлена. Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/changes/line-comments.tsx`, `src/renderer/changes/ChangesView.tsx`, `src/renderer/changes/open.ts`
- `src/renderer/session/quote-store.ts` — `editDraft`
- `src/main/changes/git.ts` — `READ_CONFIG`
