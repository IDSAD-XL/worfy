# 565: Needs you показывает и вопрос, и ручную проверку

Type: task
Status: done 2026-12-28T19:36Z
PR: #3632
Blocked by: None — can start immediately
Source: ответ владельца 2026-12-28 на вопрос 7 («да»)

Кто: агент. Глубина review — `medium`. Номера строк — по main `26bbada51`.

## Что делаем

Ticket ждёт ответа владельца (`waits: owner`, `Question:`) и у него же есть невыполненная ручная проверка. Тогда `waitsForYou` отвечает «нет» (`src/shared/acceptance/queue.ts:64`), и вопроса нет ни в Needs you, ни в Acceptance. Человек видит только «N checks are ready», а Ticket стоит.

1. Такой Ticket даёт обе строки: вопрос с кнопкой Answer в Needs you и свои проверки в общей строке Acceptance. В view Acceptance у него есть строка вопроса и строки проверок.
2. Счётчики Project panel, sidebar и header считают обе, каждую один раз.
3. Main принимает ответ на такой вопрос (`src/main/asks/hub.ts:157` сейчас отказывает) и помечает его отправленным. Проверки от этого не меняются.
4. Отметка Pass или Fail на проверке не снимает вопрос, ответ не снимает проверку. Когда Ticket перестал ждать владельца, вопрос уходит, а проверки остаются.
5. Уведомление и Assistant уже считают по Ticket-у; второго уведомления о том же вопросе после Update быть не должно.

## Готово, когда

- [ ] Ticket с вопросом и ждущей проверкой: обе строки в Needs you и в Acceptance; test, красный до правки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/acceptance-queue.test.ts test/unit/asks.test.ts test/unit/acceptance-view.test.tsx -t <new tests>` exit 0 · mac - · 03165726e2446d1f0a13cdadd954eafacd89dee3
  - evidence: review pass · PR #3611 · - - · 17fe27175022e9c0c11cd510a2e6c19deb587e81
- [ ] Только вопрос, только проверка — как раньше; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/acceptance-queue.test.ts test/unit/asks.test.ts` exit 0 · mac - · 03165726e2446d1f0a13cdadd954eafacd89dee3
  - evidence: review pass · PR #3611 · - - · 17fe27175022e9c0c11cd510a2e6c19deb587e81
- [ ] Ответ отправлен: вопрос ушёл, проверка осталась; и наоборот; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/asks.test.ts test/contract/asks-hub.test.ts -t <new tests>` exit 0 · mac - · 03165726e2446d1f0a13cdadd954eafacd89dee3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/project-panel-needs-you.test.tsx`, `bash harness/bin/tests/owner-check.test.sh` (Pass, then the answer) exit 0 · mac - · 6493f69b6b526e336ba300c26a9c9b5946eaf52c
  - evidence: review pass · PR #3611 · - - · 17fe27175022e9c0c11cd510a2e6c19deb587e81
- [ ] Счётчики в трёх местах; Linked machine видит то же; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-needs-you.test.tsx test/unit/view-zones.test.tsx test/unit/sidebar-all-projects.test.tsx test/contract/asks-hub.test.ts` exit 0 · mac - · 03165726e2446d1f0a13cdadd954eafacd89dee3
  - evidence: review pass · PR #3611 · - - · 17fe27175022e9c0c11cd510a2e6c19deb587e81
- [ ] Первый запуск после Update не шлёт второго уведомления; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/notify.test.ts -t <new test>` exit 0 · mac - · 03165726e2446d1f0a13cdadd954eafacd89dee3
  - evidence: review pass · PR #3611 · - - · 17fe27175022e9c0c11cd510a2e6c19deb587e81
- [ ] `docs/features/project-panel.md`, `acceptance.md`, русские страницы. CI PR-а зелёный.

## Где в коде

- `src/shared/acceptance/queue.ts:64,101-117`, `src/shared/asks/asks.ts:437-496`, `src/main/asks/hub.ts:157,286,325`
- `src/renderer/**/project-panel/NeedsYou.tsx`, `ProjectPanel.tsx:152`, `shell/sidebar/ProjectsSection.tsx:410`, `src/main/workflow/waits-notify.ts:45`
- test-ы: `test/unit/asks.test.ts`, `acceptance-queue.test.ts`, `project-panel-needs-you.test.tsx`, `test/contract/asks-hub.test.ts`

## Итог

Ticket с вопросом и ждущей проверкой виден целиком: Question в Needs you и проверка в «N checks are ready»; в Acceptance — строка вопроса в Waits for you и строки проверок в своих группах.

1. **Правило.** Одно место, `waitsForYou` в `src/shared/acceptance/queue.ts`: своя строка есть у Ticket-а с `Question:`, а без вопроса — как раньше, только когда нет ждущей проверки. Им пользуются очередь Acceptance, Needs you и приём ответа в main.
2. **Счётчики.** Вкладка Work и карточка Project-а в sidebar берут один список: вопрос — один Ask, проверки — второй. Кнопка Acceptance считает только проверки. Linked machine получает тот же список.
3. **Ответ и отметка не мешают друг другу.** Ответ принимается, пока проверка ждёт; Pass убирает только свою проверку.
4. **В строке Waits for you стоит сам вопрос**, а не `Blocked reason:`. Щелчок по уведомлению «is waiting for you» и по Waits for you в sidebar ведёт на вопрос, а не на проверку того же Ticket-а.
5. **Второго уведомления нет.** Уведомления и Assistant считают по Ticket-у и не менялись: ключ ожидания прежний, а то, что ждало до запуска, не уведомляет.

### Решено без владельца

- **`Action:` и один `Blocked reason:` рядом с проверкой своей строки не дают.** В настоящих Ticket-ах это чаще всего сама проверка («Open Acceptance and pass item 2», «record Pass or Fail»), и одно дело считалось бы дважды. Цена: шаг, который проверкой не является, рядом с ней по-прежнему не виден. На 2026-12-28 похож на такой один Ticket, worfy-accounts 01.
- **«Принять по использованию» (worfy-guided-acceptance 08) ждёт ответа.** Epic, в котором приёмка задаёт вопрос, не предлагается. Skill `owner-check` после последнего Pass такой Ticket не закрывает и говорит об этом: `ticket done` стёр бы вопрос без ответа. Его закрывает Orchestrator, когда записал ответ: об этом просит сам ответ (`src/renderer/project-panel/needs-you.ts`), а `SKILL.md` называет этот случай исключением.

- **Pass раньше ответа (находка review).** Сначала такой Ticket не закрывал никто: он оставался `open` со всеми отмеченными пунктами. Теперь текст, который worfy шлёт с ответом или с Done, просит выполнить `ticket done`, если нет `PR:` и `Branch:`, все пункты отмечены, blockers сделаны и ответ не требует новой работы. Не script: ответ в Ticket пишет Orchestrator, script в этот момент не запускается, и он не узнал бы, требует ли ответ работы.

### Не изменилось

- После ответа Orchestrator ставит Ticket `open`. Проверка, которая ещё ждёт, тогда переходит в группу In work, как у любого невлитого Ticket-а: она остаётся в очереди, но в «N checks are ready» до merge не входит.
- Assistant показывает такой Ticket одной строкой, с `Blocked reason:`; Summary чисел не называет.

В qmd нашлось: решение владельца 2026-12-06 о трёх видах Needs you (Question, Action, Waiting) и worfy-polish 543, который оставил этот случай владельцу. Противоречий нет.

Снимки в обеих темах: Needs you 380 px, Acceptance 1100 и 600 px. Не запускались gate fast, e2e, окно приложения и Windows.
