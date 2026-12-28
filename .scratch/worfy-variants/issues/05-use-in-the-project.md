# 05: Use in the Project — Ticket со строками приёмки и копия набора

Type: task
Status: open
Blocked by: 04
Source: [spec.md](../spec.md), «Путь человека», 6 и 7; «Одни и те же данные»; «Что с проигравшими»; «Риски», 4 и 5; «Решено владельцем»

Кто: агент. Глубина review — `medium`. Номера строк — по main `71e350647`. Образец — [прототип](../prototype/index.html), шаг Use.

## Что получает человек

Окно показывает Ticket, который появится: каждая выбранная Part — строка приёмки, слова человека — тоже. После «Create Ticket» Session заводит его, а все варианты ложатся в папку
Epic-а и открываются там без Card-а.

## Что строить

### 1. Окно

- «Use in the Project» на экране результата. `Dialog` (`src/renderer/theme/kit/Dialog.tsx:78`), выбор Epic-а — `Select` (`src/renderer/theme/Select.tsx`).
- **Epic:** по умолчанию тот, к которому привязан Card (`links` Node-а), иначе не выбран. Последняя строка списка — «No Epic yet: the Session asks».
- **Название Ticket-а** — поле, по умолчанию название набора, до 120 знаков.
- **Строки приёмки** видны до отправки:
  - «Header as in A», «List as in C» — по строке на Part;
  - строки «Changed to fit»;
  - «Not as in C: …», если сверка их нашла: человек видит, что берёт;
  - слова человека, в кавычках;
  - «Screenshot of the finished screen at width 800, beside the picture of the prototype».
- **Проигравшие:** `RadioGroup` — «Keep the Card on the Canvas» (по умолчанию) или «Move the Card to the Trash after the Ticket is created».
- Строка: «The prototype goes with the Ticket as a picture to build from. Its code does not go into the Project». В Full mode ещё одна: «Everyone who reads the repository sees all variants».
- Текст составляет код: `src/shared/variants/ticket-text.ts` (новый). Отправка — тем же путём, что «Build this one» (Ticket 04).

### 2. Копия набора

`harness/skills/variants/copy.mjs` (новый): `node copy.mjs <папка Card-а> <Epic> <имя>`. Пишет в `<корень Ticket-ов>/<Epic>/variants-<имя>/`.

- Корень берётся у `bin/ticket root`: в Silent mode он вне репозитория, и копия туда же.
- Копируются `a.html`, `b.html`, `c.html`, `d.html` (если есть), `variants.json`, `mix.json`, `record.json`. `index.html` и `data.js` не нужны.
- **Данные вписываются в каждую страницу:** `<script src="data.js"></script>` заменяется на `<script>` с содержимым `data.js`; `</script` внутри экранируется. На Linked machine
  просмотр получает только сам `.html` (`src/main/results/prototype-viewer.ts:27`).
- Отказ с причиной и exit 1, без половины копии (сначала временная папка, потом rename): тег `data.js` не ровно один; другой `src` или `href` на соседний файл; страница
  больше 8 MB (`PROTOTYPE_FILE_LIMIT_BYTES`); ссылка вместо файла; имя не из `a-z0-9-`; папка уже есть.
- Только Node без зависимостей; пути и CRLF работают на Windows.

### 3. Skill: раздел «Use in the Project»

1. Epic не назван — Session спрашивает, куда положить: в какой Epic или новый.
2. Запускает `copy.mjs`. Дописывает в `record.json` выбор и слова **до** копии.
3. Пишет Ticket по форме `worfy:to-tickets` с готовыми строками приёмки и ссылкой на `../variants-<имя>/d.html`: так прототип виден в материалах Epic-а
   (`src/shared/workflow/epic-materials.ts:206`). У Epic-а с таблицей Wave-ов добавляет строку.
4. Требование в Ticket-е: код пишется заново, код прототипа не переносится. Снимок готового экрана на той же ширине идёт в Evidence рядом со снимком `d.html`.
5. Сохраняет файлы по правилам Project-а (в Full mode — через PR).
6. Пишет в папку Card-а `ticket.json`: `{ epic, num, title }`.
- Product Session Ticket-ов не заводит: она отдаёт готовый текст и просит передать его Orchestrator-у.

### 4. После

- `ticket.json` появился — на наборе строка «Ticket <epic>/<NN>» с переходом. `link_card` здесь не годится: он знает только Ticket-ы из main (`src/main/mcp/canvas-server.ts:404`), а этот
  туда ещё не попал. Переход работает, когда Ticket виден в workflow; до того строка говорит «not on main yet».
- «Move to the Trash» выполняется только после `ticket.json`, обычной операцией Layout: ⌘Z возвращает, Trash хранит 3 дня.
- Сам worfy Card не убирает, и после merge тоже.
- Второе нажатие при готовом Ticket-е: «This set already has Ticket …», а не второй Ticket.

## Чего здесь нет

Создания Ticket-а кодом приложения: файлы пишет Session. Сравнения снимков готового экрана кодом. Второго Epic-а с вариантами в коде Project-а.

## Где в коде

- Новые: `src/shared/variants/ticket-text.ts`, `src/renderer/variants/UseDialog.tsx`, `harness/skills/variants/copy.mjs`, `harness/skills/variants/use.md`,
  `harness/bin/tests/variants-copy.test.sh`
- `src/shared/variants/set.ts`, `src/main/variants/set.ts` (`ticket.json`), `src/renderer/variants/MixResult.tsx`, `harness/evals/lib/coverage.json`
- Образец скрипта рядом со skill-ом: `harness/skills/owner-check/record.cjs`.

## Готово, когда

Каждый test красный без своего изменения.

- [ ] Unit test `ticket-text`: строки для двух Part, правок, несовпадений и слов; без слов лишней строки нет.
- [ ] `variants-copy.test.sh`: страница из копии содержит данные и не ссылается на `data.js`; `</script` в данных страницу не ломает; каждый отказ из списка — exit 1 и папки нет; Silent mode пишет в Workflow folder.
- [ ] E2E или contract test: страница копии открывается в просмотре материалов Epic-а без соседних файлов и показывает строки данных (spec называет это непроверенным).
- [ ] Contract test с двумя Machine: та же страница открывается на Linked machine; «Create Ticket» при Read only неактивна.
- [ ] Component test: Epic по умолчанию — привязанный; «No Epic yet» уходит в сообщение; Trash не наступает до `ticket.json`; второй Ticket не заводится.
- [ ] `pnpm eval:harness -- --changed origin/main`: case `variants-use` прошёл — Ticket со всеми строками приёмки, копия и ссылка на `d.html`.
- [ ] `bash harness/bin/tests/plugin-neutral.test.sh` — exit 0. Снимки окна в обеих темах, широкие и узкие, посмотрены.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
