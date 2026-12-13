# Mutation testing 2026-12-13, одиннадцатый Epic — guard-ы main и экраны renderer, поломку которых test-ы не замечают

Status: ready-for-agent
Базовый коммит: `7aa0b65d9`
Источник: mutation testing Orchestrator-а 2026-12-13, прогоны 15, 17 (частичные), 18 и 19 (src/main и src/renderer); прошлые — Epic-и mutation-2026-12-13 … -r10.

Mutant — копия кода с одной намеренной поломкой (условие перевёрнуто, часть условия удалена, строка убрана). Каждый
mutant ставился отдельно, после него запускались test-ы, которые импортируют этот файл (для renderer — test-ы, которые
его рисуют), потом изменение снималось. Если test-ы остаются зелёными, mutant «выжил»: код можно сломать так, и
никакой test этого не заметит. Эквивалентный mutant — тот, с которым код ведёт себя так же, как без него.

Итог прогонов по их отчётам:

- прогон 15 (guard-ы main, частичный: 2 файла из 12): 7 mutant-ов, 5 убиты, 2 выжили, 0 эквивалентных;
- прогон 17 (экраны renderer, частичный: 2 файла из 12): 11 mutant-ов, 5 убиты, 4 выжили, 2 эквивалентных;
- прогон 18 (10 файлов guard-ов main): 60 mutant-ов, 49 убиты, 11 выжили, 0 эквивалентных;
- прогон 19 (9 файлов renderer и `src/main/vendors/claude/query.ts`): 60 mutant-ов, 33 убиты, 25 выжили,
  2 эквивалентных.

Прогоны 15 и 17 остановили ради обновления приложения. Файлы, до которых они не дошли, — ровно файлы прогонов 18 и 19:
десять «not swept» прогона 15 — это десять файлов прогона 18, десять «not swept» прогона 17 — это десять файлов
прогона 19. Единственное исключение — `src/main/agent/auto-approve/roots.ts`: прогон 15 успел поставить ему один mutant
(убит), а прогон 18 его не повторял, так что этот файл проверен одним mutant-ом.

Номера находок в отчётах совпадают (M1 есть в трёх), поэтому здесь, в карте и в Ticket-ах у них префикс прогона:
S15-M1, S18-M1 … S18-M6, S19-H1, S19-M1 … S19-M5. Находки LOW в отчётах без номеров; ниже они названы S15-L1,
S17-L1 … S17-L4, S18-L1 … S18-L5, S19-L1 … S19-L19 в порядке отчётов.

Каждый Ticket этого Epic-а добавляет test, который убивает выживший mutant. Код меняется, только если новый test
покажет, что код и сейчас неверен. Все 13 находок HIGH и MED стали Ticket-ами (11 Ticket-ов: S18-M1 с S18-M2 и S19-M2
с S19-M3 — в общих). Находки LOW — только таблица: по правилу владельца находки LOW Ticket-ами не становятся.

Прогоны 15 и 17 шли на origin/main `2f3568507`, прогоны 18 и 19 — на `1cd780998`. Все `файл:строка` ниже Orchestrator
перечитал (`sed -n`) на `7aa0b65d9` (origin/main на момент записи). Ни один из файлов кода, о которых здесь речь, с базы
своего прогона не менялся (`git diff --stat 2f3568507 origin/main` и `git diff --stat 1cd780998 origin/main` по ним
пусты). Расхождения с отчётами, найденные при перечитывании, исправлены и перечислены в разделе «Сверка с отчётами».

## Файлы

### Guard-ы main, прогон 15 (частичный): 7 создано, 5 убито, 2 выжили, 0 эквивалентных

| Файл | создано / убито / выжило / эквивалентных |
|---|---|
| `src/main/agent/session/masking.ts` | 6 / 4 / 2 / 0 |
| `src/main/agent/auto-approve/roots.ts` | 1 / 1 / 0 / 0 (остановлен после первого mutant-а) |
| остальные 10 файлов | не дошёл — это файлы прогона 18 |

### Экраны renderer, прогон 17 (частичный): 11 создано, 5 убито, 4 выжили, 2 эквивалентных

| Файл | создано / убито / выжило / эквивалентных |
|---|---|
| `src/renderer/pr-inbox/PrInboxView.tsx` | 6 / 3 / 3 / 0 |
| `src/renderer/product/MindMap.tsx` | 5 / 2 / 1 / 2 |
| остальные 10 файлов | не дошёл — это файлы прогона 19 |

### Guard-ы main, прогон 18: 60 создано, 49 убито, 11 выжили, 0 эквивалентных

| Файл | создано / убито / выжило / эквивалентных |
|---|---|
| `src/main/agent/product-guard.ts` | 6 / 6 / 0 / 0 |
| `src/main/integrations/proxy.ts` | 6 / 2 / 4 / 0 |
| `src/main/integrations/auth/oauth.ts` | 6 / 2 / 4 / 0 |
| `src/main/mcp/browser-server.ts` | 6 / 6 / 0 / 0 |
| `src/main/browser/live.ts` | 6 / 6 / 0 / 0 |
| `src/main/github/pr-review-draft.ts` | 6 / 5 / 1 / 0 |
| `src/main/github/pr-reply-send.ts` | 6 / 6 / 0 / 0 |
| `src/main/update/restart.ts` | 6 / 5 / 1 / 0 |
| `src/main/harness/migrate/apply.ts` | 6 / 5 / 1 / 0 |
| `src/main/settings/store.ts` | 6 / 6 / 0 / 0 |

### Экраны renderer и фабрика query Claude Code, прогон 19: 60 создано, 33 убито, 25 выжили, 2 эквивалентных

| Файл | создано / убито / выжило / эквивалентных |
|---|---|
| `src/renderer/session/SessionView.tsx` | 6 / 5 / 1 / 0 |
| `src/renderer/changes/line-comments.tsx` | 6 / 4 / 2 / 0 |
| `src/renderer/session/McpChip.tsx` | 6 / 2 / 2 / 2 |
| `src/renderer/pr-inbox/DraftThread.tsx` | 6 / 2 / 4 / 0 |
| `src/renderer/shell/FirstRunChecks.tsx` | 6 / 5 / 1 / 0 |
| `src/renderer/projects/ConnectProject.tsx` | 6 / 1 / 5 / 0 |
| `src/renderer/integrations/IntegrationsSection.tsx` | 6 / 4 / 2 / 0 |
| `src/renderer/integrations/AddIntegrationDialog.tsx` | 6 / 2 / 4 / 0 |
| `src/renderer/settings/VendorsSection.tsx` | 6 / 4 / 2 / 0 |
| `src/main/vendors/claude/query.ts` | 6 / 4 / 2 / 0 |

## Выжившие — HIGH

| № | Адрес | Mutant и что теряет человек | Test, который его убивает | Куда |
|---|---|---|---|---|
| S19-H1 | `src/main/vendors/claude/query.ts:510` (`sdkQueryFactory`, с `:423`) | строка `...(request.pushGuard === undefined ? {} : { pushGuard: request.pushGuard })` в вызове `sessionOptions` удалена: Session запуска по расписанию на настоящем Claude Code остаётся без push guard-а, и её `git push` уходит без одобрения владельца. Все 17 test-файлов, импортирующих `query.ts`, зелёные: `test/contract/schedule-claude-push.test.ts:83` идёт через fake agent и зовёт `sessionOptions` сам | `test/unit/agent-query-factory.test.ts`: `hooksOf({ ...request(), pushGuard: () => ({ allow: false, reason: 'push waits' }) })` (`hooksOf` — `:166`), затем hook на `call('Bash', { command: 'git push origin main' })` (`:171`) → `{ decision: 'deny', reason: 'push waits' }`. С mutant-ом hook-а нет (`undefined`) | Ticket 01 |

## Выжившие — MED

Порядок строк — порядок Ticket-ов.

| № | Адрес | Mutant и что теряет человек | Test, который его убивает | Куда |
|---|---|---|---|---|
| S18-M1 | `src/main/integrations/proxy.ts:678` (`hide`, с `:674`) | `[secret, base64(secret)]` → `[secret]`: base64-форма секрета в ответе инструмента больше не скрыта. Сервис, который отдаёт назад полученный credential (заголовок `Authorization: Basic base64(email:token)` Integration-а Atlassian), передаёт закодированный token модели и в transcript | `test/contract/integrations-proxy.test.ts`: инструмент stub-сервиса отвечает текстом `Buffer.from(TOKEN_A).toString('base64')`; через proxy текст содержит `[redacted]` и не содержит эту base64-строку. С mutant-ом строка проходит как есть | Ticket 02 |
| S18-M2 | `src/main/integrations/proxy.ts:669` (`scrubResult`, с `:665`) | `structured === undefined ? {}` → `structured !== null ? {}`: `structuredContent` уходит без чистки. Token, который сервис процитировал в `structuredContent`, доходит до Session как есть; Codex читает именно это поле | там же: инструмент отвечает `{ content: [{ type: 'text', text: 'ok' }], structuredContent: { echo: 'Bearer ' + TOKEN_A } }` → `structuredContent.echo === 'Bearer [redacted]'`. С mutant-ом там TOKEN_A | Ticket 02 |
| S18-M3 | `src/main/integrations/auth/oauth.ts:342` (`saveTokens`, с `:339`) | `keepOnly(store, id, ['client'])` удалено: после нового входа, ответ которого без `refresh_token`, остаётся refresh token прошлого входа. Когда новый access token истекает, proxy обновляет его старым token-ом — это может вернуть прежний аккаунт или кончиться отказом | `test/contract/integrations-oauth.test.ts`: в store Integration-а заранее лежит `refresh` = `rt-old-fake`; `oauth.signIn(id)` против OAuth stub-а, чей ответ на `authorization_code` без `refresh_token` → ключа `<id>:refresh` в `secrets()` нет. С mutant-ом там `rt-old-fake`. Отчёт предлагал звать `providerOf(...).saveTokens` прямо, но `providerOf` (`:303`) не экспортирован | Ticket 03 |
| S15-M1 | `src/main/agent/session/masking.ts:201` (`textOf`, с `:198`) | `if (bytes.includes(0)) return null` → `if (false) return null`: двоичный файл с байтом NUL (PDF, zip, внутри которого ASCII-ключ или e-mail) больше не идёт как есть. Он читается как текст, маскируется и пишется копией в UTF-8 — агент получает испорченный файл | `test/contract/masking-send.test.ts` (оба Vendor-а, `describe.each`, `:256`): `data.bin` = байт `0x00`, за ним `token=${KEY}\n` (``Buffer.concat([Buffer.from([0x00]), Buffer.from(`token=${KEY}\n`)])``), вложение `{ kind: 'file', copied: true, … }`, `session.send('one file', [file])` → `h.sent()[0]` содержит путь `data.bin` и ни одного пути под `h.copiesDir`. С mutant-ом уходит маскированная копия | Ticket 04 |
| S19-M5 | `src/renderer/settings/VendorsSection.tsx:93` (`sameSignIn`, с `:92`) | часть про организацию (`&& (a.organization?.trim() ?? '') === (b.organization?.trim() ?? '')`) удалена: папка аккаунта, вошедшая под тем же e-mail в другой организации, показывает «Signed in», а не «Signed in as another account». Session-ы идут под чужой организацией без предупреждения; main эти два входа не сравнивает | `test/unit/settings-vendor-accounts.test.tsx`: `preload([PERSONAL, WORK, CODEX_FIRST], { 'claude-first': SIGNED_IN_PERSONAL, [WORK.id]: { signedIn: true, signIn: { email: 'dana.rivers@example.com', organization: 'Example Labs' }, plan: 'Claude Pro' } })` → строка WORK с `data-state` `other-account` и текстом «Signed in as another account: dana.rivers@example.com · Example Labs». С mutant-ом `signed-in` | Ticket 05 |
| S19-M1 | `src/renderer/session/SessionView.tsx:271` | `busy = state === 'busy' \|\| state === 'needs_permission'` → `state === 'busy'`: пока Session ждёт ответа о разрешении, Interrupt (`:556`, `disabled={!busy}`) выключен, хотя alert (`:457`–`:458`) говорит «Interrupt refuses the request». Человек не может остановить ход | `test/unit/session-view.test.tsx`: `answers['orchestrator.view'] = () => ({ view: view({ state: 'needs_permission' }) })`, `mountPanel()` → кнопка Interrupt шапки (`session-interrupt`) активна, клик по ней даёт вызов `agent.interrupt`. С mutant-ом кнопка выключена. Выжил во всех 10 test-файлах SessionView | Ticket 06 |
| S19-M2 | `src/renderer/changes/line-comments.tsx:353` (`save`, с `:350`) | `open.text.trim() === '' && open.images.length === 0` → `open.text.trim() === ''`: Save комментария к строке, в котором только картинка, ничего не делает, хотя кнопка Save активна (`src/renderer/changes/LineComment.tsx:119`, `:236`), а в tray есть подпись «Image only» для таких комментариев (`src/renderer/changes/Tray.tsx:66`) | `test/unit/changes-tray.test.tsx`: popover на строке, одна PNG через скрытый file input у `changes-comment-add-image`, `agent.attach` отвечает `{ results: [{ ok: true, attachment: { kind: 'image', name: 'a.png', mediaType: 'image/png', size: 4, data: 'AAAA' } }] }`; Save при пустом тексте → в tray один комментарий, его кнопка «Comment 1 on …» с title «Image only». С mutant-ом popover остаётся, комментария нет | Ticket 07 |
| S19-M3 | `src/renderer/changes/line-comments.tsx:549` | цикл `shown &&= lines.has(number)` удалён: после Refresh комментарий на строках, которых новое чтение не показывает, ошибочно помечен «Line changed». Test для этого уже есть — `test/unit/changes-tray.test.tsx:637` — и краснеет на mutant-е, когда идёт один. В прогоне всего файла он зелёный ложно: test перед ним (`:623`) выбирает Commit scope через `setChangesScope` (`src/renderer/changes/open.ts:65`), выбор переживает test, потому что `beforeEach` (`:138`) его не сбрасывает, и `:637` идёт в Commit scope, где комментарий пропускается | тот же файл: сбросить Changes scope в `beforeEach` (или самым узким равным способом); тогда `:637` без изменений ждёт текст chip-а без «Line changed», а mutant даёт «Line changed» | Ticket 07 |
| S19-M4 | `src/renderer/shell/FirstRunChecks.tsx:617` | `failed + warned + unchecked === 0` → `failed + warned === 0`: сводка пишет «Everything is ready», когда часть проверок не смогла пройти | `test/unit/settings-health.test.tsx`: отчёт `firstRun.checks` из одной строки `ok` и одной `unknown` → `summaryOf(health)` равно `'1 not checked'`. С mutant-ом `'Everything is ready'` | Ticket 08 |
| S18-M4 | `src/main/github/pr-review-draft.ts:196` (`reanchor`, с `:181`) | `file === null \|\| anchor.text.trim() === ''` → `file === null`: после нового head комментарий review на пустой строке переезжает на ближайшую пустую строку без отметки `moved` и уходит на строку, которую человек не выбирал | `test/unit/pr-review-draft-format.test.ts`: `reanchor` черновика с комментарием `{ path: 'a.ts', side: 'RIGHT', line: 3, body: 'x' }` и anchor `{ text: '', by: 'person' }`, `read('a.ts')` = `'x\na\nb\nc\n\nd'` → `anchors[0].moved === true`, `comments[0].line === 3`. С mutant-ом строка 5 без `moved` | Ticket 09 |
| S18-M5 | `src/main/update/restart.ts:363` (`installNow`, с `:355`) | вторая проверка `if (generation !== this.generation) return { outcome: 'cancelled' }` (после сравнения с GitHub) удалена: Cancel, нажатый, пока идёт сравнение «впереди ли сборка», не действует — worfy запускает helper и выходит. Так и для «Restart now», и для взведённого «Restart when idle» | `test/contract/update-restart.test.ts`: `restarts(…, { client: { compare: () => deferred.promise } })`, `restart('now')`, затем `restart('cancel')`, затем `compare` отвечает `{ ok: true, value: { status: 'ahead' } }` → ответ `{ outcome: 'cancelled' }`, `spawned` пуст, `quit` не вызван. С mutant-ом `{ outcome: 'quitting' }` | Ticket 10 |
| S18-M6 | `src/main/harness/migrate/apply.ts:556` | `if (state.merge && existsSync(join(harnessHome, state.to, rel))) continue` удалено: перенос `gate/state` или `worktree-sessions` в Harness home, где уже есть такой файл, падает на шаге `state` — `moveState` (`:679`) бросает «appeared during the move» (`:684`), и весь перенос откатывается. План обещает «files already in the target stay as they are» (`src/main/harness/migrate/plan.ts:514`) | `test/contract/harness-migrate.test.ts`: в Harness home уже `gate/state/a.json` ('old'), в Claude home `gate/state/a.json` и `gate/state/b.json`, для `state:gate-state` выбран remove → outcome `done`, копия a.json в Harness home — 'old', b.json скопирован. С mutant-ом откат с отказом на шаге `state` | Ticket 11 |

## Выжившие — LOW (только таблица)

Правило владельца: находки LOW Ticket-ами не становятся. Номера S15-L*, S17-L*, S18-L*, S19-L* дал этот spec; в
отчётах их нет. Строки LOW Orchestrator перечитал на `7aa0b65d9`; доводы про «другой слой» взяты из отчётов.

| № | Адрес | Что выживший mutant меняет (по отчёту прогона) |
|---|---|---|
| S15-L1 | `src/main/agent/session/masking.ts:306` (`cutMasked`) | `if (open !== -1 && !cut.includes('›', open))` → `if (open !== -1)`: длинный заголовок или summary в истории режется до последнего целого placeholder-а, то есть короче, чем нужно. Только отображение (`src/main/ipc/claude-home.ts:425`, `:492`–`:496`, `src/main/claude-home/search.ts:279`), ничего немаскированного не уходит |
| S17-L1 | `src/renderer/pr-inbox/PrInboxView.tsx:316` | `draft.comments > 0` → `>= 0`: черновик review без комментариев показывает chip «Review draft» с «0 pending comments». Косметика |
| S17-L2 | `src/renderer/pr-inbox/PrInboxView.tsx:980` | `seen.size === 8` → `=== 9`: chip Author предлагает 9 авторов вместо 8. Косметика |
| S17-L3 | `src/renderer/pr-inbox/PrInboxView.tsx:972` | убрано `row.inInbox \|\|`: результат поиска для PR, который есть и в inbox, теряет отметку «N new»; в списке Inbox она остаётся |
| S17-L4 | `src/renderer/product/MindMap.tsx:748` | убрано `states[index - 1]!.status !== 'rejected'`: второй подряд «rejected» в истории Decision тоже оформлен как overturn (класс CSS) |
| S18-L1 | `src/main/integrations/proxy.ts:722` | убрано `if (!entry.enabled) return []`: каждый вызывающий передаёт записи от `readIntegrationsOn`, а `integrationsOn` уже оставляет только включённые (`src/main/integrations/session-set.ts:51`) |
| S18-L2 | `src/main/integrations/proxy.ts:396` | убран кешированный список инструментов при отказе входа: новая Session или выбор инструментов получают «Sign-in needed» вместо последнего списка; Health всё равно показывает needs-sign-in (`:464`) |
| S18-L3 | `src/main/integrations/auth/oauth.ts:325` | убрана проверка `client_id` в `saveClientInformation`: proxy и так не может зарегистрировать нового client-а — `clientInformation` отказывает без хранимого client-а (`:320`) |
| S18-L4 | `src/main/integrations/auth/oauth.ts:616` | убрано `captured.status >= 500 \|\|`: ответ 5xx на refresh хранится для повтора. Повтору нужен неотказанный access token (`:600`), а refresh идёт только после 401, который его отказал |
| S18-L5 | `src/main/integrations/auth/oauth.ts:758` | `!== 200` → `>= 400`: 3xx от endpoint-а отзыва считается отзывом. `revoked` никто не читает: `src/main/ipc/integrations.ts:345` отбрасывает результат `signOut` |
| S19-L1 | `src/renderer/session/McpChip.tsx:223` | `running !== null` → `running === action`: другие кнопки строки выглядят активными, пока идёт одно действие, но `act()` их отказывает (`:401`) |
| S19-L2 | `src/renderer/session/McpChip.tsx:418` | пустой `projectId` доходит до `integrations.signIn`, который отвергает схема main (`z.string().min(1)`, `src/shared/ipc/integrations.ts:34`) |
| S19-L3 | `src/renderer/pr-inbox/DraftThread.tsx:340` | Send остаётся активной после `already-sent`; main снова отвечает `already-sent` и не публикует (`src/main/github/pr-reply-send.ts:352`) |
| S19-L4 | `src/renderer/pr-inbox/DraftThread.tsx:612` | Send all принимает ответ из одних пробелов; диалог подтверждения его показывает, GitHub пустое тело отвергает |
| S19-L5 | `src/renderer/pr-inbox/DraftThread.tsx:549` | просьба к закрытой Session переписать: `agent.send` в main отказывает, с менее понятной причиной |
| S19-L6 | `src/renderer/pr-inbox/DraftThread.tsx:82` | ответ в разговоре, переписанный Session, берёт набранный текст по его месту: текст уходит в тот же разговор PR |
| S19-L7 | `src/renderer/projects/ConnectProject.tsx:265` | устаревший ответ проверки не отбрасывается; `projects.connect.write` проверяет черновик ещё раз (статус `refused`) |
| S19-L8 | `src/renderer/projects/ConnectProject.tsx:280` | ключ gate мульти-репо переименовывается вместе с именем Profile, только когда ключ репозитория равен старому имени (редко) |
| S19-L9 | `src/renderer/projects/ConnectProject.tsx:223` | Esc закрывает диалог во время записи; запись всё равно доходит |
| S19-L10 | `src/renderer/projects/ConnectProject.tsx:224` | закрытие во время черновика оставляет Session черновика работать до конца; она ничего не пишет |
| S19-L11 | `src/renderer/projects/ConnectProject.tsx:318` | строка удалена: `tsc -p tsconfig.web.json` падает |
| S19-L12 | `src/renderer/integrations/IntegrationsSection.tsx:302` | «Also used in» называет и Project-ы, где Integration выключена (информационная строка) |
| S19-L13 | `src/renderer/integrations/IntegrationsSection.tsx:227` | проверка соединения запускается после выключения Integration-а без известных инструментов |
| S19-L14 | `src/renderer/integrations/AddIntegrationDialog.tsx:85` | уже включённая Integration снова предложена «Use in this Project» (повторное включение ничего не меняет) |
| S19-L15 | `src/renderer/integrations/AddIntegrationDialog.tsx:357` | плохое имя переменной отвергает схема main (`src/shared/integrations/types.ts:29`) |
| S19-L16 | `src/renderer/integrations/AddIntegrationDialog.tsx:372` | пустой секрет отвергает схема main (`src/shared/ipc/integrations.ts:172`) |
| S19-L17 | `src/renderer/integrations/AddIntegrationDialog.tsx:415` | инструменты спрашиваются после `needs-sign-in`; ответ main несёт этот статус |
| S19-L18 | `src/renderer/settings/VendorsSection.tsx:349` | строка удалена: `tsc -p tsconfig.web.json` падает |
| S19-L19 | `src/main/vendors/claude/query.ts:462` | allowlist называет worfy-mind-map, когда его server не создан; server-а с таким именем Session не получает |

## Эквивалентные

| Адрес | Почему поведение то же |
|---|---|
| `src/renderer/product/MindMap.tsx:1007` | убрано `if (readOnly !== null) return` в `write`: каждый вызывающий уже проверяет read-only — chip сворачивания через `writeAction(readOnly)` (`:214`), обработчик клавиш (`:263`), перетаскивание `moveNodes` (`:952`), путь reveal (`:1076`), кнопка Prettify выключена при read-only (`:1270`) |
| `src/renderer/product/MindMap.tsx:263` | убрано `\|\| actions.readOnly !== null` в сворачивании с клавиатуры: `actions.fold` идёт через `write`, который при read-only выходит на `:1007`. Разница — только `preventDefault` стрелки. Строки `:263` и `:1007` стерегут один путь: убрать одну из них — ничего видимого не меняется |
| `src/renderer/session/McpChip.tsx:401` | убрано `runningNow.current.has(row.name)`: как только состояние running поставлено, кнопки строки и группы получают пустые обработчики (`:223`, `:280`, `:312`); React рисует изменение состояния от клика до следующего клика, второй вызов не начинается |
| `src/renderer/session/McpChip.tsx:450` | убрано `runningNow.current.size > 0`: тот же довод, что для `:401` |

## Сверка с отчётами

Перечитывание на `7aa0b65d9` (`sed -n`) нашло расхождения; в таблицах выше уже исправленные адреса и test-ы.
Отброшенных находок нет: все 13 HIGH и MED по чтению кода воспроизводятся.

- S19-H1: в отчёте push guard test-а отвечает `{ decision: 'deny', reason }`. Тип guard-а — `ToolUseGuard`
  (`src/main/vendors/claude/options.ts:472`), он отвечает `ProductToolDecision` (`src/main/agent/product-guard.ts:49`):
  отказ — `{ allow: false, reason }`. `{ decision: 'deny', reason }` — это уже ответ `fakePreToolUse` (`query.ts:362`).
- S18-M1, S18-M2: инструменты stub-сервиса `test/fixtures/integrations/service-stub.ts` отвечают по имени фиксированным
  текстом (`toolAnswer`, `:81`); нужных ответов (base64 и `structuredContent`) там нет. Ticket 02 добавляет их в fixture
  новыми инструментами, не меняя ответы существующих.
- S18-M3: `providerOf` (`oauth.ts:303`) не экспортирован, поэтому test идёт через `IntegrationOAuth.signIn`. OAuth stub
  (`test/fixtures/integrations/oauth-stub.ts:154`) всегда отдаёт `refresh_token`; Ticket 03 добавляет fixture-у опцию
  ответа на `authorization_code` без него (по умолчанию поведение то же).
- S15-M1: test, который не ловит mutant, — `it` на `test/contract/masking-send.test.ts:325`, сам UTF-16LE файл строится
  на `:335`–`:336`. С mutant-ом файл «NUL + ASCII» читается как UTF-8 (NUL — допустимый UTF-8), а не как Latin-1, как
  пишет отчёт; Latin-1 — для байтов, которые не UTF-8. Test убивает mutant в обоих случаях.
- S19-M2: проверка Save — `line-comments.tsx:353`, не `:354`.
- S18-M6: `moveState` начинается на `apply.ts:679`, отказ «appeared during the move» — `:684` (в отчёте `:683`).
- S19-L2, S19-L16: схемы `z.string().min(1)` лежат в `src/shared/ipc/integrations.ts` (`:34`, `:172`), не в
  `src/main/ipc/integrations.ts`, как можно прочесть отчёт.
- Эквивалентный `MindMap.tsx:1007`: путь reveal проверяет read-only на `:1076` (в отчёте `:1075`), кнопка Prettify
  выключается на `:1270` (в отчёте `:1269`).

## Заметки прогонов

- Прогон 15: базовый запуск — каждый test-файл, импортирующий 12 файлов, по разу на Mac, все зелёные, отказов file
  watcher (fseventsd) нет; 0–39 s на файл (дольше всех harness-dependency-cleanup и harness-migrate). `masked-session.ts`
  и `harness-migrate-harness.ts` — helper-ы, не test-файлы, не запускались. Выжившие прогнаны против masking-link,
  masking-send, masking-history и masking-input.
- Прогон 17: 47 test-файлов зелёные на базе (unit-test-ы 12 файлов и 14 contract test-ов `query.ts`), 1–9 s на файл.
  `plan-preset.test.ts` подменяет `query.ts` mock-ом и его не проверяет.
- Прогон 18: все test-файлы зелёные на базе; по файлу кода от 1 (`pr-reply-send`) до 15 (`store`) test-файлов. Дольше
  всех harness-dependency-cleanup, 76 s; весь прогон около 75 минут. Пока он шёл, origin/main ушёл на `7aa0b65d9`;
  ни один из 10 файлов не изменился.
- Прогон 19: все test-файлы зелёные на базе, самый долгий около 15 s, весь прогон около 80 минут. `line-comments.tsx`
  и `FirstRunChecks.tsx` не импортирует ни один test: их судили test-ы, которые их рисуют (changes-tray, changes-view,
  changes-line-pick; settings-health, first-run-dialog, first-run-concepts, assistant-offer). Mutant
  `ConnectProject.tsx:183` (все вызовы на этой Machine, не на Linked machine) пережил `connect-project.test.tsx`, но его
  убил `add-project-machine.test.tsx:201`, поэтому он считается убитым; `connect-project.test.tsx` не убил ни одного из
  6 mutant-ов `ConnectProject.tsx`.
- Метод всех прогонов: один test-файл на запуск, самый близкий первым, предел 5 минут; mutant убит на первом красном
  файле, выживший прогнан против всех файлов, которые импортируют (рисуют) модуль. Предела никто не достиг.
- Группировка: один Ticket на модуль и один test-файл. S18-M1 и S18-M2 (`proxy.ts`) проверяются в одном
  `test/contract/integrations-proxy.test.ts`, S19-M2 и S19-M3 (`line-comments.tsx`) — в одном
  `test/unit/changes-tray.test.tsx`, поэтому Ticket-ов 11 на 13 находок.
- S19-M3 особая: test уже есть, Ticket 07 разрешает ровно одну правку существующего test-кода — сброс Changes scope в
  `beforeEach`. Остальные Ticket-ы существующие test-ы не трогают; Ticket-ы 02 и 03 дописывают fixture-ы
  (новые инструменты и новая опция), не меняя то, что fixture-ы отвечают сейчас.

## Дубликаты и пересечения

Открытые Ticket-ы (`Status: open`, `claimed`, `blocked` в `.scratch/*/issues/`) на `7aa0b65d9` и открытые PR
(`gh pr list --state open --json number,headRefName,files --limit 100`, 66 PR) искали по путям выживших mutant-ов и их
test-файлов.

| Находка | Вердикт | Где |
|---|---|---|
| S19-M1 (Ticket 06) | new; общий test-файл | открытый PR #2990 (`mutation-2026-12-13-r6/01`, сообщение агента не пропадает после tool-а) и открытый Ticket `mutation-2026-12-13-r6/03` дописывают test-ы в `test/unit/session-view.test.tsx`, про другие mutant-ы. Все добавляют новые test-ы в один файл: кто приземляется вторым, делает rebase |
| S18-M5 (Ticket 10) | new; общий test-файл | открытый Ticket `mutation-2026-12-13-r7/04` (Restart отказывает, пока Update выключен) дописывает test в `test/contract/update-restart.test.ts`, блок `The service` (`:797`); Ticket 10 пишет в блок `Restart now` (`:151`). Второй, кто приземляется, делает rebase |
| S19-H1 (Ticket 01) | new | `worfy-accounts/08` (open) называет `src/main/vendors/claude/query.ts`, но про запуск в папке аккаунта, не про push guard; его test-файлов Ticket 01 не трогает |
| S18-M1, S18-M2 (Ticket 02) | new | `worfy-accounts/09` (open) называет `src/main/integrations/proxy.ts` (`integrationServerNames`), не `scrubResult`/`hide` |
| S19-M5 (Ticket 05) | new | `worfy-accounts/08` (open) называет `src/renderer/settings/VendorsSection.tsx` (кнопка Add account), не `sameSignIn` |
| S19-M2, S19-M3 (Ticket 07) | new | `worfy-polish/222` (blocked) меняет контекстное меню строки в `src/renderer/changes/line-comments.tsx` (`:631`–`:640`), не `save` и не Refresh; `test/unit/changes-tray.test.tsx` он не называет |
| S18-M3, S15-M1, S19-M4, S18-M4, S18-M6 | new | открытых Ticket-ов и PR, которые меняют эти строки или дописывают эти test-файлы, нет |

## Волны

| Ticket | Файлы (Где в коде) | Migration | Волна |
|---|---|---|---|
| 01 | `src/main/vendors/claude/query.ts`, `src/main/vendors/claude/options.ts`, `test/unit/agent-query-factory.test.ts` | no | 1 |
| 02 | `src/main/integrations/proxy.ts`, `test/contract/integrations-proxy.test.ts`, `test/fixtures/integrations/service-stub.ts` | no | 1 |
| 03 | `src/main/integrations/auth/oauth.ts`, `test/contract/integrations-oauth.test.ts`, `test/fixtures/integrations/oauth-stub.ts` | no | 1 |
| 04 | `src/main/agent/session/masking.ts`, `test/contract/masking-send.test.ts` | no | 1 |
| 05 | `src/renderer/settings/VendorsSection.tsx`, `test/unit/settings-vendor-accounts.test.tsx` | no | 1 |
| 06 | `src/renderer/session/SessionView.tsx`, `test/unit/session-view.test.tsx` | no | 1 |
| 07 | `src/renderer/changes/line-comments.tsx`, `src/renderer/changes/open.ts`, `src/renderer/changes/Tray.tsx`, `test/unit/changes-tray.test.tsx` | no | 1 |
| 08 | `src/renderer/shell/FirstRunChecks.tsx`, `test/unit/settings-health.test.tsx` | no | 1 |
| 09 | `src/main/github/pr-review-draft.ts`, `test/unit/pr-review-draft-format.test.ts` | no | 1 |
| 10 | `src/main/update/restart.ts`, `test/contract/update-restart.test.ts` | no | 1 |
| 11 | `src/main/harness/migrate/apply.ts`, `src/main/harness/migrate/plan.ts`, `test/contract/harness-migrate.test.ts`, `test/contract/harness-migrate-harness.ts` | no | 1 |

Общих файлов (ни кода, ни test-ов) у Ticket-ов нет, поэтому все одиннадцать — во Волне 1. `options.ts`, `open.ts`,
`Tray.tsx`, `plan.ts` и `harness-migrate-harness.ts` Ticket-ы только читают. `Blocked by` нет ни у одного Ticket-а,
миграций в проекте нет. Пересечения с работой вне Epic-а (PR #2990, Ticket-ы `mutation-2026-12-13-r6/03` и `-r7/04`) —
в разделе «Дубликаты и пересечения».
