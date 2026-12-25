# 452 — Health говорит правду о gh и втором аккаунте, Run wave не отправляется дважды, Results не хранит старое

Type: task
Status: claimed 2026-12-25T05:11Z
Branch: worfy-polish/452
Blocked by: 436
Source: глубокий review GitHub, First run и Results (Opus, Fable), 2026-12-25; показано чтением кода на ee1f15a52, test-ов ещё нет

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. `gh auth status` не ответил за 15 с, и строка GitHub accounts красная: «not signed in to any GitHub host», при старте само открывается First run (`src/main/first-run/checks.ts:549-575`, `tools.ts:124-127`). Без ответа строка — `unknown` с «Couldn't check…», без кнопки Sign in. Та же копия правила в `harness/bin/machine-check:117`. Строка проверяется снова, когда окно получает focus, как `github-access`.
2. «Limits from terminal» показывает OK, хотя второй аккаунт Claude Code не подключён, и «Set up…» пропадает (`checks.ts:527-535`, `actions.ts:334`, `src/main/ipc/first-run.ts:254-263`). Проверка смотрит все аккаунты и называет, какой не подключён; действие читает их список в момент клика.
3. Повторный клик Run wave, пока Orchestrator не взял Ticket-ы, отправляет тот же текст ещё раз (`src/main/actions/launch.ts:481-485`, `:581-596`). Пока Wave этого Epic-а отправлена и ещё стоит в очереди или идёт, второй запуск отказан с причиной, как у PR follow (`:402-420`); из Command palette тоже. Wave, которая кончилась или была убрана из очереди, следующему запуску не мешает. Autopilot не меняется.
4. Results: ушли из раздела во время чтения, создали Code story кнопкой, и её нет в списке до следующего открытия (`src/main/results/sources.ts:284`, `:447-454`, `hub.ts:104-113`). Чтение, законченное после ухода, не попадает в cache.
5. Добавлено координатором 2026-12-25 (глубокий review старта, находка 2): то же в строках инструментов. `src/main/first-run/tools.ts:124-127` отвечает на timeout `code: null, missing: false`, и `tool` и `node` в `checks.ts` делают из этого красную строку «Reinstall it», а First run открывается сам при старте. Одно правило в `runTool` (`timedOut`): git, gh, jq и node, которые не ответили вовремя, — `unknown`, «Couldn't check», и First run из-за них не открывается. Инструмент, которого нет или который ответил ошибкой, остаётся как был.

Test не даёт gh и git дойти до github.com.

## Готово, когда

- [ ] Test-ы на каждый пункт, красные без исправления.
- [ ] git, gh, jq и node без ответа за отведённое время — `unknown`, и First run из-за них не открывается; test с программой, которая не отвечает, для git и node.
- [ ] Прежние test-ы First run, Health, Run wave и Results зелёные, mutant-ы красные. Страницы `docs/features` говорят то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/first-run/`, `src/main/ipc/first-run.ts`, `harness/bin/machine-check`, `src/main/actions/launch.ts`, `src/main/results/`
