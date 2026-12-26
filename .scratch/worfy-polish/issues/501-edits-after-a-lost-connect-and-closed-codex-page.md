# 501 — Правки после обрыва связи в Add project и закрытая страница входа в Codex

Type: task
Status: done 2026-12-26T20:38Z
PR: #3519
Branch: worfy-polish/501
Blocked by: None — can start immediately
Source: чтение кода на `ae189bc28`, 2026-12-26

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. **Правки теряются молча.** Окно подключает папку на Linked machine, связь рвётся во время записи, запись там доходит до конца. Форма снова открыта, человек меняет команду test или аккаунт GitHub и нажимает Connect. `connect()` в `src/renderer/projects/ConnectProject.tsx:416` при непустом `writeId` только спрашивает, чем кончилась прежняя запись, и закрывает диалог: Project добавлен со старыми значениями, об этом не сказано. Форма, ушедшая в запись, запоминается; если к ответу `added` она другая, notice говорит, что Project подключён с формой до обрыва, а поздние правки делаются в Edit profile. Молча дописывать Profile не надо.
2. **Чужие замечания поверх исправленной формы.** Если прежняя запись кончилась `refused`, её замечания ставятся на уже исправленную форму, и Connect неактивен до следующей правки. При другой форме проверяется текущая.
3. **Закрытая страница входа в Codex.** Человек закрыл вкладку и нажал «Sign in to Codex…» снова: Health check пишет, что страница открыта, но она не открывается до 10 минут (`src/main/ipc/vendors.ts:161`, `src/main/vendors/codex/account.ts:227`, `src/renderer/shell/FirstRunChecks.tsx:543`). Второе нажатие открывает адрес идущей попытки ещё раз, как у Integrations (`src/main/integrations/auth/oauth.ts:888`); попытка и ответ остаются общими, `account/login/start` один. То же в Settings → Vendors. Адрес входа не попадает ни в log, ни в текст.
4. **Проверить: два подключения одновременно.** `harness/bin/project-connect` читает Gate registry (:537) и пишет из этого чтения (:623) без lock, `--remove` (:349) тоже. Сначала красный test: два процесса сразу, один Project потерян. Подтвердится — чтение и запись под lock-ом Harness-а, как у `profile-set`. Нет — записать в «Итог» и не менять.

## Готово, когда

- [ ] Test на каждый подтверждённый пункт, красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/connect-project.test.tsx test/contract/connect-over-link.test.tsx test/contract/vendors-ipc.test.ts test/contract/codex-account.test.ts test/unit/settings-health.test.tsx --repeats 9` exit 0, `bash harness/bin/tests/project-connect.test.sh` exit 0 · mac - · c5711986bfedbe897ac85b7caa793c18c9e31e94
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/connect-project.test.tsx test/contract/connect-over-link.test.tsx test/contract/vendors-ipc.test.ts test/contract/codex-account.test.ts test/unit/settings-health.test.tsx --repeats 9` exit 0, `bash harness/bin/tests/project-connect.test.sh` exit 0 · mac - · f46eea188a4c67cb11bad33837b786648dc015b8
  - evidence: review pass · PR #3517 · - - · e55c00630a4127561ef50f76d2be5bc77abfdf69
- [ ] Прежние test-ы тронутых модулей зелёные; страницы `docs/features/` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 54 test files of the touched modules exit 0, `profile-set*.test.sh` exit 0, `node scripts/check-feature-docs.mjs` exit 0 · mac - · c5711986bfedbe897ac85b7caa793c18c9e31e94
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 54 test files of the touched modules exit 0, `profile-set*.test.sh` exit 0, `node scripts/check-feature-docs.mjs` exit 0 · mac - · f46eea188a4c67cb11bad33837b786648dc015b8
  - evidence: review pass · PR #3517 · - - · e55c00630a4127561ef50f76d2be5bc77abfdf69
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3517 · - - · e55c00630a4127561ef50f76d2be5bc77abfdf69

## Где в коде

- `src/renderer/projects/ConnectProject.tsx`, `src/main/ipc/vendors.ts`, `src/main/vendors/codex/account.ts`, `src/renderer/shell/FirstRunChecks.tsx`, `harness/bin/project-connect`

## Итог

Все четыре пункта подтвердились красными test-ами на прежнем коде, четвёртый тоже.

1. Форма, ушедшая в запись, запоминается вместе с `writeId` и переживает перезагрузку окна. Если прежняя запись кончилась `added`, а форма уже говорит другое, notice пишет: «shop has the form as it was before the connection was lost. Later changes are not in it: make them in "Edit profile…".» Profile второй раз не пишется. Правка, взятая назад, правкой не считается. Если там ничего не записано, Connect, как и раньше, пишет текущую форму, и notice молчит.
2. Замечания прежней записи (`refused`) на изменённую форму не ставятся: проверяется текущая, а внизу сказано, что прежняя форма была отклонена и ничего не записано.
3. Второе нажатие «Sign in to Codex…» открывает страницу идущей попытки ещё раз; попытка, ответ и `account/login/start` одни. Settings → Vendors идёт через тот же канал: пока строка ждёт ответа, в ней есть только Cancel, а после закрытия и открытия Settings кнопка снова там и открывает ту же страницу. После отмены или конца входа страница не открывается. Отказ браузера теперь сказан без причины системы, которая может процитировать адрес. `FirstRunChecks.tsx` не менялся: второе нажатие он и раньше отправлял в main.
4. Два `project-connect` сразу: второй Project пропадал из Gate registry, его Profile оставался. Чтение и запись, в том числе у `--remove`, идут под lock-ом `.project-connect.lock` в Harness home. Lock `profile-set` вынесен в `harness/lib/write-lock.cjs`, и оба script-а берут его оттуда. Ждущий сдаётся через 10 секунд: exit 1, ничего не изменено. Lock убитого процесса снимается сразу, потому что worfy убивает script при выходе. На время qmd lock отпущен.

Вместе с пунктом 4: отказ самой записи (kind `write`) больше не выключает Connect до следующей правки, иначе «try again» нельзя было бы выполнить.

Review, раунд 1 (REJECTED). Главный случай пункта 1 с настоящим Harness не работал: после удавшейся записи `project-connect --check` отвечает, что имя и ключи заняты, Connect гас, и конец записи нельзя было спросить. Test этого не видел: stand-in всегда отвечал ok. Теперь stand-in отвечает конфликтами настоящего script-а, а форма не проверяется, пока конец записи неизвестен: сообщение об обрыве остаётся, Connect активен после правок, без связи и после «Check again». После ответа изменённая форма проверяется. Аккаунт, который шаг аккаунтов выбрал сам, поздней правкой не считается. Добавлены test-ы на выживших mutant-ов, в том числе на EPERM и чужой lock в `write-lock.cjs`. Осталось: если конец записи узнать нельзя (старый worfy на той Machine или Harness не ответил), следующая правка проверяется, и конфликт с собственным Project виден; сообщение перед этим советует искать Project в списке.

Файлов не было в «Где в коде»: `harness/bin/profile-set`, `harness/lib/write-lock.cjs`, `src/renderer/projects/connect-progress.ts`, `src/main/vendors/account.ts`.

Не закрыто: шаг qmd дописывает поле в последний commit Harness home (`--amend`). Если за время qmd подключили другой Project, поле попадёт в его commit; файлы при этом верны. Два случая с придержанным `git init` на Windows пропускаются: node там не запускает shell stub.
