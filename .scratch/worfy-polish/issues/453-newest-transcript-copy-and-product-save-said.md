# 453 — Session из двух папок Claude Code открывается по новой копии; неудавшаяся просьба сохранить файлы Product Session видна

Type: task
Status: claimed 2026-12-25T05:20Z
Branch: worfy-polish/453
Blocked by: —
Source: глубокий review личных файлов, 2026-12-25 (Opus; Fable этого не нашёл); цепочки перечитаны Orchestrator-ом на ee1f15a52, test-ов ещё нет

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. Человек скопировал `~/.claude` в другую папку, задал `CLAUDE_CONFIG_DIR` в профиле shell и продолжил там старую Session. Список показывает новое время и новый заголовок (`src/main/claude-home/registry.ts:1328`), а разговор, Subagent-ы, ход и поиск берут старую копию: `transcriptPath` (`registry.ts:1354`) отдаёт файл первой папки, где он есть, `search.ts:179` оставляет первую копию. ADR-0124, пункт 3, и `docs/features/transcripts-and-usage.md:209-210` обещают обратное: «read once, from its newest file». `transcriptPath` общего registry сравнивает mtime найденных копий и отдаёт новейшую; поиск и `transcriptFiles` идут тем же правилом. Открытый разговор, у которого новейшей стала другая копия, перечитывается с неё. Одна папка в списке: лишнего чтения с диска нет. Проверь и остальные места, которые ищут файл по sessionId в нескольких папках (Codex тоже).
2. Close или Archive Product Session просит Orchestrator сохранить `docs/product/`. Если Profile не ответил, git вернул ошибку или сообщение не ушло, `signal()` отвечает `unknown` и не бросает (`src/main/product/save-signal.ts:471`, `:489`), а `src/main/agent/app-node-sessions.ts:121` ответ отбрасывает: ни на экране, ни в log ничего. При `unknown` и `autopilot` человек видит notice с причиной (текст `saveAnswer`), причина идёт и в log. `sent`, `nothing`, `already`, `silent` молчат, как сейчас. Строки `unknown` в таблице `docs/features/product-session.md` нет: добавь.

## Готово, когда

- [ ] Test-ы на каждый пункт, красные без исправления: для 1 две папки-fixture с одним sessionId, вторая копия новее и длиннее на сообщение (`transcriptPath`, поиск, Subagent-ы); для 2 `SaveSignal`, у которого отправка отклоняется, и случай Autopilot.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` over the 6 changed test files exit 0; without the change of src 9 of 12 tests of the copies and 3 of 6 of the notice are red · mac - · 440977b5f4dc98793e8b722426ffe748c52fd892
- [ ] Прежние test-ы registry, поиска и Product Session зелёные, mutant-ы красные. `docs/features/product-session.md` и `transcripts-and-usage.md` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 108 test files of the touched modules exit 0; 22 mutants red; `pnpm typecheck` exit 0; both feature pages read against the code · mac - · 440977b5f4dc98793e8b722426ffe748c52fd892
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/claude-home/registry.ts`, `src/main/claude-home/search.ts`, `src/main/agent/app-node-sessions.ts`, `src/main/product/save-signal.ts`

## Итог

- **Оба пункта подтверждены красными test-ами**: на коде до исправления красные 9 из 12 test-ов первого пункта и 3 из 6 второго, остальные держат прежнее поведение.
- **Одно правило выбора копии** — `newestFirst` в `src/main/claude-home/newest-copy.ts`: новейшая по mtime, при равном времени первая в списке, как в списке Session. С одной папкой файл не спрашивается вовсе.
- **`transcriptPath`** общего registry берёт путь из каждой папки и отдаёт новейший. Через него идут разговор, Subagent-ы, ход, «Fork from here», Bindings, продолжение после рестарта, выход. Поиск выбирает файл тем же правилом.
- **Открытый разговор** перечитывается сам: cursor помнит файл, другой файл читается с начала. А push Subagent-ов, хода и Bindings держал найденный путь до 5 минут (safety tick Session в покое). Теперь, если Session изменилась, а её файл нет, и папок несколько, путь ищется заново (`src/main/push/transcripts.ts`).
- **Остальные места.** Flight Recorder и путь к файлу Run-а для ledger-а тоже брали первую папку: красные test-ы есть, исправлено. Живой Run замечает и копию, которая стала новейшей позже. Work track, ledger, проход по другим Project-ам и архив уже брали новейшую. Очистке Masking хватает любой копии. У Codex выбирать не из чего: worfy не ищет rollout по id, разговор отдаёт один app-server, а время thread-а архив берёт самое позднее из всех папок.
- **Close и Archive Product Session.** При `unknown` и `autopilot` каждое окно получает событие `product.notSaved` и показывает error toast «The Product Session ended, and its files may not be saved. …» с текстом `saveAnswer`; тот же текст идёт в log. Toast один на Project, виден, пока Project активен, и стоит до закрытия. Linked machine получает причину через Masking.

Что стоит знать:

- В Project-е без git каждый Close и Archive Product Session теперь даёт toast с ошибкой git: сохранить там действительно нечем.
- Папка из списка, которую нельзя прочитать, теперь мешает открыть и Session, которая есть в первой папке. Список Session в этом случае и раньше отвечал ошибкой.
- Две копии внутри одной папки (Session в двух каталогах `projects/`) не тронуты: ticket просит при одной папке ничего не менять.

Проверено: test-файлы затронутых модулей (108 файлов, exit 0); изменённые test-файлы с `--repeats 9` (exit 0); `pnpm typecheck` и eslint изменённых файлов (exit 0). 22 mutant-а красные; три сначала выжили, для них добавлены два test-а.

Не проверено: настоящие Claude Code и Codex, e2e, Windows, окно приложения. В `test/e2e/session-archive.spec.ts` добавлено ожидание нового toast-а: Project там не git, первым его проверит CI. Весь набор и gate fast по брифу не запускались.
