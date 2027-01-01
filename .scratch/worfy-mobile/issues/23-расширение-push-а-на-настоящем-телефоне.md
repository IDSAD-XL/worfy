# 23: Расширение push-а на настоящем телефоне

Type: task
Status: done 2027-01-01T01:47Z
PR: #3734
Blocked by: 01, 09
Source: [spec.md](../spec.md); порядок — [tickets.md](../tickets.md)

Кто: агент. Глубина review — `medium`. Размер — M. Номера строк — по commit-у `e7f48acec`, места искать по словам.
Ещё ждёт: аккаунт Apple, выложенный push-сервер.

## Что получает человек

Владелец видит на заблокированном экране текст, который зашифровал компьютер.

## Что строить

`mobile/targets/push/` (Swift), ключ в общей группе Keychain (`AfterFirstUnlockThisDeviceOnly`), получение device token-а, скрипт, который шифрует строку и шлёт её на сервер, общий набор «зашифровано TypeScript-ом, прочитано Swift-ом».

## Готово, когда

- [ ] push пришёл на iPhone при закрытом приложении и после перезагрузки с одной разблокировкой;
  - evidence: owner-check pass · 2027-01-01: on the iPhone of the owner a sealed push came with the app closed, and again after a restart and one unlock · mac dev · eb9acd765213141f22aa1e23b9f4ab84ae74df96
- [ ] испорченный шифр показывает общую строку;
  - evidence: test-run pass · `npm run swift --prefix mobile` exit 0 (testEverySampleOpensOrShowsTheGeneralLine) · mac - · 329ed1f18db4c1f875effa322d2be06ad595c3b2
  - evidence: test-run pass · `npm run swift --prefix mobile` exit 0 (testEverySampleOpensOrShowsTheGeneralLine) · mac - · e12c1d1d65ceb6df88bdd1d95f0aa5dbf363a47a
  - evidence: owner-check pass · 2027-01-01: on the iPhone of the owner a push with a changed byte showed the general line · mac dev · eb9acd765213141f22aa1e23b9f4ab84ae74df96
- [ ] `expo prebuild --clean` даёт то же расширение, или в «Итог» — решение держать `ios/` в git;
  - evidence: test-run pass · two runs of `expo prebuild --platform ios --no-install --clean` exit 0, `diff -r` of both ios folders exit 0 · mac - · 329ed1f18db4c1f875effa322d2be06ad595c3b2
  - evidence: test-run pass · `npm test --prefix mobile` exit 0 (push-extension.test.ts) · mac - · 329ed1f18db4c1f875effa322d2be06ad595c3b2
  - evidence: test-run pass · two runs of `expo prebuild --platform ios --no-install --clean` exit 0, `diff -r` of both ios folders exit 0 · mac - · e12c1d1d65ceb6df88bdd1d95f0aa5dbf363a47a
  - evidence: review pass · PR #3730 · - - · b88a481d8a4978cee05b6e37519f135a49d1e15f
- [ ] записано, запускает ли расширение Simulator;
  - evidence: commit pass · feat(mobile): the iPhone opens a sealed push while the app is closed (worfy-mobile/23) · - - · 329ed1f18db4c1f875effa322d2be06ad595c3b2
  - evidence: review pass · PR #3730 · - - · b88a481d8a4978cee05b6e37519f135a49d1e15f
- [ ] нажатие на push открывает закрытое приложение и отдаёт ему id пункта.
  - evidence: test-run pass · `npm run uitest --prefix mobile` exit 0 (testAPushOpensTheThingItIsAbout) · mac - · 329ed1f18db4c1f875effa322d2be06ad595c3b2
  - evidence: screenshot pass · `../evidence/23-pressed-light.png` · mac dev · 329ed1f18db4c1f875effa322d2be06ad595c3b2 · scrub: 2026-12-31
  - evidence: test-run pass · `npm run uitest --prefix mobile` exit 0 (testAPushOpensTheThingItIsAbout, testAPushLeadsFromAnotherPageToTheThing, testAPushTakesNobodyFromWhatTheyType) · mac - · e12c1d1d65ceb6df88bdd1d95f0aa5dbf363a47a
  - evidence: test-run pass · `npm test --prefix mobile` exit 0 (push.test.ts: a press right after the app is back) · mac - · e12c1d1d65ceb6df88bdd1d95f0aa5dbf363a47a
  - evidence: owner-check pass · 2027-01-01: on the iPhone of the owner the pressed push opened the closed app on Projects · mac dev · eb9acd765213141f22aa1e23b9f4ab84ae74df96
- [ ] Верно всё из раздела «Для каждого Ticket-а» в [tickets.md](../tickets.md).
  - evidence: screenshot pass · `../evidence/23-allow-light.png` · mac dev · 329ed1f18db4c1f875effa322d2be06ad595c3b2 · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/23-off-dark.png` · mac dev · 329ed1f18db4c1f875effa322d2be06ad595c3b2 · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/23-allow-large.png` · mac dev · 329ed1f18db4c1f875effa322d2be06ad595c3b2 · scrub: 2026-12-31
  - evidence: review pass · PR #3730 · - - · b88a481d8a4978cee05b6e37519f135a49d1e15f

## Проверка на настоящем iPhone

Нужны: iPhone, подключённый к Mac и разблокированный, на нём прежнее приложение с хотя бы одним связанным компьютером; в `mobile/local.json` тот же `bundleId` и тот же `teamId`,
с которыми его ставили; адрес push-сервера и ключ отправителя. Все команды — в папке `mobile/`.

1. `npm ci --ignore-scripts`. Последняя строка — без `ERR!`.
2. `npm run phone`, около пяти минут. Xcode сам зарегистрирует второй bundle id, `<bundleId>.push`, и право на push. Приложение откроется на телефоне.
   Если сборка остановится на подписи: открыть `ios/worfy.xcworkspace` в Xcode, target `worfy` и target `push` → Signing & Capabilities, прочесть там причину.
3. На телефоне: **Computers**. Должно быть видно: компьютер на месте и подключается, хотя код никто не вводил. Если список пуст, остановиться: ключи связи не нашлись.
4. Там же **Allow notifications** → в вопросе iOS **Allow**. Должно быть видно: «Notifications», «On».
5. `npm run push-check`. Спросит адрес сервера и ключ отправителя, при вводе их не видно (или `--address-file <файл> --sender-file <файл>`). Приложение на телефоне запустится дважды:
   до следующей строки телефон держать разблокированным, worfy на экране. Должно быть видно: «This Mac can seal for the phone now…», потом «Push 1. Enter sends it…».
   Через полминуты вместо этого может быть «the device token is missing: iOS gave no device token within 20 seconds…»: не сделан шаг 4. Если «On» уже стоит, телефон не достаёт до Apple: сменить сеть, повторить шаг.
   «the file with the key is still on the phone»: телефон был заблокирован; разблокировать и один раз открыть worfy.
6. **Закрытое приложение.** Смахнуть worfy из списка приложений, заблокировать телефон, нажать Enter на Mac. На Mac: `200 sent`. На заблокированном экране: «worfy push check» и
   «Push 1, sealed on this Mac at …», на иконке 1. Общая строка вместо этого текста — расширение не сработало.
7. **Нажатие.** Нажать на push; если он только сдвинулся — провести по нему вправо. Приложение откроется на Projects: пункта с выдуманным id на компьютере нет.
8. **После перезагрузки.** Выключить и включить телефон, разблокировать один раз, worfy не открывать, заблокировать. На Mac Enter. Должно быть видно: «Push 2, sealed on this Mac at …».
9. **Испорченный.** На Mac `b` и Enter. Должно быть видно: только «worfy: something waits for you», без «worfy push check».
10. `q` и Enter. Число на иконке останется: убирать его будет Ticket 10.

Что значит ответ сервера: `200 gone` — `APNS_ENVIRONMENT` сервера не `sandbox`; `200 refused` — причина в log-е сервера, «Apple refuses the topic» — `APNS_TOPIC` не равен `bundleId`;
`401` — другой ключ отправителя.

## Итог

- **До кода.** Один запрос qmd: решений против этого Ticket-а нет. Опирается на ADR-0134, ADR-0135, «Push» в spec и Ticket 09.
- **Что получил человек.** Телефон умеет открыть зашифрованный push и показать его, пока приложение закрыто. На странице Computers появились одна строка о том, зачем уведомления, и кнопка «Allow notifications»;
  iOS спрашивает только после неё. Нажатие на push открывает приложение на том, о чём он. Сам worfy ещё ничего не шлёт, это Ticket 10: push пока приходит только от `npm run push-check`.
- **Формат** описан один раз, в `src/shared/phone-push.ts`: `sealPush(inside, key)`. Byte версии, 12 случайных bytes, AES-256-GCM, tag; текст дополнен до 1 KB, на выходе всегда 1404 знака base64.
  Swift читает 4 целых и 8 испорченных образцов, сделанных тем же кодом (`mobile/scripts/seal-samples.mjs`). Каждая неудача показывает общую строку.
- **`ios/` в git не нужен.** Расширение ставит в проект свой plugin `mobile/plugins/push-extension.ts`; `@bacons/apple-targets` не понадобился. Две сборки `expo prebuild --clean` подряд дают одинаковые папки: `diff -r` пуст.
- **Simulator расширение не запускает.** iOS 27.3: `xcrun simctl push` с `mutable-content` показывает push как пришёл. Расширение при этом установлено, `pluginkit` его называет, а в log-е нет ни его процесса, ни попытки
  его начать; то же после перезапуска Simulator и с заголовком в push-е. Push от самой Apple в Simulator не пробовался. Поэтому UI test даёт Simulator push в том виде, в каком его оставляет расширение.
- **Прежние ключи связи на месте.** Как только в приложении есть `keychain-access-groups`, группа по умолчанию — первая в списке. Первым стоит id самого приложения: до этого entitlement-а группой был он же.
  Проверено в Simulator: приложение batch-а 73 связано с настоящим `LinkService`, новое поставлено поверх, связь работает без нового кода. Порядок держат test-ы Node и Swift. Расширению видна только вторая группа, с одним ключом push-ей.
- **Нажатие** приходит в `createPresses` (`mobile/src/push/push.ts`): сразу Projects, потом `Need {computer, project, ask}`, как только список этого компьютера знает пункт. Через 15 секунд или если человек ушёл
  на другую страницу, ничего не открывается. `need.tsx` не тронут. «Пункта в списке нет» считается только после ответа компьютера на `link.ping`, посланный после нажатия: сразу после возврата приложения оно принимает
  давно мёртвое соединение за живое, а старый список за свежий. Пока в поле что-то набрано (Link, New address), нажатие только выводит приложение вперёд и забывается.
- **Без `expo-notifications`:** около ста строк Swift вместо пакета. Ни одного нового пакета.
- **Из того, что назвал brief.** У ADR-0134 нет раздела «Не проверено», а его шапка говорит, что сервер не выложен: исправлено через Amendment. `scripts/ci-scope.mjs` новые папки уже знает, потому что они внутри `mobile/`: добавлены только случаи в test.
- **Test-ы на ошибку.** 14 нарочных ошибок делают test-ы красными: версия без связи с текстом, одинаковый nonce, без дополнения до 1 KB, группы Keychain местами, Simulator среди телефонов, адрес без https, срок нажатия, старый список,
  и в Swift — без проверки версии, другая строка, ids у неоткрытого push-а, доступ к ключу, ключ не в своей группе, непрочитанный ключ принят за отсутствующий.
  После review ещё 26: доверие списку до ответа компьютера, нажатие после конца, набранное, невидимый вопрос, видимый ответ, Ctrl+C, забытая папка, redirect, предел ожидания token-а, ключ после token-а, ключ того, кто успел раньше.
- **Найдено при проверке.** На нажатие в списке уведомлений iOS 27 только показывает, что push надо провести вправо; приложение открывают движение вправо или нажатие на баннер. UI test делает то же.
  `test/contract/ci-workflow.test.ts`, повторённый 9 раз, краснел: git убирал свои старые объекты посреди следующего случая. В этом test-е уборка выключена.
- **На настоящем iPhone, 2026-12-31 и 2027-01-01** (iOS 27.2). Все шаги пройдены вместе с владельцем: приложение поставлено поверх прежнего без нового кода связи, push пришёл при закрытом приложении и после
  перезагрузки с одной разблокировкой, испорченный показал общую строку, нажатие открыло Projects. Сервер три раза ответил `200 sent`.
- **iOS не даёт device token, пока уведомления не разрешены,** и молчит об этом: ни token-а, ни ошибки. Проверено log-ом на телефоне: запрос из активного приложения дважды остался без ответа, сеть до Apple была, перезагрузка
  и выключенный VPN не помогли; после **Allow** token пришёл сразу. Слова ошибки и README теперь говорят сначала о разрешении. Ожидание всё равно кончается через 20 секунд, ключ пишется раньше token-а.
- **`push-check` ничего не оставляет.** Ctrl+C, ошибка и закрытое окно Terminal кончаются тем, что папка на Mac удалена, а приложение запущено без переменной и стёрло файл. Не вышло — скрипт говорит, что ключ ещё на телефоне и что сделать.
- **Иконка** приложения: `mobile/assets/icon.png`, знак из `build/brand/icon.svg` на полном квадрате, без прозрачности. До неё в уведомлении был белый квадрат.
- **Известные пределы.** Ключ push-ей один на телефон, а не на компьютер. Число на иконке держится до следующего push-а. Пока приложение открыто, push не показывается.
- **Ticket-ам 08 и 10.** Если компьютер не ответил за 15 секунд, нажатие кончается на Projects без слов. В spec обещана страница «not reachable» с «Try again»: её делает тот из двух Ticket-ов, который первым наполняет страницу пункта.
  Поле ответа на ней (08) должно само звать `noteTyped`, если это не `Field`: иначе push уведёт от набранного.
- **Ticket-у 10.** `nativePush.address()` отдаёт device token и ключ в hex, оба — тайна. Звать только после разрешения уведомлений: до него iOS молчит, и вызов кончается ошибкой через 20 секунд. Тогда спросить ещё раз при следующем соединении. Компьютер шифрует через `sealPush`; Masking до него. Решить: менять ли ключ, когда компьютер удаляют; убирать число с иконки и устаревшие push-и.
