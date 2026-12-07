# 12: Просмотр прототипа внутри worfy

Type: task
Status: claimed 2026-12-07T12:03Z
Branch: worfy-results/12
Blocked by: 08
Source: владелец 2026-12-06, скриншот Results в Work panel; [ADR-0120](../../../docs/adr/0120-results-and-library.md),
Amendment 2026-12-06 (решение владельца) — прототип открывается внутри worfy; [ADR-0121](../../../docs/adr/0121-card-and-prototype-picture.md),
«Права страницы снимка»; spec.md, «Не в этом Epic-е» (строка о показе прототипа, отменена Amendment-ом)

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Прототип из Results и Library открывается в программе по умолчанию, после вопроса main: `open-result.tsx:49-51`
  (`src/renderer/project-panel/`) → `openPrototype`, `src/renderer/project-panel/results-actions.ts:57-61` →
  `shell.openInEditor` → `src/main/ipc/shell.ts:304-321`. `.html` не документ (`shell.ts:174-177`), поэтому main
  спрашивает (`askToOpen`, `shell.ts:311`), потом `shell.openPath` (`shell.ts:319`).
- Владелец 2026-12-06 решил: прототип открывается внутри worfy, «в программе по умолчанию» остаётся второй кнопкой.
- Ticket 08 добавляет схему прототипа: только `.html` папки темы, без сети, API и хранилища; CSP `sandbox allow-scripts`
  (`PROTOTYPE_CSP`, ADR-0121, строка ~203; сейчас константа живёт в `test/e2e/card-snapshot-spike.ts:55`).
- PR #2710 (ветка `origin/worfy-results/07`, Ticket 07) добавляет второй вид `<webview>` — страницу снимка Card-а:
  partition в памяти `SNAPSHOT_PARTITION`, правило `snapshotAttachRefusal` (стены Browser-а, без `allowpopups`, только
  адрес, которого ждёт main) в `src/main/browser/attach-policy.ts`, ветку в `installWebPolicy` (`src/main/window.ts`,
  `will-attach-webview` и `web-contents-created`), сам `<webview>` — `src/renderer/project-panel/CardSnapshot.tsx`.
  На `origin/main` этого ещё нет: `src/main/browser/attach-policy.ts` пускает `<webview>` только на partition Browser-а.
- Library — модальный Dialog kit-а (`src/renderer/theme/kit/Dialog.tsx`; `src/renderer/results/Library.tsx:172`),
  Esc его закрывает. Детали Card-а и картинка открываются поверх Library (`Library.tsx:164`, `openDetail`,
  `showOverlay`).
- 18 прототипов в `docs/product/*/` не грузят ничего с `https:` и не зовут `fetch` (grep 2026-12-06).

## Что строить

1. **Просмотрщик.** Прототип открывается в Dialog-е worfy поверх окна, как Library (из Results, из Library, из детали
   Card-а — откуда его открывали раньше). Заголовок — имя прототипа и тема Product Session; Esc и кнопка Close
   закрывают. Фокус внутри страницы прототипа — Esc всё равно закрывает: guest — отдельный WebContents, клавиша до
   окна не доходит; main ловит её в `before-input-event` guest-а и говорит окну закрыть просмотрщик.
2. **Страница — `<webview>` на своём partition в памяти** (без `persist:`; имя — предложение, например
   `worfy-prototype-viewer`), с правилами страницы снимка (#2710):
   - без Node, без preload, `contextIsolation` и `sandbox` включены — стены `wallRefusal`;
   - без `allowpopups`; `window.open` — `deny`;
   - переход прочь с адреса прототипа запрещён (`will-navigate`, `will-redirect`); якорь внутри страницы — можно;
   - загрузки отменяются (`will-download`), все запросы прав (`setPermissionRequestHandler`,
     `setPermissionCheckHandler`) — отказ; `disableDialogs`;
   - правило attach: только этот partition, только адрес прототипа, который окно сейчас открывает (как
     `snapshotAttachRefusal` с `expectedSrc`). Новая функция рядом, в `src/main/browser/attach-policy.ts`.
3. **CSP просмотрщика** (записать константой рядом со схемой Ticket-а 08):
   `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:;
   font-src 'self' data:; connect-src https:; frame-src 'none'; form-action 'none'; object-src 'none';
   base-uri 'none'; sandbox allow-scripts`. Отличие от `PROTOTYPE_CSP` снимка — только `connect-src https:`, как у
   Card-а на Canvas (`CARD_CSP`, `src/main/cards/protocol.ts:59`): живой прототип может звать API по https, снимок —
   нет. `sandbox allow-scripts` без `allow-same-origin` — opaque origin: ни хранилища, ни API worfy. `webRequest`
   session-а пускает схему прототипа, `data:`, `about:` и `https:`; остальное — отмена.
4. **Тема.** `prefers-color-scheme` страницы совпадает с темой worfy, и смена темы worfy при открытом просмотрщике её
   меняет. Прототип без тёмной темы показывается как есть.
5. **Вторая кнопка «Open in the default program»** в шапке просмотрщика — сегодняшний путь (`openPrototype`, тот же
   вопрос main). Других способов открыть прототип снаружи нет.
6. В окне Linked machine прототип ведёт себя как сейчас (toast «File is on <Machine>», `open-result.tsx:50`) — это
   меняет Ticket 13.

## Где в коде

- `src/renderer/project-panel/open-result.tsx:49-51` — `case 'file'` открывает просмотрщик
- `src/renderer/project-panel/results-actions.ts:57-61` — `openPrototype` остаётся для второй кнопки
- `src/renderer/results/PrototypeViewer.tsx` (новый; имя — предложение) — Dialog с `<webview>`; образец — `Library.tsx`
  и `CardSnapshot.tsx` из #2710
- `src/renderer/results/Library.tsx:164`, `src/renderer/project-panel/Results.tsx:105-114` — контекст открытия
- `src/main/browser/attach-policy.ts` — правило attach просмотрщика (после #2710 там `snapshotAttachRefusal`,
  `wallRefusal`)
- `src/main/window.ts` — `installWebPolicy`: ветка partition-а просмотрщика в `will-attach-webview` и в
  `web-contents-created` (на `origin/main` — строка 371, `will-attach-webview` — 373, guest `webview` — 383)
- `src/main/schemes.ts` и файл схемы прототипа Ticket-а 08 — CSP просмотрщика
- `src/main/ipc/shell.ts:304-321` — не меняется (вторая кнопка)
- `test/unit/webview-attach-policy.test.ts`, `test/contract/web-policy.test.ts` — новые случаи
- `test/contract/prototype-scheme.test.ts` (Ticket 08) — случаи CSP просмотрщика
- `test/e2e/results-prototype-viewer.spec.ts` (новый), `test/e2e/axe.ts`, `test/e2e/snapshots.ts`
- `scripts/e2e-specs.table.json` — строка нового spec-а (путь проверок: PR ждёт отметку `owner`)
- `docs/features/sessions.md` — абзац о Results и Library (строки ~483-500): как открывается прототип

## Готово, когда

- [ ] Contract test правила attach: просмотрщик пускается только на своём partition и только с адресом открытого
      прототипа; с preload, `nodeintegration`, `allowpopups`, чужим partition-ом или другим адресом — отказ; Browser и
      снимок Card-а не могут взять partition просмотрщика.
- [ ] Contract test схемы: страница просмотрщика получает CSP из пункта 3; путь вне папки темы, не `.html` — отказ.
- [ ] e2e: прототип fixture-а открывается из Results и из Library в просмотрщике; ни нового окна, ни нового процесса
      кроме guest-а `<webview>`; сеть — только запросы fixture-а; переход прочь, `window.open`, загрузка, запрос права —
      отказ; Esc с фокусом внутри страницы закрывает; «Open in the default program» даёт тот же вопрос main.
- [ ] e2e: снимки двух тем; axe без нарушений.
- [ ] `docs/features/sessions.md` говорит, что прототип открывается внутри worfy и вторая кнопка — в программе по
      умолчанию.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Сделай: в Stable worfy открой прототип из Results и из Library, переключи тему, нажми Esc → Должно
      быть: прототип внутри worfy, тема меняется, Esc закрывает; «Open in the default program» спрашивает, как раньше.
  - needs: mac stable
