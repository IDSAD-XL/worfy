# 06 — Поле ввода: Masking при вставке, щит на кнопке Send, предпросмотр, «Send as is»

Type: task
Status: open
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
- [ ] e2e test: «Send as is» на скрытом куске открывает модели только этот кусок; «Mask» на выделении скрывает его.
- [ ] Unit test-ы: уровень для одной вставки не меняет настройку Project-а; «Always mask» добавляет значение в свой
      список слов; черновик на диске не содержит настоящего значения.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
