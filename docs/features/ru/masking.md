# Masking

> Перевод [английской версии](../masking.md), commit `same-pr`.

Masking заменяет конфиденциальные значения в тексте, который worfy отдаёт агенту, placeholder-ами вида `‹API_KEY_1›` или
`‹EMAIL_2›`: тип и номер. Модель, Claude Code или Codex, видит placeholder; настоящее значение остаётся на этой Machine,
и чат worfy показывает его человеку. **Masked value** — значение, скрытое так. Термины объяснены в
[Concepts](concepts.md).

## Masking

### Behaviour

**Что скрывается.** Masking ищет значения по категориям. Уровень — готовый набор категорий, и каждую категорию можно
включить или выключить поверх уровня.

| Категория | Что находит |
|---|---|
| Secrets | Ключи известных форматов (GitHub, AWS, Stripe, Slack, GitLab, npm, Google и другие), секрет после имени, которое так и говорит (`API_TOKEN=…`, `"password": "…"`), учётные данные `Bearer` и `Basic`, JWT, пароль в URL, в `curl -u` и в команде mysql, значение `--password`, блоки private key |
| Finance | Номера карт с верной суммой Луна и префиксом карты, IBAN с верными контрольными цифрами |
| Contacts | Email-ы и номера телефонов |
| Network | Адреса IPv4 и хосты внутренних доменов |
| People | Адреса, номера документов и даты рождения после ключевых слов, по-английски и по-русски; имена — только в колонке имени дампа таблицы |
| Identifiers | UUID и длинные hex-строки вроде git SHA |
| Own words | Свой список слов Project-а: имена клиентов, компаний, проектов, каждое как целое слово в любом регистре |

| Уровень | Категории |
|---|---|
| Off | нет |
| Secrets | Secrets, Finance, Own words |
| Secrets + contacts | всё выше, Contacts, Network |
| All personal | всё выше, People |

Identifiers выключены на каждом уровне: в коде и логах они редко секретны и похоронили бы настоящие находки. Имя в
свободном тексте не ищется никогда: имя человека маскируется, только если оно в своём списке слов или в колонке вроде
`name`, `full_name` или `customer` дампа. Дамп — CSV или TSV со строкой заголовка, таблица psql или mysql, SQL `INSERT`
или JSON-массив объектов; имя колонки даёт тип каждому её значению, а остальные колонки (`id`, суммы, даты заказов,
`NULL`) остаются как есть, так что модель по-прежнему видит схему.

**По умолчанию.** Каждый Project, и новый, и подключённый раньше, идёт по «Secrets» в режиме Mask, пока человек не
изменит его Masking в Project settings. Выбор, сохранённый там, остаётся, Off тоже.

**Mask и Detect only.** Mask заменяет найденное. Detect only показывает, что Masking скрыл бы, и отправляет текст как
есть.

**Где маскируется.** Каждый текст, который worfy отдаёт агенту, проходит через одну точку: сообщение Session, набранное
или вставленное в поле ввода, отправленное Card-ой, Autopilot-ом, Orchestrator-ом или с Linked machine, для Claude Code
и Codex одинаково. Приложенный текстовый файл маскируется в копию, и агент получает путь копии; сам файл не пишется
никогда. Текстовый файл больше 4 MB или файл, копию которого не удалось записать, остаётся вне сообщения с notice: его
настоящие значения не уходят. Session, папка которой не в Project-е, не маскируется.

**Что worfy оставляет как есть.** Имена, которые worfy пишет сам, не маскируются: папка Session, slash-команда, с
которой начинается сообщение, имена Epic-ов, Ticket-ов и веток и путь Project-а. Значение, которое только пересекается с
одним из них, маскируется целиком, а ключ или номер карты в имени slash-команды маскируется всё равно.

**Строка для модели.** Первое сообщение Session, в котором есть placeholder, заканчивается одной строкой: значения вида
`‹TYPE_N›` скрыты намеренно, каждое надо сохранить как есть и никогда не угадывать настоящее значение. Slash-команда
остаётся первой.

**В поле ввода.** Вставленный текст маскируется до того, как попадёт в поле, поэтому поле и его черновик держат
placeholder-ы. Щит на кнопке Send считает скрытые значения; его меню выбирает уровень, категории и Detect only только
для этого сообщения, показывает Preview for the model и заканчивается двумя строками: «Masking does not cover what the
agent reads itself» и «Masking can miss things». Вставка от 300 символов открывает лист проверки: оригинал с отмеченными
находками рядом с текстом для модели, «Insert masked» и «Insert as is». Клик по placeholder-у предлагает «Send as is»
для этого значения в этом сообщении и «Always mask», который кладёт значение в свой список слов Project-а; выделение
предлагает «Mask». Подробности — на странице [Sessions](sessions.md), «Masking in the input field» и «Review sheet of a
long paste».

**Подсказки о границах в поле.** Пока Masking сообщения включает хотя бы одну категорию, строка под вложениями говорит,
чего он не проверяет: «Images are not checked» — для картинки, приложенной к сообщению, и «The agent reads @… itself,
without Masking» — для каждого файла, который prompt называет через `@` (слово после `@` со `/` или расширением файла).
Email или голое `@name` подсказки не дают.

**В чате.** События Session несут placeholder-ы. Transcript показывает на их месте настоящие значения, с пунктирным
подчёркиванием и placeholder-ом в tooltip; «As the model saw it» над логом показывает placeholder-ы. Значения
возвращаются после перезапуска worfy. Подробности — на странице [Transcripts and usage](transcripts-and-usage.md),
«Masked values».

**На Linked machine.** Окно Linked machine показывает placeholder-ы, никогда не значения, и в его поле ввода нет щита.
Свой список слов Project-а правится только на Machine этого Project-а. Сообщение, отправленное оттуда, маскируется
всё равно, по настройкам Project-а.

**Настройки.** «Masking» в Project settings держит уровень, переключатели категорий, Detect only и свой список слов
([Projects](projects.md)).

#### Чего Masking не закрывает

- **То, что агент читает сам.** Файл, который он открывает инструментом, файл через `@`, база, к которой он делает
  запрос, вывод команды, которую он запускает: Masking видит только текст, который worfy отдаёт агенту.
- **Картинки.** Текст на снимке экрана или фото не читается.
- **Terminal view.** То, что набрано в Terminal, уходит в shell как есть.
- **Пропуски.** Детекторы работают по форматам и ключевым словам и могут пропустить значение необычного вида. Preview
  for the model, лист проверки и «Mask» на выделении — способ проверить и скрыть кусок вручную; «Always mask» держит
  пропущенное слово скрытым с этого момента.
- **«Send as is».** Значение, открытое так, уходит модели, и собственный transcript агента его хранит.

### How it works

- **Значения не покидают Machine.** Таблица «placeholder → значение» каждой Session лежит в папке данных worfy, в одном
  файле с доступом только для владельца (0600 в папке 0700), как ssh хранит ключи. Таблица читается только через каналы
  `local`, которые link не открывает никогда; ни событие, ни канал `project` настоящего значения не несут.
- **Одно значение — один placeholder.** В пределах Session значение сохраняет свой placeholder, и placeholder никогда не
  маскируется повторно: повторённый текст доходит до модели побайтно тем же, и prompt cache держится.
- **Таблица живёт, пока жива история.** Таблица Session уходит, когда Claude Code или Codex больше не хранит transcript
  этой Session; таблица, сохранённая в последний час, остаётся, что бы ни говорила история.
- **Умолчание читается, а не пишется.** Файл настроек Project-а держит поле `masking`, только когда человек изменил
  Masking; без него или с полем, которое эта версия не читает, Project идёт по «Secrets». Поэтому Project, подключённый
  до смены умолчания, получает его, и на диске ничего не переписывается.
- **Без меры энтропии.** Секреты находятся по известным форматам и именам, а не по тому, насколько случайной выглядит
  строка: случайность — главный источник ложных находок в коде и логах. Планка качества: на выдуманных текстах
  разработчика «Secrets» скрывает каждый ключ известного формата и ничего — в коде, diff и логе с git SHA, UUID и путями.

### Implementation

| Часть | Где |
|---|---|
| Категории, уровни и движок, общие для main и renderer | `src/shared/masking/categories.ts`, `src/shared/masking/engine.ts`, `src/shared/masking/detectors.ts`, `src/shared/masking/dumps.ts`, `src/shared/masking/placeholders.ts` |
| Masking сообщения Session и его вложений, строка для модели, каналы поля | `src/main/agent/session/masking.ts`, `src/main/ipc/agent.ts` |
| Masking Session-ов приложения: Project папки, его настройки и список слов | `src/main/agent/app-registry.ts` |
| Хранилище таблиц и списков слов | `src/main/masking/store.ts` |
| Настройки Project-а и умолчание | `src/shared/projects/action-templates.ts`, `src/main/projects/settings.ts` |
| Щит, меню скрытого куска, подсказки о границах | `src/renderer/session/composer/Masking.tsx`, `src/renderer/session/composer/masking-input.ts`, `src/renderer/session/MessageInput.tsx` |
| Лист проверки длинной вставки | `src/renderer/session/MaskingSheet.tsx` |
| Настоящие значения в чате | `src/renderer/session/transcript-view.ts`, `src/renderer/session/Transcript.tsx` |
| Masking в Project settings | `src/renderer/shell/ProjectSettings.tsx` |

Главные test-ы: планка качества на fixture-ах `test/fixtures/masking/` — в `test/contract/masking-engine.test.ts`;
детекторы — в `test/unit/masking-engine.test.ts`; что доходит до драйвера Claude Code и Codex — в
`test/contract/masking-send.test.ts`; хранилище — в `test/contract/masking-store.test.ts`; настройки и умолчание — в
`test/contract/masking-settings.test.ts`; Linked machine — в `test/contract/masking-link.test.ts`; поле и подсказки о
границах — в `test/unit/masking-input-field.test.tsx`; лист проверки — в `test/unit/masking-sheet.test.tsx`; чат — в
`test/unit/masking-chat.test.tsx`; собранное приложение — в `test/e2e/masking.spec.ts`.
