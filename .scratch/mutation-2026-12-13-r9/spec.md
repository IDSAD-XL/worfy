# Mutation testing 2026-12-13, девятый Epic — test-ы renderer-а, которые не замечают поломку кода

Status: ready-for-agent
Базовый коммит: `a0102fac3`
Источник: mutation testing Orchestrator-а 2026-12-13, прогон 14 (12 файлов src/renderer, 61 mutant); прошлые — Epic-и mutation-2026-12-13 … -r8.

Mutant — копия кода с одной намеренной поломкой (условие перевёрнуто, часть условия удалена, граница сдвинута).
Каждый mutant ставился отдельно, после него запускались test-ы, которые импортируют этот файл, потом изменение
снималось. Если test-ы остаются зелёными, mutant «выжил»: код можно сломать так, и никакой test этого не заметит.
Эквивалентный mutant — тот, с которым код ведёт себя так же, как без него.

Итог прогона по его отчёту: 61 mutant, 39 убиты, 20 выжили, 2 эквивалентных. Находок HIGH нет. Находки выживших
названы M1–M11 (MED); девять LOW в отчёте без номеров, ниже они названы L1–L9.

Каждый Ticket этого Epic-а добавляет test, который убивает выживший mutant. Код меняется, только если новый test
покажет, что код и сейчас неверен. Все одиннадцать находок MED стали Ticket-ами. Находки LOW — только таблица: по
правилу владельца находки LOW Ticket-ами не становятся.

Test-ы renderer-а убивают mutant через то, что человек видит или нажимает: роли и текст Testing Library, а не
внутреннее состояние компонента. Исключение — Ticket 03: `mind-map-layout.ts` — чистая функция без компонента; её
результат (список Node-ов, которые рисует Mind map) и есть то, что видит человек.

Прогон шёл на origin/main `d65af22ef`. Все `файл:строка` ниже Orchestrator перечитал (`sed -n`) на `a0102fac3`
(origin/main на момент записи). Ни один из двенадцати файлов прогона с `d65af22ef` не менялся (`git log
d65af22ef..origin/main` по этим файлам пуст), поэтому строки отчёта совпали все. M1–M11 по чтению подтвердились;
отброшенных находок нет.

## Файлы

### Процесс renderer (прогон 14): 61 создано, 39 убито, 20 выжили, 2 эквивалентных

| Файл | создано / убито / выжило / эквивалентных |
|---|---|
| `src/renderer/product/mind-map-layout.ts` | 5 / 4 / 1 / 0 |
| `src/renderer/pr-inbox/usePrInbox.ts` | 5 / 3 / 2 / 0 |
| `src/renderer/session/Transcript.tsx` | 6 / 5 / 1 / 0 |
| `src/renderer/session/QuoteComments.tsx` | 5 / 4 / 1 / 0 |
| `src/renderer/session/MessageInput.tsx` | 6 / 4 / 2 / 0 |
| `src/renderer/changes/DiffPane.tsx` | 5 / 3 / 2 / 0 |
| `src/renderer/shell/sidebar/ProjectsSection.tsx` | 4 / 1 / 3 / 0 |
| `src/renderer/agent-turn/SequenceView.tsx` | 5 / 3 / 1 / 1 |
| `src/renderer/canvas/actions/AutopilotAction.tsx` | 5 / 2 / 2 / 1 |
| `src/renderer/shell/ProjectSettings.tsx` | 5 / 5 / 0 / 0 |
| `src/renderer/canvas/nodes/SessionNode.tsx` | 5 / 3 / 2 / 0 |
| `src/renderer/stories/StoryView.tsx` | 5 / 2 / 3 / 0 |

## Выжившие — HIGH

Нет.

## Выжившие — MED

Порядок строк — порядок Ticket-ов: первыми идут две находки, которые человек заметит сильнее всего (M5: «Remove from
list» удаляет Project не на той Machine; M10: вид Code story падает).

| № | Адрес | Mutant и что теряет человек | Test, который его убивает | Куда |
|---|---|---|---|---|
| M5 | `src/renderer/shell/sidebar/ProjectsSection.tsx:599` (`remove`, с `:597`) | `invokeOn(machine, 'projects.remove', …)` → `invokeOn(null, …)`: «Remove from list» на строке Project-а Linked machine уходит на эту Machine. Project на той Machine остаётся, а свой Project этой Machine с тем же путём удаляется (id — hash пути, `src/main/projects/store.ts:90`) | `test/unit/use-projects.test.tsx`: строка Project-а Zeta (Full access) → «Remove from list» → вызов `linked.invoke` с `{ machine: Z, channel: 'projects.remove' }`, своего `projects.remove` нет | Ticket 01 |
| M7 | `src/renderer/shell/sidebar/ProjectsSection.tsx:569` (`addProject`, с `:564`) | `(link?.linked.length ?? 0) > 0` → `> 1`: с ровно одной Linked machine «Add project» пропускает шаг выбора Machine и открывает picker этой Machine; добавить Project на Linked machine нельзя. Все test-ы сейчас берут 0 или 3 Machine | там же: одна Linked machine, «Add project» → открыт шаг Machine (`add-project-machine`) | Ticket 01 |
| M10 | `src/renderer/stories/StoryView.tsx:600` (`go`, с `:599`) | `next >= screens.length` → `next > screens.length`: → на последнем экране (или клик по правой половине) ставит номер экрана за конец; `screens[index]!` (`:622`, `:672`) — `undefined`, и вид Code story падает | `test/unit/story-view.test.tsx`: последний экран, → и клик по правой половине → вид на месте, последний сегмент `current`, «5 of 5» | Ticket 02 |
| M1 | `src/renderer/product/mind-map-layout.ts:130` (`buildMindMapGraph`, проход «Hide rejected» с `:108`) | `if (hide) hidden.add(each)` → `if (hide && each === id) hidden.add(each)`: при «Hide rejected», если в `mind-map.json` ребёнок стоит раньше родителя, отклонённая Decision и часть её ветки остаются на Mind map | `test/unit/mind-map-layout.test.ts`: узлы в порядке «внук, ребёнок, отклонённая Decision» → `nodes` равно `[ROOT_ID, 'ticket:01']` | Ticket 03 |
| M2 | `src/renderer/pr-inbox/usePrInbox.ts:53` (`newest`, с `:52`) | убрано `\|\| (applied.get(projectId) ?? 0) > request`: старый ответ `prInbox.get`, пришедший после нового, заменяет его; Pull requests показывают устаревший snapshot до следующего чтения | `test/unit/pr-inbox-view.test.tsx`: первый `prInbox.get` придержан, чтение при открытии вида отвечает snapshot B, потом первый отвечает A → в списке строки B | Ticket 04 |
| M3 | `src/renderer/session/QuoteComments.tsx:342` (`save`, с `:334`) | `open.reading > 0` → `> 1` (удаление проверки тоже выживает): Save комментария к цитате, пока его единственная картинка ещё читается, сохраняет комментарий без картинки; картинка теряется молча (`:418` обновляет только открытый popover) | `test/unit/quote-comments-ui.test.tsx`: картинка с придержанным `agent.attach`, текст «x», Save → popover открыт, «Wait for the images to be read.», черновика нет | Ticket 05 |
| M4 | `src/renderer/session/MessageInput.tsx:457` (`send`, с `:437`) | `if (failure === null) masking.reset()` → `masking.reset()`: после неудачной отправки текст возвращается, а выбор Masking для этого сообщения (уровень shield, «Send as is») стирается; повтор идёт по Masking Project-а | `test/unit/masking-input-field.test.tsx`: «Send as is» у placeholder-а, первая отправка `'failed'`, Enter ещё раз → у второй отправки `masking` равно `{ reveal: ['‹API_KEY_1›'] }` | Ticket 06 |
| M8 | `src/renderer/canvas/nodes/SessionNode.tsx:717` (кнопка Close, с `:713`) | `disabled: busy` → `disabled: false`: Close нажимается во время хода; `sessions.close` в main закрывает Session без условий (`src/main/ipc/sessions.ts:21`), ход обрывается | `test/unit/session-node-drop.test.tsx`: Session в состоянии `busy` → Close неактивна с подсказкой «Interrupt the turn before closing the Session», клик не шлёт `sessions.close` | Ticket 07 |
| M9 | `src/renderer/canvas/nodes/SessionNode.tsx:670` (`attachDropped`, с `:664`) | убран ранний выход `if (read.sources.length > 0 && sessionId === null) return`: файл брошен на Node, Session не стартовала — `setProblem(refused)` (`:674`) стирает ошибку старта (`ensure`, `:613`); файл пропадает без сообщения | там же: `sessions.start` отвечает `{ ok: false, error: 'cannot start' }`, брошен один файл → в Node текст «cannot start» | Ticket 07 |
| M6 | `src/renderer/shell/sidebar/ProjectsSection.tsx:591` (`openNeedYou`, с `:588`) | `return fail(failure)` → `fail(failure)`: Project не открылся, а «N need you» всё равно переключает на Session view и шлёт `orchestrator.open` (`src/renderer/session/navigation.ts:290`), который стартует Orchestrator; его отказ может заменить текст ошибки | `test/unit/sidebar-all-projects.test.tsx`: `projects.select` отказывает, клик по «N need you» → текст отказа виден, `orchestrator.open` нет, вид остался Canvas | Ticket 08 |
| M11 | `src/renderer/stories/StoryView.tsx:293` (`stray`; `whole` — на `:290`) | убрано `answer.about.to < whole.from \|\|`: сохранённый ответ о строках выше первой строки фрагмента (код сдвинулся) не стоит ни у строки, ни в списке ответов о прежнем тексте — пропадает | `test/unit/line-question.test.tsx`: ответ о строках 5–6 при фрагменте с 10-й строки → он в `story-code-answers` с `data-earlier="true"` | Ticket 09 |

## Выжившие — LOW (только таблица)

Правило владельца: находки LOW Ticket-ами не становятся. Номера L1–L9 дал этот spec; в отчёте прогона их нет.

| № | Адрес | Что выживший mutant меняет (по отчёту прогона) |
|---|---|---|
| L1 | `src/renderer/pr-inbox/usePrInbox.ts:64` | убрана проверка `=== request`: раннее чтение при открытии снимает «Reading pull requests…», пока позднее ещё идёт. Неверна только строка состояния; данные приходят |
| L2 | `src/renderer/session/Transcript.tsx:726` | убрано `item.streaming \|\|`: сообщение, которое ещё приходит, можно цитировать. Текст только растёт, якорь тот же |
| L3 | `src/renderer/session/MessageInput.tsx:440` | убрано `sending \|\|`: второй Enter во время отправки. Поле после re-render уже пусто, Send неактивна по `canSend`, main ставит сообщения в очередь |
| L4 | `src/renderer/changes/DiffPane.tsx:192` | убрано `thread.isOutdated \|\|`: GitHub отдаёт устаревшему thread-у `line: null`, и следующая проверка всё равно ставит его под заголовок файла |
| L5 | `src/renderer/changes/DiffPane.tsx:198` | убрано `hunks !== null`: пока файл читается, его thread-ы стоят под заголовком, потом переходят к своим строкам |
| L6 | `src/renderer/agent-turn/SequenceView.tsx:212` | переход к последнему prompt-у закрепляет его, и новое сообщение не сдвигает вид. Picker показывает «Prompt N of M», и › доходит до нового prompt-а |
| L7 | `src/renderer/canvas/actions/AutopilotAction.tsx:362` | убрано `&& !running`: двойной клик по «Start anyway» шлёт второй старт, main отказывает `alreadyRunning` (`src/main/autopilot/run.ts:773`) |
| L8 | `src/renderer/canvas/actions/AutopilotAction.tsx:803` | убрано `\|\| full`: «Add to queue» активна при полной очереди, main отказывает `queueRefusals.full()` (`src/main/autopilot/run.ts`, `editQueue`) |
| L9 | `src/renderer/stories/StoryView.tsx:667` | убрана проверка выделения: конец выделения текста в прозе переворачивает экран. Блоки кода исключены через `CLICK_OWNERS`, ← возвращает экран |

## Эквивалентные

| Адрес | Почему поведение то же |
|---|---|
| `src/renderer/agent-turn/SequenceView.tsx:216` | убрано `earlier.loading \|\|`: `previous` зовёт только кнопка ‹, а её `:228` выключает при `index === 0 && earlier.loading` |
| `src/renderer/canvas/actions/AutopilotAction.tsx:396` | убрано `\|\| pending === 'force'`: пока идёт любая остановка, `:736` ставит вместо Stop неактивную «Stopping…», а Force stop выключена по `pending === 'force'` (`:789`) |

## Отброшенные

Нет: все одиннадцать находок MED по чтению на `a0102fac3` подтвердились.

## Заметки прогона

- Базовый прогон: все 77 test-файлов, которые импортируют эти двенадцать файлов, вместе зелёные (1849 test-ов, exit 0).
- Ни один файл не пропущен: у каждого есть unit test-ы, которые его импортируют. `test/contract/ci-workflow.test.ts`
  и `test/contract/windows-verdict-scope.test.ts` только называют путь и ничего не импортируют;
  `test/unit/mind-map-long-map.ts` — fixture, не test.
- Метод: один test-файл на запуск, самый близкий первым; mutant убит на первом красном файле, выживший прогнан против
  всех файлов, которые импортируют модуль. Ни один запуск не подошёл к 5 минутам (0–18 s), весь прогон — около
  40 минут.
- Отчёт предлагал по одному Ticket-у на модуль. `ProjectsSection.tsx` и `StoryView.tsx` разделены на два Ticket-а
  каждый, потому что их test-ы живут в разных test-файлах, а у Ticket-а один test-файл: M5 и M7 — в
  `test/unit/use-projects.test.tsx` (там Linked machines и шаг Machine), M6 — в `test/unit/sidebar-all-projects.test.tsx`
  (там карточки Project-ов с «N need you» и отказ `projects.select`); M10 — в `test/unit/story-view.test.tsx`, M11 — в
  `test/unit/line-question.test.tsx` (там сохранённые ответы).

## Дубликаты

Открытые Ticket-ы (`Status: open`, `claimed`, `blocked` в `.scratch/*/issues/`) на `a0102fac3` искали по путям
выживших mutant-ов и их test-файлов. Включены все Ticket-ы Epic-ов mutation-2026-12-13 … -r8 и worfy-polish.

| Находка | Вердикт | Где |
|---|---|---|
| M1 … M11 | new | открытых Ticket-ов, которые меняют эти строки или дописывают эти test-ы, нет. Те же файлы называют: `worfy-polish/222` (blocked; оформление меню, `ProjectsSection.tsx` и `SessionNode.tsx` в списке «уже оформлены, не трогать»), `worfy-code-stories/17` (приёмка владельцем; ссылается на test-ы `story-view.test.tsx` как evidence), `worfy-auth-check/10` (приёмка владельцем; ссылается на `pr-inbox-view.test.tsx:872`) |

## Волны

| Ticket | Файлы (Где в коде) | Migration | Волна |
|---|---|---|---|
| 01 | `src/renderer/shell/sidebar/ProjectsSection.tsx`, `src/main/projects/store.ts`, `test/unit/use-projects.test.tsx` | no | 1 |
| 02 | `src/renderer/stories/StoryView.tsx`, `test/unit/story-view.test.tsx` | no | 1 |
| 03 | `src/renderer/product/mind-map-layout.ts`, `test/unit/mind-map-layout.test.ts` | no | 1 |
| 04 | `src/renderer/pr-inbox/usePrInbox.ts`, `test/unit/pr-inbox-view.test.tsx` | no | 1 |
| 05 | `src/renderer/session/QuoteComments.tsx`, `src/renderer/session/QuoteCommentParts.tsx`, `test/unit/quote-comments-ui.test.tsx` | no | 1 |
| 06 | `src/renderer/session/MessageInput.tsx`, `src/renderer/session/composer/masking-input.ts`, `test/unit/masking-input-field.test.tsx` | no | 1 |
| 07 | `src/renderer/canvas/nodes/SessionNode.tsx`, `src/main/ipc/sessions.ts`, `test/unit/session-node-drop.test.tsx` | no | 1 |
| 08 | `src/renderer/shell/sidebar/ProjectsSection.tsx`, `src/renderer/projects/useProjects.ts`, `src/renderer/session/navigation.ts`, `test/unit/sidebar-all-projects.test.tsx` | no | 2 |
| 09 | `src/renderer/stories/StoryView.tsx`, `test/fixtures/code-story-answers/pr-ru.json`, `test/unit/line-question.test.tsx` | no | 2 |

Ticket-ы 01 и 08 оба называют `src/renderer/shell/sidebar/ProjectsSection.tsx`, 02 и 09 — `src/renderer/stories/StoryView.tsx`
(test-файлы у них разные), поэтому 08 и 09 идут во Волне 2. У остальных общих файлов нет.
`src/main/projects/store.ts`, `src/main/ipc/sessions.ts`, `src/renderer/session/QuoteCommentParts.tsx`,
`src/renderer/session/composer/masking-input.ts`, `src/renderer/projects/useProjects.ts`, `src/renderer/session/navigation.ts` и
`test/fixtures/code-story-answers/pr-ru.json` Ticket-ы только читают. `Blocked by` нет ни у одного Ticket-а, миграций в
проекте нет.
