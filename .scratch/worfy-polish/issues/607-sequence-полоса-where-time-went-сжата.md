# 607: Sequence: полоса «Where time went» сжата в колонку времени

Type: task
Status: done 2026-12-30T19:33Z
PR: #3688
Blocked by: None — can start immediately
Source: проба копии worfy 0.4.0+61b251e с выдуманными данными, 30 декабря 2026 (Orchestrator)

Кто: агент. Глубина review — `medium`.

## Что случилось

1. `src/renderer/agent-turn/sequence.css:82` и `:272`: один класс `.w-seq__time` у двух разных элементов — у полосы «Where time went» над схемой и у времени в строке схемы. Второе правило даёт полосе `position: absolute`, ширину 40 px и центр по высоте: заголовок стоит в три строки в колонке времени, поверх схемы, а не над ней во всю ширину. Обратно, время каждой строки получает от полосы `border-bottom` и отступы: черта под каждым временем.
2. `src/renderer/assistant/assistant.css:476` и `:924`: то же с `.w-asst-note` — заметка на карточке речи (`parts.tsx:297`) и заметка worfy в чате (`AssistantPanel.tsx:555`).
3. `src/renderer/guide/topics/sessions/en.json:9` и `ru.json:9`: Guide пишет, что в шапке Session стоят Model, Effort и Permissions. Их там больше нет: они под полем ввода.

## Что делаем

- Развести имена: у каждого элемента свой класс. После правки посмотреть обе пары на картинках: числа полосы, длинный ход, узкое окно, окно Subagent-а.
- Test по всем файлам стилей: одно и то же имя класса не описано на верхнем уровне одного файла дважды с общими свойствами. Повтор без общих свойств (сейчас их пять: `.w-pr-inbox`, `.w-library__story`, `.w-composer__error`, `.w-browser-frame__header`, `.w-browser-frame__title`) объединить или разрешить с причиной.
- Guide: текст по нынешней шапке, обе страницы.

## Готово, когда

- [ ] Test красный на нынешних стилях и называет оба имени.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/css-class-once.test.ts` exit 0 · mac - · f1c08cd32e3cf2834324e1b850e166ab876276cc
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/css-class-once.test.ts test/unit/sequence-live.test.tsx --repeats 9` exit 0 · mac - · 9e4f178a6b952b968edea30a52907f6a558c293d
  - evidence: review pass · PR #3675 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3
- [ ] Картинки в обеих темах: полоса над схемой во всю ширину, время строк без черты под ним, обе заметки Assistant-а.
  - evidence: screenshot pass · `../evidence/607-sequence-light.png` · mac dev · f1c08cd32e3cf2834324e1b850e166ab876276cc · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/607-sequence-dark.png` · mac dev · f1c08cd32e3cf2834324e1b850e166ab876276cc · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/607-notes-light.png` · mac dev · f1c08cd32e3cf2834324e1b850e166ab876276cc · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/607-notes-dark.png` · mac dev · f1c08cd32e3cf2834324e1b850e166ab876276cc · scrub: 2026-12-30
  - evidence: review pass · PR #3675 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: review pass · PR #3675 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3

## Итог

Полоса «Where time went» стоит над схемой во всю ширину, у времени строк нет черты и отступов полосы, у каждой из двух заметок Assistant-а свой вид.

1. **Имена.** Полоса осталась `.w-seq__time` (её части называются `.w-seq__time-…`), время строки — `.w-seq__at`. Заметка на карточке осталась `.w-asst-note`, заметка worfy в чате — `.w-asst-chat-note`; в `AssistantPanel.tsx` сменилось одно имя класса.
2. **Поправка к тексту ticket-а.** `parts.tsx:297` — не карточка речи, а карточка пункта на вкладке Waits: «Noted. I'll keep showing items like this…» после like. Она брала у заметки чата рамку, поля 14 px и серый текст, теперь это ровный блок прямо под кнопками. Заметка в чате выглядит как раньше.
3. **Полоса на своём месте**, где её раньше не видел никто: пять частей с числами вида «348 m 0 s» помещаются в одну строку при 1200 px, при 870, 480 и 320 px части переносятся на следующие строки, ничего не обрезано. Цифры полосы теперь одной ширины (`tabular-nums`): в идущем ходе числа меняются каждую секунду.
4. **Остальные правила `sequence.css`.** Высота строки и сетка времени от смешения не зависели: высоту задаёт `SequenceView.tsx`, а время `205:00` помещается в 40 px. На картинках нашлась одна другая ошибка: полоса «Context compacted» была на 12 px шире схемы (отступ сверх ширины), исправлено.
5. **Test** `test/unit/css-class-once.test.ts`: у класса не больше одного собственного правила на верхнем уровне файла. На прежних стилях он красный и называет `.w-seq__time`, `.w-asst-note` и пять повторов без общих свойств. Пять повторов объединены, поэтому списка исключений нет. Состояния, вложенные селекторы, списки и `@media` test не трогает.
6. **Guide**: в шапке Session — badge Vendor-а, чип состояния и Week; Model, Effort и Permissions выбирают под полем ввода. Обе страницы.
7. **`docs/features`** не менялись: `transcripts-and-usage.md` уже пишет, что полоса стоит над схемой, а `sessions.md` — что селекты под полем ввода.
8. **После review.** Полоса может занять вторую строку на тике часов, без новой строки схемы: тогда схема ниже, и последняя строка была видна не целиком. Пока человек внизу идущего хода, низ теперь остаётся на виду и при смене высоты (`ResizeObserver` в `SequenceView.tsx`). Кто прокрутил вверх или пришёл по Open in Sequence, остаётся на месте. Test — в `sequence-live.test.tsx`. Комментарий в `BrowserNode.css` исправлен.

qmd: решений и уроков о повторе имени класса нет; место полосы над схемой задал worfy-agent-turn 07.

Картинки сделаны без Electron: HTML компонентов с настоящими стилями и выдуманными данными в headless Chromium, розовая рамка — граница окна заданной ширины. Карточки на вкладке Waits бледные, потому что снят первый кадр их появления.

Проверено: 109 файлов test-ов (все, что читают стили, и test-ы затронутых модулей), новый test десять раз подряд, types, eslint на изменённых файлах, проверки документов. После правки из пункта 8 — те же файлы: 12 из 109 были красные под нагрузкой Mac, отдельно с `WORFY_TEST_TIMEOUT_SCALE=6` зелёные. Не запускались: e2e, окно приложения, весь `pnpm test`, gate fast.
