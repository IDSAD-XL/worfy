# 553: Законченные Session-ы в sidebar и кнопка Archive на строке

Type: task
Status: done 2026-12-28T07:15Z
PR: #3589
Blocked by: None — can start immediately
Source: слова владельца 2026-12-28: «в селекторе есть сессии которые давно уже неактуальны … это или баг или мне нужно их погасить вручную, добавь такую возможность в виде кнопки в списке сайдбара (возможно это уже есть и я забыл)»

Кто: агент. Глубина review — `medium`. Снимки экрана смотрит Orchestrator.

## Что делаем

Убрать законченную Session уже можно: Archive под шапкой её Node-а, «Archive finished sessions now» в Command palette и само правило worfy (через 24 ч без записей). Но sidebar показывает только живые Session-ы, поэтому давно законченные видны лишь в списке полного вида и на Canvas, и человек не находит, чем их убрать.

1. **Группа «Finished»** в разделе Sessions, под живыми: Session-ы открытого Project-а, у которых есть Node на Canvas и нет идущего процесса (тот же отбор, что у `pickerSessions`, без Orchestrator-а и без повтора живых). Строка: имя, когда была последняя запись («3 days ago»), кнопка Archive. Клик по строке открывает Session, как у живых. Новые сверху; больше пяти — «Show N more». Группы нет, когда нечего показать. Число «N live» и badge её не считают.
2. **Archive на строке** — иконка с tooltip-ом «Archive: it leaves the Canvas, nothing is deleted», видна всегда, доступна с клавиатуры. Делает то же, что кнопка на Node: один шаг ⌘Z. Кнопка не лежит внутри кнопки строки. После нажатия фокус переходит на следующую строку.
3. **«Archive all»** в строке заголовка группы: все, кого можно убрать, одним шагом; toast с Undo, как у «Archive finished sessions now», но без порога в 24 ч. Session с Keep, закреплённая или с очередью, которая ждёт после перезапуска, остаётся.
4. **Почему остаётся.** Правило worfy не берёт Product Session, Node с Keep, закреплённый Node и Session, которую оборвал перезапуск. Такая строка говорит это словом: «kept», «pinned», «Product Session», «interrupted». Где Archive невозможен (Keep, pinned), кнопка неактивна и называет причину; Product Session и оборванную Session кнопка убирает.
5. **Нет ли ошибки в правиле.** Владелец видит Session-ы, законченные давно, при правиле в 24 ч. Проверить по коду, что держит их дольше: «not touched by the user within the threshold» могут сдвигать не человек, а worfy (перезапуск, восстановление, раскладка, показ в полном виде); чтение transcript-а без времени; чужая Session только для чтения. Найденное исправить с test-ом, красным до правки; не найденное — назвать проверенное в «Итоге».
6. На экране Linked machine только для чтения кнопки неактивны с обычной причиной. Другие Project-ы под «All Projects» группы Finished не получают.
7. **Новая Session сразу открывает чат** (владелец, 2026-12-28: «при создании новой сессии перекидывает на канвас и нужно даблкликнуть по карточке, это неудобно, давай сразу открывать чат»). «New session» из sidebar, Command palette, меню Canvas-а и любого другого места, где её создаёт человек, показывает полный вид этой Session, фокус в поле ввода; так уже делает Product Session. Node создаётся на Canvas как раньше. Отказ виден там же, где сейчас, и вид не меняется. Session, которую создал не человек (Schedule, Autopilot, агент), вид не меняет. Человек, ушедший в другой Project до ответа main, назад не возвращается.

Не здесь: вкладки открытых Session-ов (Ticket 552); закрытие идущей Session из sidebar.

## Готово, когда

- [ ] Группа показывает законченные Session-ы с Node на Canvas, живые в ней не повторяются; test.
  - evidence: test-run pass · `pnpm test test/unit/finished-sessions.test.tsx` exit 0 · mac - · 1e32f8fd299a8005a1bf0cbb10ca77b747a770d3
  - evidence: test-run pass · pnpm test test/unit/finished-sessions.test.tsx test/unit/claude-home-titles.test.tsx exit 0 · mac - · dcb584587
  - evidence: review pass · PR #3569 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Archive на строке убирает один Node, ⌘Z возвращает; «Archive all» убирает всех, кого можно, Undo возвращает; test.
  - evidence: test-run pass · `pnpm test test/unit/finished-sessions.test.tsx test/unit/history.test.ts test/contract/layout-archive.test.ts` exit 0 · mac - · 1e32f8fd299a8005a1bf0cbb10ca77b747a770d3
  - evidence: test-run pass · pnpm test test/unit/finished-sessions.test.tsx test/unit/history.test.ts test/contract/main-archive-wiring.test.ts exit 0 · mac - · dcb584587399deb0bbb4f36f5d84489be6921937
  - evidence: review pass · PR #3569 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Строка, которую правило не берёт, называет причину; test на каждую.
  - evidence: test-run pass · `pnpm test test/unit/finished-sessions.test.tsx` exit 0 · mac - · 1e32f8fd299a8005a1bf0cbb10ca77b747a770d3
  - evidence: review pass · PR #3569 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Пункт 5: test на найденную причину или перечень проверенного в «Итоге».
  - evidence: test-run pass · `pnpm test test/contract/layout-archive.test.ts` exit 0 · mac - · 1e32f8fd299a8005a1bf0cbb10ca77b747a770d3
  - evidence: review pass · PR #3569 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] «New session» из каждого места открывает чат с фокусом в поле ввода; отказ вид не меняет; test.
  - evidence: test-run pass · `pnpm test test/unit/finished-sessions.test.tsx test/unit/palette-commands.test.tsx` exit 0 · mac - · 1e32f8fd299a8005a1bf0cbb10ca77b747a770d3
  - evidence: test-run pass · pnpm test test/unit/finished-sessions.test.tsx exit 0 · mac - · dcb584587399deb0bbb4f36f5d84489be6921937
  - evidence: review pass · PR #3569 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Снимки в обеих темах: sidebar 240 и 264 px, одна, шесть и двадцать законченных, длинное имя, interface scale 150 %.
  - evidence: review pass · PR #3569 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] `docs/features/sessions.md`, `canvas.md` и русские страницы описывают группу.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 1e32f8fd299a8005a1bf0cbb10ca77b747a770d3
  - evidence: test-run pass · node scripts/check-feature-docs.mjs exit 0 · mac - · dcb584587399deb0bbb4f36f5d84489be6921937
  - evidence: review pass · PR #3569 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/shell/sidebar/SessionsSection.tsx`
- `src/renderer/session/session-picker.ts` — отбор и порядок
- `src/renderer/canvas/nodes/SessionNode.tsx:470-500` — кнопка на Node и её причины; `archive-node.ts`
- `src/main/layout/archive.ts` — правило

## Итог

Группа «Finished» стоит в разделе Sessions под живыми (`src/renderer/session/FinishedSessions.tsx`, строки собирает
`finished-sessions.ts` из `pickerSessions`). Строка в две линии: имя, под ним время последней записи и слово-причина. Codex thread,
который менялся в последние 10 минут, в группу не входит: он может ещё работать в терминале.

«Archive all» спрашивает main (`layout.archiveCandidates` с `all`, `AutoArchiver.allNow`): без порога, с Product Session и с
оборванной Session, без Keep, закреплённых, живых и без Node-а, в очереди которого после перезапуска ждёт сообщение. Уходят только
те, кто есть в списке. Undo в toast-е отменяет этот же шаг ⌘Z.

«New session» и «Product Session» из sidebar и из Command palette идут через `src/renderer/session/new-session.ts`. В меню Canvas-а
пункта «New session» нет и не было. `SessionView.tsx` не менялся: фокус берёт `MessageInput.tsx`.

**Пункт 5, что держит законченные Session-ы на Canvas.** Найдено и исправлено: ⌘Z после «Tidy up» и «Arrange by Epic» уходил без
пометки `arrange`, main считал его работой человека с каждым Node-ом, и 24 ч начинались заново у всех. Записано поправкой к
ADR-0076 от 2026-12-28.

Держит по замыслу, без срока: Session, которую оборвал перезапуск (ждёт Continue; в списке полного вида она просто «finished»),
Product Session, Keep, закрепление. Теперь строка называет причину, а убрать первые две можно кнопкой.

Проверено по коду, не причина: перезапуск и восстановление worfy, поправка мест самим main, инструменты Canvas у агентов, создание
Node-ов чужих Session-ов, transcript без времени (счёт один раз от последнего касания), удалённые worktree, чужая Session только для
чтения (правило берёт её так же). Полный вид касается Node-а, только когда Session открывает человек (ADR-0076, пункт 2).

Не исправлено, названо: Node-ы Codex стоят, пока Codex не отвечает; Project, где `git worktree list` всё время падает, не архивируется;
Session, которую держит пауза Project-а, причины в строке не называет — main её не сообщает.

Не запускалось: e2e (правлены чтением: `helpers.ts`, `vendor-picker`, `palette-find`, комментарии в `new-session` и
`linked-machines`) и окно Electron; снимки сделаны из HTML раздела.

**Второй круг, после review.**

- Когда Session выходит из списка живых, окно читает историю ещё раз (`useClaudeHome.ts`): только что законченная Session
  стоит первой со своим временем. У Codex Session время догоняет до 30 с: main спрашивает Codex не чаще.
- Sidebar уже 264 px: «All Projects» или имя Project-а занимает вторую строку заголовка, а «New session» и «Product
  Session», которым не хватает места рядом, стоят друг под другом. При 220, 240 и 263 px в заголовке и кнопках ничего не обрезано (измерено в headless Chrome). При
  264 px «All Projects» по-прежнему уступает место первым: так решено раньше, и это проверяет `sidebar-sections.spec.ts`.
- Отказ в Undo из toast-а и экран только для чтения оставляют шаг в истории для ⌘Z.
- «Archive all», когда не ушла ни одна Session, не называет причину: main её не сообщает.
- Поле новой Session не берёт фокус у диалога или Command palette, открытых после нажатия.
- `toNewSessionNode` в e2e вводит в Command palette запрос.
- Test на то, что `src/main/index.ts` передаёт архиву `messageWaits`. Семь мутантов этого круга красные.
