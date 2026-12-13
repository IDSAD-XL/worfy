# Code story — audit-code-2026-12-13 04: Страница projects.md описывает секцию ADR так, как она работает: по Project switcher

Kind: pr · Epic: audit-code-2026-12-13 · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Абзац **The ADR section.** страницы `docs/features/projects.md` говорил, что секция показывает ADR активного Project-а,
что бы ни выбрал Project switcher sidebar. Код делает другое: под «All Projects» секция показывает ADR открытого Project-а
и потом ADR других Project-ов Machine. Соседняя страница `docs/features/app-shell.md` уже описывала это верно. Русский
перевод повторял ошибку английской страницы.

- Требование: [Что делаем](../issues/04-раздел-adr-в-projects-md-следует-за-project-switcher.md#что-делаем)

## 2. Английская страница описывает секцию по Project switcher

Code: `docs/features/projects.md:700-704` · key lines: 700, 701, 702, 704

```md
**The ADR section.** It is in the sidebar's rail after the Epics, with the count of ADRs in its header. It follows the sidebar's
Project switcher. Under one Project it shows that Project's ADRs. Under "All Projects" it shows the open Project's ADRs
first, then those of every other Project of the window's Machine that has ADRs, each under its name; the other Projects'
lists are read each time the section comes into the panel. A click on an ADR of another Project opens that Project, then
the ADR. A row shows the number, the
```

- Что делает: заменяет одно неверное предложение описанием двух режимов Project switcher. Под одним Project-ом — его ADR.
  Под «All Projects» — сначала открытый Project, потом другие, каждый под своим именем. Клик по ADR другого Project-а
  сначала открывает этот Project.
- Почему здесь: тикет называет абзац `docs/features/projects.md:700` в «Где в коде». Формулировка взята из
  doc-комментария `src/renderer/shell/sidebar/AdrSection.tsx:15-23` и из `docs/features/app-shell.md:105-106`. Фраза о
  том, что списки других Project-ов читаются при появлении секции, — из того же doc-комментария (`docs.adrs`, без watcher-а).
- Без него: страница противоречит коду и `app-shell.md`; читатель под «All Projects» не ждёт ADR чужих Project-ов.
- Требование: [Что делаем](../issues/04-раздел-adr-в-projects-md-следует-за-project-switcher.md#что-делаем)
- Риски и пробелы test-ов: смысл текста не проверяет ни один test. Проверка — `grep` по старой фразе и сверка с кодом руками.
  Следующий абзац «A file added or removed changes the list without a reload» верен только для открытого Project-а; его тикет
  не трогает.

## 3. Русский перевод говорит то же

Code: `docs/features/ru/projects.md:597-601` · key lines: 597, 598, 599, 601

```md
**Секция ADR.** Она в rail-е sidebar после Epic-ов, с числом ADR в заголовке. Она следует за Project switcher
sidebar. Под одним Project-ом она показывает ADR этого Project-а. Под «All Projects» она показывает сначала ADR открытого
Project-а, потом ADR каждого другого Project-а Machine окна, у которого они есть, каждый под его именем; списки других
Project-ов читаются каждый раз, когда секция появляется в панели. Клик по ADR другого Project-а открывает этот Project, потом
ADR. Строка показывает номер, заголовок и статус, сортировка по номеру. Заголовок — первый
```

- Что делает: переводит новое английское предложение.
- Почему здесь: тикет называет абзац `docs/features/ru/projects.md:597`; PR только про документы, поэтому русская страница
  правится в том же PR.
- Без него: перевод продолжает говорить обратное коду.
- Требование: [Что делаем](../issues/04-раздел-adr-в-projects-md-следует-за-project-switcher.md#что-делаем)
- Риски и пробелы test-ов: строка `commit c17e0a8e` в шапке перевода не менялась. Перевод и до правки отставал от
  английской страницы, и одно предложение его не догоняет.

## 4. Что сознательно не меняли

- Код `AdrSection.tsx` и остальной абзац (строка, заголовок, статус ADR) — границы тикета.
- Строка перевода `commit c17e0a8e` — по правилам `docs/features/README.md` она называет коммит, с которого перевод сделан
  целиком.

## 5. Как проверено

- `grep -n "whatever the sidebar" docs/features/projects.md`: на `origin/main` — строка 701, exit 0; после правки — exit 1.
- `grep -n "ни говорил Project switcher" docs/features/ru/projects.md`: на `origin/main` — строка 598, exit 0; после правки —
  exit 1. Фраза пункта 2 «Готово, когда» на `origin/main` разорвана переносом строки, её `grep` пуст и до правки.
- `node scripts/vitest-electron.mjs` на 9 unit и contract test-файлах, которые читают `docs/features`, — exit 0.
- `node scripts/check-personal.mjs`, `node scripts/check-feature-docs.mjs`, `pnpm lint`, `pnpm typecheck` — exit 0.

## Проверить себя

1. Что секция ADR показывает под «All Projects», когда у Machine три Project-а и ADR есть у двух других?
   Ответ: сначала ADR открытого Project-а, потом ADR двух других, каждый под именем своего Project-а.
   Строки: `docs/features/projects.md:701-703`
2. Что происходит при клике по ADR другого Project-а?
   Ответ: сначала открывается тот Project, потом ADR.
   Строки: `docs/features/projects.md:704-705`
3. Почему строка `commit c17e0a8e` в шапке перевода не сдвинулась?
   Ответ: перевод отставал от английской страницы и до правки; одно предложение его не догоняет, а новый SHA спрятал бы отставание.
   Строки: `docs/features/ru/projects.md:3-3`
