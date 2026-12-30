# 24: Общий код worfy читается движком телефона

Type: task
Status: done 2026-12-30T21:58Z
PR: #3700
Blocked by: None — can start immediately
Source: [spec.md](../spec.md); порядок — [tickets.md](../tickets.md)

Кто: агент. Глубина review — `high`. Размер — M. Номера строк — по commit-у `e7f48acec`, места искать по словам.

## Что получает человек

Ничего; Masking находит то же, что раньше.

## Что строить

Две строки `(?i:…)` в `src/shared/masking/command-forms.ts:36` и `detectors.ts:1088` без этой записи; `scripts/hermes-check.mjs`; `hermes-compiler` в devDependencies корня; job `mobile` (Linux) в `.github/workflows/ci.yml`, `scripts/ci-scope.mjs`, `scripts/ci-ok.mjs`.
Script стоит в `scripts/`, а не в `mobile/`: проверяет он `src/shared/`, а папки приложения ещё нет. Цена — `hermes-compiler` в корне, 47 MB на диске у разработчика; в приложение worfy он не входит. Начинает со списка файлов, которые загружал trial (контракт, poll-ы, модель чата), и берёт всё, что они import-ируют.

## Готово, когда

- [ ] script красный на `(?i:…)` в литерале и в строке `new RegExp` (сегодня на main он находит три таких выражения из 93 созданных при загрузке), после правки зелёный;
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/hermes-check.test.ts` exit 0 · mac - · 7239c4d8d1d22be95c8a614b316660eada606e36
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/hermes-check.test.ts --repeats 9` exit 0 · mac - · f273b0eceef5edfd3c01a178bf540fde83c1d402
  - evidence: review pass · PR #3697 · - - · 98bce1f6428a0cc0d966bd4b5a6da9fbcbaa3090
- [ ] Masking даёт прежний ответ на всех своих fixture-ах, и новый test держит большие и маленькие буквы в обоих местах;
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <38 test files of Masking>` exit 0 · mac - · 7239c4d8d1d22be95c8a614b316660eada606e36
  - evidence: review pass · PR #3697 · - - · 98bce1f6428a0cc0d966bd4b5a6da9fbcbaa3090
- [ ] в шапке script-а сказано, чего он не видит: выражений, которые создаёт функция при вызове;
  - evidence: commit pass · worfy-mobile/24: Masking without inline flags, a check of the shared expressions by the compiler of Hermes · - - · 7239c4d8d1d22be95c8a614b316660eada606e36
  - evidence: review pass · PR #3697 · - - · 98bce1f6428a0cc0d966bd4b5a6da9fbcbaa3090
- [ ] job идёт на pull request с `src/shared/`, её время записано в «Итог».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/ci-workflow.test.ts` exit 0 · mac - · 7239c4d8d1d22be95c8a614b316660eada606e36
  - evidence: review pass · PR #3697 · - - · 98bce1f6428a0cc0d966bd4b5a6da9fbcbaa3090
- [ ] Верно всё из раздела «Для каждого Ticket-а» в [tickets.md](../tickets.md).
  - evidence: review pass · PR #3697 · - - · 98bce1f6428a0cc0d966bd4b5a6da9fbcbaa3090

## Итог

- **До кода.** Один запрос qmd: решений и уроков о Hermes нет, запрета на решения ниже тоже.
- **Masking.** В двух строках вместо `(?i:…)` стоят обе формы каждой буквы. Для слова `port` они написаны прямо в выражении, для слов документов их делает `anyCase` в `detectors.ts`. Старое выражение
  принимало ещё старые начертания кириллических «о», «с» и «т» (U+1C82–U+1C85): движок считает их теми же буквами. Они остались.
- **Сравнение старого и нового Masking** (временный script, в репозитории его нет): 97 файлов fixture-ов и test-ов Masking целиком и по строкам, 8715 файлов репозитория, 600 000 придуманных строк. Различий 0;
  на копии с нарочной ошибкой то же сравнение различия находит. Девять длинных строк (165–225 тысяч символов) занимают столько же времени, что раньше: от 5 до 38 ms.
- **`scripts/hermes-check.mjs`.** Вход: пути модулей, без них — весь `src/shared/`. Exit code 0: Hermes принимает все выражения; 1: какие-то не принимает, каждое названо вместе с модулем; 2: проверить не удалось
  (нет файла, модуль не собрался или не загрузился, нет компилятора для системы). Сеть не нужна. Идёт около 2 s на macOS и на Linux x64; для Windows компилятор в пакете есть, для другого Linux — нет, и script так и говорит.
- **Отличие от текста выше: проверяется весь `src/shared/`, а не список файлов trial-а.** От этого списка `detectors.ts` недостижим, и script нашёл бы одно выражение из трёх. Весь каталог стоит столько же времени,
  и список не надо помнить в Ticket-ах 16 и 25. Цена: код, который нужен только окну, тоже должен обходиться без записей, незнакомых Hermes. Сейчас это 614 модулей вместе с пакетами и 1032 выражения: литералы и созданные
  при загрузке. До правки не проходили три.
- **`hermes-compiler` 260318099.0.5** — версия из lock-файла trial-а (React Native 0.88.2). Лицензия MIT, зависимостей и install scripts нет; внутри только компилятор для трёх систем. Списка лицензий devDependencies в репозитории нет.
- **Job `mobile`.** Linux, только pull request, который меняет `src/shared/`, сам script, `package.json` или `ci.yml`. На push в main она не идёт: он и так занимает все 20 мест Linux и Windows. Pull request, которому нужны
  все job-ы сразу, просит 21 место, и одна job ждёт около минуты. В `scripts/ci-ok.mjs` менять нечего: он читает все job-ы из `needs`.
  Время: 45 s, из них сама проверка 2 s ([run 52840066020](https://github.com/IDSAD-XL/worfy/actions/runs/52840066020)); остальные job-ы этого run-а отменены.
- **Страницы docs/features** не менялись: для человека ничего не изменилось.
- **После review (раунд 1).** На первом head `test/unit/no-rmsync.test.ts` был красным: script удалял временную папку через `rmSync`. Теперь это `removeTree`, и неудачное удаление не меняет ответ, только называет папку в stderr.
  Выражение, для которого не нашёлся модуль, больше не пропадает молча: exit code 2. Скобки и `.mjs` в имени модуля или временной папки его не прячут. Класс, который расширяет `RegExp`, при загрузке работает.
  Отказ говорит, что писать вместо `(?i:…)`, флага `v` и повторного имени группы. В шапке названы ещё три предела: методы строк (`match`), модули за `import()`, файлы пакетов, которые телефон получает вместо файлов для Node.
  Запущено: 100 файлов test-ов, которые обходят папки репозитория или проверяют CI и `scripts/`, и 38 файлов test-ов Masking — exit code 0.
- **Не проверено:** весь `pnpm test`, `gate fast`, e2e; script на Windows (его test-ы запустит CI); находит ли Hermes то же, что Node, — загрузку в настоящем Hermes делает Ticket 01.
