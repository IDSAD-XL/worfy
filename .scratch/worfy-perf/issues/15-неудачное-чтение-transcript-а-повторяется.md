# 15 — Чтение transcript-а, которое один раз не удалось, повторяется; test-ы кэшей тикетов 04 и 07

Type: task
Status: done 2026-12-02T09:37Z
PR: #2513
Branch: worfy-perf/15
Blocked by: 04, 07
Source: ревью после merge тикетов 04 (PR #2501, сигналы Binding-ов и Subagent-ы в worker-е) и 07 (PR #2500, кэш
разбора Ticket-ов), `main` на `4774b9ae3`

Кто: агент.

Глубина ревью: medium.

## Что происходит

- **Дефект.** `src/main/usage/transcript-index/agents.ts:405` (`lines`) и `:382` (`meta`) запоминали stamp файла до
  чтения. Если чтение один раз не удалось (EMFILE, EBUSY, EPERM, EACCES), этот вопрос отвечал ошибкой, а каждый
  следующий видел тот же stamp и отвечал по неполной записи, уже без ошибки, — до изменения файла или перезапуска
  worker-а. Следствие: законченный Subagent закрытой Session остаётся незаконченным, линия Binding-а уходит с Canvas,
  учёт лимитов относит расход не к тому Ticket-у.
- **Пробелы в test-ах.** Восемь мутантов кэшей тикетов 04 и 07 пережили их test-ы (список — в «Test-ы»).

## Что строить

1. **Неудачное чтение transcript-а** оставляет запись непрочитанной: следующий вопрос читает файл с верного места — ни
   одна строка не разобрана дважды и не потеряна, в том числе когда не удалась вторая порция.
2. **Ошибка чтения meta-файла** не запоминается как «meta нет»: следующий вопрос читает его снова. Отсутствующий,
   недописанный и не-JSON файл значат то же, что раньше; недописанный читается снова, когда сменится stamp.
3. **Правило остаётся:** запись между `stat` и концом чтения не теряется (stamp берётся до чтения).
4. **Тот же дефект рядом** — в остальном `src/main/usage/transcript-index/` и в `TicketCache`
   (`src/main/workflow/reader.ts`): проверить, чинить только его.

Не входит: повторы в `docs/watch.ts`, синхронный разбор порций, root-ы удалённых Project-ов, остальные low ревью.

## Где в коде

- `src/main/usage/transcript-index/agents.ts` — `lines`, `meta`.
- `src/main/usage/transcript-index/index.ts` — `list`, `stat`: тот же дефект.
- `src/main/workflow/reader.ts` — `TicketCache`, проверка ссылок до `stat` (только test-ы).
- `test/contract/transcript-index-failed-reads.test.ts` — новый.
- `test/contract/transcript-index-worker.test.ts`, `test/contract/claude-home-subagents.test.ts` — только прогон.
- `test/contract/workflow-reader.test.ts`, `test/unit/workflow-remote-links.test.ts`.
- `docs/features/limits-ledger.md` — что индекс читает заново.

## Test-ы

Каждый мутант становится красным:

- `agents.ts`: `epoch = 'e'`; `agentFiles` без `used.push(meta)`; `sameStamp` без `mtimeMs`; `sameStamp` без `size`;
  без `locked` (два вопроса сразу об одном файле).
- `reader.ts`: `TicketCache.get` сравнивает только `size`; без сравнения `headings`; `factsOf` без `away(path)` до
  `stat`.

## Готово, когда

- [ ] Contract test: какое бы чтение transcript-а, файла Subagent-а или журнала ни упало один раз, следующий вопрос
      даёт ответ reader-а, у которого ничего не падало, и ни один байт не прочитан дважды.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-index-failed-reads.test.ts` exit 0 · mac - · d5b9f946acd58389e3e5cc4670633bd575e2e2bf
  - evidence: review pass · PR #2513 · - - · 95be43c0fc103b7a2a04138ecc8f7554f2411e4c
- [ ] Contract test: ошибка чтения meta-файла повторяется следующим вопросом; недописанный и отсутствующий файл значат
      то же, что раньше.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-index-failed-reads.test.ts` exit 0 · mac - · d5b9f946acd58389e3e5cc4670633bd575e2e2bf
  - evidence: review pass · PR #2513 · - - · 95be43c0fc103b7a2a04138ecc8f7554f2411e4c
- [ ] Contract test: запись между `stat` и концом чтения видна следующему вопросу.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-index-failed-reads.test.ts` exit 0 · mac - · d5b9f946acd58389e3e5cc4670633bd575e2e2bf
  - evidence: review pass · PR #2513 · - - · 95be43c0fc103b7a2a04138ecc8f7554f2411e4c
- [ ] Contract test: `stat` или список папки индекса, упавший один раз после события, берётся снова следующим вопросом.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-index-failed-reads.test.ts` exit 0 · mac - · d5b9f946acd58389e3e5cc4670633bd575e2e2bf
  - evidence: review pass · PR #2513 · - - · 95be43c0fc103b7a2a04138ecc8f7554f2411e4c
- [ ] Каждый мутант из «Test-ы» красный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-index-failed-reads.test.ts test/contract/workflow-reader.test.ts test/unit/workflow-remote-links.test.ts` exit 0 · mac - · d5b9f946acd58389e3e5cc4670633bd575e2e2bf
  - evidence: gate pass · `gate fast` exit 0 · mac - · d5b9f946acd58389e3e5cc4670633bd575e2e2bf
  - evidence: review pass · PR #2513 · - - · 95be43c0fc103b7a2a04138ecc8f7554f2411e4c
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46848600072/job/143360207295 · ci - · 95be43c0fc103b7a2a04138ecc8f7554f2411e4c

## Итог

- **Чтение строк** (`lines` в `agents.ts`). У записи файла появился признак `unread`: он ставится до первой порции и
  снимается, когда прочитан конец. Пока он стоит, вопрос читает файл и при том же stamp-е — с cursor-а после последней
  разобранной строки. Stamp по-прежнему берётся до чтения. Вопрос, чьё чтение упало, отвечает ошибкой, как раньше.
- **Meta-файл** (`meta`). Ошибка чтения, кроме ENOENT и ENOTDIR, ставит `unread`, и следующий вопрос читает файл снова.
  До удачного чтения остаётся то, что было известно (при первом чтении — без meta); повторная ошибка не даёт новой
  версии ответа. Не-JSON, недописанный и отсутствующий файл — как раньше. Для test-а добавлен параметр `readMeta`.
- **Тот же дефект в `index.ts`, исправлен.** `list` и `stat` снимали метку изменения до чтения; при ошибке старые имена
  и stamp оставались верными до следующего события или до полной проверки (не реже раза в 15 минут). Теперь при ошибке
  запись удаляется, и следующий вопрос берёт её заново.
- **Не дефект:** `TicketCache` (Ticket, который не прочитался, в кэш не попадает), `TranscriptCache.grow` (после ошибки
  запись удаляется), `run-reads.ts` (stamp запоминается после удачного чтения). **Другое, не менялось:** `store.ts` при
  ошибке чтения или `stat` в начале отбрасывает сохранённый разбор файла, и тот разбирается заново — ответ верный.
- **Красный test до исправления:** с `agents.ts` и `index.ts` из `origin/main` новый файл test-ов — 9 упали, 6 прошли.
  Четыре упавших — про meta: там нет параметра `readMeta`, поэтому дефект meta отдельно показан мутантами. Прошли test-ы
  мутантов из «Test-ы» (stamp, версия, два вопроса сразу), пропавшего файла и правила пункта 3.
- **Мутанты:** 22 запуска — все красные: восемь мутантов из «Test-ы» (`away` — на двух файлах test-ов, всего девять
  запусков) и тринадцать новых правил. Один сначала выжил (`unread` не снят у пропавшего файла): test дополнен, мутант красный.
