# 336 — Диск заполнился во время сборки, и Update навсегда остаётся «Building app»

Type: task
Status: done 2026-12-23T18:05Z
PR: #3335
Branch: worfy-polish/335
Blocked by: 335
Source: поиск дефектов 2026-12-23 на 68c2c060f; воспроизведено красным test-ом на маленьком томе

Кто: агент. Глубина review — `low`.

## Что происходит

`pnpm package` падает с ENOSPC. Запись `failed` в `state.json` падает с той же ошибкой (`src/main/update/build.ts`), это видно только в
log, а в файле остаётся `building`. Chip крутит «Updating · 3/3 Building app», toast «Update failed» не приходит. Место освободили, а
«Update worfy» отвечает «this update is being built already». Помогает только перезапуск worfy или новый commit в `main`. Диск полон до
начала сборки — она не стартует, и об этом тоже знает только log.

## Что делаем

- Неудачная сборка сначала удаляет свой `dist`, потом пишет `failed`.
- Запись не прошла — итог остаётся в памяти, экран и `canPressUpdate` берут его оттуда, в файл он попадает при следующей записи.
- Сборка, которая не смогла начаться, видна как неудачная, с причиной.

## Готово, когда

- [ ] Test-ы: запись `failed` отказана — снимок говорит `failed` с причиной, Update можно нажать снова; диск полон до начала — то же. Отказ записи подставляется, настоящий том test-у не нужен.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/update-build.test.ts test/unit/update-toasts.test.tsx --repeats 9` exit 0 · mac - · 0dae0164c2019bc5d4b3cebb819b191f7d14b3ec
  - evidence: test-run pass · node scripts/vitest-electron.mjs test/contract/update-build.test.ts test/unit/remove-tree.test.ts --repeats 9 exit 0 · mac - · f0b44731ef6f40316e11edf0e9ee96ca144201f8
- [ ] После перезапуска worfy состояние верное и без записи.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/update-build.test.ts --repeats 9` exit 0 · mac - · 0dae0164c2019bc5d4b3cebb819b191f7d14b3ec
- [ ] `docs/features/updates.md` верна. Mutant-ы красные.
  - evidence: test-run pass · `python3 mutants.py` 9 mutants of build.ts and state.ts, 8 red, one changes only a log line · mac - · 0dae0164c2019bc5d4b3cebb819b191f7d14b3ec
  - evidence: test-run pass · python3 mutants2.py 36 mutants of review round 1, all red · mac - · f0b44731ef6f40316e11edf0e9ee96ca144201f8
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3332 · - - · 478805a19cfd0e580fc8523c4e0890a8a60c94ba

## Где в коде

- `src/main/update/build.ts`

## Итог

- **Место.** Неудачная сборка сначала удаляет `dist` своего clone, потом пишет `failed`. Electron показывает `app.asar` как папку на другом
  томе, и защита `src/main/storage/remove.ts` от чужого тома отказывалась удалять такое дерево. Теперь `remove.ts` берёт `original-fs`, где это
  файл. Защита осталась, исправление действует для всех удалений worfy. Orchestrator
  проверил в main process настоящего Electron: `original-fs` там есть и показывает `app.asar` файлом.
- **Запись не прошла** — итог сборки (`failed`, `ready` или `idle` после перезапуска) остаётся в памяти, в `src/main/update/state.ts`. Его видят все,
  кто читает состояние: окна, «Update worfy», перезапуск, Health. В файл он попадает со следующей записью любого поля.
- **Сборка не смогла начаться** — окна видят её начало и конец `failed` с причиной (новое поле `reason`), без «Show log»: своего log-а у
  неё нет.
- **Есть готовая сборка, а новая не смогла начаться** — готовая остаётся готовой, «Update worfy» отвечает причиной. У сборки, которую начинает
  «Update automatically», причина только в log: предел, новое поле в состоянии ради неё не заводилось.
- **Нет места для хеша зависимостей** после `pnpm package` — сборка всё равно готова, следующая поставит зависимости заново.
- **Перезапуск начался** — новая сборка не начинается и `dist`, из которого ставится копия, не трогает.
- **Причина** стоит в toast-е «Update failed: <причина>» и в строке Health.
- **Log.** Строка, для которой нет места, пропускается. Раньше такая ошибка в конце шага могла оставить сборку без конца.
- **После перезапуска** worfy `building` из файла становится `idle`, даже если записать это нельзя.

Кроме `build.ts` изменены `state.ts`, `src/shared/ipc/update.ts`, `src/renderer/update/toasts.ts` и одна ветка в `src/main/first-run/checks.ts`.
Не изменено: проверка новых версий на полном диске по-прежнему пишет отказ своей записи только в log, поэтому сама сборку не
начинает. gate fast не запускался: полный run делает CI. Настоящий том не заполнялся, отказ записи подставлен.
