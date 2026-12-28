# 542: Отказ всегда виден человеку

Type: task
Status: done 2026-12-28T13:16Z
PR: #3610
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, чтение кода, head `17d054100`

Кто: агент. Глубина review — `medium`. Номера строк — по этому head.

## Что получает человек

Клик, который worfy не смог выполнить, говорит почему. Ответ в «Check yourself», который не сохранился, не выглядит сохранённым.

## Что делаем

1. **[med]** «Check yourself» в Code story: при отказе вопрос возвращается с введённым текстом и причиной; при Read only кнопки неактивны; после отказа `stories.marks` worfy спрашивает снова (`src/renderer/stories/SelfCheck.tsx`, `story-marks.ts:49-97`).
2. **[med]** «Open in editor» у Ticket и ADR показывает причину (`TicketNode.tsx:226`, `AdrSection.tsx:144`); одна общая функция.
3. **[med]** Привязка перетаскиванием и «Remove binding»: toast с причиной (`BindingDrop.tsx:140`, `:208`).
4. **[med]** Stop сборки Code story и вопроса о строке: при отказе кнопка снова активна (`story-build.ts:218`, `LineQuestion.tsx:114`).
5. **[low]** Отказ `layout.apply` у жестов Canvas: toast в одном месте (`Canvas.tsx:221`), кроме вызовов, которые показывают причину сами.
6. **[low]** «Show» скрытого Node говорит причину (`SessionsSection.tsx:200`, `palette/commands.ts:173`, `HistoryPopover.tsx`).
7. **[low]** Trash: «Reading…» и «could not be read» отдельно от пустого списка (`TrashPopover.tsx`).

## Готово, когда

- [ ] Каждый взятый пункт: test, красный без исправления. Пункт, который test-ом не подтвердился, назван в «Итоге» с причиной.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 -t 542 <11 changed test files>` exit 0 · mac - · 2fe42008ec411c8b9eaa0b8f3d88e58385f4be7e
  - evidence: review pass · PR #3598 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Страницы docs/features говорят новое поведение.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 2fe42008ec411c8b9eaa0b8f3d88e58385f4be7e
  - evidence: review pass · PR #3598 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] CI PR-а зелёный.

## Итог

Клик, который worfy не смог выполнить, говорит почему. Test-ом подтвердились все семь пунктов: на `99930c061` новые test-ы красные.

1. **«Check yourself».** Ответ показан сразу; если main отказал, вопрос возвращается с текстом, причиной и фокусом, и Check отправляет его снова. После отказа `stories.marks` окно спрашивает снова на следующем экране, при следующем ответе и при следующем открытии. При Read only кнопки неактивны с причиной, поле не правится, отметки о прочитанном не отправляются.
2. **«Open in editor».** Ticket и ADR открывают файл одной функцией `openProjectFile`, причина в toast. Evidence matrix, материалы Epic-а и Results говорят её на своём месте, как раньше. Ссылки Markdown — ticket 524.
3. **Binding.** Drop, «Remove binding» в меню Node-а и в rail Session дают toast с причиной.
4. **Stop.** Кнопка снова активна, причина под строками, у сборки и у вопроса о строке. То же, когда main ответил, что останавливать нечего. Поздний ответ прошлого Stop новую сборку не трогает.
5. **Жесты Canvas.** Отказ говорит `apply` в `Canvas.tsx`, один toast на Project. Сами говорят toolbar выделения, текст Note, изображение и helper ticket-а 536 (новый Node, Keep, Hide, Remove). Молчит только то, чего никто не ждёт: адрес и профиль, которые браузер записывает сам.
6. **«Show» скрытого Node.** Sidebar и Command palette говорят причину в toast, камера и фокус остаются на месте; история Session-ов — под строкой. Resume открывает Session и тогда, когда Node вернуть не удалось.
7. **Trash.** «Reading…», «could not be read» с причиной и пустой список различаются. Список читается заново при каждом открытии; старые строки после ошибки остаются.

Не изменилось: отказ сохранить отметку о прочитанном экране только пишется в console. Закрытие Terminal завершает shell и тогда, когда Node убрать не удалось: так записано в коде. Подозрения из отчёта, которых нет в ticket-е, не тронуты.

Не запускались gate fast, e2e, окно приложения и Windows.
