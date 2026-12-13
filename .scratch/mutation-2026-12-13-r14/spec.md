# Mutation testing 2026-12-13, четырнадцатый Epic — сервисы main и экраны renderer, поломку которых test-ы не замечают

Status: ready-for-agent
Базовый коммит: `d2e77091b`
Источник: mutation testing Orchestrator-а 2026-12-13, прогоны 24 и 26 (src/main), 25 и 27 (src/renderer); прошлые — Epic-и mutation-2026-12-13 … -r13.

Mutant — копия кода с одной намеренной поломкой (условие перевёрнуто, часть условия удалена, строка убрана). Каждый
mutant ставился отдельно, после него запускались test-ы, которые импортируют этот файл (для renderer — test-ы, которые
его рисуют), потом изменение снималось. Если test-ы остаются зелёными, mutant «выжил»: код можно сломать так, и
никакой test этого не заметит. Эквивалентный mutant — тот, с которым код ведёт себя так же, как без него.

Итог прогонов по их отчётам:

- прогон 24 (12 файлов `src/main`): 82 mutant-а, 63 убиты, 17 выжили, 2 эквивалентных;
- прогон 25 (12 файлов `src/renderer`): 62 mutant-а, 29 убиты, 31 выжил, 2 эквивалентных;
- прогон 26 (12 файлов `src/main`): 72 mutant-а, 50 убиты, 19 выжили, 3 эквивалентных;
- прогон 27 (12 файлов `src/renderer`): 72 mutant-а, 39 убиты, 33 выжили, эквивалентных нет.

Номера находок в четырёх отчётах совпадают (M1 есть в каждом), поэтому здесь, в карте и в Ticket-ах у них префикс
прогона: S24-M1 … S24-M2, S25-M1 … S25-M8, S26-M1 … S26-M2, S27-M1 … S27-M15. Находки LOW в отчётах без номеров;
ниже они названы S24-L1 … S24-L15, S25-L1 … S25-L23, S26-L1 … S26-L17 и S27-L1 … S27-L18 в порядке отчётов,
эквивалентные — S24-E1 … S24-E2, S25-E1 … S25-E2 и S26-E1 … S26-E3.

Каждый Ticket этого Epic-а добавляет test, который убивает выживший mutant. Код меняется, только если новый test
покажет, что код и сейчас неверен (или, в Ticket-е 01, чтобы дать test-у заменить `realpath`, как это уже умеет
`resolveCardFile`). Все 27 находок MED (HIGH нет) стали Ticket-ами — 19 Ticket-ов: находки одного модуля, которые
проверяются в одном test-файле, сведены в один Ticket (S25-M4–M6, S27-M1–M2, S27-M3–M5, S27-M7–M9, S27-M14–M15).
Дубликатов открытых Ticket-ов Epic-ов -r12 и -r13 нет; находок, уже закрытых на `d2e77091b`, нет. Находки LOW —
только таблица: по правилу владельца находки LOW Ticket-ами не становятся.

Все четыре прогона шли на origin/main `cbfce7c84`. Все `файл:строка` ниже Orchestrator перечитал (`sed -n`) на
`d2e77091b` (origin/main на момент записи). Ни один файл кода прогонов с `cbfce7c84` не менялся (`git diff --stat
cbfce7c84 d2e77091b -- src` пуст). Из test-файлов Ticket-ов с тех пор изменён один, `test/unit/quote-comments-ui.test.tsx`
(test «Save while an image is still being read…», `:303`): он вводит текст, поэтому mutant-ов S27-M7–M9 не убивает.
Расхождения с отчётами, найденные при перечитывании, исправлены и перечислены в разделе «Сверка с отчётами».

## Файлы

### Сервисы main, прогон 24: 82 создано, 63 убито, 17 выжили, 2 эквивалентных

| Файл | создано / убито / выжило / эквивалентных |
|---|---|
| `src/main/getting-started/demo.ts` | 6 / 1 / 5 / 0 |
| `src/main/stories/ask.ts` | 7 / 6 / 1 / 0 |
| `src/main/vendors/claude/connector-check.ts` | 8 / 6 / 2 / 0 |
| `src/main/first-run/actions.ts` | 6 / 3 / 2 / 1 |
| `src/main/assistant/schedule/scheduler.ts` | 7 / 7 / 0 / 0 |
| `src/main/vendors/codex/history.ts` | 7 / 7 / 0 / 0 |
| `src/main/results/prototype-viewer.ts` | 6 / 6 / 0 / 0 |
| `src/main/changes/scopes.ts` | 6 / 6 / 0 / 0 |
| `src/main/integrations/auth/tokens.ts` | 7 / 5 / 2 / 0 |
| `src/main/quit-grace.ts` | 7 / 4 / 2 / 1 |
| `src/main/claude-home/memory.ts` | 7 / 6 / 1 / 0 |
| `src/main/usage/ledger-view.ts` | 8 / 6 / 2 / 0 |

### Экраны renderer, прогон 25: 62 создано, 29 убито, 31 выжил, 2 эквивалентных

| Файл | создано / убито / выжило / эквивалентных |
|---|---|
| `src/renderer/canvas/Canvas.tsx` | 6 / 1 / 4 / 1 |
| `src/renderer/settings/AssistantSection.tsx` | 5 / 3 / 2 / 0 |
| `src/renderer/assistant/AssistantPanel.tsx` | 5 / 0 / 5 / 0 |
| `src/renderer/session/agent-status.ts` | 5 / 2 / 3 / 0 |
| `src/renderer/settings/PipelineSection.tsx` | 5 / 4 / 1 / 0 |
| `src/renderer/session/composer/Pickers.tsx` | 5 / 1 / 4 / 0 |
| `src/renderer/acceptance/AcceptanceView.tsx` | 6 / 4 / 2 / 0 |
| `src/renderer/canvas/pinning.ts` | 5 / 5 / 0 / 0 |
| `src/renderer/projects/GithubAccount.tsx` | 5 / 1 / 4 / 0 |
| `src/renderer/project-panel/NeedsYou.tsx` | 5 / 3 / 2 / 0 |
| `src/renderer/machines/LinkMachineDialog.tsx` | 5 / 3 / 2 / 0 |
| `src/renderer/canvas/sources/subagents.ts` | 5 / 2 / 2 / 1 |

### Сервисы main, прогон 26: 72 создано, 50 убито, 19 выжили, 3 эквивалентных

| Файл | создано / убито / выжило / эквивалентных |
|---|---|
| `src/main/ipc/terminal.ts` | 6 / 6 / 0 / 0 |
| `src/main/harness/qmd.ts` | 6 / 5 / 1 / 0 |
| `src/main/vendors/claude/mcp.ts` | 6 / 3 / 3 / 0 |
| `src/main/agent/limits-usage.ts` | 6 / 2 / 3 / 1 |
| `src/main/projects/remove.ts` | 6 / 5 / 1 / 0 |
| `src/main/results/prototype-pages.ts` | 6 / 4 / 1 / 1 |
| `src/main/ipc/epic-edit.ts` | 6 / 2 / 3 / 1 |
| `src/main/layout/trash.ts` | 6 / 4 / 2 / 0 |
| `src/main/harness/contract/runner.ts` | 6 / 5 / 1 / 0 |
| `src/main/terminal/osc.ts` | 6 / 5 / 1 / 0 |
| `src/main/push/scheduler.ts` | 6 / 5 / 1 / 0 |
| `src/main/cards/store.ts` | 6 / 4 / 2 / 0 |

### Экраны renderer, прогон 27: 72 создано, 39 убито, 33 выжили, эквивалентных нет

| Файл | создано / убито / выжило / эквивалентных |
|---|---|
| `src/renderer/find/CanvasFind.tsx` | 6 / 1 / 5 / 0 |
| `src/renderer/canvas/overlays/BrowserLayer.tsx` | 6 / 1 / 5 / 0 |
| `src/renderer/shell/sidebar/SessionsSection.tsx` | 6 / 3 / 3 / 0 |
| `src/renderer/session/QuoteCommentParts.tsx` | 6 / 3 / 3 / 0 |
| `src/renderer/agent-turn/sequence.ts` | 6 / 2 / 4 / 0 |
| `src/renderer/markdown/Markdown.tsx` | 6 / 4 / 2 / 0 |
| `src/renderer/harness/MigrationForm.tsx` | 6 / 5 / 1 / 0 |
| `src/renderer/projects/useProjects.ts` | 6 / 4 / 2 / 0 |
| `src/renderer/session/ExternalSessionPanel.tsx` | 6 / 6 / 0 / 0 |
| `src/renderer/find/search-index.ts` | 6 / 4 / 2 / 0 |
| `src/renderer/flight-recorder/store.ts` | 6 / 5 / 1 / 0 |
| `src/renderer/canvas/overlays/SelectionToolbar.tsx` | 6 / 1 / 5 / 0 |

## Выжившие — HIGH

Нет ни в одном прогоне.

## Выжившие — MED

Порядок строк — порядок Ticket-ов: сначала утечка учётных данных Windows, неверный аккаунт и неверный коммит в
evidence, потом потерянный ввод человека, потом остальное.

| № | Адрес | Mutant и что теряет человек | Test, который его убивает | Куда |
|---|---|---|---|---|
| S26-M2 | `src/main/results/prototype-pages.ts:186` (`resolvePrototypeFile`, с `:181`) | `if (await leadsToRemote(candidate, [topicDir], …)) return null` удалено: на Windows `.html` в папке темы, который ссылка (symlink) на `\\host\share\x.html`, проходит через `realpath` (`:187`–`:188`) до всякой проверки. Открыть такой prototype — значит заставить Windows обратиться к чужому host-у и отдать ему учётные данные NTLM; ответ 404 после этого ничего не меняет | `test/contract/prototype-scheme.test.ts`: модель диска Windows (`test/unit/windows-disk.ts`, `path.win32`), `remote.html` — ссылка на `\\worfy-no-such-host\share\x.html`; `resolvePrototypeFile(topicDir, 'remote.html', { paths: win32, links: disk.links, real: spy })` → null, `spy` не вызван, `disk.contacts` пуст. С mutant-ом `spy` вызван. Нужна опция `real`, как у `resolveCardFile` (`src/main/cards/protocol.ts:186`) | Ticket 01 |
| S24-M1 | `src/main/first-run/actions.ts:360` (`limitsBridge`, с `:331`) | `for (const offer of offers)` → `offers.slice(0, 1)`: у второго аккаунта Claude Code диалог называет его `settings.json`, но bridge ставится только в первый. Действие говорит «done», строка `limits` проверяет только первый файл (`src/main/first-run/checks.ts:527`, файл на `:530`) и становится OK, а Limits второго аккаунта из terminal в worfy не приходят | `test/unit/first-run-windows.test.ts`: `FirstRunActions` с `limits: { settingsFile: A, accounts: [{ settingsFile: B, account: 'second' }], bridge, platform: 'win32' }`, `confirm` → true, `run('limits-bridge')` → в A и B `statusLine.command` — команда bridge, у B она называет аккаунт `second`. С mutant-ом B без изменений | Ticket 02 |
| S26-M1 | `src/main/agent/limits-usage.ts:348` (`refreshAppUsage`, с `:346`) | `&& !VENDOR_IDS.some((each) => firstVendorAccountId(each) === account)` удалено: Project на первом (основном) аккаунте уходит в `AccountRefreshers`, а тот первый аккаунт не ведёт (`refreshIfOlder`, `:315`–`:317`, отвечает сразу). Свежее чтение Limits перед Wave Autopilot и перед продолжением после ожидания Limits ничего не читает: решение по числам до 30 минут давности | `test/unit/limits-usage.test.ts`, блок «the app's Limits probe and refresher» (`:123`): `installLimitsRefresh({})`, дождаться первой записи, затем `await refreshAppUsage(0, 'claude', 'p1')` → `app.queries` длины 2. С mutant-ом 1 | Ticket 03 |
| S25-M7 | `src/renderer/acceptance/AcceptanceView.tsx:211` | `&& platform === currentPlatform()` удалено: на Mac без Linked machine выбранной платформы решение для «windows» записывает как место проверки commit и версию Stable copy этого Mac — неверное evidence в Ticket-е | `test/unit/acceptance-view.test.tsx`: окно на Mac (`markPlatform('mac')`), Linked machine нет, `stableCommit` задан, в «Checked in» выбрать `windows`, Pass → `actions.ownerCheck` с `platform: 'windows'`, `sha: '-'`. С mutant-ом `sha` — commit Stable copy | Ticket 04 |
| S25-M5 | `src/renderer/assistant/AssistantPanel.tsx:458` (`Composer`, с `:452`) | `if (!taken) return` удалено: сообщение, которое main отклонил (`assistant.send` не ok), стирается из поля, и панель переходит в Chat — текст потерян | `test/unit/assistant-panel.test.tsx`: `assistant.send` → `{ ok: false, error: 'busy' }`; ввести «hello» в «Message to Assistant», Enter → в поле по-прежнему «hello». С mutant-ом поле пусто | Ticket 05 |
| S25-M6 | `src/renderer/assistant/AssistantPanel.tsx:464` | `!event.shiftKey &&` удалено: Shift+Enter отправляет недописанное сообщение вместо новой строки | там же: `assistant.send` ok; ввести «a», `keyDown` Enter с `shiftKey: true` → `assistant.send` не вызван; простой Enter → один вызов с `text: 'a'` | Ticket 05 |
| S25-M4 | `src/renderer/assistant/AssistantPanel.tsx:313` (`Journal`, с `:311`) | `row.by !== 'you'` → `true`: фильтр «Done on its own» показывает и действия самого человека | там же: journal `[{ by: 'assistant', text: 'Muted CI' }, { by: 'you', text: 'Dismissed X' }]`, вкладка Journal, «Done on its own» → только «Muted CI»; «Your actions» → только «Dismissed X» | Ticket 05 |
| S27-M7 | `src/renderer/session/QuoteCommentParts.tsx:283` | `changed` без сравнения числа картинок: новый комментарий только с картинкой закрывается по Esc, и картинка теряется | `test/unit/quote-comments-ui.test.tsx`: как test «Esc in a changed popover keeps it…» (`:238`), но вместо текста — PNG через `quote-popover-file`; Esc в поле → `quote-popover-error` «Save (…) or Cancel first.», одна `quote-popover-image`. С mutant-ом popover закрыт | Ticket 06 |
| S27-M8 | `src/renderer/session/QuoteCommentParts.tsx:322` (`onPaste`, с `:320`) | `images.length === 0` → `< 0`: вставка простого текста в поле комментария проглатывается | там же: открыть popover, `fireEvent.paste(field, { clipboardData: { files: [] } })` возвращает true (default не отменён). С mutant-ом false | Ticket 06 |
| S27-M9 | `src/renderer/session/QuoteCommentParts.tsx:466` (`HoverCard`, с `:451`) | `?? sent?.text` удалено: карточка отправленного комментария говорит «Image only» (`:484`) вместо его текста | там же, по образцу test-а карточки (`:463`): `HoverCard` с `comment={null}` и `sent` с текстом «Check the lint step» → в `quote-card` этот текст. С mutant-ом «Image only» | Ticket 06 |
| S27-M14 | `src/renderer/canvas/overlays/SelectionToolbar.tsx:202` | `submit()` удалён из `onBlur` поля тега: тег, набранный и оставленный кликом в другое место (без Enter), пропадает | `test/unit/show-family-toolbar.test.tsx`: выбрана одна Note, «Add tag», в «New tag» набрать `plan`, `fireEvent.blur` → `ops.apply` получил операцию тега с `plan`. С mutant-ом операции нет | Ticket 07 |
| S27-M15 | `src/renderer/canvas/overlays/SelectionToolbar.tsx:139` (`PinSection`, с `:129`) | `.filter((node) => !node.pinned)` удалён: Pin на смешанном выделении пересчитывает уже закреплённую Node из экранных x/y как из координат Canvas — она прыгает и меняет масштаб (main применяет `pin` как есть, `src/main/layout/store.ts:260`) | там же: выделены закреплённая `a` и незакреплённая `b`, zoom 2, Pin → операции только для `b`. С mutant-ом и для `a` | Ticket 07 |
| S24-M2 | `src/main/usage/ledger-view.ts:211` (`responsesOf`, с `:200`) | `record.ts >= bounds.start && record.ts < bounds.end` → `record.ts >= bounds.start`: прошлая неделя в Work track («Earlier») считает в свой Limits ledger все живые ответы Codex после её конца — токены и стоимость завышены | `test/contract/ledger-live-run.test.ts`, блок «the questions of a Run through the port» (`:423`): вопрос `asked(…)` (`:425`) с `scope` периода прошлой недели (`WEEK` минус 7 дней), `runs: []`, `live: [ответ с ts = NOW]` → `ledger.total.responses` 0; с `period: WEEK` — 1. С mutant-ом в прошлой неделе 1 | Ticket 08 |
| S25-M1 | `src/renderer/session/agent-status.ts:427` | `each.toolUseId !== null && calls.has(each.toolUseId)` → `each.toolUseId !== null`: запрос разрешения на вызов главного потока, пока работает Subagent, пишет «Waiting for your permission» на строке Subagent-а, а главная строка остаётся «Running …» | `test/unit/agent-status.test.tsx`: `[prompt(), task, call('b1', 'Bash', { command: 'ls' }, AT + 1200), permission('r1', 'b1', AT + 1600)]` → `main(events)` равно `{ key: 'wait:r1', text: 'Waiting for your permission', since: AT + 1600 }`, `sub(events, 'task')?.text` — не это | Ticket 09 |
| S25-M2 | `src/renderer/canvas/Canvas.tsx:396` (`onDoubleClick`, с `:393`) | `\|\| !event.target.classList.contains('react-flow__pane')` удалено: двойной клик внутри Node (выделить слово в Note) создаёт на этом месте новую пустую Note | `test/unit/canvas.test.tsx`: `renderCanvas` (`:337`) с Note; `fireEvent.doubleClick` по элементу Note → нет `layout.apply` с `op: 'create'`; по `.react-flow__pane` → один `layout.apply` `{ op: 'create', node: { kind: 'note', … } }` | Ticket 10 |
| S25-M3 | `src/renderer/settings/AssistantSection.tsx:243` (`DutyProjects`, с `:238`) | `.filter((id) => known.has(id))` удалено: после удаления выбранного Project-а с Machine каждое переключение Project-ов обязанности шлёт удалённый id, main отказывает («Not a Project of this Machine»), и выбор Project-ов не меняется (снять последний — не вернуться к All Projects) | `test/unit/settings-assistant.test.tsx`: обязанность с `projects: ['p1', 'gone']`, Project-ы экрана `[p1, p2]`; клик «p1» → `assistant.configureDuty` с `projects: 'all'`; заново клик «p2» → `projects: ['p1', 'p2']` | Ticket 11 |
| S25-M8 | `src/renderer/project-panel/NeedsYou.tsx:82` (`SessionRequest`, с `:78`) | `&& event.requestId === requestId` удалено: строка Needs you про запрос r2 рисует карточку первого запроса в журнале Session (r1): человек отвечает на r1 или видит уже отвеченную карточку | `test/unit/project-panel-needs-you.test.tsx`: `agent.requests` с запросами r1 (Bash `ls`) и r2 (Bash `rm -rf build`), Ask с `requestId: 'r2'` → в `permission-input` карточки `rm -rf build`. С mutant-ом `ls` | Ticket 12 |
| S27-M1 | `src/renderer/find/CanvasFind.tsx:398` | `setCurrent(-1)` удалён из `onChange` поля: после правки запроса строка держит старую позицию («1 of 1», рамка на Node), и Enter пропускает первое совпадение нового запроса | `test/unit/canvas-find-transcripts.test.tsx`: найти `pear` с Enter, затем `fireEvent.change` на `plum` без Enter → `find-count` «1 match», `data-current-node` пусто. С mutant-ом «1 of 1», `node-b` | Ticket 13 |
| S27-M2 | `src/renderer/find/CanvasFind.tsx:305` | `tickets: []`: ⌘F на Canvas никогда не находит заголовки Ticket-ов | там же: `useWorkflow` (`src/renderer/workflow/useWorkflow.ts:134`) отвечает моделью с Ticket-ом «Pear ticket»; набрать `pear`, Enter → «1 of 1», `data-current-field` `ticket`. С mutant-ом «No matches» | Ticket 13 |
| S27-M3 | `src/renderer/canvas/overlays/BrowserLayer.tsx:403` | `&& live.has(each.page.id)` удалено: Browser, чью страницу рисует другое окно (или не Live), получает здесь второй `<webview>` | `test/unit/browser-layer.test.tsx`: условия test-а «leaves the tile opaque…» (`:296`, `main.away = ['b0']`) → `document.querySelectorAll('webview')` пуст. С mutant-ом один | Ticket 14 |
| S27-M4 | `src/renderer/canvas/overlays/BrowserLayer.tsx:190` | `else waiting = url` удалено: адрес, присланный до первого `dom-ready` страницы (агент открывает адрес сразу после создания Browser-а), молча теряется | там же: живой b0, у `<webview>` подменён `loadURL`, `navigateBrowserPage('b0', 'https://example.com/')`, затем событие `dom-ready` → `loadURL` вызван с этим адресом. С mutant-ом — никогда | Ticket 14 |
| S27-M5 | `src/renderer/canvas/overlays/BrowserLayer.tsx:245` | `isMainFrame === false \|\|` удалено: переход внутри iframe пишет адрес iframe в адрес Node | там же: на `<webview>` b0 событие `did-navigate-in-page` с `{ url: 'https://widget.example/x', isMainFrame: false }` → нет операции `patchData`. С mutant-ом `patchData` с адресом iframe | Ticket 14 |
| S27-M6 | `src/renderer/shell/sidebar/SessionsSection.tsx:169` (`newSession`, с `:164`) | `setProblem(result.error)` удалён: отказ `sessions.new` (Vendor не вошёл) ничего не показывает | `test/unit/sidebar-section.test.tsx`, блок «Sessions: New Product Session» (`:129`): `preload({ ok: false, error: 'Codex is not signed in' })`, клик `sidebar-new-session` (`sessions.vendors` там не отвечает, меню берёт Vendor по умолчанию, `src/renderer/session/NewSessionVendor.tsx:81`–`:86`) → role `alert` с этим текстом. С mutant-ом alert нет | Ticket 15 |
| S27-M10 | `src/renderer/agent-turn/sequence.ts:320` | `other.step.by !== step.by \|\|` удалено: быстрые вызовы одного инструмента Agent-ом и Subagent-ом сливаются в одну строку повтора на дорожке Agent-а | `test/unit/sequence-view.test.tsx`: ход, где Agent вызывает Read r1, а Subagent — Read r2 и r3, все быстрые и ok → на экране нет `sequence-repeat`, строки r1–r3 на своих дорожках. С mutant-ом один повтор «Read ×3» | Ticket 16 |
| S27-M11 | `src/renderer/markdown/Markdown.tsx:249` | `number <= selected.to` → `<`: последняя выбранная строка Code story не подсвечена (выделение в одну строку не видно вовсе) | `test/unit/line-question.test.tsx`: после `selectLines(code, 11, 12)` (как test `:128`) у `[data-line="12"]` `data-selected` равно `true`. С mutant-ом атрибута нет | Ticket 17 |
| S27-M12 | `src/renderer/find/search-index.ts:250` | `this.last.scope === scope &&` удалено: после поиска в выделении тот же запрос по всему Canvas берёт кандидатов выделения и теряет совпадения | `test/unit/search-index.test.ts`: документы в Node-ах `a` и `b` с `pear`; `search('pear', { scope: new Set(['a']) })`, затем `search('pear')` → 2 совпадения. С mutant-ом 1 | Ticket 18 |
| S27-M13 | `src/renderer/flight-recorder/store.ts:183` (`openRun`, с `:165`) | `const view = result.value`: `runs.changed`, пришедший раньше ответа `runs.open` и более новый, заменяется старым ответом — только что остановленный Run остаётся «running» | `test/unit/flight-recorder-view.test.tsx`, `slowMain` (`:588`): открыть Run X; до ответа `runs.open` прислать `runs.changed` X с `rev` 5 и `live: false`; ответить на open `rev` 4 и `live: true` → `run-history-reason` не «running», `view.rev` 5. С mutant-ом 4 и «running» | Ticket 19 |

## Отброшено и уже в очереди

Нет. Ни одна находка MED не совпадает с mutant-ом открытого Ticket-а (поиск по `файл:строка` всех 27 находок в 108
открытых Ticket-ах `.scratch/*/issues/` на `d2e77091b` ничего не дал), и ни одна не закрыта на `d2e77091b`: файлы кода
с базы прогонов не менялись, убивающих test-ов в test-файлах нет.

## Выжившие — LOW (только таблица)

Правило владельца: находки LOW Ticket-ами не становятся. Номера S24-L*, S25-L*, S26-L* и S27-L* дал этот spec; в
отчётах их нет. Доводы про «другой слой» взяты из отчётов.

| № | Адрес | Что выживший mutant меняет (по отчёту прогона) |
|---|---|---|
| S24-L1 | `src/main/getting-started/demo.ts:238` | убрано `repos.length > 0 &&`: пустой или нечитаемый реестр gate даёт `forget()` удалить Profile `worfy-demo`; путь удаления охраняет проверка `bin/profile` в `remove.ts` |
| S24-L2 | `src/main/getting-started/demo.ts:249` | удалённым считается только `removed.code === 0`: Profile, которого уже нет, заставляет `forget()` отказать; нужны записи реестра без Profile |
| S24-L3 | `src/main/getting-started/demo.ts:340` | всегда `made.projectId = projectId`: откат удалил бы Project, уже записанный на только что созданную папку; папка новая по построению |
| S24-L4 | `src/main/getting-started/demo.ts:434` | убрано `now.projectId === record.projectId`: demo, пересозданный во время смены стоимости, получает старую стоимость; только гонка |
| S24-L5 | `src/main/getting-started/demo.ts:202` | `!==` → `===`: запись хранит старый projectId после повторного добавления; id выводятся из пути, на деле тот же |
| S24-L6 | `src/main/stories/ask.ts:362` | убрана проверка остановки после ответа: `:366` проверяет снова; только остановленный вопрос с негодным ответом говорит «failed» вместо «stopped» |
| S24-L7 | `src/main/vendors/claude/connector-check.ts:341` | убрано `is_error !== true`: успешный результат с флагом ошибки и structured output считается ответом; дальше его проверяет схема рецепта |
| S24-L8 | `src/main/vendors/claude/connector-check.ts:105` | `&&` → `\|\|`: connector, помеченный SDK только `scope` или только `source` 'claudeai', не находится; закрывается безопасно (source unavailable) |
| S24-L9 | `src/main/first-run/actions.ts:182` | убрано `outcome !== 'declined'`: отказ от повтора прячет заметку «The last attempt failed»; статус строки остаётся |
| S24-L10 | `src/main/integrations/auth/tokens.ts:139` | в список секретов только раскодированная пара: сервис, повторяющий только часть token, показал бы её в ошибке; `redactSecrets` может поймать; stub повторяет пару целиком |
| S24-L11 | `src/main/integrations/auth/tokens.ts:55` | `colon <= 0` → `< 0`: сохранённый `:token` проходит с пустым e-mail; `basicSecret` отказывает на вводе |
| S24-L12 | `src/main/quit-grace.ts:328` | убрано `this.quitAsked \|\|`: «Quit now», нажатый пока читаются transcript-ы Subagent-ов (≤1 s), всё равно открывает окно 60 s; второе нажатие работает |
| S24-L13 | `src/main/quit-grace.ts:266` | убрано `stage === 'grace'`: `quitNow()` до выхода пропустил бы будущее окно; кнопку шлёт только окно |
| S24-L14 | `src/main/claude-home/memory.ts:200` | убран пропуск вложенных ключей не из metadata: ключ из другого блока заполняет name/description, когда верхнего уровня нет |
| S24-L15 | `src/main/usage/ledger-view.ts:296` | убран фильтр границ у потерь cache: потери cache Run-а включают потери его Session-ов после конца Run-а |
| S25-L1 | `src/renderer/session/agent-status.ts:35` | `>` → `>=`: аргумент статуса ровно в 60 символов получает многоточие; косметика |
| S25-L2 | `src/renderer/session/agent-status.ts:407` | убрано `\|\| status.ended.has(id)`: ловит `test/unit/subagent-steps.test.tsx` (3 test-а) |
| S25-L3 | `src/renderer/canvas/sources/subagents.ts:270` | убрано `\|\| seen.has(sessionId)`: нужны две Node плоскости на одну Session, Layout таких не делает |
| S25-L4 | `src/renderer/canvas/sources/subagents.ts:201` | `+ CLEARANCE` убрано с одной стороны: дерево может стоять ближе зазора к Node слева; только отступ |
| S25-L5 | `src/renderer/canvas/Canvas.tsx:423` | убрана проверка модификаторов: Shift/Cmd-клик тоже делает Node активной; выделение работает |
| S25-L6 | `src/renderer/canvas/Canvas.tsx:444` | убрана проверка Esc в Terminal: Esc в Terminal снимает активную рамку; фокус остаётся в Terminal |
| S25-L7 | `src/renderer/canvas/Canvas.tsx:567` | убрано `&& opening !== undefined`: `tsc -p tsconfig.web.json` падает (TS2322), ловит typecheck |
| S25-L8 | `src/renderer/settings/AssistantSection.tsx:104` | убран guard последнего дня: схема main `workHoursSchema` (`days.min(1)`) отказывает |
| S25-L9 | `src/renderer/assistant/AssistantPanel.tsx:61` | `undoable === true` → `!== false`: старая применённая карточка показывает Undo; main такого undo не знает и отказывает |
| S25-L10 | `src/renderer/assistant/AssistantPanel.tsx:144` | убрано `!shownIds.has(…)`: нужен item одновременно в items и hidden |
| S25-L11 | `src/renderer/settings/PipelineSection.tsx:283` | убрано `&& !names.has(row.origin)`: обмен имён двух Check-ов спрашивает лишнее подтверждение; ничего не теряется |
| S25-L12 | `src/renderer/session/composer/Pickers.tsx:380` | убрано `\|\| readOnly !== null`: pickers выглядят активными, но `configure()` выходит на `:395` |
| S25-L13 | `src/renderer/session/composer/Pickers.tsx:422` | убран сброс effort: ловит `test/unit/session-view.test.tsx` |
| S25-L14 | `src/renderer/session/composer/Pickers.tsx:404` | убрана строка сохранённой модели: ловит `test/unit/session-view.test.tsx` |
| S25-L15 | `src/renderer/session/composer/Pickers.tsx:73` | убрана проверка sessionId: модели прошлой Session видны, пока не ответит `agent.models` |
| S25-L16 | `src/renderer/acceptance/AcceptanceView.tsx:214` | убрано регулярное выражение sha: схема IPC (`src/shared/ipc/actions.ts:157`) отказывает в плохом sha |
| S25-L17 | `src/renderer/projects/GithubAccount.tsx:86` | убрана проверка членства: после «Check again» исчезнувший выбор падает в «No account», а не в аккаунт по умолчанию; radio это показывает |
| S25-L18 | `src/renderer/projects/GithubAccount.tsx:305` | убрано `end <= written`: сохранённый вывод может написаться в terminal входа дважды |
| S25-L19 | `src/renderer/projects/GithubAccount.tsx:320` | убрана проверка signInId: нужны два входа сразу, а кнопка неактивна, пока идёт один |
| S25-L20 | `src/renderer/projects/GithubAccount.tsx:104` | убрано `!pickOnly`: ловит `test/unit/edit-profile.test.tsx` |
| S25-L21 | `src/renderer/project-panel/NeedsYou.tsx:177` | убрано `if (sending) return`: все кнопки отправки неактивны, пока идёт отправка |
| S25-L22 | `src/renderer/machines/LinkMachineDialog.tsx:170` | ослаблено регулярное выражение кода: `PAIRING_CODE_PATTERN` main (`src/main/link/service.ts:440`) отказывает |
| S25-L23 | `src/renderer/machines/LinkMachineDialog.tsx:169` | убрано `\|\| pairing`: двойной Enter шлёт второе сопряжение, main отказывает |
| S26-L1 | `src/main/agent/limits-usage.ts:287` | `wanted.get(id)?.folder === folder` → `wanted.has(id)`: аккаунт с переехавшей папкой держит старый refresher; хранилище аккаунтов не умеет менять папку |
| S26-L2 | `src/main/agent/limits-usage.ts:316` | убран `sync()` в `AccountRefreshers.refreshIfOlder`: только что взятый Project-ом аккаунт спрашивается со следующей 30-минутной синхронизации |
| S26-L3 | `src/main/projects/remove.ts:293` | `every` → `some` для «no profile»: следующая проверка реестра (`left.length > 0`) всё равно не даёт удалить |
| S26-L4 | `src/main/ipc/epic-edit.ts:116` | убрана проверка base несохранённой правки: нужен сдвиг main между чтением и правкой в другом окне; результат всё равно pending со своим base |
| S26-L5 | `src/main/ipc/epic-edit.ts:239` | убран откат сохранённой версии после неудачной записи Silent: устаревшая запись прячет Undo только при ошибке не из-за изменённого файла (EACCES, диск полон) |
| S26-L6 | `src/main/ipc/epic-edit.ts:69` | убран `insideBoundary`: `readOnlyReason` всё равно отказывает коду; Silent ограничен `resolveProjectFile`; renderer шлёт только пути, прочитанные через ту же границу |
| S26-L7 | `src/main/layout/trash.ts:373` | `>=` → `>`: запись ровно `TRASH_KEEP_MS` давности чистится на миллисекунду позже |
| S26-L8 | `src/main/layout/trash.ts:303` | убран отказ «Node with id again»: `src/main/layout/store.ts:225` отказывает так же, trash возвращает файлы |
| S26-L9 | `src/main/harness/qmd.ts:404` | `pulled.length > 0 ? pulled : plan` → `pulled`: только qmd не закреплённой версии 2.8.3 с другим форматом pull пишет пустой список моделей |
| S26-L10 | `src/main/terminal/osc.ts:460` | `else if (char !== ESC)` → `else` в `OscCutScanner`: только `ESC ESC ]` перед OSC; replay один раз печатает хвост этого OSC |
| S26-L11 | `src/main/vendors/claude/mcp.ts:214` | убрано `\|\| row.status === 'pending'` в ожидании входа: уже подключающийся сервер переподключается и всё равно подключается |
| S26-L12 | `src/main/vendors/claude/mcp.ts:89` | убрано `read.attended ?`: строка Session без человека предлагает Turn off; нажать должен человек, а `session.ts` отказывает, пока идёт задача |
| S26-L13 | `src/main/vendors/claude/mcp.ts:66` | убрано `read.pickUp &&`: лишний `reloadPlugins()` на чтениях, которые его не просили |
| S26-L14 | `src/main/harness/contract/runner.ts:212` | убрано `\|\| answer.continue === false`: hook с `continue:false` даёт в Health «could not run» вместо «fail»; зелёным не бывает |
| S26-L15 | `src/main/push/scheduler.ts:397` | `subscriber?.client !== client` → `subscriber === undefined`: только новый объект client с тем же id; обновление идёт через собственный send подписчика |
| S26-L16 | `src/main/cards/store.ts:319` | убрано `\|\| !this.watchers.has(projectId)`: срабатывает таймер изменений удалённого Project-а; `dataDirOf` бросает, в log только ошибка |
| S26-L17 | `src/main/cards/store.ts:215` | убрано `entry.isDirectory() &&` в `list()`: обычный файл с именем как id Card попадает в список с `exists:false` |
| S27-L1 | `src/renderer/find/CanvasFind.tsx:281` | область поиска сохраняется на ⌘F с новым выделением: проверяет e2e `test/e2e/palette-find.spec.ts:352` |
| S27-L2 | `src/renderer/find/CanvasFind.tsx:344` | Escape больше не закрывает: проверяет e2e `test/e2e/palette-find.spec.ts:355` |
| S27-L3 | `src/renderer/find/CanvasFind.tsx:155` | `\|\|` → `&&`: рёбра к Node, скрытым фильтром тегов, остаются нарисованными (висящая линия) |
| S27-L4 | `src/renderer/canvas/overlays/BrowserLayer.tsx:242` | убран guard read-only при записи адреса: `apply` из `useLayout` возвращает подсказку read-only до IPC |
| S27-L5 | `src/renderer/canvas/overlays/BrowserLayer.tsx:352` | скрытое окно сообщает Browser-ы видимыми: только держит страницы активными |
| S27-L6 | `src/renderer/shell/sidebar/SessionsSection.tsx:243` | меню Vendor открывается на read-only: кнопка `aria-disabled`, main отказывает в `sessions.new` |
| S27-L7 | `src/renderer/shell/sidebar/SessionsSection.tsx:422` | `busy >= 0`: на rail значок «0» |
| S27-L8 | `src/renderer/agent-turn/sequence.ts:153` | `>=`/`<=`: граница при равенстве с точностью до миллисекунды |
| S27-L9 | `src/renderer/agent-turn/sequence.ts:189` | `>=`/`<=`: граница при равенстве с точностью до миллисекунды |
| S27-L10 | `src/renderer/agent-turn/sequence.ts:244` | открытый тихий отрезок законченного хода читается «0 min»; граничный случай |
| S27-L11 | `src/renderer/markdown/Markdown.tsx:268` | лишний пустой кусок кода после aside на последней строке |
| S27-L12 | `src/renderer/harness/MigrationForm.tsx:459` | `onMoved` после неудачного переноса: вызывающий только перечитывает свои проверки |
| S27-L13 | `src/renderer/projects/useProjects.ts:51` | устаревший id из `?project=` остаётся activeId: `activeProject()` всё равно даёт undefined |
| S27-L14 | `src/renderer/projects/useProjects.ts:153` | убран `return` при `!result.ok`: не проходит typecheck (`IpcResult` — размеченное объединение) |
| S27-L15 | `src/renderer/find/search-index.ts:369` | две Node HANDOFF: ключ `handoff` получает последняя |
| S27-L16 | `src/renderer/canvas/overlays/SelectionToolbar.tsx:94` | Backspace/⌘Z в текстовом поле действуют на Canvas: проверяет e2e `test/e2e/trash-undo.spec.ts:185` (unit test-а нет) |
| S27-L17 | `src/renderer/canvas/overlays/SelectionToolbar.tsx:245` | Delete активен для неудаляемых Node: `deleteToTrash` их отфильтровывает, ничего не происходит |
| S27-L18 | `src/renderer/canvas/overlays/SelectionToolbar.tsx:86` | guard focus mode: проверяет e2e `test/e2e/focus.spec.ts:329` |

## Эквивалентные

| № | Адрес | Почему поведение то же |
|---|---|---|
| S24-E1 | `src/main/first-run/actions.ts:280` | убрано `\|\| status === 'skipped'`: `answerModels` с `download: true` никогда не отвечает skipped (`src/main/harness/qmd.ts:391`) |
| S24-E2 | `src/main/quit-grace.ts:277` | cause ставится всегда: в `recording` вызов записи уже взял свой аргумент в том же такте; в `released` его никто не читает |
| S25-E1 | `src/renderer/canvas/Canvas.tsx:274` | убран фильтр remove: `deleteKeyCode={null}` и нет вызова `deleteElements`, React Flow не шлёт изменение remove |
| S25-E2 | `src/renderer/canvas/sources/subagents.ts:213` | запасной сдвиг `{ dx: max(xs), dy: 0 }` → `none`: недостижим, сдвиг за правый край каждого соседа всегда в списке и ничего не накрывает |
| S26-E1 | `src/main/agent/limits-usage.ts:154` | `every` → `some` по окнам Vendor-а: `setWindows` заменяет весь список из одного чтения, у всех окон один `receivedAt` |
| S26-E2 | `src/main/ipc/epic-edit.ts:164` | убрано `text !== edit.text &&` в `moved`: правка с текстом как в main уже `carried` и отфильтрована; лишний `git log` |
| S26-E3 | `src/main/results/prototype-pages.ts:304` | `at <= 0` → `at < 0`: `isMaterialPart` уже отказывает именам с `.` в начале |

## Сверка с отчётами

Перечитывание на `d2e77091b` (`sed -n`) нашло расхождения; в таблицах выше уже исправленные адреса и test-ы. Ни одна
находка MED не отброшена как невоспроизводимая: все 27 по чтению кода воспроизводятся.

- S24-M1: строка `limits` проверки — функция `limits` в `src/main/first-run/checks.ts:527`, путь первого `settings.json`
  на `:530` (в отчёте `checks.ts:528`). Test-ы действия `limits-bridge` — в `test/unit/first-run-windows.test.ts`
  (блок «Limits from terminal (Windows)», `:562`); `accounts` им не передаёт никто.
- S26-M1: в отчёте «No test reaches it: installLimitsRefresh returns early under VITEST». На деле
  `test/unit/limits-usage.test.ts` зовёт `installLimitsRefresh({})` (`:152`, `:166`) с пустым env и уже подменяет
  `../../src/main/agent/limits` и `../../src/main/agent/project-limits` (`:42`–`:54`; `appProjectAccountOf` отвечает
  `<vendor>-first`, это `firstVendorAccountId`, `src/shared/vendors/account.ts:99`). Пробел уже: ни один test не зовёт
  `refreshAppUsage` с Project-ом (единственный вызов, `:181`, — без него). Ticket 03 пишет test в этом файле, без новых
  подмен.
- S26-M2: отчёт предлагает test только для Windows (настоящий symlink, как `test/contract/card-protocol.test.ts:145`).
  Ticket 01 берёт модель диска Windows `test/unit/windows-disk.ts` и `path.win32`, как test-ы Card, которые идут на любой
  машине (`card-protocol.test.ts:211`): так mutant убивается и на CI Linux и Mac. Опции `real` у `resolvePrototypeFile`
  нет (`PrototypeFileOptions`, `src/main/results/prototype-pages.ts:163`–`:168`, есть `paths` и `links`), без неё test не
  увидит вызов `realpath`; Ticket 01 добавляет её по образцу `CardFileOptions.real` (`src/main/cards/protocol.ts:186`,
  `:204`).
- S24-M2: отчёт предлагает прямой вызов `ledgerView`. В `test/contract/ledger-live-run.test.ts` вопрос Run-а уже
  собирается helper-ом `asked` (`:425`) и задаётся через `port.ledgerView` с периодом (`:447`); Ticket 08 делает так же,
  меняя `scope` и `live`.
- S27-M2: `test/unit/canvas-find-transcripts.test.tsx` сейчас `useWorkflow` не подменяет, а его test ищет `pear`
  (`:63`). Подмена должна по умолчанию отвечать без модели, иначе Ticket «Pear ticket» изменит ответ существующего test-а.
- S27-M13: отчёт проверяет только `useRunHistory.getState().view.rev`; Ticket 19 проверяет и экран
  (`run-history-reason`, как test `:339`), по правилу Epic-а для renderer.
- S27-M14, S27-M15: весь `SelectionToolbar` на React Flow рисует только `test/unit/show-family-toolbar.test.tsx`
  (`test/unit/linked-read-only.test.tsx` — только экран read-only, `test/unit/show-family.test.tsx` — секция Family).
  Ticket 07 добавляет туда блок с `LayoutOpsContext.Provider` (`src/renderer/canvas/useLayout.ts:148`), как
  `test/unit/browser-layer.test.tsx:84`.

## Заметки прогонов

- Прогон 24: базовый запуск — все 30 test-файлов зелёные, отказов file watcher (fseventsd) нет. `ledger-view.ts`: его
  прямые импортёры не убили ни одного из 8 mutant-ов; 6 убил `test/contract/usage-service.test.ts` через
  `src/main/usage/service.ts`. Ни один файл не пропущен, ни один запуск не дошёл до 5 минут (самые долгие около 15 s,
  `first-run-checks` и `quit-grace`). Около 60 минут.
- Прогон 25: базовый запуск — все 32 test-файла, которые импортируют файлы, зелёные вместе (734 test-а). Каждый
  mutant — в каждом импортирующем test-файле отдельно; «другой слой» — test-ы, которые не импортируют файл
  (`subagent-steps`, `session-view`, `edit-profile` и другие), и web typecheck один раз (для `Canvas.tsx:567`). Journal
  и Composer `AssistantPanel.tsx` test-ов не имеют (S25-M4–M6).
- Прогон 26: базовый запуск — всё зелёное, кроме `test/contract/results-list.test.ts`: его test-ы file watcher
  (`:309`, `:327`) падают на этом Mac случайно (fseventsd), и на базе тоже; этот файл судили по 21 другому test-у.
  `trash.ts:271` пережил 6 прямых импортёров, но его убил `test/contract/canvas-images.test.ts:319` через
  `src/main/ipc/trash.ts` — посчитан убитым. Самый долгий файл — `terminal-ai-suggest`, 55 s. Около 80 минут.
- Прогон 27: базовый запуск — все 47 test-файлов зелёные; самый долгий запуск 19 s. Косвенные импортёры запускались
  там, где прямых мало (`canvas.test`, `done-shelf.test`, `masking-quote-comments`, `story-view` и другие). Около 2 часов.
- Группировка: один Ticket на модуль и один test-файл. В общих Ticket-ах: S25-M4–M6 (`AssistantPanel.tsx`,
  `test/unit/assistant-panel.test.tsx`), S27-M1–M2 (`CanvasFind.tsx`, `test/unit/canvas-find-transcripts.test.tsx`),
  S27-M3–M5 (`BrowserLayer.tsx`, `test/unit/browser-layer.test.tsx`), S27-M7–M9 (`QuoteCommentParts.tsx`,
  `test/unit/quote-comments-ui.test.tsx`), S27-M14–M15 (`SelectionToolbar.tsx`, `test/unit/show-family-toolbar.test.tsx`).
- Ни один Ticket не меняет существующие test-ы. Ticket 01 меняет код только добавлением опции `real` (по умолчанию
  `realpath`, поведение то же). Ticket 13 добавляет подмену `useWorkflow`, которая по умолчанию отвечает как сейчас.

## Дубликаты и пересечения

Открытые Ticket-ы (`Status: open`, `claimed`, `blocked` в `.scratch/*/issues/`, 108 файлов) на `d2e77091b` искали по
путям и строкам выживших mutant-ов и по их test-файлам. Открытые Ticket-ы Epic-ов `mutation-2026-12-13-r12` и `-r13`
(26, все `open`) не закрывают ни одной находки этого Epic-а и не пишут ни в один его test-файл.

| Находка | Вердикт | Где |
|---|---|---|
| S26-M1 (Ticket 03) | new | открытый `mutation-2026-12-13-r12/01` упоминает `test/unit/limits-usage.test.ts:736` только как образец окон Codex; пишет он в `test/contract/limits-accounts.test.ts`, код — `src/main/agent/limits.ts` и `project-limits.ts` |
| S24-M2 (Ticket 08) | new | открытый `mutation-2026-12-13-r13/07` пишет в `test/contract/usage-service.test.ts` и только запускает `test/contract/ledger-live-run.test.ts` («без изменений») |
| S27-M13 (Ticket 19) | new | открытый `mutation-2026-12-13-r12/11` пишет в `test/unit/flight-recorder-detail.test.tsx`, код — `DetailPanel.tsx`; `flight-recorder-view.test.tsx` и `store.ts` не меняет |
| S27-M11 (Ticket 17) | new; общий test-файл | открытый `mutation-2026-12-13-r9/09` пишет test в `test/unit/line-question.test.tsx`, тот же блок «a question about lines of a Code story» (`:127`). Ticket 17 — во Волне 2, второй, кто приземляется, делает rebase |
| S27-M10 (Ticket 16) | new | `worfy-agent-turn/13` (приёмка владельцем) называет `test/unit/sequence-view.test.tsx` как evidence, файл не меняет |
| S25-M7 (Ticket 04) | new | `worfy-acceptance/10` (приёмка владельцем) называет `test/unit/acceptance-view.test.tsx` как evidence, файл не меняет |
| остальные 21 находка | new | открытых Ticket-ов, которые меняют эти строки или дописывают эти test-файлы, нет |

## Волны

| Ticket | Файлы (Где в коде) | Migration | Волна |
|---|---|---|---|
| 01 | `src/main/results/prototype-pages.ts`, `src/main/cards/protocol.ts`, `test/contract/prototype-scheme.test.ts`, `test/unit/windows-disk.ts` | no | 1 |
| 02 | `src/main/first-run/actions.ts`, `src/main/first-run/checks.ts`, `src/main/harness/status-line.ts`, `test/unit/first-run-windows.test.ts` | no | 1 |
| 03 | `src/main/agent/limits-usage.ts`, `src/shared/vendors/account.ts`, `test/unit/limits-usage.test.ts` | no | 1 |
| 04 | `src/renderer/acceptance/AcceptanceView.tsx`, `src/renderer/platform.ts`, `test/unit/acceptance-view.test.tsx` | no | 1 |
| 05 | `src/renderer/assistant/AssistantPanel.tsx`, `src/renderer/assistant/useAssistant.ts`, `test/unit/assistant-panel.test.tsx` | no | 1 |
| 06 | `src/renderer/session/QuoteCommentParts.tsx`, `test/unit/quote-comments-ui.test.tsx` | no | 1 |
| 07 | `src/renderer/canvas/overlays/SelectionToolbar.tsx`, `src/renderer/canvas/useLayout.ts`, `src/main/layout/store.ts`, `test/unit/show-family-toolbar.test.tsx` | no | 1 |
| 08 | `src/main/usage/ledger-view.ts`, `src/shared/work-track/lanes.ts`, `test/contract/ledger-live-run.test.ts` | no | 1 |
| 09 | `src/renderer/session/agent-status.ts`, `test/unit/agent-status.test.tsx` | no | 1 |
| 10 | `src/renderer/canvas/Canvas.tsx`, `test/unit/canvas.test.tsx` | no | 1 |
| 11 | `src/renderer/settings/AssistantSection.tsx`, `test/unit/settings-assistant.test.tsx` | no | 1 |
| 12 | `src/renderer/project-panel/NeedsYou.tsx`, `test/unit/project-panel-needs-you.test.tsx` | no | 1 |
| 13 | `src/renderer/find/CanvasFind.tsx`, `src/renderer/workflow/useWorkflow.ts`, `test/unit/canvas-find-transcripts.test.tsx` | no | 1 |
| 14 | `src/renderer/canvas/overlays/BrowserLayer.tsx`, `src/renderer/canvas/nodes/browser-frame.ts`, `test/unit/browser-layer.test.tsx` | no | 1 |
| 15 | `src/renderer/shell/sidebar/SessionsSection.tsx`, `src/renderer/session/NewSessionVendor.tsx`, `test/unit/sidebar-section.test.tsx` | no | 1 |
| 16 | `src/renderer/agent-turn/sequence.ts`, `test/unit/sequence-view.test.tsx` | no | 1 |
| 17 | `src/renderer/markdown/Markdown.tsx`, `test/unit/line-question.test.tsx` | no | 2 |
| 18 | `src/renderer/find/search-index.ts`, `test/unit/search-index.test.ts` | no | 1 |
| 19 | `src/renderer/flight-recorder/store.ts`, `test/unit/flight-recorder-view.test.tsx` | no | 1 |

Общих файлов (ни кода, ни test-ов) у Ticket-ов Epic-а нет, поэтому Ticket-ы 01–16, 18 и 19 — во Волне 1. Ticket 17 —
во Волне 2: его test-файл дописывает открытый Ticket `mutation-2026-12-13-r9/09` (раздел «Дубликаты и пересечения»).
`cards/protocol.ts`, `windows-disk.ts`, `checks.ts`, `status-line.ts`, `account.ts`, `platform.ts`, `useAssistant.ts`,
`useLayout.ts`, `layout/store.ts`, `lanes.ts`, `useWorkflow.ts`, `browser-frame.ts` и `NewSessionVendor.tsx` Ticket-ы
только читают. `Blocked by` нет ни у одного
Ticket-а, миграций в проекте нет.
