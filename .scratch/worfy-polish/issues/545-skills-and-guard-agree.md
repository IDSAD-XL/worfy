# 545: Skills и guard не противоречат друг другу

Type: task
Status: done 2026-12-28T08:55Z
PR: #3590
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, чтение кода, head `17d054100`

Кто: агент. Глубина review — `high`. Номера строк — по этому head.

## Что получает человек

Autopilot сохраняет Wave brief, PR с итогом аудита открывается, Gate queue вливает PR, который сама перебазировала. Команда, которую велит skill, не получает отказ от worfy же.

## Что делаем

1. **[med]** `wave-brief --save <run folder>`: файл пишет скрипт и только внутрь `runs/<project>/`; `epic-wave/step-5-report.md` зовёт его. Папка `runs/` целиком остаётся закрытой: там отметки review.
2. **[med]** `continuous-audit`: `git push -u origin` перед `gh pr create`; третий аудит за день получает `-3`.
3. **[med]** `gate-queue` с `workflow.ci: "pr"`: после rebase отметка `review` переносится, только если diff PR-а тот же и на прежнем head стоял `success`; иначе новый review.
4. **[med]** `overnight-fix-loop`: при `ci: "pr"` сказано, кто и как вливает утренний PR.
5. **[low]** Вердикты и причины с backtick-ами идут файлом (`--body-file`, `-F`) в `epic-wave` и `max-review`.
6. **[low]** Путь к контракту Profile в трёх skill-ах — тот, что есть в plugin-е.

Guard не ослабляется: ни один protected area не открывается целиком. Каждая команда записи из `step-5` проверена test-ом guard-а с `WORFY_UNATTENDED=1`.

## Готово, когда

- [ ] Каждый взятый пункт: test, красный без исправления. Пункт, который test-ом не подтвердился, назван в «Итоге» с причиной.
  - evidence: test-run pass · `bash harness/bin/tests/skill-commands.test.sh` exit 0 · mac - · 51fa7e4147f3aca36329f4e4af4d2b8e017697b7
  - evidence: test-run pass · `bash harness/hooks/tests/guard-skill-commands.test.sh` exit 0 · mac - · 51fa7e4147f3aca36329f4e4af4d2b8e017697b7
  - evidence: test-run pass · `bash harness/bin/tests/land-carry-review.test.sh` exit 0 · mac - · 51fa7e4147f3aca36329f4e4af4d2b8e017697b7
  - evidence: review pass · PR #3587 · - - · 6536c966a73f1c9e41ab1e214fbe02a0441a0642
- [ ] Страницы docs/features говорят новое поведение.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 51fa7e4147f3aca36329f4e4af4d2b8e017697b7
  - evidence: review pass · PR #3587 · - - · 6536c966a73f1c9e41ab1e214fbe02a0441a0642
- [ ] CI PR-а зелёный.

## Где в коде

- `harness/bin/wave-brief`, `harness/bin/land`
- `harness/skills/epic-wave/` (`step-2-dispatch.md`, `step-3-verification-gate.md`, `step-3-findings-and-rework.md`, `step-4-order-deploy-and-documents.md`, `step-5-report.md`)
- `harness/skills/continuous-audit/SKILL.md`, `gate-queue/SKILL.md`, `overnight-fix-loop/SKILL.md`, `max-review/SKILL.md`, `tickets-to-tasks/SKILL.md`, `ship-ticket/step-8-pr-and-ci.md`
- `harness/bin/tests/skill-commands.test.sh`, `harness/bin/tests/land-carry-review.test.sh`, `harness/hooks/tests/guard-skill-commands.test.sh`

## Итог

Все шесть пунктов подтвердились: новые test-ы красные на прежних текстах skill-ов.

1. **Wave brief.** `wave-brief --save <run folder>` принимает только папку запуска Wave этого Epic-а: `runs/<project>/<epic>-wave-<time>`. Другая папка или symbolic link — exit 2, ничего не записано. Файл заменяется целиком. Guard и список protected areas не изменены: перенаправление, `tee`, `cp` и Write туда по-прежнему получают отказ.
2. **Аудит.** Ветка отправляется до `gh pr create`. Имя дня — первое свободное из `audit-<date>`, `-2`, `-3`: смотрятся ветки здесь и на origin, папка Epic-а и папка worktree. Тот же пропуск push-а был в `ship-ticket`, шаг 8, исправлен и он.
3. **Gate queue.** У `land` новая форма: `land --carry-review <N> --from <old head> --to <new head>`. Она переносит отметку по правилу, которым `land` уже пользовался в своём проходе: на прежнем head был `success`, diff вне tickets root совпадает побайтно, у нового head своей отметки нет, и он сейчас head этого PR на GitHub. Отметки `check/<name>` не переносятся. Не перенесена — новый head получает своё ревью. Второе сравнение diff-ов в тексте skill-а разошлось бы с первым.
4. **Утренний PR.** При `workflow.ci` `pr` его вливает человек на GitHub: отметка `review` принадлежит Ticket-у, а у ночи Ticket-а нет. При `batch` вливает Session после «yes».
5. **Тексты с backtick-ами.** Вердикты, причины и замечания пишутся в файл, команда берёт его: `--body-file`, `-F`, а у `ticket block`, где такого ключа нет, — `"$(cat <file>)"`: подставленный текст shell второй раз не выполняет. Каждый такой файл — одна строка, замечания соединены `; `: список `ticket block` не берёт, и Ticket остался бы claimed без вопроса.
6. **Контракт Profile.** Skill-ы называют `profiles/README.md` plugin-а. `~/.claude/profiles` остался в `qmd`: там это поиск прежнего места Profile, а не ссылка на контракт.

### Review, раунд 1

- **Список вместо строки.** `epic-wave` и `max-review` велели писать замечания в файл, не говоря об одной строке. Теперь говорят, команда показывает exit code, а test зовёт настоящий `ticket block`: два замечания в строке проходят, список получает отказ.
- **`land --carry-review`.** Отказ GitHub записать отметку и head, который git не получил, — exit 2, а не «нужно новое ревью». Причина больше не называет state file.
- **Wave brief** без decision log называет папку своей Wave, а не прошлой.
- **Gate queue** запускает перенос всегда: при том же head команда говорит, есть ли отметка.
- **Блок на владельца** (`epic-wave`, раздел 2) берёт причину, вопрос, варианты и действие из файлов.
- **Test guard-а** читает все skill-ы, а не список: 256 команд из 51 файла. Команда-ожидание проходит только в фоне, и её файл обязан это сказать; одно такое место (`step-4-land.md`) дописано.

Commit Workflow folder в Silent mode, которому guard отказывает, старше этого изменения: для него отдельный Ticket.

**Подозрения из отчёта, которые не взяты:** общая рабочая папка у implementer-ов ночи, `rmdir "$L"` в цикле, `gh pr merge --delete-branch` при открытом worktree, `commit -m "<message>"` в `pr-fix`. В Ticket-е их нет, test-ом они не проверены.

**Чего test-ы не видят:** слушается ли модель текста. Команды из текстов проходят guard и выполняются на stand-in-ах `gh` и локальном bare origin; настоящий GitHub, Windows и платные evals не запускались.
