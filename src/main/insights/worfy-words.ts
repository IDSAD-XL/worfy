// The words worfy itself writes in its warnings and errors (worfy-insights ticket 02): those that stood in several texts of
// src/ on 2026-12-28, and those of the errors of Node. A Project or a branch may be called by one of them, `session` or
// `docs`: then the word of worfy must not vanish from the fingerprint of an error on that computer only (clean.ts). A
// word that is missing here costs no more than that; a word too many hides nothing less in the text of a Report,
// but for the words beside a document. The list takes part in the fingerprint: see FINGERPRINT_RULES before a change of it.
export const WORFY_WORDS: ReadonlySet<string> = new Set(
  (
    'absolute acceptance account action active add added address after again agent agents ai all already an and anew another answer answered answers ' +
    'any app applied apply approval archive archived are argument array as aside ask asked asks assistant at attached attention auth auto autopilot ' +
    'available awake away back background bash basic be before being bin binding both branch branches broken browser browsers build built busy but by ' +
    'bytes call calls came can cannot canvas card cards catalogue change changed changes characters chat check checked checks choose chosen claude ' +
    'client close closed closing code codex command comments commit compare completed config connect connected connection continue continued control ' +
    'conversation copies copy core cost could created cut data decide decision default defaults defined delete deleted demo denied dependency detail ' +
    'dev device devtools dialog did directory do docs documents does done draft drives during duty each earlier edit edited editor element empty end ' +
    'ended ending enoent entry environment epic epics error event every exe exist exists exit exited failed feature field file files first focus folder ' +
    'folders follow followed for forecast forget fork form found frame from full function gate gave get gh git github give given gives go goes going ' +
    'gone habits halt hand handoff hang harness has have held helper here history holds home host http https id idle if illegal image in inbox index ' +
    'inside install installed instead integration into introduction invalid is issues it item items iterable its itself jira journal journals json keep ' +
    'keeps kept key kind know known larger last later layout leads left let lies limits line link linked linking links list listed listen listener ' +
    'lists live load locked log login long longer look looked machine machines made mail main manual many map marked masked masking match may mcp ' +
    'memory message mind minutes missing mode model more most move moved moves ms must name named names navigate needs neither never new next no node ' +
    'none nor not note noted nothing notification notifications now nowhere null number observer of off old on once one only open opened operation or ' +
    'orchestrator origin other out output outside over own owner page pairing part passed password patch path pause paused permission permitted picture ' +
    'pinned pipe pipeline place placeholders plan plugin policy pr preset press printed process processes product profile profiles program project ' +
    'projects prompt properties proposal proposed prototype prototypes pull put question queue quit quits quitting reach read reading reads reason ' +
    'record ref refused refusing registered registry release remove removed removes renderer report reported repositories repository request requests ' +
    'resource restart result results return review root row rules run running runs save saved schedule scheduled scheduler schedules schema screen sdk ' +
    'search secrets see selector send sent server servers service session sessions set settings shape shell shells show shown shows sign since site ' +
    'sleep so socket something source space stages stand start started starting starts state states status stay stays stderr stdio step still stop ' +
    'stopped store stores story string subscriber such syntax table take taken takes tasks tell terminal terminals text than that the their them then ' +
    'there they this those thread threw ticket tickets time timed timeline title to token told too tools topic topics transcript trash try turn type ' +
    'typed unattended under undo unexpected unknown unlink unlinked unsaved until up update usage use user valid value values vendor version versions ' +
    'view wait waiting waits was watch watched watcher watching wave webview were what when where whether which while window windows with within ' +
    'without word worfy work worker workflow works worktree worktrees would write written wrote yet you your'
  ).split(' '),
)
