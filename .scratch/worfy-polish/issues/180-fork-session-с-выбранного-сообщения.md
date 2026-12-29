# 180 — Fork Session с выбранного сообщения: «Fork from here» в transcript-е

Type: task
Status: done 2026-12-03T03:32Z
PR: #2553
Branch: worfy-polish/180
Blocked by: None — can start immediately
Source: решение владельца 2026-11-28 (тема claude-projects-parity, Q5, пункт 5д: «все да») —
[просьба Product Session](../../../docs/product/claude-projects-parity/для-orchestrator-а-polish.md), раздел 1;
[заметка темы](../../../docs/product/claude-projects-parity/research-что-уже-есть-разговор-library-удобства.md),
раздел C, строка C2.

Кто: агент. Глубина review — `medium`.

## Что происходит

- Действия Fork в worfy нет ни в transcript-е Session, ни на Session Node.
- worfy fork не вызывает никогда. Комментарий у `sessionId` в `src/main/vendors/claude/options.ts:289`: «the SDK takes it
  there only together with forkSession, which worfy never asks for».
- В Claude Code это `/fork` (с 2.1.77 — `/branch`, с 2.1.212 копия идёт фоновой Session), в Claude Projects — отдельные
  thread-ы.
- Типы SDK 0.3.289 (лежит в `node_modules` основного checkout) описывают `forkSession` с `upToMessageId`. `package.json`
  на origin/main закрепляет `@anthropic-ai/claude-agent-sdk` 0.3.322 (`package.json:29`); 0.3.322 никто не проверял.
- Fork пишет новый transcript, поэтому правило «two processes must not write one transcript»
  (`docs/features/sessions.md:161`) не задето.

## Что строить

1. На сообщении transcript-а Session — пункт «Fork from here». Он открывает новую Session Node, которая продолжает
   разговор с этого места.
2. Исходная Session не меняется.

## Где в коде

- `src/main/vendors/claude/options.ts` — `resume` и `sessionId` в опциях запуска Session; `forkSession` worfy не
  передаёт.
- `src/renderer/session/Transcript.tsx` — transcript Session.
- `package.json` — версия SDK.

## Готово, когда

- [ ] Сначала — проверка SDK: есть ли в версии SDK, которую закрепляет `package.json` на origin/main (сейчас 0.3.322),
  продолжение с конкретного сообщения, а не только с конца разговора. Ответ записан в «Итог» этого Ticket-а: версия,
  имя опции и место в типах SDK, как проверено. Если SDK такого не умеет — implementer останавливается и сообщает
  Orchestrator-у; обходной путь не строится.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/session-fork.test.ts` exit 0: the real forkSession of @anthropic-ai/claude-agent-sdk 0.3.332 (before the fix exit 1, 33 failed) · mac - · f59edf528138f74b18a4ad01edd1c904b57f50d5
  - evidence: review pass · PR #2553 · - - · 177bd6e89a995c2ed6489f665d2e2e1b241a754e
- [ ] «Fork from here» на сообщении открывает новую Session Node, которая продолжает разговор с этого сообщения;
  исходная Session и её transcript не меняются. Test на это, красный до правки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/session-fork.test.ts test/unit/session-fork.test.tsx` exit 0, 57 passed · mac - · f59edf528138f74b18a4ad01edd1c904b57f50d5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/session-fork.test.ts test/contract/session-fork-worker.test.ts test/contract/session-fork-app.test.ts test/unit/session-fork.test.tsx` exit 0 (before the round 2 fixes exit 1) · mac - · b3f6cf7a324d78e9d60cff3186840b3527a8739f
  - evidence: review pass · PR #2553 · - - · 177bd6e89a995c2ed6489f665d2e2e1b241a754e
- [x] (вручную) Сделай: в Stable worfy открой Session с разговором, на сообщении в середине выбери «Fork from here» →
  Должно быть: появилась новая Session Node, она помнит разговор до этого сообщения и не помнит, что было после;
  исходная Session не изменилась.
  - needs: mac stable
  - evidence: owner-check pass · 2026-12-29: accepted by use, not checked: the owner accepted the list of features in daily use · mac stable · adb9a18a1bc883b8febb5b508c30ee7f415abbf8
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint`, `pnpm typecheck` and the unit and contract test files of the touched modules (422 files, 11643 passed, 79 skipped), exit 0 each · mac - · f59edf528138f74b18a4ad01edd1c904b57f50d5
  - evidence: test-run pass · `pnpm lint`, `pnpm typecheck` and the unit and contract test files of the touched modules (426 files, 11830 passed, 79 skipped), exit 0 each; `pnpm test:perf` exit 0 · mac - · b3f6cf7a324d78e9d60cff3186840b3527a8739f
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47010445838/job/143957337759 · ci - · 177bd6e89a995c2ed6489f665d2e2e1b241a754e

## Итог

**Проверка SDK (пункт 1): умеет.** `package.json:32` закрепляет `@anthropic-ai/claude-agent-sdk` **0.3.332** (не 0.3.322,
как написано в пункте); в `node_modules` та же версия. Типы, `sdk.d.ts`:
- функция `forkSession(sessionId, options)` (строка 909), `upToMessageId` (927): копия transcript-а до сообщения с этим
  `uuid` **включительно**; ответ — `sessionId`, который берёт обычный `resume`;
- опции запроса `resume` + `forkSession` (1854) + `resumeSessionAt` (2285): «up to and including the message».

Проверено чтением типов и кода установленной версии, а функция — ещё и test-ом на настоящей функции SDK (Claude Code при
этом не запускается). worfy передаёт `uuid` записи transcript-а — единственный id сообщения, который в файле есть у обеих
сторон разговора.

**Выбрана функция, а не опции запроса.** С опциями новый transcript появился бы только после первого сообщения: до него
view пустой, а после перезапуска worfy место fork-а потеряно; без запуска Claude Code это не проверить. Функция
копирует сразу, и новая Session Node — обычный Resume копии. Читает и пишет она через `sessionStore` worfy
(`src/main/vendors/claude/fork-copy.ts`): сама SDK ищет в `CLAUDE_CONFIG_DIR` процесса, а не в Claude home worfy. Исходный файл
никто не пишет; новый создаётся рядом, с правами 0600, только если имени ещё нет.

ADR-0005: Amendment 2026-12-03, назван Orchestrator-ом; владелец увидит в утреннем отчёте.

**Решения, где Ticket молчит:**
- Пункт есть на сообщении человека и на тексте агента. Нет: tool call и его результат, thinking, сообщение Subagent-а, текст
  Claude Code (напоминание, свой ответ, итог сжатия, отметка прерывания), запись, где текст вместе с tool call. На сообщении
  человека разговор кончается этим сообщением, без ответа; сама новая Session ничего не отправляет.
- Права — не больше, чем у источника: у живой Session берутся её model, effort и permission mode, у остановленной —
  сохранённые на её Node; не прочитались или не записались — отказ, а не режим по умолчанию. MCP servers, выключенные для
  живого источника, выключены и тут. «Always allow» не копируется. У Session под Autopilot берутся picks Node, а не её
  `bypassPermissions`; новая Session — обычная, с человеком.
- Папка — та же, что у источника (worktree тоже); её нет — «Folder no longer exists». Своего worktree fork не создаёт.
- Источник может работать, быть закончен или в архиве (и остаётся там). Его Node, процесс, очередь и черновик не
  трогаются и не копируются.
- Codex — нет пункта и отказ словами. Product Session — тоже: её Mind map принадлежит одному разговору. Session из terminal
  или Claude desktop — нет пункта и отказ: worfy не знает её permission mode. Fork Orchestrator-а — обычная Session.
- Linked machine только для чтения — нет пункта; с полным доступом — как New session (канал `write`).
- После сжатия: сообщение до границы даёт копию до границы, после — копия держит границу и итог сжатия.
- id живого сообщения берётся из файла: текст — по id сообщения и тексту, prompt — по тексту и следующему событию. Пока агент
  не ответил на prompt, пункта на нём нет. Сообщение раньше прочитанного окна получает пункт после «Load earlier».
- Два одинаковых блока текста в одном сообщении пункта не получают: какой из них какой, по файлу не узнать.
- Кнопка видна (и нажимается) под указателем или при фокусе в строке; второе нажатие, пока fork делается, ничего не делает. Отказ — toast.
  Ушёл в другую Session — назад не возвращает. Имя копии — по умолчанию SDK («… (fork)»).
- Fork делает worker thread — свой на каждый fork (`fork-worker.ts`, как у transcript index: `?modulePath`); main (`fork.ts`)
  получает id или текст отказа. Worker умер, не стартовал или не ответил за 60 секунд — отказ «The copy of the transcript
  stopped before it was whole», его файл main убирает; копию в main worfy не делает никогда. Отказ убирает и picks из
  `session-settings.json`.
- Страницы `docs/features/sessions.md` и `docs/features/transcripts-and-usage.md` дополнены; перевод — по общему правилу.

Проверки первого круга (commit f59edf528):
- `test/contract/session-fork.test.ts` написан до правки: exit 1, 33 failed из 33. `test/unit/session-fork.test.tsx` написан
  после кода окна; что он ловит, показывают мутанты.
- оба файла после правки — exit 0, 57 passed; unit и contract test-ы затронутых модулей — 422 файла, 11643 passed, exit 0.
  Правка изменила ожидания `claude-home-registry.test.ts` и `session-history-tail.test.tsx`: у события появилось поле
  `recordUuid`.
- `pnpm typecheck`, `pnpm lint` — exit 0. gate fast не запускался (бриф): весь набор — CI.
- 43 мутанта (права и picks, выключенные MCP, папка, вид Node, место копии, каждое правило «какие сообщения», сопоставление
  живых событий, каждое условие пункта в окне) — красные; один («prompt из любого промежутка») сначала был зелёным, test
  добавлен.

Проверки второго круга (после review, commit b3f6cf7a3):
- test-ы до правок кода: `session-fork.test.ts` и `session-fork-worker.test.ts` не собирались (нет `fork-copy.ts`),
  `session-fork-app.test.ts` 1 failed, `session-fork.test.tsx` 3 failed (одинаковые блоки, CSS и test потока deltas, который
  потом переписан на `foldTranscript`: код `fold.ts` не менялся). После — exit 0.
- `pnpm test:perf`, сценарий `session-fork` (120 000 записей, около 150 МБ): копия в main — 212,6 мс (лучший из трёх), красный;
  в worker-е — p99 2,4 мс, самый длинный блок 5,3 мс.
- Worker и SDK внутри `app.asar` — test: настоящий архив, настоящая функция SDK, Node из Electron. Файл из `electron-vite build`
  проверен тем же test-ом локально (в CI сборки нет, он пропускается). Сама упакованная worfy не запускалась.
- Разговор с отмоткой (ветка `parentUuid`): копия продолжает ветку выбранного сообщения — test.
- unit и contract test-ы затронутых модулей — 426 файлов, 11830 passed, 79 skipped, exit 0; `pnpm typecheck`, `pnpm lint` — exit 0.
- 34 мутанта (все названные в review) — красные; два («последний» и «первый из одинаковых блоков файла») сначала были
  зелёными, test дополнен.
- Не проверено: настоящий Claude Code на копии (пункт 3, вручную); вид кнопки глазами; worker в упакованной worfy; на Windows —
  удаление недописанного файла сразу после остановки worker-а посреди записи. Пустой файл остаётся, если worker
  остановлен между созданием файла и сообщением о нём; picks и копия — если после копии не удалась запись самой Node. Весь
  набор и `ci-ok` — CI, ждёт Orchestrator.
