# Code story — worfy-guide-refresh 02: Topic Harness: Codex, установка без приложения, четыре агента, guard

Kind: pr · Epic: worfy-guide-refresh · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

Topic `harness` сверялся со своими страницами на `1745e4bb`, а с тех пор у них 44 и 49 commit-ов. Topic говорил о трёх
агентах, хотя их четыре, описывал hooks неполно и молчал о Codex, об установке без приложения, о Harness, поставленном
руками, о папках Vendor accounts и о том, что держит guard.

- Требование: [Что происходит](../issues/02-topic-harness.md#что-происходит)

## 2. На схеме два места установки и четвёртый агент

Code: `src/renderer/guide/topics/harness/spec.ts:29-38` · key lines: 31, 38

```ts
  blocks: [
    // The two places worfy installs to: Codex, and the Harness home.
    { id: 'codex', x: 16, y: 40, group: 'agents' },
    { id: 'installed', x: 16, y: 140, group: 'harness' },
    { id: 'profile', x: 16, y: 240, group: 'harness' },
    // worfy, and the Sessions below it.
    { id: 'app', x: 408, y: 40, group: 'machine' },
    { id: 'orchestrator', x: 408, y: 140, group: 'harness', topic: 'sessions', page: page('sessions') },
    { id: 'subagent', x: 408, y: 290, group: 'agents', topic: 'sessions', page: page('sessions') },
    { id: 'critic', x: 408, y: 440, group: 'agents' },
```

- Что делает: ставит блок Codex слева над подписью HARNESS HOME, рядом с установленным plugin, а worfy переносит в
  середину над Session-ами, откуда к обоим местам установки идут связи. Под Subagent-ом стоит новый блок Critic.
- Почему здесь: Ticket называет папку `src/renderer/guide/topics/harness/`, а схему задаёт находка `harness-SC`: Codex —
  вторая цель установки рядом с «Installed plugin», в ряду агентов — critic. Цвета — существующие группы
  (spec Epic-а, решение 5).
- Без него: схема показывала бы одну цель установки и три роли, и текст шагов 2 и 4 не имел бы блоков, которые
  подсвечивает.
- Требование: [Что делаем, п. 3](../issues/02-topic-harness.md#что-делаем)
- Риски и пробелы test-ов: положение блоков guide test-ы не проверяют. Наложения блоков и пересечения связей проверил
  временный vitest-файл вне репозитория; снимки схемы — ручной пункт.

## 3. Связи к Subagent-у в порядке блоков, без пересечений

Code: `src/renderer/guide/topics/harness/spec.ts:55-61` · key lines: 56, 59, 60

```ts
    // Four Edges meet the Subagent's right side, in the order of the blocks they lead to, so that none crosses another.
    { from: 'hooks', to: 'subagent', label: 'commonRules', fromSide: 'left', toSide: 'right', fromShift: 10, toShift: -18 },
    { from: 'subagent', to: 'scripts', label: 'runsScripts', fromShift: -6 },
    { from: 'subagent', to: 'qmd', label: 'searches', fromShift: 6 },
    { from: 'agents', to: 'subagent', label: 'role', fromShift: -10, toShift: 18 },
    { from: 'agents', to: 'critic', label: 'criticRole', fromShift: 6, toShift: 6 },
    { from: 'subagent', to: 'profile', label: 'profileFirst' },
```

- Что делает: четыре связи правой стороны Subagent-а входят в неё сверху вниз в том же порядке, в каком справа стоят
  hooks, scripts, qmd и agents; связь agents → critic идёт горизонтально под ними.
- Почему здесь: уроки пилота в spec Epic-а — декоративных стрелок нет, положение означает принадлежность; почему связи не
  должны пересекаться, не записано, так было и в прежней схеме («so that none crosses another»).
- Без него: связь agents → subagent пересекла бы три другие; временная проверка нашла это на мутанте со сдвигом
  `toShift: -24`.
- Требование: [Что делаем, п. 3](../issues/02-topic-harness.md#что-делаем)
- Риски и пробелы test-ов: в репозитории нет test-а на пересечения связей; новая правка сдвигов может их вернуть.

## 4. Шаги о Codex и о четырёх агентах

Code: `src/renderer/guide/topics/harness/en.json:49-51` · key lines: 49, 51

```json
      "step2": "When Codex is on the Machine, the same install puts the plugin into Codex too, with the implementer, reviewer and scout as Codex agents. Codex keeps the plugin's hooks off until you approve them in /hooks; until then Autopilot refuses a run on Codex.",
      "step3": "A Claude Code Session that worfy starts gets this build's copy inline, unless an old Harness is still in ~/.claude. The Orchestrator runs a Wave by the skill epic-wave.",
      "step4": "The Orchestrator starts Subagents in three roles: implementer, reviewer and scout. The fourth agent, the critic, looks for objections to a spec or a plan rather than to code, and writes one review file. Each agent first runs profile and works by what it prints.",
```

- Что делает: шаг 2 говорит, что установка идёт и в Codex, что агентами Codex становятся implementer, reviewer и scout и что hooks в Codex работают
  только после одобрения в `/hooks`; шаг 4 называет четвёртого агента и то, что он проверяет spec, а не код.
- Почему здесь: Ticket требует шагов «Codex и одобрение hooks в `/hooks`» и «четыре агента» (`harness-H1`,
  `harness-S1`); каждое утверждение сверено со страницами, таблица источников — в «Итог» Ticket-а.
- Без него: человек, у которого стоит Codex, не узнал бы из Guide, почему Autopilot отказывает run на Codex.
- Требование: [Что делаем, п. 1](../issues/02-topic-harness.md#что-делаем)
- Риски и пробелы test-ов: test-ы проверяют, что у каждой строки есть английская и русская версия, но не смысл строк;
  его сверяет reviewer.

## 5. Что сознательно не меняли

Строку реестра с ключами палитры и ссылки на будущие Topic-и (Vendors, Product Session) не трогали: это общий файл и
Ticket 23. Чисел skills и скриптов Topic не называет, потому что страницы расходятся.

## 6. Как проверено

- `node scripts/vitest-electron.mjs` на десяти guide test-файлах — exit 0, 196 test-ов.
- `node scripts/guide-lag.mjs` — exit 0, строк `harness` нет.
- `pnpm typecheck` и `pnpm lint` — exit 0.

## Проверить себя

1. Почему блок worfy стоит в средней колонке, а не над Harness home, как раньше?
   - Ответ: от worfy идут две связи установки, к Codex и к установленному plugin; из середины обе выходят с левой
     стороны и не пересекают связь Subagent → Profile.
   - Строки: `src/renderer/guide/topics/harness/spec.ts:29-38`
2. Что будет, если связи agents → subagent дать вход выше связи hooks → subagent?
   - Ответ: порядок концов на правой стороне Subagent-а разойдётся с порядком блоков справа, и связь пересечёт три другие.
   - Строки: `src/renderer/guide/topics/harness/spec.ts:55-61`
