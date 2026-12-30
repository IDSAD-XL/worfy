# 599: Assistant на двух компьютерах и черновики: остатки review

Type: task
Status: done 2026-12-30T12:19Z
PR: #3674
Blocked by: None — can start immediately
Source: замечания review Ticket-ов worfy-assistant-home 06 и 07, worfy-polish 592, 593 и 595 (batch 66 и 67)

Кто: агент. Глубина review — `high` (Masking, сообщения между двумя Machine). Номера строк — по head-ам review, места искать по словам.

## Что случилось

1. `src/main/assistant/home/tell.ts:25`: обрыв связи на секунду считается «не отвечает», и уведомление показывают обе Machine. Ждать связь в пределах тех же 3 секунд.
2. `notices.ts:64`: worfy закрыли в эти 3 секунды — второй Machine сказано, что показано, а человек ничего не увидел.
3. `src/shared/masking/masking.ts:768`: нет test-а на `...this.table.alsoAs(own)`.
4. `src/shared/masking/placeholders.ts:272` (join): значение есть у обеих Session, в одной скрыто рукой, в другой — своё слово, почта или телефон; после выключения Masking оно может уйти в другом написании («NIGHTJAR»).
   Общее значение типов WORD, EMAIL, PHONE искать по правилам его типа.
5. `src/main/agent/client-events.ts:260`: placeholder, который в тексте ничего не значил, может получить имя значения другой Session: `noteForeign` для текстов ответа — до соединения.
6. `src/main/ipc/assistant-home-acts.ts:175`: чтение, ответа на которое уже никто не ждёт (старше 30 секунд, отправителя нет), всё равно выполняется — пропускать, когда подошла его очередь.
7. `src/main/flight-recorder/linked.ts`: значения двух Session могут получить одно имя.
8. `src/renderer/session/drafts.ts`, `find` и `withFiles`: пути сравниваются через `includes`: снятый файл или путь, который начинает другой, даёт текст дважды. Там же `:689` и путь, который меняет Masking.
9. `src/shared/workflow/rows.ts:54`: `PR: #N` без имени в Ticket-е двух repositories; имя `Repo:`, которое не с GitHub; token, который не может спросить `/user`, — в Insights нет слитых строк.

## Что делаем

По каждому пункту: сначала красный test. Красным не стал — пункт неверен, в «Итог» — почему. Пункты 1 и 2 проверить вместе: ни одного случая, когда уведомления нет ни на одной Machine.

## Готово, когда

- [ ] На каждый верный пункт — test, красный без правки, и mutant в «Итог».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-tell.test.ts test/contract/linked-answers.test.ts test/unit/message-drafts.test.tsx test/contract/pr-inbox.test.ts -t "ticket 599" --repeats 9` exit 0 · mac - · 77e68022f51414b241b5292b16c50dd29d302176
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-tell.test.ts test/contract/linked-answers.test.ts test/contract/pr-inbox.test.ts test/contract/pr-search.test.ts test/contract/card-bridge.test.ts test/unit/message-drafts.test.tsx test/unit/checks-badges.test.tsx test/unit/canvas-actions.test.tsx test/unit/card-bridge-overlay.test.tsx -t "ticket 599" --repeats 9` exit 0 · mac - · 929792632a615466f06f08765bec0eb525741f75
  - evidence: review pass · PR #3672 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] Старая сборка worfy на второй Machine работает как прежде: новых обязательных полей в сообщениях Link нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-tell.test.ts test/unit/pr-inbox-view.test.tsx test/contract/link-short-drop.test.ts` exit 0 · mac - · 77e68022f51414b241b5292b16c50dd29d302176
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-tell.test.ts test/unit/pr-inbox-view.test.tsx test/contract/link-short-drop.test.ts test/contract/masking-unreadable.test.ts test/contract/app-user-model-id.test.ts test/contract/main-ipc-wiring.test.ts test/contract/assistant-home-*.test.ts` exit 0 · mac - · 929792632a615466f06f08765bec0eb525741f75
  - evidence: review pass · PR #3672 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] `test/contract/masking-unreadable.test.ts`, все test-ы Masking, `assistant-home-*`, `app-user-model-id`, `main-ipc-wiring` — exit 0.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-unreadable.test.ts test/contract/app-user-model-id.test.ts test/contract/main-ipc-wiring.test.ts test/contract/assistant-home-*.test.ts` exit 0 · mac - · 77e68022f51414b241b5292b16c50dd29d302176
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-tell.test.ts test/unit/pr-inbox-view.test.tsx test/contract/link-short-drop.test.ts test/contract/masking-unreadable.test.ts test/contract/app-user-model-id.test.ts test/contract/main-ipc-wiring.test.ts test/contract/assistant-home-*.test.ts` exit 0 · mac - · 929792632a615466f06f08765bec0eb525741f75
  - evidence: review pass · PR #3672 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] `ci-ok` зелёный на head PR.
  - evidence: review pass · PR #3672 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b

## Итог

**Что теперь видит человек**

- Связь двух компьютеров оборвалась на секунду, когда пришёл срочный пункт, — уведомление показывает один компьютер, а не оба: worfy ждёт связь в пределах тех же 3 секунд.
- Уведомление больше не пропадает: worfy закрыли, пока он спрашивал другой компьютер, — о пункте сообщается после следующего запуска. Ответ другого компьютера потерян — worfy спрашивает ещё раз;
  не ответил и тогда — показывает сам. Раньше в обоих случаях уведомления могло не быть нигде.
- В открытом run-е на Linked machine один placeholder — одно значение, и оно не меняет имя, пока run открыт. Раньше значения двух Session могли стоять под одним именем.
- На Linked machine сообщение с файлом, часть пути которого скрывает Masking, после Close не встаёт в поле второй раз со строкой «Attached files».
- PR находит свой Ticket и тогда, когда Profile называет репозиторий не так, как GitHub. Голый `PR: #N` в Ticket-е с двумя `Repo:` больше не привязывает чужой PR с тем же номером.
- Insights считает влитые строки и у аккаунта, который не может спросить GitHub, кто он (token GitHub App): не считаются только PR из fork-ов, и log говорит почему.

**Уже было исправлено или неверно** (кода не менял)

- Пункт 4: исправлено Ticket-ом worfy-assistant-home/07 (batch 67). Доказательство: без общего поиска значений краснеет test «a WORD one Session has, hidden by hand in the other…»
  (`assistant-home-read.test.ts`); случайное сравнение 40 000 пар таблиц с выдуманными словами, почтой и телефонами: ничего из скрытого в одной Session не видно (временный test, удалён).
- Пункт 5: исправлено там же. Без `noteForeign` перед соединением краснеет «a placeholder that means nothing in a text is the name of no value of the other Session».
- Пункт 6: исправлено там же (`givenUp || event.sender.isDestroyed()`). Без любой из двух половин краснеет «one whose answer nobody waits for any more is not read at its turn…».
  Записи (`act`, `serve`) в эту очередь не входят, поэтому пропустить их она не может.
- Пункт 8, снятый файл, путь, который начинает другой, и `:689`: исправлено Ticket-ом 595. Mutant-ы этих правил красные (ниже). Здесь исправлен только путь, который меняет Masking.

**Решено по ходу**

- Пункты 1 и 2 вместе отменяют решение Ticket-а worfy-assistant-home/07 «никогда дважды»: теперь лучше два раза, чем ни одного. Дважды уведомление возможно, только когда ответ потерян и связь не вернулась
  за 3 секунды или worfy на другом компьютере за это время перезапустили.
- `told` пишется, когда известно, что стало с уведомлением, а не до вопроса. Отложенный за это время пункт считается новым, когда снова начнёт ждать.
- Новых полей в `assistantHome.tell` нет. Старая сборка на второй Machine отвечает на повторный вопрос сама: она помнит показанное с Ticket-а 07.
- Пункт 7: у run-а с одной Session имена те же, что в её чате. Переименовывается только значение, чьё имя в этом run-е уже занято. Session, чью таблицу нельзя прочесть, закрывает свои
  тексты и те, о которых неизвестно, чьи они.
- Пункт 8: путь узнаётся по остатку, только если подходит ровно один файл и от имени файла что-то видно. Иначе текст стоит дважды: повтор лучше потери. Решения 592 и 595 о вставленных картинках не менялись.
- Пункт 9, голый `PR: #N` при двух `Repo:`: не называет ни одного PR; `ticket pr` такую строку и не пишет (`harness/bin/TICKETS.md`, «Header»). Свой PR такой Ticket получает по ветке.
- Пункт 9, имена: их знает только main, поэтому строка PR inbox и поиска несёт необязательное поле `inProject`. Старая сборка его не шлёт и не читает, и всё идёт по имени на GitHub, как раньше.
  Имя из Profile важнее имени на GitHub; имя, которое на GitHub есть у двух репозиториев Project-а, не называет ни одного. В Project-е одного репозитория строка `Repo:` ничего не решает.
- Пункт 9, `gh api user`: постоянным считается отказ «Resource not accessible by …» и отсутствие входа на github.com («To get started with GitHub CLI»: список PR gh только что прочёл, значит, вошли на другой сервер). Всё остальное, как раньше, задерживает счёт, чтобы PR из своего fork-а не был пропущен навсегда.
  Строка в log-е — без слов gh: строки log-а уходят в Report. На доске причина стоит словами gh, как и раньше.
- qmd: запрета на эти решения не нашлось (ADR-0129, `assistant.md`, `masking.md`, `sessions.md`, ticket-ы 311 и 377, worfy-assistant-home 03 и 07).

**Mutant-ы** (каждый правит одно условие, test-ы модуля краснеют)

- Пункты 1 и 2, `tell.ts` и `notices.ts` (12): не ждать связь; обрыв во время ping считать сном; ждать без срока; не спрашивать второй раз; потерянный ответ считать показанным; показывать сразу;
  записать пункт до вопроса; не записать показанное там, здесь и при выключенных уведомлениях; записать до ответа о переднем окне; забытый пункт считать сообщённым.
- Пункт 3, `masking.ts` (1): без `...this.table.alsoAs(own)`. До нового test-а этот mutant выживал.
- Пункты 4, 5, 6 (5): без общего поиска значений (два места), без `noteForeign`, без `givenUp`, без `isDestroyed`.
- Пункт 7, `placeholders.ts`, `client-events.ts`, `runs.ts` (13): своё имя не сохраняется; занятое имя выдаётся снова; placeholder без значения не учитывается (три места); старые имена остаются; счётчик не растёт; имена не
  меняются; таблица соединяется один раз; нечитаемая Session не закрывает общие тексты; найденное не сохраняется; у каждого вызова свои имена; имена остаются после закрытия.
- Пункт 8, `drafts.ts` (6 и 3 на правила 595): скрытый путь не узнаётся; сомнение считается совпадением; от имени ничего не осталось; один путь подходит к двум; закрытое сообщение; картинки не сравниваются; короткий путь
  первым; `settled` не ставится; запись о файлах не читается.
- Пункт 9 (27): голый номер при двух `Repo:`; `only` и `names` не читаются; полное имя ищется среди коротких; регистр; layout не прочитан; имя другого репозитория (из Profile и с GitHub); `ticketsAtRoot` (3); ошибка чтения имён;
  проводка PR inbox; поиск (2); `pullOfTicket` (2); карточка; «Open PR»; доска (2); отказ навсегда и временный (2); строка log-а каждый раз; rate limit; нет входа.
- Один mutant выжил, потому что условие было лишним: ждать соединения именно с этой Machine не нужно, `reaches` и так смотрит заново. Условие убрано.

**После review** (оба reviewer-а VERIFIED; десять мелких замечаний, сначала красный test)

- 1 и 2. Имя на GitHub не берётся, если так Profile называет другой репозиторий: на карточке, в «Open PR» и на доске, а в PR inbox — и когда у того репозитория нет `origin` на GitHub.
- 3. Card получает PR Ticket-а в Project-е одного репозитория так же, как badge.
- 4. Комментарий в `rows.ts` исправлен: такую строку не пишет `ticket pr`, а читают её по-разному. **Осталось:** `harness/bin/wave-brief:300` и `src/main/mcp/app-reads.ts:102` читают голый `PR: #N` при двух `Repo:` по-старому.
- 5. 401, 403 из-за SAML, из-за списка IP-адресов, голый 403 и 404 больше не считаются постоянным отказом. Проверка rate limit при этом стала лишней и убрана.
- 6. В комментарии `isMaskedPath` названо условие: файл с Linked machine лежит в папке с UUID. **Предел:** если Project скрывает Identifiers, скрыта и эта папка, и два файла с одним именем под одним текстом считаются одним.
- 7. Run, который не открылся, не оставляет после себя имён; у уже открытого имена остаются.
- 8. Двенадцать пунктов ждут связь с одним listener-ом, и после ожидания его нет.
- 9. На странице Flight Recorder и в `linked.ts` сказано: placeholder, который агент написал сам в тексте неизвестной Session, остаётся как есть.
- 10. Test-ы на четыре выживших mutant-а: `draft.taken`, `.catch` в `pr-search.ts`, `off('connected')`, `linkedRuns.delete(id)`.
- Mutant-ов в этом круге 25, все красные: пункт 1 — 5, 2 — 3, 3 — 4, 5 — 5, 7 — 2, 8 — 2, 10 — 4. Ещё три выжили на лишних условиях, и условия убраны.

**Известные пределы**

- worfy закрыли через мгновение после того, как другой компьютер показал уведомление, а запись ещё не сделана: после запуска home спросит снова, и другой компьютер ответит, что показал. Если он тоже перезапущен — уведомление
  будет вторым.
- Экран Insights не говорит, что PR из fork-ов не считаются: это `src/main/insights/`, другой Ticket Wave. Причина есть в log-е и на странице `gate-and-github.md`.
- Проводка `ticketsAtRoot` в `runs.ts`, `ticket-path.ts` и `work-track.ts` — одна строка в каждом; test есть у самой функции, не у этих строк.
- Ни на двух настоящих компьютерах, ни на настоящем GitHub не проверялось: только test-ы.
- Замечания review PR #3655, #3661, #3650 и #3659 не прочитаны: hook отказал чтению нескольких PR подряд. Взято из result-ов этих Ticket-ов в репозитории.

**Проверено**

- 365 файлов test-ов в десяти частях: все, что называют изменённые файлы, все test-ы Masking, `assistant-home-*`, `app-user-model-id`, `main-ipc-wiring` и test-ы, которые читают весь репозиторий. Каждая часть — exit 0, с `WORFY_TEST_TIMEOUT_SCALE=6`.
- Новые test-ы с `--repeats 9`, проверка типов, eslint изменённых файлов, `plugin-neutral.test.sh`, `check-feature-docs.mjs`, `story-check` — exit 0.
- После review: 142 файла test-ов в четырёх частях (все, что называют изменённые файлы, все test-ы Masking, `assistant-home-*`, `app-user-model-id`, `main-ipc-wiring`), изменённые test-ы с `--repeats 9`, проверка типов, eslint, `check-feature-docs.mjs` — exit 0.
- **Не проверено:** окно приложения, e2e, gate fast (весь набор test-ов на этом Mac агентам запрещён), Windows.
