# 449 — Work track: очередь Epic-ов, первый ход Wave и Codex, который один раз не ответил

Type: task
Status: done 2026-12-25T16:08Z
PR: #3468
Branch: worfy-polish/449
Blocked by: —
Source: глубокий review Codex и истории работы (Opus, Fable), 2026-12-25; показано чтением кода на ee1f15a52, test-ов ещё нет

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. Run идёт по очереди Epic-ов A, B и работает над B. Work track рисует его `stopped`, Wave и Ticket-ы B подписаны Epic-ом A, часы B идут в A, Wave с marker-ом нарисована дважды. `src/main/work-track/service.ts:515-517`, `:701-733`, `src/main/ipc/work-track.ts:167-170`. В `src/main/flight-recorder/service.ts:388-390` и `src/main/usage/service.ts:414` это уже исправлено (`epics.some`): одно правило, не третья копия. Epic Wave берётся из её ключей (`src/shared/flight-recorder/from-journal.ts:325`).
2. Первый ход Wave остаётся без Epic-а, если prompt записан на несколько миллисекунд раньше `wave-started` (так в `test/fixtures/flight-recorder/night-run`, Wave 2). `src/main/work-track/wave-parents.ts:25` запаса не берёт, а Run history берёт `PROMPT_LEAD_MS` (`src/main/flight-recorder/transcripts.ts:72-76`). Тот же запас, общая константа без Electron; из двух подходящих Wave — более поздняя.
3. Чтение Codex thread один раз не удалось, и «Codex did not give this thread» остаётся до перезапуска worfy: `TranscriptCache` хранит `null` (`src/main/work-track/transcripts.ts:366-372`, `:845-865`). То же с Run на Codex в Limits ledger (`src/main/usage/service.ts:441-478`). Неудачное чтение не хранится; повтор не чаще, чем спрашивает экран, и не запускает по `codex app-server` на каждый thread сразу.
4. «N busy» у Project-а и badge на кнопке Sessions не считают Codex Session самого worfy (`src/main/ipc/project-pulse.ts:79`). Считать; одна Session не считается дважды.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления. Frame budget и скорость Work track не хуже прежней.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the changed tests of Work track, the ledger and the pulse: exit 0; 10 of them red without the fix · mac - · bbbf4c06066d763175178ce271f3241aa4fc6bed
- [x] Прежние test-ы Work track, Run history, ledger и pulse зелёные, mutant-ы красные. `docs/features/work-track.md` и `app-shell.md` говорят то же, что код.
  - evidence: test-run pass · 18 mutants red, `node scripts/check-feature-docs.mjs` exit 0, `pnpm typecheck` exit 0; 65 test files of the modules run, 2 of them red under load and green alone · mac - · bbbf4c06066d763175178ce271f3241aa4fc6bed
  - evidence: test-run pass · after the review: 18 mutants red on the new code, `--repeats 9` on the three changed test files exit 0, 55 test files of the modules exit 0, `pnpm typecheck` exit 0, `node scripts/check-feature-docs.mjs` exit 0 · mac - · d94de8ad41b528eda00d9ab2ac83d8e4c30a692d
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3446 · - - · 0128561ac7404f72322c6baa87addd35fbe2b42c

## Где в коде

- `src/main/work-track/`, `src/main/usage/service.ts`, `src/main/ipc/project-pulse.ts`, `src/main/claude-home/pulse.ts`

## Итог

Все четыре пункта подтвердились: пункты 1–3 — test-ами, красными до исправления; пункт 4 — тем, что источника Codex Session у счётчика не было, его test-ы красные, если убрать новое слагаемое.

- **Очередь Epic-ов.** Правило «Run идёт» теперь одно, `runGoesOn` в `src/shared/flight-recorder/from-journal.ts`; его зовут Run history, Work track и Limits ledger. Wave получает Epic, который называет её строка в Journal, Wait `restart` — Epic последней начатой
  к тому времени Wave. Marker снова узнаёт свою Wave, и она нарисована один раз. Сам Run подписан первым Epic-ом очереди, как и раньше: в часы он не входит. Limits ledger берёт те же Wave, поэтому ответы вне Run-а, попавшие в Wave
  второго Epic-а, ложатся на его Ticket.
- **Первый ход Wave.** `PROMPT_LEAD_MS` (5 с) переехал в `src/shared/flight-recorder/from-transcript.ts`, его берут и Run history, и `withWaveParents`. Из двух подходящих Wave выбирается более поздняя.
- **Codex thread, который не прочитался.** Неудача больше не хранится как ответ. Следующее чтение периода сначала читает новые и изменившиеся thread-ы, потом повторяет неудавшиеся: по одному, начиная с того, который пробовали раньше всех,
  до первой новой неудачи. Пока Codex молчит, повтор стоит одного `codex app-server`, а thread, который не читается никогда, не держит остальные.
- **Run на Codex в Limits ledger.** То же правило между Run-ами: Run с непрочитанным thread-ом читается заново, когда этот thread ответил.
- **«N busy».** К счёту добавлены Codex Session самого worfy, у которых сейчас идёт ход. Session на Claude Code считаются только по файлам Claude home, поэтому дважды не считается ни одна.

После review закрыты четыре замечания `low`:

- Test на Run с двумя непрочитанными thread-ами: первый не читается никогда, второй ответил и спрошен следующим.
- Неудавшийся `spawnAgent` стоит в истории Codex под id вызова, а не thread-а. Такой id теперь не читается ни в Run history, ни в Limits ledger, и `codex app-server` ради него не стартует.
- Пауза в минуту (`UNREAD_PAUSE_MS`) в Work track и в Limits ledger: неудавшийся thread не трогают минуту, даже если он изменился, а одна новая неудача на минуту останавливает повторы остальных. У Run-ов в ledger-е свой отсчёт этой минуты, отдельный от Work track.
- Epic Wave берётся из её строки в Journal (`wave.epic` из `walkRun`), а не из Ticket-ов: Wave без Ticket-ов во втором Epic-е очереди подписана им.

На эти правки 18 mutant-ов: 11 новых и 7 прежних, переписанных под новый код. Все красные; один сначала выжил (два чтения ledger-а сразу), test переписан.

Что стоит знать:

- Codex Session входят в число, но не в список: в группе чужого Project-а в разделе Sessions их нет, у записи этого списка должен быть pid. Codex, запущенный вне worfy, не считается.
- Codex Session, которая ждёт разрешения, как `busy` не считается.
- Первое чтение при молчащем Codex по-прежнему пробует каждый thread по одному разу, друг за другом.
- Файлы ticket-а 434 (`src/main/vendors/codex/`) не понадобились.

Проверено: `--repeats 9` на изменённых test-ах, `pnpm typecheck`, eslint на изменённых файлах, 18 mutant-ов красные (один сначала выжил, test усилен). `withWaveParents` на 10 000 ходов и 300 Wave: 38–40 мс и до, и после. Опрос счётчика раз
в секунду читает только память.

Два test-а упали под нагрузкой машины: срок ответа 200 мс в `transcript-index-answer-label` (один раз, повтор зелёный) и настоящий `fs.watch` в `transcript-index` (два раза; потом три раза подряд зелёный на ветке и один раз на базе).
Этого кода ticket не касается. `flight-recorder-transcripts` под `--repeats` падает и на базе: один его test создаёт symlink с тем же именем второй раз; без повторов он зелёный. Не проверялись окно Electron, настоящий Codex и Windows. gate fast не запускался: полный run делает CI.
