# 03 — `/worfy:connect-project` в терминале: факты сам, аккаунт GitHub; `profile-set` пишет `github.account`

Type: task
Status: claimed 2026-12-05T02:56Z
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
- [ ] Shell test: `project-connect --facts` ничего не пишет ни в репозиторий, ни в Harness home.
- [ ] Текст skill-а: `--facts` запускается самим skill-ом, аккаунт спрашивается из `gh auth status`, черновик и «да»
      перед записью остались; проверка текста skill-ов (`harness/bin/tests/skill-text.sh`) зелёная.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
