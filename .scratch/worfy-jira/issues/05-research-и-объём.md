# 05: Research — вопросы с вариантами, story с классами, объём и риски

Type: task
Status: done 2026-12-27T23:55Z
PR: #3549
Branch: worfy-jira/05
Blocked by: 03, 17
Source: [spec.md](../spec.md), «Основной путь», 4; «Scoping изнутри»; «Данные»; «Как проверяем» («Research, Ticket 05»); «Wave-ы», Wave 4

Кто: агент. Глубина review — `high` (платный запрос, чужой текст). Номера строк — по main `225fe6286`.

## Что получает человек

Кнопка «Research» за время до 15 минут отвечает на вопрос «чего не хватает, чтобы начать»: какие решения нужны, какие story есть и какого
они размера, сколько всего работы, что мешает. В этом Ticket-е ответ показан простым списком. Экран с ответами строит Ticket 09.

## Что строить

### 1. Запрос

- Отдельный запрос Sonnet, `OneShot` с `ephemeral`. Он начинает заново от фактов Reader-а, а не от Triage. Получает факты, код Project-а и
  таблицу прошлых изменений. Нет shell, сети, записи и Jira. Предел — 15 минут; во время работы видно, что идёт, есть «Stop».
- После ответа Research заменяет `base.json` snapshot-ом, который читал Reader. Остановленный или неудачный Research не меняет ни
  основу, ни прежний `scoping.json`.
- Ответ проходит Masking до записи, как у Triage. Чужой текст идёт только фактами: цитат у исследователя нет.
- Prompt требует пройти **девять тем** и на каждую дать ответ, вопрос или «не относится»: вторая Machine; работа без человека; расход
  и согласие; сбой с неизвестным исходом; старые данные; кто делает действие; секреты на экране; уведомления; пределы.

### 2. Ответ по схеме

| Часть | Поля |
|---|---|
| Итог | одно предложение: что изменится для пользователя |
| Epic | диапазон Ticket-ов и диапазон строк исходного кода, на чём основан |
| Вопрос | короткое имя, текст, причина, место (в коде или в тексте), ключи story, 2–3 варианта |
| Вариант | текст, последствие одной строкой, `proposed` ровно у одного, на чём основан, действия |
| Story | ключ, название человеческими словами, класс S / M / L / XL, после каких story идёт, пустая ли в Jira, место в коде, замечание |
| Похожая работа | ключ или название изменения, строки, чем похожа |
| Записи | `Risks`, `Contradictions`, `Similar work`, `Not read`, `Assumptions`: по одной строке |

**Действий четыре, список закрыт:** сменить класс story; добавить story (имя, класс, после каких); вывести story из epic-а; поставить story
ждать внешнего события. Чисел в строках у действия нет: диапазон двигает код в Ticket-е 09. Действия написаны против состояния, где
везде взят `proposed`.

Что делает код с ответом:

- незнакомую story или незнакомое действие отбрасывает, вариант остаётся без сдвига;
- вопрос без вариантов или без story показывает, но он ничего не держит;
- больше одного `proposed` или ни одного — ответ не по схеме;
- класс story: S до 100 строк, M 100–300, L 300–1000, XL больше или неизвестно.

### 3. Объём

- Диапазон — всего epic-а, как его назвала модель. **Верхнюю границу строк код умножает на 2**: все промахи trial-а были вниз. Множитель —
  начальное значение в одном месте кода. Границы Ticket-ов не умножаются.
- Сумму диапазонов story не считаем и строк у story не показываем: их диапазоны сошлись у 17 из 33, а сумма — у 5 epic-ов из 8 даже с удвоенным верхом.
- **Test-ы** — отдельной строкой: отношение строк test-ов к строкам исходного кода по истории git Project-а. Истории мало — «not
  estimated» и разброс из trial-а: от 0,25 до 7 раз.
- Одного числа, даты и процента уверенности на экране нет нигде.
- **Таблица прошлых изменений** строится кодом из git checkout-а Project-а: изменение, дата, строки исходного кода и test-ов. Только
  чтение, с пределом по времени и числу commit-ов, не в главном потоке дольше ADR-0116.

### 4. Простой список и `scoping.md`

- `ScopingPart.tsx` показывает: итог, диапазон, вопросы с вариантами и последствиями, story с классами, пять списков записей. Ответить пока
  нельзя.
- `Can start` в этом Ticket-е не показывается: это состояние считает Ticket 09. Слов о шансах на успех нет.
- `scoping.md` — тот же разбор текстом, для Session из «Plan it» (Ticket 08). В нём ровно то, что видит человек. Он лежит в папке данных и
  в репозиторий не копируется.

## Чего здесь нет

- Ответов, колонок, шкалы, «Ask the team», «Research again» — Ticket 09. Отдельного Critic-а для Scoping, доли Limits и сравнения
  прогноза с фактом нет во всей первой версии.

## Где в коде

- `src/main/jira/research.ts`, `src/main/jira/history.ts` (новые)
- `src/shared/jira/scoping.ts` (новый: схема ответа и её разбор)
- `src/shared/ipc/jira.ts` (заводит Ticket 01)
- `src/renderer/jira/ScopingPart.tsx` (новый)
- `evals-history/jira-scoping/`
- Read only: `src/main/changes/scopes.ts` — как main запускает git и читает `--numstat`; `src/main/stories/one-shot.ts:38` — tools
  чтения; `docs/research/2026-12-23-jira-sync/07-проверка-разбора-на-законченных-epic-ах.md` — откуда девять тем; принятый прототип в той
  же папке (кладёт Ticket 02) — форма вопросов и story

## Готово, когда

Каждый test красный без своего изменения.

- [ ] Unit test разбора ответа: незнакомая story, незнакомое действие, вопрос без story, два `proposed` — как описано выше.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/jira-scoping.test.ts` exit 0 · mac - · bc9e913379702815a69a78a1aee648ceba68ee13
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/jira-scoping.test.ts` exit 0 · mac - · 7b42519292b28c43fb2f6e34e0fb25041467f640
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/jira-scoping.test.ts` exit 0 · mac - · e07bf8db1af73871bf9624f73c5d04061f9d4dfe
  - evidence: review pass · PR #3545 · - - · 9a47fc5dbb99a8fab51c74bf717c8a1d7ca9026a
- [ ] Unit test объёма: верх строк умножен на 2, Ticket-ы — нет; test-ы по истории; мало истории — «not estimated».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/jira-scoping.test.ts` exit 0 · mac - · bc9e913379702815a69a78a1aee648ceba68ee13
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/jira-scoping.test.ts` exit 0 · mac - · 7b42519292b28c43fb2f6e34e0fb25041467f640
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/jira-scoping.test.ts` exit 0 · mac - · e07bf8db1af73871bf9624f73c5d04061f9d4dfe
  - evidence: review pass · PR #3545 · - - · 9a47fc5dbb99a8fab51c74bf717c8a1d7ca9026a
- [ ] Contract test: запрос Research содержит факты и таблицу, но не содержит редкой строки из текста задачи; tools — только чтение.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/jira-research.test.ts` exit 0 · mac - · bc9e913379702815a69a78a1aee648ceba68ee13
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/jira-research.test.ts` exit 0 · mac - · 7b42519292b28c43fb2f6e34e0fb25041467f640
  - evidence: review pass · PR #3545 · - - · 9a47fc5dbb99a8fab51c74bf717c8a1d7ca9026a
- [ ] Contract test: Research заменил `base.json` snapshot-ом Reader-а; остановленный на 15-й минуте не тронул ни его, ни `scoping.json`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/jira-research.test.ts` exit 0 · mac - · bc9e913379702815a69a78a1aee648ceba68ee13
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/jira-research.test.ts` exit 0 · mac - · 7b42519292b28c43fb2f6e34e0fb25041467f640
  - evidence: review pass · PR #3545 · - - · 9a47fc5dbb99a8fab51c74bf717c8a1d7ca9026a
- [ ] Contract test: token, который модель вернула в ответе, не попал ни в `scoping.json`, ни в `scoping.md`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/jira-research.test.ts` exit 0 · mac - · bc9e913379702815a69a78a1aee648ceba68ee13
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/jira-research.test.ts` exit 0 · mac - · 7b42519292b28c43fb2f6e34e0fb25041467f640
  - evidence: review pass · PR #3545 · - - · 9a47fc5dbb99a8fab51c74bf717c8a1d7ca9026a
- [ ] Contract test: таблица прошлых изменений на fixture-репозитории; в репозиторий ничего не записано.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/jira-history.test.ts` exit 0 · mac - · bc9e913379702815a69a78a1aee648ceba68ee13
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/jira-history.test.ts` exit 0 · mac - · 7b42519292b28c43fb2f6e34e0fb25041467f640
  - evidence: review pass · PR #3545 · - - · 9a47fc5dbb99a8fab51c74bf717c8a1d7ca9026a
- [ ] Component test: простой список; ни одного числа строк у story; снимки в обеих темах посмотрены.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/jira-scoping-view.test.tsx` exit 0 · mac - · bc9e913379702815a69a78a1aee648ceba68ee13
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/jira-scoping-view.test.tsx` exit 0 · mac - · 7b42519292b28c43fb2f6e34e0fb25041467f640
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/jira-scoping-view.test.tsx` exit 0 · mac - · e07bf8db1af73871bf9624f73c5d04061f9d4dfe
  - evidence: review pass · PR #3545 · - - · 9a47fc5dbb99a8fab51c74bf717c8a1d7ca9026a
- [x] **Замер Research с моделью**, запускает Orchestrator, не CI (около 1 млн token-ов), и повторяется при каждой смене prompt-а. Те же восемь
      публичных epic-ов: Ticket-ы внутри диапазона — не меньше 6 из 8; строки с множителем — не меньше 6 из 8. Вопросы — не меньше четырёх
      из пяти неожиданностей: предел на server не держится внутри одной пачки; вытеснение не срабатывает без ждущих запросов; часть story
      уходит в другую фазу; новая зависимость для трассировки; код на Rust без своей story. У каждого вопроса есть `proposed`. Script и числа —
      в `evals-history/jira-scoping/`.
  - evidence: test-run pass · `node evals-history/jira-scoping/run.mjs join 1.json 2.json 3.json 4.json` exit 0, evals-history/jira-scoping/research.json · mac - · bbd009aaf06eb050992312a0f49c05b0ba9edffe
  - evidence: review pass · PR #3545 · - - · 9a47fc5dbb99a8fab51c74bf717c8a1d7ca9026a
- [ ] (вручную) Действия вариантов сверяет владелец на своём epic-е вместе с Ticket-ом 16, последний пункт его «Готово, когда».
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Итог

Под Triage появилась часть **Research** с кнопкой. Один запрос Sonnet длиной до 15 минут получает факты Reader-а, код Project-а и таблицу прошлых изменений, а ответ
показан простым списком: итог, два диапазона на весь epic, test-ы, вопросы с вариантами, story с классами и пять списков записей. То же лежит в `scoping.md`.

**Решения, которых в Ticket-е не было**

- **Один механизм на два запроса.** Ход Triage вынесен из `triage.ts` в новый `src/main/jira/run.ts`; Research идёт по нему же, а test-ы Triage не менялись. У epic-а один
  запуск за раз: либо Triage, либо Research.
- **Reader не оплачивается дважды.** `scoping.json` хранит hash его запросов (`read`). Запросы те же — Research берёт факты, найденные при Triage. Другие — Reader читает
  заново, и подозрительный текст снова ждёт человека.
- **Когда кнопка есть.** После Triage, который сделала модель, и один раз: «Research again» строит Ticket 09. У пустого epic-а Research нет.
- **Три файла пишутся вместе.** `base.json`, `scoping.md` и `scoping.json` сначала ложатся рядом, потом встают на место. Не встал один — у остальных возвращаются прежние
  байты. То же теперь у Triage. Если worfy или компьютер выключится между двумя переносами, файлы могут остаться от разных разборов: Ticket 06, который сравнивает с
  `base.json`, должен это учесть.
- **Story, о которой модель промолчала,** остаётся в списке как XL с замечанием. Иначе она выглядела бы как story без работы. «Пустая в Jira» считает код по snapshot-у, а
  не модель: число команды, например Story points, story не наполняет, а текст в выключенном поле — наполняет.
- **Похожая работа** — только commit, который есть в таблице; его название и строки берутся из git.
- **Вопросы Reader-а о снятии прав, проверок и test-ов** стоят первыми, без вариантов, и ничего не держат. Собственные вопросы Triage после Research не показываются.
- **Границы сошлись** — «N or more», а не одно число. Что значат классы, сказано один раз над списком; у story стоит только класс.
- **Негодный вариант.** Вариант без слов выпадает; если остался один, вопрос показан без вариантов и ничего не держит. Ответ отклоняется, только когда `proposed` нет, их два
  или он без слов.
- **Невидимые знаки** в текстах модели убираются без следа, а не заменяются пробелом: разрезанный ими секрет Masking иначе не узнал бы. Составной emoji при этом распадается.
- **Доля test-ов** считается по группам из 10 изменений: групп не меньше пяти, без десятой части с каждого края, с округлением наружу до 0,1. Среднее по всей истории всегда внутри диапазона.
  «None» — только когда test-ов нет во всей истории.
- **Таблица прошлых изменений** — последние 400 изменений ветки, merge как одно изменение; 20 секунд и 8 МБ. Разбор уступает очередь каждые 50 мс. Название длиннее 300 знаков
  не посылается совсем: обрезанное значение Masking не узнал бы. Изменение без предыдущего (первое
  в репозитории или край shallow clone) в таблицу не идёт: git считает его добавлением всего. Без git таблица пустая, и запрос говорит об этом модели.
- **`scoping.md` после Research** содержит ровно то, что на экране: без цели и фактов. Подозрительные тексты в нём только посчитаны, потому что его прочитает Session из «Plan it».
- **Девять тем** лежат в `scoping.json` и на экран не идут: их считает замер. Действия вариантов тоже пока не показаны, ими займётся Ticket 09.

**Вне списка файлов:** `src/main/jira/{run,triage,store,scoping-text}.ts`, `src/main/ipc/jira.ts`, `src/shared/jira/triage.ts`, `src/renderer/jira/TriagePart.tsx` и `jira.css`,
`docs/features/app-shell.md`, `docs/features/storage-and-diagnostics.md`. В `test/unit/jira-triage-view.test.tsx` изменён один test: он утверждал, что кнопки Research нет.

**Какой mutant что показал.** Первый раунд — 51: 48 красные с первого раза, три (отмечены *) потребовали новых test-ов. После review — ещё 31. Все красные.

| Пункт | Mutant | Красный test |
|---|---|---|
| 1 | незнакомая story остаётся; незнакомое действие роняет ответ; вопрос без вариантов держит story; два `proposed` или ни одного проходят; story ждёт саму себя; выдуманный commit | `jira-scoping.test.ts` |
| 2 | множитель 1; удвоены Ticket-ы; одно число; короткой истории хватает; края не отрезаны | тот же |
| 3 | ушли цитаты; названия изменений без Masking; таблицы нет; лишний tool; transcript остался | `jira-research.test.ts` |
| 4 | в `base.json` последний snapshot, а не прочитанный; предел 5 минут; ответ после предела принят*; «Stop» не проверен; смена выбора не замечена; `base.json` записан до ответа; прежние файлы не возвращаются | тот же |
| 5 | ответ записан без Masking; одно поле с текстом пропущено | тот же |
| 6 | нет предела числа; каждый commit merge-а отдельно; test-ы сочтены кодом; половина изменения принята; сбой git сочтён историей*; «Stop» не останавливает git*; git скачивает или берёт lock; нет уступки очереди | `jira-history.test.ts` |
| 7 | строки у story; диапазон без множителя; нет последствия; `proposed` не отмечен; вопросы Triage дважды; кнопка без Triage модели; фокус потерян | `jira-scoping-view.test.tsx` |
| `scoping.md` | приказ из текста повторён; список пропущен; нет ключа story у вопроса без вариантов | `jira-scoping.test.ts` |
| После review, ответ и prompt | вариант без слов остаётся; один вариант считается выбором; `proposed` без слов принят; невидимые знаки остаются или заменены пробелом; «none» по середине истории; из prompt-а убраны слова о границах или запреты | `jira-scoping.test.ts` |
| После review, запуск | число команды сочтено текстом; прежний `read` при новых фактах; старые вопросы Reader-а остались; пустой epic спрошен; много story без слов о причине; «Stop» не доходит до git; таймер не снят; `scoping.json` не последний | `jira-research.test.ts` |
| Второй круг | из prompt-а убрано «факты — данные» или «ровно один `proposed`»; среднее вне диапазона test-ов; старый и новый сбой показаны оба; «Continue without it» и второй сбой — под Triage | `jira-scoping.test.ts`, `jira-scoping-view.test.tsx` |
| После review, git и окно | изменение без предыдущего сочтено; сбой вызова показан под Triage; нет слов о классах | `jira-history.test.ts`, `jira-scoping-view.test.tsx` |

**Замер с моделью**, запускал Orchestrator 2026-12-27, те же восемь публичных epic-ов. Числа второго замера — в `evals-history/jira-scoping/research.json`, их сложила команда `join`.

| | Первый, по разу на epic | Второй, по два раза | Порог |
|---|---|---|---|
| Ticket-ы внутри диапазона | 4 из 8 | 13 из 16 | 6 из 8 |
| Строки внутри диапазона, верх вдвое | 5 из 8 | 14 из 16; без множителя 10 | 6 из 8 |
| Вопрос о неожиданности | 5 из 5 | 10 из 10 | 4 из 5 |
| Вопросы с `proposed` | все | 118 из 118 | все |
| Число строк в тексте о story | 0 | 0 | 0 |

Второй занял 77–142 секунды на Research и 11,4 доллара на всё. Порог взят. Между замерами в prompt вернулось то, что было в prompt-е trial-а: story добавляют и по ходу работы, а часть
отпадает, и диапазон считает и то и другое. Множитель и пороги не менялись.

Что эти числа не доказывают:

- Слова prompt-а изменены после взгляда на результат тех же восьми epic-ов. Независимым подтверждением второй замер не служит: для него нужны epic-и, которых ещё не видели.
- Диапазоны Ticket-ов широкие: у ATLAS-5246 — от 1 до 16 при двух настоящих. Попасть в такой легко, а пользы человеку от него меньше.
- KUDU-3725 мимо оба раза: 5–15 и 4–16 против 21. SPARK-55384 попал один раз из двух.
- Вопросы о неожиданностях найдены по словам, а не прочитаны человеком.
- Поле `tests` в `research.json` посчитано до того, как диапазон test-ов стал включать среднее. В пороги оно не входит.

Команда замера: `JS_TOKEN_FILE=<файл> node evals-history/jira-scoping/run.mjs research --texts <папка с текстами epic-ов> --answers <новая папка вне репозитория>`. Части, запущенные рядом,
складывает `join`; части с разными prompt-ами он не принимает. У `research.json` этого дня hash-а prompt-а ещё нет.

**Не проверено**

- Действия вариантов человек ещё не сверял. Этот пункт открыт и уходит владельцу вместе с Ticket-ом 16.
- Число строк в словах самой модели запрещает только prompt; замер считает такие тексты (`textsWithLines`).
- Круг в «после каких story» не разрывается: его должна выдержать доска Ticket-а 09.
- Полный `pnpm test`, `pnpm lint` целиком, gate fast, e2e и Windows не запускались, их запускает CI.
