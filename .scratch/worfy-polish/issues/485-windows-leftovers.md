# 485 — Окна: клик по уведомлению удалённой Session, «File not found», комментарий, удалённый в другом окне

Type: task
Status: done 2026-12-26T12:12Z
PR: #3504
Branch: worfy-polish/485
Blocked by: None — can start immediately
Source: остатки прежних review и scan-ов, перечитаны в коде 2026-12-26 на `d6e58642a`

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Каждый пункт начинается с красного test-а. Пункт, который не подтвердился, не чинится: «Итог» говорит, чем это доказано.

1. **Клик по уведомлению удалённой Session или удалённого Project-а молчит.** `src/renderer/canvas/overlays/NotificationTarget.tsx`: окно поднимается, через 10 секунд заметка молча выбрасывается. Человек видит короткий toast, что Session (Project, PR) больше нет. Для Session, которая ещё загружается, ничего не меняется.
2. **«File not found» в открытой матрице Evidence.** `src/renderer/canvas/nodes/EvidencePreview.tsx`: файл читается с диска, commit-а нет; когда файл появляется, картинка не перечитывается, пока матрицу не откроют заново.
3. **Popover комментария, удалённого в другом окне.** `src/renderer/pr-review/review-comments.tsx`: остаётся открытым, отказ приходит только на Save или Delete. Он закрывается; набранный, но не сохранённый текст не теряется молча.
4. **Картинка после 30 секунд молчания Linked machine.** `src/renderer/canvas/nodes/ImageNode.tsx`: связь не рвалась, Machine молчала, chip «Linked machine is not reachable» стоит до перезагрузки окна. Остаток ticket-а 412.
5. **Code story без anchor в Silent mode.** `src/main/stories/code.ts` и `src/main/ipc/stories.ts`: `PR: <имя на GitHub>#N`, а папка репозитория называется иначе.
6. **Story по PR берёт Ticket чужого репозитория.** `src/main/stories/by-button.ts`: из нескольких clone-ов GitHub `origin` есть только у одного, номер PR совпал. Лучше сказать, что Ticket не найден, чем взять чужой.

Новый текст в окне — на английском, коротко, существующими компонентами (`src/renderer/theme/`, toast-ы приложения). Скриншот каждого изменённого места кладётся в `/private/tmp/claude-501/s485/`, если его можно снять из jsdom или Storybook-подобной страницы проекта; если нет, «Итог» так и говорит.

## Готово, когда

- [x] Test на каждый подтверждённый пункт, красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <9 changed test files> --repeats 9 -t <changed titles>` exit 0 · mac - · b80b28e9f67eb4283791077c9c5837de26334652
- [x] Прежние test-ы этих окон зелёные; страницы `docs/features/` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <16 test files of the touched modules and their callers>` exit 0; `node scripts/check-feature-docs.mjs` exit 0 · mac - · b80b28e9f67eb4283791077c9c5837de26334652
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3502 · - - · 622d2894440e9881b1b9c5271d62df4e7cb3e782

## Где в коде

Файлы названы в пунктах.

## Чего не делаем

`src/main/agent/`, `src/main/autopilot/` (484), Harness и Link (486). Русские страницы.

## Итог

Все шесть пунктов подтвердились: на базе d6e58642a новые test-ы красные (18 штук), по одному commit-у на пункт.

1. **Клик по уведомлению.** Session, которой нет, ищется прежние 10 секунд, потом toast «The Session of this
   notification was not found. It may be closed or deleted.». Чтобы не обещать лишнего, текст один для закрытой и
   удалённой. Нет Project-а — «The Project of this notification is no longer in worfy.»: у Ticket-а и PR сразу, у Session
   после ожидания. Список Project-ов не загрузился или открыть не вышло — «The notification could not be opened: …».
2. **Evidence.** Файл, который читается из папки и не загрузился, окно спрашивает у main каждые 5 секунд и рисует, когда он
   появился. Файл из commit-а не спрашивается: он не изменится. Повторное открытие contact sheet убирает прежнюю причину.
3. **Popover комментария.** Закрывается с toast-ом «The comment on <файл>:<строка> was deleted or changed elsewhere.»; если
   текст был набран — ещё «Your text was not saved.» и кнопка «Copy your text». Чтобы другое окно узнало об удалении, main
   теперь шлёт `prReview.changed` остальным окнам после Save и Delete комментария (`src/main/ipc/pr-review.ts`: этого
   файла в пункте не было). Черновик на другом commit-е или уже отправленный popover не закрывает, как и раньше.
4. **Картинка Linked machine.** Пока Machine на связи, но промолчала, main спрашивает её о картинке каждые 30 секунд;
   chip стоит до ответа.
5. **Code story в Silent mode.** Имя, которого нет среди папок Profile-а, ищется среди `origin` clone-ов. Имя, которое
   подходит двум репозиториям разных владельцев, anchor-а не даёт.
6. **Story по PR.** Ticket сверяется со всеми clone-ами Profile-а, а не только с теми, что на GitHub. Ticket clone-а не
   на GitHub не берётся: story строится без Ticket-а.

Что стоит знать:

- 27 mutant-ов, все красные. Три из них сначала выжили: на них добавлены test-ы.
- Скриншотов нет: jsdom не рисует, страницы вроде Storybook в проекте не нашлось, Electron запускать нельзя. Новые места
  — это toast-ы приложения, своих стилей у них нет.
- e2e, gate fast и две настоящие машины не запускались: молчание Linked machine показано только в test-ах.
- Main спрашивают о незагруженном файле, только пока матрица открыта; опрос кончается вместе с ней.
- Новые и изменённые test-ы повторены по десять раз, как в CI: 29 зелёных. Целые файлы `stories-handler.test.ts` и
  `permission-card.test.tsx` десять раз в одном процессе не проходят: первый зависает на старом test-е с постоянным id
  вопроса, на базе тоже; второму не хватает памяти: на базе ещё хватало, с четырьмя новыми test-ами нет. CI целые файлы не повторяет.

После review (мелкие замечания, один commit):

- Popover комментария смотрит на черновик ещё раз, когда своё изменение окна закончилось: раньше комментарий, удалённый
  в другом окне за это время, оставался открытым.
- Clipboard отказал — toast с текстом возвращается. Правило одно с заметками: `src/renderer/toast/offer-copy.ts`.
- `origin` clone-а помнится минуту, как номер PR Ticket-а: git не запускается на каждый fragment.
- Файл Evidence из папки, который есть, но не рисуется, пробуется ещё раз через 5 секунд: он мог быть недописан.
- Test-ы держат ещё: заметку, открывшуюся до конца ожидания; свой Move; отказ прочитать clone-ы; Project, который не открылся.
