# 322 — HANDOFF и ADR открываются сами, когда папка Project-а появилась после старта worfy

Type: task
Status: done 2026-12-23T05:39Z
PR: #3318
Branch: worfy-polish/322
Blocked by: 312
Source: замечание implementer-а тикета 312, 2026-12-23; подтверждено его probe-ом в Full mode и Silent mode

Кто: агент. Глубина review — `low`.

## Что происходит

Папки Project-а нет, когда worfy стартует (диск ещё не подключён). `DocsWatcher.start` (`src/main/docs/watch.ts`) падает:
`fs.watch` отвечает ENOENT. Тикет 312 вернул Ticket-ы сами собой, а HANDOFF и ADR приходят, только когда сменится список
Project-ов или их попросит view (`src/main/ipc/docs.ts`). То же после папки, которая исчезла и вернулась.

## Что делаем

Watch документов начинается сам, когда папка появилась или вернулась, без перезапуска и без открытия view. Папку уже ищет
`WorkflowWatcher` (`awaitFolder`, `src/main/workflow/watch.ts`): второго поиска по времени не заводить, если можно
узнать от него.

## Готово, когда

- [ ] Test: папки нет при старте, потом есть — HANDOFF и ADR прочитаны и дальше отслеживаются, в обоих режимах.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/docs-folder-later.test.ts test/contract/project-folder-later.test.ts --repeats 9` exit 0 · mac - · 2d4928c8de924991ae9374131f694363332ce216
- [ ] Test: папка исчезла и вернулась — то же; прежний watch закрыт.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/docs-folder-later.test.ts test/contract/project-folder-later.test.ts --repeats 9` exit 0 · mac - · 2d4928c8de924991ae9374131f694363332ce216
- [ ] `docs/features/projects.md`: фраза «HANDOFF and the ADRs come when the list of Projects changes next» исправлена.
  - evidence: commit pass · worfy-polish/322: HANDOFF and the ADRs open by themselves once the Project folder is there · - - · 2d4928c8de924991ae9374131f694363332ce216
- [ ] Mutant-ы красные.
  - evidence: test-run pass · `python3 mut.py` 22 mutants, each run of the tests exit 1 · mac - · 2d4928c8de924991ae9374131f694363332ce216
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3317 · - - · 7d33bc17c8a06006a8f8edc7f2920287b2b67f70

## Где в коде

- `src/main/docs/watch.ts` — `DocsWatcher.start`
- `src/main/ipc/docs.ts`
- `src/main/workflow/watch.ts` — `awaitFolder`

## Итог

HANDOFF и ADR открываются сами, как только папка есть, в обоих режимах и без Harness-а. Второго поиска нет: папку ищет
`WorkflowWatcher`, а документы узнают от него.

- **Кто говорит.** `WorkflowWatcher` после чтения, при котором все папки на месте, один раз сообщает об этом
  (`onProjectFolder`, `src/main/workflow/watch.ts`): `there` — папка была при его старте, `back` — папка вернулась или
  Harness только теперь назвал режим.
- **Кто слушает.** `followFolder` в `src/main/ipc/docs.ts` закрывает прежний watch документов и открывает новый там, где
  документы лежат по новому layout. Пока папки не было, режим был неизвестен, и Silent mode стоял бы на Project root.
- **Папки нет при старте.** `DocsWatcher.start` больше не падает: watcher стоит без документов, без watch и без timer-а.
  Подписчики остаются, поэтому открытое окно и HANDOFF Node получают документы сами. View вместо `ENOENT` говорит
  «the folder … is not there».
- **Папка появилась между открытием документов и стартом `WorkflowWatcher`.** Он видит её уже на месте; для этого есть `there`.
- **Silent mode, нет только Workflow folder.** Документы лежат в ней, поэтому `awaitFolder` теперь ищет и её.
- **Mind map.** Topic-и, которые знал прежний watcher, переходят к новому и читаются снова: иначе на Windows, где
  новый watch мог опередить прежний, открытая Mind map осталась бы пустой.

**Два пробела 312.** Обе строки нужны, на каждую есть test в `test/contract/project-folder-later.test.ts`:

- `stopRefsRetry()` в `awaitFolder`: репозиторий вернулся по частям, папка снова пропала и снова вернулась по частям. Без
  строки остаётся прежний timer, и паузы продолжают расти с того места, где были.
- `refsRetries = 0` в `watchRefs`: репозиторий нашёлся после нескольких вопросов, потом `.git` подменили на ещё не целый, а
  папка Project-а всё время была на месте. Без строки следующий вопрос ждёт столько, сколько ждал бы шестой.

**Не осталось лишнего.** Test-ы: документы пропавшей папки не держат ни watch, ни timer-а; view закрыт или Project удалён до
появления папки — ничего не открывается; документы закрыты, пока открываются заново, — новый watch не стартует.

Что изменилось: пока папки нет, `docs.open` отвечает состоянием с `readError`, а не ошибкой. Смена списка Project-ов такие
документы больше не открывает: это делает находка папки или view, открытый ещё раз.

22 mutant-а, все красные; три сначала выжили, test-ы дополнены. Настоящий диск и Windows здесь не проверялись, Windows
проверит CI. gate fast не запускался: полный run делает CI.
