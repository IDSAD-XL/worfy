# 01 — Guard: раздел незакоммиченной работы читает команду общим lexer-ом, `git stash clear` под запретом

Type: task
Status: done 2026-12-22T04:39Z
PR: #3248
Branch: audit-2026-12-21-w1/01
Blocked by: —
Source: [spec.md](../spec.md), раздел «Guard hook-а Harness», находки harness-hooks-1, harness-hooks-2, harness-hooks-3, harness-hooks-6, harness-hooks-7, harness-hooks-8

Кто: агент. Глубина review — `high`. Важность: HIGH (harness-hooks-1, подтверждена запуском guard-а), MED
(harness-hooks-2), LOW (остальные).

## Что происходит

`harness/hooks/guard.mjs` — `PreToolUse` hook Harness-а. Его раздел незакоммиченной работы запрещает команды, которые
стирают чужую работу: `git reset --hard`, `git checkout .`, `git stash pop` и подобные. Он режет команду грубо:

- `guard.mjs:193` — `segments` делит строку regex-ом по `;`, `&&`, `||`, `|` и переводу строки, не глядя на кавычки.
- `guard.mjs:253-258` (`inspect`) — сегмент режется по пробелам, и если первое слово не `git`, сегмент пропускается
  (`if (t[0] !== "git") continue`). `normalizeGit` (`:188-190`) снимает только `-C`, `-c`, `--git-dir=`, `--work-tree=`.
- Поэтому проходят формы, которые обычный агент пишет сам: `(cd x && git reset --hard)` (последнее слово `--hard)`),
  `env GIT_X=1 git reset --hard`, `if …; then git reset --hard; fi`, `git --no-pager reset --hard` (подкоманда
  читается как `--no-pager`), `bash -c "git reset --hard"`, `git -C "/a b" reset --hard` (путь с пробелом в кавычках).
- `guard.mjs:273-283` — у `git stash` запрещены `pop` и `drop`; `git stash clear` (стирает весь общий stack) проходит.
  `BARE` (`:281-282`) пропускает `git stash push` без `-m`: безымянная запись в общем stack-е.
- `guard.mjs:251` (`WIPES_ALL`) и `:260` — `git restore --staged .` (только снимает файлы со staging, ничего не стирает)
  запрещён; `git checkout -- :/` (корень репозитория) проходит.
- Ложный отказ: текст в кавычках режется как команда. `git commit -m "x; git stash pop is refused"` получает отказ.

Guard защищает от промахов агента, а не от враждебного агента (правило проекта о соразмерности защиты). Цель — формы,
которые агент правдоподобно пишет; `sudo`, имена команд в переменных и base64 — вне ticket-а.

## Что делаем

1. `inspect` идёт по словам из `lex(flattenHeredocs(cmd).flat)` (`lex` — `:1027`, `flattenHeredocs` — `:987`; раздел 2
   уже так делает, `:493`, `:577`). Скобки, `if`/`then`/`!`/`{` снимает `pastKeywords` (`:1003`), обёртки и значения их
   опций — `pastRunners` (`:373`). У `git` пропускаются глобальные опции так же, как в `gitPush` (`:2496-2505`), затем
   судится подкоманда. Скрипт `bash -c`/`sh -c`/`zsh -c` и `eval` читаются рекурсивно.
2. Ловушка: `pastWrappers`, `runOf` и `mergeCalls` из раздела 1 не вызывать — они читают константы верхнего уровня
   (`RUNS_NEXT`, `:1956`), которые к этому моменту ещё не инициализированы (комментарий `:331`).
3. `git stash clear` запрещён наравне с `pop` и `drop`. `git stash push` без `-m`/`--message` запрещён, как голый
   `git stash`.
4. `git restore --staged <path>` без `--worktree`/`-W` разрешён. `:/` и `:/.` добавлены в `WIPES_ALL`.
5. Текст внутри кавычек больше не судится как команда (приходит с пунктом 1).

Границы: раздел 1 и его вспомогательные функции. Merge guard (`pastWrappers`, `mergeCalls`) — ticket 24.

## Готово, когда

- [ ] Test: каждая форма — `(cd x && git reset --hard)`, `env A=1 git reset --hard`,
      `if true; then git reset --hard; fi`, `git --no-pager reset --hard`, `bash -c "git reset --hard"`,
      `git -C "/a b" reset --hard` — получает отказ (exit 2). До исправления они проходят: exit записан в PR.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-silent.test.sh` exit 0, 273 passed (exit 1 on the code before the change) · mac - · 30396f5c4eb3c174fca8b5f1f812aa45d5a6f586
  - evidence: review pass · PR #3223 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Test: `git stash clear` и `git stash push -u` без `-m` — отказ; `git stash push -m "tag"` — проходит.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-silent.test.sh` exit 0, 273 passed (exit 1 on the code before the change) · mac - · 30396f5c4eb3c174fca8b5f1f812aa45d5a6f586
  - evidence: review pass · PR #3223 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Test: `git restore --staged .` — проходит; `git checkout -- :/` — отказ.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-silent.test.sh` exit 0, 273 passed (exit 1 on the code before the change) · mac - · 30396f5c4eb3c174fca8b5f1f812aa45d5a6f586
  - evidence: review pass · PR #3223 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Test: `git commit -m "x; git stash pop is refused"` — проходит.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-silent.test.sh` exit 0, 273 passed (exit 1 on the code before the change) · mac - · 30396f5c4eb3c174fca8b5f1f812aa45d5a6f586
  - evidence: review pass · PR #3223 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Прежние случаи `guard-silent.test.sh` — без правки ожиданий; gate fast зелёный.

## Тесты

- `harness/hooks/tests/guard-silent.test.sh` — все пункты (extend; рядом с `:323-330`).

## Где в коде

- `harness/hooks/guard.mjs` — раздел незакоммиченной работы: `segments`, `normalizeGit`, `inspect`, `WIPES_ALL`, stash
- `harness/hooks/tests/guard-silent.test.sh` — test-ы раздела

## Итог

- Раздел 1 guard-а судит простые команды, которые даёт `firstOf` (общий `lex`, `pastKeywords`, `pastRunners`, рекурсия
  в `$( … )`, `-c` и `eval`); своих `segments` и `normalizeGit` больше нет. Все формы из ticket-а получают отказ.
- Отказ — это ответ `permissionDecision: "deny"` при exit 0, а не exit 2, как сказано в ticket-е: так guard отвечает во всех
  разделах.
- `git stash clear`, `git stash push` без сообщения, `git checkout -- :/` под запретом; `git restore --staged .` и текст в
  кавычках проходят. Неэкранированная подстановка в двойных кавычках (`"$(git reset --hard)"`) — отказ: shell её исполняет.
- Проверенные разрешённые формы — таблица `keeps` в `harness/hooks/tests/guard-silent.test.sh`. На 285 командах корпусов
  guard-pipe решения до и после совпали.
- Ветка — `audit-2026-12-21-w1/01`: имя `audit-2026-12-21/01` git не создаёт, пока есть ветка `audit-2026-12-21`.
- Скрипт в кавычках для `ssh`, `docker`, `podman`, `pwsh`, `powershell`, `cmd`, `wsl` и `fish` судится как команда: его
  исполняет shell. Прежний отказ остался, и теперь его получает и `ssh host "cd x && git reset --hard"`, который раньше
  проходил. Для остальных программ текст в кавычках — данные.
- `git restore --staged --work .` — отказ (сокращение `--worktree`). Тело heredoc-а с тегом `\EOF` или `'END-MD'` общий lexer
  теперь тоже вырезает, поэтому апостроф в нём не прячет следующую команду.
- Не менялось: `git stash -q` и `git stash -- <path>` проходят, `git stash -u -m <имя>` получает отказ, как раньше.
