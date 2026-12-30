# 594: Wave в Silent mode сохраняет свой итог, а land верно читает revert

Type: task
Status: open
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
- [ ] `harness/evals/lib/coverage.json` знает новый файл, если он появился.
- [ ] Страницы `skills-agents-and-hooks.md` и русская верны.
- [ ] CI PR-а зелёный.
