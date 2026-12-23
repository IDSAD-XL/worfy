# 309 — Выбор на щите Masking держится, пока сообщение не ушло, и действует на `/btw`

Type: task
Status: done 2026-12-23T03:31Z
PR: #3310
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-input-field.test.tsx test/unit/session-side-question.test.tsx test/unit/message-drafts.test.tsx test/contract/masking-link.test.ts test/contract/agent-side-question.test.ts --repeats 9` exit 0 · mac - · 9c99c94f10283a2e7441312e033f114ea34de888
- [ ] Уровень, категории и режим идут за черновиком в любую следующую Session того же Node; «Send as is» остаётся у Session, в чьей таблице есть значение; поле, где ничего нет, начинает по Project-у; другой Node выбора не получает. Сам черновик по-прежнему не содержит настоящих значений.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-input-field.test.tsx test/unit/session-side-question.test.tsx test/unit/message-drafts.test.tsx test/contract/masking-link.test.ts test/contract/agent-side-question.test.ts --repeats 9` exit 0 · mac - · 9c99c94f10283a2e7441312e033f114ea34de888
  - Было «выбор одной Session не попадает в другую» (уточнил Orchestrator, 2026-12-23): текст, написанный под «Secrets + contacts», уходил бы в новой Session по уровню Project-а.
- [ ] Значения щита в `agent.sideQuestion` от Linked machine отклоняются, test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-input-field.test.tsx test/unit/session-side-question.test.tsx test/unit/message-drafts.test.tsx test/contract/masking-link.test.ts test/contract/agent-side-question.test.ts --repeats 9` exit 0 · mac - · 9c99c94f10283a2e7441312e033f114ea34de888
- [ ] Mutant-ы красные: выбор не восстановлен; снят чужой выбор; `/btw` без выбора; запрет для Linked machine убран.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-input-field.test.tsx test/unit/session-side-question.test.tsx test/unit/message-drafts.test.tsx test/contract/masking-link.test.ts test/contract/agent-side-question.test.ts --repeats 9` exit 0 · mac - · 9c99c94f10283a2e7441312e033f114ea34de888
- [ ] `docs/features/masking.md` и страница о `/btw` обновлены.
  - evidence: commit pass · worfy-polish/309: the level after a refusal is named, and counts what is not known yet · - - · 9c99c94f10283a2e7441312e033f114ea34de888
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3301 · - - · 8a8df820bb95a7fac163ec937e504ddcda6e5f70

## Где в коде

- `src/renderer/session/composer/masking-input.ts`, `src/renderer/session/MessageInput.tsx`, `src/renderer/session/SessionView.tsx`
- `src/renderer/session/drafts.ts`
- `src/shared/ipc/agent.ts` — `agent.sideQuestion`; `src/main/agent/session.ts` — `askAside`

## Итог

Все три пути подтверждены: на прежнем коде красны 12 новых test-ов в четырёх файлах, на новом они зелёные. Правило «уровень идёт за
черновиком» добавлено вторым шагом, его 6 test-ов тоже сначала были красными. Третий шаг — замечания review: неудачная отправка могла
ослабить Masking текста, который уже набран; 15 test-ов сначала красные. После второго review закрыты четыре мелких замечания к тому же
возврату уровня, ещё 5 test-ов сначала красные.

- **Где живёт выбор.** Рядом с черновиком, под тем же ключом Node (`src/renderer/session/drafts.ts`): уровень, категории, режим и
  placeholder-ы «Send as is». В `localStorage` он пишется, только пока там есть текст. Настоящих значений в нём нет: placeholder
  проверяет схема `agent.send`, а запись, которая ей не отвечает, читается как «выбора нет», и черновик остаётся.
- **Уровень — черновика.** Уровень, категории и режим идут за текстом (и за файлом в поле) в ту Session, которая сейчас на Node: новую
  или ту, где до перезапуска worfy не было хода и чей id поэтому сменился. Уровень, выбранный в пустом поле, следующей Session не достаётся:
  она начинает по Project-у. Другой Node выбора не получает.
- **«Send as is» — Session.** В записи id Session и id её разговора. По разговору её узнаёт поле после перезапуска, когда id временный,
  а смена id (`renamed`) переносит запись. В другой Session placeholder остаётся закрытым.
- **Отправка** забирает выбор сразу, а не после ответа. Всё, что человек выбрал потом, относится к следующему сообщению.
- **Неудачная отправка** не ослабляет то, что уже стоит в поле. Поле пустое: уровень возвращается с текстом или файлом
  таким, каким был. В поле уже текст или файл (и файл в другом поле того же черновика) либо за это время в нём выбран уровень: действует
  уровень, который скрывает всё, что скрыл бы любой из двух, — уровень поля, выбранный или Project-а, и вернувшийся; если ни один не
  покрывает другой, это набор их категорий, названный самым высоким уровнем, который в него входит. Файл, который ещё прикрепляется,
  считается стоящим в поле. Настройки Project-а берутся из события об их сохранении, а пока main их не назвал, считаются самыми строгими. «Send as is» возвращается только со своим текстом.
- **Ничего не вернулось** (файл ушёл вместе с полем, в сообщении были только комментарии) — не возвращается и уровень. С одним
  файлом уровень остаётся у Session, в которой его выбрали: пустое поле другой Session начинает по Project-у.
- **Окно Linked machine** сохранённый выбор не читает и не отправляет: щита там нет, main его отклоняет.
- **Настройки Project-а**, сохранённые при открытом поле, щит и Preview перечитывают по событию `projects.settings.changed`; оно уже было.
- **Два поля одного Node** показывают и меняют один выбор, как и один черновик.
- **`/btw`** несёт выбор поля. main маскирует вопрос по нему и открывает «Send as is» только агенту. От Linked machine выбор
  отклоняется тем же отказом, что в `agent.send`; вопрос без выбора проходит как раньше.

Что изменилось в поведении, кроме трёх путей:

- Пока сообщение отправляется, щит уже показывает уровень Project-а; раньше до ответа стоял уровень уходящего сообщения.
- Уровень, выбранный в пустом поле, живёт, пока поле на экране, и уходит вместе с ним: черновика, к которому вернуться, нет.

Не сделано здесь:

- «Send as is» у Session без хода после перезапуска worfy не возвращается: у новой Session своя таблица. Значение остаётся скрытым.
- Preview для `/btw` показывает текст поля целиком, с самой командой и, если она ещё нужна, со строкой для модели; с вопросом строка не
  уходит. Так было и раньше.

gate fast не запускался: полный run делает CI. Настоящий Claude Code, собранное приложение и Windows локально не проверялись.
