# 485 — Окна: клик по уведомлению удалённой Session, «File not found», комментарий, удалённый в другом окне

Type: task
Status: claimed 2026-12-26T10:26Z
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

- [ ] Test на каждый подтверждённый пункт, красный без исправления.
- [ ] Прежние test-ы этих окон зелёные; страницы `docs/features/` говорят то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

Файлы названы в пунктах.

## Чего не делаем

`src/main/agent/`, `src/main/autopilot/` (484), Harness и Link (486). Русские страницы.
