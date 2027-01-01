# Code story — worfy-mobile 23: Расширение push-а на настоящем телефоне

Kind: pr · Epic: worfy-mobile · Ticket: 23 · PR: - · Language: ru

## 1. Что было не так

Закрытому приложению на iPhone может что-то сказать только Apple. Push-сервер уже был, но открыть зашифрованный текст на телефоне было нечем: формата, ключа и расширения не существовало.

- Требование: [Что строить](../issues/23-расширение-push-а-на-настоящем-телефоне.md#что-строить)

## 2. Как компьютер шифрует текст

Code: `src/shared/phone-push.ts:70-79` · key lines: 73, 75, 77

```ts
/** What the push server takes as `text`. `key`: the one the phone made and gave this computer, PUSH_KEY_BYTES long. */
export async function sealPush(inside: PushInside, key: Uint8Array): Promise<string> {
  if (key.length !== PUSH_KEY_BYTES) throw new Error(`The key of a phone has ${PUSH_KEY_BYTES} bytes`)
  const plain = plainOf(inside)
  const version = Uint8Array.of(PUSH_VERSION)
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES))
  const secret = await crypto.subtle.importKey('raw', new Uint8Array(key), 'AES-GCM', false, ['encrypt'])
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: version }, secret, plain))
  return btoa(String.fromCharCode(...version, ...nonce, ...sealed))
}
```

- Что делает: дополняет JSON до 1 KB, берёт новые случайные bytes и шифрует AES-256-GCM. Byte версии идёт открыто, но связан с текстом.
- Почему здесь: формат описан один раз в общем модуле, потому что его читает Swift, а писать будет Ticket 10. ADR-0134 (Amendment 2026-12-31) называет формат.
- Без него: длина push-а выдавала бы длину текста, а одинаковые случайные bytes у двух push-ей под одним ключом ломают AES-GCM.
- Требование: [Что строить](../issues/23-расширение-push-а-на-настоящем-телефоне.md#что-строить)
- Риски и пробелы test-ов: Swift читает образцы, сделанные заранее, а не текст этой минуты. Что образцы сегодняшнего формата, проверяет `mobile/test/sealed-pushes.test.ts`.

## 3. Что видно на экране

Code: `mobile/modules/worfy-link/ios/Push/PushNotice.swift:14-30` · key lines: 18, 22, 25, 27

```swift
  static func content(of came: UNNotificationContent, key: () throws -> Data?) -> UNNotificationContent {
    // Sound and urgency are those the push server set.
    guard let shown = came.mutableCopy() as? UNMutableNotificationContent else { return came }
    shown.subtitle = ""
    if let text = came.userInfo["text"] as? String, let key = try? key(), let inside = try? SealedPush.open(text, key: key) {
      shown.title = inside.title
      shown.body = inside.text
      shown.badge = NSNumber(value: inside.waits)
      shown.userInfo = ["computer": inside.computer, "project": inside.project, "ask": inside.ask ?? "", "kind": inside.kind]
    } else {
      shown.title = ""
      shown.body = general
      shown.badge = nil
      shown.userInfo = [:]
    }
    return shown
  }
```

- Что делает: открытый текст становится заголовком, строкой, числом на иконке и ids для нажатия. Любая неудача даёт одну и ту же строку, без ids и без зашифрованного текста.
- Почему здесь: файл общий у расширения и у модуля приложения, поэтому его проверяют test-ы Swift на Mac: само расширение в Simulator не запускается.
- Без него: на экране остались бы общая строка для целого push-а или слова, которые кто-то дописал в открытую часть.
- Требование: [Готово, когда](../issues/23-расширение-push-а-на-настоящем-телефоне.md#готово-когда)
- Риски и пробелы test-ов: что iOS вправду запускает расширение, видно только на настоящем iPhone; шаги проверки стоят в Ticket-е.

## 4. Почему прежние связи не теряются

Code: `mobile/app.config.ts:33-39` · key lines: 38

```ts
    entitlements: {
      // The environment of Apple that an app signed on a Mac belongs to. TestFlight signs it for `production`.
      'aps-environment': 'development',
      // The order matters. iOS adds what names no group to the first one, and that is where the keys of the links have always been:
      // without this entitlement the group is the id of the app too. The extension has the second group alone.
      'keychain-access-groups': [OWN_GROUP, `${OWN_GROUP}.${PUSH_TARGET}`],
    },
```

- Что делает: даёт приложению две группы Keychain. Первая — его собственный id, вторая общая с расширением.
- Почему здесь: ADR-0135 (Amendment 2026-12-31): запись без названной группы попадает в первую, и до этого entitlement-а такой группой был сам id приложения.
- Без него: расширение не увидело бы ключ push-ей. А с группами в другом порядке ключи новых связей оказались бы доступны расширению.
- Требование: [Что строить](../issues/23-расширение-push-а-на-настоящем-телефоне.md#что-строить)
- Риски и пробелы test-ов: обновление поверх старого приложения проверено в Simulator временным test-ом, в репозитории его нет. Порядок держат `mobile/test/push-extension.test.ts` и `GroupTests` в Swift.

## 5. Расширение в проекте Xcode

Code: `mobile/plugins/push-extension.ts:25-40` · key lines: 29, 33, 35, 40

```ts
export function addPushTarget(project: XcodeProject, mobile: string, { app, version, build, ios, team }: PushTarget): void {
  // The ids of the library are random. These are the same each time, and so is the project that comes out.
  const random = project.generateUuid
  let made = 0
  project.generateUuid = () => createHash('sha256').update(`${PUSH_TARGET} ${made++}`).digest('hex').slice(0, 24).toUpperCase()
  try {
    // Without these two sections the library leaves out, silently, that the app needs the extension built first.
    const { objects } = project.hash.project
    objects.PBXTargetDependency ??= {}
    objects.PBXContainerItemProxy ??= {}
    const target = project.addTarget(PUSH_TARGET, 'app_extension', PUSH_TARGET, `${app}.${PUSH_TARGET}`)
    project.addBuildPhase([], 'PBXSourcesBuildPhase', 'Sources', target.uuid)
    project.addBuildPhase([], 'PBXFrameworksBuildPhase', 'Frameworks', target.uuid)
    const group = project.addPbxGroup([], PUSH_TARGET, '..')
    project.addToPbxGroup(group.uuid, project.getFirstProject().firstProject.mainGroup)
    for (const file of sources(mobile)) project.addSourceFile(file, { target: target.uuid }, group.uuid)
```

- Что делает: при каждой записи `ios/` добавляет в проект target расширения. Файлы Swift остаются на своих местах, проект на них только указывает.
- Почему здесь: Expo расширений не знает, а `ios/` не хранится в git (ADR-0135, пункт 1).
- Без него: `expo prebuild --clean` стирал бы расширение, и `ios/` пришлось бы держать в репозитории.
- Требование: [Готово, когда](../issues/23-расширение-push-а-на-настоящем-телефоне.md#готово-когда)
- Риски и пробелы test-ов: новая версия Expo может поменять библиотеку проекта Xcode. Тогда покраснеет `mobile/test/push-extension.test.ts` или сборка в `mobile-ios`.

## 6. Куда ведёт нажатие

Code: `mobile/src/push/push.ts:73-99` · key lines: 75, 76, 84, 94, 95

```ts
    function look(heard = false): void {
      if (waiting === null) return
      const page = Date.now() > waiting.until ? null : pageOf(waiting.place, home.get(), heard)
      if (page === undefined) return void ask(waiting)
      waiting = null
      if (page !== null) open(page)
    }
    async function ask(press: Press): Promise<void> {
      if (asking === press || home.get().get(press.place.computer)?.fresh !== true) return
      asking = press
      const before = home.get()
      const heard = await alive(press.place.computer).then(
        () => true,
        () => false,
      )
      if (asking === press) asking = null
      // After a refusal only what has changed is a reason to ask again.
      if (waiting === press && (heard || home.get() !== before)) look(heard)
    }
    async function take(): Promise<void> {
      const given = await push.take()
      if (given === null || ended || busy()) return
      open(null)
      const place = pressed.safeParse(given)
      waiting = place.success ? { place: place.data, until: Date.now() + wait } : null
      look()
    }
```

- Что делает: забирает нажатие у Swift, сразу показывает Projects, а страницу пункта открывает, когда список этого компьютера его знает. Если пункта в списке нет, сначала просит у компьютера признак жизни (`link.ping`). Через 15 секунд забывает. Пока человек что-то набирает, нажатие не уводит его со страницы.
- Почему здесь: это единственный путь от push-а в приложение, им же воспользуется Ticket 10. Закрытое приложение запускается без связи, а вернувшееся ещё секунды считает мёртвое соединение живым, поэтому старому списку верить нельзя.
- Без него: нажатие сразу после возврата приложения открывало бы страницу «уже отвечено» о пункте, который ждёт ответа, или не открывало бы ничего.
- Требование: [Готово, когда](../issues/23-расширение-push-а-на-настоящем-телефоне.md#готово-когда)
- Риски и пробелы test-ов: UI test открывает закрытое приложение push-ем, который уже выглядит как после расширения. Оба звена вместе покажет только телефон. Мёртвое соединение после сна телефона есть только в test-е Node.

## 7. Если iOS молчит о device token-е

Code: `mobile/modules/worfy-link/ios/DeviceToken.swift:17-36` · key lines: 20, 22, 23, 31

```swift
  func ask(_ register: () -> Void) async throws -> Data {
    try await withCheckedThrowingContinuation { next in
      waiting.append(next)
      clock = clock ?? Task { [weak self, within] in
        try? await Task.sleep(for: within)
        if Task.isCancelled { return }
        self?.told(.failure(LinkError("iOS gave no device token within \((within / .seconds(1)).formatted(.number.locale(Locale(identifier: "en_US")))) seconds. It gives none until notifications are allowed: Computers, Allow notifications. When they are, Apple's push service may be out of reach: another network may help")))
      }
      register()
    }
  }

  /** What iOS says. After the limit, or when nobody has asked, it is nobody's. */
  func told(_ result: Result<Data, any Error>) {
    clock?.cancel()
    clock = nil
    let all = waiting
    waiting = []
    for one in all { one.resume(with: result) }
  }
```

- Что делает: ждёт ответа iOS не дольше 20 секунд, потом всем ждущим говорит словами, что token-а нет. Поздний ответ никому не достаётся.
- Почему здесь: настоящий iPhone 2026-12-31 не ответил ни да, ни нет за 80 секунд. Предел стоит под `Pushes.token()`, поэтому он общий у `push-check` и у `address()` для Ticket 10. В отдельном файле без UIKit его проверяет `swift test`.
- Без него: `push-check` ждал бы без конца и не получил бы даже ключ, а в Ticket 10 так же повис бы компьютер.
- Требование: [Что строить](../issues/23-расширение-push-а-на-настоящем-телефоне.md#что-строить)
- Риски и пробелы test-ов: почему iPhone молчал, не известно. Запрос теперь уходит, когда приложение уже на экране; помогает ли это, покажет только телефон.

## 8. Что сознательно не меняли

worfy push-ей не шлёт: это Ticket 10. Страница `need.tsx` не тронута, её заполняет 06. Если компьютер не ответил за 15 секунд, приложение остаётся на Projects без слов: страница с «Try again» — дело 08 и 10. Нового канала связи и новых пакетов нет. Число на иконке приложение пока не убирает.

## 9. Как проверено

`swift test` читает 4 целых и 8 испорченных образцов и ждёт молчащую iOS. `npm test` в `mobile/` проверяет проект Xcode, путь нажатия через настоящий список приложения и то, что `push-check` ничего не оставляет после себя. `npm run uitest` спрашивает разрешение, открывает push-ем закрытое приложение и приложение на другой странице и не уводит от набранного. Две сборки `expo prebuild --clean` совпали. Все команды — exit 0. Старое приложение обновлено новым в Simulator и на настоящем iPhone, связь осталась. Не проверено: ни один push до настоящего iPhone ещё не дошёл.

- Требование: [Готово, когда](../issues/23-расширение-push-а-на-настоящем-телефоне.md#готово-когда)

## Проверить себя

1. Телефон перезагрузили и ни разу не разблокировали. Что покажет push и почему не ошибку?
   - Ответ: общую строку. Ключ до первой разблокировки не читается, а любая неудача ведёт в одну и ту же ветку.
   - Строки: `mobile/modules/worfy-link/ios/Push/PushNotice.swift:14-30`
2. Что случится, если поменять местами две группы Keychain?
   - Ответ: записи без названной группы пойдут в общую группу. Ключи новых связей станут видны расширению, которому нужен только ключ push-ей.
   - Строки: `mobile/app.config.ts:33-39`
3. Человек нажал на push, а его компьютер не на связи. Что он увидит?
   - Ответ: Projects. Если пункт есть в последнем списке, откроется его страница. Если нет, приложение ждёт новый список 15 секунд и остаётся на Projects.
   - Строки: `mobile/src/push/push.ts:73-99`
