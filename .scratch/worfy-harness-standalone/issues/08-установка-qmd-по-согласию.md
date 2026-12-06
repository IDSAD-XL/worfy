# 08 — Установка qmd по согласию без приложения; её шаг в CI job

Type: task
Status: done 2026-12-06T19:17Z
PR: #2726
Branch: worfy-harness-standalone/08
Blocked by: 02, 07
Source: [spec.md](../spec.md), «Ticket-ы», строка 08; «Проблема» (qmd только в приложении); «Решения по реализации»
(«qmd»); «Решения по test-ам» (contract test-ы, шаги в CI job); истории 5, 6; «Волны», Wave 2

Кто: агент. Глубина ревью — `medium`.

До старта: trail этого Ticket-а получает `.github/workflows/ci.yml` отдельным docs PR-ом с отметкой `owner` (кнопка
«Allow verification change»): workflow CI — путь проверок, без такой записи его Subagent-у править нельзя, и `land` PR
не вольёт.

## Что происходит

- qmd (локальный поиск по документам Project-а) ставит только приложение: `src/main/harness/qmd.ts:10-25`, версия
  закреплена, файл согласия на скачивание моделей. `harness/skills/qmd/SKILL.md:56-64` говорит агенту, что qmd ставит
  worfy.
- Collections Harness уже добавляет сам: `harness/bin/qmd-collections`.
- Ticket 07 даёт скрипт проверки машины; Ticket 02 — CI job.
- Ticket-ы, которые пишут в `~/.claude`, проверяются в песочнице: `HOME` и `CLAUDE_CONFIG_DIR` во временной папке.

## Что строить

1. **Установка qmd** скриптом `machine-check` или соседним — только после вопроса о скачивании моделей: закреплённая
   версия (та же, что в приложении), файл согласия, collections через `qmd-collections`.
2. **Без согласия** Harness работает на grep и прямо говорит, что поиск идёт grep-ом; `harness/skills/qmd/SKILL.md`
   больше не говорит, что qmd ставит только worfy.
3. **Шаг в CI job** Ticket-а 02: установка без скачивания моделей и проверка, что без qmd Harness отвечает grep-ом.

## Где в коде

- `harness/bin/qmd-install` — новый скрипт установки (или раздел `harness/bin/machine-check`)
- `harness/bin/qmd-collections` — collections
- `harness/lib/qmd-common.cjs` — общий код qmd
- `harness/skills/qmd/SKILL.md` — кто ставит qmd
- `src/main/harness/qmd.ts` — закреплённая версия и файл согласия приложения
- `harness/bin/tests/qmd.test.sh`, `harness/bin/tests/qmd-collections.test.sh` — новые случаи
- `.github/workflows/ci.yml` — шаг qmd в CI job «Harness без приложения» Ticket-а 02 (путь проверок: PR ждёт
  отметку `owner`, кнопка «Allow verification change»)

## Готово, когда

- [ ] Shell test в песочнице: без согласия qmd не ставится и модели не качаются; с согласием ставится закреплённая
      версия, пишется файл согласия, collections добавлены. Test не запускает настоящий qmd
      (`harness/bin/tests/no-real-qmd.sh`).
  - evidence: test-run pass · `bash harness/bin/tests/qmd.test.sh` exit 0 (123 passed), `bash harness/bin/tests/qmd-collections.test.sh` exit 0 (52 passed) · mac - · b62a0334d53aecc2722647d52e76fd3541d882a1
  - evidence: review pass · PR #2726 · - - · e58414b3be9e8f2462748a64d1ffbfc566435262
- [ ] Shell test: без qmd поиск Harness идёт grep-ом и говорит об этом.
  - evidence: test-run pass · `bash harness/bin/tests/qmd.test.sh` exit 0 (section 9: qmd-install --no, qmd-mcp exit 3 and 127 name the grep fallback) · mac - · b62a0334d53aecc2722647d52e76fd3541d882a1
  - evidence: review pass · PR #2726 · - - · e58414b3be9e8f2462748a64d1ffbfc566435262
- [ ] Шаг qmd в CI job «Harness без приложения» зелёный на Linux, macOS и Windows.
  - evidence: review pass · PR #2726 · - - · e58414b3be9e8f2462748a64d1ffbfc566435262
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47646141789/job/146082989660 · ci - · e58414b3be9e8f2462748a64d1ffbfc566435262

## Итог

- `harness/bin/qmd-install` — новый скрипт Node (рядом с `machine-check`, а не его раздел: `machine-check` только
  читает). Без ключа печатает вопрос: закреплённую версию (`npm install -g @tobilu/qmd@2.8.3`), модели с размером
  каждой и суммой, папку моделей и три ответа; ничего не запускает и не пишет, exit 3. `--yes [<profile>...]` —
  проверка node (22.14+, `nodeTooOld`), `npm install -g` закреплённой версии, если qmd ещё нет; `qmd pull` с моделями
  `qmd-mcp` (русская модель, когда у какого-то Profile-а `language.docs: ru`); файл согласия `qmd-models` —
  `downloaded` и модели из вывода `qmd pull`; потом `qmd-collections` для каждого названного Profile-а.
  `--yes --no-models` — qmd без моделей, ответ `skipped`. `--no` — ничего не ставит и прямо пишет, что поиск
  Harness идёт grep-ом. Exit: 0 — готово или «нет», 1 — шаг не прошёл, 2 — ошибка вызова, 3 — ответа нет.
- Сначала красные: 13 из 15 новых проверок в `qmd.test.sh` (раздел 9), 3 из 4 в `qmd-collections.test.sh` и сверка
  версии в `test/contract/harness-qmd.test.ts`. Две проверки `qmd-mcp` без qmd были зелёными сразу: это поведение уже было,
  проверки привязывают его к пункту 2. Test-ы ставят подставной npm (`QMD_INSTALL_NPM`), который кладёт подставной
  qmd в глобальную папку npm (`QMD_NPM_PREFIX`); `no-real-qmd.sh` убирает настоящий qmd с PATH; HOME, Harness home и
  `CLAUDE_CONFIG_DIR` — во временной папке test-а.
- **Один источник версии.** Скрипт из `harness/` не может читать `src/main` (plugin ставится без приложения), а
  приложение не тянет файлы plugin-а (довод Ticket-а 07). Поэтому `QMD_PACKAGE`, `QMD_VERSION` и размеры моделей
  лежат в `harness/lib/qmd-common.cjs`, а contract test сверяет их с `src/main/harness/qmd.ts`. Шаг CI берёт версию
  из `qmd-common.cjs`, без числа в `ci.yml`.
- Выбор, где Ticket молчит:
  - вопрос задаёт сам скрипт, но не ждёт ввода: ответ — ключ. Агент передаёт ответ человека; интерактивного запроса
    в терминале нет (его не проверить shell test-ом и он повис бы у агента);
  - `--no` не пишет файл согласия: без ответа `downloaded` `qmd-mcp` и так не стартует, а `skipped` затёр бы
    прежнее согласие;
  - другой qmd уже стоит — предупреждение, без переустановки (как в приложении);
  - без названного Profile-а collections не добавляются, скрипт говорит, какой командой их добавить.
- Шаг CI «Install qmd with qmd-install and no models; without qmd the Harness answers with grep» — последний в job
  `harness-standalone`. HOME, `USERPROFILE`, Harness home и глобальная папка npm (`npm_config_prefix`) — под
  `runner.temp`. До установки: `qmd-install --no` говорит про grep, `qmd-mcp` с ответом `downloaded` не находит qmd
  (exit 127) и называет grep. Потом `qmd-install --yes --no-models` ставит настоящий qmd из npm без моделей, ответ
  `skipped`, и `qmd-mcp` снова называет grep (exit 3, нет согласия на модели). Шаг ставит настоящий qmd из npm —
  локально он не запускался (сеть и настоящий qmd запрещены брифом); зелёный шаг на трёх ОС доказывает CI на head PR.
- Вне trail-а: `test/contract/ci-workflow.test.ts` (его проверка списка `run:` job-а падала от нового шага; добавлена
  проверка шага), `test/contract/harness-qmd.test.ts` (сверка версии — по брифу), `harness/evals/lib/coverage.json`
  (новый скрипт `bin/` обязан быть в карте), `harness/README.md` и `docs/features/harness.md` (новый скрипт и шаг CI).
- Mutation testing, 5 mutant-ов, все красные: без ответа ставит (7 проверок `qmd.test.sh`); `--no-models`
  игнорируется (1); русская модель не выбирается (2); collections первого Profile-а не добавляются
  (`qmd-collections.test.sh`, 1); версия в `qmd-common.cjs` 2.8.4 (contract test). После возврата всё зелёное.
- Не проверено здесь: Windows (shell test-ы идут там в CI); весь `pnpm test` и gate fast не запускались (бриф).
  Комментарий в заголовке `harness/bin/qmd-mcp` («файл согласия пишет приложение») не обновлён: файла нет в trail-е.
