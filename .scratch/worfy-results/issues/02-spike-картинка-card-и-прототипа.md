# 02: Spike — картинка Card-а и прототипа, два способа; первая проверка — фокус

Type: task
Status: claimed 2026-12-04T19:41Z
Branch: worfy-results/02
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», 02; «Решение», 3; «Решено советником» («Картинка Card-а и прототипа», таблица
двух способов, «Что уже известно (2026-12-03)»); «Решения по реализации» («Два ADR» — второй пишет spike); решения
владельца Q57, Q58; истории 10–14; «Риски» («Страница забирает фокус», «Spike не подтвердил ни одного из двух
способов»); «Волны», Wave 1

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Картинку страницы в worfy снимает только Browser, через CDP (`src/main/browser/cdp.ts:682-687`); так же снимает
  Browser, когда засыпает (`src/main/browser/sleep.ts`).
- `<webview>` сейчас пускают только на partition Browser profile-а (`src/main/window.ts`, `will-attach-webview`;
  `src/main/browser/attach-policy.ts`); схемы `worfy-card` там нет.
- В worfy Card под слоем Focus mode, которая звала `focus()` каждые 100 мс, забирала клавиатуру
  (`.scratch/worfy-browser/issues/17-в-focus-mode-browser-страница-не-видна.md`, PR #831). Защита Focus mode
  (`src/renderer/focus/cover.ts`) возвращает фокус уже после ухода, знаки между ними теряются.
- Замер в headless Chromium (spec, «Что уже известно») — не Electron и не схема `worfy-card`.
- Скрытого окна нет (Q57).

## Что строить

Spike — короткий эксперимент в коде; код spike-а выбрасывается, остаются ADR и замеры. Срок — три дня, в собранном
worfy.

1. **Первая проверка — фокус.** Card зовёт `focus()` каждые 100 мс; в неё раньше щёлкали на Canvas и не щёлкали;
   владелец печатает в поле разговора и не теряет ни знака. Пока эта проверка не прошла, код картинок Card-ов не
   пишется.
2. Два способа на одних и тех же 20 Card-ах и 5 прототипах этого Project-а:
   - (г) временный `<webview>` со своим хранилищем в памяти и снимком через CDP, как у Browser-а; spike либо меняет
     правило `will-attach-webview`, либо отказывается от способа;
   - (а) iframe в плитке: свой host страницы, свой CSP, снимок окна.
3. Критерии каждого способа (Q58 и spec, «Картинка Card-а и прототипа»):
   - картинка похожа на Card на Canvas;
   - сеть закрыта, в том числе после перехода внутри самой Card;
   - `data.get` и `workflow.get` отвечают; `data.set` отвечает успехом и ничего не пишет; `ask` отвечает «отменено» без
     диалога;
   - localStorage и IndexedDB свои и живут до конца снимка; Card на Canvas их не видит;
   - окон, диалогов и загрузок нет; фокус и мышь страница не получает;
   - меню, toast и tooltip над плиткой на картинку не попадают;
   - зависшая Card убирается за 6 с и не задерживает кадры окна;
   - macOS и Windows, масштаб окна 1 и 2, quiet mode e2e;
   - память и время одной и четырёх картинок записаны.
4. Итог — ADR с выбором способа и правами страницы, с Amendment-ом ADR-0012 и, если выбран `<webview>`, ADR-0078.
   Номер — свободный при заведении. ADR принимает владелец.
5. Если ни один способ не прошёл, ADR так и говорит: Ticket 07 снимает Card, видимую на Canvas или закреплённую в
   панели (тогда у него `Blocked by: 02, 05, 09`), Ticket 08 отпадает.

## Где в коде

- `src/main/browser/cdp.ts`, `src/main/browser/sleep.ts`, `src/main/browser/attach-policy.ts`, `src/main/window.ts`
- `src/main/cards/protocol.ts`, `src/main/schemes.ts`, `src/main/ipc/card-api.ts`, `src/shared/cards/bridge.ts`
- `src/renderer/canvas/nodes/CardNode.tsx`, `src/renderer/canvas/overlays/CardBridge.tsx`
- `src/renderer/focus/cover.ts`
- `docs/adr/` — новый ADR; `docs/adr/0012-card-origin-worfy-card-scheme.md`, `docs/adr/0078-browser-node.md`

## Готово, когда

- [ ] Проверка фокуса в собранном worfy: Card зовёт `focus()` каждые 100 мс, со щелчком в неё на Canvas и без; текст,
      набранный в поле разговора, дошёл целиком. Итог — в «Итог» и в ADR.
- [ ] Оба способа проверены на 20 Card-ах и 5 прототипах по каждому критерию «Что строить», 3; таблица итогов — в ADR.
- [ ] Замеры памяти и времени одной и четырёх картинок записаны в ADR.
- [ ] (вручную) Сделай: в собранном worfy на ПК пройди проверку фокуса и снимок обоими способами при масштабе окна 1 и
      2 → Должно быть: ни одного потерянного знака, картинки похожи на Card-ы.
  - needs: windows
- [ ] (вручную) Владелец принял ADR с выбором способа (или с отказом от обоих).
  - needs: mac
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm typecheck` exit 0, `pnpm lint` exit 0, `node scripts/vitest-electron.mjs test/unit/e2e-card-snapshot-spike.test.ts` exit 0; pnpm test and ci-ok not run here · mac - · 5c8fd6e78d408c84a210bbbe78950e8e6acf709d

## Итог

Первый круг spike-а: способ измерения и ADR, цифр ещё нет. Electron локально не запускался (на Mac шёл eval, brief
запрещает старт приложения): все замеры, которым нужно настоящее приложение, — в e2e spec, его гоняет CI этого PR на macOS и
Windows в quiet mode. Цифры из log-ов CI вносятся в ADR следующим кругом, когда Orchestrator пришлёт результаты.

- **e2e spec** — `test/e2e/card-snapshot-spike.spec.ts`: первая проверка (фокус: контроль без страницы, (г) и (а), без щелчка
  и после щелчка в Card на Canvas) и по два test-а на способ — 20 Card-ов по всем критериям; 5 прототипов, память и время
  одной и четырёх картинок, зависшая Card. Результаты — строки `[card-snapshot-spike] <json>` в log-е job-а и файлы в
  `test-results/e2e/snapshots/card-snapshot-spike/`. Критерии spec не проверяет `expect`-ом: непройденный критерий — это
  результат, а не красный test; красный — только сломанное измерение и потеря знаков в поле без всякой страницы снимка.
- **Чистая часть** — `test/e2e/card-snapshot-spike.ts` (fixtures, runtime страницы (г), CSP снимка, доля цвета, паузы
  кадров, потерянные знаки, вердикты и сводка критериев) и её unit test `test/unit/e2e-card-snapshot-spike.test.ts`. Лежит в
  `test/e2e`: `ci-workflow.test.ts` требует, чтобы всё, что импортируют e2e test-ы, было путём приложения; поэтому этот PR
  гоняет в CI все e2e spec-и (`scripts/ci-scope.mjs`).
- **ADR-0121** — `docs/adr/0121-card-and-prototype-picture.md`, статус «предложен»: как построен каждый способ, права
  страницы снимка, таблицы фокуса, критериев и памяти с пустыми ячейками «ждёт CI», предварительный выбор — (г) — и
  поправки ADR-0012 и ADR-0078, которые внесутся после принятия. Номер: последний в `docs/adr/` на `origin/main` — 0119,
  0120 берёт Ticket 01 (PR #2621), в остальных открытых PR файлов ADR нет.

Решено по ходу, где Ticket и spec молчат:

- 20 Card-ов и 5 прототипов — fixtures в пропорциях замера 2026-12-03, а не настоящие Card-ы Project-а: brief разрешает
  только fixtures. На настоящих смотрит владелец в ручном пункте.
- Код spike-а живёт только в test-ах: правило `will-attach-webview` для partition-ов `spike-snap-*` и обёртку обработчика
  `worfy-card://` spec ставит в main через `app.evaluate`, `src/` не меняется: в `main` не попадает код, который потом
  выбрасывать.
- «1,5 с тишины» spike заменяет на «страница сказала «готова», потом 1,5 с, не дольше 6 с»: у Card-ов с таймером тишины
  не бывает.
- Масштаб 2 в CI не проверяется: у runner-ов масштаб 1, а флаг масштаба запуска `launchApp` не принимает (правка helper-а
  запустила бы все e2e spec-и). Масштаб 2 — в ручном пункте на ПК.
- Поправки ADR-0012 и ADR-0078 не внесены в их файлы: выбор способа не сделан, текст поправок — в ADR-0121.
- После принятия ADR spec и helper удаляются (Ticket: код spike-а выбрасывается).

Открыто: spec зовёт `<webview>`, и `test/contract/ci-scope-e2e.test.ts` требует его в правиле Browser-а таблицы
`scripts/e2e-specs.table.json`. Это путь проверки, следа этого Ticket-а в нём нет: guard отказал в правке. Пока строку
`test/e2e/card-snapshot-spike.spec.ts` в `specs` этого правила не добавит Orchestrator (или след Ticket-а не назовёт файл),
этот contract test красный, и `ci-ok` вместе с ним.

4+ mutant-а своего кода — все красные на `test/unit/e2e-card-snapshot-spike.test.ts`: допуск цвета `<=` → `<`; в потерянных
знаках без `Math.max`; toast до 0,05 считается «нет»; сеть без проверки перехода; `ask` отвечает `{sent: true}`; CSP с
`connect-src https:`; хранилище без проверки чужого localStorage.
