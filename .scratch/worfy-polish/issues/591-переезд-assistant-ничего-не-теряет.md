# 591: Переезд Assistant-а: ничего не теряется молча

Type: task
Status: done 2026-12-30T00:35Z
PR: #3657
Blocked by: None — can start immediately
Source: третий круг review worfy-assistant-home/05 (PR #3646), 2026-12-30; строки — по `03e229aef`, перечитать перед правкой

Кто: агент. Глубина review — `medium` (данные человека на двух Machine).

## Что случилось

1. `join` сорвался после согласия второй Machine: её Assistant остаётся выключенным (так решено в `spec.md`), но ни один экран об этом не говорит. Если на первой он тоже был выключен, не работает ни один.
2. `src/main/assistant/home/portion.ts:32`, `:116`: Project убрали из worfy, Assistant переехал, Project вернули, Assistant вернулся. Правило, карточка и Snooze этого Project-а пропали, Duty только для него выключена.
3. Там же: правило убранного Project-а, удалённое на другой Machine, возвращается; у второй Machine оживают её правила и карточки до пары.
4. `portion.ts:65`: карточка осталась на Machine, где Assistant не работает. Её не видно ни на одном экране, и после возврата она может пропасть.
5. `src/renderer/settings/AssistantHomeRow.tsx:180-185`: «Moving to PC» и конец переезда screen reader не слышит.

## Что получает человек

После неудачной связки видно, что Assistant выключен, и где его включить. Переезд туда и обратно возвращает всё, что осталось на месте.

## Что делаем

1. На второй Machine в разделе Assistant-а и в Settings — фраза и кнопка включения, пока человек не включил или не связал снова; в отказе на первой — имя Machine, где Assistant выключен.
2. При отправке набора Machine запоминает, что оставила у себя (id правил, карточек, Snooze, Duty). При возврате подмешивается это, а не то, что подходит под правило сегодня. Чужое удаление уважается.
3. Диалог переезда говорит, сколько карточек останется здесь, если они есть.
4. Заголовок строки и конец переезда — в live region.

## Готово, когда

- [ ] Contract test на каждый из пунктов 1–4, красный без исправления; переезд туда и обратно три раза с перезапуском обеих.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-move.test.ts test/contract/assistant-home-move-app.test.ts test/unit/assistant-home-row.test.tsx test/unit/assistant-pair.test.tsx` exit 0 · mac - · 31073b6955addc1a4a9fd7e2f6e41d47efa43c31
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-move.test.ts --repeats 9` exit 0 · mac - · b43cdb4904bb53bcd415d87cedc81c8e941d7788
  - evidence: review pass · PR #3654 · - - · 80aa4a7edd2486587c7559e0d42deea704508da0
- [ ] Unit test: файл прежней сборки без нового поля читается, переезд с ним работает как раньше.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-home.test.ts test/contract/assistant-home-move.test.ts` exit 0 · mac - · 31073b6955addc1a4a9fd7e2f6e41d47efa43c31
  - evidence: review pass · PR #3654 · - - · 80aa4a7edd2486587c7559e0d42deea704508da0
- [ ] Снимки строки и раздела в обеих темах, 321 и 540 px.
  - evidence: screenshot pass · `../evidence/591-row-light-540.png` · mac dev · 31073b6955addc1a4a9fd7e2f6e41d47efa43c31 · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/591-row-dark-321.png` · mac dev · 31073b6955addc1a4a9fd7e2f6e41d47efa43c31 · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/591-section-light-540.png` · mac dev · 31073b6955addc1a4a9fd7e2f6e41d47efa43c31 · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/591-section-dark-321.png` · mac dev · 31073b6955addc1a4a9fd7e2f6e41d47efa43c31 · scrub: 2026-12-30
  - evidence: review pass · PR #3654 · - - · 80aa4a7edd2486587c7559e0d42deea704508da0
- [ ] `docs/features/assistant.md` и русская страница верны.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 31073b6955addc1a4a9fd7e2f6e41d47efa43c31
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · b43cdb4904bb53bcd415d87cedc81c8e941d7788
  - evidence: review pass · PR #3654 · - - · 80aa4a7edd2486587c7559e0d42deea704508da0
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3654 · - - · 80aa4a7edd2486587c7559e0d42deea704508da0

## Итог

**Что теперь видит человек**

- «Use one for both…» сорвалось, когда вторая Machine уже согласилась. Окно на первой добавляет к причине: «The Assistant of PC may be off now: turn it on there, or try again here».
  На второй Settings → Assistant и раздел Assistant-а говорят, ради какой Machine он был выключен, и дают кнопку **Turn on**. Это переживает перезапуск и уходит, когда человек
  включил Assistant или создал пару. Был выключен и раньше — вторая Machine молчит.
- Project убрали, Assistant уехал, Project вернули, Assistant вернулся: правила, карточки, отложенное и Duty Project-а снова в деле. Удалённое на другой Machine не возвращается.
- Project убрали уже после отъезда Assistant-а и вернули после его возврата: карточка с подготовленным текстом, Snooze и оценка его пункта тоже на месте. Пока Project-а нет, их не
  видно. Если на другой Machine карточку закрыли или Snooze перенесли, они вернутся такими.
- Диалог переезда называет число карточек, которые раздел показывает сейчас и которые останутся не у дел: «2 cards stay on this Mac, on no screen until the Assistant is back: PC does not see their Projects». На
  «Run here» число присылает другая Machine.
- Screen reader слышит начало переезда и его конец: заголовок строки — тоже `role="status"`.

**Решено по ходу**

- Заметка лежит рядом с записью пары, в `assistant/home.json`: `left` (id того, что осталось), `wasOn` и `offFor`. На другую Machine они не уходят. Подробности — Amendment к
  [ADR-0129](../../../docs/adr/0129-one-assistant-for-a-pair-of-machines.md) и строка в [ADR-0005](../../../docs/adr/0005-worfy-own-state-inventory.md).
- Заметка пишется до ответа с набором. Не записалась — набор не уходит, и переезд повторяется.
- В заметке id, а не Project-ы. По ней же действуют Duty, которые `home` присылает второй Machine (`assistantHome.serve`): иначе Duty убранного Project-а терялась бы ещё до возврата.
- Вторая Machine новой пары тоже пишет заметку, но только о Project-ах только для этой машины. Прежнее её правило убранного Project-а лежит в `before-pair/` и не оживает.
- Набор называет чужой пункт digest-ом, а полное имя пункта убранного Project-а есть только в прежних файлах этой Machine. Оттуда его и берёт `takeSet` (`itemsOutOfList`).
  Возвращается состояние из набора, а не прежняя копия этой Machine: иначе карточка, закрытая на другой Machine, открылась бы снова.
- Snooze пункта, чьего Project-а нет в списке, `tick()` не снимает и не будит, на любой Machine: он ждёт Project.
- Число в диалоге берётся из того же view, что рисует раздел (`cardsShown()`), поэтому карточки убранного Project-а и пункта, с которым разобрались, в него не входят.
- В `assistant-home-move.test.ts` пункты теперь даёт только список Project-ов, как в приложении. На прежнем поведении стояли три test-а: «what comes back of it is there once»,
  «what was changed there… comes back changed» и «three times there and back…». Они остались без правки и с исправлением зелёные.
- По просьбе ticket-а «contract test на пункт 4» — это test строки Settings (`assistant-home-row.test.tsx`): live region есть только в окне.

**Известные пределы**

- Пара кончилась, пока Assistant был на другой Machine: заметка уходит с записью. Duty, выбранная только для убранного и возвращённого Project-а, остаётся выключенной.
- Отложенный пункт возвращённого Project-а другая `home` может разбудить раньше срока: про Snooze она не знает. Сам пункт не теряется.
- Человек поставил тот же «не нравится» и на другой Machine — после возврата рядом стоят два одинаковых правила.
- Карточка, созданная только на другой Machine о пункте убранного Project-а, теряется при возврате, если прежние файлы этой Machine такого пункта не называют.
- Пометки «об этом уже сказано» другая `home` убирает у пунктов, которых не видит: о пункте возвращённого Project-а worfy может сказать ещё раз.
- Пока связи нет, вторая Machine после сорванного `join` ещё показывает пару. Что пары нет, она узнаёт при соединении или после Remove.

**Mutant-ы**: 29, все красные. По одному на каждое новое условие; исправление убиралось из файла, test-ы запускались, файл возвращался.

| Пункт | Что убрано | Красный test |
|---|---|---|
| 1 | след сорванной пары; память о прежней попытке; уход следа после включения | `assistant-home.test.ts`, «a pair the other Machine did not make»; `assistant-home-move.test.ts`, «the answer is lost, and the Assistant there was on» |
| 1 | имя Machine в отказе; то же имя в отказе, который ничего не выключал | `assistant-home-move.test.ts`, там же |
| 1 | строка в Settings, карточка в разделе, фокус после щелчка, поле в view | `assistant-home-row.test.tsx`, `assistant-pair.test.tsx`, `assistant-home-move-app.test.ts` |
| 2 | заметка при отправке, при согласии, при возврате; её жизнь при новой записи и при подтверждении | `assistant-home-move.test.ts`, «what is of a Project no Linked machine sees»; `assistant-home.test.ts`, «the note of what stayed here…» |
| 2 | заметка в `serve`; отсев Project-ов, которых сейчас нет; чтение заметки приложением; нечитаемая заметка | там же, «the duties the home gives this Machine…»; `assistant-home-move-app.test.ts`, «away and back…»; `assistant-home.test.ts`, «the file…» |
| 2 | пункты убранных Project-ов из файлов; revision Snooze-а; несколько revision одного пункта; ожидание Snooze-а в `tick()` | `assistant-home-move.test.ts`, «a Project removed while the Assistant is away and put back after its return…» |
| 2 | отбрасывание пункта, которого нет у Project-а из списка | там же, «what is kept of an item that is gone from a Project of the list goes, as before» |
| 3 | фраза; молчание при нуле; отсев закрытых | `assistant-home-move.test.ts`, «the dialog of a move says on either Machine…» |
| 3 | счёт по view; карточка на открытом пункте | там же, «the dialog counts only the cards the section shows now…» |
| 4 | live region заголовка | `assistant-home-row.test.tsx`, «a move, how it goes on and its end…» |

**Проверено**: 5 изменённых test-файлов с `--repeats 9` — exit 0. 484 test-файла (называют изменённые файлы, читают стили или весь репозиторий) — exit 0. Проверка типов всех четырёх
проектов и eslint по изменённым файлам — exit 0. Не запускались три файла, которые открывают настоящий Claude Code: `harness-install.test.ts`, `harness-github-marketplace.test.ts`, `assistant-session-claude.test.ts`.
После правок по review те же 484 файла запущены снова: 480 зелёные сразу; в `claude-home-registry`, `docs`, `harness-script-env` и `results-list` покраснели шесть test-ов о событиях файлов, пока
`fseventsd` на этом Mac занимал целое ядро. Код этого ticket-а они не вызывают; отдельно эти файлы прошли, `docs.test.ts` — со второго раза.

**Снимки**: строка — [светлая тема, 540 px](../evidence/591-row-light-540.png), [тёмная, 321 px](../evidence/591-row-dark-321.png); раздел — [светлая, 540 px](../evidence/591-section-light-540.png),
[тёмная, 321 px](../evidence/591-section-dark-321.png). Это настоящие компоненты и стили в headless Chrome, а не окно worfy. Обе темы на обеих ширинах и диалог переезда просмотрены так же.

**Не проверено**

- e2e не запускались; в `test/e2e/linked-assistant.spec.ts` менять нечего. Полный `pnpm test` и gate fast оставлены CI.
- Windows и две настоящие машины: в contract test-ах обе Machine живут в одном процессе, над настоящими файлами и адаптером каналов.
- Настоящий screen reader: проверено, что область с `role="status"` стоит до изменения и меняет текст.

**Общие файлы с worfy-assistant-home/06**: `src/main/ipc/assistant-home-acts.ts` — строка импорта и три строки в `assistantHome.serve`.
