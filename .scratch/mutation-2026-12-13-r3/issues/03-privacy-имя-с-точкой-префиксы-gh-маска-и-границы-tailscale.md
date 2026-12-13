# 03 — Privacy: имя с точкой в домашнем пути, все префиксы token-ов GitHub, маска из 3 символов, границы Tailscale

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — HIGH», находки H6 и H7; раздел «Выжившие — MED», находки M14 и M15

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `76a5016f1` `harness/lib/privacy.cjs` ищет личные данные в тексте, который уходит наружу (PR, evidence,
файлы репозитория: `scripts/check-personal.mjs`, `bin/evidence-check`, `bin/land`), и прячет найденное маской:

- `:111` — `standInName` (с `:110`): имя домашней папки считается выдуманным (stand-in), если оно из списка
  `STAND_IN_NAMES` (`:75`) или целиком переменная, `…` или начинается с точки. Иначе путь `/Users/<имя>/` или
  `C:\Users\<имя>` — находка `home-path` (`:83`, `:85`).
- `:99` — token-ы GitHub `ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_` — находка `token`.
- `:95` — адреса Tailscale 100.64.x.x … 100.127.x.x — находка `tailscale-ip`.
- `:214` — `mask` (с `:212`): у значения длиннее 3 символов видны первые два, у значения из 2–3 символов — один.

Четыре выживших mutant-а, test-ы остаются зелёными:

- H6 — regex на `:111` теряет `^`: любое имя с точкой (выдуманный пример — `jane.roe`) совпадает с хвостом `\..*` и
  читается как stand-in. Настоящее имя человека в домашнем пути уходит в PR, и проверка его не находит.
- H7 — `gh[pousr]_` → `gh[pous]_` (`:99`): test есть только на `ghp_`
  (`test/unit/check-personal.test.ts:85`), поэтому правило может молча потерять любой другой префикс; с этим mutant-ом
  token `ghr_` уходит в текст.
- M14 — `> 3` → `>= 3` (`:214`): маска значения из 3 символов показывает 2 из 3.
- M15 — `6[4-9]` → `6[5-9]` (`:95`): адреса 100.64.x.x не находятся; ни одна граница диапазона test-ом не проверена
  (fixture — 100.101.x.x).

## Что делаем

Добавить test-ы в `test/unit/privacy-host.test.ts` (модуль подключён напрямую, `:18`), новым блоком `describe` после
`findings and maskText with options.hostname` (`:77`):

1. `findings` на домашнем пути macOS и пути Windows с выдуманным именем с точкой (`jane.roe`) → одна находка
   `home-path` на каждом.
2. `findings` на token-е каждого префикса `ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_` (и 20+ символов после него) → находка
   `token` на каждом.
3. `mask("abc") === "a…(3)"` и `mask("abcd") === "ab…(4)"`.
4. `findings` на первом (100.64.x.x) и последнем (100.127.x.x) адресе диапазона → `tailscale-ip`; на 100.63.x.x и
   100.128.x.x — нет.

Все значения выдуманные и собираются из частей во время test-а (как имена хостов в этом файле, `:20`–`:25`), чтобы
`scripts/check-personal.mjs` не нашёл их в самом test-файле. Настоящие имена людей и машин не используются. Тип
`Privacy` файла (`:11`) пока не называет `mask`; его можно дописать.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

Это изменение относится к скриптам Harness: кроме `ci-ok`, должен быть зелёным CI job Windows harness-scripts.

## Готово, когда

- [ ] Новые test-ы в `test/unit/privacy-host.test.ts` убивают каждый свой mutant: «regex `standInName` без `^`»
      (`harness/lib/privacy.cjs:111`), «`gh[pousr]_` → `gh[pous]_`» (`:99`), «`> 3` → `>= 3` в `mask`» (`:214`),
      «`6[4-9]` → `6[5-9]`» (`:95`). Исполнитель ставит каждый mutant отдельно в своём worktree, запускает файл
      (`node scripts/vitest-electron.mjs test/unit/privacy-host.test.ts`), снимает mutant
      (`git checkout -- harness/lib/privacy.cjs`) и записывает exit code каждого из четырёх прогонов с mutant-ом (не 0)
      и прогона без mutant-а (0) как evidence.
  - evidence: test-run pass · mutant H6 (standInName regex without ^): `node scripts/vitest-electron.mjs test/unit/privacy-host.test.ts` exit 1; mutant H7 (gh[pous]_): same command exit 1; mutant M14 (>= 3 in mask): exit 1; mutant M15 (6[5-9]): exit 1; without a mutant: exit 0 · mac - · 17c48898dd48e7afcc27ddddb845bcbea0453143
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные; `node scripts/check-personal.mjs` — exit 0.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/privacy-host.test.ts test/unit/check-personal.test.ts` exit 0 (97 passed); `node scripts/check-personal.mjs` exit 0; git diff origin/main shows only added lines in the test file · mac - · 17c48898dd48e7afcc27ddddb845bcbea0453143
- [ ] CI job Windows harness-scripts зелёный на head PR.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/privacy-host.test.ts` — критерии 1 и 2 (extend: новый блок после `:77`)

## Где в коде

- `harness/lib/privacy.cjs` — `STAND_IN_NAMES` (`:75`), `home-path` (`:83`, `:85`), `tailscale-ip` (`:95`), token-ы GitHub (`:99`), `standInName` (`:110`), `mask` (`:212`).
- `test/unit/privacy-host.test.ts` — тип `Privacy` (`:11`), подключение модуля (`:18`), значения из частей (`:20`–`:25`), блок `findings` (`:77`).

## Итог

- Новый блок `findings and mask at the edges of a rule` (`test/unit/privacy-host.test.ts:105`): имя домашней папки
  с точкой внутри (`jane.roe`) на пути macOS и Windows — одна находка `home-path` (`:116`); имя, которое начинается
  с точки, по-прежнему stand-in (`:123`); token с каждым префиксом `ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_` — находка
  `token` (`:127`); `mask` для 0–4 символов (`:132`); первый (100.64.x.x) и последний (100.127.x.x) адрес диапазона —
  `tailscale-ip`, адреса 100.63.x.x и 100.128.x.x — нет (`:142`, `:149`). Пути, token-ы и адреса собираются из частей, все значения выдуманные.
- В тип `Privacy` дописан `mask` (`:16`). Существующие test-ы не тронуты: в diff файла только добавленные строки.
- Код верен и сейчас: правки в `harness/lib/privacy.cjs` нет.
- Mutant-ы в своём worktree, `node scripts/vitest-electron.mjs test/unit/privacy-host.test.ts`: H6 (`^` убран из
  regex `standInName`, `:111`) — exit 1, красные оба test-а пути с точкой; H7 (`gh[pous]_`, `:99`) — exit 1, красный
  test `ghr_`; M14 (`>= 3` в `mask`, `:214`) — exit 1, красный `mask("abc")`; M15 (`6[5-9]`, `:95`) — exit 1,
  красный test первого адреса; сверх Ticket-а `12[0-8]` вместо `12[0-7]` — exit 1, красный test адреса над
  диапазоном. Без mutant-а — exit 0.
