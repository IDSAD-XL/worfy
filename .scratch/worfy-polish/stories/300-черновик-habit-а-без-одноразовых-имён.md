# Code story — worfy-polish 300: черновик Habit-а не называет то, что не повторится

Kind: pr · Epic: worfy-polish · Ticket: 300 · PR: - · Language: ru

## 1. Два правила в prompt-е черновика

Code: `src/main/habits/propose.ts:95-96` · key lines: 95, 96

```ts
    '- The instruction is read in later sessions, about later cases. Leave out what will not come back: a process id, the number of a migration, a version, the name of one branch or worktree, the files of this one change. Say its role instead: "the process that holds .vitest.lock", "a worktree I ask you to remove", "a migration of the local database". Keep a name that stays, such as a port of the project, a lock file, dist/ or CHANGELOG.md.',
    ...(answer === '' ? [] : ['- When the answer gives a wider rule than the question asks about, write that rule.']),
```

- Что делает: просит назвать роль вещи вместо pid, номера миграции, версии или имени одного worktree и оставить имена, которые не меняются; при ответе шире вопроса просит записать правило из ответа.
- Почему здесь: `proposePrompt` — единственное место, где модель узнаёт, каким должен быть Habit.
- Без него: пять черновиков из девяти на настоящем Haiku называли одноразовую вещь, и Habit сработал бы один раз.
- Требование: [Готово, когда](../issues/300-черновик-habit-а-без-одноразовых-имён.md#готово-когда)
- Риски и пробелы test-ов: contract test проверяет только текст prompt-а; что модель ему следует, показала платная проверка (24 черновика из 24), её CI не повторяет.
