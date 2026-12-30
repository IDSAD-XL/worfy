# 24: Общий код worfy читается движком телефона

Type: task
Status: open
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
- [ ] Masking даёт прежний ответ на всех своих fixture-ах, и новый test держит большие и маленькие буквы в обоих местах;
- [ ] в шапке script-а сказано, чего он не видит: выражений, которые создаёт функция при вызове;
- [ ] job идёт на pull request с `src/shared/`, её время записано в «Итог».
- [ ] Верно всё из раздела «Для каждого Ticket-а» в [tickets.md](../tickets.md).
