# 599: Assistant на двух компьютерах и черновики: остатки review

Type: task
Status: open
Blocked by: None — can start immediately
Source: замечания review Ticket-ов worfy-assistant-home 06 и 07, worfy-polish 592, 593 и 595 (batch 66 и 67)

Кто: агент. Глубина review — `high` (Masking, сообщения между двумя Machine). Номера строк — по head-ам review, места искать по словам.

## Что случилось

1. `src/main/assistant/home/tell.ts:25`: обрыв связи на секунду считается «не отвечает», и уведомление показывают обе Machine. Ждать связь в пределах тех же 3 секунд.
2. `notices.ts:64`: worfy закрыли в эти 3 секунды — второй Machine сказано, что показано, а человек ничего не увидел.
3. `src/shared/masking/masking.ts:768`: нет test-а на `...this.table.alsoAs(own)`.
4. `src/shared/masking/placeholders.ts:272` (join): значение есть у обеих Session, в одной скрыто рукой, в другой — своё слово, почта или телефон; после выключения Masking оно может уйти в другом написании («NIGHTJAR»).
   Общее значение типов WORD, EMAIL, PHONE искать по правилам его типа.
5. `src/main/agent/client-events.ts:260`: placeholder, который в тексте ничего не значил, может получить имя значения другой Session: `noteForeign` для текстов ответа — до соединения.
6. `src/main/ipc/assistant-home-acts.ts:175`: чтение, ответа на которое уже никто не ждёт (старше 30 секунд, отправителя нет), всё равно выполняется — пропускать, когда подошла его очередь.
7. `src/main/flight-recorder/linked.ts`: значения двух Session могут получить одно имя.
8. `src/renderer/session/drafts.ts`, `find` и `withFiles`: пути сравниваются через `includes`: снятый файл или путь, который начинает другой, даёт текст дважды. Там же `:689` и путь, который меняет Masking.
9. `src/shared/workflow/rows.ts:54`: `PR: #N` без имени в Ticket-е двух repositories; имя `Repo:`, которое не с GitHub; token, который не может спросить `/user`, — в Insights нет слитых строк.

## Что делаем

По каждому пункту: сначала красный test. Красным не стал — пункт неверен, в «Итог» — почему. Пункты 1 и 2 проверить вместе: ни одного случая, когда уведомления нет ни на одной Machine.

## Готово, когда

- [ ] На каждый верный пункт — test, красный без правки, и mutant в «Итог».
- [ ] Старая сборка worfy на второй Machine работает как прежде: новых обязательных полей в сообщениях Link нет.
- [ ] `test/contract/masking-unreadable.test.ts`, все test-ы Masking, `assistant-home-*`, `app-user-model-id`, `main-ipc-wiring` — exit 0.
- [ ] `ci-ok` зелёный на head PR.
