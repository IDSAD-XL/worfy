# 372 — Schedules: ежедневное review кладёт черновики в Review mode, а не только в текст Session

Type: task
Status: claimed 2026-12-24T02:05Z
Branch: worfy-polish/372
Blocked by: 369
Source: сообщение владельца, 2026-12-24 («ежедневное ревью с помощью human-review»), и находка review тикета 369

Кто: агент. Глубина review — `high`.

## Что происходит

После 369 run по расписанию пишет черновики review в последнее сообщение своей Session. Worktree run-а убран, Session не продолжается, и человек переносит комментарии
на GitHub руками. У worfy уже есть место для таких черновиков: Review mode, куда их пишет Agent review (`pr-review-draft`, ADR-0105). Черновик там создаёт
только worfy по щелчку человека, поэтому run туда попасть не может.

## Что делаем

- Session run-а по расписанию на Claude Code получает от worfy способ начать черновик review названного PR: только PR репозиториев своего Project-а, открытый,
  чужой. worfy создаёт черновик на head PR-а с отметкой, что пишет агент; дальше Session пишет тем же `pr-review-draft`.
- Чужое не трогаем: у PR-а уже есть черновик с комментарием или текстом человека, либо идёт Agent review — отказ с причиной, run идёт к следующему PR.
  Черновик прошлого run-а без правок человека заменяется, если head PR-а сдвинулся; на том же head-е PR пропускается: он уже разобран.
- Конец, остановка и сбой run-а завершают его черновики так же, как у Agent review: ни один не остаётся «пишется».
- Утром: chip «Review draft» у PR-а в inbox, как сейчас; строка run-а в History говорит, сколько PR-ов разобрано, и ведёт к ним. Одно уведомление на run,
  а не на PR. Submit только человеком.
- Предел на число PR-ов за run — константа с обоснованием; остальные названы в последнем сообщении.
- Текст run-а (`SCHEDULED_RUN_INSTRUCTIONS`, `src/main/vendors/claude/options.ts`) называет этот путь и верен также для run-а, который кончился
  Needs you и отдан человеку: сейчас там «nobody answers in it» и «cannot be continued».
- Assistant в совете к prompt-у говорит об этом пути; `docs/features/{schedules,human-review,pr-inbox}.md`; Amendment к ADR-0105.

## Готово, когда

- [x] Test: run начинает черновик, пишет комментарий и done; черновик открыт в Review mode; на GitHub ничего не ушло.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-review-drafts.test.ts test/contract/harness-pr-review-draft.test.ts` exit 0 · mac - · de319ab0a7f77cf80e44665474f92c0e0f4e2270
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/schedule-review-drafts.test.ts test/contract/schedule-review-tool.test.ts` exit 0 · mac - · de319ab0a7f77cf80e44665474f92c0e0f4e2270
- [x] Test: черновик человека и идущий Agent review не изменены; свой PR, чужой репозиторий и закрытый PR — отказ.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-review-drafts.test.ts test/contract/pr-review-agent.test.ts test/contract/pr-review-draft.test.ts` exit 0 · mac - · de319ab0a7f77cf80e44665474f92c0e0f4e2270
- [x] Test: повторный run на том же head-е пропускает PR, на новом заменяет только черновик без правок человека.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-review-drafts.test.ts` exit 0 · mac - · de319ab0a7f77cf80e44665474f92c0e0f4e2270
- [x] Test: остановка, сбой и перезапуск worfy не оставляют «пишется».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-review-drafts.test.ts test/contract/schedule-run-handover.test.ts` exit 0 · mac - · de319ab0a7f77cf80e44665474f92c0e0f4e2270
- [x] Test: способ начать черновик есть только у run-а по расписанию.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-review-tool.test.ts test/unit/agent-options.test.ts` exit 0 · mac - · de319ab0a7f77cf80e44665474f92c0e0f4e2270
- [x] Снимок строки History на обеих темах. Документы и Amendment. Mutant-ы красные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedules-view.test.tsx` exit 0; `node scripts/check-feature-docs.mjs` exit 0; 33 mutant-а, все красные · mac - · de319ab0a7f77cf80e44665474f92c0e0f4e2270
- [ ] CI PR-а зелёный.
- [ ] (вручную) Mac Stable: расписание с `/human-review`, Run now; черновики видны в PR inbox.
  - needs: mac stable

## Где в коде

- `src/main/github/pr-review-agent.ts`, `src/main/github/pr-review-draft.ts`, `src/main/schedules/run.ts`, `src/main/mcp/canvas-server.ts`, `harness/bin/pr-review-draft`, `src/renderer/schedules/ScheduleHistory.tsx`

## Итог

Run по расписанию на Claude Code получает MCP server `worfy-review` с одним tool-ом `review_draft_start {pull}`. Main проверяет названный
PR (репозиторий Project-а, открыт, чужой), создаёт черновик на его head с отметкой `agent: { state: 'writing', run }`, а Session пишет его
тем же `bin/pr-review-draft`. На GitHub уходит один читающий запрос; отправляет review по-прежнему только Submit человека.

- **Чужое.** Черновик с отметкой run-а заменяет только другой run, только после новых commit-ов и только нетронутый. Любой другой
  черновик (пустой, отправленный, Agent review) — отказ с причиной. Проверка и запись — одно изменение под lock-ом файла.
- **Правка человека.** Комментарий, Stop, Take over или Discard кончают запись этого черновика, run идёт к следующему PR. Комментарий в
  черновике run-а пишется на диск сразу, а не через 500 ms: иначе script успевал дописать поверх.
- **Конец.** Done — черновики `done`; сбой, 2 часа, Needs you, непродолженный перезапуск — `stopped`; продолженный run пишет дальше.
- **Предел** — 10 PR за run (`RUN_REVIEWS_MAX`): run длится 2 часа, review занимает около десяти минут.
- **History**: «Reviewed 4 pull requests» и ссылка на каждый PR в Pull requests; «not finished» и «handled by you» рядом с такими.
- **Уведомление** — одно на run. Done с черновиками теперь уведомляет (дополняет пункт 9 ADR-0118), без них молчит, как раньше.

Что стоит знать:

- PR, который не в inbox (ревью у человека не просили и он в PR не участвует), ссылка из History не покажет: view скажет, что PR не в
  inbox. Его находит поиск, там же виден chip Review draft.
- Черновик, который прошлый run не успел кончить, на том же head-е тоже пропускается: он ждёт человека.
- Даже пустой черновик человека и отправленный review (worfy хранит его 30 дней) закрывают PR для run-а. Это самый осторожный выбор.
- Codex tool не получает: его черновики по-прежнему в последнем сообщении.
- Script узнаёт run по переменным окружения Session. Агент, который их сотрёт, пишет по прежним правилам Agent review и может дописать
  свой комментарий в черновик человека; тексты человека script не меняет никогда. Это сила самого Bash: тот же файл он может и открыть.

33 mutant-а, все красные. gate fast не запускался: полный run делает CI. Windows и настоящий Claude Code здесь не проверялись.
