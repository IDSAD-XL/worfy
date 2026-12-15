# 24 — Topic Terminal: Snippet terminals и закрытие на Windows

Type: task
Status: done 2026-12-15T19:41Z
PR: #3111
Branch: worfy-guide-refresh/24
Blocked by: —
Source: [spec.md](../spec.md), раздел «Аудит», секция `canvas` (Topic `terminal`); находки `terminal-*` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

По плану Orchestrator-а `terminal` шёл в одном Ticket-е с `cards` и `browser`. Он выделен в свой Ticket, чтобы на
PR была одна папка Topic-а (spec, «Отступления от плана»).

Topic `terminal` (`src/renderer/guide/topics/terminal/`) сверен с `terminal.md` на `d2ca34cf`. С тех пор у страницы 4
commit-а.

**Что Topic говорит неверно.**

- `terminal-S1`. `step2`: «Closing the Node ends the shell». На Windows закрытие Node-а завершает все процессы под
  shell-ом в дереве процессов, без запроса, и несохранённое в них теряется (`terminal.md:126-128`). На macOS — SIGHUP
  shell-у и его группе процессов, SIGKILL через секунду (`terminal.md:144`).

**Чего в Topic-е нет (high).**

- `terminal-H1`. Snippet terminals: Run на блоке команды в чате Session-а запускает текст блока в том же shell и том же
  registry, без Terminal AI, не больше пяти (`terminal.md:177-188`, `:153`; кнопка — `sessions.md:255`). Это
  отдельный путь запуска: окно передаёт текст для запуска, а не папку (`terminal.md:88`).

## Что делаем

1. **Простой уровень.** Summary и новый шаг — Snippet terminals. Шаг 2 — закрытие на macOS и Windows.
2. **Under the hood.** Snippet terminals в том же registry; предел пять; что закрывает их; путь, где окно передаёт
   текст.
3. **Scene** — второй вход в shell: блок команды чата → Snippet terminal. Flow — если меняется поток.
4. **`topic.json`.** Источник `terminal.md` — sha базы PR-а.
5. Ссылка на `sessions` — Topic есть на origin/main.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречит его страница: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждая находка `stale` и `high` этого Ticket-а в [map.md](../map.md) покрыта, или «Итог» говорит, почему нет.
  - evidence: commit pass · worfy-guide-refresh/24: Topic Terminal names Snippet terminals and how closing ends a shell on macOS and Windows · - - · 1681d33079bfd29c5a13eb784a919ee76bc1f64c
- [ ] `topic.json` называет страницу с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `terminal`.
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0, no line names terminal · mac - · 1681d33079bfd29c5a13eb784a919ee76bc1f64c
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · 1681d33079bfd29c5a13eb784a919ee76bc1f64c
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on the 10 guide test files and map-of-worfy-svg exit 0, `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · 1681d33079bfd29c5a13eb784a919ee76bc1f64c
- [ ] (вручную) Снимки Topic-а Terminal: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Terminal.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6). Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/terminal/`

## Итог

Topic `terminal` обновлён в своей папке, других файлов PR не трогает. Scene (`spec.ts`, `TERMINAL_SCENE`) выросла до
900×556: под рамкой Canvas, вне её, стоят блок «Session chat» (группа `agents`, ведёт в Topic `sessions`) и под ним
«Snippet terminal» (группа `tools`), между ними одна связь «Run». Это второй вход в shell. Со shell-ом Node-а
Snippet terminal связью не соединён: у него свой shell (`terminal.md:177-178`), и линия к блоку Shell сказала бы, что
shell общий. Шестой шаг проигрывателя — Run на блоке команды. Шаг 2 говорит, чем закрытие Node-а завершает shell на
macOS и на Windows. Flow (Under the hood) получил блок «Snippet terminal» в renderer и `SnippetTerminals` в main над
`TerminalRegistry`, со связями `snippet.run`, `snippet.output` и «opens, with the text». `SnippetTerminals` стоит в колонке
main (x 320), над registry; связь «posts» к headless-экрану выходит из правой стороны registry, потому что верхнюю
кромку занял новый блок. В Under the
hood новый абзац о пути, где окно передаёт текст, строка в limits о пределе пять, два файла в таблице. `topic.json`
сверен с `docs/features/terminal.md` на `4bb4c4fd`: последний commit страницы, он же в базе PR-а (страница с тех пор
не менялась). `node scripts/guide-lag.mjs` больше не называет `terminal`.

Решено без владельца. Новых групп цветов нет: Session chat — `agents`, как Sessions на Map, а Snippet terminal — `tools`
(`scene-colours.ts`: «Cards, the Terminal, the Browser»). Русская подпись связи Limits → Terminal AI сокращена с
«может поставить на паузу» до «может приостановить». Причина: при наведении на Terminal AI старая подпись наезжала на
подпись «серый текст». Это было и на origin/main, а нашёл это расчёт рамок подписей (ниже).

**Находки map.md.** `terminal-S1` (stale) — шаг 2 EN и RU. `terminal-H1` (high) — summary, описание схемы, шаг 6, блоки
и связь Scene, Flow, абзац и строка limits в Under the hood. `terminal-L1` (low: Terminal AI на Haiku 5.5 с low effort,
`terminal.md:332`) не взят. Он необязателен, а строка limits о времени ответа и так длинная.

**Утверждения и их источники.** `t.md` = `docs/features/terminal.md`, `s.md` = `docs/features/sessions.md`, обе на
`4bb4c4fd9`. Остальные строки Topic-а не менялись, их таблица — в Итоге `.scratch/worfy-guide/issues/13-topic-terminal.md`.

| Что на схеме или в тексте | Источник |
|---|---|
| Summary и описание схемы: Run на блоке команды в чате Session-а запускает Snippet terminal, свой shell под блоком | `s.md:255-258`, `t.md:177-178` |
| Блок «Session chat», «a command block with Run»; связь «Run» к Snippet terminal | `s.md:255-260` |
| Блок «Snippet terminal», «a shell of its own, no Terminal AI» | `t.md:177-178`, `:181` |
| Шаг 2: закрытие Node-а завершает shell; на macOS SIGHUP группе процессов shell-а и SIGKILL через секунду, если shell не вышел | `t.md:14-15`, `:144-145` |
| Шаг 2: на Windows вместе с shell-ом завершаются процессы под ним, сразу и без вопроса, несохранённое теряется | `t.md:75-76`, `:128-132` |
| Шаг 6: shell выполняет текст блока в папке Session-а и завершается | `t.md:177-178`, `s.md:262` |
| Шаг 6: в нём нет Terminal AI; он остаётся до Close или выхода из worfy; у Session-а не больше пяти | `t.md:181`, `s.md:269-271`, `src/shared/terminal/snippet.ts:8` |
| UTH-текст: для Node-а Terminal-а renderer называет Project и Node, не папку и не программу | `t.md:86-88` |
| UTH-текст: Run на блоке команды — единственный путь, где окно даёт текст: Session, блок, текст, без папки и shell-а | `t.md:88-89`, `:181-182`, `src/shared/ipc/terminal.ts:24` |
| UTH-текст: папку Session-а main находит сам и отклоняет незнакомый Session | `t.md:181-183`, `src/main/terminal/snippets.ts:9-10` |
| UTH-текст: текст идёт в shell в `WORFY_RUN_COMMAND`, его никто не экранирует; нет shell integration и Terminal AI | `t.md:178-181`, `src/main/terminal/pty.ts:222` |
| UTH-текст: main — единственный подписчик, terminal переживает любой вид; его завершают Close, удаление Project-а и выход из worfy | `t.md:186-188`, `s.md:269`, `src/main/terminal/snippets.ts:5-6`, `:166` |
| UTH-схема: «Snippet terminal» в renderer, «under a command block»; связи `snippet.run` и `snippet.output` | `s.md:258`, `src/shared/ipc/terminal.ts:192`, `:221` |
| UTH-схема: `SnippetTerminals` «main subscribes; five per Session»; связь «opens, with the text» в `TerminalRegistry` | `t.md:153`, `:177`, `:186-187`, `src/main/terminal/snippets.ts:1-2`, `:102-103` |
| Таблица файлов: `src/main/terminal/snippets.ts`, `src/renderer/session/SnippetTerminal.tsx` | `t.md:153` |
| Limits: не больше пяти Snippet terminals у Session-а, завершённые считаются; шестой отклоняется, пока один не закрыт | `s.md:270-271`, `src/main/terminal/snippets.ts:102-103` |

**Подписи схем.** Временный скрипт (`test-results/terminal-geom.mjs`, не в commit-е) берёт `edgeShape` и `litParts` из
`scene/model.ts` и ширину подписи 6,2 × символов + 14 (`LivingScene.tsx:55-56`). Для каждого шага и наведения на
каждый блок обеих схем, EN и RU, он проверяет: подписи горящих связей не перекрываются; подпись не закрывает блок;
кривая не проходит через чужой блок; блоки не ближе 8 единиц друг к другу и лежат в viewBox; внутри рамки Canvas только
Terminal. Результат — «no problems», exit 0. На origin/main тот же скрипт нашёл одно перекрытие: RU, наведение на
Terminal AI, подписи «серый текст» и «может поставить на паузу». Оно исправлено.

**Tokens.** Автор: около 200 тыс. токенов контекста (точного счётчика у агента нет). Проверку оценивает Orchestrator.
