# 359 — Комментарии к цитатам и коду остаются у своей Session, уходят один раз и не пропадают у нового Orchestrator-а

Type: task
Status: done 2026-12-24T01:06Z
PR: #3356
Branch: worfy-polish/359
Blocked by: None — can start immediately
Source: чтение `src/renderer/session/` и `src/renderer/changes/` на main `1c6ffd717`, 2026-12-24; красные test-ы

Кто: агент. Глубина review — `medium`.

## Что происходит

1. В Session A выделен текст и начат комментарий, затем открыта Session B. Popover остаётся на экране, и Save кладёт комментарий в tray
   Session B: он уйдёт чужому агенту. При правке готового комментария A новый текст не сохраняется нигде, а popover закрывается.
   `SessionView.tsx` рисует `SessionPanel` без `key`, `save` в `QuoteComments.tsx` пишет в `storeKey` открытой сейчас Session.
2. В сообщении с комментариями Masking скрыл значение. Агент сообщение получил, но над полем стоит «Waiting to send · 1 comment»;
   «Back to drafts» возвращает комментарий, и следующий Send отправит его второй раз. `QuoteComments.tsx` ждёт в transcript-е текст до
   Masking, а там уже placeholder. То же сравнение возвращает комментарии, когда сообщение убрано из очереди.
3. В Changes есть неотправленные комментарии с «To» = Orchestrator. После «New Orchestrator Session» и Refresh в tray «0 comments on 0 files».
   `line-comments.tsx` берёт ключ с id Session, а перенос знает только «ещё не начата». Комментарии лежат в localStorage под старым id.

## Что делаем

- Popover принадлежит Session, в которой открыт. В другой Session его не видно; при возврате он открыт с тем же текстом и картинками. Save
  и правка пишут только в его Session. Временный id новой Session, ставший настоящим, popover не теряет.
- Отправленный раунд узнаётся по тексту, который main отдал агенту, и в transcript-е, и в очереди. Ответ main старой версии (Linked machine)
  без этого текста работает как сейчас.
- Id Session у того же Node сменился: неотправленные комментарии к коду переходят к новой Session и видны в Changes. Комментарии к
  сообщениям остаются у прежней.

## Готово, когда

- [x] Test: новый комментарий и правка, начатые в Session A: в Session B popover-а нет, её tray пуст; в A текст на месте, Save пишет в A.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-view.test.tsx test/unit/quote-comments-ui.test.tsx --repeats 9` exit 0 · mac - · 078e16e9941966c42a3dbab25b98b0ba6e42b592
- [x] Test: Session получила настоящий id при открытом popover-е: текст на месте, Save пишет в неё.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-view.test.tsx --repeats 9` exit 0 · mac - · 078e16e9941966c42a3dbab25b98b0ba6e42b592
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-view.test.tsx --repeats 9` exit 0 · mac - · 5ef1574393d62fff0afb6520f896c32938cd2a84
- [x] Test: Masking скрыл значение в комментарии: после ответа агента строки «Waiting to send» нет; сообщение убрано из очереди — комментарии снова в tray.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-view.test.tsx test/unit/changes-tray.test.tsx test/contract/masking-send.test.ts test/contract/masking-link.test.ts --repeats 9` exit 0 · mac - · 078e16e9941966c42a3dbab25b98b0ba6e42b592
- [x] Test: ответ `agent.send` без нового поля: раунд без скрытых значений узнаётся, как сейчас.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-view.test.tsx test/unit/changes-tray.test.tsx test/contract/agent-quote-comments.test.ts --repeats 9` exit 0 · mac - · 078e16e9941966c42a3dbab25b98b0ba6e42b592
- [x] Test: новый Orchestrator у того же Node: комментарии к коду видны и уходят ему один раз; комментарии к сообщениям у прежней Session.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/changes-tray.test.tsx test/unit/session-view.test.tsx test/unit/quote-store.test.tsx --repeats 9` exit 0 · mac - · 078e16e9941966c42a3dbab25b98b0ba6e42b592
- [x] Mutant-ы красные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-view.test.tsx test/unit/changes-tray.test.tsx test/unit/quote-store.test.tsx test/unit/quote-comments-ui.test.tsx test/contract/masking-link.test.ts test/contract/masking-send.test.ts` exit 0, exit 1 on each of 12 mutants · mac - · 078e16e9941966c42a3dbab25b98b0ba6e42b592
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-view.test.tsx test/unit/changes-tray.test.tsx test/unit/quote-store.test.tsx test/contract/agent-session.test.ts test/contract/masking-send.test.ts --repeats 9` exit 0, exit 1 on each of 12 mutants of round 2 · mac - · b1a2ae81c
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3354 · - - · d9960f25aaf19c349e4cd7a2e54e63dd65c1eb1f

## Где в коде

- `src/renderer/session/QuoteComments.tsx`, `src/renderer/session/SessionView.tsx`, `src/renderer/changes/line-comments.tsx`, `src/shared/ipc/agent.ts`, `src/main/ipc/agent.ts`

## Итог

**Popover своей Session.** Popover-ы лежат в `quote-store.ts` по тому же ключу, что и комментарии Session, только в памяти окна: другая Session
его не показывает, restart закрывает. Картинка, которую читали при уходе в другую Session, попадает в свой popover. Если комментарий правки
за это время ушёл или удалён, Save говорит об этом, а следующий Save кладёт текст новым комментарием, как в Changes.

**Временный id.** Временный id — это `pending-…`, `starting-…` или собственный uuid worfy у новой Session Codex. Когда main называет настоящий id,
к нему переходят комментарии, ожидающие раунды и popover. `/clear` — другая беседа, там ничего не переносится. Причину называет main: поле
`newConversation` события `renamed`, true — когда у Session уже была беседа, в том числе только взятая для resume, а `init` пришёл с другой. Main
старой версии поля не посылает, и окно решает по своему log-у, как в первом раунде review: там `/clear` первым сообщением после restart-а
принимается за конец временного id. Сообщение, отправленное до смены id, ждёт под тем id, который у Session к моменту ответа main.

**Отправленный раунд.** Окно просит у `agent.send` поле `text` флагом `answerText` и ждёт этот текст в transcript-е и в очереди. Поле приходит
только по просьбе: старая версия worfy на Linked machine проверяет ответ своей схемой и отклонила бы его, а человек отправил бы сообщение второй
раз. Окну Linked machine текст отдаётся замаскированным. Main старой версии текста не называет: раунд ждёт составленный текст, как раньше, поэтому
там комментарий со скрытым значением всё ещё остаётся в «Waiting to send».

**Новый Orchestrator.** Неотправленные комментарии к коду переходят к Session, которая сейчас на Node, всех Ticket-ов сразу. Это делает то окно
просмотра, которое узнало о ней первым: Session view, Changes после Refresh или сам Send. Комментарии к сообщениям и ожидающие раунды остаются
у прежней Session. Отправленный раунд записывается в localStorage сразу: после сбоя окна он не вернётся в tray. Запись, из которой комментарии
ушли, меняется только после записи, в которую они пришли: если localStorage её отклонил, после restart-а комментарии остаются на старом месте.

Кроме файлов из «Где в коде» изменены `src/main/agent/session.ts` и `src/main/agent/session/run.ts` (текст после Masking известен только там),
`src/renderer/session/quote-store.ts`, `src/renderer/session/quote-comments.ts`, `src/renderer/session/store.ts` и `src/shared/agent/events.ts`
(событие `renamed`).
