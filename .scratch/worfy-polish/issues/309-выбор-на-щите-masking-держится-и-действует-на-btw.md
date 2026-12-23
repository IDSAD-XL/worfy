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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-input-field.test.tsx test/unit/session-side-question.test.tsx test/unit/message-drafts.test.tsx test/contract/masking-link.test.ts test/contract/agent-side-question.test.ts --repeats 9` exit 0 · mac - · 4702e9847854403d0bfdc631e90b6feeeec1560b
- [ ] Выбор одной Session не попадает в другую; сам черновик по-прежнему не содержит настоящих значений.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-input-field.test.tsx test/unit/session-side-question.test.tsx test/unit/message-drafts.test.tsx test/contract/masking-link.test.ts test/contract/agent-side-question.test.ts --repeats 9` exit 0 · mac - · 4702e9847854403d0bfdc631e90b6feeeec1560b
- [ ] Значения щита в `agent.sideQuestion` от Linked machine отклоняются, test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-input-field.test.tsx test/unit/session-side-question.test.tsx test/unit/message-drafts.test.tsx test/contract/masking-link.test.ts test/contract/agent-side-question.test.ts --repeats 9` exit 0 · mac - · 4702e9847854403d0bfdc631e90b6feeeec1560b
- [ ] Mutant-ы красные: выбор не восстановлен; снят чужой выбор; `/btw` без выбора; запрет для Linked machine убран.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-input-field.test.tsx test/unit/session-side-question.test.tsx test/unit/message-drafts.test.tsx test/contract/masking-link.test.ts test/contract/agent-side-question.test.ts --repeats 9` exit 0 · mac - · 4702e9847854403d0bfdc631e90b6feeeec1560b
- [ ] `docs/features/masking.md` и страница о `/btw` обновлены.
  - evidence: commit pass · worfy-polish/309: the Masking choice of the field holds until its message is sent · - - · 4702e9847854403d0bfdc631e90b6feeeec1560b
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/session/composer/masking-input.ts`, `src/renderer/session/MessageInput.tsx`, `src/renderer/session/SessionView.tsx`
- `src/renderer/session/drafts.ts`
- `src/shared/ipc/agent.ts` — `agent.sideQuestion`; `src/main/agent/session.ts` — `askAside`

## Итог

Все три пути подтверждены: на прежнем коде красны 12 новых test-ов в четырёх файлах, на новом они зелёные.

- **Где живёт выбор.** Рядом с черновиком, под тем же ключом Node (`src/renderer/session/drafts.ts`): уровень, категории, режим и
  placeholder-ы «Send as is». В `localStorage` он пишется, только пока там есть текст. Настоящих значений в нём нет: placeholder
  проверяет схема `agent.send`, а запись, которая ей не отвечает, читается как «выбора нет», и черновик остаётся.
- **Чей он.** В записи id Session и id её разговора. По разговору его узнаёт Session, продолженная после перезапуска под временным id,
  а смена id (`renamed`) переносит выбор. Другая Session на том же Node получает черновик без выбора: ни уровня, ни «Send as is».
- **Отправка** забирает выбор сразу, а не после ответа. Всё, что человек выбрал потом, относится к следующему сообщению.
- **Неудачная отправка** возвращает выбор вместе с текстом; уровень, выбранный за это время, важнее. Если в поле уже следующее
  сообщение, вернувшемуся файлу возвращается уровень, а «Send as is» — нет: в новом тексте о нём не просили.
- **Два поля одного Node** показывают и меняют один выбор, как и один черновик.
- **`/btw`** несёт выбор поля. main маскирует вопрос по нему и открывает «Send as is» только агенту. От Linked machine выбор
  отклоняется тем же отказом, что в `agent.send`; вопрос без выбора проходит как раньше.

Что изменилось в поведении, кроме трёх путей:

- Пока сообщение отправляется, щит уже показывает уровень Project-а; раньше до ответа стоял уровень уходящего сообщения.
- Уровень, выбранный в пустом поле, живёт, пока поле на экране, и уходит вместе с ним: черновика, к которому вернуться, нет.

Не сделано здесь:

- **Session, где ещё не было хода, после перезапуска worfy.** Черновик на месте, уровень снова Project-а. Node запоминает id Session
  только на `init`, поэтому новая Session для поля другая. Нужна правка `src/main/agent/node-sessions.ts` и
  `src/main/agent/orchestrator.ts`, это файлы 308. Страница `docs/features/sessions.md` об этом говорит.
- Preview для `/btw` показывает текст поля целиком, с самой командой и, если она ещё нужна, со строкой для модели; с вопросом строка не
  уходит. Так было и раньше.

gate fast не запускался: полный run делает CI. Настоящий Claude Code, собранное приложение и Windows локально не проверялись.
