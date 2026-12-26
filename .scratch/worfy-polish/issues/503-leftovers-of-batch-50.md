# 503 — Остатки review batch-а 50: Stop при ждущем продолжении, имена серверов, упавшая страница с prototype

Type: task
Status: claimed 2026-12-26T21:14Z
Branch: worfy-polish/503
Blocked by: None — can start immediately
Source: review PR-ов 3515, 3516, 3517 и 3518 (ticket-ы 500, 499, 501 и 498), 2026-12-26

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. **Stop, пока Wave-продолжение ждёт в очереди Session-а** (`src/main/autopilot/run.ts`, `beginStopping`; прочитано в коде, test-ом не показано). `run-stopped` не называет Ticket-ы этой Wave, они остаются claimed, и следующий Run их не берёт. Сначала красный test. Следующий Run не берёт Ticket, над которым кто-то работает (ticket 493, «Итог»).
2. **Имена серверов в ссылках.** `SERVER_NAME` в `src/main/github/ssh-host.ts` не признаёт `git.dc1` (буквы с цифрой в последней части) и имя с точкой на конце: ссылка, которая была, пропадает. Нужен и test на `xn--`.
3. **Упавшая страница окна** не снимает prototype viewer-ы до следующей загрузки (`src/main/results/prototype-viewer.ts`, `watch`). `onPageGone` из `src/main/clients.ts`, как в `src/main/cards/ask.ts`. Комментарии в начале `prototype-viewer.ts` и `linked-prototypes.ts` назовут и перезагрузку.
4. **Главная ветка с другим remote.** `mainBranchName` (`src/main/workflow/main-ref.ts`) снимает только `origin/`: при `worktree.base: upstream/main` локальный merge ищется в ветке `upstream/main`. Без `worktree.base` в репозитории с `master` ищется `main`; `preflight` Harness-а смотрит ещё `default_branch`, `main` и `master`. Привести к одному правилу, если это не меняет других вызовов; иначе записать в «Итог».
5. **Страница Auto-approval.** `docs/features/auto-approval.md` в перечне запросов Codex без пометки `auto-approved` не называет запрос на расширение прав sandbox (`src/main/vendors/codex/approvals.ts`). Проверить по типам и дописать.

## Готово, когда

- [ ] Test на каждый подтверждённый пункт кода, красный без исправления или без сторожимой строки.
- [ ] Прежние test-ы тронутых модулей зелёные; страницы `docs/features/` говорят то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/autopilot/run.ts`, `src/main/github/ssh-host.ts`, `src/main/results/prototype-viewer.ts`, `src/main/workflow/main-ref.ts`, `docs/features/auto-approval.md`
