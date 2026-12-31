# 0135 — Приложение для iPhone: React Native в папке `mobile/`, а разбор данных worfy — общий код из `src/shared`
Дата: 2026-12-31. Статус: принят.

Epic `worfy-mobile`, Ticket [01](../../.scratch/worfy-mobile/issues/01-основа-приложения.md); план с React Native и Expo владелец принял 2026-12-30
([`spec.md`](../../.scratch/worfy-mobile/spec.md)). Телефон как Linked machine — [ADR-0133](0133-a-phone-as-a-linked-machine.md), push —
[ADR-0134](0134-push-what-leaves-the-machine.md).

**Контекст.** Пульт на телефоне читает то же, что окно worfy: каналы связи, poll-ы, transcript-ы, Masking. Их разбор уже написан на TypeScript в `src/shared/` и
меняется каждую неделю. Второй разбор, на Swift, пришлось бы догонять вечно. Trial на настоящем iPhone и в Simulator показал: связь работает, а код `src/shared`
загружается в Hermes, движке JavaScript внутри React Native. Но Hermes — не V8: часть регулярных выражений он не читает, а часть читает иначе и молчит.

**Решение.**

1. **React Native и Expo, папка `mobile/` в этом же репозитории.** Swift — только то, чего в JavaScript нет: TLS с запомненным сертификатом, Keychain, поиск в
   сети. `ios/` не хранится: Expo пишет её из `app.config.ts` при каждой сборке.
2. **Свой `package.json` и свой `package-lock.json` (npm), а не pnpm workspace.** Так уже живут `insights-server/` и `push-server/`. Lock file окна, его install и его
   job-ы CI не меняются. В workspace около 580 пакетов телефона вошли бы в `pnpm-lock.yaml`, и каждое их обновление запускало бы весь набор test-ов окна.
3. **Из worfy телефон берёт только `src/shared/`,** по относительному пути, без alias. Import из `src/main`, `src/renderer`, `src/preload`, Electron и Node
   отказывают ESLint (`eslint.config.js`) и `mobile/test/shared.test.ts`; второй проходит всю цепочку import-ов приложения.
4. **Пакеты общего кода приходят из `mobile/node_modules`, в версии корня.** `node_modules` корня закрыт для Metro, поэтому двух `react` или двух `zod` в одном
   bundle быть не может. Test сравнивает версии `zod`, `unified` и `remark-*` в обоих lock file-ах, а `hermes-compiler` корня — с тем, который берёт React Native.
5. **Общий код обязан отвечать в Hermes то же, что в Node,** и чинится в `src/shared`, а не обходится в телефоне. Две проверки:
   `scripts/hermes-check.mjs` (Linux) отдаёт каждое выражение компилятору Hermes и сам отказывает формам, которые Hermes читает иначе;
   `mobile/hermes/check.mjs` (macOS) запускает общий код и все выражения в настоящем Hermes и в Node на одних текстах и сравнивает ответы.
6. **Личное в репозиторий не попадает.** Bundle id и Team ID лежат в `mobile/local.json`, о котором git не знает; без него приложение собирается только для Simulator.
7. **CI: два job-а только на pull request.** `mobile` (Linux): выражения, типы, test-ы в Node, bundle. `mobile-ios` (macOS): Hermes против Node, test-ы Swift,
   приложение в Simulator с выдуманным компьютером и с настоящим `LinkService`. Pull request только с `mobile/` не запускает job-ы окна. На push в main
   эти два не идут: spec хотел там `mobile-ios`, но его уже прошёл тот же pull request, а восемь macOS job-ов push-а и так ждут пяти мест.

8. **Поле ввода React Native 0.88.2 поправлено в Swift** (`mobile/modules/worfy-link/ios/TypedText.swift`). После первой буквы React Native пишет в поле тот же
   текст ещё раз: отличаются только атрибуты буквы. Если main thread в этот момент занят, UIKit принимает ждущие буквы, а старый текст затирает их:
   «192.0.2.20» становится «1.20». JavaScript этого не решает: с `value` и с `defaultValue` поле ведёт себя одинаково. Поэтому, пока человек печатает,
   сравнение внутри React Native считает равный текст равным, и второй записи нет. Правка заменяет закрытый метод `_textOf:equals:`. Кто обновляет React Native,
   проверяет, нужна ли она: если метод пропал, а ошибка осталась, краснеет `testNoLetterIsLostWhileTheAppIsBusy`.

**Чем Hermes 260318099.0.5 отличается от Node.** Всё это молчит, пока не запустишь:

| Что | В Hermes | Что писать |
|---|---|---|
| `matchAll` | `groups` и `indices.groups` — `undefined` | `execAll` из `src/shared/exec-all.ts` |
| `[^\P{C}]`, любой `\P{…}` в квадратных скобках | подходит не то множество | `(?!…)\p{C}` |
| `\P{…}` с флагами `i` и `u` | другое множество букв | `\P{…}` без `i` |
| повтор группы с необязательной частью внутри (`HOST` в Masking, `HOST_NAME` адреса связи) | секунды работы, затем `RangeError` | форма без вложенного повтора |
| `z.hostname()`, `z.httpUrl()`, `z.regexes.html5Email` и `domain` из zod | на 86 буквах 18 секунд, затем `RangeError` | не звать в `src/shared`: test отказывает |
| `structuredClone`, `URL` | в самом движке нет; `URL` даёт Expo | проверять в Simulator |

**Зависимости.** Все из trial-а, каждая нужна уже сейчас; версии точные:

| Пакет | Зачем | Лицензия |
|---|---|---|
| `expo` 58.1.5, `react-native` 0.88.2, `react` 19.3.0 | само приложение, сборка, bundle | MIT |
| `@react-navigation/native` 7.5.5, `@react-navigation/native-stack` 7.22.0 | страницы и лист снизу средствами iOS | MIT |
| `react-native-screens` 4.31.0, `react-native-safe-area-context` 5.11.1 | их требует navigation | MIT |
| `zod` 4.6.6, `unified` 11.0.5, `remark-parse` 11.0.0, `remark-gfm` 4.0.1, `remark-rehype` 11.1.2 | их import-ирует общий код | MIT |
| `typescript` 6.0.3, `@types/react` 19.3.0 (только разработка) | типы | Apache-2.0, MIT |

С зависимостями зависимостей 582 пакета, install script-а нет ни у одного, и CI ставит их с `--ignore-scripts`. Остальные лицензии — MIT, ISC, BSD, Apache-2.0,
BlueOak-1.0.0, 0BSD; у инструментов сборки ещё MPL-2.0 (`lightningcss`), CC-BY-4.0 (`caniuse-lite`), Python-2.0 (`argparse`), Unlicense (`big-integer`,
`stream-buffers`) и BSD на выбор с GPL (`node-forge`): в приложение они не попадают. Не взяты `flash-list`, `keyboard-controller`, `reanimated` и `worklets` из trial-а: они нужны чату, это Ticket 05.
`mobile/hermes/engine.mjs` скачивает с Maven Central сам Hermes той же версии (25 MB) и сверяет SHA-256.

**Последствия.**

- Правка `src/shared`, которая ломает телефон, обычно краснеет в pull request-е окна, а не в следующей сборке приложения. Предел: сравнение в настоящем
  Hermes идёт только на то, что зовёт `mobile/hermes/both.ts` (список — `COMPARED` и `COMPARED_FILES` в `scripts/ci-scope.mjs`). Остальной общий код проверяют
  лишь на Linux: выражения отдаются компилятору, а другой ответ Hermes без ошибки найдёт только следующий pull request, который запустит `mobile-ios`, и то
  если `both.ts` этот код зовёт.
- Окно, shared-код и оба server-а ничего не берут из `mobile/`: ESLint отказывает, потому что pull request только с `mobile/` job-ов окна не запускает.
- Кто меняет версию `zod`, `unified` или `remark-*` в корне, меняет её и в `mobile/`; кто обновляет React Native, меняет `hermes-compiler` в корне. Иначе красный test.
- Expo и React Native выходят несколько раз в год. Обновление — отдельный Ticket.
- Runner `xcode-27` держит несколько Xcode; job называет `Xcode_27.2.app`. Когда GitHub уберёт эту версию, job покраснеет и путь надо сменить.
- ESLint читает `mobile/` в job-е `lint-typecheck` вместе со всем репозиторием, поэтому в `mobile` его нет.

## Considered Options

- **Приложение на Swift.** Самый короткий путь к виду iOS. Отклонено: разбор каналов, poll-ов, чата и Masking пришлось бы написать и поддерживать второй раз.
- **Web-страница на экране «Домой».** Разобрано в spec: нет Keychain, своей проверки сертификата и надёжных push-ей.
- **pnpm workspace.** Один lock file, версии совпадают сами. Отклонено по пункту 2; совпадение версий держит test.
- **Копия нужных модулей `src/shared` в `mobile/`.** Телефон не зависит от правок окна. Отклонено: копия отстаёт молча.

## Amendments

- **2026-12-31 — связь телефона** (Ticket [03](../../.scratch/worfy-mobile/issues/03-связь-в-приложении.md)). Пункт 1 говорил, что на Swift — только то, чего нет в
  JavaScript. Граница теперь одна: `Wire` в `mobile/src/link/wire.ts`. За ней, в Swift, — socket с TLS и проверкой сертификата, Keychain, файлы, Bonjour,
  случайные байты и scrypt. Всё, что две стороны говорят друг другу, — TypeScript: связывание, `hello`, вызовы, ping, `link.continue`, несколько
  компьютеров. Поэтому весь протокол проверяют test-ы в Node против настоящего `LinkService`, а на Mac остаётся только то, что умеет один iPhone.
  - **Свой код WebSocket (RFC 6455) поверх `NWConnection`,** около 200 строк с `Frames.swift`, а не `NWProtocolWebSocket`. Измерено: на отказ worfy до upgrade-а тот говорит
    только `ECONNABORTED`, без status-а и текста. А worfy именно так сообщает, что телефон удалён (401), протокол другой (400) или код истёк (403). Свой код к тому же
    пишет запрос после проверки сертификата, в одном месте, и говорит, что длинное сообщение ещё идёт: поэтому большой ответ по медленной сети не выглядит как молчание.
    Берёт он только то, что шлёт worfy: целый или разбитый text, ping, pong, close, до 16 MB, без расширений.
  - **TLS-сессии не возобновляются.** При возобновлённой сессии сервер не показывает сертификат, и сверить было бы нечего. Test: чужой сертификат на том же адресе после
    двух удачных связей не получает ни байта.
  - **Имена и адреса компьютеров лежат в Keychain, а не в файле,** как хотел spec. iOS хранит Keychain удалённого приложения, а файл — нет. Без имени рядом с ключом человек после новой установки
    увидел бы ключ неизвестно от чего и не смог бы продолжить. В файле (`seen.json`) остались «last seen», список удаливших и время, когда телефон отложили.
    Связи без файла и означают: приложение удаляли. Тогда телефон спрашивает и до ответа ни к кому не подключается.
  - **Ключ и id телефона — одни навсегда,** и Forget их не удаляет: worfy отказывает тому же id с другим сертификатом, а новый id был бы вторым iPhone в Machines.
  - **После короткого обрыва телефон просит продолжить поток и тогда, когда запись осталась без ответа.** Окно worfy в этом случае читает всё заново. Телефон говорит о самом вызове,
    что он мог быть выполнен, и страницы не перечитывает: по мобильной сети это дороже.

  Новые пакеты (`@noble/curves` в версии корня, `@noble/hashes` в той, с которой он идёт; test сравнивает), лицензия MIT, без зависимостей кроме друг друга: `@noble/curves` 2.4.0 — арифметика P-256 для SPAKE2, вместо своей на Swift, которая
  шла не за постоянное время; `@noble/hashes` 2.4.0 — SHA-256, HKDF, HMAC. Всего 584 пакета. scrypt из `@noble/hashes` не взят. Измерено
  в Simulator, сборка Release: в JavaScript он идёт 2,2 с, на Swift 0,05 с, ответы одинаковы; вся остальная арифметика связывания — 0,1 с.
