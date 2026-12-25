# 435 — Linked machine: долгий вызов не показан отказом, набранный текст раздела переживает обрыв

Type: task
Status: done 2026-12-25T16:08Z
PR: #3468
Blocked by: —
Source: scan linked, 2026-12-25; пункты 1–3 показаны красными test-ами на ee1f15a52

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. «Add project» для папки на Linked machine через 30 s показывает отказ, а Session черновика там работает дальше и тратит токены; остановить её нельзя, «Try again» запускает вторую. «Connect» дольше 30 s тоже выглядит отказом, хотя Project добавлен. Причина: `src/main/link/connection.ts:13` и `src/renderer/projects/ConnectProject.tsx:229`, `:248-250`, `:332-335`. Способ возьми у `stories.ask` (ticket 201): при «did not answer in time» окно спрашивает снова с `follow` по тому же id, main хранит идущий или готовый ответ. Для записи Profile так же. Stop работает, пока черновик идёт. Обрыв link и перезапуск worfy на той машине не оставляют вечное ожидание. Linked machine прежней сборки получает понятный отказ, как у ticket-а 201.
2. Набранный текст раздела в Epic overview пропадает, когда link вернулся после обрыва дольше 10 s: `useProjects.ts:202`, `:251` перезагружают окно, текст живёт только в памяти (`edits-store.ts:126`). Хранить его, как текст Note (ticket 394), по машине, Project и файлу; возвращается открытым с набранным текстом. Если файл за это время изменился, действует обычная проверка правки. После Done и Discard не остаётся. Поправь `docs/features/epic-overview.md`.
3. «Sign in» MCP-сервера Claude Code из окна Linked machine через 30 s пишет «Sign in failed», хотя вход идёт или удался (`McpChip.tsx:393`, `:472`; `src/main/vendors/claude/mcp.ts:169` ждёт до 10 минут). Держать строку в ожидании и снимать отказ входа у любого сервера, ставшего connected, как у Integrations (tickets 364, 376).
4. Проверь остальные вызовы, которые обычно длятся дольше 30 s: `terminalAi.request`, `fix.run`, клонирование, индексация, поиск обновлений. Где та же ошибка, исправь тем же общим способом, а не копией; где нет, назови в отчёте.
5. (Добавлено оркестратором 2026-12-25 из глубокого review старта.) «Add project»: Stop или Esc в первые секунды черновика теряется. Черновик попадает в `running` только после ответов git и Harness (`src/main/projects/connect.ts:512`, `:519`, `:528`; команде `claude` дано до 120 s); до этого `stop()` (`:574-579`) отвечает `false` и ничего не запоминает, и платная Session работает до конца невидимо. Записать черновик в `running` до первого `await`, проверять Stop после каждого ожидания до старта Session, убирать запись в общем `finally`; через link так же.

## Готово, когда

- [x] Test-ы на каждый пункт поверх настоящего соединения, красные без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on connect-over-link, mcp-over-link and epic-edit-over-link: exit 0; 21 of the 22 tests before point 5 red without the fix, Stop in the first seconds red on the old connect.ts · mac - · 6a951b5626b3b1905fb1d0ef6b85cd7bc7a8195b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the six test files of the rework after the review: 288 of 289 green; the one red, "asks main once" in mcp-chip.test.tsx, is red with repeats without the change too · mac - · 4acf87f1f414de8ada3cf82e5bd38588c8970a67
- [x] Прежние test-ы link, Add project, Epic overview и MCP chip зелёные, mutant-ы красные. Страницы `docs/features` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 141 test files of the touched modules: 137 green, 4 past their time under load and green when run again (exit 0); 41 mutants red, `pnpm lint` exit 0 · mac - · 6a951b5626b3b1905fb1d0ef6b85cd7bc7a8195b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over the 24 neighbour test files after the rework: exit 0; 17 more mutants red, `pnpm typecheck` and `node scripts/check-feature-docs.mjs` exit 0 · mac - · 4acf87f1f414de8ada3cf82e5bd38588c8970a67
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3451 · - - · 0128561ac7404f72322c6baa87addd35fbe2b42c

## Где в коде

- `src/renderer/projects/ConnectProject.tsx`, `src/renderer/epic-overview/edits-store.ts`, `src/renderer/session/McpChip.tsx`, соответствующие `src/main/ipc/`
- test-ы scan-а: `scans/linked/`

## Итог

- **Общий способ.** `followed` в `src/renderer/ipc.ts` спрашивает конец того же вызова (`follow` с его id), пока link отвечает «did not answer in time»; `FollowedCalls` в `src/main/followed-calls.ts` хранит идущие вызовы и 20 последних
  ответов. Код вынесен из вопроса к Code story (ticket 201), который теперь сам им пользуется.
- **«Add project».** Черновик и запись дольше 30 s видны как идущие, вторая Session не начинается, Stop работает. Обрыв соединения назван; «Try again» берёт тот же черновик, «Back» его останавливает, «Connect» сначала спрашивает, чем
  кончилась прошлая запись. После перезапуска worfy на той Machine начинается новый черновик или новая запись.
- **Stop в первые секунды** (пункт 5). Черновик записан до первого ожидания, Stop действует и пока отвечают git и Harness, и пока Harness проверяет готовый черновик: тогда Session не начинается или её результат не показывается.
- **Epic overview.** Набранный текст раздела и отвергнутые правки хранятся в localStorage окна по Machine, Project и файлу. После загрузки раздел открыт с этим текстом и с версией, на которой его открыли, поэтому изменившийся файл
  «Done» не перепишет. После «Done» и «Discard your text» ничего не остаётся.
- **MCP chip.** Строка ждёт конца входа (и Restart Session), страница открывается одна. Отказ входа и его toast снимаются у любого сервера, ставшего connected.
- **Прежняя сборка на Linked machine** отвергает вход с `follow` до handler-а и ничего не начинает дважды. Утверждение ticket-а, что понятный отказ для неё уже был у ticket-а 201, неверно: слова написаны здесь. Диалог останавливает её
  черновик и просит обновить worfy там; о записи говорит, что Project может быть уже подключён; строка MCP пишет «The sign-in may still go on there.».
- **Остальные долгие вызовы** (пункт 4). `terminalAi.request` и `terminalAi.fix.run` main сам обрывает через 30 s; дольше они ждут, только стоя за другим таким же запросом. Обновление, Harness и первый запуск через link не ходят.
  Клонирования через link нет, индексация идёт внутри записи Profile и закрыта пунктом 1. `agent.mcpAllowAll` — перезапуск и до 10 s ожидания. Они не менялись.

Что стоит знать:

- Два окна с одним файлом делят одну запись текста: остаётся набранный последним. Запись файла, которого больше нет, остаётся в localStorage.
- Если link не вернулся до «Back» или закрытия диалога, Stop до той Machine не дойдёт, и черновик там допишется.
- «Add project» в окне самой Linked machine не переживает обрыв дольше 10 s: окно загружается заново без диалога, черновик там допишется невидимо. Это сказано в `docs/features/link.md` и `projects.md`; исправление — отдельный ticket.

После review закрыты пять замечаний. У открытого раздела рядом с «Done» есть «Discard your text», тоже с доступом только на чтение. Если «Done» записал, а ответ пропал вместе с link, повторный «Done» закрывает раздел как записанный.
Stop, после которого script черновика кончился ошибкой, даёт «Stopped», а не «Failed». Добавлены test-ы на masking ответа `follow`, на отказ входа при другом подключённом сервере и на закрытый диалог черновика. Ещё 17 mutant-ов красные;
один уцелевший равносилен исходному коду.

Проверено: 21 из 22 test-ов поверх настоящего соединения красные без исправления (оставшийся — короткий обрыв, где окно и раньше не теряло текст); Stop в первые секунды красен на прежнем `connect.ts`. `--repeats 9`: зелёные, кроме одного
test-а `test/unit/mcp-chip.test.tsx` («asks main once»), который с повторами красный и без правки. 141 файл test-ов затронутых модулей: 137 зелёных, четыре превысили срок при высокой загрузке машины и прошли отдельно. `pnpm typecheck`,
`pnpm lint`, 41 mutant красный. Не проверялись окно Electron, две настоящие машины, настоящие Claude Code и Codex, Windows. gate fast не запускался: полный run делает CI.
