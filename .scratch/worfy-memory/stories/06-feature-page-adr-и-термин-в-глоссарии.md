# Code story — worfy-memory 06: Feature page, ADR и термин Claude memory в глоссарии; ADR называет связь с `worfy-harness-guarantees/06`

Kind: pr · Epic: worfy-memory · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Решения Epic-а жили в spec-е и «Итог» Ticket-ов: почему auto memory включена, что закрывает hook в Session без человека,
чего он не видит в Bash, кто пишет файлы памяти. ADR-0005 знал, что worfy ничего не пишет вне своей папки данных, кроме
регистрации Gate, и не знал о файлах Claude memory. Страницы раздела не было, слово Memory в worfy значило две другие
вещи.

- Требование: [Что строить](../issues/06-feature-page-adr-и-термин-в-глоссарии.md#что-строить)

## 2. Граница guard-а с Bash названа, а не закрыта

Code: `docs/adr/0117-claude-memory.md:38-45` · key lines: 38, 39, 44

```md
3. **Граница guard-а с Bash — известная и принятая.** Guard читает текст команды. Путь, который собирает shell, он не
   видит: из переменной (`D=…; echo x > "$D/memory/a.md"`), относительный после `cd`, с `./`, `..` или glob-ом на месте
   имени, имя, разрезанное кавычками. Так же вне guard-а:
   - папка, которую называет setting `autoMemoryDirectory`;
   - фоновые агенты самого Claude Code, которые пишут память мимо PreToolUse hook-а;
   - память Claude Code вне `projects/*/memory` (`CLAUDE_MEMORY_STORES`, память уровня аккаунта);
   - Session Codex: hook стоит только в driver-е Claude Code;
   - share другой Machine на Windows, в пути которого нет имён папки памяти.
```

- Что делает: перечисляет, какие записи без человека проходят.
- Почему здесь: spec, «Решено советником» — граница записывается в ADR; список — из «Итог» Ticket-а 02, строка о Codex —
  из кода (hook ставит только `src/main/vendors/claude`).
- Без него: читатель ADR считал бы память в Autopilot закрытой полностью.
- Требование: [Готово, когда](../issues/06-feature-page-adr-и-термин-в-глоссарии.md#готово-когда)
- Риски и пробелы test-ов: переменную и `cd` держит `test/unit/memory-guard.test.ts`; фоновые агенты Claude Code не
  проверены ничем.

## 3. Исключение в guard-е Harness-а — по решению и по коду

Code: `docs/adr/0117-claude-memory.md:84-90` · key lines: 85, 86, 87

```md
**Связь с `worfy-harness-guarantees/06`** (Ticket 06 Epic-а `worfy-harness-guarantees`, guard защищённых областей в
любом режиме; Q14). Guard Harness-а защищает `~/.claude`, а память Claude Code в нём — исключение. По решению владельца
это исключение — для Session с человеком: в Session без человека память закрывает Epic `worfy-memory`, hook-ом из
пункта 2. В коде guard-а Harness-а исключение безусловное (`openPlaces` в `harness/lib/protected-areas.cjs`): guard не
различает Session по человеку в этом месте, различает их hook worfy. Поэтому снять hook worfy — значит открыть память в
Session без человека, хотя guard Harness-а при этом не изменится.
[ADR-0115](0115-harness-guarantees-in-hook-and-land.md) говорит то же в разделе «Что описано, а не закрыто».
```

- Что делает: записывает решение Q14 и то, чем оно держится в коде.
- Почему здесь: Ticket велит назвать `worfy-harness-guarantees/06`; в коде `openPlaces` не смотрит на
  `WORFY_UNATTENDED`, поэтому одно решение без этой оговорки было бы неверным описанием guard-а.
- Без него: hook worfy можно было бы убрать как повтор guard-а Harness-а.
- Требование: [Готово, когда](../issues/06-feature-page-adr-и-термин-в-глоссарии.md#готово-когда)
- Риски и пробелы test-ов: test-а, который держал бы связь двух guard-ов вместе, нет.

## 4. ADR-0005: файлы Claude memory — исключение по действию пользователя

Code: `docs/adr/0005-worfy-own-state-inventory.md:175-187` · key lines: 177, 182, 185, 186

```md
- 2026-12-02 — Epic `worfy-memory`, Ticket 05 ([ADR-0117](0117-claude-memory.md)): исключение — файлы Claude memory. Это
  не состояние worfy, а файлы auto memory Claude Code (по умолчанию `~/.claude/projects/<имя>/memory/`); worfy пишет их
  только по действию пользователя в Settings → Claude memory: Save, Save over it и подтверждённое Delete. Сам, без
  действия пользователя, worfy их не пишет, и ни одного своего файла в этих папках не хранит.
  - Save заменяет файл записи через временный файл `.worfy-<uuid>.tmp` в той же папке и rename; временный файл остаётся,
    только если worfy убили посреди записи или сам файл не удалось убрать. Delete убирает свою строку записи из
    `MEMORY.md` тем же способом и переносит файл записи в Trash; unlink записи нет.
  - worfy пишет папку по умолчанию и ту, что назвал `autoMemoryDirectory` в `settings.json` самого пользователя. Папка
    из `.claude/settings.json` или `.claude/settings.local.json` репозитория и папка из
    `CLAUDE_COWORK_MEMORY_PATH_OVERRIDE` — только для чтения.
  - Правило «worfy ничего не пишет в репозитории Project-ов» остаётся: папка памяти по умолчанию лежит вне их. Если
    пользователь в своём `settings.json` сам назвал папку внутри репозитория, его Save и Delete пишут туда.
  - Linked machine не участвует: каналы раздела — `local`, память Project-а другой Machine не читается и не пишется.
```

- Что делает: дописывает исключение к инвентарю состояния; принятый текст не тронут.
- Почему здесь: бриф назвал ADR-0005 — раздел Ticket-а 05 пишет файлы вне `WORFY_DATA_DIR`.
- Без него: ADR-0005 противоречил бы коду Ticket-а 05.
- Требование: [Решение, «Что не меняется»](../spec.md#решение)
- Риски и пробелы test-ов: что пишет только раздел, держат test-ы Ticket-а 05 на его ветке; до merge #2524 их на `main`
  нет.

## 5. Страница: удаление — сначала индекс, потом Trash

Code: `docs/features/claude-memory.md:64-75` · key lines: 64, 68, 70

```md
**Delete** asks first and shows exactly what would go: the full path of the file, the lines of `MEMORY.md` that would be
removed, and the number of other lines that mention the entry and stay. "Delete the entry" does that and nothing else;
"Keep" closes the question.

- The lines leave the index first, then the file moves to the Trash (the Recycle Bin on Windows), from where it can be
  put back. worfy never unlinks an entry.
- When the index cannot be written, nothing is deleted. When, after the index was written, the Trash refuses the file or
  the file has changed ("note.md changed at that moment"), the message says that the file was kept and why and shows the
  lines that went, to be put back by hand; a second Delete finishes it. When the Trash refuses and no line had to go,
  nothing was deleted.
- When the file, the index or the lines are no longer what the question showed, before anything is written: "Not
  deleted: the entry or MEMORY.md changed on disk, or is gone.", with Reload.
```

- Что делает: описывает исходы удаления, как их отвечает `deleteMemoryFile` ветки Ticket-а 05.
- Почему здесь: Ticket 06 велит описать сделанное Ticket-ами 01–05; бриф — писать разделы о 05 с ветки.
- Без него: человек не знал бы, что осталось после отказа Trash.
- Требование: [Что строить](../issues/06-feature-page-adr-и-термин-в-глоссарии.md#что-строить)
- Риски и пробелы test-ов: если ревью #2524 изменит поведение, страницу надо сверить снова; test на текст страницы —
  только на пути.

## 6. Что сознательно не меняли

Модули Ticket-а 05 на странице названы именем файла и папкой: путь, которого нет на `main`, уронил бы
`scripts/check-feature-docs.mjs`. `docs/features/ru/README.md` и прочие переводы не правились (ADR-0088).
`docs/features/assistant.md` не правилась: неверных фраз в ней нет. Код и test-ы не тронуты.

## 7. Как проверено

`pnpm lint` (в нём `check-feature-docs`, `check-personal`, `evidence-check --changed`) и `pnpm typecheck` — exit 0; 24 файла
test-ов о документах и Claude memory — exit 0. gate fast — exit 0 с «nothing ran»: в diff только документы. Полный
`pnpm test` здесь не гонялся: в нём contract test-ы запускают настоящий Claude Code, а бриф это запрещает; его гонит CI.

## Проверить себя

1. Что случится, если убрать hook памяти worfy, решив, что `~/.claude` и так закрывает guard Harness-а?
   - Ответ: Session без человека снова сможет писать память: исключение в guard-е Harness-а безусловное.
   - Строки: `docs/adr/0117-claude-memory.md:87-89`
2. Почему запись `echo x > "$D/memory/a.md"` из Autopilot проходит?
   - Ответ: guard читает текст команды, а путь собирает shell; это принятая граница. Правила Harness запрещают
     такую запись, но только главной Session: Subagent их не получает.
   - Строки: `docs/adr/0117-claude-memory.md:38-39`, `docs/adr/0117-claude-memory.md:48-50`
3. Может ли worfy написать файл памяти внутри репозитория Project-а?
   - Ответ: только по действию пользователя и только в папку, которую назвал его собственный `settings.json`; папка из
     настроек репозитория — только для чтения.
   - Строки: `docs/adr/0005-worfy-own-state-inventory.md:182-186`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Head 78ac26856, documents only: c9242cc68 rebased on main after #2524; range-diff: the four commits are unchanged. Lens documentation, round 1 on d7a7bea29 (about 130 statements against the code of tickets 02 to 05 and the spec): VERIFIED with eight lows; round 2 on c9242cc68: all eight fixed, VERIFIED.
>
> Recorded by the ADR and accepted by the owner on 2026-12-02: a refusal of the memory guard is seen in the Session and is not in the Harness refusal log; the memory exception of the Harness guard is unconditional, a Session without a person that worfy starts is covered by worfy's own hook.
> Not verified: Claude Code itself (its background memory agents, managed policy), the real Trash, Windows.
>
> Review depth: medium
> Review tokens: not measured
