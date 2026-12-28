# 560: Esc больше не останавливает работу Session

Type: task
Status: open
Blocked by: None — can start immediately
Source: слова владельца 2026-12-28 о кнопке «Interrupt esc»: «думаю надо убрать возможность убить сессию на эскейп, слишком велика цены миссклика»

Кто: агент. Глубина review — `low`.

## Что делаем

Esc в поле ввода обрывает идущий turn вместе с его фоновыми агентами. Тем же Esc закрывают меню, список, карточку и tooltip, поэтому лишнее нажатие стоит потерянной работы.

1. Esc не останавливает turn нигде: ни в поле ввода Orchestrator-а, ни у Session, ни у Product Session, ни из чата в карточке на Canvas. В поле Esc закрывает то, что над ним открыто; закрывать нечего — не делает ничего, текст и фокус остаются.
2. Останавливает только кнопка Interrupt в header и кнопка в поле ввода, где она есть. Пометки `esc` на них больше нет, tooltip не обещает клавишу. С клавиатуры до кнопки доходят Tab-ом.
3. Другой клавиши взамен нет. Строка «Interrupt the turn» уходит из `src/shared/shortcuts.ts`, из списка клавиш в worfy и со страницы `docs/features/app-shell.md`.
4. Код, который решал, чей это Esc, только ради Interrupt (`escapeBelongsToPopup` в поле, `WINDOW_ESCAPE_ATTRIBUTE`, `PASS_ESCAPE_ATTRIBUTE`), убрать там, где он больше ничего не решает. Закрытие popup-ов, tooltip-ов, картинки, панели ADR и выход из focus mode работают как раньше.
5. ADR-0106 получает Amendment 2026-12-28: Interrupt больше не слушает Esc, что из правил о слоях остаётся в силе.

Не здесь: Terminal Node, где Esc уходит программе в terminal; Stop в чате Assistant-а (Ticket 558) — у него Esc тоже не будет.

## Готово, когда

- [ ] Идущий turn, Esc в поле один раз и десять раз подряд, с открытым popup-ом и без: запроса на interrupt нет; test, красный до правки.
- [ ] Кнопка Interrupt останавливает, как раньше, и мышью, и с клавиатуры; test.
- [ ] Esc закрывает меню `/`, список очереди, tooltip, картинку и панель ADR, focus mode выходит; прежние test-ы.
- [ ] В интерфейсе и Guide нет слов о том, что Esc останавливает; снимок header в обеих темах.
- [ ] `docs/features/sessions.md`, `app-shell.md`, `mcp-servers.md` и русские страницы.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/session/MessageInput.tsx:533,689` — клавиша и кнопка
- `src/renderer/session/SessionView.tsx:180-200` — кнопка header
- `src/shared/shortcuts.ts:109`
- `src/renderer/theme/open-layers.ts`, `src/renderer/shell/sidebar/AdrSection.tsx:120`, `src/renderer/theme/kit/`
