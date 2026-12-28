# 0106 — Base UI (`@base-ui/react`) — слой поведения под свой CSS; правила kit-а
Дата: 2026-11-12. Статус: принят.

**Контекст.** В `package.json` нет ни одной библиотеки UI-компонентов. Окна, popover-ы, menu и группы кнопок
написаны каждое своё: focus trap, стрелки, Esc, переворот у края окна и закрытие снаружи разошлись между копиями
(spec Epic-а `worfy-ui-kit`, `.scratch/worfy-ui-kit/spec.md`). Владелец 2026-11-11 принял spec: поведение берём из
библиотеки, вид остаётся свой. Spike (Ticket 01 Epic-а, заметка `.scratch/worfy-ui-kit/spike-base-ui.md`) ответил «да»:
Base UI уживается с Electron worfy — с `<webview>`, Node-ами Canvas, xterm, guard-ами окон Settings и focus mode.
Решение принято вместе с Ticket-ом 03 Epic-а. Без записи агент-исполнитель может взять Radix, cmdk или Sonner сам.

**Решение.**

1. **Зависимость `@base-ui/react` 1.9.0** — в `dependencies` с точной версией. Версия вышла 2026-10-09, тот же
   релиз мерил spike. Лицензия — MIT. `pnpm add --save-exact @base-ui/react@1.9.0` добавил в lockfile 7 пакетов:
   `@base-ui/react` 1.9.0, `@base-ui/utils` 0.5.0, `@floating-ui/core` 1.8.0, `@floating-ui/dom` 1.8.0,
   `@floating-ui/react-dom` 2.1.9, `@floating-ui/utils` 0.2.12, `reselect` 5.3.0. У всех лицензия MIT. Ни у одного
   нет `preinstall`, `install`, `postinstall` или `prepare` в `scripts` и нет `binding.gyp` (проверено чтением
   `package.json` каждого в `node_modules/.pnpm`). `allowBuilds` в `pnpm-workspace.yaml` не меняется, `pnpm install`
   прошёл без `ERR_PNPM_IGNORED_BUILDS`. `date-fns` и `@date-fns/tz` — необязательные peer, не ставятся.
   Размер: JS renderer-а +89 087 байт gzip (+5,96 %, сборка без минификации), четыре компонента отдельно (Dialog,
   Popover, Menu, Tooltip) — 71 149 байт min+gzip; e2e test бюджета старта на ветке spike-а зелёный.
2. **NumberFlow (`@number-flow/react`)** — второй пакет Epic-а, ставит его Ticket 17. Лицензия MIT; у версии 0.6.2 и
   её зависимостей `number-flow` 0.6.2 и `esm-env` в `scripts` только сборка и test-ы пакета, без install scripts
   (`npm view … scripts`). Ticket 17 проверяет то же на версии, которую ставит, и дописывает её сюда разделом
   `## Amendments`.
3. **Обновления — вручную**, как у остальных зависимостей: точная версия, не моложе суток (правило
   `minimumReleaseAge` pnpm). Исключений из этого правила (`minimumReleaseAgeExclude`) для Base UI нет. Обновление —
   отдельный PR, в нём unit test-ы kit-а и e2e-сценарии слоёв.
4. **kit — обёртки в `src/renderer/theme/kit/`.** Только kit импортирует Base UI: правило lint
   в `eslint.config.js` запрещает `@base-ui/*` во всём `src/`, кроме `src/renderer/theme/kit/`: `no-restricted-imports`
   ловит `import` и `export … from`, `no-restricted-syntax` — `import()` и `typeof import(…)` (test
   `test/unit/kit-import-lint.test.ts`). Test-ы в `test/` импортировать Base UI могут: они собирают probe
   так же, как обёртка. Остальной renderer берёт обёртку kit-а.
5. **Общая часть обёрток — `theme/kit/layer.ts`.** Каждая обёртка popup-а берёт `useKitLayer` (props `popup` — на
   popup, `trigger` — на trigger) и `layerStyle` (на portal):
   - popup закрывается по `blur` окна (нажатие в `<webview>` Browser Node-а Base UI не считает нажатием снаружи,
     Base UI #5410) и при смене вида shell-а;
   - popup Node-а на Canvas — с классами `nodrag`, `nopan`, `nowheel` и пометкой «внутри Node»; обработчик Canvas,
     который снимает активность Node-а, нажатие внутри такого popup-а пропускает;
   - popup несёт `data-toast-keep-out`: toast-ы его обходят;
   - popup несёт пометку kit-а `data-kit-popup`, по ней helper «открытые слои» (`theme/open-layers.ts`) узнаёт
     открытый popup kit-а.
6. **Слой — из шкалы z-index** (`theme/layers.ts`, токены `--z-*`), и стоит на позиционированном элементе: на
   portal-е с `position: relative` (`layerStyle`) или на positioner-е. Без `position` z-index не действует, и backdrop
   окна с меньшим z-index закрывает popup (spike, run 43129431332, Popover над Settings).
7. **Esc: одно нажатие — одно действие.**
   - Обёртка kit-а отмечает Esc обработанным в фазе React там, где стоит фокус: на popup-е и, пока popup открыт, на
     его trigger-е. `onKeyDown` из `useKitLayer` (`popup` и `trigger`) закрывает popup, вызывает `preventDefault()` и
     `stopPropagation()`. Предок popup-а или trigger-а по дереву React со своим Esc (панель справа в
     `session/ProductSessionPanel.tsx`, её `onKeyDown` закрывает панель) нажатие не получает. При закрытом popup-е Esc
     на trigger-е — предка, как у любой кнопки. Если Esc уже взял элемент внутри popup-а (`defaultPrevented`), popup
     остаётся открытым, и свой обработчик Base UI на этом нажатии не работает (`preventBaseUIHandler`).
   - Base UI 1.9.0 сам закрывает popup по Esc в двух местах: в `onKeyDown` своего popup-а и trigger-а (фаза React) и
     в слушателе `keydown` на `document` (после всех обработчиков React). Первое найдено при чтении исходника
     (`floating-ui-react/hooks/useDismiss.mjs`) в Ticket-е 03; spike считал, что только второе. Первое — внутренность
     Base UI. Для фокуса на popup-е и на trigger-е kit на неё не опирается: правило выше держится и без неё (test-ы
     `the shared part alone, without Base UI` в `test/unit/kit-layer.test.tsx`). Фокус вне popup-а и trigger-а Base UI
     ловит только на `document` — об этом следующий пункт.
   - Поле, в котором фокус остаётся при открытом popup-е, не полагается на `defaultPrevented`: Base UI отметит Esc
     позже, на `document`. Поле спрашивает helper «открытые слои» — `escapeBelongsToPopup(field)`: открыт ли popup kit-а,
     в котором поле не лежит. Так делает поле ввода чата (`session/MessageInput.tsx`): при открытом popup-е kit-а Esc
     закрывает popup и ход агента не прерывает; следующий Esc прерывает ход.
   - Popup Base UI, который ещё в DOM, но уже закрывается (`data-ending-style`, `data-closed`), — не открытый слой.
8. **Popup-ы и menu на Canvas — `modal={false}`**, кнопки — с `nodrag`, как сейчас все свои. Модальное menu Base UI
   рисует backdrop на всё окно, и Node под ним не тащится (spike, шаг 2, пункт 3).
9. **Вид — свои классы и tokens worfy.** Где DOM меняется, CSS переходит на data-атрибуты Base UI (`data-open`,
   `data-checked`, `data-side`). Вид можно менять, если это улучшает UX (решение владельца 2026-11-11); PR называет
   такую правку отдельной строкой.

**E2e-сценарий для Ticket-ов 10 и 11** (Esc в popup-е внутри элемента со своим Esc; история 4 spec-а). Пишут его
Ticket 10 (popover-ы Queued messages и Effort в composer-е, `test/e2e/layers-popover.spec.ts`) и Ticket 11 (menu
«Modes» в composer-е, `test/e2e/layers-menu.spec.ts`), каждый на своих popup-ах. Сценарий: Session занята ходом агента
(`busy`); в composer-е открыт popup kit-а.
- Фокус в popup-е (или на его trigger-е): Esc закрывает popup, ход идёт дальше (Session `busy`, запроса на interrupt
  нет). Следующий Esc в поле ввода прерывает ход.
- Фокус остаётся в поле ввода при открытом popup-е — popup с `initialFocus={false}`, открытый наведением или клавишей
  из поля: Esc в поле закрывает popup и ход не прерывает; следующий Esc прерывает. Это и есть риск: поле видит Esc
  раньше Base UI. Если ни один popup Ticket-а так не открывается, Ticket так и пишет, а этот случай держит unit test
  `test/unit/kit-layer.test.tsx` › `the chat field keeps the focus while a kit popup is open`.

## Considered Options

- **Radix UI Primitives.** Не выбрано: такой же слой поведения без стилей, но в Electron worfy (`<webview>`, Node-ы
  Canvas, xterm, guard-ы окон) spike проверял только Base UI. Base UI делают авторы Radix, Floating UI и MUI. Два
  слоя поведения в одном renderer-е — тот самый разнобой, который Epic убирает, поэтому берём один.
- **cmdk** для Command palette. Не выбрано: свои ranking, асинхронная группа «In transcripts», неактивные строки с
  причиной и клавиши остаются, а окну palette нужен только Dialog kit (focus trap, `aria-modal`, возврат фокуса).
- **Sonner** для toast-ов. Не выбрано: store и правила toast-ов свои (показ по Project, очередь сверх трёх, раскладка
  в обход открытых слоёв, `role="alert"` для ошибок), Sonner их не держит.
- **Vaul** (drawer). Не выбрано: выезжающих панелей-drawer-ов в worfy нет.
- **shadcn/ui.** Не выбрано: это копии компонентов на Radix и Tailwind в репозиторий, то есть свой код плюс Radix
  плюс Tailwind.
- **Tailwind CSS.** Не выбрано: вид worfy — свои классы и tokens (`docs/design/F-SPEC.md`), второй способ стилей
  разведёт вид так же, как разошлось поведение.
- **Без библиотеки, свои правки** (запасной путь spec-а на ответ «нет» spike-а): общий hook модального окна из
  `focusablesOf`, стрелки в группах, переворот у края в popover-ах. Не выбрано: дешевле, но позиционирование 11
  popover-ов, 6 menu и 5 context menu остаётся своим кодом, где 17 из 147 commit-ов чинили поведение (критик spec-а,
  `docs/product/critic/worfy-ui-kit-2026-11-11.md`).
- **Base UI** (выбрано).

## Amendments

- 2026-11-12 — Tooltip kit (`theme/kit/Tooltip.tsx`, Ticket 13 Epic-а `worfy-ui-kit`, PR #1828) — исключение из пунктов 5
  и 7. Popup tooltip-а не несёт ни пометку kit-а `data-kit-popup`, ни `data-toast-keep-out`; закрытие по blur окна и при
  смене вида остаётся. Tooltip — не слой, в котором находится пользователь, поэтому Esc с ним обходится так:
  - фокус на элементе tooltip-а: Esc прячет tooltip и дальше не идёт, как на trigger-е popup-а (пункт 7); Esc предка
    (окно, панель справа) срабатывает на следующем нажатии;
  - фокус в другом месте (tooltip показан наведением): Esc прячет tooltip и уходит дальше без отметки — к слоям и полям
    ниже. Base UI 1.9.0 на `document` отмечает такое нажатие (`preventDefault`, `stopPropagation`); kit это отменяет
    (`cancel()` и `allowPropagation()` в `onOpenChange`). Поэтому focus mode выходит, а поле ввода чата прерывает ход
    на том же нажатии, и `escapeBelongsToPopup` tooltip не считает: пометки kit-а у него нет;
  - toast-ы tooltip не обходят: он нарисован на верхнем слое шкалы (`LAYERS.top`) поверх них и не берёт указатель
    (`pointer-events: none`).
- 2026-11-12 — NumberFlow поставлен (worfy-ui-kit, Ticket 17): `@number-flow/react` 0.6.2 точной версией в
  `dependencies`, с ним `number-flow` 0.6.2 и `esm-env` 1.2.2. Лицензия у всех трёх MIT. Install scripts нет: у двух
  пакетов NumberFlow в `scripts` только `build`, `dev` и `test`, у `esm-env` поля `scripts` нет (`npm view … scripts`).
  Версия 0.6.2 вышла 2026-07-18, правило `minimumReleaseAge` она проходит, исключений нет. JS и CSS renderer-а: +9 078
  байт gzip (сборка без минификации, против `main` 0ece520f4).
  - Обёртка одна — `src/renderer/theme/AnimatedNumber.tsx`; NumberFlow импортирует только она.
  - Цифры NumberFlow рисует в открытом shadow root, по столбцу из всех цифр на разряд. Обёртка прячет их от screen
    reader-а (`aria-hidden`) и кладёт итоговое значение текстом в light DOM (`.w-animated-number__text`). Playwright
    читает текст и внутри shadow root, поэтому e2e test-ы проверяют этот текст (`animatedText` в `test/e2e/helpers.ts`),
    а не текст всего элемента.
  - Где NumberFlow анимировать не может (`useIsSupported` ложно: нет easing `linear()` или CSS `mod()`; так в jsdom
    unit test-ов), обёртка показывает только текст. В jsdom `esm-env` отвечает «не браузер», и NumberFlow иначе записал
    бы свою разметку для сервера в light DOM. В сборке renderer-а разметки для сервера нет: Vite берёт условие
    `browser`.
- 2026-12-24 — свои поля вместо системных (worfy-polish, Ticket 363; решение владельца). В renderer-е вне
  `src/renderer/theme/` нет системных `<select>`, `<input type="checkbox">` и `<input type="radio">`: их место занимают
  `theme/Select.tsx`, `theme/kit/Checkbox.tsx` и `RadioOption` из `theme/kit/RadioGroup.tsx`.
  - `Checkbox` и `RadioOption` — одна native `<button>` с `role` и `aria-checked`, внутри неё квадрат или круг и текст:
    нажатие на текст работает, текст и есть доступное имя. Вид у них общий, `theme/kit/choice.css`, на токенах.
  - Правило проверяет lint: `worfy/own-fields` (`scripts/eslint-own-fields.mjs`, включено в `eslint.config.js`).
    Файлы, где системные поля остались, названы поимённо в `NATIVE_FIELDS_LEFT`; новых туда не добавляют, список убирает
    Ticket 365. Test `test/unit/own-fields-rule.test.ts` не пропускает строку, в чьём файле системных полей уже нет.
- 2026-12-24 — свои поля на всех экранах (worfy-polish, Ticket 365). Списка `NATIVE_FIELDS_LEFT` больше нет: правило
  `worfy/own-fields` действует во всём renderer-е вне `src/renderer/theme/`, без исключений. `RadioOption` получил prop
  `card`: выбор с описанием, нарисованный карточкой с рамкой (режим Project-а, аккаунт GitHub). Своё поле — кнопка, а
  не `<input>`, поэтому `isTextTarget` (`src/renderer/shortcuts/match.ts`) оставляет клавиши и элементам с `role`
  `checkbox`, `radio` и `combobox`: Delete, `?` и Esc в таком поле не доходят до Canvas.
- 2026-12-28 — Interrupt больше не слушает Esc (worfy-polish, Ticket 560; слова владельца: «слишком велика цена
  миссклика»). Тем же Esc закрывают слои, и лишнее нажатие обрывало ход вместе с фоновыми агентами. Ход останавливает
  только само действие Interrupt (кнопка или пункт меню Session Node-а), мышью или с клавиатуры; своей клавиши у него нет.
  - Уходит из пункта 7: поле ввода чата своего действия на Esc не имеет, кроме закрытия меню `/`. Спрашивать, чей это
    Esc, ему незачем, поэтому helper `escapeBelongsToPopup`, пометки `data-kit-pass-escape` и `data-window-escape` и prop
    `passOutsideEscape` у Popover удалены. Слова «следующий Esc прерывает ход» в пункте 7, в e2e-сценарии и в Amendment-е
    о Tooltip больше не действуют: следующий Esc в поле не делает ничего.
  - Остаётся в силе: одно нажатие — одно действие. Popup берёт Esc на себе и на своём trigger-е и отмечает его; Esc,
    нажатый снаружи, Base UI ловит на `document`; кто взял нажатие, вызывает `preventDefault()`, и остальные его
    пропускают. Поле, которому закрывать нечего, нажатие не отмечает: оно закрывает popup, карточку комментария или
    панель ADR, как и без идущего хода.
  - Пометка `data-kit-popup` остаётся: по ней Dialog kit-а узнаёт popup-ы над собой.
