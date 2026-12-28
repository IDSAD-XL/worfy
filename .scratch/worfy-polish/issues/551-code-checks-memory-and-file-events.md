# 551 — Проверки кода перестают съедать память и поток событий файлов

Type: task
Status: open
Branch: worfy-polish/551
Blocked by: —
Source: нехватка памяти у владельца 2026-12-28 в 05:56 и частые `sudo killall fseventsd`; измерения того же дня

Кто: агент. Глубина review — `high`: меняется то, чем проверяется весь код.

## Что измерено

Числа перемерены 2026-12-28 в одном worktree, по одной проверке за раз; условия и таблицы — в «Итог». Первые числа (163 s и 4,3 GB, 34 000 файлов, 69 копий) сняты раньше на сильнее загруженном Mac.

- TypeScript 6.0.3 без кеша: четыре проекта подряд — 253 s, пик 4,7 GB. TypeScript 7.1.2 без кеша: 11 s, пик 3,1 GB; ошибок 0 у обоих.
- У нового worktree агента кеша нет, поэтому каждый агент платил полную цену.
- `node_modules` одного worktree — 43 700 файлов, папок и ссылок, к ним 14 300 файлов самого репозитория. Папок worktree с установленными пакетами на диске 89.
- `fseventsd` за 14 часов 39 минут работы Mac потратил 184 минуты процессора, `mds_stores` 113, `mds` 44.

## Что делаем

1. `pnpm typecheck` идёт через TypeScript 7; ESLint остаётся на версии, которую поддерживает его parser. Обе версии дают один список ошибок на нынешнем коде и на десяти нарочно внесённых ошибках разного вида.
2. ESLint: измерить память и время с `--cache` и без; взять, что даёт выигрыш и не пропускает ошибок.
3. `node_modules` worktree-а без десятков тысяч новых файлов: измерить общий виртуальный store pnpm (ссылки вместо копий) и сборку, tests с Electron, packaging на нём. Если не подходит, назвать почему.
4. Правило Harness-а: worktree влитого Ticket-а убирается сразу после merge, с проверкой, что в нём нет несохранённого.

## Готово, когда

- [x] Числа до и после: память, время, созданные файлы на один worktree.
  - evidence: test-run pass · `pnpm typecheck` exit 0, `pnpm lint` exit 0, both compilers alike on 18 deliberate mistakes · mac - · 642687ee6aff794fb3b5559e0f539a1085a489fc
- [ ] CI зелёный на трёх системах; внесённая ошибка типа красит CI.

## Где в коде

- `package.json`, `pnpm-lock.yaml`: две версии TypeScript, `eslint --cache`
- `eslint.config.js`, `scripts/eslint-cache-version.mjs`: когда кеш lint-а негоден
- `test/contract/code-checks.test.ts`
- `harness/skills/epic-wave/step-4-order-deploy-and-documents.md`, `harness/skills/ship-ticket/step-11-close.md`, `harness/bin/tests/epic-wave-ship-ticket.test.sh`

## Итог

Проверка типов стала короче в 22 раза и берёт на треть меньше памяти в пике, повторный ESLint идёт 3 s вместо минуты. Install не изменён: общий store сокращает `node_modules` с 43 700 записей до 885, но в packaged app на нём не попал бы Codex. Эта часть отделена, см. ниже.

### Типы: TypeScript 7 рядом с 6

- Имена пакетов — те, что советует команда TypeScript: `@typescript/native` (это `typescript` 7.1.2, команда `tsc`) и `typescript` (это `@typescript/typescript6`, внутри 6.0.3, команда `tsc6`). Версия 6 нужна parser-у ESLint (typescript-eslint, и 8.71.0, и последний 8.77.0, принимает `<6.1.0`) и девяти файлам в `test/` и `scripts/`, которые импортируют compiler.
- `tsc` в worktree теперь всегда версии 7, и при запуске рукой.
- Число потоков оставлено стандартным (4). С одним потоком пик 2,2 GB, но 32 s: память занята дольше.

| Без кеша, `--noEmit` | TS 6: время, пик | TS 7: время, пик |
|---|---|---|
| `tsconfig.node.json` | 124 s, 2,7 GB | 2,0 s, 1,5 GB |
| `tsconfig.web.json` | 21 s, 1,8 GB | 1,9 s, 1,3 GB |
| `tsconfig.test.node.json` | 59 s, 4,7 GB | 4,8 s, 3,1 GB |
| `tsconfig.test.web.json` | 48 s, 2,9 GB | 2,6 s, 1,9 GB |
| Все подряд | 253 s (процессор 176 s) | 11,3 s (процессор 46 s) |
| Все подряд, с кешем | 19 s, пик 2,1 GB | 1,9 s, пик 0,9 GB |

Load average при TS 6 был 30–45, при TS 7 28–30: по времени процессора разница меньше, в 4 раза. Пик памяти — `peak memory footprint` из `/usr/bin/time -l`.

**Одинаковые ли ошибки.** Нынешний код: 0 и 0 во всех четырёх проектах. 18 нарочных ошибок, каждая отдельно в настоящем файле, обеими версиями: файл, строка, код, текст и exit code совпали во всех 18. Виды: присвоен не тот тип, сменилась подпись функции (22 ошибки в разных файлах), нет свойства, `noUncheckedIndexedAccess`, нет `override`, провал в `switch`, параметр без типа, `verbatimModuleSyntax`, нет модуля, DOM в main process, Node в renderer, лишний prop в JSX, необработанный вариант union, лишний `@ts-expect-error`, файл вне проекта, синтаксис, Promise без `await`, неверный prop в jsdom test-е.

### ESLint: кеш, который не пропускает ошибок

| `eslint .` | Время | Пик |
|---|---|---|
| Без кеша | 61 s | 1,3 GB |
| С кешем, первый раз | 50–63 s | 1,3–1,4 GB |
| С кешем, повторно | 2,7–3,1 s | 0,5 GB |
| `--concurrency 2`, без кеша | 35 s | 3,0 GB |

- Взят `--cache --cache-strategy content`, кеш лежит в `node_modules/.cache/eslint/`. Два потока не взяты: памяти вдвое больше.
- Первый запуск в новом worktree не ускоряется. В CI кеша нет, там проверяется всё.
- **Голый `--cache` пропускал бы ошибки.** ESLint узнаёт rule по имени и версии plugin-а, а не по коду. Проверено: после ужесточения своего правила кешированный запуск дал exit 0, хотя ошибок 272. Ещё `eslint-plugin-react-refresh` не называет версию, а `eslint-plugin-react-hooks` 7.1.1 называет себя 7.0.0. Поэтому свой plugin получил версию: hash от `eslint.config.js`, файлов своих правил и обоих lock-файлов. С ней тот же запуск даёт 272 ошибки. Ошибка в файле видна и при повторном запуске; обрезанный или пустой файл кеша не мешает.

### Общий store pnpm: измерено, не включено

`enableGlobalVirtualStore: true` (pnpm 11.22.0, в документации помечен как experimental), три clone-а с общей папкой пакетов вне репозитория.

| На один worktree | Сейчас | Общий store |
|---|---|---|
| Записей в `node_modules` | 41 600 после install, 43 700 с Electron | 885 |
| Install | 25 s | 9 s первый, 1,3 s следующие |

- Работают: типы (0 ошибок), lint одной папки, 27 файлов test-ов под Electron (621 test, среди них node-pty, терминалы, worker из asar).
- **Сборка падала:** electron-vite 5.0.0 ищет `electron`, не назвав его зависимостью. С `packageExtensions` для electron-vite сборка проходит.
- **Packaging теряет Codex.** Сам packaging локально не запускался. Запущен только шаг electron-builder 26.15.3, который составляет список пакетов. В обычной раскладке в списке есть `@openai/codex-darwin-arm64`, в общей его нет, остальные 296 строк одинаковы. Это программа Codex, `src/main/vendors/codex/binary.ts` ищет её в приложении. Шаг при этом завершается с exit 0.
- **node-pty один на всех.** `electron-rebuild --force` в одном clone-е заменил `pty.node` и в соседнем. Без `--force` он молчит, пока версия Electron та же; ветка с другим Electron изменит файл у всех.

**Отдельный ticket (номер даёт Orchestrator).** Шаги:
1. `packageExtensions` для electron-vite: безвредно и при нынешнем install.
2. Включить общий store только для worktree агентов, отдельной командой install, а не в `pnpm-workspace.yaml`: агенты не собирают packaged app. CI, Stable copy и packaging остаются на обычной раскладке.
3. node-pty не пересобирать в общей папке: своя папка на версию Electron.
4. Для packaging на общем store нужны platform-пакеты Codex в списке; проверять составом пакета в CI.

### Harness: worktree влитого Ticket-а

Правило «сразу после merge» уже было, но без проверки и без причины. Теперь это блок команд: он убирает worktree и ветку, только когда нет незакоммиченных файлов и все commit-ы есть в PR, иначе пишет `KEEP` с причиной. `--force` нет. На одиночный Ticket ссылается и `ship-ticket`. Блок проверен на настоящих worktree в bash и zsh: 6 случаев.

### Осталось

- CI с нарочной ошибкой типа не запускался. Проверено локально: `tsc` из `@typescript/native` на ошибке даёт exit 2 (test идёт в CI на трёх системах), а job `lint-typecheck` запускает `pnpm typecheck`.
- В `pnpm lint` дольше всего теперь `check-personal.mjs`: 25–40 s при 0,3 GB. Не трогал.
