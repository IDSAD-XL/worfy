# 02: Формат recipe, `check-recipe` и строка `check:`

Type: task
Status: done 2026-12-31T09:37Z
PR: #3721
Blocked by: 01
Source: [spec.md](../spec.md), «Что лежит в recipe»; «Кто готовит проверку»; «Слова»; «Риски»

Кто: агент. Глубина review — `medium` (две копии разбора и тексты skill-ов). Номера строк — по main `71e350647`.

## Что получает человек

На экране пока ничего. Implementer кладёт рядом с Ticket-ом файл: что открыть для ручного пункта и куда смотреть. Сломанный файл виден до PR.

## Что строить

### 1. Файл

`<Tickets root>/<epic>/checks/<NN>-<item>.json`; в Silent mode корень — Workflow folder. Разбор — zod в `src/shared/acceptance/recipe.ts` и вторая копия в
`harness/lib/recipe.cjs`, как у Evidence.

| Поле | Правило |
|---|---|
| `version` | `1`; другое число — «not supported yet», а не поломка |
| `item` | 16 hex: hash текста пункта (`src/main/acceptance/sent-store.ts:41`, `harness/lib/evidence.cjs:236`) |
| `title` | одна строка, до 120 знаков |
| `place` | `text`, `pictures`, `app`; `page` и `terminal` заняты |
| `cannot` | вместо `place`: `machine`, `account`, `time`, `system`, `live`; рядом `why`, до 200 знаков |
| `open` | по `place`, таблица ниже |
| `look` | от 1 до 3 пар `do` и `see`, каждая до 200 знаков; не нужны при `cannot` |
| `prepared` | до 5 строк по 200 знаков |
| `not_real` | обязателен у `pictures` и `app` |
| `data` | только у `app`: папка внутри `checks/`, до 50 файлов и 2 МБ |
| `written_for` | commit, 7–40 hex |

| `place` | `open` |
|---|---|
| `text` | `{ "from": "spec" }`, `{ "from": "ticket", "ticket": 5 }` или `{ "from": "adr", "adr": 127 }`, у всех `section` — заголовок дословно; для строки «Владелец принял Epic» — `{ "from": "epic" }` без `section` |
| `pictures` | `{ "files": [{ "path": "../evidence/x-light.png", "theme": "light" }] }`, от 1 до 4; путь только внутри `evidence/` Epic-а, правило `evidenceFileOf` (`src/shared/workflow/evidence.ts:60`) |
| `app` | `{ "view": … }` из закрытого перечня `ShellView` (`src/renderer/shell/Toolbar.tsx:27`) или `settings`; у `session` — ещё `session`, её заголовок |

- Незнакомое поле — ошибка: опечатка в `not_real` не должна пройти молча. Файл до 64 КБ.
- Полей с командой нет. `data` и `path` — относительные, без `..` наружу, без `\`, `:` и символических ссылок.

### 2. Строка `- check: ../checks/11-2.json`

- Обе копии разбора читают её у ближайшего пункта выше: `src/shared/workflow/evidence.ts:215-231` и `harness/lib/evidence.cjs:200-216`. В `EvidenceItem` —
  необязательное поле `check`: путь или нет поля. Старая worfy на Linked machine его не знает и не должна сломаться.
- Текст пункта и его hash не меняются. В копии Harness-а строка сдвигает `end` пункта, как `needs:`: `ticket evidence` пишет после неё.
- Путь не той формы или вторая строка `check:` **не попадают** в `errors`: иначе верно доказанный пункт стал бы «unreadable evidence line». О них
  говорит `check-recipe`.

### 3. `harness/bin/check-recipe`

`check-recipe [<epic>] [--changed] [--json]`. Без модели и сети, одинаково на macOS и Windows. Exit 0 — чисто, 1 — находки, 2 — не смог проверить.

| Находка | Когда |
|---|---|
| форма | поле, длина, перечень; строка на каждую ошибку |
| `not supported yet` | `page`, `terminal`, `version` не 1 |
| hash | текст пункта другой: recipe устарел. У пункта с `[x]` — не находка |
| нет файла | снимка, папки `data`, Ticket-а, ADR |
| раздел | заголовка нет или их два; правило `findSection` (`src/shared/workflow/section-edit.ts:88`), копия в Harness |
| связь | recipe без строки `check:`; `check:` без файла; имя файла не того пункта; пункт не ручной |

`--changed` берёт файлы ветки, как `evidence-check --changed`. Личные данные в JSON ловит сам `evidence-check`: `checks/` лежит в Tickets root.

### 4. Правила в skill-ах

- `harness/skills/to-tickets/SKILL.md:65` — к правилу «один шаг — один пункт»: шаг, который видно без живой модели, аккаунта и второй машины, получит recipe.
- `harness/skills/ship-ticket/step-6-manual-gui-checks.md` — главный текст. Сначала правило 2026-12-09: доказанный test-ом пункт recipe **не получает**, его
  закрывает Delegated check. Остальным implementer пишет recipe или честное `cannot` и до PR запускает `check-recipe --changed`.
- `harness/bin/TICKETS.md`, «Evidence» — формат. `CONTEXT.md` — слова Check recipe и Check place.
- Тексты нейтральны к проекту (`harness/bin/tests/plugin-neutral.test.sh`): `app` описан как «копия самого worfy».

## Чего здесь нет

- Чтения recipe-ов приложением и экрана — Ticket 03. Переноса `check:` в rework — 04. Настоящих recipe-ов — 05. Запуска `app` — 06.
- `check-recipe` не идёт в CI отдельным job: его запускает implementer, а форму держат test-ы.

## Где в коде

- `src/shared/acceptance/recipe.ts`, `harness/lib/recipe.cjs`, `harness/bin/check-recipe`, `harness/bin/tests/check-recipe.test.sh`,
  `harness/bin/tests/fixtures/recipe/`, `test/contract/recipe-rules-agree.test.ts` (новые)
- `src/shared/workflow/evidence.ts`, `src/shared/workflow/types.ts` (`evidenceItemSchema`), `harness/lib/evidence.cjs`
- `test/contract/evidence-rules-agree.test.ts`, `harness/bin/tests/fixtures/evidence/`; `harness/README.md`, `docs/features/evidence.md` и `ru/evidence.md`
- Ticket 08 может идти в то же время и правит `docs/features/acceptance.md` и skill `owner-check`: их здесь не трогай.

## Готово, когда

Каждый test красный без своего изменения; в «Итог» — какой mutant это показал.

- [ ] Contract test: общие fixture-ы Evidence со строкой `check:` читаются обеими копиями одинаково; текст, hash и состояние пункта те же, что без неё.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/evidence-rules-agree.test.ts` exit 0 · mac - · d6b4699bd24eb644c559d32777b303b772fb47c8
  - evidence: review pass · PR #3714 · - - · 48b65e5d0eeb642c3a2636f09e6a4f61e47f4083
- [ ] Contract test: общие fixture-ы recipe — верные и по одной на каждую находку — дают один ответ в `recipe.ts` и `recipe.cjs`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/recipe-rules-agree.test.ts` exit 0 · mac - · d6b4699bd24eb644c559d32777b303b772fb47c8
  - evidence: review pass · PR #3714 · - - · 48b65e5d0eeb642c3a2636f09e6a4f61e47f4083
- [ ] Shell test: каждая строка таблицы находок, exit 0, 1 и 2; `ticket evidence` после `check:` пишет строку к тому же пункту.
  - evidence: test-run pass · `bash harness/bin/tests/check-recipe.test.sh` exit 0 · mac - · d6b4699bd24eb644c559d32777b303b772fb47c8
  - evidence: review pass · PR #3714 · - - · 48b65e5d0eeb642c3a2636f09e6a4f61e47f4083
- [ ] Shell test: Silent mode — recipe в Workflow folder, в репозитории ничего.
  - evidence: test-run pass · `bash harness/bin/tests/check-recipe.test.sh` exit 0 · mac - · d6b4699bd24eb644c559d32777b303b772fb47c8
  - evidence: review pass · PR #3714 · - - · 48b65e5d0eeb642c3a2636f09e6a4f61e47f4083
- [ ] Unit test: ответ старой формы без `check` проходит схему.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/evidence.test.ts` exit 0 · mac - · d6b4699bd24eb644c559d32777b303b772fb47c8
  - evidence: review pass · PR #3714 · - - · 48b65e5d0eeb642c3a2636f09e6a4f61e47f4083
- [ ] Десять recipe-ов из `trial/`, переписанные в новый формат, проходят `check-recipe`; что пришлось менять — в «Итоге».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/recipe-trial.test.ts` exit 0 · mac - · d6b4699bd24eb644c559d32777b303b772fb47c8
  - evidence: review pass · PR #3714 · - - · 48b65e5d0eeb642c3a2636f09e6a4f61e47f4083
- [ ] Test-ы Harness-а проходят на macOS и на Windows; `plugin-neutral` и `skill-blocks` зелёные.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
- [ ] `ci-ok` зелёный на head PR.

## Итог

Рядом с Ticket-ом может лежать Check recipe: файл `checks/<NN>-<item>.json`, который говорит, что открыть для ручного пункта и куда смотреть. Пункт называет его
строкой `- check:`. `check-recipe` находит сломанный recipe до PR. На экране ничего не изменилось: открывать recipe worfy начнёт с Ticket-а 03, вид `app` — с 06.

### Решено без владельца

- **Обе копии правил отвечают слово в слово**: `readRecipe(text)` даёт recipe или список `{kind, field, text}` по порядку полей. `kind` — `form` или `not-supported`.
- **`not-supported` — один ответ на весь файл**: у другой версии и у мест `page` и `terminal` другие поля, и судить о них нечем.
- **`cannot` стоит один**: `look`, `open`, `prepared` рядом с ним — ошибка, их никто не увидел бы. `not_real` у `text` необязателен, `theme` у снимка обязателен.
- **`section` — вся строка заголовка с `#`**: так её ищет `findSection`, а через неё — Ticket 03.
- **`--changed` берёт recipe и тогда, когда изменилось то, на чём он стоит**: Ticket, документ раздела, снимок, файл данных, удалённые тоже. Без ветки (Silent mode, Tickets root
  вне git) проверяются все, и stderr говорит об этом. Добавлены `--root` и `--base`, как у `evidence-check`.
- **Имя файла сравнивается с регистром букв** на любой системе: worfy читает файлы из git, и там `A.png` и `a.png` — разные.
- **Ticket доработки может назвать recipe пункта, который он дорабатывает** (строка `Source: owner-check fail …`, и дальше по цепочке). Это нужно Ticket-у 04: он переносит `check:`.
- **qmd** (один запрос до работы) ничего не добавил: только Ticket-ы этого Epic-а, `docs/features/evidence.md`, `docs/features/acceptance.md` и worfy-guide-refresh/19.

### Что изменилось в десяти recipe-ах

Они лежат в `test/fixtures/recipe-trial/` с пунктами настоящих Ticket-ов; `trial/` не тронут. Снимки там — картинки в один пиксель, данные выдуманы.

| Было | Стало | Где |
|---|---|---|
| `ticket` и `number` | нет: это говорит имя файла | все |
| `open.file`, `section` без `#`, `quote` | `from` и `section` с `#`; цитаты нет, worfy покажет сам раздел | auth-check, 4 |
| источник — Code story | раздел spec-а о том же: источника `story` в формате нет | auth-check, 3 (10.53, 10.55, 10.56) |
| `not_real` у решения | нет: ненастоящего там ничего | auth-check, 4 |
| снимки по именам | список `files` с `theme`, только из `evidence/` | guide-refresh, 2 |
| «Переключи Light и Dark», «Нажми EN» | «сравни снимки»: таких кнопок не будет | guide-refresh, 2 |
| имя данных | путь `data/<имя>` | app, 4 |
| `view: canvas` вместе с `session` | `view: session`; первый шаг «Дважды щёлкни Node» убран, `do` начинается с того, что уже на экране | app, 2 (polish 75.10, product-session 26.5) |

**Ticket-у 05**: восемь решений auth-check записаны только в Code story. В формате такого источника нет: нужен раздел spec-а или Ticket-а с этим решением.

### Какой mutant что показал

| Пункт | Mutant | Красный test |
|---|---|---|
| 1 | вторая строка `check:` попадает в `errors` | `evidence-rules-agree.test.ts` |
| 2 | `recipe.ts` пропускает незнакомое поле | `recipe-rules-agree.test.ts` |
| 3 | строка `check:` не сдвигает `end`; пункт с `[x]` считается устаревшим; строка у любого пункта; символическая ссылка читается; rework без права на чужой recipe | `check-recipe.test.sh`, пять запусков |
| 4 | Silent mode ищет ветку | `check-recipe.test.sh` |
| 5 | `check` обязателен в схеме | `test/unit/evidence.test.ts` |
| 6 | решение требует `not_real` | `recipe-trial.test.ts` |

### После review

Review вернул REJECTED: 2 med в текстах для агентов, 5 low. Исправлено всё.

- **Снимок для recipe.** Агент может сам проверить снимок своей fixture-сборки, если посмотрел каждый пиксель. Строка `screenshot … scrub:` идёт под пункт без ручной пометки:
  под самим ручным пунктом она закрыла бы его без владельца. Любой другой снимок по-прежнему ждёт человека; пункт без снимка остаётся без recipe.
- **Находка `not-in-git`.** Recipe, снимок или файл данных, который есть только на этом диске, назван отдельно, вместе с нужным `git add`. В Silent mode git спрашивают, только если
  Workflow folder сам репозиторий.
- **Когда читать.** `SKILL.md` и `implementer-finish.md` отправляют к «A Check recipe for a manual item» при любом ручном пункте, в том числе с решением.
- **Для кого писать.** Только если Session запустила worfy: `printenv WORFY_STATUS_BY_APP` печатает `1`. Другого признака, что Project открыт в worfy, у Harness-а нет.
- **Мелкое.** Backtick в `data` отклоняют обе копии. Символическая ссылка вместо `checks/`, spec-а, Ticket-а или ADR — находка. Из вывода убраны знаки направления текста и U+2028, U+2029;
  в `--json` они выходят как escape.
- **Test-ы для двух живых mutant-ов**: очистка вывода и `HEAD^1` в GitHub Actions. Mutant-ы этого раунда: очистка только от управляющих символов, база без `HEAD^1`, git не спрашивают, git спрашивают
  в чужом репозитории над Workflow folder, ссылка вместо `checks/` и вместо документа читается — каждый красный в `check-recipe.test.sh`.

### Не проверено

- `pnpm test` целиком зелёным не был: в одном запуске на перегруженном Mac три test-а чужих мест красные (`schedule-run-queue-app`, `update-build`, `jira-context-view`: timeout и
  папка, которая не удалилась). Отдельно эти три файла зелёные. `pnpm lint` и `pnpm typecheck` в том же запуске — exit 0. Слово за `ci-ok`.
- Windows: `check-recipe` и его shell test там запускает только CI.
- Не видно ни одному правилу: `do`, который просит открыть окно, или имя Session, которой нет в данных. Первое держит текст step 6, второе — Ticket 06.
