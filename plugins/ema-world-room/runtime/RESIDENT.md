# Resident room · visiting a running Actor

[UseEma](../../use-ema/src/services/actor-host.ts) hosts the companion. [Actor](../../../packages/ema-actor/src/session.ts) owns the session.
In [`@penguinharness/ema-world-room-hd0`](../../ema-world-room-hd0/README.md), the
[resident](../../ema-world-room-hd0/resident/service.mjs) saves the scene with the observation clock.
[HD0World](../../ema-world-room-hd0/runtime/world.mjs) advances the
[home](../../ema-world-room-hd0/runtime/scene.mjs) and returns action results.
Room shows the home and carries the choices of the visiting page. Opening a
viewer starts neither a second Actor nor another writer.

## Open the right room

Use the [paired workbench](../README.md#live-rooms-on-penguin-desktop) for
a live visit. The launcher checks the project, resident and paired files.
An appearance file, a name or a browser-generated client ID cannot
choose a resident. A room opened from files is a foreground scene; the
[local lab](README.md) is a rehearsal, not evidence of a visit.

- **Local** (`--host @actor`): the owned child uses IPC to the running host.
  There is no SSH fallback and no remote book collection.
- **Remote**: use the configured SSH alias. The resident and archive stay
  on their original host. Update Room, the pairing service and UseEma
  together. Check the [installed relay](../../../docs/reference/migration.md#升级配对房间)
  on the original host. Read-only subscriptions are separate
  from the [`room-v2` interaction stream](../../ema-world-room-hd0/src/room-wire.ts).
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

The resident's [journal](../../ema-world-room-hd0/resident/journal.mjs) is the only
writer of `state/trajectory.sqlite`, independent of the checkpoint in
`state/writer.sqlite` and persona memory. Each action has an id.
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
For the [journal fixtures](../../ema-world-room-hd0/tests/memory-trajectory.check.mjs)
and [Room projection and privacy checks](tests/trajectory.test.mjs), run from
the repository root:

```sh
node --test plugins/ema-world-room-hd0/tests/memory-trajectory.check.mjs plugins/ema-world-room/runtime/tests/trajectory.test.mjs
```

## Visiting and calling

**Watching isn't visiting.** In a paired Studio room with visits enabled,
press **C** → **实况与调试** → **来访设置**. The pairing sets the limits.
On this page, you decide what to share, whether to invite conversation
and whether to allow gestures. You can share your activity without having
permission to use the tea set.

- **共享现场** shares your current activity where authorized. With separate
  permission, local weather can be shared nearby. Typing does not turn
  either off.
- **允许主动搭话** lets the resident speak first. You can listen without
  sharing your activity, or share it without inviting a conversation.
- **允许主动动作** lets her choose from gestures possible here and now.
  Changing seats withdraws a hug at the old seat, not permission to talk.
  Your cup doesn't occupy her hands. If she is holding a book herself,
  she can nod but cannot wave.
- **暂时忙** or a draft in the open composer pauses unsolicited speech and
  gestures. The original page checks when each permission last began.
  Turning it off and back on cannot revive an earlier reply.

Choose **开始来访** to enter. Walking, taking a seat, using a household
item or sending a message with the scene can also begin a visit. Opening
the menu, drafting a message, calling or moving a book doesn't.

Outside the composer, press **E** to call the resident. Even without
Studio chat a shared room can support calls and book moves. The latest
call invites at most one reply, not a conversation or permission to touch
you. Sending **放开我** stops contact locally even if delivery fails.
Contact stays blocked until you explicitly allow it again with **可以靠近了**
in a message with the scene. A read-only viewer can't call or move books.

**离开** ends the visit but keeps the view. Losing focus or the connection
is not a farewell. Returning to the foreground or choosing **重新连接**
resumes watching, not the previous visit.

## What a receipt proves

The [home](../../../docs/reference/world.md#行动与回执) confirms a sip
of tea, a book placement or an arrival. You can drink without sharing.
The resident can witness the sip only if you share nearby from the
request through confirmation. Sharing later cannot reveal a private sip.

On a writable shelf, select an accessible book and choose **挪这本书** →
**放床头柜**. The home checks where the book is, whether it is free and
whether there is space. A change in the cup or a lack of permission to
use the tea set does not prevent a book move. Seeing an empty spot does
not tell the resident who moved the book.

Reading together takes agreement to this invitation, both participants
in place and the same book open. Turning a page doesn't cancel a pending
invitation. Changing the book or leaving the seat does.

The [original page](../../../docs/reference/perception.md#回应与呈现)
confirms each line and gesture separately. If the caption appears but the
nod doesn't, only the line was shown. A complete caption proves neither
hearing nor reading. A lost or replaced connection drops unconfirmed
replies. They are not recorded as failures or replayed on a different page.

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

In the [action map](scene/action-map.mjs), `nearestTarget` accepts hits
with metric distance and an occlusion cutoff. `actionsFor` returns bounded
choices; `confirmAction` routes one valid target + choice through explicit
ports. It cannot invoke chat, call, a key binding, arbitrary code or camera.
Pointer picking uses this same interface on release after a <=4 px tap.
Existing multi-channel touch controls own their own press and release.

A future XR adapter can supply a controller ray, draw choices in a spatial
panel and confirm an action on trigger release. Cancel on lost tracking,
leave headset transforms to the XR runtime and never feed a preview cut
to a tracked eye. This is an interface boundary, not a running XR session.
