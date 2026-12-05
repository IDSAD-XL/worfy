# 05 — Настройки Masking Project-а: уровень, категории, режим, свой список слов

Type: task
Status: done 2026-12-05T00:56Z
PR: #2634
Branch: worfy-prompt-privacy/05
Blocked by: 01
Source: [spec.md](../spec.md), «Ticket-ы», строка 5; «Решения по реализации» → «Таблица и настройки»; решение владельца
Q4 и третий раунд (Masking выключен по умолчанию до последнего Ticket-а); решение советника 6; истории 12, 13, 15, 16;
«Волны», Wave 2

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Настройки Project-а лежат в личных настройках worfy, в `<папка данных Project-а>/settings.json`
  (`src/main/projects/settings.ts`; схема — `src/shared/projects/action-templates.ts`), не в репозитории. Окно настроек
  Project-а — `src/renderer/shell/ProjectSettings.tsx`.
- Ticket 01 даёт уровни, категории и режимы движка; Ticket 04 — хранилище своего списка слов в файле 0600.

## Что строить

1. **Настройки Masking в настройках Project-а:** уровень (Off, Secrets, Secrets + contacts, All personal), категории
   поверх уровня, режим Mask или Detect only. **По умолчанию Masking выключен** — и у новых Project-ов, и у
   подключённых; Ticket 09 включает «Secrets».
2. **Свой список слов Project-а** — клиенты, компании, проекты, внутренние хосты — правится в окне настроек Project-а,
   а хранится в хранилище Ticket-а 04, не в `settings.json`.
3. Канал чтения настроек для main (`Session.send`, Ticket 03) и renderer (поле ввода, Ticket 06). Список слов в
   открытом виде идёт только каналом с меткой `local`.

## Где в коде

- `src/shared/projects/action-templates.ts` — схема и умолчания настроек Project-а
- `src/main/projects/settings.ts` — чтение, запись и миграция настроек
- `src/renderer/shell/ProjectSettings.tsx` — окно настроек Project-а
- `src/shared/ipc/projects.ts` — каналы настроек Project-а
- `test/contract/masking-settings.test.ts` — новый contract test

## Готово, когда

- [ ] Contract test: у нового и у уже подключённого Project-а Masking выключен; уровень, категории и режим
      записываются и читаются после перезапуска.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-settings.test.ts` exit 0 · mac - · 999443fe30e958446708f3a2e155f32a9d7ac491
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-settings.test.ts` exit 0 · mac - · 0b66f15658f8069656b611d4caa43404f5f8e5b6
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-settings.test.ts` exit 0 · mac - · cd0d8ad59c82bbaa49be64d4f08af088b4a8ef8a
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-settings.test.ts test/contract/main-ipc-wiring.test.ts` exit 0 · mac - · 7bfabdaf06164111d7cea240140fc13260253f36
  - evidence: review pass · PR #2634 · - - · 06d2f6211aaca1cf20d4131328a6fb3cd3e04ffb
- [ ] Contract test: свой список слов не попадает в `settings.json` Project-а; канал, который отдаёт его в открытом
      виде, помечен `local`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-settings.test.ts` exit 0 · mac - · 999443fe30e958446708f3a2e155f32a9d7ac491
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-settings.test.ts` exit 0 · mac - · 0b66f15658f8069656b611d4caa43404f5f8e5b6
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-settings.test.ts test/contract/main-ipc-wiring.test.ts` exit 0 · mac - · cd0d8ad59c82bbaa49be64d4f08af088b4a8ef8a
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-settings.test.ts test/contract/main-ipc-wiring.test.ts` exit 0 · mac - · 7bfabdaf06164111d7cea240140fc13260253f36
  - evidence: review pass · PR #2634 · - - · 06d2f6211aaca1cf20d4131328a6fb3cd3e04ffb
- [ ] Unit test окна настроек: ползунок уровня, переключатели категорий, Detect only и список слов меняют настройку.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-settings-masking.test.tsx` exit 0 · mac - · 999443fe30e958446708f3a2e155f32a9d7ac491
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-settings-masking.test.tsx` exit 0 · mac - · 0b66f15658f8069656b611d4caa43404f5f8e5b6
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-settings-masking.test.tsx` exit 0 · mac - · cd0d8ad59c82bbaa49be64d4f08af088b4a8ef8a
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-settings-masking.test.tsx` exit 0 · mac - · 7bfabdaf06164111d7cea240140fc13260253f36
  - evidence: review pass · PR #2634 · - - · 06d2f6211aaca1cf20d4131328a6fb3cd3e04ffb
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47453591763/job/145467361667 · ci - · 06d2f6211aaca1cf20d4131328a6fb3cd3e04ffb

## Итог

Настройки Masking Project-а — поле `masking` в `<папка данных Project-а>/settings.json`, свой список слов — отдельно, в
хранилище Masking:

- `src/shared/projects/action-templates.ts` — `projectMaskingSchema`: `level` из `LEVELS`, `categories` — переключения
  поверх уровня по `CATEGORIES`, `mode` `mask` или `detect` (уровни и категории — Ticket-а 01, не переопределены).
  `DEFAULT_MASKING` — `off` в Mask; `projectMasking(settings)` отдаёт сохранённое или его. При чтении файла незнакомое
  значение `masking` читается как «не выбрано», остальное в файле остаётся. `ownWordList` — слова без пробелов по краям,
  без пустых и повторов.
- `src/main/projects/settings.ts` — `writeProjectSettings` без `masking` оставляет сохранённое; `readProjectMasking`;
  `ProjectWordStore` — часть хранилища Ticket-а 04, которую берут настройки (`words`, `setWords`), `writeProjectWords`;
  `projectMaskingSettings(папка, id, хранилище)` — настройки движка с `ownWords` для `Session.send` (Ticket 03).
- `src/shared/ipc/projects.ts` — каналы `projects.masking.words.get` и `projects.masking.words.set`, оба `local`.
  Уровень, категории и режим идут прежними `projects.settings.get` и `projects.settings.set`: renderer (Ticket 06)
  читает их там.
- `src/main/ipc/projects.ts` — обработчики двух каналов; хранилище подключает `useProjectWordStore(store)`. Без
  подключённого хранилища оба канала отказывают, и ничего никуда не пишется.
- `src/main/index.ts` — старт main подключает `MaskingStore` Ticket-а 04 (`masking/store.json` папки данных, 0600) до
  `registerIpc`. Test — `test/contract/main-ipc-wiring.test.ts`; мутанты «строки нет» и «строка после `registerIpc`» —
  красные. `test/contract/masking-settings.test.ts` проверяет каналы и с настоящим `MaskingStore`.
- `src/renderer/shell/ProjectSettings.tsx` — раздел «Masking» на вкладке General: ползунок уровня (Off, Secrets,
  Secrets + contacts, All personal), переключатель каждой категории, «Detect only», поле «Own words» по слову в
  строке. Всё уходит по Save.
- `docs/features/projects.md` — пункт про «Masking» в «Project settings…» (только английская страница, по
  `rules.md`).

Ревью, раунд 1 (вердикт REJECTED, 1 med), исправлено test-ами, код не менялся:

- Неизвестную категорию (`categories: { madeUp: true }`) `projects.settings.set` отклоняет, и файл не меняется.
  Сохранённый файл с такой категорией читается как выключенный Masking. Мутант `z.record(z.string(), …)` — красный.
- Low: ползунок сбрасывает переключения категорий; выключенный Detect only сохраняет `mode: 'mask'`; список больше 1000
  слов или слово длиннее 200 символов отклоняются. Мутант каждого случая — красный.

Решено по ходу, где Ticket молчит:

- **Умолчание не записывается в файл.** У нового Project-а и у подключённого раньше поля `masking` нет, и оно читается
  как выключенный Masking. Поле появляется, только когда человек изменил Masking в окне. Так Ticket 09 сможет включить
  «Secrets» всем, кто не выбирал сам, и не тронет тех, кто выключил Masking намеренно. Save без изменений Masking
  поле не шлёт, как переключатель «Read pull requests from GitHub».
- **Хранилище — через порт, а не импорт `MaskingStore` в обработчиках.** `ProjectWordStore` повторяет `words` и
  `setWords` хранилища Ticket-а 04. После merge #2629 ветка перенесена на `main`, и старт main подключает его перед
  регистрацией обработчиков: `useProjectWordStore(appMaskingStore())` в `src/main/index.ts`. Это не
  шаг `inStep`: конструктор хранилища не читает файл и упасть не может. Если список не читается, окно показывает
  вместо поля «Own words cannot be read: …», а Save остальных настроек работает.
- **Один экземпляр `MaskingStore` на приложение** — `appMaskingStore()` в `src/main/masking/store.ts` (ревью, узкий
  раунд 3). Второй экземпляр над тем же файлом держит свою копию записей и при каждой записи переписывает файл
  целиком, то есть стёр бы слова первого. `Session.send` (Ticket 03) берёт этот же экземпляр.
- Ревью, узкий раунд 3: `test/contract/main-ipc-wiring.test.ts` запускает старт над временной папкой данных, пишет список
  через подключённое хранилище и проверяет файл `masking/store.json` с правами 0600 (кроме win32) и чтение новым
  экземпляром. Красные мутанты: хранилище в памяти, файл вне папки данных, новый экземпляр на каждый вызов.
- **Ползунок сбрасывает переключения категорий**: новый уровень берётся целиком. Категория, переключённая обратно в
  значение уровня, не хранится как переключение.
- **Список слов на Linked machine не читается**: каналы `local`, и окно там пишет, что список правится на Machine
  Project-а.
- **Пределы списка**: до 1000 слов по 200 символов (схема канала).
- `src/main/ipc/projects.ts` и `test/unit/pr-inbox-view.test.tsx` в «Где в коде» нет. Первый — обработчики новых
  каналов; во втором окно настроек теперь спрашивает и список слов, и mock отвечает пустым списком.
- Unit test окна — новый файл `test/unit/project-settings-masking.test.tsx`: пункт 3 «Готово, когда» требует unit
  test, а в «Где в коде» файла нет.
