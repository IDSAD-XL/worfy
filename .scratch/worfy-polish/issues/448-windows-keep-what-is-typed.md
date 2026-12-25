# 448 — Окна не теряют набранное: Acceptance, карточка Schedule, Pipeline, Epic overview, Add integration

Type: task
Status: done 2026-12-25T16:09Z
PR: #3468
Branch: worfy-polish/448
Blocked by: 435
Source: глубокий review окон (Opus, Fable; пункты 1 и 3 нашли обе), 2026-12-25; показано чтением кода на ee1f15a52, test-ов ещё нет

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему. Способы бери готовые: черновик в store, `useDiscardQuestion`, `closeOnBackdrop={!edited}` (tickets 374, 397, 400, 402).

1. Acceptance: комментарий пропадает при переходе на другую строку, сворачивании группы и когда строка сама ушла в закрытую группу (`AcceptanceView.tsx:191`, `:302`, `useAcceptance.ts:80-99`). Хранить по `rowKey` до принятого решения. Отказ main виден в списке у своей строки, слова целы.
2. Assistant: правки на карточке нового Schedule пропадают при смене вкладки, и Accept принимает прежний текст (`AssistantPanel.tsx:173`, `:434`, `:566`, `ScheduleProposalCard.tsx:74`). Одна форма по `proposal.id` на обе вкладки, пока proposal жив.
3. Settings → Pipeline: правки пропадают без вопроса при Esc, Close и смене раздела; «Saved.» стоит над несохранёнными; набранное во время Save и «Try again» после busy затирается (`PipelineSection.tsx:195`, `:269`, `:285-314`, `:452`, `SettingsDialog.tsx:58`, `:82-100`).
4. Project settings: Save закрывает окно, а выбранный Vendor account не применён (`ProjectAccount.tsx:211-233`, `ProjectSettings.tsx:234`, `:294`). Save с таким выбором не закрывает окно и говорит, что нажать; Esc спрашивает. Сам аккаунт по-прежнему меняет только «Change account».
5. Epic overview: набранное, пока идёт Done, стирается (`SectionEditor.tsx:141-166`, `edits-store.ts:163`). Если черновик отличается от отправленного, раздел остаётся открытым над новой версией, как в Review mode.
6. Add integration: щелчок мимо окна, Esc и «← Catalogue» выбрасывают заполненную форму и token (`AddIntegrationDialog.tsx:156-167`, `:366`, `dialogs.tsx:25`). Token не попадает ни в store на диске, ни в log.
7. Сообщения: Edit profile при отказе gh пишет «the Project gets no account», хотя аккаунт остаётся (`GithubAccount.tsx:106`, `:151`); строка о конфликте Profile остаётся после Reload (`PlanSection.tsx:150`); отказ открыть Orchestrator из Project panel виден только в console (`needs-you-actions.ts:56`, `in-work-actions.ts:52`), нужен toast, как в `ToOrchestrator.tsx:16`.

8. Чат: отказ не молчит. «Send queued», «×» у сообщения в очереди, Hide / Show hidden Subagents пишут причину только в console (`session/composer/Queue.tsx:39`, `queue-removals.ts:24`, `claude-home/subagents.ts:473`): нужен toast. «Remove binding» на экране read-only неактивна с подсказкой (`session/rail/BindingRail.tsx:79-124`). Неудачный `agent.controls` повторяется (`session/store.ts:594`, `:824`), иначе Model, Effort и очередь остаются без вида.

Без native select, checkbox и radio. Вид окон не меняется.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления. Черновик одного Project-а, Ticket-а и Machine не виден в другом.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the 15 changed test files: 571 of 572 green; the one red, "the store keeps the live summary" in product-transcript.test.tsx, is an older test that keeps its state between repeats; each of the 8 points red before its fix · mac - · 1dd9f94992437017d0f72506fe2fac7f2ce5f57e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the six test files of the rework after the review: 322 tests, exit 0; each finding red before its fix, the keys of the two toasts by a mutant · mac - · cd7d01e93d29bf53495dc21b331672add6f1f500
- [x] Прежние test-ы окон зелёные, mutant-ы красные. Страницы `docs/features` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 230 test files of the touched modules: 5357 tests, exit 0; 65 of 66 mutants red, one equivalent; `pnpm typecheck` and `node scripts/check-feature-docs.mjs` exit 0 · mac - · 1dd9f94992437017d0f72506fe2fac7f2ce5f57e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over the 230 test files of the touched modules after the rework: 5370 tests, exit 0; 16 more mutants red; `pnpm typecheck` and `node scripts/check-feature-docs.mjs` exit 0 · mac - · cd7d01e93d29bf53495dc21b331672add6f1f500
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3465 · - - · 0128561ac7404f72322c6baa87addd35fbe2b42c

## Где в коде

- `src/renderer/acceptance/`, `assistant/`, `settings/`, `projects/`, `shell/ProjectSettings.tsx`, `epic-overview/`, `integrations/`, `session/`

## Добавлено Orchestrator-ом (2026-12-25)

- Пункт 3: Settings закрывает без вопроса ещё один путь, Help ▸ worfy Guide (`src/renderer/guide/store.ts:39-42`, `:81`): вопрос о правках Pipeline нужен и там.
- Пункт 1, Acceptance: слова владельца держит ticket 457 (по тексту пункта, не по одному номеру). Возьми его ветку, если она уже есть, и не меняй её правило.

## Итог

Все восемь пунктов подтвердились красными test-ами и исправлены.

1. **Acceptance.** Слова решения лежат в store окна по Project, Epic и номеру Ticket-а, внутри по тексту пункта (правило ticket-а 457 не изменилось). Они переживают другую строку, свёрнутую группу и уход строки в другую группу и
   уходят, когда main принял решение, если за это время их не меняли. В списке у отвергнутой строки стоит «Refused», причина в tooltip.
2. **Assistant.** Форма карточки нового Schedule одна на Waits и Chat, пока предложение ждёт.
3. **Settings → Pipeline.** Esc, Close, другой раздел, Help ▸ worfy Guide и Keyboard Shortcuts спрашивают «Close without saving your edits?». Набранное во время Save остаётся, «Saved.» видно только над записанной формой, «Try again»
   пишет форму, какой она стоит сейчас. Reload после конфликта по-прежнему выбрасывает правки: это явная кнопка.
4. **Project settings.** Выбранный и не применённый Vendor account считается правкой: Save сохраняет остальное, оставляет окно открытым и говорит, что нажать; Esc спрашивает; вкладка Integrations выбор не теряет.
5. **Epic overview.** Набранное, пока идёт «Done», остаётся в открытом разделе над только что записанной версией. Если записанный текст разделился на несколько разделов, поздний текст показан рядом как `Your text`.
6. **Add integration.** Щелчок мимо ничего не делает, Esc, Cancel и «← Catalogue» спрашивают; так же Rename, Choose tools и окно token. Token остаётся в состоянии формы. Пока main добавляет Integration, Esc и Cancel закрывают окно без
   вопроса, как раньше.
7. **Сообщения.** Edit profile при отказе gh говорит, что ничего не меняется; строка о конфликте Profile уходит после Reload; отказ открыть Orchestrator из Project panel — toast.
8. **Чат.** Отказы «Send queued», «×», Hide, Show hidden Subagents и «Remove binding» в rail — toast. «Remove binding» на экране read-only неактивна с подсказкой. Неудачный `agent.controls` повторяется через 1 s, потом вдвое реже, до раза
   в минуту.

Что стоит знать:

- Черновики пунктов 1 и 2 живут в памяти окна: закрытие и перезагрузка их стирают. На диск ничего нового не пишется.
- Не менялись, потому что ticket их не называет: отказы Pull requests и Pipeline из Project panel и отказ «Remove binding» в меню Canvas по-прежнему только в console; неудачная загрузка MCP не повторяется.
- Вне списка файлов поручения, но названы в пунктах 7 и 8: `src/renderer/project-panel/` и `src/renderer/claude-home/subagents.ts`.

После review закрыты шесть замечаний, каждое с красным test-ом:

- «Try again» после Reset сбрасывает Pipeline, а набранное с тех пор остаётся в форме несохранённым.
- «Refused» идёт за своим пунктом по его тексту, как слова, а не за номером.
- Если один текст у двух пунктов Ticket-а, слова и отказ одного к другому не переходят.
- Epic overview: у текста, набранного после «Done», который записал несколько разделов, своя строка и нет «Edit again»: он бы записал остальные разделы второй раз.
- Второй отказ очереди не добавляет второго toast (test на `key`).
- Смена активного Project под открытыми Settings не выбрасывает правки Pipeline: раздел остаётся на Project, для которого они набраны, пока их не сохранят или не отбросят.

Проверено: 230 файлов test-ов затронутых модулей (5370 test-ов) зелёные; изменённые файлы с `--repeats 9` зелёные. Прежний test в `test/unit/product-transcript.test.tsx` («the store keeps the live summary…») не выдерживал
повтора, потому что писал в общий store под постоянным id; теперь id у каждого запуска свой. 82 mutant-а: 81 красный, один равносилен исходному коду. `pnpm typecheck`, eslint изменённых файлов и `node scripts/check-feature-docs.mjs` — exit 0. Вид проверен на
снимках настоящих компонентов в headless Chromium, в светлой и тёмной теме. Не проверялись окно Electron, e2e, настоящая Linked machine, настоящие Claude Code и Codex, Windows. gate fast не запускался: полный run делает CI.
