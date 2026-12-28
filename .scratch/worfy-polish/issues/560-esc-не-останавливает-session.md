# 560: Esc больше не останавливает работу Session

Type: task
Status: done 2026-12-28T07:15Z
PR: #3589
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/message-input-escape.test.tsx test/unit/kit-layer.test.tsx` exit 0, exit 1 before the change · mac - · 730cf942740de1b98451441cb2f28ed010905ade
  - evidence: review pass · PR #3575 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Кнопка Interrupt останавливает, как раньше, и мышью, и с клавиатуры; test.
  - evidence: review pass · PR #3575 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Esc закрывает меню `/`, список очереди, tooltip, картинку и панель ADR, focus mode выходит; прежние test-ы.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/composer-popovers.test.tsx test/unit/message-input-slash.test.tsx test/unit/chat-attachments.test.tsx` exit 0 · mac - · 730cf942740de1b98451441cb2f28ed010905ade
  - evidence: review pass · PR #3575 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] В интерфейсе и Guide нет слов о том, что Esc останавливает; снимок header в обеих темах.
  - evidence: screenshot pass · `../evidence/560-header-light.png` · mac dev · 55ea6928402d55e5a2968b5a82225ea6f8c2f877 · scrub: 2026-12-28
  - evidence: screenshot pass · `../evidence/560-header-dark.png` · mac dev · 55ea6928402d55e5a2968b5a82225ea6f8c2f877 · scrub: 2026-12-28
  - evidence: review pass · PR #3575 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] `docs/features/sessions.md`, `app-shell.md`, `mcp-servers.md` и русские страницы.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 730cf942740de1b98451441cb2f28ed010905ade
  - evidence: review pass · PR #3575 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/session/MessageInput.tsx:533,689` — клавиша и кнопка
- `src/renderer/session/SessionView.tsx:180-200` — кнопка header
- `src/shared/shortcuts.ts:109`
- `src/renderer/theme/open-layers.ts`, `src/renderer/shell/sidebar/AdrSection.tsx:120`, `src/renderer/theme/kit/`

## Итог

- Esc в поле ввода закрывает то, что открыто, а идущий turn не трогает, сколько раз его ни нажать. Поле у всех одно
  (`src/renderer/session/MessageInput.tsx`): Orchestrator, Session, Product Session. Своё действие на Esc у него осталось
  одно — закрыть меню `/`; остальное закрывают сами слои.
- Пометки `esc` на кнопках Interrupt нет, строки «Interrupt the turn» нет ни в `src/shared/shortcuts.ts`, ни в окне
  Keyboard shortcuts, ни на странице app-shell. Правый отступ `.w-session__button` был уже левого ради этой пометки (5
  против 9 пикселей), теперь они равны; остальные кнопки с этим классом стали шире на 4 пикселя.
- Убраны целиком: `escapeBelongsToPopup`, `WINDOW_ESCAPE_ATTRIBUTE`, `PASS_ESCAPE_ATTRIBUTE` и prop `passOutsideEscape`
  у Popover kit-а: их спрашивало только поле ввода. Пометка `data-kit-popup` осталась, по ней работает Dialog kit-а.
- Что ещё изменилось для человека: Esc в поле во время turn-а теперь закрывает карточку комментария к цитате и
  неизменённый popover комментария, а изменённый просит сохранить или отменить. Без идущего turn-а так было и раньше.
- ADR-0106: Amendment 2026-12-28. Кроме страниц из списка поправлены `product-session.md`, `project-panel.md` и
  `projects.md` с переводами: они тоже обещали, что Esc прерывает turn.
- В Guide слов об Esc и turn-е не было, править нечего.
- Снимки: [светлая тема](../evidence/560-header-light.png), [тёмная](../evidence/560-header-dark.png). Это разметка
  компонента из test-а с настоящими стилями в headless Chrome, не окно приложения.
- E2e-сценарии `layers-popover.spec.ts` и `layers-menu.spec.ts` переписаны, но не запускались: в первом Interrupt
  нажимается с клавиатуры, Tab из поля и Enter.
