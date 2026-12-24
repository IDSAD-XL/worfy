# 361 — Linked machine: короткий пароль из таблицы Masking не заменяется внутри обычных слов

Type: task
Status: done 2026-12-24T01:06Z
PR: #3356
Branch: worfy-polish/361
Blocked by: None — can start immediately
Source: сообщение владельца со снимками экрана, 2026-12-24

Кто: агент. Глубина review — `medium`.

## Что происходит

На Linked machine в чате Session вместо «batch» стоит «‹PASSWORD_25›atch», вместо «Subagent» — «Su‹PASSWORD_25›agent». В тексте Session
встретилась команда вида `curl -u a:b`, Masking записал пароль `b` в таблицу, и с этого момента `HistoryMasker.replaced`
(`src/main/agent/session/masking.ts`) заменяет каждую букву «b» в истории и живых событиях. Для паролей, ключей и token-ов поиск идёт по
подстроке без нижней границы длины: у слов и имён граница есть (`MIN_WORD`), у них нет. Модель, команды и файлы получают настоящий текст.
То же с обычными словами: «пароль», «test-а» и одиночный обратный апостроф, однажды стоявшие в примере на месте пароля или token-а, заменены
во всём чате. Чат не прочитать до конца Session, а сама замена выдаёт короткое значение по соседним буквам.

## Что делаем

- Значение секретного типа короче четырёх символов по таблице не ищется: его скрывают detector-ы там, где оно стоит паролем. Значение типа
  `SECRET` (его даёт и «Mask» на выделенном тексте) любой длины ищется целым словом.
- Значение секретного типа, которое читается как слово, по таблице тоже не ищется: только буквы любого алфавита, дефис и апостроф, короче 16
  символов, без заглавной буквы внутри («пароль», «test-а», «password»). Для `SECRET` остаётся правило целого слова.
- Остальные значения от четырёх до семи символов ищутся целым словом: соседний символ не буква, не цифра и не `_`.
- Более длинные ищутся, как сейчас, в любом месте.
- Таблицы, где короткое значение уже записано, читаются правильно без правки файла.
- Другие места, которые ищут значения таблицы в тексте, проверены на то же.

## Готово, когда

- [x] Test: после `curl -u a:b` слова «batch» и «Subagent» целы в истории, живых событиях и заголовках; сама команда скрыта, как раньше.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-history.test.ts test/unit/masking-engine.test.ts test/contract/masking-engine.test.ts test/contract/masking-link.test.ts --repeats 9` exit 0 · mac - · d96b3cdaf9f3e382db28778dbc79ecfd5579a98d
- [x] Test: после `curl -u bob:пароль` и `--token test-а` эти слова в обычном тексте целы, а сами команды скрыты, как раньше.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-history.test.ts test/unit/masking-engine.test.ts test/contract/masking-engine.test.ts test/contract/masking-link.test.ts --repeats 9` exit 0 · mac - · d96b3cdaf9f3e382db28778dbc79ecfd5579a98d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-history.test.ts test/unit/masking-engine.test.ts test/contract/masking-engine.test.ts test/contract/masking-link.test.ts --repeats 9` exit 0 · mac - · 08f714918918044d32b800ae07cdd9c5cd2565df
- [x] Test: пароль `ab12` скрыт как слово, «ab123» цел; пароль из восьми символов с цифрой скрыт и внутри слова; `qWeRtYui` скрыт везде.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-history.test.ts test/unit/masking-engine.test.ts test/contract/masking-engine.test.ts test/contract/masking-link.test.ts --repeats 9` exit 0 · mac - · d96b3cdaf9f3e382db28778dbc79ecfd5579a98d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-history.test.ts test/unit/masking-engine.test.ts test/contract/masking-engine.test.ts test/contract/masking-link.test.ts --repeats 9` exit 0 · mac - · 08f714918918044d32b800ae07cdd9c5cd2565df
- [x] Test: выделенный «Mask» текст из двух символов скрыт как слово.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-history.test.ts test/unit/masking-engine.test.ts test/contract/masking-engine.test.ts test/contract/masking-link.test.ts --repeats 9` exit 0 · mac - · d96b3cdaf9f3e382db28778dbc79ecfd5579a98d
- [x] Test: сохранённая таблица с паролем `b` даёт читаемый текст.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-history.test.ts test/unit/masking-engine.test.ts test/contract/masking-engine.test.ts test/contract/masking-link.test.ts --repeats 9` exit 0 · mac - · d96b3cdaf9f3e382db28778dbc79ecfd5579a98d
- [x] `docs/features/masking.md` называет правило. Mutant-ы красные.
  - evidence: commit pass · short passwords and plain words of the Masking table leave the text around them alone · - - · d96b3cdaf9f3e382db28778dbc79ecfd5579a98d
  - evidence: commit pass · judge a secret of the table without its closing marks · - - · 08f714918918044d32b800ae07cdd9c5cd2565df
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3355 · - - · d9960f25aaf19c349e4cd7a2e54e63dd65c1eb1f

## Где в коде

- `src/main/agent/session/masking.ts`, `src/main/agent/client-events.ts`

## Итог

На Linked machine короткий пароль и обычное слово, однажды стоявшее на месте пароля, больше не меняют остальной текст.

**Решения.**

- Правило выбирает функция `reach` в `src/main/agent/session/masking.ts`: не искать, искать целым словом, искать в любом месте. Она смотрит на
  тип и вид значения при чтении таблицы, поэтому старые файлы читаются правильно без правки.
- **Знаки на конце.** Detector забирает в значение закрывающий обратный апостроф, запятую, точку или скобку. `reach` судит о пароле, ключе и
  token-е без них, а ищет значение таким, как оно записано. `!`, `?` и `*` отбрасываются только после обратного апострофа: пароль ими
  кончается чаще, чем предложение с паролем. Скрытое вручную и другие типы судятся целиком.
- **Слово из одних заглавных** (`PASSWORD` из `curl -u USER:PASSWORD`) читается как слово. `qWeRtYui` скрыт везде.
- **`SECRET` от восьми символов ищется в любом месте, как раньше.** Правила «любой длины целым словом» и «более длинные в любом месте» здесь
  расходятся. Целым словом скрытое вручную `Nightjar` открылось бы в `mcp__Nightjar`, а это закреплено прежними test-ами.
- **`--token` даёт тип `TOKEN`, а не `SECRET`.** Иначе `test-а` не отличить от скрытого вручную, и слово осталось бы заменённым. Скрывается
  то же самое, меняется имя placeholder-а.
- **Обратный апостроф.** Detector принимал за пароль конец `` `mysql -p` `` и `` `curl -u bob:` ``. Теперь не принимает; пароль из других знаков
  скрыт, как раньше.
- **Правило от четырёх до семи символов действует на все типы.** Слово клиента `Orion` из таблицы в `OrionClient` теперь видно; detector своих
  слов тоже ищет только целое слово. Короче четырёх (`US`, `db`) — тоже целым словом.

**Что ещё ищет по таблице.** История, Subagents, заголовки, поиск, Binding, карточки и живые события идут через `HistoryMasker`. Живой текст
уходит целыми строками с отставанием на строку, поэтому символ после значения уже известен. Cache по `basis` живёт в памяти процесса.
`longValueBegan` ищет первую строку многострочного значения подстрокой: короткая первая строка только задерживает текст, не портит его.

**Что остаётся.** Слово после `--secret`, `--api-key` или в `API_KEY=` получает тип `SECRET` и ищется в остальном тексте: короче восьми символов
— целым словом. То же со словом, которое прежняя версия записала из `--token` как `SECRET`: в старой таблице оно по-прежнему заменяется. «Mask» на значении, которое detector
уже записал, оставляет прежний placeholder, и такое короткое значение в тексте не ищется.

Проверка: `--repeats 9` на четырёх файлах, все файлы test-ов Masking, lint и typecheck — exit 0. 68 mutant-ов, все красные. gate fast не
запускался: полный run делает CI. Windows здесь не проверялась.
