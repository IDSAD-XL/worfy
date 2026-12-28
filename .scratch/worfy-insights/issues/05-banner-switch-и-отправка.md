# 05: Banner, switch и отправка Report

Type: task
Status: open
Blocked by: 03, 04
Source: [spec.md](../spec.md), «Banner и настройка (Ticket 05)»; «Отправка»; «Как проверяем», остановка после Wave 4; «Waves», Wave 4

Кто: агент. Глубина review — `high` (данные впервые уходят с машины). Номера строк — по main `71e350647`.

## Что получает человек

- Друг после Update один раз видит banner: что worfy отправляет и чего не отправляет. В Settings → Diagnostics — switch и последний отправленный файл.
- Владелец получает первые свои Report-ы. У друзей адрес пустой: banner не показан, ничего не собирается и не уходит.

## Что строить

### 1. Адрес

`src/main/insights/address.ts`: константа `INSIGHTS_URL = ''`; пустая — берётся `WORFY_INSIGHTS_URL` из `process.env`, затем из `agentEnv()` (`src/main/agent/env.ts`):
приложение, запущенное из Finder, переменных shell не видит. Только `https:`; `http:` — только для `localhost`. Адреса нет — сбор, banner, switch и отправка
выключены. Сборки `dev` и `.dirty` отправляют только на `localhost`.

### 2. Отправка

`src/main/insights/send.ts`, образец — `UpdateChecks` (`src/main/update/check.ts:101`) и client с timeout 15 s (`src/main/update/github.ts`).

1. Первая попытка через 60 s после старта, затем раз в час: есть ли закрытый день, который не отправлен. При выходе ничего не шлётся.
2. Banner ещё не показан — выход до любой сети, регистрации тоже нет.
3. Нет `insights/install.json` — `POST /v1/register`; `{ id, token }` пишется с правами 0600. ID — случайный, от Link не берётся.
4. Каждый файл `outbox/` по очереди, старые раньше: добавить `install`, проверить `reportSchema`, отправить. 200 — файл удаляется, его точное тело становится
   `insights/sent/last.json`, ответ — `insights/answers.json`.

| Ответ | Что делает worfy |
|---|---|
| Нет сети, 5xx, timeout, непонятный ответ | файл ждёт, следующая попытка через час |
| 401 | один раз забыть `install.json` и зарегистрироваться снова, не чаще раза в сутки |
| 400, 413 | файл удалён, в `app.log` строка с кодом: повтор не поможет |
| 429 | до следующего дня UTC |
| `stop: true` | отправка и сбор остановлены до сборки с другим номером |

- `User-Agent: worfy/<build>`. На `workers.dev` Cloudflare отклоняет запросы с безымянными User-Agent (ошибка 1010) до Worker-а.
- Редиректы не принимаются (`redirect: 'error'`). Token не попадает в log и в текст ошибки.
- `answers.json` хранит последний ответ: `groups`, `diagnosis`. Группы с `diagnose: true` при `diagnosis: 'server'` идут сборщику как `wantContext` (Ticket 02).
  Диагностику делает Ticket 06, toast «Fixed» — Ticket 11: они читают этот файл.

### 3. Banner

- Текст — `src/shared/insights/notice.ts`: таблица «группа полей схемы → фраза». Группы: errors, usage, code, diagnosis. Поле схемы без группы или группа без
  фразы не проходят typecheck. Слова — ровно из spec-а.
- Номер набора групп хранится в `insights/notice.json` (main, а не `localStorage`: там же проверяет отправка). Новая группа — banner ещё раз, и до его показа
  новые поля не уходят.
- Показ после старта, рядом с `worfy updated to …` (`src/renderer/update/toasts.ts:84`, `tellRestart` `:239`). В toast помещается одна строка
  (`ToastBase.text`, `src/renderer/toast/toasts.ts`), а здесь заголовок и три абзаца: свой компонент `src/renderer/insights/InsightsNotice.tsx` из `theme/kit/` и `Button`, в том же
  углу, над toast-ами. Не исчезает сам.
- «Показан» = нарисован в окне на переднем плане не меньше 3 секунд, либо нажата кнопка. Два окна — показывает одно.
- `Got it` закрывает, `Open Diagnostics` открывает Settings → Diagnostics.
- При первом показе файлы `outbox/` за прошлые дни удаляются: собранное до предупреждения не уходит.
- First run (`src/renderer/shell/FirstRun.tsx`, страница `checks`, `:101`) получает тот же текст отдельным блоком под списком. Показанный First run считается показом.
- Окно с Project-ом другой Machine говорит о своей Machine: каналы `insights.*` — `local`.

### 4. Settings → Diagnostics

`src/renderer/settings/DiagnosticsSection.tsx`, компоненты `SettingRow` и `SettingSwitch` (`controls.tsx:19`, `:43`):

- switch `Send daily reports`; под ним `Last sent: <date>` или `Nothing sent yet`; `Show what was sent` — `last.json` как есть, в окне из `theme/kit/`, с копированием;
- `Installation ID` с кнопкой копирования: его друг присылает владельцу;
- настройка — `insights: boolean`, по умолчанию `true`, `src/shared/settings/app-settings.ts:385`, `:466`, `:538`, образец — `memoryIndicator`.

Выключение останавливает сбор, диагностику и отправку, удаляет `outbox/` и `day.json`. Запрос, который уже идёт, обрывается. Включение начинает новый день.

### 5. Тексты, которые станут неправдой

`docs/features/storage-and-diagnostics.md:403` и русская страница (`:397`); Guide `src/renderer/guide/topics/the-window-and-your-data/en.json:114`, `ru.json:114`;
`docs/roadmap.md:438`; комментарии `src/main/perf/watchdog.ts:3`, `src/main/perf/cpu-profile.ts:4`, `src/main/index.ts:151`, `DiagnosticsSection.tsx:8`; текст на экране
«The logs stay on this Machine.» (`DiagnosticsSection.tsx:93`); ADR-0005 `:171`. Правда теперь такая: сами log-и остаются на машине, раз в день уходит Report.

## Чего здесь нет

- Самого адреса в коде. Его добавляет отдельный PR из одной строки после последнего ручного пункта ниже.
- Согласия с галочкой, диагностики (06, 09), toast-а «Fixed» (11), новой страницы Guide (10).

## Где в коде

- Новые: `src/main/insights/{address,send,notice}.ts`, `src/shared/insights/notice.ts`, `src/shared/ipc/insights.ts`, `src/main/ipc/insights.ts`, `src/renderer/insights/`.
- Правка: файлы из разделов 3–5, `src/main/index.ts`, `src/main/insights/{collect,index}.ts`, `src/main/settings/store.ts`, `test/unit/link-access.test.ts`, ADR-0005.
- `src/renderer/update/toasts.ts` дальше правит Ticket 11.

Windows: `agentEnv()` там читает постоянные переменные из registry; test на настоящий файл с правами 0600 — только не на Windows.

## Готово, когда

Каждый test красный без своего изменения; в «Итог» — какой mutant это показал.

- [ ] Contract test клиента с Worker-ом из Ticket-а 04 в одном процессе: register, report, ответ; `last.json` равен принятому телу байт в байт.
- [ ] Contract test: до показа banner-а и при выключенном switch-е — ноль запросов, в том числе `register`.
- [ ] Contract test: каждая строка таблицы ответов; token не найден в `app.log` и `last.json`.
- [ ] Contract test: выключение посреди отправки — запрос оборван, `outbox/` пуст, новых файлов нет.
- [ ] Unit test: пустая константа и нет переменной — выключено всё; `http://` не на `localhost` отклонён; `.dirty` на настоящий адрес не шлёт.
- [ ] Unit test: файлы, собранные до первого показа, удалены и не отправлены.
- [ ] Typecheck test: новая группа полей без фразы не компилируется.
- [ ] Component test: banner показан один раз на два окна; новая группа показывает его снова; `Open Diagnostics` открывает раздел; First run содержит тот же текст.
- [ ] Снимки banner-а, First run и Diagnostics: обе темы, широкое и узкое окно; отступы посмотрены.
- [ ] `grep` по «never sent», «nothing is sent», «ничего не отправляется», «stay on this Machine» — ни одной неверной строки; вывод в PR.
- [ ] (вручную) Сделай: задай `WORFY_INSIGHTS_URL`, перезапусти worfy, 7 дней раз в день читай свой Report (`Show what was sent`) → Должно быть: нет имён, путей и чужого
  текста. Тогда разреши PR с адресом и отметь свою установку знакомой.
  - needs: mac stable
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
- [ ] `ci-ok` зелёный на head PR.
