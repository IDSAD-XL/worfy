# 07: Картинки Card-ов — по итогу spike

Type: task
Status: claimed 2026-12-05T21:54Z
Branch: worfy-results/07
Blocked by: 02, 05
Source: [spec.md](../spec.md), «Ticket-ы», 07 и строка под списком («Если spike не удался…»); «Решение», 3;
«Решено советником» («Картинка Card-а и прототипа»); «Решения по реализации» («Модули» → снимки, ответы странице;
«Права»; «Где живёт состояние»; «Скорость»); «Решения по test-ам», Seam 4; решения владельца Q28, Q57, Q58; истории 9–14;
«Волны», Wave 4

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Способ снимка и права страницы выбирает ADR spike-а (Ticket 02), его принимает владелец.
- Если spike не подтвердил ни одного способа, этот Ticket снимает Card, видимую на Canvas или закреплённую в панели;
  тогда его `Blocked by: 02, 05, 09`, а Ticket 08 отпадает. Orchestrator правит `Blocked by:` по итогу Ticket-а 02.
- Картинки отдаёт существующий протокол картинок (`src/main/images/protocol.ts`).

## Что строить

1. Пока плитка Card-а видна и окно на экране, worfy открывает страницу Card-а отдельно от Canvas выбранным способом, в
   размере Node-а, ждёт загрузки и 1,5 с тишины (не дольше 6 с), снимает и убирает страницу. По одной за раз.
2. Права меньше, чем на Canvas (Q58), каким бы способом ни снимали:
   - сети нет, в том числе после перехода внутри самой Card;
   - `data.get` и `workflow.get` отвечают; `data.set` отвечает успехом и ничего не пишет; `ask` отвечает «отменено» без
     диалога;
   - localStorage и IndexedDB свои и живут до конца снимка; Card на Canvas их не видит;
   - фокус и мышь страница не получает; окон, диалогов и загрузок нет.
3. Меню, toast и tooltip над плиткой на картинку не попадают.
4. Переснять: изменились файлы Card-а или её данные, тема worfy. Две неудачи подряд — рисованная плитка до следующего
   изменения файлов.
5. Картинки лежат в папке данных Project-а, уходят вместе с Card-ой и с Project-ом; в репозиторий не попадают. Только
   на своей Machine.

## Где в коде

- `src/main/results/` — снимки (новый файл; имя — предложение)
- `src/main/cards/protocol.ts`, `src/main/cards/data.ts`, `src/main/cards/ask.ts`, `src/main/ipc/card-api.ts`,
  `src/shared/cards/bridge.ts`
- `src/main/browser/cdp.ts`, `src/main/window.ts`, `src/main/browser/attach-policy.ts` — если выбран `<webview>`
- `src/main/images/protocol.ts`, `src/main/images/stores.ts`
- `src/renderer/project-panel/` (новая папка Ticket-а 03 Epic-а `worfy-project-panel`) — плитка Card-а
- `test/e2e/results-card-picture.spec.ts` (новый), `test/e2e/axe.ts`, `test/e2e/snapshots.ts`
- `scripts/e2e-specs.table.json` — строка нового spec-а и путей снимка
- `docs/adr/0012-*.md`, `docs/adr/0078-*.md` — датированные поправки, которые перечисляет ADR-0121 («Поправки других
  ADR»), после его принятия

## Готово, когда

- [ ] e2e снимка: Card, которая пробует сеть (и после перехода внутри себя), `data.set`, `ask`, localStorage,
      IndexedDB, диалоги и бесконечный цикл — на картинке нет следов сети и записи, Card на Canvas не видит хранилища
      снимка, диалогов нет, зависшая убрана за 6 с.
- [ ] e2e: Card зовёт `focus()` каждые 100 мс (и после щелчка в ней на Canvas), пока в поле разговора набирается текст —
      ни один знак не потерян.
- [ ] e2e: toast над плиткой на картинку не попадает; снимки двух тем; axe без нарушений.
- [ ] Test: изменение файлов или данных Card-а и смена темы переснимают; две неудачи — рисованная плитка.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/card-pictures.test.ts test/contract/results-list.test.ts test/unit/card-snapshot.test.tsx test/unit/results.test.ts` exit 0 · mac - · 2ef38a3653951347a212f1324861bcced2b4ba06
- [ ] Картинки лежат в папке данных Project-а; в репозиторий ничего не записано (test).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/card-pictures.test.ts test/contract/results-list.test.ts test/unit/card-snapshot.test.tsx test/unit/results.test.ts` exit 0 · mac - · 2ef38a3653951347a212f1324861bcced2b4ba06
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Итог

Картинка Card-а на плитке Results — способом (г) ADR-0121: временный `<webview>` на partition снимка в памяти, свой
обработчик `worfy-card` этого session-а, CSP снимка, снимок собственной поверхности гостя.

- **Движок снимков** — `src/main/results/card-pictures.ts` (`CardPictures`): по одной странице за раз; ждёт
  `did-stop-loading` и 1,5 с тишины (`did-start-loading` сбрасывает ожидание), за 500 мс до предела 6 с снимает
  принудительно, снимок обязан кончиться к 6 с; пустая картинка — неудача; страницу, которая не ушла через 1 с после
  конца снимка, main убивает (`forcefullyCrashRenderer`). Стены session-а снимка: разрешения — нет, `webRequest`
  пропускает только `worfy-card:`, `data:`, `about:`, загрузки отменены, новые окна — нет, переходы — только внутри той
  же Card, звук выключен.
- **Страница снимка** — `src/main/cards/protocol.ts` (`createSnapshotCardHandler`, `SNAPSHOT_CARD_CSP`,
  `snapshotCardRuntime`): файлы Card-а с CSP без сети и sandbox без загрузок, окон и диалогов; Card API вложен в
  страницу: `data.get` и `workflow.get` отвечают, `data.set` — успех без записи, `ask` — `{sent: false, canceled: true}`.
- **Пускать `<webview>`** — `src/main/browser/attach-policy.ts` (`snapshotAttachRefusal`) и `src/main/window.ts`:
  только partition `worfy-card-snapshot` и только адрес снимка, которого main ждёт сейчас; `disableDialogs`.
- **Окно** — `CardSnapshot.tsx` и `card-snapshots.ts` в `src/renderer/project-panel/`: плитка на экране и окно
  показано → плитка хочет картинку; очередь — одна за раз на окно; страница поверх рисованной плитки, держатель
  `inert` и `aria-hidden`, `<webview>` вне порядка Tab и без мыши.
- **Где лежат** — `<папка данных Project-а>/card-pictures/<cardId>.<stamp>.<light|dark>.png`, store
  `card-pictures-<метка Project-а>` в `src/main/images/stores.ts`, отдаёт `src/main/images/protocol.ts` только окну
  своей Machine.
- **Документы** — поправки ADR-0012 и ADR-0078 от 2026-12-06 (по списку ADR-0121); строка e2e-таблицы
  `scripts/e2e-specs.table.json` и `results-card-picture.spec.ts` в правиле Browser node; абзац о картинках Card-а и
  строка таблицы файлов в `docs/features/sessions.md` (русский перевод — по ADR-0088, не правился).
- **Tests** — `test/contract/card-pictures.test.ts` (21), `test/contract/card-snapshot-protocol.test.ts` (9),
  `test/contract/web-policy.test.ts` (+3), `test/contract/results-list.test.ts` (+3), `test/unit/card-snapshot.test.tsx`
  (11), `test/unit/webview-attach-policy.test.ts` (+describe), `test/unit/results.test.ts` (+1); e2e
  `test/e2e/results-card-picture.spec.ts` — только в CI, локально не запускался. Код main написан раньше своих
  test-ов; сначала красными были: `card-pictures` (fixture без файла данных, session одного test-а чистился другим),
  `card-snapshot.test.tsx` (запрос `img` и настоящая ошибка — очередь снова брала только что снятый ключ).
- **Mutant-ы** (8), все красные: `webRequest` пропускает https; CSP снимка `connect-src https:`; `ask` отвечает
  «отправлено»; `<webview>` пускают без сверки адреса; `disableDialogs = false`; хранилище не стирается после снимка;
  `<webview>` в порядке Tab; три неудачи вместо двух.

Выборы, где Ticket молчит:

- Один partition `worfy-card-snapshot` на все снимки, а не свой на каждый: объект session живёт до выхода из app;
  хранилище стирается до и после каждого снимка.
- Версия картинки (`stamp`) — 8 hex sha256 времени изменения файлов Card-а и 8 hex — её данных. Неудачи считаются в
  памяти по части файлов: изменение одних данных их не сбрасывает, перезапуск worfy сбрасывает (ещё две попытки).
- Не неудача: страница ушла (плитка ушла с экрана) или страница не пришла за предел.
- Тема: окно сообщает свою (`prefers-color-scheme`), main сверяет с `nativeTheme.shouldUseDarkColors` и при расхождении
  отвечает `skip`; у каждой темы своя картинка, старые картинки той же Card и темы удаляются.
- «Окно на экране»: main — `isVisible() && !isMinimized()`; окно — IntersectionObserver и `document.visibilityState`.
- Размер страницы — размер Node Card-а из Layout, без Node — 360×280 (`CARD_SIZE`).
- `workflow.get` страницы снимка — снимок workflow без данных проверок; workflow ещё не прочитан — снимок-ошибка.
- Строки In work по-прежнему показывают только картинки Evidence, не картинки Card-ов.
- Картинки Card-ов, которых больше нет в списке, удаляются при следующей сборке списка.
- e2e: окно открывается на разговоре Orchestrator-а (`WORFY_OPEN_ON: 'orchestrator'`); диалоги через CDP считаются и
  пишутся в лог, но не проверяются (страницы `<webview>` в контексте Playwright могут не появиться); у зависшей Card
  проверяется только уход страницы за предел — две неудачи и рисованная плитка проверяет contract test.
- Вне списка файлов Ticket-а пришлось менять общий контракт и IPC: `src/shared/images.ts`, `src/shared/results/result.ts`,
  `src/shared/results/rules.ts`, `src/shared/ipc/results.ts`, `src/main/ipc/results.ts`; и stub `matchMedia` в
  `test/unit/project-panel-results.test.tsx` (плитка теперь слушает смену темы).
