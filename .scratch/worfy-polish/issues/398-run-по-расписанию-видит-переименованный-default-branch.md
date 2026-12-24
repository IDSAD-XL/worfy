# 398 — Run по расписанию видит, что default branch на сервере переименован

Type: task
Status: claimed 2026-12-24T18:10Z
Branch: worfy-polish/398
Blocked by: 396
Source: чтение кода 2026-12-24, подтверждено красным test-ом на настоящем git (scan schedules, 4): worfy-orch/scans/sched/scan-sched-default-branch.test.ts

Кто: агент. Глубина review — `medium`.

## Что происходит

`main` на сервере переименован, локальный `origin/HEAD` указывает на старое имя. Каждый run по расписанию стартует с устаревшей локальной ветки, а в истории стоит «offline», хотя сеть есть:
`src/main/schedules/run.ts` верит `origin/HEAD` и считает любой неудачный fetch отсутствием сети.

## Что делаем

- Сервер ответил, что такой ветки нет: run спрашивает у него настоящий default branch (`git ls-remote --symref origin HEAD`) и стартует с него. Настройки репозитория человека не меняются.
- Не узнал: run кончается ошибкой с именем ветки, а не работой на старом коде. «offline» остаётся только для отсутствия сети. Ответ git узнаётся не по английским словам одним: язык git может быть любым.
- Базовую ветку из Profile (`worktree.base`) run по расписанию не берёт; этот ticket этого не меняет (решение Orchestrator-а 2026-12-24, вопрос ниже).

## Готово, когда

- [x] Test-ы на настоящем git: переименование, нет сети, отказ в доступе; красные без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-worktree.test.ts test/contract/schedule-several-repositories.test.ts --repeats 9` exit 0; 12 new tests red on the old run.ts · mac - · 8c47d5b3bfdb83c5f1f21576edd330b29e63e531
- [x] Прежние test-ы Schedules зелёные, mutant-ы красные. `docs/features/schedules.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs schedule vendor-homes-readers no-rmsync effect-cleanup-rule no-github-git` exit 0; 21 of 22 mutants red, one equivalent · mac - · 8c47d5b3bfdb83c5f1f21576edd330b29e63e531
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/schedules/run.ts`
- `docs/features/schedules.md`
- `src/main/schedules/reach.ts` (новый)

## Вопрос владельцу

Должен ли run по расписанию стартовать с ветки, которую называет Profile (`worktree.base`)? Сейчас он берёт default branch `origin` и Profile не читает; ticket раньше
предполагал обратное. Если да:

- у Project-ов, где Profile называет другую ветку (например `origin/develop`), база run-ов сменится вместе с Update;
- нужен Amendment к ADR-0118 и правило для нескольких репозиториев: их ветки называет `layout.repos.<repo>.default_branch`;
- каждый старт run-а ещё раз запускает script `profile`;
- названной ветки на сервере нет — ошибка с её именем, без подмены.

Предложение: сделать отдельным ticket-ом. Человек, который назвал ветку в Profile, ждёт её и здесь. Код в этом PR не написан.

## Итог

- **Ветку на сервере переименовали** — run стартует с новой, самой свежей, и в истории нет «offline». Если `git fetch` не удался, worfy один раз спрашивает сервер (`git ls-remote --symref origin HEAD
  refs/heads/<ветка>`, `startOf` в `src/main/schedules/run.ts`). `origin/HEAD`, config и локальные ветки человека не меняются. Обычный run лишнего запроса не делает.
- **Причину сбоя worfy узнаёт без слов git.** Код выхода у git один и тот же и без сети, и при отказе. Поэтому после молчания сервера worfy сам открывает к нему TCP-соединение
  (`src/main/schedules/reach.ts`): до 10 секунд, данных не посылает. Имя из ssh config переводит в адрес `ssh -G`.

| Случай | Что делает run |
| --- | --- |
| Сервер ответил, ветки нет | старт с его default branch |
| Сервер ответил, ветка есть | fetch ещё раз; снова сбой — Error с именем ветки |
| Сервер ответил, ветки нет и default branch не назван | Error с именем ветки |
| Сервер на месте, но не ответил git: отказ в доступе, репозитория там нет, сбой сервера | Error с именем ветки и причиной от git |
| До сервера не дойти: нет сети, нет такого имени, никто не слушает | старт с локальной ветки, «offline» |
| `origin` — папка на диске, и её нет (диск не подключён) | как без сети |
| У репозитория нет `origin` | как раньше: локальная ветка, «offline» |

В Project-е с несколькими репозиториями то же делает каждый; Error называет репозиторий.

Что стоит знать:

- Отказ в доступе раньше давал run на старом коде с «offline», теперь это Error, а три подряд ставят Schedule на паузу.
- Proxy (`http.proxy`, `ProxyJump`) проверка не проходит: отказ за proxy читается как «offline».
- Ветка, которая перестала быть default, но на сервере осталась, базой и остаётся: fetch её удаётся, и сервер не спрашивают.
- Подсказка у «offline» в истории говорит «git fetch failed»: это по-прежнему верно.

Проверено: 39 файлов test-ов (все `schedule*` и test-ы исходников, 1141 test), `pnpm typecheck` и `pnpm lint`, exit 0; два изменённых файла с `--repeats 9`, exit 0. На прежнем коде 12 новых test-ов красные.
22 mutant-а: 21 красный, один эквивалентен (сервер без ветки и без default branch: без отдельной проверки ошибку с именем ветки даёт следующий fetch). Отказ в доступе проверен на серверах этой же
машины: http с ответом 403 и ssh-замена, которая завершается как отказ. Настоящий GitHub и настоящая потеря Wi-Fi не проверялись. gate fast не запускался: полный run делает CI.
