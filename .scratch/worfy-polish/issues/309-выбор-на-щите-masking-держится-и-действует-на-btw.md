# 309 — Выбор на щите Masking держится, пока сообщение не ушло, и действует на `/btw`

Type: task
Status: claimed 2026-12-23T01:41Z
Branch: worfy-polish/309
Blocked by: —
Source: чтение Masking на main `8bd2248ac` агентом Orchestrator-а, 2026-12-23; test, который это показывает, красный

Кто: агент. Глубина review — `medium`.

## Что происходит

Щит на кнопке Send выбирает уровень для одного сообщения. Он теряется или не действует, и email уходит модели, хотя
человек выбрал «Secrets + contacts»:

1. Набрать текст с email, выбрать уровень, уйти на Canvas и вернуться. Черновик на месте, уровень снова Project-а
   (`useInputMasking`, `src/renderer/session/composer/masking-input.ts`). Предупреждения нет.
2. Пока сообщение отправляется, выбрать уровень для следующего. `masking.reset()` после отправки
   (`src/renderer/session/MessageInput.tsx`) снимает и новый выбор.
3. `/btw` (боковой вопрос): `SessionView.tsx` зовёт `askAside` без выбора поля, и вопрос маскируется по Project-у. Щит и
   Preview при этом показывают выбранный уровень. «Send as is» для `/btw` тоже не действует.

## Что делаем

1. Выбор живёт вместе с черновиком: возвращается с ним и исчезает с ним (Node удалён, черновик отправлен). После
   перезапуска worfy — тоже, если черновик его пережил.
2. После отправки снимается только тот выбор, который ушёл с сообщением.
3. `agent.sideQuestion` принимает выбор поля, как `agent.send`, и с тем же запретом для Linked machine.

## Готово, когда

- [ ] Test-ы на каждый из трёх путей: уходит `override`, выбранный человеком; каждый красный на коде до правки.
- [ ] Выбор одной Session не попадает в другую; сам черновик по-прежнему не содержит настоящих значений.
- [ ] Значения щита в `agent.sideQuestion` от Linked machine отклоняются, test.
- [ ] Mutant-ы красные: выбор не восстановлен; снят чужой выбор; `/btw` без выбора; запрет для Linked machine убран.
- [ ] `docs/features/masking.md` и страница о `/btw` обновлены.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/session/composer/masking-input.ts`, `src/renderer/session/MessageInput.tsx`, `src/renderer/session/SessionView.tsx`
- `src/renderer/session/drafts.ts`
- `src/shared/ipc/agent.ts` — `agent.sideQuestion`; `src/main/agent/session.ts` — `askAside`
