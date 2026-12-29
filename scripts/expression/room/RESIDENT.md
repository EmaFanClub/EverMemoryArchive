# Resident room · visiting a running Actor

[UseEma](../../../packages/ema/runtime/README.md) owns the Actor Session and the
archive. World owns the home, its clock and the actual results of actions.
Room shows the home and carries the choices of the visiting page. Opening
a viewer starts neither a second Actor nor another writer.

## Open the right room

Use the [paired workbench](../../../packages/ema-world-room/README.md) for
a live visit. The launcher checks the project, resident and installed
assets. An appearance file, a name or a browser-generated client ID cannot
choose a resident. A room opened from files is a foreground scene; the
[local lab](README.md) is a rehearsal, not evidence of a visit.

- **Local** (`--host @actor`): the owned child uses IPC to the running host.
  There is no SSH fallback and no remote book collection.
- **Remote**: use the configured SSH alias. The resident and archive stay
  on their original host. Update Room, the pairing service and UseEma
  together. Check the [installed relay](../../../docs/reference/migration.md#升级配对房间)
  on the original host. Read-only subscriptions are separate
  from the [`encounter-v1` interaction stream](../../../packages/ema/src/worlds/room-wire.ts).
  Moving a book uses that same interaction stream, not a separate SSH
  command. A picture alone is not a successful interaction check.

Keep visit files, entry URLs, credentials and personal assets private.
Use `pnpm test:runtime` and `pnpm test:room` from the repository root
with isolated fixtures. Do not call a live resident or move a real book
to test the connection.

## What the resident can see

Each page receives a view of the home over its [live connection](../../../docs/reference/boot.md#打开与关闭房间).
Watching does not claim the interaction or report a visit. If another
page takes over, this page keeps the public view but receives no more
private replies. A page ID, a nickname or a matching avatar is not proof
of identity.

During a visit the page computes proximity locally and reports relative
position, availability and current choices. It sends no camera image,
coordinates, microphone input or draft text in this report. The resident
can see a shared activity such as reading, not the visitor's book text.

The resident's own open page is different. World supplies the current
reading position and visible text. A move between seats can preserve the
spread. Taking, opening and returning a book are separate actions. A
bookmark records progress, not enjoyment. A different edition cannot
inherit a position by title alone. Public shelf search, opening an excerpt
and telling someone about it are [separate choices](../../../docs/reference/world.md#公共书架).

[Attention](../../../docs/reference/attention.md) decides when to present
an observation to the [same Actor Session](../../../docs/reference/actor.md).
A witnessed change is not an incoming message. The Actor may continue
reading, speak, act, or do nothing. The home rechecks its own actions;
the renderer confirms only what it actually displayed.

## Trajectory Inspector

In the owner's remote shared room, open **C** → **生活轨迹**. This list is independent of
本页时间线 and of 复制诊断. Closing the room does not pause the resident
or collection; opening history never sends her a message or a wake-up. Use
刷新最新 to reread the latest attempts and 更早 to page backwards. The live
room may change between the start of an attempt and its receipt. A planned
time is not a guarantee, especially with an end-of-spread trigger.

The resident is the only writer of state/trajectory.sqlite, independent of
the checkpoint in state/writer.sqlite and persona memory. Each action has an id.
Each step refers to the first id of its turn. The journal records reservation,
observation, the selected command before execution and
the resulting state after persistence. A stored receipt survives interruption;
startup closes unfinished turns without replaying their actions. An
unconfirmed action is not treated as a success. No synthetic backfill.

- 感知: only the local observations offered, including visible book ids,
  changes and input counts. No global layout or visitor move history.
- 想起: only offered short-lived associations (kind, catalogue id, place,
  page/row, structured follow-up) and whether an earlier note was supplied.
  No private wording; absence of a link does not mean rejection.
- 决定: selected command and timing, not inner reasoning.
- 执行: resulting location, activity, held item, revision, next check and
  bounded fault/status codes. A home receipt does not prove that an
  animation was shown. Look for the separate gesture and caption results.

The rolling 30-day window uses the attempt start time. Reads exclude expired
rows immediately. The writer prunes on startup and about once per minute
while running. The owner-only bridge fetches 10 rows at a time by id with
a fixed read-only helper. No raw model output, page text, comments, chat,
URLs, external titles or personal configuration. No browser storage.
Use the disposable journal fixtures in the runtime test suite and
node --test tests/trajectory.test.mjs for projection and privacy checks.

## Visiting and calling

A read-only room has no interaction controls. A shared room without
Studio chat supports **E** and explicit book moves, not conversation.
Neither a call nor a move of a book announces a visit.

In a paired Studio room with visits enabled, press **C** → **实况与调试** → **来访设置**.
Set **共享现场**, **允许主动搭话** and **允许主动动作** independently.
Choose **开始来访** or move, take a seat, use a household item or send a message
with the scene to start a visit. Opening the menu or drafting a message
does not start one.

While visiting, **暂时忙** or a visible draft pauses unsolicited speech
and gestures without ending an existing share. Position and both
participants' activities determine which gestures are possible. A book or
phone in the resident's hands can prevent a wave or hug without stopping
a nod. If the resident chooses a permitted hug in Studio chat while
reading, she first closes the book and sets it down. That does not
return the book to the shelf.

Changing seats or turning off **共享现场** does not stop the
resident from speaking if you still welcome it. Turning off **允许主动搭话**
cancels the earlier invitation to speak, even if you turn it back on.

For example, the home can accept a sip of tea even with sharing off.
Only a change confirmed within the same continuous stretch of shared
proximity can become a sighting. Sitting down beside the resident
preserves that sighting, not permission for a hug at the old position.
Turning sharing back on cannot recover the earlier sip.

Press **E** outside the composer to call the resident by name. The
latest call invites at most one reply, not a standing conversation or
permission to touch you. **离开** ends the visit without closing the
viewer. Losing focus or the link is not a departure. Returning to the
foreground or choosing **重新连接** resumes observation. You can start
a new visit. No call, gesture or unfinished line is replayed.

## What a receipt proves

The [page events](../../../packages/ema/src/worlds/encounter.ts) separate
the current view, a call, a home request and a presentation receipt.
A `used` result belongs to the original home request. An `offer` is a
choice, not evidence of display. The originating page checks the
permission again and reports `result` separately for each gesture and
caption. A fully displayed caption is not proof of hearing or reading.

Moving a book and drinking tea both send `use`. The home answers `used`.
With a live bookshelf, select an accessible book on the shelf and choose
**挪这本书** → **放床头柜**. The home checks the layout and scene versions,
the book's position and the space at the destination. Success increments
`layout`. It works without sharing and does not identify the person who
moved the book. If you already share your activity, the resident may
still see you handling a book.

An invitation to read together is not an arrival. The other participant
must agree to that activity. Sharing the same book requires both people to
reach their seats. A change of book or position can cancel a pending
invitation; simply waiting does not count as agreement.

Never retry an uncertain operation or replay the last choice as a response.
See [the visit and receipt rules](../../../docs/reference/perception.md).

## Studio chat and optional voice

Use **Enter** to open the composer or submit a message. **Shift+Enter**
inserts a line break. Opening the composer, typing and calling do not
submit chat. The composer indicates whether the scene accompanies
the message. Turn off **共享现场** to send only the text. With visits
disabled this switch is under **房间连接**. A one-turn scene does not
authorize ongoing observation. The two proactive switches apply to
unsolicited speech and actions, not to responses to your own message.

Private chat is recorded separately from the visit and its display
receipts. Check a submitted turn under its original ID instead of
resending it. Recovering text does not authorize an action.

On a remote pairing with voice enabled, the browser may remember the
voice choice for this resident. Synthesis uses an eligible new reply or
in-room line, not a draft or a gesture. It can incur a separate provider
charge. Stopping playback may not stop billing. A hidden tab cancels
pending audio and does not replay it on return.

## Point at a target, then confirm an action

In the together room the compact dock keeps the real call and text
separate from **行动**. Pick a visible avatar or use 我 / 鱼鱼 / 一起 / 房间.
Only explicit commands launch a trip. Choosing a menu, a prop or the other
actor does not borrow the visitor's camera. Look closer and look at action
are explicit inserts; a first-person or free view stays independent.
A Studio message is never parsed as a staged instruction. The local
director is still distinct from the resident's real decisions.

The semantic surface is scene/action-map.mjs: nearestTarget accepts hits
with metric distance and an occlusion cutoff. actionsFor returns bounded
choices; confirmAction routes one valid target + choice through explicit
ports. It cannot invoke chat, call, a key binding, arbitrary code or camera.
Pointer picking uses this same interface on release after a <=4 px tap.
Existing multi-channel touch controls own their own press and release.

A future XR adapter can supply a controller ray, draw choices in a spatial
panel and confirm an action on trigger release. Cancel on lost tracking,
leave headset transforms to the XR runtime and never feed a preview cut
to a tracked eye. This is an interface boundary, not a running XR session.
