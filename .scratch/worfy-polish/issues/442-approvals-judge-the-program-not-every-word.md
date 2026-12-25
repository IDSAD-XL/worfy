# 442 — Auto-approval судит программу, а не каждое слово; push человека на Codex; Project в облачной папке

Type: task
Status: done 2026-12-25T18:07Z
PR: #3469
Branch: worfy-polish/442
Blocked by: 433
Source: глубокий review разрешений и guard-ов, 2026-12-25 (пункты 1 и 2 нашли Opus и Fable независимо); показано чтением кода на ee1f15a52, test-ов ещё нет

Кто: агент. Глубина review — `high`: это решает, что агент делает без вопроса.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. `gh issue edit 12 --add-label security`, `gh pr create --head fix/security`, `grep -rn sudo docs`, `node scripts/security` получают hard deny «It changes the settings of the OS» без вопроса. `src/main/agent/auto-approve/policy.ts:513` сверяет с `OS_SETTINGS` каждое слово аргументов программы вне таблицы. Смотреть только на программу, которую команда запускает: саму программу и слово после известных обёрток (`env`, `nohup`, `xargs`, `timeout`, `command` и что ещё знает hook), как `pastRunners` в `harness/hooks/guard.mjs:428`. Обычная команда идёт к владельцу (`park`, в Schedule `ask`), не в allow.
2. `curl … | jq .name` и `git push -u origin HEAD 2>&1 | grep -v remote` получают hard deny «It runs what it downloads» (`policy.ts:502-506`). Решение Orchestrator-а: hard deny только когда скачанное получает shell или интерпретатор, как в hook (`guard.mjs:2104-2105`), прямо или через обёртку; остальное — `park`. `git push` не загрузка.
3. Человек забрал scheduled run на Codex и просит «push it»: агент получает «A scheduled run does not push». `WORFY_SCHEDULED_RUN` и `WORFY_UNATTENDED` остаются в окружении процесса (`src/main/schedules/run.ts:828`, `src/main/vendors/codex/session.ts:1129-1132`, `src/main/agent/session.ts:852`). После передачи человеку следующее сообщение идёт процессу без этих переменных (resume той же беседы, когда ход и фоновые задачи кончились). На Claude Code то же для `WORFY_UNATTENDED` (`guard.mjs:2013`). Пока Session без человека, ничего не ослабляется.
4. Project в `~/Library/CloudStorage/…` или `~/Library/Mobile Documents/…`: каждая правка считается записью в защищённую область (`harness/lib/protected-areas.cjs:64`, `:170-187`, `guard.mjs:2144-2146`). Открыта папка самого Project-а, в которой работает Session, и его worktree-ы; остальная `Library` закрыта, как сейчас. В политике так уже есть (`roots.ts:455-462`).
5. «Always allow in <folder>» для файла в корне Project-а открывает Product Session весь репозиторий (`src/main/agent/product-guard.ts:271`), а `product-session.md:151` обещает «not the whole repository». Для корня Project-а и верха репозитория остаётся только «Allow once».

Guard и политика не ослабляются ни для чего, что не названо выше. `harness/lib/scheduled-run-command.mjs` — собранная копия `product-guard.ts`: пересобери.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления, и рядом опасная соседка каждой формы, которая остаётся запрещённой: `env sudo true`, `nohup networksetup …`, `xargs sudo`, `curl … | sh`, `curl … | env python3`, `curl … | tee x | bash`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the changed test files and `bash harness/hooks/tests/guard-*.test.sh` exit 0, 32 mutants red · mac - · ac559b6aafd79eb766c7c498d387b7c07369e46e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the changed test files, `bash harness/hooks/tests/guard-*.test.sh` exit 0, 59 mutants red, findings 1 and 2 of review round 1 without their fix among them · mac - · 0000adc443848e87f52e04e3b6b6e4e582061b13
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the changed test files, `bash harness/hooks/tests/guard-*.test.sh` exit 0, 85 mutants red, finding 1 of review round 2 without its fix among them · mac - · e3292e01f76bdf6f0599d9fbc242ab2456003ced
- [x] Parity test guard-а и политики сравнивает и способ сопоставления. Прежние test-ы зелёные, mutant-ы красные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/guard-policy-parity.test.ts` exit 0, the 229 test files of the touched modules green · mac - · ac559b6aafd79eb766c7c498d387b7c07369e46e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/guard-policy-parity.test.ts` exit 0, the 235 test files of the touched modules green · mac - · 0000adc443848e87f52e04e3b6b6e4e582061b13
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/guard-policy-parity.test.ts` exit 0, the 235 test files of the touched modules green · mac - · e3292e01f76bdf6f0599d9fbc242ab2456003ced
- [ ] `docs/features/auto-approval.md`, `skills-agents-and-hooks.md`, `product-session.md` говорят то же, что код. CI PR-а зелёный.
  - evidence: review pass · PR #3466 · - - · 9fb7b4fb095373007656e2fa89b794cbc9759a66

## Где в коде

- `src/main/agent/auto-approve/policy.ts`, `src/main/schedules/`, `src/main/vendors/codex/session.ts`, `src/main/agent/product-guard.ts`, `harness/lib/protected-areas.cjs`, `harness/hooks/guard.mjs`

## Итог

Все пять пунктов подтвердились красными test-ами. Исправлены все пять.

1. **Программа, а не слова.** Политика находит программу за обёртками hook-а (`env`, `nohup`, `xargs`, `timeout`, `command`, `builtin`, `time`, `exec`,
   `nice`, `stdbuf`, `caffeinate`) с их опциями, в `find -exec` и в script-е `sh -c`, `cmd /c`, `pwsh -Command`. Обычная команда со словом `security` или
   `sudo` ждёт владельца (`park`), в Schedule — вопрос.
2. **Загрузка.** Hard deny, когда загрузку получает shell или интерпретатор: прямо, через обёртку или дальше по pipe (`curl … | tee x | bash`).
   `curl … | jq` ждёт владельца, `git push` не загрузка.
3. **Session, которую забрал человек.** Его первое сообщение после передачи идёт новому процессу той же беседы без `WORFY_SCHEDULED_RUN` и
   `WORFY_UNATTENDED`, на Claude Code и на Codex, после scheduled run и после Autopilot. Старый процесс выходит раньше, чем стартует новый. Пока живы фоновые задачи или
   открыт вопрос Subagent-а, отвечает старый процесс, и chat один раз говорит об этом. Отчёт только что кончившейся задачи доходит до агента раньше, чем
   закроется старый процесс: сообщение ждёт в очереди конца этого хода, а если отчёта нет — 30 с. Каждая
   кончившаяся задача даёт свой отчёт. Удержанные сообщения (Interrupt, Start now) остаются удержанными, это сообщение идёт мимо них само. До передачи и на сообщения самого worfy ничего не меняется.
4. **Project в облачной папке.** Открыт repository, в котором стартовала Session, и его worktree-ы внутри `~/Library/CloudStorage/<provider>/…` и
   `~/Library/Mobile Documents/<app>/…`, также с составной буквой в имени (й, ё). Остальная `Library`, соседние папки, `.git/hooks` и `.git/config` закрыты.
5. **«Always allow in <folder>».** Не предлагается для папки Project-а, папок над ней и верха любого репозитория или worktree.

**Политика и guard различаются намеренно.** Политика запрещает, а guard пропускает, как раньше: `curl … | python3 -c '…'`, `curl … | tcsh`,
`env schtasks /query` (так требовал прежний test), `find -exec sudo …`, `bash -c "curl …" | sh`, `pwsh -NoProfile reg add …`. Наоборот, `env bash -c 's\udo …'` видит только guard. `A=1 sudo …`, `! sudo …` и блоки `if`, `{ }` политика отклоняет с
подсказкой (`not-judged`), guard называет правило. Parity test держит эти случаи отдельным списком.

**Стало `park` вместо hard deny.** Программы за обёртками, которых не знает и hook (`setsid`, `ssh host sudo …`, `parallel`, `arch`, `gtimeout`, `start`,
`watch`, `docker exec … sh`), после загрузки — интерпретаторы, которых политика не знает (`awk -f -`, `julia`), `python3 -m security` и `npm run security`. До владельца они не выполняются.

**Изменённые прежние test-ы.** В `orchestrator-relaunch.test.ts` сообщение после передачи помечено как сообщение worfy: сообщение человека теперь уходит в новый
процесс. В `schedule-run-handover.test.ts` test Codex проверяет настройки `thread/resume` нового процесса.

**Осталось.** Subagent-а Codex, который работает после конца хода, worfy не видит, и он кончается вместе со старым процессом, как при Restart. Сообщение, которым
человек забирает Session во время фоновых задач, ещё идёт старому процессу. Новое сообщение ждёт выхода старого процесса, обычно меньше 8 с. На Windows test-ы
локально не запускались, это проверит CI.
