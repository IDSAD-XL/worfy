# 372 — Schedules: ежедневное review кладёт черновики в Review mode, а не только в текст Session

Type: task
Status: done 2026-12-24T05:16Z
PR: #3372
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-review-drafts.test.ts test/contract/harness-pr-review-draft.test.ts` exit 0 · mac - · 0c3d6f75a5bdb025fe927e763872f4c6109eb8bd
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/schedule-review-drafts.test.ts test/contract/schedule-review-tool.test.ts` exit 0 · mac - · 0c3d6f75a5bdb025fe927e763872f4c6109eb8bd
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-review-drafts.test.ts test/contract/harness-pr-review-draft.test.ts` exit 0 · mac - · 7dd92f27134f3bff22730f65ecc73f3cdf38c4a8
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/schedule-review-drafts.test.ts test/contract/schedule-review-tool.test.ts` exit 0 · mac - · 7dd92f27134f3bff22730f65ecc73f3cdf38c4a8
- [x] Test: черновик человека и идущий Agent review не изменены; свой PR, чужой репозиторий и закрытый PR — отказ.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-review-drafts.test.ts test/contract/pr-review-agent.test.ts test/contract/pr-review-draft.test.ts` exit 0 · mac - · de319ab0a7f77cf80e44665474f92c0e0f4e2270
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-review-drafts.test.ts test/contract/pr-review-agent.test.ts test/contract/pr-review-draft.test.ts` exit 0 · mac - · 0c3d6f75a5bdb025fe927e763872f4c6109eb8bd
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-review-drafts.test.ts test/contract/pr-review-agent.test.ts test/contract/pr-review-draft.test.ts` exit 0 · mac - · 7dd92f27134f3bff22730f65ecc73f3cdf38c4a8
- [x] Test: повторный run на том же head-е пропускает PR, на новом заменяет только черновик без правок человека.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-review-drafts.test.ts` exit 0 · mac - · de319ab0a7f77cf80e44665474f92c0e0f4e2270
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-review-drafts.test.ts` exit 0 · mac - · 0c3d6f75a5bdb025fe927e763872f4c6109eb8bd
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-review-drafts.test.ts` exit 0 · mac - · 7dd92f27134f3bff22730f65ecc73f3cdf38c4a8
- [x] Test: остановка, сбой и перезапуск worfy не оставляют «пишется».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-review-drafts.test.ts test/contract/schedule-run-handover.test.ts` exit 0 · mac - · de319ab0a7f77cf80e44665474f92c0e0f4e2270
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-review-drafts.test.ts test/contract/schedule-run-handover.test.ts` exit 0 · mac - · 0c3d6f75a5bdb025fe927e763872f4c6109eb8bd
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-review-drafts.test.ts test/contract/schedule-run-handover.test.ts` exit 0 · mac - · 7dd92f27134f3bff22730f65ecc73f3cdf38c4a8
- [x] Test: способ начать черновик есть только у run-а по расписанию.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-review-tool.test.ts test/unit/agent-options.test.ts` exit 0 · mac - · de319ab0a7f77cf80e44665474f92c0e0f4e2270
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-review-tool.test.ts test/unit/agent-options.test.ts` exit 0 · mac - · 0c3d6f75a5bdb025fe927e763872f4c6109eb8bd
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-review-tool.test.ts test/unit/agent-options.test.ts` exit 0 · mac - · 7dd92f27134f3bff22730f65ecc73f3cdf38c4a8
- [x] Снимок строки History на обеих темах. Документы и Amendment. Mutant-ы красные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedules-view.test.tsx` exit 0; `node scripts/check-feature-docs.mjs` exit 0; 33 mutant-а, все красные · mac - · de319ab0a7f77cf80e44665474f92c0e0f4e2270
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedules-view.test.tsx` exit 0; `node scripts/check-feature-docs.mjs` exit 0; 77 mutant-ов, все красные · mac - · 0c3d6f75a5bdb025fe927e763872f4c6109eb8bd
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedules-view.test.tsx` exit 0; `node scripts/check-feature-docs.mjs` exit 0; 93 mutant-а, все красные · mac - · 7dd92f27134f3bff22730f65ecc73f3cdf38c4a8
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3367 · - - · cf387abb9b488ed728999dbc7ff40580e7a07519
- [ ] (вручную) Mac Stable: расписание с `/human-review`, Run now; черновики видны в PR inbox.
  - needs: mac stable
  - check: ../checks/372-8.json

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
  Пустой черновик без `done` — не review: worfy его удаляет, не считает, и следующий run начинает его снова.
- **Предел** — 10 PR за run (`RUN_REVIEWS_MAX`): run длится 2 часа, review занимает около десяти минут.
- **History**: «Reviewed 4 pull requests» и ссылка на каждый PR в Pull requests; «not finished», «handled by you» и «not reviewed» рядом
  с такими. PR-а нет в inbox — ссылка открывает поиск `owner/name#41`, он показывает этот PR и chip Review draft.
- **Уведомление** — одно на run, щелчок ведёт к первому черновику. Done с черновиками теперь уведомляет (дополняет пункт 9 ADR-0118), без них молчит, как раньше.

Что стоит знать:

- Когда Review mode не может взять review (свой PR, GitHub Enterprise, GitHub не ответил, у Project-а нет Profile), а prompt его просит,
  весь текст идёт в последнее сообщение. Когда review уже чей-то, run не пишет его нигде.
- Выброшенный человеком черновик runs того же Schedule на том же commit-е не начинают снова; run другого Schedule об этом не знает.
- Черновик, который прошлый run не успел кончить, на том же head-е тоже пропускается: он ждёт человека.
- Даже пустой черновик человека и отправленный review (worfy хранит его 30 дней) закрывают PR для run-а. Это самый осторожный выбор.
- Codex tool не получает: его черновики по-прежнему в последнем сообщении.
- Script узнаёт run по переменным окружения Session. Агент, который их сотрёт, пишет по прежним правилам Agent review и может дописать
  свой комментарий в черновик человека; тексты человека script не меняет никогда. Это сила самого Bash: тот же файл он может и открыть.

93 mutant-а, все красные. gate fast не запускался: полный run делает CI. Windows и настоящий Claude Code здесь не проверялись.

### Раунд 1 review

Четыре med и все low из списка исправлены. Кроме названного выше: `git show` в `harness/bin/pr-review-draft` читает строки до lock-а, а перед
rename script проверяет, что lock ещё его; `takeUpRun` не берёт черновик с неподтверждённым Submit; crash между строкой run-а и черновиком
не выдаётся за «handled by you» и не мешает начать этот PR снова; отправленный за время run-а review не считается ждущим; в баре
Review mode у черновика run-а свой текст. По дороге найдено и исправлено: `PendingOpens` терял поле заметки, по которому view ищет PR.

### Раунд 2 review

Все трое reviewer-ов: VERIFIED. Мелочи закрыты, batch 26 влит (конфликт был в `docs/features/schedules.md`, сохранены обе стороны).

- Run кончился с пустым черновиком, а человек читает этот PR в Review mode: окно само начинает его собственный черновик, набранные summary
  и комментарий остаются (`src/renderer/pr-review/ReviewMode.tsx`). После Discard в этом окне нового черновика нет.
- History читается до строки `starting`; удалённый во время run-а Schedule значит «прошлых runs не было».
- После перезапуска run не берёт черновик, Submit которого GitHub отклонил (422): правило теперь общее, `untouchedRunDraft`.
- Docs: непрочитанный готовый черновик на новом commit-е заменяется. Amendment к ADR-0105 называет Project без Profile.
- Test-ы для семи правил, у которых mutant выживал; 16 новых mutant-ов красные.
