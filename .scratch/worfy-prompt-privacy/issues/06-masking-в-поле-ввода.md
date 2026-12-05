# 06 — Поле ввода: Masking при вставке, щит на кнопке Send, предпросмотр, «Send as is»

Type: task
Status: done 2026-12-05T05:53Z
PR: #2649
Branch: worfy-prompt-privacy/06
Blocked by: 02, 03, 08
Source: [spec.md](../spec.md), «Ticket-ы», строка 6; «Решение»; «Решения по реализации» → «Где маскируется» (поле
ввода), «Интерфейс»; второй раунд решений владельца (щит, вариант C прототипа; клик по скрытому куску, вариант A);
«Решения по test-ам», Seam 3; истории 1, 3, 4, 9, 10, 11, 14, 22; «Волны», Wave 4

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Поле ввода Session — `src/renderer/session/MessageInput.tsx`; полоса под ним — `src/renderer/session/composer/`.
  Черновик prompt-а пишется в localStorage папки данных worfy и переживает перезапуск (`src/renderer/session/drafts.ts`).
- Ticket 03 маскирует весь текст в `Session.send`, Ticket 08 показывает в чате настоящие значения. Поле ввода пока
  отправляет текст как есть и не показывает, что будет скрыто.
- Прототип — `docs/product/prompt-privacy/prototype-маскирование-вставки.html`, вариант C.

## Что строить

1. **Masking при вставке**: вставленный текст сразу маскируется по настройкам Project-а; таблица — в main (через
   хранилище Ticket-а 04), черновик хранит только placeholder-ы.
2. **Щит на кнопке Send** со счётчиком скрытого. Меню щита: ползунок уровня, категории со счётчиками, «Detect only»,
   «Preview for the model». Отдельного переключателя рядом с Send нет.
3. **Уровень для одной вставки** — из меню щита, без смены настройки Project-а.
4. **Клик по скрытому куску**: «Send as is» (открыть модели этот кусок), «Always mask» (скрывать такие всегда),
   категория. **Выделение**: «Mask».
5. «Preview for the model» показывает текст ровно таким, каким его получит драйвер.

## Где в коде

- `src/renderer/session/MessageInput.tsx` — поле ввода, вставка, кнопка Send
- `src/renderer/session/composer/index.ts` — полоса под полем ввода
- `src/renderer/session/composer/Masking.tsx` — новый щит и его меню
- `src/renderer/session/drafts.ts` — черновик без настоящих значений
- `src/shared/ipc/agent.ts` — канал таблицы Session для поля ввода
- `test/e2e/masking.spec.ts` — новый e2e test

## Готово, когда

- [ ] e2e test: вставка лога с ключом — счётчик на щите, «Preview for the model» показывает placeholder, после
      отправки драйвер получил placeholder.
  - evidence: review pass · PR #2649 · - - · cf2c465b5c027410c853d54e46078afa8a91e459
- [ ] e2e test: «Send as is» на скрытом куске открывает модели только этот кусок; «Mask» на выделении скрывает его.
  - evidence: review pass · PR #2649 · - - · cf2c465b5c027410c853d54e46078afa8a91e459
- [ ] Unit test-ы: уровень для одной вставки не меняет настройку Project-а; «Always mask» добавляет значение в свой
      список слов; черновик на диске не содержит настоящего значения.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-input.test.ts test/unit/masking-input-field.test.tsx test/contract/masking-link.test.ts` exit 0 · mac - · 2df8ad83d103ee7d4b10326389799fe268c2a78e
  - evidence: test-run pass · node scripts/vitest-electron.mjs test/unit/masking-input.test.ts test/unit/masking-input-field.test.tsx test/contract/masking-link.test.ts test/contract/masking-send.test.ts test/contract/app-registry-masking.test.ts exit 0 · mac - · 11606949a2efa0f7f732b00205fb432a7de9ece9
  - evidence: test-run pass · node scripts/vitest-electron.mjs <112 unit and contract files of the touched modules, masking-input, masking-input-field, masking-send, masking-link, app-registry-masking among them> exit 0 · mac - · 0b971fbfd5efbb5413ed706dd59884c5a1ee2486
  - evidence: review pass · PR #2649 · - - · cf2c465b5c027410c853d54e46078afa8a91e459
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47471905850/job/145532637904 · ci - · cf2c465b5c027410c853d54e46078afa8a91e459

## Итог

Поле ввода маскирует вставку сразу, щит сидит на кнопке Send, клик по placeholder-у и выделение дают «Send as is»,
«Always mask» и «Mask», предпросмотр показывает текст так, как его получит драйвер. Таблица живёт в main, в
`SessionMasker` Session (Ticket 03); все новые каналы — `local`:

- `src/main/agent/session/masking.ts` — `SessionMasker` получил `paste` (вставка в таблицу Session сразу), `maskPiece`
  (ручное скрытие, тип `SECRET`), `preview` (на копии таблицы, со строкой для модели, ничего не пишет), `values`,
  `projectSettings`, `alwaysMask`. `message` принимает выбор сообщения (`MessageMasking`): уровень, категории и режим
  щита вместо Project-а; `forDriver` открывает placeholder-ы «Send as is» и добавляет строку для модели по уровню
  щита — только в тексте для драйвера.
- `src/main/agent/session.ts` — `send(text, attachments, choice)` и `inputMasking()` (masker и id таблицы сейчас);
  `deliver` отдаёт событию `prompt` замаскированный текст, драйверу — `forDriver`. `src/main/agent/queue.ts` и
  `src/main/agent/session/run.ts` — выбор сообщения едет с ним через очередь и через сообщения, ждущие запуска процесса.
- `src/main/agent/app-registry.ts` — `addOwnWord`: значение «Always mask» уходит в свой список слов Project-а в том
  же `appMaskingStore()` через `writeProjectWords` Ticket-а 05.
- `src/shared/ipc/agent.ts`, `src/main/ipc/agent.ts` — каналы `agent.maskingInput`, `agent.maskPaste`,
  `agent.maskPiece`, `agent.maskAlways`, `agent.maskPreview` (все `local`, обработчик ещё раз отказывает клиенту без
  окна); `agent.send` принимает `masking` только от окна этой Machine.
- `src/renderer/session/composer/Masking.tsx` (щит, его меню, меню скрытого куска, «Mask»),
  `composer/masking-input.ts` (состояние поля), `composer/masking.css`; `composer/index.ts` — линия `send` для пункта
  на кнопке Send; `MessageInput.tsx` — вставка, клик, предпросмотр, выбор уходит с сообщением и сбрасывается после
  отправки; `SessionView.tsx` передаёт выбор в `agent.send`.
- `docs/features/sessions.md` — абзац «Masking in the input field» и строка карты модулей (английская страница, по
  правилу документов; перевод в `ru/` не правился).
- Test-ы: `test/unit/masking-input.test.ts` (main: вставка, уровень одной вставки не меняет Project, «Mask»,
  «Always mask», «Send as is», предпросмотр = то, что получит драйвер), `test/unit/masking-input-field.test.tsx`
  (поле: черновик на диске без ключа, счётчик щита, уровень щита идёт с отправкой и сбрасывается, «Send as is»,
  «Always mask», «Mask», предпросмотр, щит на Send, «Mask» не режет placeholder, набранное во время вставки остаётся),
  `test/contract/masking-link.test.ts` (каналы поля закрыты для Linked machine, «Send as is» от неё отказан),
  `test/contract/masking-send.test.ts` («Send as is» открывает значение только драйверу, сразу и из очереди; щит на
  Secrets при выключенном Masking Project-а даёт строку для модели), `test/contract/app-registry-masking.test.ts`
  (`addOwnWord` пишет слово в `appMaskingStore()`), `test/e2e/masking.spec.ts` (Seam 3; запускается только в CI).

Решено по ходу, где Ticket молчит:

- **Выбор щита — на одно сообщение.** Уровень, категории и Detect only из меню щита действуют на все вставки этого
  сообщения и на его отправку (`agent.send` несёт их, `Session.send` маскирует по ним), после отправки поле снова идёт
  по настройкам Project-а. Неотправленное сообщение выбор сохраняет. Настройки Project-а не пишутся никогда.
- **«Send as is» — по placeholder-у, не по значению в черновике.** Черновик хранит placeholder, сообщение несёт список
  `reveal`, main подставляет настоящее значение только в текст для драйвера (`forDriver`). Очередь, событие `prompt`
  (его слышит Linked machine) и черновик worfy держат placeholder (ревью раунда 1); transcript самого агента хранит то,
  что получила модель, то есть значение. Выбор едет с сообщением вместе с таблицей, по которой оно замаскировано
  (`maskedIn`: masker Session и id таблицы). Открывается только по ней: masker той же Session или та же беседа Vendor-а
  в хранилище (resume). Сообщение, переданное свежей Session (`fresh` relaunch Orchestrator-а), не открывает ничего:
  там тот же placeholder может значить другое значение (ревью раунда 2). От Linked machine `agent.send` с выбором
  Masking отказывается.
- **Названный пробел: история чата читается из transcript агента без Masking.** Ранние строки чата (при открытии
  Session и «Load earlier») приходят каналом `claudeHome.transcript` (`src/main/ipc/claude-home.ts:471`, область
  `project`, его зовёт и Linked machine), а у Codex — из его thread-а. Чтение ничего не маскирует. После «Send as is»
  строка этого сообщения покажет значение, в том числе окну Linked machine. Masking при чтении — не одна строка
  (нужна таблица Session по id и замена её значений во всех событиях) и в этот Ticket не входит; нужен отдельный
  Ticket.
- **Строка для модели** идёт по уровню сообщения: щит на Secrets при выключенном Masking Project-а её добавляет.
  Сообщение, где все placeholder-ы открыты, строки не получает, и она ждёт следующего замаскированного.
- **«Mask» на выделении** скрывает выделенный текст везде, где он стоит в поле вне placeholder-ов, одним
  placeholder-ом `‹SECRET_n›` (тип для куска неизвестного формата). Выделение с `‹` или `›`, или начало либо конец
  которого внутри placeholder-а, «Mask» не предлагает.
- **Вставка, которую main ещё маскирует:** выделение уходит сразу, замаскированный текст встаёт на место вставки, а
  набранное за это время остаётся после него.
- **«Always mask»** добавляет настоящее значение в свой список слов Project-а; Session вне Project-а получает отказ.
- **Счётчик щита** считает placeholder-ы в поле, значение один раз; открытые через «Send as is» не считаются. Текст,
  набранный руками, считается только в предпросмотре: его маскирует `Session.send` при отправке.
- **Место щита** — на самой кнопке Send (вариант C прототипа): значок над её правым нижним углом, `position:
  absolute`, места в группе Send не занимает, и группа так же широка, как без щита (e2e `session-controls.spec.ts`
  и соседние мерят её ширину). При 0 скрытых — только значок щита, без числа. «Mask» для выделения стоит вне группы
  Send: на строке подсказок, в Product Session — перед группой. Поле Session Node на Canvas щита не получило: его нет
  в следе Ticket-а; `Session.send` маскирует и его сообщения.
- Подписи уровней и категорий повторены в `masking-input.ts`: в `ProjectSettings.tsx` они не экспортированы, а файл
  вне следа Ticket-а.
