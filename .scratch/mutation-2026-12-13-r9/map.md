# Карта выживших mutant-ов 2026-12-13, прогон 14

| Находка | Адрес |
|---|---|
| M5 `src/renderer/shell/sidebar/ProjectsSection.tsx:599` | Ticket 01 («Remove from list» и «Add project» с одной Linked machine идут на ту Machine) |
| M7 `src/renderer/shell/sidebar/ProjectsSection.tsx:569` | Ticket 01 (тот же Ticket: шаг Machine при одной Linked machine) |
| M10 `src/renderer/stories/StoryView.tsx:600` | Ticket 02 (вид Code story не падает на → за последним экраном) |
| M1 `src/renderer/product/mind-map-layout.ts:130` | Ticket 03 («Hide rejected» прячет всю ветку при любом порядке узлов) |
| M2 `src/renderer/pr-inbox/usePrInbox.ts:53` | Ticket 04 (старый ответ `prInbox.get` не заменяет новый) |
| M3 `src/renderer/session/QuoteComments.tsx:342` | Ticket 05 (комментарий к цитате не сохраняется, пока картинка читается) |
| M4 `src/renderer/session/MessageInput.tsx:457` | Ticket 06 (неудачная отправка сохраняет выбор Masking) |
| M8 `src/renderer/canvas/nodes/SessionNode.tsx:717` | Ticket 07 (Close Session Node неактивна во время хода) |
| M9 `src/renderer/canvas/nodes/SessionNode.tsx:670` | Ticket 07 (тот же Ticket: ошибка старта Session при drop остаётся видна) |
| M6 `src/renderer/shell/sidebar/ProjectsSection.tsx:591` | Ticket 08 («N need you» не открывает Orchestrator, если Project не открылся) |
| M11 `src/renderer/stories/StoryView.tsx:293` | Ticket 09 (ответ о строках выше фрагмента виден в списке ответов о прежнем тексте) |
| L1 `src/renderer/pr-inbox/usePrInbox.ts:64` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| L2 `src/renderer/session/Transcript.tsx:726` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| L3 `src/renderer/session/MessageInput.tsx:440` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| L4 `src/renderer/changes/DiffPane.tsx:192` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| L5 `src/renderer/changes/DiffPane.tsx:198` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| L6 `src/renderer/agent-turn/SequenceView.tsx:212` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| L7 `src/renderer/canvas/actions/AutopilotAction.tsx:362` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| L8 `src/renderer/canvas/actions/AutopilotAction.tsx:803` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| L9 `src/renderer/stories/StoryView.tsx:667` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| `src/renderer/agent-turn/SequenceView.tsx:216` | эквивалентный (кнопка ‹ выключена на `:228`, когда `previous` проверял бы `earlier.loading`) |
| `src/renderer/canvas/actions/AutopilotAction.tsx:396` | эквивалентный (во время остановки Stop заменён неактивной «Stopping…», `:736`; Force stop выключена на `:789`) |

Карта закрыта: у каждого из 20 выживших mutant-ов прогона 14 и у двух эквивалентных есть адрес. Одиннадцать находок
MED ушли в девять Ticket-ов (M5 с M7 и M8 с M9 — в общих Ticket-ах), девять — LOW, отброшенных нет. Дубликатов открытых
Ticket-ов нет.
