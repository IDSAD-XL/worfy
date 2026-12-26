# 500 — Prototype после перезагрузки окна и локальный merge в ветку, которая не main

Type: task
Status: done 2026-12-26T20:38Z
PR: #3519
Branch: worfy-polish/500
Blocked by: None — can start immediately
Source: чтение кода на `ae189bc28`, 2026-12-26

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. **Старая копия prototype.** Человек открыл из Results prototype с Linked machine, окно загрузилось заново (Reload, обрыв связи), агент там изменил файл, человек открыл prototype снова: видна прежняя версия, и ничто об этом не говорит. Esc внутри страницы viewer не закрывает. Причина в `src/main/results/prototype-viewer.ts`: `keep()` (:268) забывает viewer только по `destroyed` окна, а при перезагрузке окно остаётся; `page()` (:315) и `waiting()` (:296) берут первый viewer с тем же адресом, то есть старый. В `keep()` нужен и `onNewDocument` из `src/main/clients.ts`, как в `src/main/cards/ask.ts:230`: viewer-ы этого окна забываются, их копии удаляются. Для prototype этой Machine так же ломается только Esc.
2. **Два viewer-а одного prototype сразу** (два окна или два подряд в одном): второй с Linked machine получает копию первого. Отдаётся самая новая копия. Закрытие одного не ломает другой.
3. **Run history не видит локальный merge не в `main`.** `src/main/flight-recorder/service.ts:610` зовёт `readLocalVerdicts` без `mainBranch`, и `local-verdicts.ts:99` берёт `main`. В Project-е с `worktree.base: origin/master` Ticket без PR, влитый в `master`, стоит на стадии «Gate & merge», пока не станет `done`. Имя ветки даёт `mainBranchName` (`src/main/workflow/main-ref.ts:99`) из Profile-а; `RunProfile` получает это поле. Посмотреть, не берут ли `main` молча и другие вызовы в `src/main/flight-recorder/` и `src/main/workflow/`.

## Готово, когда

- [ ] Test на каждый подтверждённый пункт, красный без исправления: перезагрузка окна и повторное открытие с новой версией и рабочим Esc; два viewer-а; merge в `master`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/prototype-viewer.test.ts test/contract/local-merge-main-branch.test.ts test/contract/workflow-stages.test.ts test/contract/github-account-unread.test.ts --repeats 9` exit 0 · mac - · 37cf8c49fac9bb6f743397a39a7954a0be3a7ec2
  - evidence: review pass · PR #3515 · - - · e55c00630a4127561ef50f76d2be5bc77abfdf69
- [ ] Прежние test-ы тронутых модулей зелёные; страницы `docs/features/` (`results.md`, `flight-recorder.md`) говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 52 test files of the touched modules (results, flight recorder, ticket path, workflow profile and stages) exit 0 · mac - · 37cf8c49fac9bb6f743397a39a7954a0be3a7ec2
  - evidence: review pass · PR #3515 · - - · e55c00630a4127561ef50f76d2be5bc77abfdf69
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3515 · - - · e55c00630a4127561ef50f76d2be5bc77abfdf69

## Итог

Все три пункта подтвердились: на коде `0a2353772` новые test-ы красные, с исправлением зелёные.

1. **Старая копия после перезагрузки** (`src/main/results/prototype-viewer.ts`). Когда в окне появился новый документ, main забывает viewer-ы прежней страницы и удаляет их копии, как при закрытии окна. Esc закрывает тот viewer, который открыт сейчас, и у prototype этой Machine тоже. Перезагрузка, которая не состоялась, viewer не трогает. Сверх ticket-а: prototype, который ещё читался или скачивался, когда окно загрузилось заново, не открывается и копии не оставляет. Иначе он остался бы открытым без страницы, которая его закроет.
2. **Два viewer-а одного prototype.** Адрес у них общий, отдаётся копия, которая пришла последней. Закрыли новый viewer: первому снова отдаётся его копия. Закрыли первый: новый не меняется. Esc у каждого свой.
3. **Merge не в `main`.** `readPipelineProfile` читает `worktree.base`, `RunProfile` несёт имя ветки (`mainBranchName`), `readLocalVerdicts` получает его из Run history. То же упущение было в пути Ticket-а (`src/main/flight-recorder/ticket-path-reader.ts`), исправлено здесь же.

Какой адрес может подключиться и какой файл отдаётся, решают прежние проверки. После перезагрузки по старому адресу не отдаётся ничего, пока prototype не откроют снова.

### Другие места, где стоит `main`

- `src/shared/flight-recorder/from-github.ts`: `main` только в подписи CI, если GitHub не назвал base. Не менял.
- `src/main/work-track/ticket-status.ts` читает историю строки Status из `origin/main`, а без неё из `HEAD`, и ещё из всех remote-веток. Поэтому `origin/master` читается. Пропуск возможен в репозитории без remote, где папка Project-а стоит не на `master`. Файл вне списка ticket-а, не менял.

### Что осталось

- `src/main/epic/pdf-viewer.ts` тоже забывает PDF только по `destroyed`: после перезагрузки окна байты остаются в памяти до закрытия окна. Старой версии человек не увидит, адрес у каждого открытия свой. Не менял.
- В настоящем Electron не смотрели: окно и страница viewer в test-ах поддельные, git настоящий.

## Где в коде

- `src/main/results/prototype-viewer.ts`, `src/main/flight-recorder/service.ts`, `src/main/flight-recorder/local-verdicts.ts`, `src/main/ipc/runs.ts`
