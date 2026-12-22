# 301 — Живая Session не теряет Masking вместе с Project-ом

Type: task
Status: open
Blocked by: 296
Source: review PR #3285 (worfy-polish/296), 2026-12-22

Кто: агент. Глубина review — `medium`.

## Что происходит

Masking Session-а берётся из настроек Project-а, к которому относится её папка. Project-а не стало — Masking молча
выключается, а Session работает дальше и отправляет настоящие значения:

- «Remove from list» (`projectsRemove`, `src/main/ipc/projects.ts`) не закрывает ни одной Session-и.
- «Remove project…» (`closeInside`, `src/main/projects/remove.ts`) закрывает Session-ы по пути. Session в git worktree
  вне корня остаётся открытой, хотя `docs/features/projects.md` обещает закрыть Session-ы Project-а.
- После рестарта worfy папка удалённого worktree, которая осталась или создана заново без git, ни к какому Project-у не
  относится, а Resume в ней разрешён (`resumeVerdict`, `src/main/agent/resume.ts`): прежняя Session идёт без Masking.

## Что делаем

1. `closeInside` находит Session-ы Project-а через `projectOfFolder`, а не по пути. Session-ы вложенных Project-ов, как и
   сейчас, остаются.
2. Живая Session, для которой Project уже находился, держит последние прочитанные настройки Masking до своего конца,
   когда Project-а в списке больше нет. Правки настроек живого Project-а действуют, как раньше, со следующего сообщения.
3. Resume Session-и, у которой есть таблица Masking, в папке без Project-а: уровень Masking — тот, что worfy даёт новому
   Project-у по умолчанию, а не «выключено». Если default выключен, поведение прежнее.

Чужой репозиторий на месте удалённого worktree прежних настроек не получает: это правило 296 остаётся.

## Готово, когда

- [ ] Contract test: «Remove project…» закрывает Session в worktree вне корня; Session чужого репозитория и вложенного Project-а живы.
- [ ] Contract test: после «Remove from list» следующее сообщение живой Session-и маскируется прежними настройками и словами.
- [ ] Contract test: Resume Session-и с таблицей Masking в папке без Project-а маскирует; Session без таблицы ведёт себя, как раньше.
- [ ] Contract test: в папке, где теперь другой репозиторий, прежние настройки не действуют.
- [ ] Mutant-ы (поиск по пути; настройки не держатся; default не берётся) — test-ы красные.
- [ ] `docs/features/masking.md` и `docs/features/projects.md` говорят то, что происходит.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/projects/remove.ts` — `closeInside`
- `src/main/agent/app-registry.ts` — `appSessionMasking`
- `src/main/projects/project-of-folder.ts`
- `src/main/agent/resume.ts`
- `src/main/masking/store.ts`
