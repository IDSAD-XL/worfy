# 09 — Раздел «Harness без приложения» в описании Harness (en, ru)

Type: task
Status: done 2026-12-07T15:41Z
PR: #2784
Branch: worfy-harness-standalone/09
Blocked by: 01, 07, 08
Source: [spec.md](../spec.md), «Ticket-ы», строка 09; «Решения по реализации» («Инструкция», «Обновление руками»);
решение владельца Q10 (объявлять незнакомым людям — после решения по лицензии); «Риски» (установка из клона); истории
1, 2, 3, 15, 21, 22; «Волны», Wave 3

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- `docs/features/harness.md` описывает установку из приложения (раздел «Installing from the app») и plugin; ручной
  установки нет. То же в переводе `docs/features/ru/harness.md`.
- Ticket-ы 01, 07 и 08 дают команды: установка через manifest в корне, проверка машины, qmd по согласию.

## Что строить

1. Раздел **«Harness without the app»** в `docs/features/harness.md` и его перевод в `docs/features/ru/harness.md`:
   установка, обновление (команда и как включить auto-update), удаление, `machine-check`, qmd по согласию, Git Bash
   обязателен на Windows, установка из клона — для разработки, что остаётся только в приложении (Autopilot,
   notifications, Mind map, Cards, Browser, Linked machines), конец Wave — команда следующей Wave.
2. Строку в `README.md`, которая зовёт незнакомых людей ставить Harness, **не добавлять**: она ждёт решения владельца
   по лицензии.

## Где в коде

- `docs/features/harness.md` — новый раздел
- `docs/features/ru/harness.md` — перевод

## Готово, когда

- [ ] Раздел «Harness without the app» есть в `docs/features/harness.md` и в переводе; каждая команда раздела
      совпадает с командой из Ticket-ов 01, 07 и 08.
  - evidence: commit pass · worfy-harness-standalone/09: the section Harness without the app in the Harness page (en, ru) · - - · 78a24b1d3e69649de196165481f1e8c94891ea9f
  - evidence: review pass · PR #2784 · - - · 334544f627c0ca4fa2a8fc9cb48a6afbf04ba89c
- [ ] `README.md` не менялся.
  - evidence: test-run pass · `git diff --quiet origin/main -- README.md` exit 0 · mac - · 78a24b1d3e69649de196165481f1e8c94891ea9f
  - evidence: review pass · PR #2784 · - - · 334544f627c0ca4fa2a8fc9cb48a6afbf04ba89c
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47855782853/job/146759457376 · ci - · 334544f627c0ca4fa2a8fc9cb48a6afbf04ba89c

## Итог

Раздел `## Harness without the app` стоит в `docs/features/harness.md` между «Installing from the app» и «Plugin», по
шаблону страниц (Behaviour, How it works, Implementation), и тот же раздел — в `docs/features/ru/harness.md`. Вступление
страницы называет теперь три Feature. Behaviour: установка двумя командами через manifest в корне, где лежит копия
plugin-а (`installPath` в `plugins/installed_plugins.json`), `machine-check`, `qmd-install` с тремя ответами,
`/worfy:connect-project` в терминале, строка `Next wave:` в конце Wave, обновление и включение auto-update, удаление и
что после него остаётся, что есть только в приложении; подразделы «On Windows» (Git Bash обязателен), «From a clone, for
development» и «Next to the app» (ручная установка рядом с приложением, status line после удаления приложения).
`README.md` не менялся.

Каждая команда раздела сверена с кодом `origin/main` (`475a8e558`); расхождений между «Итог» Ticket-ов 01–08 и кодом не нашлось:

- установка `claude plugin marketplace add IDSAD-XL/worfy` и `claude plugin install worfy@worfy-harness --scope user` —
  ADR-0122, «Решение» п. 1; `.claude-plugin/marketplace.json:2,8,9` (имя `worfy-harness`, plugin `worfy`,
  `./harness`); те же аргументы в `test/contract/harness-github-marketplace.test.ts:160-161`; версия из
  `plugin list --json` — там же `:126`;
- обновление `claude plugin marketplace update worfy-harness` и `claude plugin update worfy@worfy-harness --scope user`
  — ADR-0122 п. 3, test `:211-212`; auto-update (`/plugin` → Marketplaces, `"autoUpdate": true` в
  `extraKnownMarketplaces`, переменные) — ADR-0122 п. 3 (это поведение Claude Code, в коде worfy его нет);
- удаление `claude plugin uninstall worfy@worfy-harness --scope user` и `claude plugin marketplace remove worfy-harness`
  — ADR-0122 п. 4, test `:168-169`; оставшиеся следы — «Итог» Ticket-а 01;
- `node "<plugin>/bin/machine-check"` — `harness/bin/machine-check:40` (без аргументов), строки `:302-315` (формат,
  `run:`, `Ready: nothing is missing.`, `Not ready: …`), exit `:19`, `:321`; порядок строк `:278-284`; Claude Code
  2.1.332 `:31`, node 22 `:32`; Git Bash и `winget install Git.Git` `:36,38,167-194`; jq на Windows — `warn`
  (`:142`); запуск через `node` — как в шаге CI (`.github/workflows/ci.yml:725`);
- `node "<plugin>/bin/qmd-install"` и ответы `--yes [<profile>...]`, `--yes --no-models [<profile>...]`, `--no` —
  `harness/bin/qmd-install:6-9,77-89` (вопрос печатает именно `node "<путь>/qmd-install"`, `:34`), exit `:22-23`;
  `npm install -g @tobilu/qmd@2.8.3` — `harness/lib/qmd-common.cjs:49-50`; файл ответа `qmd-models` — там же `:30`;
- `/worfy:connect-project <folder> <full|silent>`, `--facts`, `gh auth status` — `harness/skills/connect-project/SKILL.md:9,122,126`;
- `/worfy:epic-wave tickets 06, 07 of epic <epic>` и `no command: …` — `harness/bin/wave-brief:336-354`, строка
  `Next wave:` — `harness/skills/epic-wave/step-5-report.md:114-116`;
- шаги CI job-а в разделе Implementation — `.github/workflows/ci.yml:676-760` (machine-check до установки,
  `check.sh .`, потом qmd).

Решено по ходу, где Ticket молчит:

- **Где взять `<plugin>`.** Скрипты `machine-check` и `qmd-install` не лежат в PATH: без приложения копия plugin-а — в
  кеше Claude Code. Раздел называет её папку так, как её находит скрипт CI job-а (`installPath` у `worfy@worfy-harness`
  в `plugins/installed_plugins.json`, `harness/bin/tests/fixtures/standalone-project/check.sh:52-59`), а skills — через
  `${CLAUDE_PLUGIN_ROOT}`.
- **Перевод догнан до английской страницы.** Русская страница несла `same-pr`, хотя в ней не было трёх правок
  английской: раздела «A Harness installed by hand» (Ticket 06), абзаца «A wait does not hold the turn»
  (`worfy-polish` 204) и строки `qmd-install` (Ticket 08). Раз этот PR правит обе страницы, они переведены тоже, и
  `same-pr` после merge верен (ADR-0088, `docs/features/README.md`, «Translation»).
- **Linux назван только у CI job-а**: правило `docs/features/README.md` («Linux is not described: it has no package»)
  про приложение, а job `harness-standalone` идёт и на Linux.
- **Размер страницы.** `docs/features/harness.md` и до этого Ticket-а был длиннее 400 строк (704); раздел добавляет
  ~150. Разделить страницу на две — правка вне trail-а (новая страница и строка в `docs/features/README.md`), здесь не
  сделана.

Проверки: `node scripts/check-feature-docs.mjs` — exit 0 (46 страниц); `node scripts/feature-docs-lag.mjs` — exit 0,
`harness.md` в списке отставших нет; `node scripts/vitest-electron.mjs test/unit/check-feature-docs.test.ts
test/unit/feature-docs-lag.test.ts test/unit/feature-pages-line-ends.test.ts test/contract/feature-pages-in-build.test.ts`
— exit 0 (72 test-а); `pnpm typecheck`, `pnpm lint` — exit 0. `pnpm test` целиком и gate fast не запускались (бриф: gate
на этом Mac виснет в `test/contract/getting-started-state.test.ts`); пункт 3 — `ci-ok` на head PR. Установка с GitHub по
сети не проверена ни здесь, ни в test-ах: её проверяет приёмка владельца, Ticket 10.
