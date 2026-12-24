# 383 — Связывание машин: адрес в открытом окне после смены сети, «Certificate changed» снимается, Offline называет причину

Type: task
Status: done 2026-12-24T09:50Z
PR: #3384
Branch: worfy-polish/383
Blocked by: None — can start immediately
Source: чтение кода 2026-12-24 (остаток проверки, из которой вышел 382); пункты 1 и 2 подтверждены красными test-ами

Кто: агент. Глубина review — `medium`; reviewer отдельно смотрит, что пункт 2 не снимает отметку без проверки сертификата.

## Что происходит

1. **Открытое окно «Link a machine» показывает старый адрес после смены сети.** Человек переключил Wi-Fi, сервис уже слушает на новом адресе, а окну
   ничего не сказали: старый адрес стоит, пока не сменится код (до 2 минут). Введённый на другой машине адрес не отвечает.
2. **«Certificate changed» остаётся на машине, которая уже на связи.** Отметку снимают только новая связь по коду, удаление и свой удачный набор
   (`src/main/link/service.ts`, `certificateChanged.delete`). Если другая машина подключилась сама, соединение открыто, а строка просит связать заново.
3. **Машина с другой версией протокола связи показана просто как «Offline».** Набор получает ответ 400 (`client.ts`, вид `protocol`), `connections.ts`
   хранит причину в `lastError`, но метод `lastError()` не вызывает никто: человек не узнаёт, что обе машины на связи и нужно обновить worfy.

## Что делаем

- **1.** Смена сети этой машины приводит к новому состоянию для открытых окон: адреса в нём те, что отдаёт `addresses()` после смены.
- **2.** Принятое соединение снимает отметку и сообщение Health check, если машина доказала, что она та самая, тем же способом, каким это проверяется при
  приёме. Если приём этого не доказывает (проверяется только token), отметка остаётся, а в «Итоге» написано почему.
- **3.** Строка машины получает подсказку (поле `hint` уже есть) для отказа вида `protocol`: на машинах разные версии worfy, обновите worfy на обеих.
  Текст ответа другой стороны в подсказку не попадает. Остальные причины остаются в журнале. Подсказка уходит с удачным соединением. `lastError()` либо
  используется для этого, либо удаляется.

## Готово, когда

- [x] Test на каждый из трёх пунктов, красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-window-state test/contract/link-reconnect test/contract/link-connections --repeats 9` exit 0; на коде до исправления новые test-ы красные · mac - · af58ab46396e0d1de9878fae1a75047f3213f042
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-window-state test/contract/link-reconnect test/contract/link-connections --repeats 9` exit 0; на коде до исправления новые test-ы красные · mac - · 002dff0487c35fc37ca4ef2f55372f83f72d2740
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-window-state test/contract/link-reconnect test/contract/link-connections --repeats 9` exit 0 после замечаний review · mac - · e2c0e332f7e57464314c48d642e7ed04a21fcc51
- [x] Прежние test-ы link зелёные; смена сертификата по-прежнему показывает отметку, пока связь не восстановлена.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link- test/unit/link- test/unit/machines- test/unit/docs` exit 0 · mac - · af58ab46396e0d1de9878fae1a75047f3213f042
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link- test/contract/linked- test/unit/link- test/unit/linked- test/unit/machines- test/unit/docs` exit 0 · mac - · e2c0e332f7e57464314c48d642e7ed04a21fcc51
- [x] Mutant-ы красные. `docs/features/link.md` говорит то же, что код.
  - evidence: commit pass · `worfy-polish/383: new addresses in the open window, "Certificate changed" goes with an incoming connection, a hint for another link protocol`; 15 mutant-ов красные · - - · af58ab46396e0d1de9878fae1a75047f3213f042
  - evidence: commit pass · `worfy-polish/383: a protocol refusal proves the certificate, does not end the search by name, and is forgotten once connected`; 22 mutant-а красные · - - · e2c0e332f7e57464314c48d642e7ed04a21fcc51
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3381 · - - · d892c6f8261694a32e41910c3f3230cdab1fe291

## Где в коде

- `src/main/link/service.ts`, `connections.ts`, `health.ts`
- `src/main/ipc/link.ts`
- `docs/features/link.md`

## Итог

- **Адрес после смены сети.** Сервис сообщает о смене сети событием `addresses` (`wireAppLink`, тот же `watchNetwork`, что звонит недоступным машинам), и
  окна получают новое состояние. Задержка — 5–10 секунд: смена засчитывается, когда её видят два чтения подряд.
- **«Certificate changed» снимает и принятое соединение.** Приём доказывает не только token: `admit` сверяет fingerprint сертификата клиента с тем, что
  запомнен при связывании, а TLS 1.3 требует от клиента подписи ключом этого сертификата. Верный token с чужим сертификатом получает 401, отметка и
  строка Health check остаются. Снимается часть этой машины; сообщение о потерянном файле секретов остаётся: входящее соединение не говорит, что
  токены этой стороны целы.
- **Гонка.** Звонок встретил чужой сертификат, а пока он пробовал имена, машина подключилась сама — отметка больше не ставится.
- **Другая версия протокола.** Строка получает подсказку «This machine answers, but it runs another version of worfy, so the two cannot connect. Update worfy
  on both computers.» Её даёт только ответ 400 от машины с запомненным сертификатом: по запомненному адресу, по имени или там, где её видит Bonjour. Текст
  другой стороны остаётся в журнале. Подсказка уходит с соединением или когда машина перестала отвечать; объявление Bonjour с чужим адресом её не снимает.
- `lastError()` теперь отвечает `{ message, otherProtocol }`, им пользуется `src/main/ipc/link.ts`. До правки его вызывали только test-ы.
- **Отказ по версии доказывает сертификат**: запрос уходит только после его сверки. Поэтому он снимает «Certificate changed» и часть этой машины в Health
  check, и в строке остаётся один совет. Ответ 400 от чужого host-а не запрашивается вовсе и ничего не снимает.
- Отказ протокола по имени перебор имён не кончает: по одному имени может ответить старая копия папки данных с тем же сертификатом, а по следующему —
  сама машина. Не соединилось ни одно — ошибкой звонка становится этот отказ.
- Звонок, упавший после того, как машина подключилась сама, причины не оставляет.

Что стоит знать:

- Смена одних адресов IPv6 событием не считается (правило `watchNetwork`, worfy-link 42): такой адрес обновится со следующим кодом.
- По запомненному адресу отвечает чужой worfy, а машина отказывает по версии там, где её видит Bonjour: каждый повтор (до 30 секунд) ставит отметку и
  тут же, с ответом по второму адресу, снимает её.
- Отказ протокола по запомненному адресу по-прежнему пропускает имена, но не адрес из Bonjour.
- Подсказку получает сторона, которая звонит. Машина, до которой с этой стороны не дозвониться, остаётся просто Offline: сервер отказывает по
  версии до проверки token и не знает, кто звонил.
- На Windows эта подсказка идёт вместо подсказки про firewall: машина ответила, значит, её нашли.

22 mutant-а, все красные. gate fast не запускался: полный run делает CI. e2e, две настоящие машины и настоящая смена Wi-Fi здесь не проверялись.
