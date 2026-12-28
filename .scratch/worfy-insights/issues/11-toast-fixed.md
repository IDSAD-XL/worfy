# 11: Toast «Fixed» после Update

Type: task
Status: open
Blocked by: 07
Source: [spec.md](../spec.md), «Основной путь», 5; «Ticket-ы (Ticket 07) и «исправлено» (Ticket 11)»; «Waves», Wave 6

Кто: агент. Глубина review — `low` (один toast; единственный риск — показать лишнее). Номера строк — по main `71e350647`.

## Что получает человек

Друг перезапускает worfy в новую сборку и видит: `Fixed: Autopilot no longer stops after sleep. You hit this 3 times.` Только об ошибках, которые были у него самого.

## Что строить

### 1. Счёт своих случаев

`src/main/insights/fixed/store.ts`, файл `insights/fixed.json`: fingerprint → число случаев, последняя сборка, показано ли. Число растёт при закрытии дня (сборщик из
Ticket-а 02), а не при отправке: файл, который не ушёл, тоже был ошибкой. Записи старше 90 дней удаляются. Не больше 500 записей, старые уходят первыми.

### 2. Что показать

`src/main/insights/fixed/pick.ts`, чистая функция. Группа из `insights/answers.json` (Ticket 05) подходит, если верно всё:

- `state: 'fixed'`, есть `fixedIn` и непустой `tellUsers`;
- `appBuildNumber()` (`src/main/build-number.ts`) не меньше `fixedIn`; номера сборки нет — ничего не показывается;
- случаи есть в `fixed.json`, и этот `fixedIn` ещё не показан;
- последний случай был в сборке **старше** `fixedIn`: иначе ошибка вернулась, и «Fixed» было бы неправдой.

До трёх строк, частые раньше. Остальные отмечаются показанными без показа: вчерашние исправления на следующий день не нужны.

`tellUsers` — текст с сервера. Он проходит схему (до 120 знаков), затем: одна строка, без управляющих знаков и ссылок. Не прошёл — группа не показывается.
Точка в конце ставится, если её нет. Один случай — `You hit this once.`

### 3. Когда

- После перезапуска в новую сборку, рядом с `worfy updated to …` (`src/renderer/update/toasts.ts:84`; `tellRestart` — `:239`), вторым toast-ом.
- Ответ сервера с `fixedIn` пришёл, когда нужная сборка уже работает, — сразу после этого ответа.
- Отката (`rollback`) и `worfy was not updated` этот toast не сопровождает.
- Отметка «показано» ставится в main, когда окно подтвердило показ. Поэтому два окна не покажут его дважды, а закрытое сразу окно его не потеряет.
- Switch `Send daily reports` выключен — toast-а нет: `answers.json` больше не обновляется. Выключение удаляет `fixed.json`.

Каналы, класс `local`: `insights.fixed` (строки к показу), `insights.fixedShown` (подтверждение), событие `insights.fixedChanged`.

### 4. Вид

Свой toast (`src/renderer/toast/toasts.ts`), вид `action` с кнопкой `Got it`: `success` исчезает через 4 секунды, три строки за это время не прочесть. Текст toast-а —
одна строка (`ToastBase.text`). **Проверь первым:** переносятся ли в нём `\n`. Нет — разреши список строк в самом toast-е, а не ставь три toast-а: на экране помещается только
три (`MAX_SHOWN`), и они закрыли бы сообщение об Update.

## Чего здесь нет

- What's new: он показывает только ещё не установленную версию (`src/main/ipc/update.ts:199`). Системных уведомлений, ссылки на issue (репозиторий приватный), списка
  прошлых исправлений.
- Чтения `Fixed in` и `Tell users` из issue — Ticket 07.

## Где в коде

- Новые: `src/main/insights/fixed/{store,pick}.ts`, `src/renderer/update/fixed-toast.ts`, test-ы.
- Правка: `src/shared/ipc/insights.ts`, `src/main/ipc/insights.ts`, `src/main/insights/{collect,index}.ts`, `src/renderer/main.tsx` или `src/renderer/update/toasts.ts`,
  `test/unit/link-access.test.ts`, ADR-0005 (`insights/fixed.json`).
- В той же Wave Ticket 06 тоже правит `src/main/insights/index.ts` (одна строка запуска) и ADR-0005: сливай второй PR после первого. Ticket 09 меняет только сервер.

Окно с Project-ом другой Machine показывает исправления своей Machine. Windows, Codex и Silent mode отличий не дают.

## Готово, когда

Каждый test красный без своего изменения; в «Итог» — какой mutant это показал.

- [ ] Unit test `pick`: сборка меньше `fixedIn`, нет номера сборки, нет своих случаев, пустой `tellUsers`, уже показано, последний случай в сборке `fixedIn` — ничего.
- [ ] Unit test: сборка равна `fixedIn`, 3 случая — точная строка из spec-а; один случай — `You hit this once.`
- [ ] Unit test: пять подходящих групп — три строки, остальные две больше не появляются.
- [ ] Unit test: `tellUsers` со ссылкой, переводом строки или 121 знаком не показан.
- [ ] Contract test: случаи считаются при закрытии дня, когда сервер недоступен; перезапуск их не удваивает.
- [ ] Contract test: ответ пришёл после Update — toast появляется без перезапуска, один раз на два окна; окно закрыли до показа — он появится при следующем старте.
- [ ] Contract test: выключенный switch — ни toast-а, ни `fixed.json`.
- [ ] Component test: toast стоит рядом с `worfy updated to …` и не закрывает его; `Got it` убирает его. После отката его нет.
- [ ] Снимки с одной и тремя строками: обе темы, широкое и узкое окно; отступы посмотрены.
- [ ] `link-access.test.ts`: три новых канала закрыты для Linked machine.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
- [ ] `ci-ok` зелёный на head PR.
