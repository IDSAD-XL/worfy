# Code story — worfy-guide-refresh 17: Новый Topic Code stories: рассказ об изменении и Story view

Kind: pr · Epic: worfy-guide-refresh · Ticket: 17 · PR: - · Language: ru

## 1. Что было не так

Страница `docs/features/code-stories.md` описывает Code story и Story view, а в Guide о них было только слово в другом
Topic-е. Блок Code story на Map of worfy (Ticket 25) вёл на Full page на GitHub, потому что Topic-а не было.

- Требование: [Что происходит](../issues/17-topic-code-stories.md#что-происходит)

## 2. Строка реестра подключает Topic

Code: `src/shared/guide/registry.ts:37-38` · key lines: 37

```ts
  { id: 'code-stories', title: 'Code stories', keys: ['story view', 'pr story', 'story-check'] },
  { id: 'skeleton', title: 'How the Guide works', keys: ['guide test', 'skeleton'], devOnly: true },
```

- Что делает: добавляет Topic в список Guide и в Command palette (строка «Guide: Code stories»). С этой строкой блок Code
  story на Map открывает Topic, а не страницу на GitHub.
- Почему здесь: Ticket называет `registry.ts` среди своих файлов, а spec Epic-а (решение 4) велит ставить строку нового
  Topic-а в конец, прямо перед `skeleton`. Ключа `epic story` нет: временный test ранжирования палитры показал, что с ним
  строка Guide стоит выше команды Open code story по словам самой команды.
- Без него: `test/unit/guide-content.test.tsx` красный — у папки `topics/code-stories/` нет строки реестра.
- Требование: [Что делаем, п. 2](../issues/17-topic-code-stories.md#что-делаем)
- Риски и пробелы test-ов: ранжирование палитры по ключам постоянным test-ом не проверяется; временный test вынесен из
  `test/`.

## 3. Положение блоков на схеме — откуда берётся story

Code: `src/renderer/guide/topics/code-stories/spec.ts:27-42` · key lines: 33, 34, 37, 38, 39

```ts
  blocks: [
    // On the Canvas: the Ticket in its Epic frame, and the two agents that write stories, in the rows of
    // the stories they write.
    { id: 'canvas', x: 32, y: 24, group: 'project', topic: 'canvas', page: page('canvas'), shape: 'tab', width: 92 },
    { id: 'epic', x: 52, y: 88, group: 'workflow', topic: 'workflow', page: page('workflow'), shape: 'tab', width: 72 },
    { id: 'ticket', x: 56, y: 168, group: 'workflow' },
    { id: 'implementer', x: 56, y: 300, group: 'agents' },
    { id: 'subagent', x: 56, y: 420, group: 'agents' },
    // Not Nodes: what each of them makes, in the same row, far enough from the Canvas that no label of
    // an Edge stands on its border; the Story view and land to the right.
    { id: 'byButton', x: 450, y: 168, group: 'machine' },
    { id: 'prStory', x: 450, y: 300, group: 'project' },
    { id: 'epicStory', x: 450, y: 420, group: 'project' },
    { id: 'storyView', x: 800, y: 100, group: 'workflow' },
    { id: 'land', x: 800, y: 360, group: 'harness', topic: 'gate-and-github', page: page('gate-and-github') },
  ],
```

- Что делает: ставит три источника story в три ряда: Ticket и story по кнопке, Implementer и PR story, Subagent и Epic
  story. Колонка NOT NODES начинается с x = 450, так что подпись связи из Canvas стоит целиком справа от рамки Canvas.
- Почему здесь: Ticket просит Scene «implementer → PR story, Subagent → Epic story, кнопка → story; все в Story view» и
  цвета из существующих групп; spec Epic-а — «положение означает принадлежность».
- Без него: при колонке на x = 400 подпись `implementer → prStory` стояла на линии рамки Canvas — это поймала проверка
  подписей (`test-results/gr17/overlap.mts`, мутант).
- Требование: [Что делаем, п. 5](../issues/17-topic-code-stories.md#что-делаем)
- Риски и пробелы test-ов: проверка подписей — временный скрипт, не test репозитория. Как схема выглядит, проверяют
  снимки — пункт «вручную».

## 4. Разовый запрос — в своей области, не в main

Code: `src/renderer/guide/topics/code-stories/spec.ts:69-74` · key lines: 73

```ts
  regions: [
    { label: 'renderer', x: 16, y: 24 },
    { label: 'main', x: 330, y: 24 },
    { label: 'outside', x: 790, y: 24 },
    { label: 'claude', x: 790, y: 374 },
  ],
```

- Что делает: даёт блоку One-off request (группа `agents`) свою подпись области CLAUDE CODE над ним, отдельно от MAIN
  PROCESS и от файлов story, `story-check` и git.
- Почему здесь: страница говорит, что невидимый агент — `oneShot` Vendor-а Project-а, не Session, и что сборка и вопрос
  идут только на Claude Code (`code-stories.md:311-312`, `:359`). Правило «процесс Claude Code — в своей области, не под
  MAIN PROCESS» пришло из review первых новых Topic-ов через бриф.
- Без него: блок запроса стоял бы под OUTSIDE WORFY вместе с файлами, и схема не отличала бы процесс агента от файлов.
- Требование: [Что делаем, п. 5](../issues/17-topic-code-stories.md#что-делаем)
- Риски и пробелы test-ов: не записано.

## 5. Что сознательно не меняли

`content.ts`, `scene-colours.ts` и папку `topics/map-of-worfy/` (spec Epic-а, решение 5). Новых групп цветов нет. Ссылки
ведут только на Topic-и с origin/main: `canvas`, `workflow`, `gate-and-github`. Входы из Command palette, toast-а и Library
Topic не называет: Ticket просит три места — Ticket, рамку Epic-а и PR.

## 6. Как проверено

Каждый guide test-файл и `test/unit/palette-commands.test.tsx` через `node scripts/vitest-electron.mjs` — exit 0;
`node scripts/guide-lag.mjs` — exit 0, `code-stories` не назван; `pnpm typecheck` и `pnpm lint` — exit 0. Проверка
подписей на EN и RU по всем шагам и наведениям — 50 ситуаций, 0 проблем.

## Проверить себя

1. Почему у Topic-а нет ключа палитры `epic story`?
   - Ответ: с ним строка Guide: Code stories стояла выше команды Open code story по словам самой команды.
   - Строки: `src/shared/guide/registry.ts:37`
2. Почему колонка NOT NODES стоит на x = 450, а не ближе к Canvas?
   - Ответ: иначе подпись связи из Canvas стоит на линии рамки Canvas.
   - Строки: `src/renderer/guide/topics/code-stories/spec.ts:35-38`
