# 01: Spike — компонент редактора и просмотр PDF

Type: task
Status: done 2026-12-08T21:54Z
PR: #2804
Branch: worfy-epic-overview/01
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», 1; «Решение», 4 (PDF) и 5 (правка по разделам); «Решения по реализации»
(«Редактор»); «Риски» («Новая зависимость — редактор»); решение владельца «Правка по разделам — да»; «Волны», Wave 1

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Редактора в worfy нет: в `package.json` ни CodeMirror, ни Monaco. Markdown только рисуется
  (`src/renderer/markdown/Markdown.tsx`).
- Правка идёт по разделам: у раздела кнопка «Edit», раздел на месте становится своим markdown-текстом, «Done» возвращает
  обычный вид (решение владельца 2026-12-04).
- Правило темы `ui-overhaul`: Base UI как слой поведения, без Tailwind. Компоненты kit-а — `src/renderer/theme/kit/`.
- PDF worfy сейчас не показывает. Встроенный просмотрщик PDF в Chromium работает в Electron, только если у окна включены
  plugins; в `webPreferences` окна (`src/main/window.ts`) их нет.

## Что строить

Spike — короткий эксперимент в коде; код spike-а выбрасывается, остаются выбор, замеры и строки в «Итог».

1. **Редактор.** Два-три кандидата (например CodeMirror 6 и textarea с подсветкой markdown; Monaco — только для
   сравнения размера). Критерии:
   - правка markdown одного раздела: перенос строк, отмена, IME, вставка, тёмная и светлая тема worfy;
   - клавиатура и screen reader: фокус входит и выходит, Esc не теряет текст;
   - окончания строк CRLF и LF не меняются;
   - прирост bundle renderer-а в КБ (сборка `electron-vite build` до и после), время первого открытия.
2. **PDF.** Проверить в собранном worfy на macOS и Windows, включается ли просмотрщик PDF Chromium внутри окна или в
   `<webview>` без Node и preload, и какие права для этого нужны. Если нужен `plugins: true` у главного окна — записать
   цену (что ещё открывается) и предложить: PDF внутри или снаружи.
3. Итог — в «Итог» Ticket-а: выбранный редактор с замерами, ответ про PDF. Если выбор меняет решение из ADR — сказать
   это Orchestrator-у в отчёте; ADR этот Ticket не пишет.

## Где в коде

- `package.json` — кандидаты ставятся только в ветке spike-а, в `main` зависимость не попадает
- `src/renderer/markdown/Markdown.tsx`, `src/renderer/theme/kit/` — где редактор встанет
- `src/main/window.ts` — `webPreferences` окна, проверка PDF
- `.scratch/worfy-epic-overview/issues/01-spike-редактор-и-pdf.md` — «Итог»

## Test-ы

Spike без постоянных test-ов: замеры bundle и проверки PDF записываются командами с кодом выхода в «Итог».

## Готово, когда

- [ ] В «Итог» — таблица кандидатов редактора по критериям «Что строить», 1, с приростом bundle в КБ и выбор.
  - evidence: commit pass · worfy-epic-overview/01: spike result — CodeMirror 6 editor, PDF inside without plugins · - - · 49d35809e07cf075906dc99b2ad2cc9fb370f77d
  - evidence: review pass · PR #2804 · - - · 7d04ba134a9ec4711ad13170f665ef7dec9ea93b
- [ ] В «Итог» — ответ про PDF на macOS и Windows: внутри (какие права) или снаружи, с причиной.
  - evidence: commit pass · worfy-epic-overview/01: spike result — CodeMirror 6 editor, PDF inside without plugins · - - · 49d35809e07cf075906dc99b2ad2cc9fb370f77d
  - evidence: review pass · PR #2804 · - - · 7d04ba134a9ec4711ad13170f665ef7dec9ea93b
- [ ] Ветка spike-а не добавляет зависимость в `main`: PR несёт только «Итог».
  - evidence: commit pass · worfy-epic-overview/01: spike result — CodeMirror 6 editor, PDF inside without plugins · - - · 49d35809e07cf075906dc99b2ad2cc9fb370f77d
  - evidence: review pass · PR #2804 · - - · 7d04ba134a9ec4711ad13170f665ef7dec9ea93b
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48166844742/job/147837964958 · ci - · 7d04ba134a9ec4711ad13170f665ef7dec9ea93b

## Итог

Spike сделан 2026-12-08 на ветке `worfy-epic-overview/01` от main `5b44a7eab`, Electron 44.10.2. Кандидаты ставились
командой `pnpm add` только на время замеров. Код spike-а лежал в `test-results/` (папка вне git) и выброшен. Перед PR
`package.json`, `pnpm-lock.yaml` и `src/renderer/main.tsx` возвращены командой `git checkout --`. PR несёт только этот
раздел. Приложение не запускалось: так велел бриф. Поэтому всё, что видно только в живом окне, ниже помечено «не
проверено».

### Выбор редактора

**CodeMirror 6 в лёгкой сборке:**

- `@codemirror/state` 6.7.6, `@codemirror/view` 6.44.2, `@codemirror/commands` 6.11.2, `@codemirror/language` 6.13.1;
- голый разборщик `@lezer/markdown` 1.8.3 с GFM и `@lezer/highlight` 1.2.5;
- **без** `@codemirror/lang-markdown`.

Редактор грузится отдельным chunk-ом через `import()`, только по «Edit». Обёртка встаёт в `src/renderer/theme/kit/`.
Base UI редактора не даёт, а CodeMirror не тянет Tailwind, так что правило темы `ui-overhaul` не нарушено. Цвета
задаются через `EditorView.theme` переменными worfy (`var(--text)`, `var(--surface)`, `var(--accent)`,
`var(--font-mono)`). Эти переменные сами переключаются по `prefers-color-scheme` (`src/renderer/theme/tokens.css`),
поэтому одна тема служит и светлой, и тёмной.

Почему не `@codemirror/lang-markdown`: пакет статически импортирует `@codemirror/lang-html` ради блоков кода, а через
него CSS и JavaScript. Это ещё +276 KiB. Язык собирается сам, одной строкой:
`new LanguageSupport(new Language(defineLanguageFacet(), parser.configure(GFM), [], 'markdown'))`.

Почему не textarea: CRLF и смешанные окончания строк в ней не сохранить (таблица ниже), подсветки нет. Подсветку
пришлось бы делать слоем под прозрачным textarea, а это своя вёрстка и свои ошибки. Textarea остаётся запасным
вариантом с нулевой ценой по bundle.

Monaco замерен только по размеру, как просил Ticket: +5,3 MiB, и это без web worker-ов.

### Прирост bundle renderer-а

Сборка — `pnpm build` (`electron-vite build`). Размеры — сумма всех файлов `out/renderer`; их считал скрипт на
`node:zlib`. Renderer собирается **без минификации**: начало chunk-а — читаемый код. Поэтому raw — это то, что
ляжет в `.app`. Главный chunk (`index-*.js`) почти не меняется: 6 357,46 kB до и 6 357,60 kB после. Редактор целиком
уходит в свой ленивый chunk.

| Сборка | Код выхода `pnpm build` | Всего raw, KiB | Прирост raw, KiB | Прирост gzip, KiB | Chunk редактора |
|---|---|---|---|---|---|
| main без редактора | 0 | 11 487,5 | — | — | — |
| textarea (без зависимостей) | 0 | 11 488,3 | +0,8 | +0,5 | 0,69 kB |
| CodeMirror 6, ядро без языка | 0 | 12 051,9 | +564,4 | +139,6 | 577,81 kB |
| **CodeMirror 6 + `@lezer/markdown` (выбор)** | 0 | 12 128,9 | **+641,4** | **+158,7** | 656,63 kB |
| CodeMirror 6 + `@codemirror/lang-markdown` 6.5.3 | 0 | 12 405,4 | +917,9 | +245,4 | 939,77 kB |
| Monaco 0.58.0: `editor.api` + markdown | 0 | 16 956,8 | +5 469,3 | +1 024,6 | 5 456,93 kB + CSS 136,76 kB |

Первая сборка Monaco упала с кодом 1: в 0.58 пути `monaco-editor/esm/vs/...` закрыты полем `exports`. После правки
импорта на `monaco-editor/editor/editor.api` она дала 0.

### Кандидаты по критериям

Проверки в jsdom запускались так:
`node scripts/vitest-electron.mjs --config test-results/spike-eo01/vitest.spike.config.ts`. Итог — 10 test-ов, exit 0.

Два mutant-а дали red, exit 1:

- без `EditorState.lineSeparator.of(eol)` Enter вставил `\n` вместо `\r\n`;
- без `event.stopPropagation()` в textarea Esc дошёл до `window`.

| Критерий | CodeMirror 6 (выбор) | textarea | Monaco |
|---|---|---|---|
| Перенос строк | `EditorView.lineWrapping` | свой | `wordWrap: 'on'` |
| Отмена | `history()`: правка, затем `undo` возвращает текст. Проверено в jsdom, в том числе с CRLF | своя отмена браузера, если поле неуправляемое (`defaultValue`): управляемый React-ом `value` сбрасывает её стек. В jsdom не проверить — не проверено | своя |
| IME | разбор composition на contenteditable — не проверено, нужно живое окно | родной ввод — не проверено | не проверено |
| Вставка | вставка текста из буфера — не проверено | родная — не проверено | не проверено |
| Светлая и тёмная тема | одна тема на переменных worfy | CSS на тех же переменных | только JS-темы с hex-цветами: `defineTheme` на каждую тему плюс слежение за `prefers-color-scheme` |
| Фокус и screen reader | `contentDOM`: `role="textbox"`, `aria-multiline="true"`, `contenteditable="true"`, `aria-label` — проверено в jsdom. Tab без `indentWithTab` не перехватывается, фокус уходит дальше. Как это читает VoiceOver — не проверено | родной `textarea` | не проверено |
| Esc не теряет текст | привязка Esc в keymap вызывает обработчик, текст на месте; событие помечено `defaultPrevented` — проверено в jsdom | Esc отдаёт текст и не доходит до `window` — проверено в jsdom, mutant red | не проверено |
| CRLF и LF | по умолчанию `doc.toString()` даёт LF — проверено. С `EditorState.lineSeparator.of('\r\n')` чтение через `state.sliceDoc()` даёт CRLF, Enter вставляет CRLF — проверено | `value` переводит CRLF в LF (нормализация HTML) — проверено; CRLF восстанавливается после правки | не проверено |
| Смешанные окончания | с разделителем CRLF одиночный LF остаётся внутри строки: `a\r\nb\nc` — две строки, текст сохраняется побайтно — проверено | теряются | не проверено |
| Время первого открытия, раздел 400 строк | jsdom: импорт и первое открытие 71 мс (первый test вместе с загрузкой модуля), открытие 8,0–8,6 мс, повторное 4,7–5,3 мс. В Electron — не проверено | jsdom: 4,1–4,4 мс | не проверено |

Esc в обзоре. Вид Story уже пропускает Esc, у которого `defaultPrevented` или цель — `textarea` и
`[contenteditable="true"]` (`src/renderer/stories/StoryView.tsx:793-795`). Тот же обработчик у обзора защитит правку
у обоих кандидатов.

Окончания строк для Ticket-а 12. Окончание раздела определяется до открытия: CRLF или LF задают `lineSeparator`.
Смешанный раздел открывается как есть (текст сохраняется побайтно). Перевода окончаний нет.

### PDF

**Ответ: PDF внутри worfy, на macOS и Windows одинаково, без `plugins: true`.** `webPreferences` главного окна
(`src/main/window.ts:138-149`) менять не нужно.

Предложение для Ticket-а 07:

- `<webview>` на своём in-memory partition, по образцу просмотрщика прототипов (`VIEWER_PARTITION`,
  `src/main/browser/attach-policy.ts:90`);
- те же ограничения `attach-policy.ts`: без preload и Node, `sandbox`, `contextIsolation`, без `allowpopups`;
- без атрибута `plugins`;
- файл отдаёт схема, которая показывает только этот PDF;
- «Open in default app» остаётся запасным действием.

На чём основан ответ — исходники и test-ы Electron на теге `v44.10.2`, той версии, что стоит в `package.json`:

- Просмотрщик PDF собран на всех платформах. В `buildflags/buildflags.gni` стоит `enable_pdf_viewer = true`, без
  условия по ОС.
- `plugins` для PDF не нужен. В `shell/renderer/renderer_client_base.cc` (`OverrideCreatePlugin`) внутренний
  PDF-plugin (`pdf::kInternalPluginMimeType`) создаётся **до** проверки `enable_plugins`. Флаг `plugins` из
  `webPreferences` (`web_contents_preferences.cc`: `prefs->enable_plugins = plugins_`) решает только судьбу остальных
  plugin-ов. Других plugin-ов после удаления NPAPI и PPAPI в Electron нет, так что цена `plugins: true` у главного
  окна — ноль новых возможностей. Но и пользы ноль.
- Собственные test-ы Electron `spec/chromium.spec.ts`, блок «PDF Viewer», открывают PDF в `BrowserWindow` с
  `webPreferences` по умолчанию, без `plugins`. Это три случая: окно, `<iframe>` и in-memory partition
  (`partition: 'pdf-viewer-in-memory'`).
- In-memory partition раньше показывал серый фон без документа (electron/electron#27121). Это исправлено PR #52810.
  Backport в ветку 44 — #52834, влит 2026-08-16. Electron 44.10.2 вышел 2026-11-03, и test «loads a PDF resource in
  an in-memory session» есть в его `spec/chromium.spec.ts`.
- С Electron 41 PDF рисуется в out-of-process iframe того же WebContents, отдельного guest WebContents больше нет
  (breaking-changes Electron, раздел 41.0).

Команды:

- `gh api 'repos/electron/electron/contents/spec/chromium.spec.ts?ref=v44.10.2'` — exit 0;
- `.../shell/renderer/renderer_client_base.cc?ref=v44.10.2` — exit 0;
- `.../shell/browser/web_contents_preferences.cc?ref=v44.10.2` — exit 0;
- `.../buildflags/buildflags.gni?ref=v44.10.2` — exit 0;
- `npm view electron@44.10.2 time` — exit 0.

**Не проверено:**

- показ PDF в собранном worfy на macOS и на Windows (запуск приложения бриф запретил);
- отдаёт ли своя схема PDF просмотрщику без привилегий `stream` или `corsEnabled`. Electron-тесты грузят PDF только
  по `file://`. На Windows был отчёт о пустой области документа в `<webview>`, причина не подтверждена.

Это первая проверка Ticket-а 07, e2e на собранном приложении. Если своя схема не заработает, запасной путь — тот же
`<webview>` с `file://` только этого файла. Если и он не заработает — PDF снаружи.

### Для Orchestrator-а

- Выбор не меняет ни одного ADR. ADR-0004 (стек) новую библиотеку renderer-а не запрещает. `webPreferences` главного
  окна остаются прежними.
- Ticket 07 добавит третий partition в `will-attach-webview` (`src/main/window.ts:382-409`) — по образцу
  `VIEWER_PARTITION`.
- Зависимости для Ticket-а 12: `@codemirror/state`, `@codemirror/view`, `@codemirror/commands`,
  `@codemirror/language`, `@lezer/markdown`, `@lezer/highlight`.
