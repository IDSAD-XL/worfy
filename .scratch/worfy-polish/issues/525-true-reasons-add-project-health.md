# 525: Подключение проекта и Health check говорят настоящую причину

Type: task
Status: done 2026-12-28T13:16Z
PR: #3610
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, область «start», head `17d054100`

Кто: агент. Глубина review — `medium`. Номера строк — по этому head.

## Что получает человек

«Add project» не называет настоящий репозиторий «не репозиторием». На Linked machine с Windows можно выбрать папку на диске D. Health check советует то, что поможет.

## Что делаем

1. **[med] Отказ git принят за «не репозиторий»** (`src/main/projects/connect.ts:169-176`, `:187-192`, `:219-226`; `src/main/projects/store.ts:51-58`, `:299-330`). «Вне git» — только собственный ответ git; остальное показать его словами
   (`dubious ownership` с готовой командой). git запускать с заново прочитанным окружением, как First run, чтобы установленный только что git работал без перезапуска. В папке из нескольких
   репозиториев такой репозиторий виден с причиной.
2. **[med] Диски Windows** (`src/main/projects/browse.ts:74-77`, `:100`; `src/renderer/projects/FolderBrowser.tsx:188`): Up на корне диска открывает список дисков.
3. **[med] Совет Health check** (`src/main/integrations/health.ts:17`, `:52-61`; `failureOf` в `proxy.ts`; `src/renderer/integrations/IntegrationsSection.tsx:559`, `:655`; `auth/oauth.ts:1049`): совет по статусу; нет сети — host и код ошибки без
   query; команда не найдена — её имя; «New token…» есть и при Error.
4. **[low] First run** без `claude` в PATH сначала советует установить Claude Code; без Project-а — «in a terminal» (`src/main/first-run/checks.ts:358`, `src/renderer/settings/VendorsSection.tsx:566`).
5. **[low]** Atlassian API token обрезается по краям (`src/renderer/integrations/model.ts:27-28`); остальные поля для ключей — так же.
6. **Подозрения, проверить:** git-заглушка на Mac без Command Line Tools; совет `brew install` без Homebrew; папка без git без подсказки `git init`.

## Готово, когда

- [ ] Пункты 1–5: test, красный без исправления; диски — с подставленной платформой без настоящих путей.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 <the new and changed tests of 525>` exit 0; with the code of main 53 of them are red · mac - · e08fb08e0b6ff7b58360f5e8a70d7a73ed5418e8
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 <the tests changed after the review>` exit 0 · mac - · 1722f3e3057442a341655d735c86947081cc3f22
  - evidence: review pass · PR #3597 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Ручной пункт (вручную): на Windows-машине выбрать папку на втором диске с Mac.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/projects/`, `src/renderer/projects/`, `src/main/integrations/`, `src/main/first-run/`

## Итог

«Add project» показывает отказ git его же словами, на Linked machine с Windows открывается список дисков, а Health check советует по тому, что на самом деле не удалось.

1. **Отказ git.** «Вне git» — только ответ «not a git repository» без пути после двоеточия; путь означает worktree, чей репозиторий пропал. Любой другой отказ показан словами git вместе с командой, которую он даёт. Правило стоит в одном месте, `src/main/projects/work-tree.ts`: им пользуются диалог и список Project-ов. В папке над несколькими репозиториями непрочитанный показан отдельно, с причиной, остальные подключаются; когда остальных меньше двух, папке отказано с этой причиной.
2. **Окружение git.** «Add project» запускает git с окружением, в котором его проверяет First run, и читает это окружение заново, если git не найден. Список Project-ов оставлен на собственном окружении worfy, чтобы sidebar не ждал login shell; к окружению First run он переходит, только когда git не найден. Сообщения git всегда на английском (`LC_ALL=C`): по ним worfy узнаёт папку вне git.
3. **Диски.** Up на `C:\` ведёт в «This PC». В списке те диски A–Z, которые ответили за 2 секунды: сетевой диск, который молчит, список не задерживает. Выбрать саму «This PC» нельзя. Старая сборка на одной из двух машин этому не мешает.
4. **Health check.** Совет зависит от причины: нет связи — проверить сеть и адрес, вход сохранён, Sign in не предлагается; нет команды — её имя без папки и аргументов; 403 — другой token. Нет ответа — host и код: «Could not reach …», а если запрос уже ушёл, «No answer from …» вместе с предупреждением Ticket-а 544, что сервис мог выполнить вызов. Ключ из адреса прячет `keysOf` Ticket-а 523; пользователь и пароль из адреса в тексте теперь не остаются совсем.
5. **«New token…»** есть в меню «…» при любом статусе, а в Settings → Integrations — при Error и Sign-in needed.
6. **First run** и Settings → Vendors без `claude` в терминале сначала советуют установить Claude Code. Пока Project-а нет, строка говорит «in a terminal».
7. **Token-ы** обрезаются по краям во всех полях для ключей: Basic, Bearer, свой header, секретные переменные.
8. **Подозрения** подтвердились все три и исправлены: git-заглушка macOS получает совет `xcode-select --install`, совет `brew install` говорит, что нужен Homebrew, отказ папке без git подсказывает `git init`. Те же тексты повторяет `harness/bin/machine-check`: их сверяет contract test, поэтому файл изменён отдельным commit-ом.

### После review PR-а

- **Имя программы.** Когда в поле Command введена целая строка, текст называет только программу: `npx` для `npx @playwright/mcp@latest`, а не «mcp@latest», и ключ в конце строки не виден. У программы с путём имя берётся без папки; если в самом имени программы есть пробел, видно только его первое слово, потому что следующим может стоять ключ.
- **Token, который нельзя отправить** (скопирован скрытый вид `abc…xyz`, буква другого алфавита): строка говорит это сама и просит ввести token целиком. Раньше она винила связь, хотя запрос не уходил.
- **git не установлен:** «git was not found on this computer», без имени папки.
- **Два test-а, красные под нагрузкой.** В `connect-project` ожидание не ждало саму форму после загрузки окна; в `projects` последним мог прийти broadcast более ранней перемены. Оба ждут теперь нужного состояния, до 10 секунд.

Не менялось: текст каталога, когда сервис не ответил до Add («<адрес>: the server did not answer»), по-прежнему показывает адрес целиком. Это адрес самого каталога, ключа в нём нет, и его проверяет e2e.

Замечено рядом, не исправлено: в «Add project» отказ шага Harness говорит «Enable it on the first-run screen», а на том экране есть только команда.

Проверено: test-ы затронутых модулей и всех файлов, которые называют изменённые, mutant-ы новых правил, проверка типов и lint. Не проверялись настоящий Windows (диски, отсутствующая команда через cmd.exe), e2e и gate fast целиком.
