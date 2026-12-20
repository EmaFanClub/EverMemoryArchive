# Resident room · an observed place, not a quest

This is an extension for an existing isolated EMA life host, not a new package
or a second controller of the player's save. The service is
the single writer. Presence of an observer is not an event for the resident.

## Boundary

* The model receives a map, an occupied place, a hand, nearby spines and
  their availability, a revision, the current reading position and the actions
  available now. Only the last line on the last spread can indicate end of
  text. No inference about enjoyment, understanding or a desire to switch follows.
* The headless host binds one typed action to that observation. No action can
  name a URL, script, other actor, coordinates, chat or an unobserved title.
  The same offer is checked again before effects. One scheduled turn is one
  decision, not a plan that runs until a desired outcome.
* Reading and places are independent. A move between seats preserves the
  open spread; leaving a seat can close the book without returning it.
  Taking, reading and putting down are separate. The current hand, arrangement,
  page, line, reading clock, last-page flag and next wake survive a restart.
  A closed book does not expose its lines. An edition mismatch is not consent
  to transfer a bookmark to another text.
* The 11 authored volumes come from the shipped room text, never a runtime
  replacement book or browser data. The existing online catalog is a separate
  screen action, not the physical shelf. Taking or shelving does not fetch a page.
* The SSH reader outputs only bounded scalar state, public edition indices,
  layout and revision. Public page text is looked up locally with a version check.
  It never forwards actual remote prose, notes, URLs, history, or prompts.
  The viewer may interpolate only two adjacent decisions while connected.
  It never advances a page, modifies the user's local room, or pays for a turn.

## Short memory in the independent resident

The scene describes what is possible. An optional `wish` beside a normal
action describes what the resident herself would like to remember, not an
instruction for the host. There is no goal runner, due time, reward, completion
flag, hidden retry, or extra turn. Omission is normal. No past dream or
intention is fabricated from a bookmark during migration.

* `wish: {text, book? | place?}` can bind one short line to a visible physical
  book or a known place. A free thought can instead surface during a lull.
  An exposed `onMind` key can be used as `ref` to change or release a thought.
  No arbitrary object ID, unobserved spine, tool or action is accepted as a cue.
* `paused` is a separate fact. An interrupted reading can supply a page and
  line, not a verdict about the book. Leaving a screen means that a tab was
  open, not that a video was watched. Resuming the same edition retires that
  pause. Switching seats without pausing does not create one. Intentionally
  ending an activity with `wish: {drop: true}` suppresses the interruption.
  Forgetting never clears bookmarks or moves an object.
* Thoughts can surface in quiet moments or when an association reappears.
  Polling, previewing a scene and unsuccessful actions cannot consume them.
  Exposure does not refresh their age. At most three wishes (under 24 h)
  and two pauses (under 12 h) survive; these are bounds, not wake times.
* The single writer saves the small map in `resume.json` alongside the action.
  Only the resident's private decision input can contain `onMind`. It is not
  a public timeline, chat, reader note, or data for the renderer. The service
  does not publish these lines in `now.json`, and uses no extra model call.

## Host integration

The single writer now lives in [EMA Runtime](../../../packages/ema/runtime/README.md).
The room is a client, not the life scheduler. Do not start a new owner on
open, install or refresh. Life, its offline checks and the optional Penguin
adapter have moved out of the room. Paths beginning with life/ below are
relative to packages/ema/runtime for source checks, or the independent
image root for deployed code. The UI does not own an installed identity,
book cache, cross-world grants, browser credentials or the actor ledger.

Run pnpm test:life at the repository root for the isolated, synthetic
resume check. Checks that require a shelf use a disposable LIFE_SHELF.

Serve the local viewer with node start.mjs --sakana <configured-SSH-alias>
--assets <local-Assets-directory>. Do not pass chat, cue or book bindings.
The observer works without a display on the life host. The local lab still
works independently when --sakana is omitted.

For the pinned local home, set EMA_ROOM_VISIT_FILE to the owner's existing
private visit file and add --together. Without this explicit flag the viewer
remains read-only. Never distribute this file, the URL or room/model assets.

In the full room: WASD to walk, E for a local call, O → 书架 for books, Enter
for live status, C → 回到实况 to end staging. Only the book buttons marked
共享 can submit a placement. A local pair scene is neither a decision nor a
memory. No sensor, chat, model, schedule or external browser access is added.
The single resident writer accepts a typed, versioned move on its private
local socket. Do not retry lost replies. Confirm from subsequent observations.
Actual placements are distinct from the resident's prior observations: the
planner sees only nearby differences, not the layout counter or a move log.
Use life/check_perception.py on disposable data, never move a real book as
a health check. An occupied sofa requires the new reader on rollback.


## Trajectory Inspector

In the owner's full room, open C → 生活轨迹. This list is independent of
本页时间线 and of 复制诊断. Closing the room does not pause the resident
or collection; opening history never sends her a message or a wake-up. Use
刷新最新 to reread the latest attempts and 更早 to page backwards. The live
room may change between the start of an attempt and its receipt. A planned
time is not a guarantee, especially with an end-of-spread trigger.

The resident is the only writer of state/trajectory.sqlite, independent of
resume.json, book placement and persona memory. One Life.decide attempt has
one id (not the successful decision revision). Checkpoints mark reservation,
observation before the planner, the selected command before execution and
the resulting state after persistence. A loss of service leaves the result
unconfirmed; startup marks unfinished rows interrupted, without replay. An
unavailable recorder must not prevent an action. No synthetic backfill.

- 感知: only the local observations offered, including visible book ids,
  changes and input counts. No global layout or visitor move history.
- 想起: only offered short-lived associations (kind, catalogue id, place,
  page/row, structured follow-up) and whether an earlier note was supplied.
  No private wording; absence of a link does not mean rejection.
- 决定: selected command and timing, not inner reasoning.
- 执行: resulting location, activity, held item, revision, next check and
  bounded fault/status codes. Not a claim about a local animation.

The rolling 30-day window uses the attempt start time. Reads exclude expired
rows immediately. The writer prunes on startup and about once per minute
while running. The owner-only bridge fetches 10 rows at a time by id with
a fixed read-only helper. No raw planner output, page text, comments, chat,
URLs, external titles or personal configuration. No browser storage.
Run python -B life/check_trajectory.py with a disposable shelf fixture and
node --test tests/trajectory.test.mjs for projection and privacy checks.

## Contact: presence and attention (P0 / P1)

Opening the room or inspecting history does not announce an arrival. Walk
or choose your own seat. In live projection, a stable near/adjacent cue can
be offered at the resident's next scheduled decision. The client computes
range, occlusion, direction and distinct occupied seats locally; it sends
no player pose, pixels, microphone, chat, or camera data. Later renewals
are ephemeral (25 s lease). A cue is not proof of recognition.

E / 叫鱼鱼 requests one decision about attention and optional speech. It is not the old come
animation, an instruction to move, or a chat message. There is no response
script or fallback animation. The same adapter chooses stay/glance/listen;
only listen can hold reading briefly. The call is independently reserved
against the same daily cap with a 45 s cooldown, no automatic retries and
no autonomous schedule replacement. The normal planner may also choose a
focus when a visitor is nearby. A hidden/disconnected page loses its lease.
Local pair choreography is never a sensor. E / 叫鱼鱼 still reaches the
resident during a local pair action as a voice cue (an enum, not audio)
at the current **server** revision. No staged position, automatic near
signal, scripted reaction or shown receipt is sent. The reply is visible
as text with a trajectory number. C → 回到实况 is optional. Scripted debug
timelines, hidden tabs and stale feeds cannot initiate a call.

A cold open or return to the tab may have no first observation yet. An
explicit E during connecting can wait up to seven seconds for that same
visible visit. Esc, hiding, switching the scene or a failed feed cancels
it. Never send after expiry, call automatically on reconnect, or retry a
dispatched call. A fresh server revision with an unapplied pose allows
voice only; reference frames never authorize a call.

The call button estimates the cooldown from dispatch, not from the end of
the pose. During that interval E recalls the last choice and any verified
render receipt locally. It does not call again, repeat an animation, or
send when the timer expires. Only if the server reports a cooldown with
no local receipt can the room consult one Inspector page, never a model.
The server remains authoritative; no automatic retries or browser storage.

Inspector distinguishes contact in the actual input, structured attention
choice and a separate post-render acknowledgement from the initiating
viewer. The acknowledgement does not prove the human saw the frame or
that a model has subjective awareness. Past rows are never replayed.
Run python -B life/check_contact.py, life/check_adapter.py and
node --test tests/contact.test.mjs with disposable fixtures, not live calls.

## Optional Workbench text channel

Add --studio-chat to an explicitly pinned --sakana <ssh-alias> --together
visit only for its owner. This is write access to sakana-kawaii's existing
EMA Studio conversation (default_project), not a sandbox or a new persona.
Enter opens the composer; Enter sends, Shift+Enter inserts a new line and
Esc keeps the draft in the tab. E remains an independent call. A listen
can follow an approach or a change of seat, but chat never extends a gaze
or supplies a fabricated reaction, even during a local rehearsal.

Only an explicit send invokes the existing host-side Penguin client. The
room sends just the submitted text, without coordinates, room history or
drafts. No microphone, development Chat binding, QQ delivery, automatic
retry or chat transcript in the resident Inspector. The room shows this
tab's messages; Studio retains the canonical conversation. If delivery
is uncertain, check Studio before sending again. Omit --studio-chat to
restore the read-only status button without changing Studio history.

## Typed interruption and optional voice

In an owner Studio visit, the voice switch is off on every page load. It
enables only new speech in this tab. No microphone. MiniMax usage is billed
separately from the autonomous model budget. Studio speech uses an existing
companion message id; actions alone, drafts and user messages are not TTS
inputs. The browser can spend a short-lived one-use ticket for its own turn
only. There is no retry; stopping playback may not stop provider billing.

Typing ducks the current voice. Enter fades it out, including any pending
decode, and commits the input. During a Studio request, additions (480
characters total) merge into one follow-up after confirmed delivery; an
uncertain delivery stops the sequence. Earlier text remains visible, but
only the newest eligible reply is spoken. The room uses measured output
levels for the mouth, not the length of subtitles. A hidden tab cancels
pending audio and cannot replay it on return.

A live visitor near her on a regular decision, or an explicit E call, can
elicit one optional publicLine (up to 48 characters), independent of the
three focus choices. No extra polling inference, no invented listener
reaction, no speech if the lease ends or the context is stale. This aside
is transient, marked 鱼鱼 · 房间, and is not silently injected into Studio.
The same EMA voice adapter can read it only with output enabled. The
Inspector records an affirmative wantsSpeech bit, not the text or proof
of playback. A scheduled action, an E judgement and a Studio message
remain distinct. Test with node --test tests/duplex.test.mjs and the
disposable Python contact/adapter checks, not a live call.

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
