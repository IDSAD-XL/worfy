# 345 — Browser: кадр для второго экрана, неудачный browser_open, правдивые ответы tools

Type: task
Status: done 2026-12-23T22:33Z
PR: #3340
Branch: worfy-polish/345
Blocked by: None — can start immediately
Source: чтение `src/main/browser/` на main `2fa900806`, 2026-12-23; четыре дефекта, каждый с красным test-ом

Кто: агент. Глубина review — `medium`.

## Что происходит

1. **Второй экран пуст.** Страницу рисует одно окно, её кадры уже смотрит второй экран. Подключается третий, страница неподвижна: у него
   пустая рамка, клики и прокрутка из неё не отправляются. Screencast уже идёт, `syncNow` выходит (`src/main/browser/screencast.ts:138`),
   последний кадр нигде не хранится, а Chromium шлёт новый только при изменении страницы. По коду то же бывает у одной Linked machine в
   Focus mode: копия в tile подписывается с тем же screen id.
2. **`browser_open` на адрес, который не отвечает, оставляет на Canvas пустой Browser** и не называет его id
   (`src/main/mcp/browser-server.ts:374`, Node создан на `:422`). Session повторяет вызов, появляется ещё один; три таких Browser-а занимают
   все места Live, и четвёртый вызов получает `All Live Browsers are busy`.
3. **Ложная причина у медленной страницы.** Страница грузится дольше 15 s, Session слышит `no window of worfy on this Machine shows this
   Project's canvas`, хотя Project открыт (`src/main/mcp/browser-server.ts:344`).
4. **`browser_read` обрезает длинную страницу молча.** Пометка «the rest is not shown» дописывается после предела
   (`src/main/browser/cdp.ts:820`), а `:622` режет текст ровно по пределу: пометка всегда отрезана.

## Что делаем

- Screencast хранит последний кадр своей страницы и отдаёт его клиенту, который начал смотреть, пока новый не пришёл. Кадр прежней страницы
  (другой адрес, пересозданная страница) новому зрителю не показывается; при остановке screencast-а кадр забывается. Продление того же watch
  кадр не повторяет, если экран его уже получил.
- Неудачный `browser_open`: если страница так и осталась на `about:blank`, Browser уходит с Canvas и освобождает место Live, а ответ говорит,
  что Browser не открыт. Если страница ушла дальше `about:blank`, Browser остаётся, ответ называет его id и предлагает `browser_navigate`.
  Если адрес к пределу ожидания ещё не ответил и страница грузится, Browser тоже остаётся, а ответ называет его id и предлагает посмотреть
  позже через `browser_read` или `browser_screenshot` (решение Orchestrator-а после review, 2026-12-24).
- Когда Project показан в окне, а страница не загрузилась за время ожидания, ответ говорит это и предлагает повторить позже.
- Обрезанный `browser_read` кончается пометкой, весь ответ не длиннее предела.

## Готово, когда

- [x] Test: второй зритель неподвижной страницы получает кадр сразу; кадр прежней страницы не получает никто.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/browser-frames.test.ts test/unit/browser-frames-watch.test.tsx` exit 0 · mac - · 6a5628313d26a58297d45503a43d88dbfc3a73bf
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/browser-frames.test.ts test/unit/browser-frames-watch.test.tsx test/unit/browser-sleep.test.ts` exit 0 · mac - · 38177739cc77abcdb861f9ca2adab3639e90ce1a
- [x] Test: три `browser_open` на неотвечающий адрес не оставляют Browser-ов и мест Live не занимают; ошибка после ухода с `about:blank` называет id.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/browser-tools.test.ts` exit 0 · mac - · 6a5628313d26a58297d45503a43d88dbfc3a73bf
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/browser-tools.test.ts test/unit/browser-sleep.test.ts` exit 0 · mac - · 38177739cc77abcdb861f9ca2adab3639e90ce1a
- [x] Test: Project открыт, страница медленная: ответ не говорит об окне; Project не показан: прежний ответ.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/browser-tools.test.ts` exit 0 · mac - · 6a5628313d26a58297d45503a43d88dbfc3a73bf
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/browser-tools.test.ts test/unit/browser-sleep.test.ts` exit 0 · mac - · 38177739cc77abcdb861f9ca2adab3639e90ce1a
- [x] Test: длинная страница кончается пометкой, ответ не длиннее предела; короткая не меняется.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/browser-tools.test.ts` exit 0 · mac - · 6a5628313d26a58297d45503a43d88dbfc3a73bf
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/browser-tools.test.ts test/unit/browser-sleep.test.ts` exit 0 · mac - · 38177739cc77abcdb861f9ca2adab3639e90ce1a
- [x] Документы, где это описано (`docs/features/`), обновлены. Mutant-ы красные.
  - evidence: commit pass · worfy-polish/345: the feature page, the result of the ticket and the Codex test of browser_open · - - · 6a5628313d26a58297d45503a43d88dbfc3a73bf
  - evidence: commit pass · worfy-polish/345: a failed browser_open answers by how far it got; review round 1 · - - · 38177739cc77abcdb861f9ca2adab3639e90ce1a
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3339 · - - · 482ed5a4cce5b80d8a71fb8c8abfd34183a71c58

## Где в коде

- `src/main/browser/screencast.ts`, `src/main/browser/cdp.ts`, `src/main/browser/live.ts`
- `src/main/mcp/browser-server.ts`
- `src/renderer/browser/frames.ts`: копия в tile Focus mode смотрит кадры под своим id (добавлено при работе, согласовано с Orchestrator-ом)

## Итог

Четыре дефекта исправлены, пятый случай (Focus mode) подтвердился по коду и тоже исправлен.

**Решения.**

- **Последний кадр** хранит screencast. Экран, который начал смотреть, получает его один раз; продление того же watch кадр не повторяет.
  Кадр годен, пока страница показывает тот же документ: main считает переходы главного frame (`Page.frameNavigated`), а не сравнивает
  адреса. Адрес внутри документа (`#часть`, `history.replaceState`) меняется и у неподвижной страницы, и сравнение оставило бы второй
  экран пустым.
- **Focus mode**: кадр на Canvas и его копия в tile подписывались одним id. Tile оставался пустым, а выход из Focus mode снимал watch и у
  Canvas, до 20 s. Теперь у каждой копии свой id, постоянный на всё время, пока она нарисована. Одному клиенту кадр уходит один раз.
- **Неудачный `browser_open`**: одного сравнения с `about:blank` мало. Когда адрес не отвечает, Chromium показывает страницу ошибки, и
  адресом страницы считается неответивший адрес. Поэтому страница считается загруженной, только если документ сайта ответил или окно
  записало адрес в Node. Попытка, которая кончилась ошибкой без такой страницы, убирает Browser с Canvas, и место Live свободно сразу.
- **Страница ещё грузится** (20 s без ответа и без ошибки): Browser остаётся и держит место Live. Три медленных адреса занимают три места,
  так и решено.
- **Sign-in истёк, Autopilot**: Session получает прежний отказ без добавок, Browser остаётся (ADR-0078, пункт 10).
- **Сверх ticket-а**: новый Browser, который человек успел забрать себе, запереть или отметить Keep, с Canvas не уходит. Если человек его
  забрал, ответ велит ждать возврата, а не звать `browser_navigate`.
- **`browser_read`**: пометка входит в предел 60 000 знаков, обрез не делит суррогатную пару.
- **Граница**: кадр прежней страницы, который пришёл уже после перехода, считается кадром новой, пока не придёт следующий. Так и описано
  в коде и на странице.

**Не проверено.** Поведение настоящего Chromium (адрес на странице ошибки, кадр сразу после перехода): test-ы идут на поддельной
странице, Electron не запускался. Windows здесь не проверялась. Русский перевод страницы `browser.md` не менялся.

Проверка: новые test-ы были красными до правки, после неё зелёные, `--repeats 9` exit 0; 22 mutant-а первого круга и 18 второго, все красные. gate fast не
запускался: полный run делает CI.

`test/contract/codex-session-mcp.test.ts` рассчитывал на Browser, оставшийся после неудачного вызова; теперь он смотрит на саму операцию
`create`. Три старых test-а `browser-frames.test.ts` с `--repeats 9` красные и на main `2fa900806`: они хранят состояние между повторами.
