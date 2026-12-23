# 314 — `getting-started-state.test.ts` висит на Mac: test читает настоящий путь `/home/…`

Type: task
Status: done 2026-12-23T02:35Z
PR: #3309
Branch: worfy-polish/314
Blocked by: —
Source: запуски агентов worfy-polish/304 и 306 на Mac Orchestrator-а, 2026-12-22 и 2026-12-23

Кто: агент. Глубина review — `low`.

## Что происходит

`test/contract/getting-started-state.test.ts:285` («a file of ticket 05… existing») дважды упал по timeout (45 s) в большом
запуске; во второй раз test занял 851 s, а весь запуск из 169 файлов — 868 s. Отдельно он зелёный.

Гипотеза, не доказана: `DEMO.path` в этом файле — `/home/someone/worfy-demo`, и worfy в test-е по-настоящему обращается
к этому пути. На macOS `/home` — точка automounter-а (`map auto_home on /System/Volumes/Data/home`): обращение к любому имени
в ней идёт через `automountd` и может ждать минутами. Папка test-а во временном каталоге так ждать не может.

## Что делаем

1. Проверить гипотезу: кто в этом test-е обращается к пути (`fs`, `git`, watcher), и что ждало 851 s.
2. Путь, к которому код обращается по-настоящему, берётся из временной папки test-а. Путь, который остаётся только
   текстом, не менять.
3. Найти другие test-ы, где `/home/…` доходит до файловой системы (в `test/` его называют 44 файла), и исправить их так же.

## Готово, когда

- [ ] В «Итоге» — что именно ждало, или честно, что не воспроизвелось и почему правка всё равно верна.
  - evidence: commit pass · worfy-polish/314: no test asks the disk about /home · - - · 7f62622ab45e4bc266de542b07ee3cf04e7306d5
- [ ] Ни один contract или unit test не обращается к `/home` на диске; способ проверки назван.
  - evidence: test-run pass · `sandbox-exec -p <rule that kills on /home> node scripts/vitest-electron.mjs test/contract/getting-started-state.test.ts test/contract/guard-policy-parity.test.ts test/unit/auto-approve-roots.test.ts` exit 0 · mac - · 7f62622ab45e4bc266de542b07ee3cf04e7306d5
- [ ] Условия test-ов не изменены, все зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/getting-started-state.test.ts test/contract/guard-policy-parity.test.ts test/unit/auto-approve-roots.test.ts --repeats 9` exit 0 · mac - · 7f62622ab45e4bc266de542b07ee3cf04e7306d5
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3306 · - - · 0d38a3bc8c7d061bb1c8b41159665a475eb8176b

## Где в коде

- `test/contract/getting-started-state.test.ts` — `DEMO`

## Итог

**Что ждало.** Синхронный вызов `open("/home")` внутри `fs.watch`. Папки демо нет, поэтому watch workflow (chokidar)
ставится на ближайшую существующую папку выше: для `/home/someone/worfy-demo` это сама `/home`, точка automounter-а.
Доводы:

- Запись вызовов `fs` в этом файле (библиотека, подставленная в Node из Electron): три `open /home`, по одному на каждый
  test, который запускает `startGettingStarted` с демо в списке. Стек: `createFsWatchInstance` из chokidar.
- Первый `open("/home")` в отдельном скрипте занял на этом Mac 74,5 s, следующие — меньше 1 ms. `lstat` имени внутри
  `/home` занимал 9–17 ms каждый раз. Поэтому файл, запущенный отдельно или повторно, зелёный.
- С задержкой 60 s на первом `open("/home")` падает ровно тот test, что в тикете: `:285`, «Test timed out in 45000ms»,
  занял 60,7 s; остальные 24 зелёные. Вызов держит event loop, поэтому timeout срабатывает только после него.
- В тикете 228 `sample` застал worker этого же файла в `open` внутри `fs.watch` на 27-й минуте.

Не доказано: сам зависший запуск на 851 s не застигнут, его стека нет, и чего ждал automounter, неизвестно.
`git` с этим рабочим каталогом тоже запускался (6 раз), но папки нет, и запуск сразу кончается ошибкой.

**Где ещё `/home` доходил до диска.** Записаны вызовы 125 test-файлов: все, что называют `/home`, и те, что берут такие
fixtures. До диска доходили три, и ещё один shell test Harness:

- `test/contract/getting-started-state.test.ts` — демо теперь в папке test-а, папки по-прежнему нет, на два имени вглубь.
- `test/contract/guard-policy-parity.test.ts` — выдуманный home Linux теперь `/srv/someone`. Временная папка здесь не
  подходит: строка проверяет пути Linux и на Windows.
- `harness/hooks/tests/guard-areas.test.sh` — то же.
- `test/unit/auto-approve-roots.test.ts` — где нужна только файловая система по умолчанию, home не передаётся.

**Способ проверки.** Те же файлы под `sandbox-exec` с правилом, которое убивает любой процесс, обратившийся к `/home`, вместе
с дочерними `git` и `bash`. До правки три файла vitest теряли worker, shell test был красный; после — все четыре зелёные.
Из остальных 122 файлов красные 8 test-ов в 4 файлах (`ps`, настоящий pty): они так же красные в sandbox, который
разрешает всё, а вне его зелёные. Ещё 10 shell test-ов Harness, где есть `/home/`, под тем же правилом зелёные.

Файлы, где `/home` не назван, не записывались: весь набор бриф запускать не разрешал. gate fast не запускался: полный
run делает CI. Timeout-ы не менялись, retry не добавлен.
