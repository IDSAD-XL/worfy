# 359 — Комментарии к цитатам и коду остаются у своей Session, уходят один раз и не пропадают у нового Orchestrator-а

Type: task
Status: claimed 2026-12-23T23:56Z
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

- [ ] Test: новый комментарий и правка, начатые в Session A: в Session B popover-а нет, её tray пуст; в A текст на месте, Save пишет в A.
- [ ] Test: Session получила настоящий id при открытом popover-е: текст на месте, Save пишет в неё.
- [ ] Test: Masking скрыл значение в комментарии: после ответа агента строки «Waiting to send» нет; сообщение убрано из очереди — комментарии снова в tray.
- [ ] Test: ответ `agent.send` без нового поля: раунд без скрытых значений узнаётся, как сейчас.
- [ ] Test: новый Orchestrator у того же Node: комментарии к коду видны и уходят ему один раз; комментарии к сообщениям у прежней Session.
- [ ] Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/session/QuoteComments.tsx`, `src/renderer/session/SessionView.tsx`, `src/renderer/changes/line-comments.tsx`, `src/shared/ipc/agent.ts`, `src/main/ipc/agent.ts`
