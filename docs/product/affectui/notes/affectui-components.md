# affectUI: 24 компонентов, живые данные или демо

Прочитано 2026-12-04.

Метод. Страницы компонентов (`https://www.affectui.com/components/<slug>`), полный текст документации (`https://www.affectui.com/llms-full.txt`), публичный JS демо-страниц (`https://www.affectui.com/assets/demo-*.js`, только счёт вызовов таймеров), исходники трёх бесплатных элементов из shadcn registry (`https://www.affectui.com/r/<slug>.json`). Код Pro-компонентов не читался. Ничего не запускалось и не ставилось.

Условные обозначения. «props» = типизированные props из таблицы на странице. «cb» = callback наружу. «Таймеры демо» = сколько раз в JS демо-страницы встречается setInterval / setTimeout / requestAnimationFrame (счёт по тексту, контекст читался только у agent-tree, agent-inbox, tool-call-card). «i18n» = есть ли prop `labels`/`*Label`; если в таблице props его нет, строки считаются зашитыми (вывод из таблицы, исходник Pro не виден).

## Сводная таблица

| Компонент | Free/Pro | Данные: in / out | Таймеры демо (int/timeout/raf) | a11y и reduced motion | Тема | Вердикт |
|---|---|---|---|---|---|---|
| [agent-tree](https://www.affectui.com/components/agent-tree) | Pro | in: `root` (дерево целиком, «rebuilt as the run goes on»); out: `onSelect`, `onResolve`, `onCollapsedChange` | 1/0/0, сценарий по кругу 18.5 с | treeitem, aria-expanded, Esc; reduced motion: всё сразу | `.dark` / `data-theme`; цвет связи `--ui-agt-link` (#82bcff) | нужна доработка |
| [agent-inbox](https://www.affectui.com/components/agent-inbox) | Pro | in: `tasks`; out: `onApprove/onReject/onRetry/onOpen`; без обработчика карточка сама меняет статус | 0/2/0, фальшивая миграция 4200 мс | карточки-кнопки, live region; reduced motion есть | `.dark` | нужна доработка |
| [running-now](https://www.affectui.com/components/running-now) | Pro | in: `tasks` (порядок задаёт вызывающий); out: `onPause/onResume/onOpen/onOpenAll` | 1/1/1 | popover-dialog, roving focus, фокус не теряется; reduced motion есть | `.dark`; цвета `--ui-rn-*`; ширина `--ui-rn-w` | готов |
| [agent-steering](https://www.affectui.com/components/agent-steering) | Pro | in: `steps`, `queue`, `status`; out: `onQueue/onInterrupt/onRemove/onPause/onResume`; «never runs anything itself» | 0/1/0 | список с `aria-current="step"`, live region; reduced motion есть | `.dark` | готов |
| [run-controls](https://www.affectui.com/components/run-controls) | Pro | in: `prompt`, `answer` (строка), `status`, `steers`, `queue`; out: 9 callbacks | 0/3/0 | live region не читает слова потока; reduced motion есть | `.dark` | нужна доработка |
| [approval-card](https://www.affectui.com/components/approval-card) | Pro | in: `title`, `details`, `risk`, `expiresIn`; out: `onApprove` (promise), `onDeny`, `onExpire` | 1/5/2 | group, aria-busy, ⌘Enter / Esc; reduced motion есть | `.dark` | готов |
| [permission-request](https://www.affectui.com/components/permission-request) | Pro | in: `decision` (controlled); out: `onDecisionChange` | 2/1/0 | dialog, radio group; reduced motion есть | `.dark` | готов |
| [autonomy-dial](https://www.affectui.com/components/autonomy-dial) | Pro | in: `actions`, `level`, `pinned`; out: `onLevelChange`, `onPinnedChange`; экспорт `asksFirst()` | 0/2/0 | radio group, toggle-кнопки; reduced motion есть | `.dark` | готов |
| [decision-card](https://www.affectui.com/components/decision-card) | Pro | in: `decisions` (ответивший убирается из массива); out: `onDecide`, `onLater`; `labels` | 0/2/0 | listbox, клавиши 1–5, Esc; reduced motion есть | `.dark` | готов |
| [context-window](https://www.affectui.com/components/context-window) | Pro | in: `parts`, `limit` (токены даёт вызывающий); out: `onRemoveItem`, `onCompact` | 0/1/0 | поле клеток декоративно, итог одной фразой; reduced motion есть | `.dark` | готов |
| [memory-panel](https://www.affectui.com/components/memory-panel) | Pro | in: `memories`; out: `onChange/onAdd/onEdit/onPause/onForget/onRestore`; без `onChange` копирует список один раз при монтировании | 0/5/8 | switch, radiogroup, inert у скрытых; reduced motion есть | `.dark` | готов |
| [scheduled-runs](https://www.affectui.com/components/scheduled-runs) | Pro | in: `tasks`, `now`, `limit` (доля лимита сессии в %); out: `onScheduled/onPlace/onMove`; есть `autoRun`, `loop` «for demos» | 0/5/0 | клавиатурный drag (Space, стрелки), live region; reduced motion есть | `.dark`; `--ui-sch-*` | нужна доработка |
| [rate-limit-planner](https://www.affectui.com/components/rate-limit-planner) | Pro | in: `runs`, `limit`, `actual`; out: `onRunsChange`; нагрузка «modelled, not measured» | 1/4/4 | каждый bar = slider, dialog настроек; reduced motion есть | `--aui-*` (прямо сказано) | нужна доработка |
| [usage-meter](https://www.affectui.com/components/usage-meter) | Pro | in: `used`, `limits`, `daily`, `period`; out: `onPeriodChange`, `onUpgrade` | 0/2/2 | meter с текстом, radio group; reduced motion есть | `.dark` | готов |
| [command-menu](https://www.affectui.com/components/command-menu) | Pro | in: `groups` (по умолчанию «Suggestions, Share, General, Go to»); out: `onRun`, `onClose`; запасной вызов `"ask"` | 0/1/0 | combobox + listbox; reduced motion есть | `.dark` | нужна доработка |
| [diff-timeline](https://www.affectui.com/components/diff-timeline) | Pro | in: `edits`, `elapsed`, `live`; out: нет | 0/0/2 | одна focusable группа, стрелки; reduced motion «turns all of it off» | `.dark` | нужна доработка |
| [tool-call-card](https://www.affectui.com/components/tool-call-card) | **Free (MIT)** | in: `name`, `status`, `args`, `result`, `error`, `startedAt`; out: `onRetry`, `onOpenChange` | 1/4/0 | aria-expanded, live region; reduced motion есть (читал исходник) | `--aui-*` + `.dark` (читал исходник) | готов |
| [agent-recap](https://www.affectui.com/components/agent-recap) | Pro | in: `events`, `since`; out: `onAction`, `onUndo`, `onRedo`; `locale` | 0/1/0 | `<time>`, кнопки с именем задачи; reduced motion «everything shows at once» | цвета `--ui-rca-*` | готов |
| [conflict-radar](https://www.affectui.com/components/conflict-radar) | Pro | in: `agents`, `files`, `resolved`; out: `onResolve`, `onMerge` | 1/1/0 | table, radio group; reduced motion есть | «colors are CSS variables on .ui-cr» | нужна доработка |
| [chat-composer](https://www.affectui.com/components/chat-composer) | Pro | in: `models`, `folders`, `apps` (все с демо-значениями по умолчанию); out: `onSend`, `onModelChange`, `onAttach`… | 2/1/0 | listbox, menuitemcheckbox; reduced motion есть | `.dark` | нужна доработка |
| [response-stream](https://www.affectui.com/components/response-stream) | Pro | in: `text` (дописывается), `status`; out: `onStop/onContinue/onRetry/onCopy…` | 0/4/0 | чтение целыми предложениями; reduced motion есть | `.dark` | нужна доработка |
| [toaster](https://www.affectui.com/components/toaster) | Pro | императивный `toast()`; `label` | 0/4/0 | region, alert для ошибок, F8, Esc; reduced motion есть | `.dark` | готов |
| [review-center](https://www.affectui.com/components/review-center) | Pro | in: `items` (все ожидающие); out: `onDecide`, `onUndo` | 1/5/2 | aria-keyshortcuts, фокус переходит на следующий; reduced motion есть | `--ui-rvc-*` | нужна доработка |
| [trace-waterfall](https://www.affectui.com/components/trace-waterfall) | Pro | in: `root` (дерево целиком), `startedAt`; out: `onCollapsedChange` | 1/3/4 | tree, roving focus, dialog; reduced motion есть | `--ui-trw-*` | нужна доработка |

Итог: готов для живых данных 12, нужна доработка 12, только демо 0. Верхняя граница «готов» узкая: это оценка API и документации, а не измеренной производительности (см. «Что не проверено»).

Источники колонок: Free/Pro и данные — страницы компонентов (ссылки в таблице); `Free":true` в JSON-LD есть только у tool-call-card, у остальных 23 `Free":false`, текст «Part of affectUI Pro». Таймеры — счёт по `https://www.affectui.com/assets/demo-*.js` (имя файла для каждого слага в индексе `https://www.affectui.com/assets/index-CkutvXn_.js`). Reduced motion — раздел «Motion» в `https://www.affectui.com/llms-full.txt`.

## Что говорят данные о режиме «демо или живые»

- Все 24 компонента принимают данные типизированными props и отдают события через callbacks. Данных, зашитых в сам компонент, в доках не заявлено, кроме значений по умолчанию у command-menu (`groups`), chat-composer (`models`, `folders`, `apps`, `dictation`: «Demo transcript … replace with real speech-to-text», `loadMs: 1300` для фальшивой загрузки «Request approval»).
- Превью на сайте — сценарий. agent-tree: цикл 18.5 с, шаг 100 мс. Цитата демо: `window.setInterval(()=>{let e=(performance.now()-f.current)/1e3%18.5` ([demo-Us8dh7Be.js](https://www.affectui.com/assets/demo-Us8dh7Be.js)). agent-inbox: после Approve `setTimeout` на 4200 мс ставит «Migrated 48,210 rows» ([demo-DaWeBFGp.js](https://www.affectui.com/assets/demo-DaWeBFGp.js)). Этот сценарий живёт в демо-файле, не в компоненте.
- Часть компонентов имеет встроенный режим воспроизведения в самом компоненте: scheduled-runs `autoRun`, `loop` («Clears the week and sorts in again … for demos»), agent-recap `replay` (1800 мс), и (по `llms-full.txt`) соседние элементы с `autoPlay`/`simulate`. Их надо выключать или не включать.
- Размеры списков и виртуализация. В `https://www.affectui.com/llms-full.txt` нет ни одного вхождения слов virtualiz / windowing. Размер ограничивают так: agent-recap `limit` = 3 карточки на колонку; diff-timeline `maxRows` = 7, потом скролл; running-now скролл после 5,5 строк; run-controls показывает 4 сообщения очереди, остальное скролл; memory-panel `maxHeight` = 360; context-window фиксированное поле 216 клеток. Для agent-tree, trace-waterfall, review-center, agent-inbox, conflict-radar заявленного предела числа элементов нет.
- Модель обновления «дерево целиком». agent-tree и trace-waterfall: «Pass the whole tree every time something changes» (Notes for AI в `llms-full.txt`). В agent-tree «every card glides to its new place and the connectors follow frame by frame», связи «are measured from the cards». Это дорого при частых обновлениях и больших деревьях. Измерений в доках нет.
- Свои часы. Без `now` agent-tree тикает раз в секунду, running-now/inbox/tool-call-card тикают таймерами внутри; часы можно подменить (`now`, `startedAt`).
- Доменные модели. autonomy-dial (3 уровня + risk safe/risky/destructive), permission-request (scope once/timed/always), scheduled-runs («5-hour sessions», `usage` в % лимита сессии), rate-limit-planner (кривая «S-shaped climb … halves every halfLife», это модель, а не измерение), review-center (confidence 0–1, горячие клавиши) заданы моделью продукта affectUI. Их не подключить без совпадения с моделью приложения.

## Чтение исходников (раздел 2)

Бесплатных элементов в категории agents один: tool-call-card. Из 90 ссылок на странице `https://www.affectui.com/category/agents` только у него в тексте есть «Free and open source». Требование «два из категории agents» выполнить нельзя без чтения Pro-кода, а Pro-код не отдаётся: `https://www.affectui.com/r/agent-tree.json` отвечает `{"error":"This item is part of affectUI Pro. No access key was sent…"}`. Поэтому прочитаны ещё два бесплатных агентских по смыслу элемента из других категорий: decision-inbox (feedback) и notification-stack (feedback). Список бесплатных в chat, feedback, data-display, cards получен проверкой страниц; в agents decision-inbox не значится.

### tool-call-card (agents, Free) — [r/tool-call-card.json](https://www.affectui.com/r/tool-call-card.json)

- 943 строки в одном файле `registry/tool-call-card/tool-call-card.tsx`, `"dependencies": []`.
- Стили: строка `const css` вставляется как `<style href="ui-tool-call" precedence="default">{css}</style>` внутри компонента; комментарий в файле: «React 19 hoists this into <head> once, no matter how many cards render». Нужен React 19.
- Props: `name`, `status: "running" | "success" | "error"`, `summary`, `icon`, `args: unknown`, `result: unknown`, `error`, `startedAt`, `duration`, `open`/`defaultOpen`/`onOpenChange`, `openOnError`, `onRetry`, `maxCodeHeight` (по умолчанию 220). Есть `ToolCallGroup`.
- Анимация: CSS transitions и `@keyframes`; `grid-template-rows 0fr → 1fr` для раскрытия. Таймер: `window.setInterval(tick, 100)` в хуке `useStopwatch`, по одному на каждую карточку со статусом running. Каждый тик делает `setMs` и перерисовывает карточку 10 раз в секунду.
- Тяжёлое место: `toText(value)` вызывает `JSON.stringify(value, null, 2)` (строки 454, 462) на каждом рендере, без `useMemo`; раскраска JSON тоже считается при рендере. При тиках 100 мс это повторяется. `ResizeObserver` на каждый блок кода.
- Reduced motion: `@media (prefers-reduced-motion: reduce)` ставит `animation-duration: 1ms !important` и `transition-duration: 1ms !important`.
- Тема: `--ui-tcl-ink: var(--aui-ink, #171717)`, `--ui-tcl-bg: var(--aui-surface, #ffffff)`, `font-family: var(--aui-font, "Inter", …)`, `border-radius: calc(var(--aui-radius-lg, 16px) - 4px)`. Часть цветов жёстко: `--ui-tcl-tile: #f5f5f5`, `--ui-tcl-code: #fafafa`, `--ui-tcl-key: #171717`, `--ui-tcl-lit: #8a35d6`. Тёмная тема: блок `:where(.dark, [data-theme="dark"]) .ui-tcl` со своими значениями и теми же `var(--aui-*, fallback)`.
- Данные демо в файле: нет (слова demo/sample не встречаются).
- Строки по-английски, без `labels`: «Failed», «Retry», «Waiting for result…», «Show all» / «Show less», «Copied», `Copy ${label}`, `Used ${n} tools` с `toLocaleString("en-US")`, объявления для screen reader `${name} running`.
- Возможности React 19: `<style href precedence>`; `useId`.

### decision-inbox (feedback, Free) — [r/decision-inbox.json](https://www.affectui.com/r/decision-inbox.json)

- 357 строк. Стили инъекцией `<style href="ui-decision-inbox" precedence="default">`.
- Props: `decisions: { id, title, detail?, primary, secondary, collapsed? }[]`, `onDecide(decision, "primary" | "secondary")`, `className`. Controlled-режима нет: состояние `open/answered/gone` по id хранится внутри через `useState(() => Object.fromEntries(decisions.map(...)))`, ответивший остаётся в массиве `decisions` родителя и скрывается внутренним `gone`.
- Анимация: CSS; после ответа `window.setTimeout(..., 1100)` (без очистки при unmount) помечает строку `gone`. Использует `inert={s.gone}` (React 19 принимает boolean).
- Reduced motion: есть `@media (prefers-reduced-motion: reduce)`. Dark: `:where(.dark, [data-theme="dark"]) .ui-di`, но часть цветов кнопок жёсткая (`#313135`, `#ececef`).
- Тема: `--ui-di-tray: var(--aui-subtle, #f0f0f0)`, `--ui-di-ink: var(--aui-ink, #171717)`, `border-radius: var(--aui-radius-lg, 16px)`.
- Строки по-английски без prop: `needs` / `need your input`, `All caught up`; `Intl.NumberFormat("en")`.
- Данные демо в файле: нет.

### notification-stack (feedback, Free) — [r/notification-stack.json](https://www.affectui.com/r/notification-stack.json)

- 411 строк. Стили инъекцией `<style href="ui-notification-stack" precedence="default">`.
- Props: `notices: { id, badge?, title, text, action?, pattern? }[]`, `onDismiss`, `className`. Копирует `notices` в state; закрытые id хранятся в `useRef(new Set())` и больше не вернутся, даже если родитель их передаст снова.
- Анимация: CSS; закрытие через `window.setTimeout(..., 320)`. `useLayoutEffect` + `ResizeObserver` на каждой карточке задают высоту стопки (читает `scrollHeight` всех карточек при каждом изменении `items`).
- Видны только передняя и до 2 карточек позади (`Math.min(visible.length - 1, 2)`); карточки позади `aria-hidden` и `inert`.
- Reduced motion есть; dark через `:where(.dark, [data-theme="dark"]) .ui-ns`.
- Тема: `--ui-ns-card: var(--aui-surface, #ffffff)`, `--ui-ns-accent: var(--aui-blue, #4fb0fe)`, `font-family: var(--aui-font, …)`.
- Строки: `aria-label="Notifications"`, `aria-label={`Dismiss ${notice.title}`}` зашиты.
- Данные демо в файле: нет (демо лежат в `demo-*.js` сайта).

### Что значит для остальных 23

Три прочитанных файла однотипны: один `.tsx`, стили в JS-строке, `<style precedence>` (React 19), `--ui-<prefix>-*: var(--aui-*, fallback)`, `:where(.dark, [data-theme="dark"])`, reduced motion через `@media`. Для Pro это подтверждено только страницами: у running-now, recap, review-center, scheduled-runs, trace-waterfall, conflict-radar в «Notes for AI» указаны переменные `.ui-rn`, `.ui-rca`, `.ui-rvc`, `.ui-sch`, `.ui-trw`, `.ui-cr`; страница rate-limit-planner говорит «Every color, the font, radius and shadows come from the design system tokens (--aui-*)».

## Тема (раздел 3)

Источник: документ Theming, его текст лежит в публичном JS-чанке [theming-BuDPqvHS.js](https://www.affectui.com/assets/theming-BuDPqvHS.js) (страница `https://www.affectui.com/docs/theming` сама рисуется на клиенте и в HTML пуста).

- Тёмная тема: компоненты следуют классу `.dark` или `data-theme="dark"` на предке. Скрипт сайта: «Components switch with a .dark class, the shadcn convention» ([страница компонента](https://www.affectui.com/components/agent-tree)).
- Токены `--aui-*` (в доке перечислены): `--aui-font`, `--aui-font-mono`, `--aui-radius`, `--aui-radius-sm`, `--aui-radius-lg`, `--aui-ink`, `--aui-muted`, `--aui-placeholder`, `--aui-surface`, `--aui-subtle`, `--aui-overlay`, `--aui-border`, `--aui-border-strong`, `--aui-primary`, `--aui-on-primary`, `--aui-focus`, `--aui-danger`, `--aui-warning`, `--aui-success`, `--aui-info`, палитра `--aui-blue/green/amber/orange/red/pink/purple/teal/cyan`, `--aui-shadow-card`, `--aui-shadow-popover`, `--aui-ease`. Плюс `-soft` фоны статусов: «still rolling out».
- Сопоставление со своими переменными возможно: тот же документ предписывает map на существующие переменные («map to them (below)») и писать один блок `:root` и блок для тёмной темы. Для 85 токенов приложения это таблица соответствия `--aui-ink: var(--<ваш-токен>)` и т. д. (около 30 строк).
- Ловушка 1, из документа: «a token on :root replaces the items' built-in dark colors» — если ваши токены не переключаются сами, нужен тёмный блок для каждого цветового токена. Исключение: токены, указывающие на переменные, которые переключаются сами, а также `--aui-font` и `--aui-radius`.
- Ловушка 2, из документа: токен читается только там, где «its meaning fits»; логотипы, иллюстрации, макеты экранов, «lift shadows, inverted tooltips and other special shades stay as they are». В исходнике tool-call-card это видно: `#f5f5f5`, `#fafafa`, `#8a35d6` жёсткие.
- Ловушка 3: проверять так: «a component reads the tokens when its CSS contains `var(--aui-`». Для Pro-файлов до покупки проверить нельзя.
- Ловушка 4: селектор тёмной темы фиксирован (`.dark` или `data-theme="dark"`). Если приложение переключает тему другим атрибутом, нужен либо второй класс на `<html>`, либо правка CSS в каждом файле.
- Ловушка 5: размеры и радиусы часто выражены через `calc(var(--aui-radius-lg, 16px) - 4px)`; три токена радиуса надо задать согласованно.
- Файл темы: `npx shadcn@latest add https://www.affectui.com/r/affectui-theme.json` пишет `styles/affectui-theme.css` (не выполнялось).

## Что нужно, чтобы вставить в приложение вида worfy

(выводы из прочитанного, не проверены сборкой)

1. React 19 нужен: `<style href precedence>` и `inert` как boolean.
2. Нет зависимостей, не пересекается с `@base-ui/react`, но каждый компонент несёт свой фокус, popover, listbox, свои клавиши (например, Esc в approval-card отказывает; ⌘Enter одобряет). Конфликт с горячими клавишами приложения возможен (`F8` в toaster, `⌘K` в command-menu).
3. Свой CSS в JS-строке: он выпадает из глобального CSS на токенах и из бюджета на кадр; stylelint и eslint-plugin-jsx-a11y нужно прогнать на скопированных файлах.
4. Тайминг: каждый компонент с часами держит свой интервал (tool-call-card 100 мс на каждую бегущую карточку; agent-tree раз в секунду, если нет `now`). Для длинных списков общий источник времени через `now`/`startedAt` обязателен.
5. Виртуализации нет нигде. Для длинных списков (дерево агентов, трассы, события) нужна своя обёртка или ограничение по числу элементов.
6. i18n: строки зашиты, `labels` есть только у running-now, decision-card, части approval-card, permission-request (`previewTitle`), recap (`locale`), toaster (`label`). Форматы чисел в прочитанных файлах `en`/`en-US`.

## Не найдено

- Исходник любого Pro-компонента (по правилам не запрашивался; `https://www.affectui.com/r/agent-tree.json` отвечает ошибкой доступа).
- Второго бесплатного компонента категории agents (в категории он один).
- Заявления о виртуализации, о максимальном размере списка (кроме перечисленных пределов), о производительности в `https://www.affectui.com/llms-full.txt`.
- Текст страниц `https://www.affectui.com/docs/accessibility` и `/docs/installation`: пустые в HTML (рисуются клиентом), чанки не читались.
- Расхождение чисел: в задаче 169 компонентов, 75 бесплатных; `https://www.affectui.com/llms.txt` говорит «282 components, screens, blocks, illustrations and motion effects», 75 бесплатных, 207 Pro.

## Что не проверено

- Ничего не запускалось: производительность при частых обновлениях и длинных списках не измерена. Вердикт «готов» означает «API подходит», не «укладывается в бюджет кадра».
- Поведение Pro-компонентов при ре-рендерах, утечках таймеров, фокусе взято только из текста страниц и `llms-full.txt`.
- Контекст таймеров в демо прочитан у трёх демо (agent-tree, agent-inbox, tool-call-card); у остальных 21 только число вызовов.
- Наличие `var(--aui-` в CSS каждого Pro-файла, жёсткие цвета в них, поведение при переопределении токенов.
- Совместимость с `@base-ui/react`, с axe и eslint-plugin-jsx-a11y на скопированных файлах.
- Лицензия Pro (условия использования) не читалась.
