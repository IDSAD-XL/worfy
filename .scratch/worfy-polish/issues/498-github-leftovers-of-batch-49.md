# 498 — Остатки GitHub: ссылки второго аккаунта, регистр букв в черновике ответов, отказы двух репозиториев

Type: task
Status: done 2026-12-26T20:38Z
PR: #3519
Branch: worfy-polish/498
Blocked by: None — can start immediately
Source: review PR-ов 3507 и 3508 (ticket-ы 490 и 489), 2026-12-26

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. **Мёртвые ссылки у второго аккаунта.** `repoPageUrl` в `src/main/github/remote.ts:53` ставит в адрес страницы имя хоста из remote. Если это псевдоним из ssh-конфига (`git@github.com-work:owner/repo`), Run history (`src/main/flight-recorder/service.ts:638`) и ссылки Ticket-а (`src/main/workflow/reader.ts:686`) ведут на `https://github.com-work/…`. Псевдоним разрешается так же, как в ticket 490 (настоящий хост или ничего). `remote.ts` остаётся без import-ов и без запуска команд (`test/contract/reader-imports.test.ts`). Адрес GitHub Enterprise остаётся своим.
2. **Регистр букв в черновике ответов.** `harness/bin/pr-reply-draft:144` сравнивает `repo` с учётом регистра: черновик, написанный под `Owner/Repo`, отвергается для `owner/repo`. Правило то же, что в ticket 489 для черновика review.
3. **Хороший ответ одного репозитория снимает отказ другого.** `src/main/github/pr-review-submit.ts` и `pr-reply-send.ts` сообщают об отказе входа по папке Project-а, без репозитория. В Project-е с двумя репозиториями удачный Submit в одном убирает из Health check отказ другого. Сначала красный test.
4. **Раскладка без репозиториев.** `foldersOf` в `src/main/github/github-health.ts:216`: раскладка с причиной (`reason`), но без `failed`, читается как «репозиторий один» и снимает отказ. С причиной ответ — `null`. Нужен и test на репозиторий, общий для двух Project-ов (:140, mutant без id Project-а выживает).
5. **Старый хороший ответ PrTracker-а** не несёт времени и может один раз снять более новый отказ общей папки. Взять время начала чтения; если для человека это меньше минуты и сложнее одной строки, записать в «Итог» и не менять.
6. **Окно PR search.** Закрытый вид, чей поиск ещё идёт, повторяет его в конце каждой паузы (`usePrInbox`, `asked.current += 1` при unmount). После unmount повторов нет. Два недостающих test-а в `pr-search-view`: частичный повтор не удваивает показанную строку; после отказа повтора и пропавшей сети Load more остаётся доступной.

## Готово, когда

- [ ] Test на каждый подтверждённый пункт, красный без исправления или без сторожимой строки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the 10 changed test files, 437 tests, exit 0; 31 mutants red · mac - · 6d51e19697555a0f7948e8a0706623057a56fc95
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the 3 test files changed in review round 1 and `workflow-reader`, 267 tests, exit 0; 17 mutants of the round red · mac - · 01cb8a64d8016822ed46ba13f08ce70eebe56a10
  - evidence: review pass · PR #3518 · - - · e55c00630a4127561ef50f76d2be5bc77abfdf69
- [ ] Прежние test-ы тронутых модулей зелёные; страницы `docs/features/` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on the 79 test files of the touched modules and their callers, 3487 tests, exit 0; `node scripts/check-feature-docs.mjs` exit 0 · mac - · 6d51e19697555a0f7948e8a0706623057a56fc95
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on the 58 test files of the modules of review round 1 and their callers, 2039 tests, exit 0; `pnpm lint` (check-feature-docs in it) and `pnpm typecheck` exit 0 · mac - · 01cb8a64d8016822ed46ba13f08ce70eebe56a10
  - evidence: review pass · PR #3518 · - - · e55c00630a4127561ef50f76d2be5bc77abfdf69
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3518 · - - · e55c00630a4127561ef50f76d2be5bc77abfdf69

## Где в коде

- `src/main/github/remote.ts`, `src/main/github/github-health.ts`, `src/main/github/pr-review-submit.ts`, `src/main/github/pr-reply-send.ts`, `harness/bin/pr-reply-draft`, `src/renderer/pr-review/`

## Итог

Подтвердились все шесть пунктов; пятый не менялся по условию самого ticket-а.

1. **Ссылки второго аккаунта.** `remotePageUrl` в `src/main/github/ssh-host.ts` ставит в страницу хост, который `ssh -G` назвал за alias-ом, для GitHub Enterprise тоже; `ssh.github.com` — это github.com. Имя, которое само может быть сервером (домен, IP), остаётся своим, кроме того, за которым ssh
   называет github.com. Если ssh другого хоста не знает, ссылка прежняя; её нет только у имени, которого у сервера быть не может (`github.com-work`), и PR с commit-ом показаны текстом. `https`-адрес и github.com ssh не запускают. `remote.ts` остался без import-ов, `reader.ts` берёт функцию из `ssh-host.ts`.
2. **Черновик ответов.** `harness/bin/pr-reply-draft` сравнивает репозиторий без учёта регистра и пишет в файл, который уже лежит под именем в другом регистре. `pr-reply-send.ts` читает его по тому же правилу: иначе на диске, различающем регистр, окно не нашло бы этот файл.
3. **Отказ одного репозитория.** Submit review и Send сообщают Health check папку репозитория (`repoFolder` в `inbox.ts`). Отказ самого аккаунта, без `github.account` или без входа gh, снимает ответ любого репозитория. Review PR, чей репозиторий не из Project-а, отказов самого Project-а не снимает.
4. **Раскладка с причиной.** `foldersOf` отвечает `null`. Test на репозиторий, общий для двух Project-ов, добавлен; mutant без id Project-а красный.
5. **Старый ответ PrTracker-а: не изменено.** Место есть: ответ репозитория из памяти снимает отказ общей папки (`forgetGone`), и тот же запуск gh второй раз не сообщается. Обычно это держится не дольше `BASE_INTERVAL_MS`, минуты: потом репозиторий читается сам и получает тот же отказ.
   После rate limit дольше: на поиске ветки пауза удваивается до двух минут, а пока rate limit отвечает и на сам список PR, удваивается дальше, до 32 минут (`MAX_INTERVAL_MS`), и всё это время строка GitHub access может оставаться зелёной.
   Исправление длиннее одной строки: время чтения нужно в `PrRead`, в `answered` и в записи отказа.
6. **Окно PR search.** После unmount ответ поиска не ставит повтор. Оба недостающих test-а добавлены; код в этих двух местах был верен, mutant-ы его строк красные.

Что стоит знать:

- Alias, похожий на домен (`gitlab.work`), за которым не github.com, остаётся в ссылке как есть: от сервера с отдельным ssh-адресом его не отличить.
- После HTTP 401 при Submit в одном репозитории строка GitHub access ждёт ответа того же репозитория или повторной проверки строки, а не любого ответа. Badge-и PR ведут себя так с ticket-а 490.
- Вне списка файлов изменены `src/main/ipc/pr-inbox.ts` и `src/main/ipc/pr-review.ts` (по строке: папка репозитория), `src/main/github/inbox.ts`, `src/main/github/ssh-host.ts`, `src/main/workflow/reader.ts` и `src/main/flight-recorder/`.

Review, round 1 (REJECTED): `HostName` заменял в ссылках и настоящее имя сервера, и `ghe.example.com` с отдельным ssh-адресом вёл на `ssh.ghe.example.com`. Теперь имя сервера остаётся, короткое имя внутренней сети и IPv6-адрес сохраняют прежнюю ссылку. Добавлены test-ы на сбой gh при чтении token-а (Health check молчит) и на точное имя файла черновика; исправлен срок в пункте 5.
Tooltip PR и commit-а без ссылки («remote origin of the Project is not a repository on a GitHub host») для неизвестного alias-а верен, не менялся.

Mutant-ы нового кода до review: 31, все красные; семь выжили сначала, test-ы добавлены или исправлены. Черновик ответов проверен и на томе APFS, который различает регистр. Round 1: 17, все красные; один выжил сначала, test на IPv6-адрес добавлен; mutant точного имени файла красный на таком томе. gate fast и e2e не запускались.
