# 448 — Окна не теряют набранное: Acceptance, карточка Schedule, Pipeline, Epic overview, Add integration

Type: task
Status: claimed 2026-12-25T06:39Z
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

- [ ] Test-ы на каждый пункт, красные без исправления. Черновик одного Project-а, Ticket-а и Machine не виден в другом.
- [ ] Прежние test-ы окон зелёные, mutant-ы красные. Страницы `docs/features` говорят то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/acceptance/`, `assistant/`, `settings/`, `projects/`, `shell/ProjectSettings.tsx`, `epic-overview/`, `integrations/`, `session/`

## Добавлено Orchestrator-ом (2026-12-25)

- Пункт 3: Settings закрывает без вопроса ещё один путь, Help ▸ worfy Guide (`src/renderer/guide/store.ts:39-42`, `:81`): вопрос о правках Pipeline нужен и там.
- Пункт 1, Acceptance: слова владельца держит ticket 457 (по тексту пункта, не по одному номеру). Возьми его ветку, если она уже есть, и не меняй её правило.
