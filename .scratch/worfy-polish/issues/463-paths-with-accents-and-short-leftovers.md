# 463 — Autopilot не пишет в `.scratch`, когда в пути Project-а есть «й», и остатки батча 41

Type: task
Status: done 2026-12-25T22:21Z
PR: #3482
Branch: worfy-polish/463
Blocked by: 442
Source: review 442 и сборка батча 40, 2026-12-25

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. **Пути с «й», «ё», «é».** `keyOf` в `src/main/agent/auto-approve/roots.ts:728` сравнивает пути без приведения к NFC. macOS может отдать имя папки разложенным (NFD), и для Project-а с такой буквой в пути внутри `Library/CloudStorage` домашней папки запись Autopilot-а в `.scratch` получает hard deny «It touches the user's secrets or settings…» (показано probe-ом политики). Приводить к NFC только на macOS, как `keyOf` в `harness/lib/protected-areas.cjs`: на Linux это две разные папки.
2. **Длина блока навыка.** bash на Windows обрезает команду примерно на 8 000 знаков: так в CI сломался навык `owner-check` (батч 40). Test, который держит каждый блок ```bash в `harness/skills/` короче 8 000 знаков. Самый длинный сейчас 2 484.
3. **Две задачи одним событием.** `test/contract/session-given-back.test.ts:506`: в fixture задачи кончаются по одной, и test не ловит счёт «две сразу как одна». Код верен. Закончить обе одним `background_tasks_changed`.
4. **Отчёт, прочитанный посреди хода.** `src/main/agent/session.ts:1750`: он остаётся в счёте, и сообщение человека сразу после хода ждёт до 30 с. Снять его, если по событиям видно, что агент его прочёл; если не видно, записать это в Итог и оставить.

## Готово, когда

- [x] Test-ы на пункты 1–3, красные без исправления (пункты 2 и 3 — на mutant-е); test, что на Linux NFC и NFD остаются разными путями.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the 5 changed test files exit 0; 10 tests of item 1 red without the fix, items 2 and 3 red on their mutants · mac - · 42267165ddc30a4fb3aaf25b209eb7a380f03d67
- [x] Прежние test-ы политики и guard-а зелёные, mutant-ы красные. `docs/features/auto-approval.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on 12 neighbour test files with guard-policy-parity exit 0; `bash harness/hooks/tests/guard-areas.test.sh` exit 0; `pnpm typecheck` exit 0; 15 mutants red · mac - · 42267165ddc30a4fb3aaf25b209eb7a380f03d67
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3481 · - - · 107d5c6e28b7571157e68f3e491dc733311350c6

## Где в коде

- `src/main/agent/auto-approve/roots.ts`, `src/main/agent/session.ts`, `harness/hooks/tests/` или `test/contract/harness-*.test.ts`

## Итог

1. **Пути с «й», «ё», «é» — подтвердился, исправлен.** Политика сравнивает пути так же, как guard: на macOS буква со знаком одна, как бы она ни была записана,
   на Linux и Windows это две разные папки. Запись Autopilot-а в `.scratch` и работа в worktree Wave-а внутри `Library/CloudStorage` разрешены при любом сочетании
   написаний у worfy, у диска и у агента. Кроме `keyOf` в `roots.ts`, то же сравнение теперь у путей checkout-ов, у папки `core.hooksPath` и у веток других
   worktree в `policy.ts`, у путей и корней в `run-approval.ts` и у glob-ов.
   - **Ничего запрещённого не открылось.** Из двух вложенных областей побеждает более глубокая. Глубина — это число папок в пути, а не число знаков: оно не
     зависит от написания, поэтому запретная папка внутри корня остаётся запретной.
   - **Регистр вместе со знаком.** У «ǰ» и «ΐ» заглавная буква одним символом не записывается, и после перевода в строчные путь приводится ещё раз. Так же
     исправлен `keyOf` guard-а, `guard-policy-parity.test.ts` держит обе стороны вместе.
   - **Стало строже.** Корень записывается один раз при любом написании: раньше подменённая ссылкой папка, названная вторым написанием, записывалась заново уже
     с новым местом. Ссылка среди файлов glob-а и ветка другого worktree видны в обоих написаниях.
2. **Длина блока навыка — test есть.** `test/contract/harness-plugin.test.ts` держит каждый shell-блок в `harness/skills/` короче 8 000 знаков. Все блоки короче,
   навыки не менялись.
3. **Две задачи одним событием — test есть.** Прежний случай «одна за другой» остался, рядом второй: обе кончаются одним `background_tasks_changed`.
4. **Отчёт, прочитанный посреди хода, — оставлено как есть.** По событиям этого не видно. `task_notification` и `background_tasks_changed` говорят, что задача
   кончилась, но не что агент прочёл отчёт. Отчёт, который Claude Code вложил в идущий ход, в поток событий не попадает: так говорит описание `resumeDropsTurn`
   в Agent SDK. Поле `origin` с видом `task-notification` бывает и у `result`, и у сообщений user, но оно помечает отчёт, который
   пришёл своим сообщением, а вложенный в ход отчёт своего сообщения не даёт. Снять отчёт наугад нельзя: если он ещё
   придёт, он пропадёт вместе со старым процессом. Поэтому сообщение человека в этом редком случае по-прежнему ждёт до 30 с. `session.ts` не менялся.

Выбор самого глубокого checkout-а в `run-approval.ts` считается по приведённой длине, и это важно: git на macOS может напечатать основной checkout разложенным,
а worktree приведённым. Test в `auto-approve-run.test.ts` держит этот случай на настоящем git: `git commit` в worktree со своим `core.hooksPath` ждёт ответа
владельца, `rm` в папке его hooks запрещён.

Не проверялось: Windows и Linux локально, настоящий Claude Code, `gate fast` (по брифу его не запускали).
