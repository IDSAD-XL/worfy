# Mutation testing 2026-12-13, тринадцатый Epic — сервисы main и экраны renderer, поломку которых test-ы не замечают

Status: ready-for-agent
Базовый коммит: `cbfce7c84`
Источник: mutation testing Orchestrator-а 2026-12-13, прогоны 21 (src/main) и 22 (src/renderer); прошлые — Epic-и mutation-2026-12-13 … -r12.

Mutant — копия кода с одной намеренной поломкой (условие перевёрнуто, часть условия удалена, строка убрана). Каждый
mutant ставился отдельно, после него запускались test-ы, которые импортируют этот файл (для renderer — test-ы, которые
его рисуют), потом изменение снималось. Если test-ы остаются зелёными, mutant «выжил»: код можно сломать так, и
никакой test этого не заметит. Эквивалентный mutant — тот, с которым код ведёт себя так же, как без него.

Итог прогонов по их отчётам:

- прогон 21 (12 файлов `src/main`): 75 mutant-ов, 54 убиты, 20 выжили, 1 эквивалентный;
- прогон 22 (12 файлов `src/renderer`): 71 mutant, 37 убиты, 30 выжили, 4 эквивалентных.

Номера находок в двух отчётах совпадают (M1 есть в обоих), поэтому здесь, в карте и в Ticket-ах у них префикс
прогона: S21-M1 … S21-M7, S22-M1 … S22-M9. Находки LOW в отчётах без номеров; ниже они названы S21-L1 … S21-L13 и
S22-L1 … S22-L21 в порядке отчётов, эквивалентные — S21-E1 и S22-E1 … S22-E4.

Каждый Ticket этого Epic-а добавляет test, который убивает выживший mutant. Код меняется, только если новый test
покажет, что код и сейчас неверен. Из 16 находок MED (HIGH нет) 15 стали Ticket-ами — 13 Ticket-ов: S22-M1 с S22-M2 и
S21-M4 с S21-M5 — в общих. S21-M2 не стала Ticket-ом: тот же mutant уже ждёт в открытом Ticket-е
`mutation-2026-12-13-r3/11` (раздел «Отброшено и уже в очереди»). Находки LOW — только таблица: по правилу владельца
находки LOW Ticket-ами не становятся.

Оба прогона шли на origin/main `53ea13380`. Все `файл:строка` ниже Orchestrator перечитал (`sed -n`) на `cbfce7c84`
(origin/main на момент записи). Ни один из 24 файлов кода прогонов с `53ea13380` не менялся (`git diff --stat
53ea13380 cbfce7c84` по ним пуст). Расхождения с отчётами, найденные при перечитывании, исправлены и перечислены в
разделе «Сверка с отчётами».

## Файлы

### Сервисы main, прогон 21: 75 создано, 54 убито, 20 выжили, 1 эквивалентный

| Файл | создано / убито / выжило / эквивалентных |
|---|---|
| `src/main/github/pr-review-submit.ts` | 6 / 5 / 1 / 0 |
| `src/main/workflow/stages.ts` | 7 / 4 / 3 / 0 |
| `src/main/github/prs.ts` | 7 / 5 / 2 / 0 |
| `src/main/storage/remove.ts` | 6 / 6 / 0 / 0 |
| `src/main/schedules/scheduler.ts` | 7 / 7 / 0 / 0 |
| `src/main/harness/migrate/plan.ts` | 7 / 5 / 2 / 0 |
| `src/main/usage/service.ts` | 6 / 3 / 3 / 0 |
| `src/main/link/discovery.ts` | 6 / 5 / 0 / 1 |
| `src/main/mcp/mind-map-server.ts` | 6 / 5 / 1 / 0 |
| `src/main/terminal-ai/assist.ts` | 6 / 3 / 3 / 0 |
| `src/main/usage/transcript-index/agents.ts` | 5 / 2 / 3 / 0 |
| `src/main/vendors/claude/session.ts` | 6 / 4 / 2 / 0 |

### Экраны renderer, прогон 22: 71 создано, 37 убито, 30 выжили, 4 эквивалентных

| Файл | создано / убито / выжило / эквивалентных |
|---|---|
| `src/renderer/pr-review/ReviewMode.tsx` | 6 / 1 / 5 / 0 |
| `src/renderer/canvas/nodes/BrowserNode.tsx` | 6 / 2 / 3 / 1 |
| `src/renderer/canvas/nodes/TerminalNode.tsx` | 6 / 2 / 2 / 2 |
| `src/renderer/getting-started/GettingStartedPanel.tsx` | 6 / 3 / 3 / 0 |
| `src/renderer/palette/CommandPalette.tsx` | 6 / 4 / 2 / 0 |
| `src/renderer/focus/FocusMode.tsx` | 6 / 4 / 2 / 0 |
| `src/renderer/autopilot/StartAutopilotModal.tsx` | 5 / 4 / 1 / 0 |
| `src/renderer/epic-overview/EpicOverview.tsx` | 6 / 2 / 4 / 0 |
| `src/renderer/session/transcript-find.ts` | 6 / 3 / 3 / 0 |
| `src/renderer/session/quote-comments.ts` | 6 / 6 / 0 / 0 |
| `src/renderer/session/ProductSessionPanel.tsx` | 6 / 3 / 3 / 0 |
| `src/renderer/claude-home/subagents.ts` | 6 / 3 / 2 / 1 |

## Выжившие — HIGH

Нет ни в одном прогоне.

## Выжившие — MED

Порядок строк — порядок Ticket-ов: сначала повторная публикация и команда, запущенная по ошибке, потом неверные
данные на экране, потом остальное.

| № | Адрес | Mutant и что теряет человек | Test, который его убивает | Куда |
|---|---|---|---|---|
| S21-M1 | `src/main/github/pr-review-submit.ts:435` (`refusedByGithub`, с `:433`) | `\|\| status === '408'` удалено: ответ HTTP 408 на POST review считается отказом GitHub. Черновик возвращается в `draft` без отметки «не подтверждено» (`submittingAt` удаляется, `:252`), и следующий Submit не смотрит сначала на GitHub (`:171`–`:186`), а публикует review второй раз | `test/contract/pr-review-submit.test.ts`: `setup(draftOf([{ comment: comments[0]!, by: 'person' }]), { reviews: { status: 408 } })`, Submit → `outcome: 'failed'`, причина содержит `UNCONFIRMED`, черновик на диске хранит `submittingAt`; второй Submit сразу → `refused` с `NOT_LISTED_YET`, `s.writes()` — один POST. С mutant-ом второй Submit публикует снова | Ticket 01 |
| S21-M6 | `src/main/terminal-ai/assist.ts:517` | `m.subtype === 'success' && m.is_error !== true` → `m.subtype === 'success'`: результат SDK с флагом `is_error` (ошибка API, перегрузка, текст про вход) принимается за команду. Fix или `# request` вставляет «API Error: …» в строку Terminal | `test/contract/terminal-ai-assist.test.ts`: запрос `request`, в query приходит `{ type: 'result', subtype: 'success', is_error: true, result: 'API Error: 529 Overloaded' }` → ответ `{ ok: false, reason: 'failed', … }` без `command`. С mutant-ом `{ ok: true, command: 'API Error: 529 Overloaded', … }` | Ticket 02 |
| S22-M7 | `src/renderer/palette/CommandPalette.tsx:462` (`pick`, с `:460`) | `if (running) return` удалено: второй Enter или клик, пока асинхронная команда ещё идёт, запускает её снова — например, два старта Session | `test/unit/palette-groups.test.tsx`: команда, чей `run` возвращает promise, который не завершается; Enter два раза → `run` вызван один раз | Ticket 03 |
| S22-M1 | `src/renderer/pr-review/ReviewMode.tsx:82` | `readOnly === null && open?.readOnly !== true` → `readOnly === null`: кнопка «View» PR Inbox (только чтение, `src/renderer/pr-inbox/PrInboxView.tsx:561`) открывает Review mode для правки на своей Machine: зовёт `prReview.start` (`:158`) и создаёт черновик review | `test/unit/review-mode.test.tsx`: `openReviewMode({ projectId, repo, number }, 'myself', true)`, затем `<ReviewMode readOnly={null} …/>` → chip «Read only» (`pr-review-read-only`) на экране, `prReview.start` не вызывался | Ticket 04 |
| S22-M2 | `src/renderer/pr-review/ReviewMode.tsx:375` (`threadsOf`) | `!thread.isResolved &&` удалено: счётчик в дереве файлов считает resolved thread-ы открытыми, и у файла, где всё решено, стоит число | там же: у `row()` один thread `isResolved: true` на `src/net/retry.ts`, комментариев черновика нет → у строки дерева этого файла нет `pr-review-tree-count` | Ticket 04 |
| S22-M4 | `src/renderer/canvas/nodes/TerminalNode.tsx:321` (`write`, с `:318`) | `start < written ? chunk.slice(written - start) : chunk` → `chunk`: живой кусок вывода, который перекрывает уже показанный replay, пишется целиком, и человек видит текст shell дважды | `test/unit/terminal-replies.test.tsx`: replay `abc` (end 3), потом `terminal.output` с `data: 'bcd', end: 4` → первая строка экрана `abcd`. С mutant-ом `abcbcd` | Ticket 05 |
| S22-M8 | `src/renderer/epic-overview/EpicOverview.tsx:281` (`WorkSummary`, с `:279`) | `tickets.filter((t) => t.result !== null).length` → `tickets.length`: «Work · Results» в Overview показывает число Ticket-ов, а не число Ticket-ов с результатом | `test/unit/epic-overview-view.test.tsx`: фикстура по умолчанию (3 Ticket-а, раздел Result только у первого) → в `epic-overview-work-summary` значение после «Results» — `1`. С mutant-ом `3` | Ticket 06 |
| S21-M4 | `src/main/usage/service.ts:408` (`journalOf`, с `:404`) | `if (kept !== undefined && kept.size === info.size && kept.mtimeMs === info.mtimeMs) return kept` → `if (kept !== undefined) return kept`: Run, прочитанный однажды, хранится, даже когда его Journal изменился. Новые Wave-ы, конец Run-а и `run-stopped.actual` не доходят до Limits ledger до перезапуска worfy | `test/contract/usage-service.test.ts`: один `service()`; Journal без `run-stopped`, чтение `{ kind: 'run', run: RUN }`; Journal дописан до `run-stopped` с `actual`; второе чтение тем же сервисом → `view.run.actual` равно `ACTUAL`, `view.period.end` — конец Run-а + 1. С mutant-ом — старое чтение | Ticket 07 |
| S21-M5 | `src/main/usage/service.ts:414` | `live` без `newest === summary.run &&`: старый Run, упавший без `run-stopped`, считается живым, пока идёт новый Run того же Epic-а. Его конец — «сейчас», он попадает в период «сегодня», и его transcript-ы читаются до сейчас | там же: два Journal-а Epic-а `shop` — A (старый, без `run-stopped`, последняя строка вчера) и B (новый); `running` → `true`; чтение периода «сегодня» → `readRunTranscripts` не звали для A. С mutant-ом звали | Ticket 07 |
| S21-M7 | `src/main/usage/transcript-index/agents.ts:306` (`versionedTree`, с `:295`) | `before.version === known` → `known !== null`: тот, кто спрашивает с версией на две позади, получает patch против предпоследней версии. Индексы patch-а применяются к его старой копии, и дерево Subagent-ов молча хранит устаревшие строки | `test/contract/subagents-tree-patch.test.ts`: один индекс; `KnownTrees` получает v1; меняется transcript Subagent-а A; второй спрашивающий с v1 получает v2; меняется transcript Subagent-а B; `KnownTrees` с v1 спрашивает снова → его дерево равно дереву, прочитанному с нуля | Ticket 08 |
| S22-M9 | `src/renderer/session/transcript-find.ts:346` | `\|\| (answer.skipped > 0 && earlier < answer.before)` удалено: после «Load earlier» в длинном transcript-е, где ответ пропустил совпадения, новый поиск не уходит. Пропущенные совпадения, ставшие строками, считаются дважды, и шаг по совпадениям попадает не на ту строку | `test/unit/session-find.test.tsx`: первый ответ `{ hits: [{ offset: 500, count: 1 }], skipped: 3 }` при `earlier` 600; потом `earlier` становится 400 → второй запрос `claudeHome.transcriptFind` с `before: 400` и без `from`. С mutant-ом второго запроса нет | Ticket 09 |
| S22-M3 | `src/renderer/canvas/nodes/BrowserNode.tsx:512` | `!life.here &&` удалено: Browser, чья страница живёт в этом окне, получает в теле canvas кадров (`:587`), и его OpenBar (`:589`) не показывается | `test/unit/browser-node-life.test.tsx`: life `{ live: true, here: true }`, profile выбран → `queryByTestId('browser-frames')` — null. С mutant-ом кадры на месте | Ticket 10 |
| S21-M3 | `src/main/harness/migrate/plan.ts:507` | `const taken = !state.merge && existsSync(...)` → `const taken = existsSync(...)`: когда `<harnessHome>/gate/state` или `worktree-sessions` уже есть (вероятно, если plugin уже запускал gate), форма переноса предлагает для Gate markers и worktree locks только Keep («already there») вместо объединения, и они остаются в `~/.claude` | `test/contract/harness-migrate.test.ts`: до `plan()` создать `<harnessHome>/gate/state/` и `<harnessHome>/worktree-sessions/` → строки `state:gate-state` и `state:worktree-sessions` с `choices` `['remove', 'keep']` и note «files already in the target stay as they are». С mutant-ом `['keep']` и «… is already there» | Ticket 11 |
| S22-M5 | `src/renderer/getting-started/GettingStartedPanel.tsx:535` | `&& !showSteps` удалено: «Show steps» на экране Done ничего не делает | `test/unit/getting-started-panel.test.tsx`: snapshot со всеми 6 шагами → клик «Show steps» → список «Steps» с 6 `getting-started-step`. С mutant-ом экран Done остаётся | Ticket 12 |
| S22-M6 | `src/renderer/palette/CommandPalette.tsx:300` (`useTranscriptSearch`, с `:297`) | `wanted.length >= TRANSCRIPT_SEARCH.minQuery` → `>`: запрос из 3 символов (main принимает 3, `src/shared/ipc/claude-home.ts:325`) никогда не ищет в transcript-ах | `test/unit/palette-transcripts.test.tsx`: набрать `jwt`, подождать задержку → один вызов `claudeHome.search` с `query: 'jwt'`, до ответа note «Searching…». С mutant-ом вызова нет | Ticket 13 |

## Отброшено и уже в очереди

| № | Адрес | Почему не Ticket этого Epic-а |
|---|---|---|
| S21-M2 | `src/main/workflow/stages.ts:95` (`inWork`) | Тот же mutant («`inWork` без `'blocked'`») — находка M11 Epic-а `mutation-2026-12-13-r3`; её test ждёт в открытом Ticket-е `mutation-2026-12-13-r3/11` (`Status: open` на `cbfce7c84`, тот же `test/contract/workflow-stages.test.ts`). Второй Ticket на тот же mutant дал бы два test-а одного поведения. Находка S21-L1 (`stages.ts:234`) — там же находка M10 |

Находок, уже закрытых на `cbfce7c84`, нет: файлы кода с базы прогонов не менялись, а убивающих test-ов в test-файлах
нет (каждый mutant выжил во всех test-файлах, которые импортируют модуль).

## Выжившие — LOW (только таблица)

Правило владельца: находки LOW Ticket-ами не становятся. Номера S21-L* и S22-L* дал этот spec; в отчётах их нет.
Строки LOW Orchestrator перечитал на `cbfce7c84`; доводы про «другой слой» взяты из отчётов.

| № | Адрес | Что выживший mutant меняет (по отчёту прогона) |
|---|---|---|
| S21-L1 | `src/main/workflow/stages.ts:234` | `open = pull` (влитый PR считается открытым): разница только со стадией check после merge. Тот же mutant — находка M10 открытого Ticket-а `mutation-2026-12-13-r3/11` |
| S21-L2 | `src/main/workflow/stages.ts:164` | `>` → `>=`: лишняя строка «0 more worktree branches could not be read» |
| S21-L3 | `src/main/github/prs.ts:251` | `check/` без имени считается mark-ом: такой context никто не пишет |
| S21-L4 | `src/main/github/prs.ts:543` | PR поиска не фильтруются по ветке: `gh --head` и так совпадает точно, а `pullOfTicket` фильтрует по ветке |
| S21-L5 | `src/main/harness/migrate/plan.ts:380` | личное правило может считаться «carried»: только если в правилах plugin-а появится заголовок «Standing authorization» (сейчас его нет) |
| S21-L6 | `src/main/usage/service.ts:323` | Run-ы, кончившиеся до периода, не отбрасываются: `ledgerView` отбирает ответы по периоду; стоит лишнего чтения |
| S21-L7 | `src/main/mcp/mind-map-server.ts:460` | вызовы инструментов Subagent-а получают отметку: неверна только связь узла с сообщением чата |
| S21-L8 | `src/main/terminal-ai/assist.ts:348` | автоматический запрос не отказывается, пока ждёт ручной: ручной его прерывает; один лишний запасной процесс |
| S21-L9 | `src/main/terminal-ai/assist.ts:446` | пустой ответ — `ok: true`: редко; `# request` получает пустую строку вместо «Claude had no command for that» |
| S21-L10 | `src/main/usage/transcript-index/agents.ts:239` | нет предела 200 workflow run-ов: читается больше (предел производительности) |
| S21-L11 | `src/main/usage/transcript-index/agents.ts:470` | нет предела 64 KB на meta: большой meta-файл читается целиком (предел производительности) |
| S21-L12 | `src/main/vendors/claude/session.ts:152` | неизвестный выбор → allow: PermissionGate отказывает в выборе, которого не предлагали (`test/unit/claude-permission-options.test.ts`) |
| S21-L13 | `src/main/vendors/claude/session.ts:334` | «always» без `alwaysOffered`: та же проверка PermissionGate предложенных вариантов |
| S22-L1 | `src/renderer/pr-review/ReviewMode.tsx:203` | из `canChange` убрано `draft.state === 'draft'`: main отказывает в правке не-черновика (`src/main/github/pr-review-draft.ts:77`) |
| S22-L2 | `src/renderer/pr-review/ReviewMode.tsx:260` | `finish()` не смотрит `finishWhy`, ⌘⇧↩ открывает Finish, пока агент пишет или после Submit: main отказывает (`src/main/github/pr-review-submit.ts:379`, `:404`) |
| S22-L3 | `src/renderer/pr-review/ReviewMode.tsx:336` | `j` за последним файлом: обработчик бросает на `files[next]!`, выбор остаётся на месте |
| S22-L4 | `src/renderer/canvas/nodes/BrowserNode.tsx:124`, `:137` | убран guard read-only в `onKeyDown`: достижимо только без profile; Enter на пустом черновике только помечает строку неверной |
| S22-L5 | `src/renderer/canvas/nodes/BrowserNode.tsx:215` | убрано `readOnly === null`: `sendLayoutOp` отказывает на экране только для чтения (`src/renderer/canvas/useLayout.ts:104`–`:105`), main тоже |
| S22-L6 | `src/renderer/canvas/nodes/TerminalNode.tsx:348` | убран фильтр `nodeId` у `terminal.started`: вышедший Terminal перерисовывается, когда стартует другой Terminal Project-а; open идёт с `restart: false`, shell не перезапускается |
| S22-L7 | `src/renderer/getting-started/GettingStartedPanel.tsx:547` | убрано `!snapshot.reworkSeen`: шаг 5 показывает текст примера без rework после круга rework |
| S22-L8 | `src/renderer/getting-started/GettingStartedPanel.tsx:242` | toast подсказки на каждый вызов, а не только когда main говорит `first`: повторяется при каждом запуске; e2e `getting-started-hints` это ловит |
| S22-L9 | `src/renderer/focus/FocusMode.tsx:503` | порог перетаскивания → 0: дрожание на заголовке начинает drag, drop на свою же плитку ничего не делает |
| S22-L10 | `src/renderer/focus/FocusMode.tsx:517` | swap и split перепутаны: ловит e2e `test/e2e/focus.spec.ts:186`–`:196`, unit test-ы не ловят |
| S22-L11 | `src/renderer/autopilot/StartAutopilotModal.tsx:361` | убрано `empty`: ⌘↩ без отмеченных шлёт пустую очередь; main отказывает (`queueRefusal`, схема `min(1)`) |
| S22-L12 | `src/renderer/epic-overview/EpicOverview.tsx:66` | `titleOf` срезает любой ведущий номер, а не только свой: косметика в tooltip и заголовке |
| S22-L13 | `src/renderer/epic-overview/EpicOverview.tsx:474` | убрана проверка Epic-а: изменение другого Epic-а перечитывает этот, с тем же содержимым |
| S22-L14 | `src/renderer/epic-overview/EpicOverview.tsx:531` | убрана проверка `openLayers`: слои kit-а помечают Esc обработанным, фокус внутри слоя уже исключён |
| S22-L15 | `src/renderer/session/transcript-find.ts:195` | `<` → `<=`: совпадение ровно на новом байте `earlier` считается дважды — счёт на один больше в редком граничном состоянии |
| S22-L16 | `src/renderer/session/transcript-find.ts:203` | `lineOf` `<` → `<=`: грузит один лишний кусок истории, выбирается то же совпадение |
| S22-L17 | `src/renderer/session/ProductSessionPanel.tsx:129` | убрано `callAt >= 0`: тема chip-а держится, пока самое новое событие вызова Session ещё не пришло |
| S22-L18 | `src/renderer/session/ProductSessionPanel.tsx:200` | убрана проверка `projectId` при выборе на Mind map: в окне смонтирован один Project |
| S22-L19 | `src/renderer/session/ProductSessionPanel.tsx:269` | убран guard устаревшего ответа `product.share`: ответ не по порядку показывает старую долю до следующего изменения |
| S22-L20 | `src/renderer/claude-home/subagents.ts:125` | `anyRunning` без рекурсии: работающий потомок под работающим родителем пойман на верхнем уровне |
| S22-L21 | `src/renderer/claude-home/subagents.ts:394` | `< 60` → `<= 60`: «60s» показывается одну секунду |

## Эквивалентные

| № | Адрес | Почему поведение то же |
|---|---|---|
| S21-E1 | `src/main/link/discovery.ts:250` | своя Machine не пропускается в `list()`: `up()` (`:353`) никогда не хранит свой id Machine, а он не меняется, пока worfy работает |
| S22-E1 | `src/renderer/canvas/nodes/BrowserNode.tsx:456` | `next && readOnly === null` → `next`: `ChooseProfile` монтируется только когда `useReadOnly()` — null (`:582`) |
| S22-E2 | `src/renderer/canvas/nodes/TerminalNode.tsx:319` | `<=` → `<`: при `end === written` срез пуст, пишется `''` |
| S22-E3 | `src/renderer/canvas/nodes/TerminalNode.tsx:210` | убрано `\|\| running`: кнопка Fix `disabled={fix.running}`, других вызывающих у `run` нет |
| S22-E4 | `src/renderer/claude-home/subagents.ts:515` | `foldLabel` без `\|\| interrupted === 0`: единственный вызывающий (`src/renderer/canvas/sources/subagents.ts:168`, внутри `if (done.length > 0)` на `:166`) зовёт его только с непустой папкой |

## Сверка с отчётами

Перечитывание на `cbfce7c84` (`sed -n`) нашло расхождения; в таблицах выше уже исправленные адреса и test-ы.
Ни одна находка MED не отброшена как невоспроизводимая: все 16 по чтению кода воспроизводятся. S21-M2 снята как
дубликат открытого Ticket-а (раздел «Отброшено и уже в очереди»).

- S22-M6: канал поиска в transcript-ах из палитры — `claudeHome.search` (`test/unit/palette-transcripts.test.tsx:84`),
  не `claudeHome.transcriptSearch`, как в отчёте.
- S21-M5: `newest` — самый новый Run Project-а (`summaries[0]?.run`, `src/main/usage/service.ts:314`, `:322`), а не
  самый новый Run Epic-а, как можно прочесть отчёт. В test-е оба Run-а одного Epic-а (`shop`, helper `journal`),
  так что разницы нет.
- S22-M4: helper `terminal()` test-файла (`test/unit/terminal-replies.test.tsx:183`) держит `sink.output` (`:203`) у
  себя и не возвращает его; `pty.print` нумерует куски сам и перекрывающий кусок не даёт. Ticket 05 разрешает helper-у
  вернуть ещё и `sink` (новое поле; существующие test-ы не меняются).
- S22-M5: `test/e2e/getting-started-done.spec.ts:133` нажимает «Show steps»; e2e в прогоне не участвовали, unit
  test-ы mutant не ловят. Ticket 12 закрывает пробел unit test-ом.
- S22-E4: вызов `foldLabel` — `src/renderer/canvas/sources/subagents.ts:168`; `:166` из отчёта — проверка
  `done.length > 0` вокруг него.
- S22-L5: `sendLayoutOp` читает read-only на `src/renderer/canvas/useLayout.ts:104`, отказывает на `:105` (в отчёте
  только `:104`).
- S22-L20: `anyRunning` на `:125` рекурсивен; «не рекурсивен» — это сам mutant, не нынешний код.

## Заметки прогонов

- Прогон 21: базовый запуск — каждый test-файл зелёный, отказов file watcher (fseventsd) на этом Mac нет. Файлы не
  пропускались. Не запускались test-ы, которые импортируют только типы и helper-ы (`main-thread-budget`,
  `harness-script-wiring` и большинство из 30 импортёров `session.ts`); каждый mutant `session.ts` прогнан против
  test-ов permission, auto-approve и вопросов. Предела 5 минут не достиг ни один запуск; часть mutant-ов упала на
  timeout-ах test-ов 15 s и 45 s. Около 70 минут.
- Прогон 21, убиты test-ом, который не импортирует файл: `plan.ts:235` (`inside` без `..`) — через `apply.ts`
  test-ом `test/contract/harness-migrate-boundaries.test.ts`; `remove.ts:441` (асинхронная проверка mount) — только
  `test/unit/auto-approve-run.test.ts`, а `test/unit/remove-tree-mounted.test.ts` его пропускает.
- Прогон 22: базовый запуск — все 60 test-файлов, которые импортируют файлы, зелёные (1522 прошли, 19 пропущены).
  Каждый mutant прогнан по test-файлам по одному до первого красного; все запуски короче 10 s, самый долгий —
  `subagents-tree-patch`, 8 s. После каждого mutant-а `git checkout -- src`, `git status` чист. Около 75 минут.
- Группировка: один Ticket на модуль и один test-файл. S22-M1 и S22-M2 (`ReviewMode.tsx`) проверяются в одном
  `test/unit/review-mode.test.tsx`, S21-M4 и S21-M5 (`usage/service.ts`) — в одном
  `test/contract/usage-service.test.ts`. S22-M6 и S22-M7 — один модуль `CommandPalette.tsx`, но разные test-файлы
  (`palette-transcripts` — поиск в transcript-ах, `palette-groups` — `PaletteBody` с простыми командами и Enter),
  поэтому два Ticket-а в разных Волнах.
- Ни один Ticket не меняет существующие test-ы. Ticket 05 добавляет поле в возврат helper-а `terminal()`; Ticket 04
  открывает Review mode в test-е напрямую, без `mountReview`, потому что `mountReview` (`test/unit/review-mode.test.tsx:191`)
  всегда передаёт `readOnly` строкой, когда `open.readOnly` — true.

## Дубликаты и пересечения

Открытые Ticket-ы (`Status: open`, `claimed`, `blocked` в `.scratch/*/issues/`, 143 файла) на `cbfce7c84` и открытые
PR (`gh pr list --state open --json number,headRefName,files --limit 100`, 21 PR) искали по путям выживших mutant-ов
и их test-файлов.

| Находка | Вердикт | Где |
|---|---|---|
| S21-M2 | duplicate | открытый Ticket `mutation-2026-12-13-r3/11`, находка M11: тот же mutant `stages.ts:95` и тот же test-файл. Ticket-а здесь нет |
| S21-M3 (Ticket 11) | new; общий test-файл | открытый Ticket `mutation-2026-12-13-r11/11` и его открытый PR #3038 дописывают test в `test/contract/harness-migrate.test.ts`, блок «the move» (`:318`); Ticket 11 пишет в блок «the plan of the form» (`:115`). Второй, кто приземляется, делает rebase |
| S21-M6 (Ticket 02) | new | `worfy-accounts/09` (open) и `worfy-terminal-ssh/06` (open) называют `src/main/terminal-ai/assist.ts`, но про окружение процесса и SSH (`:375`), не про разбор результата; `test/contract/terminal-ai-assist.test.ts` они не называют |
| S22-M4 (Ticket 05) | new | `worfy-terminal-ssh/05` (open) меняет баннер в `src/renderer/canvas/nodes/TerminalNode.tsx`, не `write`; `test/unit/terminal-replies.test.tsx` не называет |
| S22-M3 (Ticket 10) | new | `worfy-polish/222` (blocked) называет `src/renderer/canvas/nodes/BrowserNode.tsx` ради меню, не тела Browser-а |
| S21-M1 (Ticket 01) | new | `worfy-pr-review/13` (приёмка владельцем) упоминает `pr-review-submit` как ручную проверку, test-ов не пишет |
| S21-M4, S21-M5 (Ticket 07) | new | `worfy-limits-ledger/14` (приёмка владельцем) ссылается на `test/contract/usage-service.test.ts:738` как на evidence, файл не меняет |
| S22-M7, S22-M1, S22-M2, S22-M8, S21-M7, S22-M9, S22-M5, S22-M6 | new | открытых Ticket-ов и PR, которые меняют эти строки или дописывают эти test-файлы, нет |

## Волны

| Ticket | Файлы (Где в коде) | Migration | Волна |
|---|---|---|---|
| 01 | `src/main/github/pr-review-submit.ts`, `test/contract/pr-review-submit.test.ts`, `test/fixtures/gh/gh-stub.mjs` | no | 1 |
| 02 | `src/main/terminal-ai/assist.ts`, `test/contract/terminal-ai-assist.test.ts` | no | 1 |
| 03 | `src/renderer/palette/CommandPalette.tsx`, `test/unit/palette-groups.test.tsx` | no | 1 |
| 04 | `src/renderer/pr-review/ReviewMode.tsx`, `src/renderer/pr-review/review-store.ts`, `src/renderer/pr-inbox/PrInboxView.tsx`, `test/unit/review-mode.test.tsx` | no | 1 |
| 05 | `src/renderer/canvas/nodes/TerminalNode.tsx`, `test/unit/terminal-replies.test.tsx` | no | 1 |
| 06 | `src/renderer/epic-overview/EpicOverview.tsx`, `test/unit/epic-overview-view.test.tsx` | no | 1 |
| 07 | `src/main/usage/service.ts`, `test/contract/usage-service.test.ts` | no | 1 |
| 08 | `src/main/usage/transcript-index/agents.ts`, `test/contract/subagents-tree-patch.test.ts` | no | 1 |
| 09 | `src/renderer/session/transcript-find.ts`, `test/unit/session-find.test.tsx` | no | 1 |
| 10 | `src/renderer/canvas/nodes/BrowserNode.tsx`, `test/unit/browser-node-life.test.tsx` | no | 1 |
| 11 | `src/main/harness/migrate/plan.ts`, `test/contract/harness-migrate.test.ts`, `test/contract/harness-migrate-harness.ts` | no | 1 |
| 12 | `src/renderer/getting-started/GettingStartedPanel.tsx`, `src/renderer/getting-started/DoneScreen.tsx`, `test/unit/getting-started-panel.test.tsx` | no | 1 |
| 13 | `src/renderer/palette/CommandPalette.tsx`, `src/shared/ipc/claude-home.ts`, `test/unit/palette-transcripts.test.tsx` | no | 2 |

Ticket-ы 03 и 13 делят `src/renderer/palette/CommandPalette.tsx` (оба его только читают, но правило Волн общее),
поэтому 13 — во Волне 2. Других общих файлов у Ticket-ов нет. `gh-stub.mjs`, `review-store.ts`, `PrInboxView.tsx`,
`harness-migrate-harness.ts`, `DoneScreen.tsx` и `claude-home.ts` Ticket-ы только читают. `Blocked by` нет ни у одного Ticket-а,
миграций в проекте нет. Пересечение с работой вне Epic-а (Ticket `mutation-2026-12-13-r11/11`, PR #3038) — в разделе
«Дубликаты и пересечения».
