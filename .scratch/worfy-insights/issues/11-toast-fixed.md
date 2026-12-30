# 11: Toast «Fixed» после Update

Type: task
Status: done 2026-12-30T05:31Z
PR: #3666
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/insights-fixed.test.ts` exit 0 · mac - · acdac518203cd6f7c1fc088d852d82ae8b6e1a59
  - evidence: review pass · PR #3658 · - - · 8dfb921d7353ef90da35be25539f0415c32baa3e
- [ ] Unit test: сборка равна `fixedIn`, 3 случая — точная строка из spec-а; один случай — `You hit this once.`
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/insights-fixed.test.ts` exit 0 · mac - · acdac518203cd6f7c1fc088d852d82ae8b6e1a59
  - evidence: review pass · PR #3658 · - - · 8dfb921d7353ef90da35be25539f0415c32baa3e
- [ ] Unit test: пять подходящих групп — три строки, остальные две больше не появляются.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/insights-fixed.test.ts` exit 0 · mac - · acdac518203cd6f7c1fc088d852d82ae8b6e1a59
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-fixed.test.tsx` exit 0 · mac - · acdac518203cd6f7c1fc088d852d82ae8b6e1a59
  - evidence: review pass · PR #3658 · - - · 8dfb921d7353ef90da35be25539f0415c32baa3e
- [ ] Unit test: `tellUsers` со ссылкой, переводом строки или 121 знаком не показан.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/insights-fixed.test.ts` exit 0 · mac - · acdac518203cd6f7c1fc088d852d82ae8b6e1a59
  - evidence: review pass · PR #3658 · - - · 8dfb921d7353ef90da35be25539f0415c32baa3e
- [ ] Contract test: случаи считаются при закрытии дня, когда сервер недоступен; перезапуск их не удваивает.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-fixed.test.tsx` exit 0 · mac - · acdac518203cd6f7c1fc088d852d82ae8b6e1a59
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/insights-collect.test.ts` exit 0 · mac - · acdac518203cd6f7c1fc088d852d82ae8b6e1a59
  - evidence: review pass · PR #3658 · - - · 8dfb921d7353ef90da35be25539f0415c32baa3e
- [ ] Contract test: ответ пришёл после Update — toast появляется без перезапуска, один раз на два окна; окно закрыли до показа — он появится при следующем старте.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-fixed.test.tsx` exit 0 · mac - · acdac518203cd6f7c1fc088d852d82ae8b6e1a59
  - evidence: review pass · PR #3658 · - - · 8dfb921d7353ef90da35be25539f0415c32baa3e
- [ ] Contract test: выключенный switch — ни toast-а, ни `fixed.json`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-fixed.test.tsx` exit 0 · mac - · acdac518203cd6f7c1fc088d852d82ae8b6e1a59
  - evidence: review pass · PR #3658 · - - · 8dfb921d7353ef90da35be25539f0415c32baa3e
- [ ] Component test: toast стоит рядом с `worfy updated to …` и не закрывает его; `Got it` убирает его. После отката его нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-fixed.test.tsx` exit 0 · mac - · acdac518203cd6f7c1fc088d852d82ae8b6e1a59
  - evidence: review pass · PR #3658 · - - · 8dfb921d7353ef90da35be25539f0415c32baa3e
- [ ] Снимки с одной и тремя строками: обе темы, широкое и узкое окно; отступы посмотрены.
  - evidence: review pass · PR #3658 · - - · 8dfb921d7353ef90da35be25539f0415c32baa3e
- [ ] `link-access.test.ts`: три новых канала закрыты для Linked machine.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/link-access.test.ts` exit 0 · mac - · acdac518203cd6f7c1fc088d852d82ae8b6e1a59
  - evidence: review pass · PR #3658 · - - · 8dfb921d7353ef90da35be25539f0415c32baa3e
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
  - evidence: review pass · PR #3658 · - - · 8dfb921d7353ef90da35be25539f0415c32baa3e
- [ ] `ci-ok` зелёный на head PR.

## Итог

После Update рядом с «worfy updated to …» встаёт второй toast: `Fixed: Autopilot no longer stops after sleep. You hit this 3 times.` Только об ошибках этого компьютера, до трёх строк, один раз.
Ответ сервера пришёл позже — toast появляется сразу после него. Адреса сервера в коде ещё нет, поэтому у друзей пока ничего не меняется.

Код: `src/main/insights/fixed/store.ts` — счёт, `pick.ts` — выбор и слова, `src/renderer/update/fixed-toast.ts` — toast. qmd по теме нашёл страницы и Ticket-ы 05 и `worfy-update/07`; решений,
которые меняли бы план, нет.

**Проверено первым.** `\n` в toast-е не переносится: у текста обычный `white-space`, и он обрезан тремя строками. Поэтому у toast-а появилось поле `lines`: список внутри одного toast-а.

**Решения, которых в Ticket-е не было**

- **«Последняя сборка» — самая новая, в которой ошибка была, а не последняя по времени.** Иначе после отката ошибка из сборки с исправлением забылась бы. Сборка неизвестна — ничего не показывается.
- **Сегодняшний день тоже смотрят**, но только чтобы не сказать неправду: ошибка уже повторилась сегодня в сборке с исправлением — toast-а нет. В число она войдёт при закрытии дня.
- **Перезапуск не удваивает счёт:** в `fixed.json` лежат id посчитанных дней. Закрытие, прерванное между двумя записями, повторяется без вреда.
- **Считаются все ошибки дня**, и те, что не вошли в 50 строк Report-а.
- **Строки получает одно окно.** Показанными они считаются после трёх секунд на переднем плане или после закрытия. Окно, закрытое раньше, ничего не теряет.
- **Пока итог последнего перезапуска — откат или неудавшийся Update, toast-а нет** и после следующих обычных стартов: main хранит этот итог до следующего Update. Строки не теряются.
- **На полном экране** (три toast-а) он ждёт, пока уйдёт «worfy updated to …»: иначе вытеснил бы его.
- **Новые строки ждут, пока закроют прежние.** Непрочитанный toast снимается, если следующий ответ говорит, что ошибка вернулась.
- **`fixed.json` удаляет только switch.** Notice о новой группе данных его не трогает: файл никуда не уходит, а Ticket 06 такой notice принесёт.
- **Assistant-у оба канала закрыты**, как `insights.tell` и `insights.told`: их зовёт окно о себе. Поэтому строки стоят в `closed.ts`; `effects.ts` и `outcomes.ts` закрытых каналов не перечисляют.
- `!`, `?` и `…` в конце текста — тоже конец предложения: точка за ними не ставится.

**Известная граница.** Число блокировок главного потока за день не делится по сборкам. Если Update пришёлся на середину дня, такая ошибка считается случившейся и в новой сборке, и её toast-а не
будет. Ошибка в безопасную сторону; так же её видит и сервер.

**Mutant-ы:** 40, все красные. `pick` (14): нет номера сборки, старая сборка, уже показано, последний случай в сборке `fixedIn`, случай без сборки, случай сегодня, 121 знак, ссылка, перевод строки,
пустой текст, «once», три строки, отметка остальных, порядок. Счёт (5): повтор дня, 90 дней, 500 записей, отметка при новом случае, ошибки сверх 50. Service и IPC (12): switch, удаление, событие,
сегодняшний день, номер сборки, второе окно, новая загрузка страницы, отметка. Toast (9): откат, неудача, полный экран, чтение прежних строк, отказ диска, снятие, три секунды, Update выключен.
Один сначала выжил — новая загрузка страницы: test путал её с закрытым окном и исправлен.

**Снимки** смотрел сам: одна и три строки, обе темы, окно 900 и 330 px. Это HTML настоящего `ToastRegion` с настоящими стилями в Chrome, не снимок приложения. В узком окне длинная строка теряла конец
с числом, поэтому в списке она занимает до пяти строк, а не трёх.

**Не проверено.** Полный `pnpm test`, `pnpm lint` целиком, `pnpm typecheck` (TypeScript 6), gate fast, e2e и Windows не запускались: их запускает CI. Типы проверены TypeScript 7 по всем четырём tsconfig,
eslint — по изменённым файлам. В настоящем приложении с настоящим сервером toast не видели.
