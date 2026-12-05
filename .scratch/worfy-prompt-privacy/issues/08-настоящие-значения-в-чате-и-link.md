# 08 — Чат: настоящие значения через канал `local`; Link видит только placeholder-ы

Type: task
Status: done 2026-12-05T02:53Z
PR: #2641
Blocked by: 04
Source: [spec.md](../spec.md), «Ticket-ы», строка 8; «Решения по реализации» → «Где маскируется» (вид чата, канал
`local`), «Интерфейс» (чат); решение советника 5; третий раунд решений владельца (канал, закрытый для Linked
machine); «Решения по test-ам», Seam 2 и Seam 2, Link; истории 18, 19, 20, 21; «Волны», Wave 3

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Чат Session — `src/renderer/session/Transcript.tsx`. Он показывает текст событий `agent.event`; канал помечен
  `project` (`src/shared/ipc/agent.ts:259`), его слышит и Linked machine.
- Метки доступа каналов — `link`, `project`, `desktop`, `local` (`src/shared/ipc/channels.ts:34`). Каналы `local` Link
  не открывает (`src/main/link/ipc-adapter.ts`).
- Ticket 04 хранит таблицу Session; Ticket 03 (в той же Wave) делает события только с placeholder-ами.

## Что строить

1. **Канал таблицы Session с меткой `local`**: вид чата берёт по нему «placeholder → значение» своей Session.
2. **Чат показывает настоящие значения** с пунктирным подчёркиванием; по наведению — placeholder, который получила
   модель.
3. **Переключатель «As the model saw it»** показывает текст с placeholder-ами.
4. После перезапуска worfy чат снова показывает настоящие значения (таблица читается из хранилища).
5. **Link** (решение советника 5): канал `local` ему закрыт, на Linked machine чат показывает placeholder-ы.

## Где в коде

- `src/renderer/session/Transcript.tsx` — чат
- `src/renderer/session/transcript-view.ts` — подстановка значений в текст чата
- `src/shared/ipc/agent.ts` — новый канал таблицы Session с меткой `local`
- `src/main/link/ipc-adapter.ts` — какие каналы открыты Linked machine
- `test/contract/masking-link.test.ts` — новый contract test Link
- `test/unit/masking-chat.test.tsx` — новый unit test чата

## Готово, когда

- [ ] Contract test Link: ни одно настоящее значение не доходит до Linked machine — ни в событиях Session, ни в
      ответах каналов `project`; канал таблицы для Link закрыт.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-link.test.ts` exit 0 · mac - · 21d0ff3cf1e5d109b8c85db7151a4335c8b236fc
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-link.test.ts test/unit/masking-session-views.test.tsx` exit 0 · mac - · 5abbcf5970ef6e2aefae44ffc5e9fca602e41732
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-link.test.ts test/unit/masking-session-views.test.tsx` exit 0 · mac - · df690fe46fd83b62c2093a03889747ecb0d3b8a2
  - evidence: review pass · PR #2641 · - - · d58575038d145609fefa142a3435209cfee8ba34
- [ ] Unit test-ы чата: настоящее значение с подчёркиванием, по наведению — placeholder; «As the model saw it»
      показывает placeholder-ы.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-chat.test.tsx` exit 0 · mac - · 21d0ff3cf1e5d109b8c85db7151a4335c8b236fc
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-chat.test.tsx test/unit/masking-quote-comments.test.tsx test/unit/masking-session-views.test.tsx` exit 0 · mac - · 5abbcf5970ef6e2aefae44ffc5e9fca602e41732
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-chat.test.tsx test/unit/masking-quote-comments.test.tsx test/unit/masking-session-views.test.tsx` exit 0 · mac - · df690fe46fd83b62c2093a03889747ecb0d3b8a2
  - evidence: review pass · PR #2641 · - - · d58575038d145609fefa142a3435209cfee8ba34
- [ ] Contract test: после перезапуска (новый экземпляр хранилища) канал таблицы отдаёт те же значения.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-link.test.ts` exit 0 · mac - · 21d0ff3cf1e5d109b8c85db7151a4335c8b236fc
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-link.test.ts test/unit/masking-session-views.test.tsx` exit 0 · mac - · 5abbcf5970ef6e2aefae44ffc5e9fca602e41732
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-link.test.ts test/unit/masking-session-views.test.tsx` exit 0 · mac - · df690fe46fd83b62c2093a03889747ecb0d3b8a2
  - evidence: review pass · PR #2641 · - - · d58575038d145609fefa142a3435209cfee8ba34
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47456745927/job/145483611304 · ci - · d58575038d145609fefa142a3435209cfee8ba34

## Итог

Канал таблицы — `agent.maskingTable` в `src/shared/ipc/agent.ts`, метка `local`: вход — Vendor и id Session у
Vendor-а (как ключ `MaskingStore` из Ticket-а 04), ответ — `{ values: { placeholder: значение } }`, пустой, если
таблицы нет. Обработчик — в `src/main/ipc/agent.ts`, читает таблицу из хранилища, то есть из файла
`masking/store.json`: после перезапуска worfy значения те же.

- Чат (`src/renderer/session/Transcript.tsx`) показывает настоящие значения в prompt-ах, тексте агента (и в
  тексте, и в блоках кода) и в thinking: `<span class="w-masked">` с пунктирным подчёркиванием (`session.css`), в
  tooltip — placeholder. Подстановка — `src/renderer/session/transcript-view.ts`: `maskedParts`, `maskedText` для
  простого текста, rehype-plugin `rehypeMaskedValues` для markdown (подставляет после разбора markdown, так что
  значение никогда не читается как разметка), `useMaskedValues` — запрос таблицы.
- Переключатель «As the model saw it» стоит над логом, справа, и виден, пока у чата есть скрытые значения. Copy
  сообщения берёт текст, как он показан: со значениями или с placeholder-ами.
- Таблица запрашивается, когда в тексте чата появился placeholder, и снова, когда пришёл новый, которого не было в
  прошлом ответе. Placeholder, которого таблица не знает (чужой), остаётся как есть и второй раз не запрашивается.
- Link: адаптер Link (`src/main/link/ipc-adapter.ts`) регистрирует только каналы `link` и `project`, так что канал
  `local` ему закрыт без правки адаптера; вызов отказан «not open to Linked machines». Обработчик сам ещё раз отказывает
  клиенту без окна (`isRemoteCall`). Окно, которое показывает Linked machine, таблицу не запрашивает вовсе: канал
  `local` из такого окна ушёл бы в main своей машины, где таблицы этой Session нет.
- Хранилище в main одно на приложение: `appMaskingStore()` из `src/main/masking/store.ts` (Ticket 05, #2634).
  `FileSecretStore` кэширует файл, и два экземпляра над одним файлом не видели бы записей друг друга.

Выбор там, где Ticket молчит:

- Строки tool call-ов показывают placeholder-ы: агент выполнил команду именно с placeholder-ом, и настоящее значение
  там приписало бы ему то, чего он не запускал.
- Подсказка по наведению — атрибут `title` с placeholder-ом, без своего всплывающего элемента.
- «As the model saw it» не запоминается: каждый новый вид чата открывается с настоящими значениями.
- Таблица Subagent-а — таблица его Session: тексты Subagent-а в read-only виде тоже показывают её значения.
- Prompt с комментариями к цитатам (`QuotedPrompt.tsx`) остаётся с placeholder-ами: компонент не в «Где в коде».

Раунд 1 review (REJECTED):

- Комментарий к цитате хранил настоящее значение: `QuoteComments.tsx` брал `textContent` сообщения. Теперь текст
  цитаты, её смещения и черновик в localStorage окна считаются по `quoteText` (`src/renderer/session/quote-text.ts`):
  показанное скрытое значение считается своим placeholder-ом (атрибут `data-placeholder` у span-а). Выделение, которое
  начинается или кончается внутри значения, берёт значение целиком. Те же смещения подсвечивают те же слова и с «As the
  model saw it», и без него.
- В ссылке (`a`, и autolink, и `[текст](адрес)`) placeholder остаётся: видимый адрес совпадает с тем, что открывается.
- Новые test-ы: `test/unit/masking-quote-comments.test.tsx` (черновик и localStorage без значения, смещения внутри
  значения, переключатель), `test/unit/masking-session-views.test.tsx` (SessionPanel для Node Codex — запрос с `codex` и
  id треда, не `pending-…`; Orchestrator; ExternalSessionPanel после перезапуска), в `masking-chat.test.tsx` — ссылки и
  чат Product Session.
- После merge #2634 ветка перебазирована на `main`: свой `sharedMaskingStore()` убран, обработчик берёт
  `appMaskingStore()`.

Раунд 2 review: второй случай read-only вида — Node Codex, запрос таблицы с `codex` и id треда (мутант «Vendor всегда
`claude`» в `ExternalSessionPanel.tsx` красный).
- Вне «Где в коде» правились: `src/main/ipc/agent.ts` (обработчик канала), `src/renderer/markdown/Markdown.tsx` (свойство `rehypePlugins`), `SessionView.tsx` и
  `ExternalSessionPanel.tsx` (передают Session в чат; read-only вид — то, что открывается после перезапуска),
  `session.css`, английская страница `docs/features/transcripts-and-usage.md`.

Test-ы: `test/contract/masking-link.test.ts` — настоящие обработчики `agent`, окно и Linked machine через
`createLinkIpc` и `LinkPeer`: события и ответы `agent.list`, `agent.requests`, `agent.commands` для Linked machine без
настоящих значений, канал таблицы не зарегистрирован и отказан при доступе `all` и `read`, отказ обработчика клиенту без
окна, тот же ответ от нового экземпляра хранилища после перезапуска, пустой ответ для чужой Session и другого Vendor-а.
`test/unit/masking-chat.test.tsx` — подчёркивание и placeholder в tooltip, «As the model saw it» туда и обратно, код и
thinking, повторный запрос, окно на Linked machine, Copy.
