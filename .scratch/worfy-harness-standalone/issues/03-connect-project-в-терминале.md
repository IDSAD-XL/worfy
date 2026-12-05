# 03 — `/worfy:connect-project` в терминале: факты сам, аккаунт GitHub; `profile-set` пишет `github.account`

Type: task
Status: done 2026-12-05T05:53Z
PR: #2654
Branch: worfy-harness-standalone/03
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», строка 03; «Проблема» (ручная вставка вывода, нет вопроса об аккаунте);
«Решения по реализации» («`/worfy:connect-project` в терминале»); истории 7, 8, 9; «Волны», Wave 1

Кто: агент. Глубина ревью — `medium`.

## Что происходит

Сделано частично (сверка с `main` 2026-12-04):

- `harness/skills/connect-project/SKILL.md:38` просит человека самому запустить `project-connect --facts` и вставить
  вывод: черновик собирается «Read, Glob and Grep only — never Bash» (строка 31).
- Строка 76 того же файла пишет `github.account` как `null`; про аккаунт skill не спрашивает.
- `harness/bin/profile-set --field github.account --set` по коду уже работает: поле с точкой разрешено, кроме `name`,
  `mode`, `schema`, `workflow.folder`, `workflow.pipeline`, объекта `workflow` целиком и имени внутри них (строки
  23–27). Test-а на это нет: в `harness/bin/tests/profile-set.test.sh` нет ни одного случая `github`.

## Что строить

1. Skill в терминале **сам запускает только читающий** `project-connect --facts`: исключение из правила «never Bash»
   ровно для этой команды.
2. Skill **спрашивает аккаунт GitHub**: предлагает аккаунты из `gh auth status`, выбранный пишет в черновик Profile-а
   как `github.account`.
3. Черновик и явное «да» человека перед записью остаются; режим Silent подключается так же.
4. Test на запись `github.account` через `profile-set`.

## Где в коде

- `harness/skills/connect-project/SKILL.md` — запуск `--facts` и вопрос об аккаунте
- `harness/bin/project-connect` — `--facts`
- `harness/bin/profile-set` — запись `github.account`
- `harness/bin/tests/profile-set.test.sh` — новый случай `github.account`
- `harness/bin/tests/project-connect.test.sh` — `--facts` только читает

## Готово, когда

- [ ] Shell test: `profile-set --field github.account --set <login>` пишет поле, `profile --field github.account`
      печатает его; повторная запись меняет значение.
  - evidence: test-run pass · `bash harness/bin/tests/profile-set.test.sh` exit 0 · mac - · 1939962bac28c84fc709e70d2a44b928460a1c18
  - evidence: test-run pass · `bash harness/bin/tests/profile-set.test.sh` exit 0 · mac - · 2be354d9ef4e0f2432944a15cb67be9b0fa7b846
  - evidence: review pass · PR #2654 · - - · a7a0206e8484a9a2497e8d4ee6b16c62c9fa39d9
- [ ] Shell test: `project-connect --facts` ничего не пишет ни в репозиторий, ни в Harness home.
  - evidence: test-run pass · `bash harness/bin/tests/project-connect.test.sh` exit 0 · mac - · 1939962bac28c84fc709e70d2a44b928460a1c18
  - evidence: test-run pass · `bash harness/bin/tests/project-connect.test.sh` exit 0 · mac - · 112d96d4104a986b1e0294e82e5ade6fda862c94
  - evidence: review pass · PR #2654 · - - · a7a0206e8484a9a2497e8d4ee6b16c62c9fa39d9
- [ ] Текст skill-а: `--facts` запускается самим skill-ом, аккаунт спрашивается из `gh auth status`, черновик и «да»
      перед записью остались; проверка текста skill-ов (`harness/bin/tests/skill-text.sh`) зелёная.
  - evidence: test-run pass · `bash harness/bin/tests/project-connect.test.sh` exit 0 · mac - · 1939962bac28c84fc709e70d2a44b928460a1c18
  - evidence: test-run pass · `bash harness/bin/tests/project-connect.test.sh` exit 0 · mac - · 112d96d4104a986b1e0294e82e5ade6fda862c94
  - evidence: review pass · PR #2654 · - - · a7a0206e8484a9a2497e8d4ee6b16c62c9fa39d9
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47473201585/job/145533840266 · ci - · a7a0206e8484a9a2497e8d4ee6b16c62c9fa39d9

## Итог

`/worfy:connect-project` в терминале больше не просит вставить вывод команды и спрашивает аккаунт GitHub:

- `harness/skills/connect-project/SKILL.md` — черновик по-прежнему собирается Read, Glob и Grep; исключений два, оба
  только читают и только в терминале: `--facts` и `gh auth status`. Раздел «Without `--draft-only`» начинается с двух
  шагов: skill сам запускает `project-connect --facts <folder>`, потом `gh auth status` и предлагает аккаунты
  `github.com`, которые хранит сам gh (`(keyring)` или путь к файлу настроек gh), и «none».
  Выбранный login идёт в черновик как `profile.github.account`, «none», нет `gh` или нет входа — `null`. Дальше без
  изменений: черновик показан (теперь и с `github.account`), `--check`, явное «да», запись, `profile`. Строка «Full и
  Silent проходят те же шаги» — Silent подключается так же. Правило `github.account` ушло из «Values you set without
  asking» в отдельный абзац: с `--draft-only` — `null` (аккаунт предлагает форма worfy), в терминале — выбор человека.
  В конце — как сменить аккаунт позже: `profile-set --field github.account --read`, затем `--expect … --set`.
- Часть `--draft-only` прямо говорит «Run no Bash, not even `--facts`»: draft Session worfy по-прежнему без Bash, и eval
  `connect-project-draft` (ни одной команды shell) остаётся верным.
- `harness/bin/project-connect` — только комментарий к `--facts`: в терминале его запускает сам skill. Код `--facts` не
  менялся: он уже только читал.
- `harness/bin/profile-set` не менялся: `--field github.account` уже писал поле. Тикет просил test, его нет — теперь есть.
- `harness/bin/tests/profile-set.test.sh` — раздел `--field github.account`: чтение без поля (`null`, `profile` — exit 4),
  отказ на `5`, `true`, массив и объект (`--set` и `--check`, файл и история не меняются), запись `demo-bot` (`profile`
  печатает его, остальные поля байт в байт, один commit с именем поля), повторная запись `other-bot` меняет значение,
  старый fingerprint — exit 5, `null` пишется как `null`.
- `harness/bin/tests/project-connect.test.sh` — `--facts` не пишет ничего: внутри `.git` каждого fixture-репозитория
  (каждый файл с hash, снимок до первого вызова и сравнение до первого `git status`), в Harness home (файлы, их hash,
  HEAD), под HOME (каждый файл с hash) и в папке над репозиториями; проверки текста skill-а через `skill-text.sh`: нет
  «paste» и «ask the user to run», оба исключения названы, терминальная часть запускает `--facts` с кодом выхода, часть
  `--draft-only` без Bash, порядок `--facts` → `gh auth status` → черновик → `--check` → «да» → запись, запрет
  `gh auth login|switch|logout` и `--show-token`, и они встречаются только в строке с «never», предложение только
  хранимых аккаунтов `github.com`, строка про Silent, `profile-set --field github.account`, одно правило
  `github.account`, с `--draft-only` — `null`.

Решено по ходу, где Ticket молчит:

- **Вторая читающая команда.** Тикет делает исключение из «never Bash» ровно для `--facts`, но вопрос об аккаунте требует
  `gh auth status`. Обе команды названы исключениями (ревью, раунд 1); `gh auth status` — отдельный шаг терминальной
  части, только чтение, без `--show-token`.
- **Какие аккаунты предлагать** (ревью, раунд 1): только `github.com`, которые хранит сам gh. Hook `gh-token-env.mjs`
  берёт token через `gh auth token -u <login>`, а он не знает login из `GH_TOKEN` или `GITHUB_TOKEN` и других host-ов.
  Аккаунт в файле настроек gh (не в keyring) тоже предлагается: `gh auth token -u` читает и его.
- **Аккаунт не переключается.** Skill не трогает глобальный аккаунт `gh` (`login`, `switch`, `logout` запрещены текстом):
  GH_TOKEN нужного аккаунта и так ставит hook `gh-token-env.mjs` по `github.account`.
- **«None» — допустимый ответ**: `github.account` `null`, и skill говорит, что тогда агенты работают под активным
  аккаунтом `gh`.
- **Feature page не правилась**: строка `connect-project` в `docs/features/skills-agents-and-hooks.md` («drafts a Profile
  … and writes them after confirmation») остаётся верной; раздел про Harness без приложения — тикет 09.
- Пункт `ci-ok` и полный `pnpm test` здесь не проверены: локально прогнаны `pnpm lint` и `pnpm typecheck` (exit 0) и
  test-ы затронутых модулей; `ci-ok` ждёт Orchestrator.
