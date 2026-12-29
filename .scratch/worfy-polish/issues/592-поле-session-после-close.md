# 592: Поле Session: сообщения после Close и после потери связи

Type: task
Status: open
Blocked by: None — can start immediately
Source: остатки review 568, 573, 581 и 566, 2026-12-28 и 2026-12-29 (строки перечитать перед правкой)

Кто: агент. Глубина review — `medium` (текст человека).

## Что случилось

- `src/renderer/session/drafts.ts`: абзац помеченного текста совпал с сообщением очереди — это сообщение теряется. Сначала надо снимать длинные.
- `drafts.ts`: после перезагрузки окна порядок сообщений «три, одно, два»; test прячет это через `.sort()`.
- `src/renderer/canvas/nodes/SessionNode.tsx`: в тексте человека есть «Attached files:», и файл показан дважды.
- `src/main/ipc/assistant-home-acts.ts`: один нечитаемый Project ломает `assistantHome.act` и `.serve` для всех остальных.
- `src/main/assistant/window/view.ts` (около `:1091`) и `start-there.ts:34`: пара кончилась или Project ушёл с другой Machine, а пункт застрял в «начато».
- `src/main/assistant/home/forward.ts`: карточка на второй Machine говорит, что Session начата, когда её там уже удалили.

## Что получает человек

Ни одно сообщение после Close не пропадает и не меняет порядок. Один сломанный Project не выключает Assistant-а для остальных. Пункт, который больше никто не делает, снова можно начать.

## Готово, когда

- [ ] Test на каждый пункт, красный без исправления; `.sort()` из test-а порядка убран.
- [ ] Страницы `sessions.md`, `assistant.md` и русские верны, если они об этом говорят.
- [ ] CI PR-а зелёный.
