# 369 — Schedules: run по расписанию получает skills Проекта, в том числе team reviewer

Type: task
Status: done 2026-12-24T02:16Z
PR: #3362
Branch: worfy-polish/369
Blocked by: None — can start immediately
Source: сообщение владельца со снимком экрана, 2026-12-24 («для schedules нужно дать больше свободы: ежедневное ревью с помощью human-review»)

Кто: агент. Глубина review — `medium`.

## Что происходит

Владелец попросил Assistant каждый день готовить черновики review через `/human-review`. Run по расписанию — Session без человека, а личная папка skills Проекта
(`<Profile folder>/state/human-review/.claude/skills/`) ей не даётся: ADR-0102 исключил все Session без человека, потому что писался про Autopilot, где
черновик никому не нужен. Расписание другое: человек сам назвал skill и принял карточку. Assistant обходит запрет текстом «прочитай skill из папки Profile-а».

## Что делаем

- Run расписания на Claude Code получает личную папку skills Проекта, как Session с человеком. Autopilot и остальные Session без человека — нет.
  Решение владельца 2026-12-24 записано как Amendment к ADR-0102.
- Границы run-а прежние: `git push` и `gh pr create` ждут Allow. Проверить, что запись на GitHub из этого skill (комментарий, review) из run-а без
  человека тоже не уходит сама; если уходит — она ждёт Allow так же.
- Assistant знает, какие skills есть у Проекта для расписания, и пишет в prompt `/human-review`, а не путь к файлу. Имена skills он получает от main.
- Codex: личной папки там нет; карточка с Vendor-ом Codex и таким skill говорит об этом до Accept.
- Проект из нескольких репозиториев: карточка со снимка («Schedules need a git repository») сделана до тикетов 341–343; test держит, что сейчас её нет.

## Готово, когда

- [x] Test: у run-а расписания папка skills есть, у Autopilot-а нет; сбой чтения Profile не срывает run и назван в его истории.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/agent-options.test.ts test/contract/workflow-profile.test.ts test/unit/schedule-run-outcome.test.ts test/unit/schedules-view.test.tsx test/unit/schedule-skills.test.ts` exit 0 · mac - · 3d6ca2cebfddb71904a68010f930e17001704240
- [x] Test: комментарий и review через `gh` из run-а без человека ждут Allow.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-claude-push.test.ts test/unit/product-guard.test.ts test/unit/schedule-run-outcome.test.ts` exit 0 · mac - · 3d6ca2cebfddb71904a68010f930e17001704240
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/product-guard.test.ts test/unit/schedule-skills.test.ts` exit 0 · mac - · 05bbcccaae2161160d744b442ff6e4ea8cc5d02a
- [x] Test: Assistant получает имена skills Проекта; Codex с таким skill — подсказка до Accept.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-schedule-tools.test.ts test/unit/assistant-schedule-card.test.tsx test/unit/schedule-editor.test.tsx test/contract/schedule-accept-place.test.ts test/unit/schedule-store.test.ts` exit 0 · mac - · 3d6ca2cebfddb71904a68010f930e17001704240
- [x] `docs/features/schedules.md`, `human-review.md` и Amendment к ADR-0102 говорят то же. Mutant-ы красные.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0; 30 mutant-ов, все красные · mac - · 3d6ca2cebfddb71904a68010f930e17001704240
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3358 · - - · 021ea5966913c7065d659a160f01d9a0519c1ba6
- [ ] (вручную) Mac Stable: расписание с `/human-review`, Run now доходит до черновиков, на GitHub ничего не ушло.
  - needs: mac stable

## Где в коде

- `src/main/vendors/claude/options.ts`, `src/main/schedules/run.ts`, `src/main/mcp/app-server.ts`, `src/shared/schedules/acceptance.ts`, `docs/adr/0102-private-project-skills-in-profile-folder.md`

## Итог

Run по расписанию на Claude Code получает частную папку skills Проекта, после перезапуска worfy тоже. Autopilot и другие Session без
человека её не получают: `sessionOptions` отдаёт папку Session без человека только вместе с guard-ом run-а. Папку читает сам run по
корню Проекта. Сбой чтения run не срывает: строка History говорит «Without the project's skills: <причина>».

До ticket-а guard ловил только `git push` и `gh pr create`, поэтому `gh pr comment`, `gh pr review`, `gh pr merge` и пишущий `gh api`
из run-а уходили на GitHub сами. Теперь Allow ждёт любая запись: команда `gh`, про которую не известно, что она только читает, `gh api`
с пишущим методом или телом, GraphQL, который не похож на чистый query, `curl`, `wget` и web-команды PowerShell к github.com, а ещё
`git send-pack`, `git subtree push`, `git lfs push`. Чтение (`gh pr view`, `gh pr diff`, `gh api` с GET, `git fetch`) идёт без вопроса.

Последствие для старых расписаний: run, который сам создаёт issue или пишет комментарий через `gh`, теперь ждёт Allow.

Assistant получает имена skills от main: `schedules_list` с `projectId` и ответы `schedule_propose` и `schedule_change_propose`. Codex с
таким skill: строка в editor-е и на карточке до Accept, Accept остаётся доступен. Карточка Проекта из нескольких репозиториев отказа
«Schedules need a git repository» не показывает: `test/unit/assistant-schedule-card.test.tsx`.

Что guard не видит: script репозитория, который сам зовёт `gh` или `git push`, и запись через MCP server. Так было и с push-ем. Run на
Codex: Harness guard по-прежнему отказывает только `git push` и `gh pr create`.

### Раунд 1 review

- Guard больше не теряет команду после here-document внутри `$(…)`: граница `$(…)` ищется тем же чтением, что и сами команды.
  Проверено на 275 shell-скриптах репозитория: команда, дописанная в конец, найдена в каждом; старый код терял её в 8.
- PowerShell: присваивание, блоки `{ … }`, here-string, `cmd /c`. Bash: `-lc`, `-ec`, script на stdin, `find -exec`, `gtimeout`.
- GraphQL query с `fragment` или комментарием в начале, и из `"$(cat <<'EOF' …)"`, идёт без вопроса.
- Guard общий с Product Session: старое и новое чтение сравнены на командах из docs, Harness и `.scratch`. Новые отказы: только
  настоящие записи (`cmd /c git reset`, `pwsh -Command git reset`) и текст, который командой не является.
- Черновик остаётся в последнем сообщении Session run-а. Её system prompt требует привести там всё целиком
  (`SCHEDULED_RUN_INSTRUCTIONS`): продолжить Session после удаления worktree нельзя, человек отправляет черновик сам.
- Причина в History пишет домашнюю папку как `~`; имён skills не больше 50, каждое до 64 символов.

68 mutant-ов за два раунда, все красные. gate fast не запускался: полный run делает CI. Windows и настоящий Claude Code здесь не
проверялись.

### Для следующего ticket-а: отдать черновики в Review mode

- `harness/bin/pr-review-draft` черновик не создаёт, только дополняет: без файла отказ. Создаёт его main: `setAgent` в
  `src/main/github/pr-review-draft.ts`, вместе с пометкой `agent: { sessionId, state: 'writing' }` и `head` PR-а.
- `PrReviewAgent.start` (`src/main/github/pr-review-agent.ts`) заводит новую Session Node на каждый PR и шлёт ей
  `/human-review <repo>#<pr> Agent review: …`. Run-у нужен вход, который берёт уже идущую Session и несколько PR-ов.
- PR-ы run узнаёт сам, по ходу работы. Значит, main должен создать черновик по его просьбе: новая команда script-а или tool.
- Конец turn-а Session помечает черновик готовым, закрытие Session помечает его `stopped`; у run-а конец turn-а ещё не конец run-а.
- `start` с `fill: 'new'` отказывает, когда в черновике уже есть тексты: ежедневный run встретит вчерашний черновик или черновик человека.
- Комментарий хранит текст строк из `git show` в папке Проекта, поэтому `head` PR-а должен быть скачан. Файл черновика лежит
  в `<папка Profile-а>/state/pr-review/`, вне worktree, и конец run-а его не удаляет.
- Skill уже умеет этот режим: раздел «When worfy runs you for Agent review» в его шаблоне.
