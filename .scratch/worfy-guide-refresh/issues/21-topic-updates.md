# 21 — Новый Topic Updates: обновление Stable copy и откат

Type: task
Status: done 2026-12-15T22:03Z
PR: #3126
Blocked by: 25
Source: [spec.md](../spec.md), раздел «Аудит», секция `window` («uncovered: updates.md»); находка `page-updates` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

`updates.md` (335 строк) — Update заменяет Stable copy новой сборкой `main` вместе с её Harness. Topic `harness`
говорит «Update» только о Harness; слов «Roll back» в Guide нет.

Что на странице (строки на базовом commit-е):

- Где Update работает: только в Stable copy (`updates.md:11`).
- Проверка: через 10 секунд после старта, затем раз в час; Available update — commit `main` с зелёным `ci-ok`, который
  меняет код приложения или Harness (`updates.md:16-20`).
- Где видно: точка на version chip, Settings → General (строки «Updates», «Update automatically», «Roll back to
  previous version»), команда палитры «Update worfy» (`updates.md:36-44`, `:66`, `:76`); установка на границе Wave
  (`:86`).
- Сборка в своём clone (`updates.md:116`), пока идёт сборка (`:134`), рестарт (`:155`), Harness после Update (`:188`,
  `:193`).
- Откат (`updates.md:199`); если новая копия не стартует (`:211`); «What's new» (`:231`); Windows (`:240`); Linked
  machine (`:254`).

## Что делаем

1. **Папка Topic-а** `src/renderer/guide/topics/updates/` по образцу `topics/terminal/`: `topic.json`, `en.json`,
   `ru.json`, `Scene.tsx`, `Flow.tsx`, `spec.ts`.
2. **Строка реестра** в `GUIDE_TOPICS` (`src/shared/guide/registry.ts`): в конец, прямо перед `skeleton`:
   `{ id: 'updates', title: 'Updates', keys: [...] }`. `title` равен `title` в `en.json`
   (`test/unit/guide-content.test.tsx:43`). Есть команда «Update worfy»: ключ не равен слову команды и не отнимает у
   неё первое место.
3. **Простой уровень.** Проверка → точка на version chip → сборка → «Restart» → новая копия; Update automatically;
   Roll back; What's new.
4. **Under the hood.** Только Stable copy; что считается Available update; сборка в своём clone в data folder; рестарт,
   когда нет работы; Harness после Update; что делает откат, если новая копия не стартует.
5. **Scene** — GitHub `main` и `ci-ok` → проверка → сборка → Stable copy, откат назад. **Flow** — шаги в main. Цвета —
   существующие группы.
6. **`topic.json`.** Источник `updates.md` — sha базы PR-а; `files` — из раздела «Implementation» (`updates.md:292`).
7. Блок Map от Ticket-а 25 уже называет `updates`. Ссылки — только на Topic-и с origin/main (`harness`,
   `the-window-and-your-data`).

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречит `updates.md`: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждый пункт «Что происходит» есть в Topic-е, или «Итог» говорит, почему нет.
  - evidence: commit pass · worfy-guide-refresh/21: the Topic Updates — the Stable copy's Update, restart and Roll back · - - · b0881fa29d926446793508f9af7ce48f9ac36551
  - evidence: commit pass · worfy-guide-refresh/21: the Topic Updates — the Stable copy's Update, restart and Roll back (rebased onto main with #3103) · - - · ff159c2f12b48f293962211582b4c636b7066b7b
- [ ] `topic.json` называет `updates.md` с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `updates`.
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0, no line names updates · mac - · b0881fa29d926446793508f9af7ce48f9ac36551
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0, no line names updates · mac - · ff159c2f12b48f293962211582b4c636b7066b7b
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · b0881fa29d926446793508f9af7ce48f9ac36551
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · ff159c2f12b48f293962211582b4c636b7066b7b
- [ ] Строка реестра стоит перед `skeleton`; блок Map открывает Topic (`test/unit/guide-map.test.tsx` зелёный).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-map.test.tsx test/unit/guide-content.test.tsx` exit 0 · mac - · b0881fa29d926446793508f9af7ce48f9ac36551
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-map.test.tsx test/unit/guide-content.test.tsx` exit 0 · mac - · ff159c2f12b48f293962211582b4c636b7066b7b
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Updates: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Updates.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6): реестр подключает Topic ко всем guide
test-ам. Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/updates/`
- `src/shared/guide/registry.ts`

## Итог

Новый Topic `updates` лежит в папке `src/renderer/guide/topics/updates/` и устроен по образцу `terminal/`: `topic.json`,
`en.json`, `ru.json`, `Scene.tsx`, `Flow.tsx`, `spec.ts`. В `GUIDE_TOPICS` добавлена строка
`{ id: 'updates', title: 'Updates', keys: [...] }`, последней перед `skeleton`. Ключи палитры: `stable copy`,
`roll back`, `what's new`, `update automatically`, `wave boundary`. Ни один из них не равен ключу или слову команд
«Update worfy» и «Restart now» (`update`, `upgrade`, `new version`, `check now`, `restart`;
`src/renderer/palette/commands.ts:741`, `:752`). Поэтому запрос `update` по-прежнему находит первой «Update worfy»:
у неё совпадение по ключу, у «Guide: Updates» — только по слову заголовка. `topic.json` сверен с
`docs/features/updates.md` на `2d76c3e5`. Это последний commit страницы, он есть и в базе PR-а, и на origin/main;
после него страница не менялась. `node scripts/guide-lag.mjs` (exit 0) не называет `updates`. Ветка начата от ветки
Ticket-а 25 (PR #3103): блок Map `update` ставит он, и теперь этот блок открывает Topic. До PR #3103 влит в main, и
ветка перенесена на origin/main (`80b3f567`); test-ы, `guide-lag`, typecheck и lint повторены на новой базе.

**Схемы.** Scene (`UPDATES_SCENE`, 880×500). Под GITHUB стоит `main` с его ci-ok. Под ЭТА MACHINE по одной линии вниз
идут проверка, сборка и Stable copy. Слева то, что человек видит и нажимает: version chip, Settings → Updates, а
также Harness новой копии (ведёт в Topic `harness`). Справа Orchestrator, которому пишет граница Wave, и предыдущая
копия. Семь шагов проигрывателя: проверка, сборка, рестарт, Harness, граница Wave, Roll back, What's new. Flow
(`UPDATES_FLOW`, 1006×496) состоит из трёх частей. В renderer — Update store и виды. В main process — `UpdateChecks`,
`UpdateService`, `UpdateBuilder`, `Restarts`. Справа три области: GITHUB (API), DATA FOLDER (`state.json`, clone
`update/repo`) и HELPER PROCESS (`install-stable.mjs`). Помощник работает своим процессом после выхода worfy, поэтому
у него своя область, а не MAIN PROCESS.

Цвета взяты из существующих групп. GitHub — `project`, как на схемах Topic-ов `gate-and-github` и `workflow`. Harness
и Orchestrator — `harness` (`scene-colours.ts`). Части самого worfy, его копии и файлы — `machine`, как блок `update`
на Map of worfy. Декоративных стрелок нет. Каждая связь — путь данных, и начинается она там, где данные хранят или
откуда их читают: GitHub → проверка, `state.json` → snapshot сервиса, помощник → `result.json` → Restarts.

Решено без владельца. Связи «main → clone (git fetch)» на Scene нет: она прошла бы сквозь блок проверки. Заметка
сборки говорит «в своём clone worfy», а Flow показывает `UpdateBuilder → update/repo`. Связи «Stable copy →
Orchestrator (continue <epic>)» тоже нет, потому что она прошла бы сквозь блок сборки. Продолжение Epic-а после
рестарта сказано в тексте шага 5. Блок Orchestrator в заметке называет условие: «with the Wave boundary switch on».

**Подписи схем.** Временный скрипт `test-results/gr21/check-labels.ts` (в commit не входит) берёт `edgeShape`,
`litParts`, `boxOf` и `noteLines` из `src/renderer/guide/scene/model.ts`. Ширина подписи считается как 6,2 × число
символов + 14, высота — 19 (`LivingScene.tsx:55-56`). Скрипт проверил обе схемы на EN и RU: каждый шаг и наведение на
каждый блок, всего 26 состояний на язык. Горящие подписи сравниваются друг с другом, с каждым блоком (допуск 0 px, углы
считаются), с каждым заголовком области и с краем viewBox. Кривые проверены на то, что не проходят по чужим блокам и
заголовкам областей. Заметки проверены на то, что помещаются в ширину блока. Результат: `problems: 0`, наименьший
зазор подписи — 5 px, exit 0. По дороге скрипт нашёл и это исправлено: подпись `git fetch, pnpm` касалась
`UpdateBuilder` (0 px) и стала `git, pnpm`; две заметки RU не помещались в ширину блока и сокращены.

**Пункты «Что происходит».** Все есть в Topic-е:

- только Stable copy — summary и текст 1;
- проверка и что считается Available update — шаг 1 и текст 1;
- точка на chip — шаг 1;
- строки Settings → General — заметка Settings, шаги 2 и 6;
- «Update worfy» в палитре — шаг 2;
- граница Wave — шаг 5;
- сборка в clone — шаг 2, текст 2 и Flow;
- пока идёт сборка — шаг 2 («2/3 Installing dependencies»);
- рестарт — шаг 3 и текст 3;
- Harness после Update — шаг 4; Harness out of date — текст 4;
- откат — шаг 6;
- если новая копия не стартует — текст 3;
- What's new — шаг 7 и limits;
- Windows и Linked machine — limits.

Находка `page-updates` из map.md закрыта. Toast-ы по одному и строка Health не перечислены: Topic сжимает страницу,
а таблица toast-ов на 13 строк остаётся на Full page.

**Утверждения и их источники.** `u.md` = `docs/features/updates.md` на `2d76c3e5`.

| Что на схеме или в тексте | Источник |
|---|---|
| Summary: Update заменяет Stable copy сборкой main с её Harness; только Stable copy | `u.md:3-5`, `:11-14` |
| Summary, шаг 3: рестарт по Restart now / Restart when idle или на границе Wave | `u.md:83-84`, `:155-156` |
| Шаг 1, заметка проверки: через 10 с, потом раз в час; условия Available update; жёлтая точка | `u.md:16-24`, `:40` |
| Шаг 2: Update automatically включён по умолчанию, 20 минут тихого main; выключен — Update worfy в popover, Settings, палитре или Update в toast; шаг на chip, окно шире 1100 px | `u.md:76-83`, `:137-140` |
| Шаг 3, связи «swap at restart», «becomes previous»: worfy выходит, отдельный процесс отодвигает копию как previous и запускает сборку | `u.md:155-157`, `:176-179` |
| Шаг 4, блок Harness: Harness новой копии при первом старте, без второго диалога, со следующей Session | `u.md:188-189` |
| Шаг 5, связь «finish this Wave»: выключен по умолчанию; сообщение Orchestrator-у Project-а с Epic-ом в работе; ждёт 3 ч; продолжение Epic-а | `u.md:86-96`, `:107-110` |
| Шаг 6, связь «Roll back»: диалог, одна предыдущая копия, отказ во время работы, ожидание следующего commit-а | `u.md:199-208` |
| Шаг 7, связь «What's new»: PR между копиями, одно сравнение, новые сверху | `u.md:231-235` |
| Текст 1: только Stable copy; публичный API без входа и без token gh; условия Available update; только head main | `u.md:11-14`, `:17-24`, `:31`, `:261-263` |
| Текст 2: сборка как у `pnpm install:stable`, clone в папке данных, низкий приоритет; предок main настроенного remote; checkout не трогается; упавший commit сам не собирается | `u.md:116-119`, `:126-129`, `:147-153`, `:268-270` |
| Текст 3: что значит «ничего не работает»; Restart now во время работы; повторное сравнение; помощник после выхода; откат руками | `u.md:157-161`, `:163-165`, `:170-171`, `:211-224`, `:272-275` |
| Текст 4: Harness out of date — акцент и точка у Update Harness, жёлтая точка на chip, toast с Update, строка Health Harness plugin | `u.md:193-195` |
| Шаг 3: сборка ждёт нажатия, пока Install updates at a Wave boundary выключен | `u.md:83-88` |
| Limits: 60 запросов, 1–4 на проверку, 15 с; git 30 мин, нет проверки места; одна копия; 250 commit-ов, commit без PR; Linked machine; Windows | `u.md:31-34`, `:151-152`, `:234-235`, `:242-245`, `:256-257`, `:281-282` |
| Flow: `UpdateChecks` 10 с и раз в час; сервис пишет итог и читает snapshot из `state.json` | `src/main/update/check.ts:1-3`, `src/main/ipc/update.ts:107-117`, `:292-296` |
| Flow: `update.changed` каждому окну; store, chip, toast-ы, Settings, палитра рисуют snapshot | `src/main/ipc/update.ts:480-483`, `src/renderer/update/store.ts:1-3`, `u.md:315-319` |
| Flow: `UpdateBuilder` пишет шаг в state перед каждым процессом, собирает в clone, по одной | `src/main/update/build.ts:1-3`, `:17-21` |
| Flow: Restarts запускает `install-stable.mjs` и выходит; помощник пишет `result.json`, его читают при старте | `src/main/update/restart.ts:4-14`, `:300-302` |

**Tokens.** Автор: около 170 тыс. токенов контекста (точного счётчика у агента нет).
