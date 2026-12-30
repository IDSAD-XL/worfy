# 594: Wave в Silent mode сохраняет свой итог, а land верно читает revert

Type: task
Status: done 2026-12-30T05:31Z
PR: #3666
Blocked by: None — can start immediately
Source: остатки review 545 и 538 (строки перечитать перед правкой)

Кто: агент. Глубина review — `medium` (guard и merge).

## Что случилось

- Silent mode: последний шаг Wave — commit в Workflow folder. В `harness/skills/epic-wave/step-4-order-deploy-and-documents.md` он написан как `git -C "$W" add … && git -C "$W" commit`, guard не может узнать, что лежит в `$W`, и отказывает. Итог Wave остаётся без commit-а.
- `harness/bin/land` (около `:534`): любой revert между merge-ами должен назвать commit, который читается; иначе land говорит непонятное. Сказать «закройте Ticket руками» или сравнить обратный patch.
- `land` (около `:575`): переименованный файл читается как потерянный.
- `land` (около `:558`): `Reverts <repo>#<N>` не читается, а `This reverts commit` засчитывается и посреди строки.
- `harness/bin/tests` или `harness/hooks/tests/guard-skill-commands.test.sh`: сверить число shell-блоков в skill-ах с числом прочитанных, чтобы непрочитанный блок был виден.

## Что получает человек

Wave в Silent mode оставляет свой итог сохранённым. Merge не останавливается из-за переименованного файла и правильно узнаёт отменённую работу.

## Решения

- Guard не ослабляется. Меняется команда в skill-е: например, маленький script Harness-а, который сам узнаёт Workflow folder, проверяет, что это отдельный репозиторий, и делает commit без push.
- Тексты skill-ов: блок ```bash короче 8 000 знаков; файл рядом со SKILL.md называется через `${CLAUDE_PLUGIN_ROOT}`. Harness не называет Ticket-ы worfy и пути её исходников.

## Готово, когда

- [ ] Test на каждый пункт, красный без исправления; команда из skill-а проходит через настоящий guard.
  - evidence: test-run pass · land-base, skill-blocks, guard-skill-commands and every other .test.sh that names a changed file, 32 vitest files: exit 0 (guard-pipe and guard-cache with WORFY_MEMORY_GB=48:40); the old land and the old skill text red, 15 mutants red · mac - · fc495ade3068880786c7b6b317330a06fce2aaaa
  - evidence: test-run pass · after the review: skill-blocks, land-base, plugin-neutral, guard-skill-commands .test.sh exit 0; three new cases of workflow-commit red before the fix · mac - · 0a5eef96f0fce8b043aeb4a42633c51d6f9bdb02
  - evidence: review pass · PR #3664 · - - · 8dfb921d7353ef90da35be25539f0415c32baa3e
- [ ] `harness/evals/lib/coverage.json` знает новый файл, если он появился.
  - evidence: test-run pass · `harness-evals.test.ts harness-evals-run.test.ts` exit 0 · mac - · fc495ade3068880786c7b6b317330a06fce2aaaa
  - evidence: review pass · PR #3664 · - - · 8dfb921d7353ef90da35be25539f0415c32baa3e
- [ ] Страницы `skills-agents-and-hooks.md` и русская верны.
  - evidence: commit pass · fix: the commit of a Silent wave passes the guard, and land reads a revert and a renamed file · - - · fc495ade3068880786c7b6b317330a06fce2aaaa
  - evidence: review pass · PR #3664 · - - · 8dfb921d7353ef90da35be25539f0415c32baa3e
- [ ] CI PR-а зелёный.

## Итог

Подтвердились все пять пунктов.

1. **Итог Wave в Silent mode.** Новый script `harness/bin/workflow-commit [-C <dir>] -m <message>`. Папку он берёт из Profile, а не из аргумента, и делает commit
   только в отдельном git-репозитории. Checkout репозитория Project-а или его worktree, Full mode, отказ git — exit code 1 с причиной; нечего сохранять
   или папка не репозиторий — 0; Profile не прочитан — 2. Push в нём нет. Skill `epic-wave` зовёт его вместо `git -C "$W" commit`. `guard.mjs` не менялся:
   test даёт настоящему guard-у обе команды в Silent Project-е, новая проходит, прежняя по-прежнему получает отказ.
2. **Revert, чей commit не прочитать.** Сделаны оба пути. Сначала `land` сравнивает обратное изменение самого revert-а с известными: так узнаются и
   отменённая работа, и revert этого revert-а после rebase. Не совпало, а файлы те же — PR ждёт, причина называет commit и велит посмотреть основную
   ветку и закрыть Ticket руками. Revert в других файлах больше ничего не останавливает.
3. **Переименованный файл** считается тем же файлом: `land` идёт по переименованиям от изменения до head-а. Переименованный и потом удалённый — по-прежнему потерян.
4. **Слова revert-а** читаются только с начала строки: `This reverts commit <SHA>` (и короткий SHA, как пишет `git revert --reference`) и
   `Reverts <repo>#<N>` кнопки GitHub, commit PR-а называет `gh`. Те же слова посреди строки — цитата.
5. **Счёт блоков.** `guard-skill-commands.test.sh` считает shell-блоки по открывающим строкам, отдельно от того, как сам их читает, и называет файл, где числа
   расходятся. Сейчас прочитаны все.

`harness/evals/lib/coverage.json`: script записан как не покрытый — demo Profile работает в Full mode, и ни один case не доходит до документов Wave.

Из qmd: ADR-0115 (что держат guard и `land`), Ticket 538 (правило «правка попала в основную ветку»), Ticket worfy-harness/22 и 34 (Silent mode и guard следов).

Замечено, не сделано:
- Skill `owner-check` в Silent mode просит сделать commit в Workflow folder словами, без команды. Агент с `git -C "$W"` получит тот же отказ; `workflow-commit` подошёл бы и там.

Известные пределы:
- `workflow-commit` в папке над несколькими репозиториями без `.gitignore` берёт в commit всё, что там лежит, а репозитории — как ссылки. Так делал и прежний текст skill-а.
- `land`: файл PR-а переименовали и в том же commit-е переписали больше чем наполовину, потом сняли revert-ом с нечитаемым SHA — работа будет считаться попавшей в основную ветку.

После review (шесть находок low):
- `workflow-commit` запускает и `profile` без переменных git чужого hook-а: `GIT_DIR` другого Project-а выбирал его Workflow folder.
- Неразрешённый конфликт в Workflow folder — exit code 1 с именами файлов; раньше commit закрывал чужой merge вместе с метками конфликта.
- «Нечего сохранять» решается по тому, что попало в index, а не по `git status`: правка внутри вложенного репозитория больше не даёт отказ.
- Фраза о patch id двоичных файлов была неверна и убрана; два предела выше записаны.

Не проверено: Windows, настоящий `gh`, `gate fast`, CI.
