# 486 — Harness и Link: кусок файла в ошибке, ссылка в никуда после Move, строка Offline после Remove

Type: task
Status: done 2026-12-26T12:12Z
PR: #3504
Branch: worfy-polish/486
Blocked by: None — can start immediately
Source: остатки прежних review и scan-ов, перечитаны в коде 2026-12-26 на `d6e58642a`

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Каждый пункт начинается с красного test-а. Пункт, который не подтвердился, не чинится: «Итог» говорит, чем это доказано.

1. **Ошибка JSON показывает кусок файла.** `harness/bin/pr-reply-draft` и `harness/bin/review-draft-lint`: текст ошибки разбора берётся у `JSON.parse`, а он цитирует до десяти символов черновика. Ошибка называет место (строка, колонка), а не содержание; так уже сделано в соседних скриптах Harness-а, взять их способ.
2. **Относительная ссылка внутри перенесённого Profile.** `src/main/harness/migrate/apply.ts` и `plan.ts`: Move переносит папку Profile старого Harness-а; относительная symlink внутри неё переносится тем же текстом, ведёт в никуда, а Move говорит done. Ссылка внутри переносимой папки продолжает работать; та, что вела наружу, ведёт на то же место; если это невозможно, Move говорит об этом до начала.
3. **Remove, пока другая сторона ждёт.** `revoke` и `updateReasons` в `src/main/link/service.ts`: Remove во время ожидания до 15 секунд, окно Link закрыто, других связей нет. Сервер сразу перестаёт слушать, другая сторона не получает 401 и держит строку Offline навсегда. Сервер живёт ещё столько, сколько другая сторона может пробовать, и отвечает только отказом; новых связей и pairing в это время нет; выход worfy этого не ждёт.
4. **Move между Full и Silent mode в папке без права записи.** `harness/lib/workflow-move.cjs`: проверить, остаётся ли неотслеживаемая копия после отказа. Если да, отказ приходит до первой записи или копия убирается; если нет, доказать test-ом.

## Готово, когда

- [x] Test на каждый подтверждённый пункт, красный без исправления; symlink-и и права — с пропуском на Windows там, где их нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/harness-json-place.test.ts test/contract/harness-pr-reply-draft.test.ts test/contract/harness-review-draft-lint.test.ts test/contract/harness-migrate-links.test.ts test/contract/link-remove-unaware.test.ts test/contract/link-server.test.ts test/unit/machines-section.test.tsx` exit 0 · mac - · aa893c9e1b7417aabe0e0a7a36d2949462c4e785
  - evidence: test-run pass · `bash harness/bin/tests/profile-set-move-recover.test.sh` exit 0, 304 checks; 20 red without the fix · mac - · aa893c9e1b7417aabe0e0a7a36d2949462c4e785
- [x] Прежние test-ы Link, Move и скриптов Harness-а зелёные, `docs/features/` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on the 94 test files of the touched modules and their callers, 2948 tests, exit 0 · mac - · aa893c9e1b7417aabe0e0a7a36d2949462c4e785
  - evidence: test-run pass · `bash harness/bin/tests/profile-set-move.test.sh`, `profile-set.test.sh`, `plugin-neutral.test.sh` exit 0; `node scripts/check-feature-docs.mjs` exit 0 · mac - · aa893c9e1b7417aabe0e0a7a36d2949462c4e785
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3501 · - - · 622d2894440e9881b1b9c5271d62df4e7cb3e782

## Где в коде

Файлы названы в пунктах.

## Чего не делаем

Autopilot и Session-ы (484), окна (485). Русские страницы. `harness/hooks/rules/orchestrator.md` не трогать: ему осталось два символа до предела.

## Итог

Подтвердились все четыре пункта; пункт 4 — в двух видах.

1. **Ошибка JSON.** Оба скрипта называют место: `the replies on stdin are not JSON at line 2, column 31`. Соседние скрипты Harness-а называли только размер
   текста, места в них не было, а `JSON.parse` на самых частых ошибках его не сообщает. Поэтому место считает новый `harness/lib/json-place.cjs`. То же для
   `lint.json` и строки `prs.jsonl`.
2. **Ссылка внутри Profile.** Файл Profile ложится на один уровень глубже, и относительная ссылка наружу вела в никуда. Теперь она ведёт туда же, а ссылка на то,
   что переезжает вместе с ней (тот же Profile, другой Profile, Gate registry), — на новое место; абсолютная тоже. Ссылка на файл, который Move убирает,
   останавливает Move до вопроса, с её именем и выходом. После review: то же, когда ссылка
   идёт к файлу через личную ссылку человека или называет его в другом регистре букв (Mac, Windows); раньше Move смотрел только на первый шаг. Так же переезжает Gate registry, если она сама ссылка (остаток из 381). Попутно: ссылка внутри Profile,
   которая и раньше никуда не вела, роняла весь Move на шаге «state»; теперь переезжает.
3. **Remove, пока другая сторона не на связи.** Воспроизвелось и во время связывания, и для машины без соединения. Сервер остаётся на `REFUSE_REMOVED_MS`,
   111 секунд: самая длинная пауза между звонками (30 с), четыре адреса по два шага звонка (по 10 с) и повтор после первого 401 (1 с); числа взяты из кода звонящего.
   Чужим он отвечает только отказом, pairing закрыт, Bonjour его не объявляет, окно считает, что связи не слушаются. Если машина была на связи и ответила на закрытие, сервер закрывается
   сразу. Выход worfy его не ждёт. Окно Remove говорит «within two minutes».
4. **Move между режимами без права записи.** Копии оставались двумя путями. Git не может писать свой index на новом месте (нет права или чужой `index.lock`):
   отказ приходил, а копии и marker оставались. Папка на старом месте не отдаёт файл: `git rm` удаляет что может и выходит с кодом 0, Move говорил, что закончен, а
   остаток лежал неотслеживаемым. Теперь оба случая откатываются целиком. Остальные пять проверенных мест без права записи копий не оставляли.

Что стоит знать:

- Машина, которая выключена или спит дольше двух минут, по-прежнему показывает Offline, пока её не удалят и там. Перезапуск worfy ожидание не продолжает.
- `harness/bin/review-history`, `ticket` и `profile` в отказах по-прежнему повторяют слова `JSON.parse`: они читают не черновик, в ticket их нет.
- Права на папки проверены на Mac. На Windows эта часть test-а пропускается, случай с `index.lock` идёт и там.

25 mutant-ов нового кода красные. Два выжили: условие «сервер уже слушает» убрано как лишнее, очистка таймера при остановке ничего видимого не меняет. gate fast, e2e и две настоящие машины
не запускались.
