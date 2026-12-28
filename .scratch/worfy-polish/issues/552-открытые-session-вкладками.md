# 552: Открытые Session-ы вкладками, как файлы в IDE

Type: task
Status: done 2026-12-28T07:15Z
PR: #3589
Blocked by: None — can start immediately
Source: слова владельца 2026-12-28: «давай вместо селектора сделай табы типа как в IDE открытые файлы»

Кто: агент. Глубина review — `medium`. Снимки экрана смотрит Orchestrator.

## Что делаем

Сейчас в шапке полного вида Session стоит выпадающий список (`src/renderer/session/SessionPicker.tsx`, Ticket 44): чтобы перейти в другую Session, надо его открыть. Вместо него — ряд вкладок над шапкой, во всю ширину вида.

1. **Что во вкладках.** Открытые Session-ы этого Project-а. Orchestrator всегда первый, без ✕. Дальше — в порядке открытия: любая Session, которую показали в полном виде (двойной клик по Node, палитра, sidebar, ссылка, новый Session, окно Subagent-а), получает вкладку; повторное открытие выбирает имеющуюся. При первом запуске без записи: Orchestrator, Session-ы с идущим процессом и та, что показана.
2. **Вкладка.** Точка состояния (те же цвет и слово, что у чипа Node-а; слово — в tooltip-е и для screen reader-а), имя, ✕. Имя кончается «…», когда не помещается; целиком — в tooltip-е. Вкладка не уже 96 px и не шире 220 px. Выбранная слита с шапкой под ней. Session, которая ждёт ответа или разрешения, видна по точке и не будучи выбранной.
3. **✕ закрывает вкладку, не Session**: процесс, Node и чат остаются. То же средним кликом и клавишей Delete на вкладке в фокусе. После закрытия выбранной показывается соседняя справа, если её нет — слева. Tooltip у ✕: «Close tab», у идущей Session «Close tab. The Session goes on».
4. **Остальные Session-ы.** В конце ряда — кнопка с меню «All Sessions»: прежний список (`pickerSessions`), Orchestrator, идущие, остальные, со словом состояния. Выбор открывает вкладку. Без этой кнопки закрытая вкладка была бы потерей пути.
5. **Много вкладок.** Ряд прокручивается вбок колесом и трекпадом, без видимой полосы; выбранная всегда прокручена в видимую часть; края с невидимыми вкладками затемнены. Кнопка «All Sessions» не прокручивается.
6. **Клавиатура.** Tab входит в ряд на выбранную вкладку, ← → Home End двигают фокус, Enter или пробел открывают: Session не меняется на каждой стрелке. ⌃Tab и ⌃⇧Tab переходят к следующей и прошлой вкладке из любого места вида, поле ввода тоже. ⌘W не трогаем. Если ⌃Tab занят в меню Electron или в терминале worfy, сказать это в «Итоге» и оставить прежнее значение.
7. **Память.** Ряд и порядок — по Project-у на этой Machine, переживают перезапуск. Место хранения — то, где уже лежит последняя показанная Session Project-а (Ticket 44, пункт о памяти). Вкладка Session, у которой больше нет Node-а или transcript-а, уходит молча. На экране Linked machine ряд помнит эта Machine, на вторую ничего не пишется.
8. **Шапка.** Список из неё уходит во всех трёх видах: Orchestrator и обычная Session, Product Session, чужая Session только для чтения. Имя в шапке остаётся. Освободившееся место в Product Session получает доля принятых советов: правило «не уже 140 px» (Ticket 137) уходит вместе со списком.

Части: `src/renderer/theme/kit/Tabs.tsx` (роли, фокус; для пункта 6 — необязательный признак «стрелка только двигает фокус»), `theme/kit/Menu.tsx`, `Tooltip`. Никаких нативных `select`. ✕ не лежит внутри `role="tab"`: он рядом и вне порядка Tab, путь с клавиатуры — Delete. Высота ряда — 34 px; значения — из токенов темы, вложенных рамок нет. Имён классов со словами scale, zoom, transform нет.

Не здесь: перетаскивание вкладок, две Session рядом, вкладки других Project-ов.

## Готово, когда

- [ ] Открытая Session получает вкладку, повторное открытие её выбирает; ряд и порядок те же после перезапуска; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-tabs.test.tsx test/unit/session-picker.test.tsx test/unit/kit-groups.test.tsx test/unit/shortcuts.test.tsx` exit 0 · mac - · a6e4214345c7e2d4bf8758264036b78b0c7a9b4a
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-tabs.test.tsx test/unit/session-picker.test.tsx test/unit/kit-groups.test.tsx test/unit/shortcuts.test.tsx` exit 0 · mac - · b0bed8c84d23fd30f80ae095ea509d02a688c25b
  - evidence: review pass · PR #3572 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] ✕, средний клик и Delete закрывают вкладку, а Session идёт дальше; показывается соседняя; у Orchestrator-а ✕ нет; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-tabs.test.tsx test/unit/session-picker.test.tsx test/unit/kit-groups.test.tsx test/unit/shortcuts.test.tsx` exit 0 · mac - · a6e4214345c7e2d4bf8758264036b78b0c7a9b4a
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-tabs.test.tsx test/unit/session-picker.test.tsx test/unit/kit-groups.test.tsx test/unit/shortcuts.test.tsx` exit 0 · mac - · b0bed8c84d23fd30f80ae095ea509d02a688c25b
  - evidence: review pass · PR #3572 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] «All Sessions» открывает любую Session прежнего списка; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-tabs.test.tsx test/unit/session-picker.test.tsx test/unit/kit-groups.test.tsx test/unit/shortcuts.test.tsx` exit 0 · mac - · a6e4214345c7e2d4bf8758264036b78b0c7a9b4a
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-tabs.test.tsx test/unit/session-picker.test.tsx test/unit/kit-groups.test.tsx test/unit/shortcuts.test.tsx` exit 0 · mac - · b0bed8c84d23fd30f80ae095ea509d02a688c25b
  - evidence: review pass · PR #3572 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Стрелки двигают только фокус, Enter открывает; ⌃Tab и ⌃⇧Tab ходят по кругу, в поле ввода тоже; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-tabs.test.tsx test/unit/session-picker.test.tsx test/unit/kit-groups.test.tsx test/unit/shortcuts.test.tsx` exit 0 · mac - · a6e4214345c7e2d4bf8758264036b78b0c7a9b4a
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-tabs.test.tsx test/unit/session-picker.test.tsx test/unit/kit-groups.test.tsx test/unit/shortcuts.test.tsx` exit 0 · mac - · b0bed8c84d23fd30f80ae095ea509d02a688c25b
  - evidence: review pass · PR #3572 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Смена состояния Session меняет точку её вкладки без перерисовки чата; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-tabs.test.tsx test/unit/session-picker.test.tsx test/unit/kit-groups.test.tsx test/unit/shortcuts.test.tsx` exit 0 · mac - · a6e4214345c7e2d4bf8758264036b78b0c7a9b4a
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-tabs.test.tsx test/unit/session-picker.test.tsx test/unit/kit-groups.test.tsx test/unit/shortcuts.test.tsx` exit 0 · mac - · b0bed8c84d23fd30f80ae095ea509d02a688c25b
  - evidence: review pass · PR #3572 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Прежнего списка нет ни в одной из трёх шапок; test-ы и e2e (`session-picker.spec.ts`, `product-session.spec.ts`, `message-draft.spec.ts`) переведены на вкладки.
- [ ] Снимки в обеих темах: 3 вкладки, 14 вкладок, ширина 420 px, Product Session, наведение на ✕.
  - evidence: review pass · PR #3572 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] `docs/features/sessions.md`, `product-session.md` и русские страницы описывают вкладки; Guide, если он показывает список, поправлен.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · a6e4214345c7e2d4bf8758264036b78b0c7a9b4a
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · b0bed8c84d23fd30f80ae095ea509d02a688c25b
  - evidence: review pass · PR #3572 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/session/SessionPicker.tsx`, `src/renderer/session/session-picker.ts` — список сейчас
- `src/renderer/session/SessionView.tsx:518`, `src/renderer/session/ExternalSessionPanel.tsx:259` — где он стоит
- `src/renderer/session/navigation.ts` — `openSession`, последняя Session Project-а
- `src/renderer/session/session.css` — `.w-session__picker`
- `src/renderer/theme/kit/Tabs.tsx`

## Итог

Над шапкой Session view стоит ряд вкладок: Orchestrator, затем открытые Session-ы Project-а. Выпадающего списка нет ни в одной из трёх шапок.

1. **Где лежит ряд.** Пункт 7 просит хранить его там же, где последнюю показанную Session, но она нигде не сохраняется: Ticket 44 держит её в памяти окна. Ряд лежит в `localStorage` окна, внутри папки данных worfy, как черновики и выбор Transcript или Sequence: `worfy.session.tabs:<project>`. У Project-а Linked machine перед ним стоит id Machine, на вторую Machine ничего не пишется. Какая вкладка выбрана, не сохраняется: окно, как и раньше, начинает с Orchestrator-а.
2. **Node ушёл с Canvas.** После архива, скрытия или удаления вкладка уходит, показывается соседняя. По Ticket-у 44 здесь показывался Orchestrator. Restore и ⌘Z возвращают Session в «All Sessions», но не в ряд.
3. **Session без Node-а** (из Command palette, из уведомления) держит вкладку, пока её Node не появится на Canvas; дальше правило то же.
4. **Transcript пропал.** Сохранённые вкладки без процесса проверяются один раз на Project и окно, чтением одного байта. Transcript-ы другого Vendor-а не проверяются: их нет в Claude home, и вкладка остаётся.
5. **⌃Tab.** Меню Electron его не занимает. В терминале Snippet-а он остаётся у shell-а на всех системах, в открытом dialog-е вкладки не переключает. Из поля ввода фокус переходит в поле следующей Session, у которой оно есть: Session только для чтения по пути его не теряет. То же после ✕. В реестре shortcut-ов для него новый признак `ctrl`.
6. **Вкладку закрывает и ⌫**, не только Delete: на клавиатуре Mac отдельной клавиши Delete нет.
7. **Шапка Product Session.** Доля принятых советов уходит, когда шапка уже 760 px, раньше — 800. Остальные пороги прежние.
8. **Меню «All Sessions»** открывается вправо от кнопки: при коротком ряде оно иначе легло бы на sidebar.
9. **Нажатие на выбранную вкладку** возвращает саму Session, когда под вкладкой открыт её transcript только для чтения («Open in Sequence», Command palette). Иначе оно ничего не делает.

Проверено: test-ы затронутых модулей и все test-ы, читающие стили; типы, lint; mutant-ы; снимки разметки в headless Chrome в обеих темах. Не запускались приложение, e2e и Windows: доставку ⌃Tab, прокрутку трекпадом и e2e, которым чат стал ниже на 34 px, показывает CI.
