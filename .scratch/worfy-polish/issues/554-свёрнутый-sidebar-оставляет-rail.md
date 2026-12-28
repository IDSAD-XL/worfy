# 554: Свёрнутый sidebar оставляет узкий rail

Type: task
Status: done 2026-12-28T07:15Z
PR: #3589
Blocked by: None — can start immediately
Source: слова владельца 2026-12-28: «при закрытии сайдбара оставь тонкий сайдбар на месте, закрывай только его большую часть. хотя тогда это будет не сворачивание, а закрытие, я не уверен что это правильное решение, но нужно как-то это обыграть»

Кто: агент. Глубина review — `medium`. Снимки экрана смотрит Orchestrator, потом владелец.

## Что делаем

Сейчас ⌘B убирает sidebar целиком, и вместе с панелью пропадают иконки разделов с их числами. Решение: в обычном виде sidebar **сворачивается** до rail-а, а **закрывается** целиком только в focus mode, который и нужен для чистого экрана.

1. **Два состояния обычного вида.** Открыт — как сейчас. Свёрнут — остаётся rail (48 px) со всеми иконками, числами, точками, кнопками View зоны Sidebar, Health check, Machines и Settings. Панель, переключатель Project-ов и ручка ширины уходят. Ширина помнится, как сейчас.
2. **Место rail-а в свёрнутом виде.** Traffic lights шире 48 px, поэтому toolbar идёт во всю ширину окна, как сейчас при скрытом sidebar (traffic lights, кнопка, имя), а rail стоит под ним до footer-а. Иконки при сворачивании не прыгают по горизонтали; сдвиг по вертикали — не больше высоты строки переключателя. На Windows то же, без места под traffic lights.
3. **Чем переключают.** Кнопка и ⌘B сворачивают и открывают. Имя кнопки — «Collapse sidebar» и «Expand sidebar», пункт меню View остаётся «Toggle Sidebar». Клик по иконке раздела в свёрнутом виде открывает sidebar на этом разделе; клик по иконке уже открытого раздела сворачивает. В свёрнутом виде выбранной иконки нет, `aria-expanded` говорит состояние.
4. **Числа.** В свёрнутом виде число или точка видны у каждого раздела, и у выбранного последним тоже: панели, где это видно, нет.
5. **Клавиатура.** Стрелки по rail-у в свёрнутом виде двигают только фокус, Enter или пробел открывают раздел. В открытом — как сейчас. Фокус при сворачивании из панели переходит на иконку раздела, при открытии с иконки — остаётся на ней.
6. **Кнопки View** в свёрнутом виде стоят на rail-е, а не переезжают в toolbar; перетаскивание и меню «Move to» работают как при открытом. Прежнее правило «sidebar hidden — кнопки в конце toolbar-а» остаётся только там, где rail-а нет.
7. **Focus mode** — как сейчас: свой ответ, ⌘B и кнопка прячут sidebar целиком, с rail-ом.
8. **Карточка Assistant-а** у иконки, tooltip-ы и popover-ы rail-а работают и в свёрнутом виде.
9. Записанное «sidebar скрыт» читается как «свёрнут»; новое поле не нужно.

Не здесь: авто-сворачивание узкого окна, показ панели поверх Canvas при наведении.

## Готово, когда

- [ ] ⌘B, кнопка и клик по иконке сворачивают и открывают по пунктам 1 и 3; состояние переживает перезапуск; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/sidebar-collapse.test.tsx test/unit/shell.test.tsx` exit 0 · mac - · 9512d4cf36a3e71757f56cf614ae2f5f1a71a1a3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/sidebar-collapse.test.tsx test/unit/shell.test.tsx` exit 0 · mac - · c7032f37c10f9601df186ca5534cfac514d587c8
  - evidence: review pass · PR #3571 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Числа и точки видны у всех разделов в свёрнутом виде; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/sidebar-collapse.test.tsx` exit 0 · mac - · 9512d4cf36a3e71757f56cf614ae2f5f1a71a1a3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/sidebar-collapse.test.tsx` exit 0 · mac - · c7032f37c10f9601df186ca5534cfac514d587c8
  - evidence: review pass · PR #3571 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Стрелки в свёрнутом виде раздел не открывают; фокус не теряется ни в одном переходе; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/sidebar-collapse.test.tsx test/unit/shell.test.tsx` exit 0 · mac - · 9512d4cf36a3e71757f56cf614ae2f5f1a71a1a3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/sidebar-collapse.test.tsx test/unit/shell.test.tsx` exit 0 · mac - · c7032f37c10f9601df186ca5534cfac514d587c8
  - evidence: review pass · PR #3571 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Кнопки View в свёрнутом виде на rail-е, в toolbar-е их копий нет; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/view-zones.test.tsx` exit 0 · mac - · 9512d4cf36a3e71757f56cf614ae2f5f1a71a1a3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/view-zones.test.tsx` exit 0 · mac - · c7032f37c10f9601df186ca5534cfac514d587c8
  - evidence: review pass · PR #3571 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Focus mode прячет sidebar целиком; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/shell.test.tsx test/unit/focus-mode.test.tsx` exit 0 · mac - · 9512d4cf36a3e71757f56cf614ae2f5f1a71a1a3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/shell.test.tsx test/unit/focus-mode.test.tsx` exit 0 · mac - · c7032f37c10f9601df186ca5534cfac514d587c8
  - evidence: review pass · PR #3571 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] e2e, которые ждут скрытый sidebar (`sidebar-rail.spec.ts`, `focus-sidebar.spec.ts`, `focus.spec.ts`, `interface-scale.spec.ts`), переписаны под новое поведение.
  - evidence: commit pass · The sidebar collapses to its rail instead of going away (worfy-polish 554) · - - · 9512d4cf36a3e71757f56cf614ae2f5f1a71a1a3
- [ ] Снимки в обеих темах: открыт и свёрнут рядом (Session и Canvas), interface scale 100 % и 150 %, macOS и Windows, окно 700 px высотой.
  - evidence: review pass · PR #3571 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] `docs/features/app-shell.md`, `focus-mode.md`, русские страницы, Guide и список shortcut-ов описывают новое.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 9512d4cf36a3e71757f56cf614ae2f5f1a71a1a3
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · c7032f37c10f9601df186ca5534cfac514d587c8
  - evidence: review pass · PR #3571 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/shell/sidebar-visibility.ts`, `src/renderer/shell/AppShell.tsx` (`SidebarFocusKeeper`), `src/renderer/shell/Sidebar.tsx`, `src/renderer/shell/shell.css`
- `src/renderer/shell/Toolbar.tsx`, `src/renderer/shell/ViewZone.tsx` — место кнопок View
- `src/shared/shortcuts.ts`, `src/main/menu.ts`

## Итог

⌘B, кнопка и клик по иконке открытого раздела сворачивают sidebar до rail-а: иконки, числа и точки остаются на экране, а
любая иконка открывает sidebar на своём разделе. Целиком sidebar скрывается только в focus mode.

1. **Место.** Rail шириной 48 px стоит под toolbar-ом до footer-а, toolbar занимает всю ширину окна. По горизонтали иконки
   не сдвигаются; по вертикали верхние поднимаются на 30 px (строка переключателя — 36 px), нижние стоят на месте.
2. **Разделы не монтируются заново.** Панель только спрятана, поэтому числа живые, а набранное в разделе на месте.
3. **Фокус** из панели, переключателя, его меню и с края уходит на иконку раздела; кнопка в полосе и кнопка в toolbar-е передают его друг другу.
   Открытое меню строки при сворачивании закрывается, окно, открытое из панели, остаётся со своим фокусом.
4. **Assistant.** Карточка стоит у иконки в обоих видах. Клик по уведомлению, «Meet Assistant» и «N more in Assistant» открывают
   sidebar, в focus mode тоже. Пока он свёрнут, Summary не считается показанной, и запрос за текстом не уходит.
5. **После открытия** Chat стоит на сообщении, которое пришло, пока его не было видно, а раздел ADR читает другие Project-ы заново.
   Chat так же ведёт себя и после другого раздела в панели.

Решено здесь:

- В focus mode кнопка по-прежнему называется «Hide sidebar» и «Show sidebar»: там она прячет sidebar целиком.
- В focus mode клик по иконке открытого раздела ничего не делает: он убрал бы и сам rail.
- Кнопки View в конце toolbar-а остались только для вида без rail-а. Это один focus mode, где toolbar закрыт слоем.
- ADR, выбранный в Command palette, при свёрнутом sidebar открывается сразу: раздел смонтирован.

Проверено: 228 test-файлов, types, eslint всего репозитория, 14 mutant-ов, 16 снимков страницы в Chromium (Canvas и Session, macOS и
Windows, 100 % и 150 %, обе темы, высота окна 700 px). Содержимое Canvas и Session на снимках условное. Не запускались e2e, gate fast,
окно приложения и Windows.
