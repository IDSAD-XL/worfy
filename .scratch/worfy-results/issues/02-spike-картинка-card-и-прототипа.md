# 02: Spike — картинка Card-а и прототипа, два способа; первая проверка — фокус

Type: task
Status: open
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
- `scripts/e2e-specs.table.json` — строка card-snapshot-spike.spec.ts в правиле Browser node; verification path, клик владельца получен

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
