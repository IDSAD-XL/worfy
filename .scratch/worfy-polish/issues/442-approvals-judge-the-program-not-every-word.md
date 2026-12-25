# 442 — Auto-approval судит программу, а не каждое слово; push человека на Codex; Project в облачной папке

Type: task
Status: claimed 2026-12-25T07:16Z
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

- [ ] Test-ы на каждый пункт, красные без исправления, и рядом опасная соседка каждой формы, которая остаётся запрещённой: `env sudo true`, `nohup networksetup …`, `xargs sudo`, `curl … | sh`, `curl … | env python3`, `curl … | tee x | bash`.
- [ ] Parity test guard-а и политики сравнивает и способ сопоставления. Прежние test-ы зелёные, mutant-ы красные.
- [ ] `docs/features/auto-approval.md`, `skills-agents-and-hooks.md`, `product-session.md` говорят то же, что код. CI PR-а зелёный.

## Где в коде

- `src/main/agent/auto-approve/policy.ts`, `src/main/schedules/`, `src/main/vendors/codex/session.ts`, `src/main/agent/product-guard.ts`, `harness/lib/protected-areas.cjs`, `harness/hooks/guard.mjs`
