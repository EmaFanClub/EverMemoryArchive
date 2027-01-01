# Local room lab · HD0 / Snow

This is the desktop renderer and interaction lab for the [Room workbench](../README.md).
It is not a separate npm package, a VRChat client, or an always-on service.
The simulated scene does not prove that a persona read a book or watched a video.
For a live visit to the [HD0 home](../../ema-world-room-hd0/README.md),
see [pairing, controls and receipts](RESIDENT.md).

## From a checkout

Use Node 24 (as in CI) and the workspace pnpm version. Run these commands
from the repository root. The `lab:room` script runs [start.mjs](start.mjs)
in `plugins/ema-world-room/runtime`.

```sh
pnpm install --frozen-lockfile
pnpm --filter "@penguinharness/ema-world-room^..." run build
pnpm typecheck:room
pnpm test:room
pnpm lab:room --check
```

These checks require **no personal assets**. With `EMA_ROOM_ASSETS` unset,
`pnpm lab:room --check` validates the build and exits without starting a server.
To use an existing HD0 file, see [Room’s local import](../README.md#open-hd0-locally).
The optional developer lab uses a Unity directory instead. Point
`--assets` (or `EMA_ROOM_ASSETS`) at an existing, separately licensed Unity
**Assets** folder containing both `HashidaWorks/HD0/` and
`Yume Yoi Sakura/Snow/`. Do not copy the Unity project into Git.

```sh
pnpm lab:room --check --assets ASSETS_DIRECTORY
pnpm lab:room --assets ASSETS_DIRECTORY --open
```

The asset-backed check parses the room and two Snow avatars, samples both
skeletons in all six activities and exits. The regular command serves a
loopback-only URL. On Windows `--open` opens a browser; elsewhere use the local
URL printed in that terminal. Do not share the URL. Stop with Ctrl+C.

WASD moves, V changes camera, E calls the companion. Use the activity menu
to read, sit by the TV, play, browse, wash or rest. TV and browsing wait for
an explicit browser tab selection. Stop sharing in the room or browser.
The room does not read cookies or open a logged-in session on its own.

Use **物件 / O → 沙发** or click the sofa. Choose 我 or Astra and a free
side, or bring both over with 各坐一边 / 靠在一起. Once seated, each person
can rest, watch the window, nap, or read a different available book from
the table. Click a title for its spread. Moving closer does not merge
activities or turn anyone's pages. Hold a cushion, put it behind your
back to free your hands, or pass it to the other person. Cover one lap
or both with the same throw. 起身 (or WASD for the player) returns only
that person's cushion and throw, **not** their book. For a shared book, use the shelf controls below.

**膝枕** is directional: 她枕着我 means actor 1 rests on actor 0; 我枕着她
reverses the roles. Both buttons also work before sitting. Once settled,
use 摸头 / 一次、保持、持续、收手 or the same interaction dock. The outside
hand can keep a book open. A role swap first releases the hand, rolls the
sleeper upright, and only then changes roles. The new sleeper's volume is
returned with its page saved. 坐起来 keeps both on the sofa. The throw
follows the sleeper temporarily, then restores its earlier arrangement.

### Activities and places (v2)

**物件 / O → 随身** lets either person choose a destination independently of
reading or listening. From the sofa, 带书换地方 selects the same reader.
Use 床上 to sit on the mattress (not the separate shared sleep scene), 书桌
for the desk, 沙发 to return, 起身 or WASD to walk. A book takes priority
over a game controller at the desk. Selecting 书桌 alone does not start
a game: use 玩游戏 explicitly (the old G shortcut still combines both). Close it with 合书放回 to release the
loan. The turntable keeps its own clock, volume and position in the room.
Changing seats never starts playback. An attention switch isn't a second
player: 不听了 changes the listener, 暂停 stops the shared record.

The actor owns the loan, spread, in-flight page turn and listening flag.
A place supplies a support frame and local constraints (e.g., an occupied
lap); it never allocates another book. Finish a turn, fold, carry one-handed,
then reopen on settling, including when the route is changed. This is live
session state. Only shelf positions, progress and ribbons persist on reload.
Distinct full-body activities such as shared reading or sleep can still end
a personal read. They remain under activityCatalog()/activitySnapshot().


The room exports a serializable activity catalogue and a projection of the
live scene. This is a manual interface, not a policy or a list of scripted
combinations. The projection contains ids, roles, phases and concrete
reservations, never page text, local paths, audio data or renderer nodes.

| Category | Layer | Examples / ownership |
| --- | --- | --- |
| rest | focus | idle, window, nap — one focus per person |
| reading | focus / prop | read or carry — a physical book, a spread and normally two hands |
| game | focus | playing reserves the hands; choosing a chair does not start a game |
| music | sound + attention | one record transport; independent listeners |
| company | posture + gesture | lean or pillow; stroke uses the host's inside hand |
| furnishing | prop + cover | lap/back cushions and a single shared throw |

Read the [scene entry](scene/entry.mjs) exports activityDefinitions and activeActivities(state)
rather than scraping the menu. Use perform(state, command) and step as for
other room actions. Body indices are not seat indices. Example commands:
activity:task:0:read, activity:next:0, activity:pin:0, activity:listen:0,
activity:go:0:bed, activity:go:0:desk, activity:go:0:sofa. Wait for arrival
after each move. Use personalSnapshot(state).people for controls and
activeActivities(state).locations for locations. Older sofa:task/next/listen
commands still work as seated shortcuts. For instance:
sofa:task:0:read, sofa:pillow:1, sofa:pat:1:stay, sofa:next:0,
sofa:pat:1:still, sofa:pat:1:stop, sofa:rise. Wait for the pillow phase
resting before touching. The listener switch sofa:listen:0 only changes
attention. The browser starts/resumes the existing turntable from user
input; its clock never advances just because a person is sitting. Pausing the record
does not clear the reader, their bookmark or their hand. Keep new
activities in the registry by resource, not per combination of gestures.

### Joining an activity without restarting it

In **O → 随身**, choose **Astra → 沙发 → 读书**, then **我 → 加入共读**.
From the first reader's tab, **一起看这本** requests the same visit. Each
reader can turn pages and set a bookmark. Try **暂时离开** to do something
else, then **重新加入** when ready. Or choose **倒水再回来** for just that
person. Switch to the other person during the trip and turn the page.
Both see the new spread on return. Swap who gets up, or move to the bed
while the other person is out. On the dock **B** joins a seated reader,
steps away or offers a return, and **Page Up / Page Down** turn the open
book. The bookcase's explicit pickup and enlarged stand view remain
separate. **一起 → 读书** starts on the sofa for an available volume.

An activity has one continuing resource and independent participation.
The first reader is not a permanent leader. The book, in-flight turn and
loan move together into the remaining reader's hands before the other
person stands up. Nobody saves a second paused copy. A solo reader can
still park the book using the personal lifecycle below. No timers simulate
reading progress or decide what a person should do next.

- `activity:join:0[:read]` accepts an existing activity. A visit changes
  membership only on arrival. A conflicting loan must be put down first.
  `activity:leave:0` leaves a return invitation; `activity:rejoin:0` follows
  the remaining participant to the current supported location.
- `activity:break:1` uses the same registered water trip and completion
  ticket as a solo break. Only that completion requests a return.
  `activity:cancel:1` does not undo a pickup; return a held glass before
  joining again. A separately requested drink never implies a return.
- `activity:exit:0` leaves the other person doing their own thing without
  a pending return. Ending the last focus invalidates the invitation.
  `life:end` closes a together-menu activity for both participants.
- `sharedSnapshot(state)` and `activeActivities(state).shared` expose a
  room-local serial, kind, place, actual members, current holder, absent
  participant, transition and live progress, not a copy of either actor.
  Use `personalSnapshot` for the shared visible spread and ribbon. The
  planner sees one loan and two hand reservations during a co-read.
- Supported visits: read (sofa/bed), listen (seated), look out (sofa) and
  game (desk). The together-menu read, game, TV and web sessions also
  support visits. Joining does not start audio, request capture, pick a
  browser tab or replace the game world. Sleep and wash have separate personal
  clocks (below). Membership is in the running room, not a new saved profile.

### Room time and tentative plans

Use **C → 作息** for the local inspector, or append `#debug` to the room
URL to start at **4×** with the inspector pinned. A normal visit starts at
**1×**, with no persistent schedule overlay. Only this tab is affected.

- **1× / 2× / 4× / 8×** repeat the ordinary simulation step, not one giant
  physics step. Moving with the keyboard temporarily restores 1×. Audio,
  browser media and network clocks are not sped up.
- **下一步** runs at 8× until either person's observed activity or phase
  changes, then returns to 1×. It also stops on steering, a second press or
  60 simulated seconds. A sleeping person does not have to wake to test this.
- **关闭并恢复 1×** unpins and resets the rate. The header is time since room
  start, not a wall-clock appointment. Recent rows describe elapsed episodes.

`rhythmSnapshot(s)` is a detached view for the inspector and future answers
or operator views. Each person has an observed activity, phase and duration;
`next` describes an explicit command already in progress, e.g. returning after
a water trip. `tentative` is optional, not a commitment. The last eight
observed episodes per person (at least 0.25 s) stay in memory. No chat text,
page content, local times, media identifiers or account data are copied.

A future planner can call
`setRhythmIntent(s, 1, { id: "read", earliestIn: 5, latestIn: 45 })`
using relative room seconds. Either bound can be omitted; replace it freely or
pass `null` to withdraw it. The hint disappears on actual activity or expiry.
It never schedules, starts, interrupts or resumes a task. There is no planner,
backend sync, forced timetable or extra model call in this inspector.

### Leaving something for the other person

Open **O → 家里**. Use **冰箱留言** (F01) to choose either magnet and who
will walk to the fridge. **贴上去** accepts up to 32 Unicode code points.
The actor walks, turns and reaches before the paper is attached. The other
person can check it, undo that mark, or take down the paper and magnet
together. An occupied spot cannot be overwritten. **停下** before contact
cancels the trip. Selecting the note also frames its actual writing on the
lower fridge door. No chat or autonomous action is triggered.

**分区灯光** controls the reading lamp (D05), entry, kitchen ceiling,
bathroom and balcony (J01–05, J07) and independent counter light (F22).
Use the name to look closer, then choose off, low or bright. The three
entry switches toggle entry, kitchen and reading lamp from top to bottom.
The other bedside controls remain under **床头**. These are local lights,
not a screen tint or an automatic schedule.

`requestMemo(s, {actor, slot, op, text})` requests a trip. `actor` and `slot`
are 0/1; `op` is `post`, `done`, `open` or `remove`. Read after contact:
`homeSnapshot(s)` exposes light levels, authorship and checks, never the
words. `readMemo(s, slot)` returns the words explicitly. Use
`perform(s, "home:light:floor:1")` with `floor`, `entry`, `kitchen`,
`bath`, `balcony` or `counter` and `0`, `1`, `2` or `toggle`.
The browser keeps the two posted texts and six settings in separate
`hd0.home.v1.*` keys for this origin, not an account or a remote memory.
Rehearsals neither load these keys nor change them. The simulation has
no recurring task to read a note, visit the fridge or switch off lights.

### Cooking for two

**O → 家里 → 做饭** lets either person cook tomato rice. The person
waiting on the sofa can keep reading or listening. When the food arrives
they finish the current page turn, put down their book and accept a bowl.
**接着看书** retrieves that volume at its saved spread if still available.

This first recipe stages rice and stock in the small saucepan, plus the
three slices already on HD0's board. Cook on the original 880 mm counter and
886 mm glass hob. A two-step wooden stool is a solid obstacle from the aisle.
The cook plants both feet before opening the pot, parks both bowls in separate
holders, steps down empty-handed and collects the bowls at floor level.
Cancelling cuts heat immediately and backs down from the current contact
phase before releasing keyboard control. The tea station is independent. The lid, handle, pan and tomato meshes come from the local
room at runtime. The ladle, two glazed bowls, spoons and side trays are
additional props. Neither the source scene nor the avatar is modified.

Use `meal:cook:1` for Astra or `meal:cook:0` for the player. `meal:manual:1`
or `meal:manual:0` waits for `meal:bite:0`, `meal:bite:1` or `meal:bite:both`
once seated. `meal:slow` completes any current bites, `meal:auto` continues
the remainder. `meal:pause` stops heating; `meal:resume` continues in place.
Move or cancel to release the service. `mealSnapshot(s)` is a detached,
page-local view. Eight spoonfuls are conserved across the pot, bowls and
completed bites. `meal:read` resumes the waiting reader after dinner.
The table stays as it was until an explicit cleanup. No pantry inventory,
automatic mealtimes or remote actions.

### After dinner

At **家里 → 餐后清理**, choose **我洗碗** or **Astra 洗碗**. Toggle
**一起收拾，另一位擦桌** first to split the work. `meal:wash:0/1` (one
actor) and `meal:team:0/1` (washer plus the other actor wiping the two sofa
caddies) reuse the served pieces, not new copies. The washer can be either
diner. A solo washer wipes after coming down; a seated reader may keep reading
or resume the saved spread via `meal:read`. Busy readers are not drafted.

The sink steps extend only after arrival; the low drinking station retracts
without moving served tea or spending drinking water. Both bowl-and-spoon sets
park before climbing. Scrub with the HD0 sponge, rinse under the pull-out
sprayer, drain on separate wooden rests and descend empty-handed. Two clean
sets and two wiped trays complete this meal. This pass does not wash the pan
or replenish ingredients. Starting another meal explicitly restages cooking.
`mealSnapshot(s).cleanup` carries the washer, helper, step, water, wipe and
drain state. `meal:pause`, release or steering stops water and preserves
progress; `meal:resume` resumes. `meal:clear` is an explicit full reset,
not washing. During cleanup it requires a prior pause.

### Serving tea without interrupting a reader

Use **O → 家里 → 泡茶** and choose **Astra 泡茶** or **我来泡茶**.
The optional checkbox opens a book only if the waiting person has none.
An existing reader can turn pages and bookmark while their partner works.
The handoff waits for a page turn to finish. Only the receiving hand leaves
the book. The maker sits in the other seat before either person drinks.

The low drinking tap and a ledge place the HD0 kettle within Snow's reach.
The two extra mugs use the room's stoneware and cork geometry. There is
one 300 ml fill, a base and heat interlock, two tea bags, two separate
150 ml pours, a steep, a two-handed walk and an overlap before release.
Each sip is 50 ml. Room-time heating and cooling are intentionally
compressed for the demo. They are not real-world thermal predictions.

`perform(s, "tea:brew:1")` starts an explicit round with actor 1 serving;
`tea:read:0` has actor 0 serve and the waiting person read. `tea:pause`
during preparation stops the tap, heating and pour; `tea:resume` continues.
`tea:sip:0`, `tea:sip:1` and `tea:sip:both` reach for the respective
cups again. `teaSnapshot(s)` returns a copy of quantities, ownership and
phase, never a book's words. `tea:clear` is a manual reset, not a washing
simulation. Changing rooms or reloading the whole document is not saved.
Hot reload and entering/exiting an isolated rehearsal preserve the round.

### One-click rehearsals (local `#debug` view only)

In **作息 → 一键演练**, click one of the scenes. Neither loading the
page nor changing speed starts a take. Normal controls and chat do not
dispatch rehearsals. This is a test driver, not an actor or an agenda.

| Take | Completion signals |
| --- | --- |
| 打完去读书 | Astra collects all five lights in the playable harbor, puts down the controller, sits on the sofa, opens a book, and turns a page. |
| 共读与倒水 | Two readers join. During a real water trip the other reader turns a page. Both rejoin the same spread. |
| 膝枕小憩 | Both sit, one reads and continues turning pages while stroking the resting partner's head. |
| 两个人的番茄烩饭 | Stir and simmer three slices in the little pot. Close a reader's book at handoff, sit, eat independently, leave two dirty bowls. |
| 晾晒与家务 | Wash and hang the bathroom towel. The other person wipes the prep strip and retrieves, folds and replaces the towel after it dries. Drying alone runs at ×8 in this take. |
| 照顾植物 | Inspect and tend the living-room monstera. After the can is put back, swap gardeners for a second check without another pour. |
| 早晚洗漱 | Take one person through the vanity, bedtime, waking and morning wash. Leave their partner asleep. |
| 餐后清理 | Start with the last spoonful in an isolated debug fixture. Collect both sets, wash and drain them while the other diner wipes. Swap roles or exit to restore the original room. |
| 书边两杯茶 | Turn a page during the boil; two infusions, a handoff, then a sip each. The reader keeps the same volume. |
| 给你留盏灯 | Leave the entry light on, post a note, sit down to read. The other person checks the note, turns off the entry light and joins the same book. |
| 错峰入睡 | One falls asleep first; the other showers, joins, gets up for water, and returns to the sleeping partner. |

**重演** starts a fresh take. **互换重演** swaps the two roles
where supported. **退出演练** restores the suspended room, even mid-trip.
Physical input and direct commands hand the take to the user; leaving the
debug view via the clock close button or hash change ends it. Each take
has separate in-memory books, cup and suspended activities. Music remains
on the live transport. Active conversations and TV/web sessions block entry.

`scene/rehearsal.mjs` sends the existing room commands once and observes
their results. Brief holds only follow achieved states. A stuck beat stops
after 90 room seconds, never advancing on timeout. Completed takes do not
loop. No rehearsal is stored, sent to a planner, or treated as a preference.

### Laundry and household chores

Use **O → 家里 → 晾晒与家务**, or pick the physical item. Choose **我**
or **Astra**. The white hand towel (G07), kitchen cloth (F21) and exit mat
(G12) each have one home and a separate retractable clip pair on the
existing balcony rail (H09/H10). **洗好晾上** includes fetching, washing,
wringing, carrying and clipping. **直接晾晒** skips the wash; a dry cloth
is not necessarily clean. **收下叠好** becomes available when dry; either
resident may collect, fold, carry back, then rehang or spread it out.

* **擦手 / 擦台面 / 吸干水迹** use the selected item. A shower wets the
  floor; a mat in place absorbs some of the water. An absent one cannot.
  This inventory is separate from the personal vanity kits and outfits.
* One active trip reserves the hands and shared routes. **停下** stops
  flow and secures the item. No reservation lasts while it is drying.
  **加强通风** changes the drying rate and the swing on the covered balcony.
  Room-time durations are simulated, not estimates of real drying times.
* Use `laundry:{wash,hang,collect,use}:{0,1}:{towel,kitchen,mat}`,
  `laundry:air`, `laundry:stop` or `laundry:retry` (blocked returns).
  `laundrySnapshot(s)` exposes each item's support, wet percentage, remaining
  room seconds, dirt and last actors. Only stable supports, water/air state
  and history are saved here (`hd0.laundry.v1`, per browser origin). Closed
  time counts toward drying. The optional debug take does not read or
  write these records. There is no automatic collection or recurring job.

### Plant care

Click a plant or pot, or use **O → 家里 → 植物**. Pick the living-room or balcony monstera, the desk
succulent or the pothos high on the shelf. Choose **我 / Astra** then
**照顾这盆**, or **只检查 / 擦叶 / 浇水**. Both residents inspect the same
soil and leaves. They wipe dusty leaves and water only dry pots. One 420 ml
can lives on the balcony. Fetch water from the kitchen only if needed, then
carry the can back. **停下** closes the tap/jet, preserves work already done
and puts a carried can away. Clear a blocked aisle to let the return finish.

- Commands: `plant:{care,check,wipe,water}:{0,1}:{living,balcony,desk,shelf}`,
  `plant:stop`, and `plant:return` for a blocked return. Inspect `plantSnapshot(s)`
  for the gardener, step, flow, per-pot history, residual water and last result.
- Only the plant records and remaining water are stored in this browser at
  this origin (`hd0.plants.v1`). Moisture and dust age with room time and
  elapsed time since the last saved observation. No scheduled actions. Debug
  rehearsals neither read nor write the household garden. Doses and drying
  intervals are simulation constants; original asset files are untouched.

### Getting up and washing before bed

Use **O → 随身 → 我 / Astra**. **洗漱后睡觉** goes from the bathroom
washstand to bed; **洗完先不睡** drops the sleep request only. **起床洗漱**
leaves a sleeping partner in bed. **早起洗漱** works when already up.
Plain **去睡觉** and **轻轻起床** still skip the washstand. No alarms.

* Send `activity:groom:0:morning` or `activity:groom:1:bedtime`, swapping 0/1
  as needed. Repeat requests do not rewind. `activity:stopGroom:1` cancels
  only that actor; `activity:unqueue:1` removes only the follow-up.
* `groomSnapshot(s)` exposes the owner and waiter (-1 if absent), step,
  running water and last completed routine per person. The two personal
  kits share a single basin. A queued sleeper gets up only when it is free.
  Interrupting mid-wash closes the tap before props and steps are stowed.
* The washstand uses HD0 fixture coordinates and Snow's head and hands.
  The short animation is not a timer for real hygiene or an automatic
  life policy. The staged bedtime-to-waking cut is only in **#debug**.

### Staggered bedtimes and showers

**物件 / O → 随身** selects one actor. Try **Astra → 去睡觉**, then
**我 → 去洗澡 → 洗完抱着睡**. The second action is optional and can be
cancelled. A person may instead finish washing, do something else, and
later choose **一起睡** or **抱着睡**. Both directions use the same commands.

* `activity:task:1:sleep` and `activity:task:0:wash` start independent
  clocks and real walks. `activity:join:0:wash` uses the other shower
  position with its own rinse and exit. Only the original synchronized
  invitation includes coordinated partner beats. A solo shower never
  runs a missing partner's choreography or changes anyone else's outfit.
* `activity:join:0:sleep[:hug]` joins a resident sleeper. When washing,
  queue it after dressing. `activity:unqueue:0` removes only the follow-up.
  Wait for both actors to settle before borrowing the existing bed embrace.
  A queued embrace is valid only for that exact sleep session.
* `activity:break:0` / `prop:water:0` relax contact first, rise, fetch the
  glass, fill it, put it down, return to the free side and, if still valid,
  resume the earlier embrace. `activity:cancel:0` detaches the return; a
  held glass stays in hand. `activity:leave:0` wakes only the chosen person,
  without a planned return. A later `activity:rejoin:0:sleep` is ordinary
  sleep. A joint end is explicit (`life:end`).
* `nightSnapshot(state)` and `activeActivities(state).night` report the
  two roles, serials, phases, elapsed seconds, queued follow-up, active bed
  and shower occupants. The contact layer owns neither sleeper's timer.
  One quilt takes two independent support weights; no point on the empty
  side can be driven by the absent person's kitchen or shower skeleton.

### Interrupting and resuming personal activities

In **物件 / O → 随身**, choose a person, a support and an activity. For a
manual break, try **床上 → 读书 → 下一页 → 夹签 → 放床头柜**. The closed volume
stays there. Choose **去厨房倒水** (a full glass offers **喝一口，去厨房倒满**)
or do something else. **取回续读** fetches that edition and restores the
spread, not the ribbon. **倒水再回来** explicitly requests one round trip.
**停下** cancels that trip, not the checkpoint. A held glass can be returned
with **放回水杯**. **结束** discards just the selected checkpoint.

- `activity:pause:0[:night|table]` parks the current focus. No support
  argument is needed for game, nap or window. `activity:pause:0:listen`
  targets attention; pausing a focus otherwise leaves listening alone.
- `activity:resume:0[:id]` / `activity:finish:0[:id]` select a checkpoint,
  newest by default. One per actor and kind. A support is a preference, not
  a reservation: use the free sofa slot, never move a seated partner. If
  someone holds or has covered the book, keep the checkpoint and explain.
  Rejoining a game never rewinds the shared world; a changed world blocks it.
- `prop:water:0` is an independent physical trip, not an instruction to
  resume anything. `activity:break:0[:site[:water]]` couples a pause to a
  single ticket and resumes on its successful completion only. Cancel with
  `activity:cancel:0` or WASD for the walking player. Change 0 to 1 for Astra.
- Read `activeActivities(s).suspended` (no reservations), `.transition`
  and `lifecycleSnapshot(s,j)`. Add activity-specific capture, validation,
  release and activation in `scene/activity-adapters.mjs`; props optionally
  define drop, pickup and reacquisition. Errands register independently in
  `scene/transitions.mjs`. Shared navigation is serialized, not private
  reading: someone else can turn pages while a glass is being filled.
- Only completed checkpoints are saved to `hd0.activity.pauses.v1` on this
  origin. Reloading never restarts a route, a game simulation or audio.
  Standing coordinates are session-only. No body state or prose is saved.

Use **物件 / O → 书架** or click a labeled book. The eight case volumes
and three table volumes each have their own last spread and optional ribbon.
The first still uses the local edition (including `--book`); ten pocket
stories are included. Move the vase, lift books off a stack or lower a high
one onto the tray as needed. **取书去共读** walks to that particular book
before the two readers sit down. WASD cancels a pickup. **B** is a shortcut
to reading the selected accessible volume; use Page Up / Page Down, 夹书签,
then 合书. A completed read leaves the book on the tea table. You can also
move it to the nightstand or labeled box. The locations, bookmark offsets
and box label are local to this browser origin; no text is copied to storage.
**架上的小物** offers inspection, a picture frame and a glass candle which
must be on the table before lighting and out before returning to the case.
It never relights on page load. These are manual interactions, not a schedule.

Use **物件 / O → 唱机** or click the player at the TV cabinet. Choose a jacket
and press 放盘播放, or take out the sleeve, open the lid, place the record and
play separately. Pause to turn it over, or return it before selecting a different
jacket. Closing the controls does not stop the music. Only an explicit play
gesture unlocks playback. A reload restores the record at rest, never autoplay.

Two records have four original instrumental scores rendered in the browser on
demand. 窗雨手记 is a Modern Piano recital: 晚一点关灯 / 雨停以后.
Its written parts, touch, timing and pedal changes are in `scene/lamplight.mjs`
and `scene/pianist.mjs`. Without samples the same score uses the built-in model.
For sampled playback, run the optional offline preparation from the repository
root before starting the room:

```sh
python plugins/ema-world-room/runtime/tools/pack-piano.py "/path/to/SalamanderGrandPiano"
```

Use Python with NumPy and SoundFile, and ffmpeg on PATH. Input is an existing
[Salamander Grand Piano v3](https://github.com/sfzinstruments/SalamanderGrandPiano)
library by Alexander Holm ([CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)).
The script takes short excerpts, aligns and levels the keys, then encodes one
ignored `scene/grand-v3.24.local.bin` instrument. Do not add the bank to Git.
The local room compiles it with its behavior; the first piano play decodes it.
The player labels the active voice (三角钢琴独奏 / 合成钢琴) while playing.

留白 has two empty sides. Each accepts one user-selected local audio file
(up to 32 MiB) for the current page only. Files, filenames, decoded audio and
Web Audio handles stay out of persisted room state and the chat bridge. Refresh
or replacing the playback module drops those bindings. No file scan, network
audio fetch or change to the server CSP is required. The speaker pair follows
the listening camera; progress uses the audio context clock, not frame count.
`vinylSnapshot(state)` describes the controls currently available.

Use **物件 / O → 床头** for bedside objects. Click either bedside lamp in the
scene to switch just that lamp, or click the glass to see its available actions.
You can take it, carry it, offer it, accept or withdraw, sip, and put it back.
The remaining water, light settings and player preferences persist in this browser origin.
Reloading always leaves one glass on the nightstand, not a pending handoff.
The room makes no activity choices or scheduled trips. Local callers can query
`objectSnapshot(state)` for currently available actions and submit one explicit
`perform(state, "prop:…")` at a time. This connects to neither a resident nor a model.

All optional inputs are **trusted, private local files** supplied at startup
from outside the checkout:

- `--book FILE`: a UTF-8 text you have permission to use. Pagination happens
  locally. The text is sent to the local room viewer in memory, never written
  into the source tree. Without one the room uses a small original demo story.
- `--cue FILE`: JSON with an integer `id` and a supported `gesture` (e.g.
  `nod`). Change the ID to issue a new cue. The initial value is not replayed.
- `--binding FILE`: opt-in Windows desktop chat adapter, disabled by default.
  Only use a self-created file naming the trusted absolute Codex executable
  (`cli`) and a conversation you control (`thread`). Connecting and submitting
  are explicit UI operations; a real submission goes to that conversation.
  The protocol tests use a synthetic peer only.

### Climate · 空调与舒适度

- Open 物件 → 家里 → 空调, or pick the original wall unit above the bookcase
  or its low panel. Pick a resident and apply. A request reserves a walk,
  not a result: the setting changes on contact. Stop before contact to
  cancel, afterwards to leave the switch as pressed. A sleeping partner
  or independent reader need not interrupt their activity.
- Commands: `climate:apply:1:cool:24:high:swing:0`, `climate:on:0`,
  `climate:off:1`, `climate:stop`. Modes cool/heat/dry/fan; 18–30 °C for
  thermal modes; auto/low/high, swing/direct/avoid; 0 (continuous) or
  1/15/30/60 room minutes. `climateSnapshot(s)` returns measured room
  values, actuator state, current job, operator and two local estimates.
- This is an accelerated simulation, not a thermostat or a comfort policy.
  The stove and shower add heat or humidity. Distance, angle, partitions,
  balcony and bedding affect apparent temperature. Indoor air affects the
  damp kitchen cloth, never the outdoor clothesline. The controller remembers
  only applied presets on this origin, never power, timers or queued jobs.
  Local Web Audio starts on a gesture; disabling fan audio does not stop
  cooling or change music playback. No microphone or network input.
- Debug: 空调与舒适度 and 互换重演 use the ordinary commands and clock
  and restore the live room on exit. No autonomous schedule.

## Optional real-world input

Enable [ema-world-real](../../ema-world-real/README.md) and
choose a time zone and outdoor source in its Penguin workbench. Open a
[paired Room](../README.md#live-rooms-on-penguin-desktop) with the
`real-world` feature. Press **O → 家里 → 现实世界** and request only the
desired fields. Review them in **EMA 工坊 → 世界 → 访问权限**. Room talks
through UseEma to the existing World adapter; it never runs its own
provider or approvals page. The unpaired lab uses the simulation.
A local sky display does not by itself send weather to a resident.
That needs [a separate sharing choice](../../../docs/reference/perception.md#现场与见证).

Clock-based daylight is an approximation, independent of debug speed.
Outdoor values drive the balcony, line drying and gradual indoor drift;
indoor temperature remains simulated. The operator may revoke each scope.
Missing values revert to simulation. Rehearsals do not read the live feed.
The plugin does not include your imported room or avatar files.

The window clock and sky respond to the same permission-filtered view. The
clock reads HH:mm from the provider, not the device or debug speed. Daylight
and sky movement are stylized; no lunar position, sunrise or current weather is
inferred from coordinates. Clock only: neutral sky. Weather only: the original
night lighting, no clock. Neither: HD0's fictional rainy night. No action,
light switch or resident schedule is triggered by a reading.

## Indoor atmosphere

O → 家里 → 现实世界 → 室内 / 床边 / 窗边. Automatic curtains respond to
the sky, leaving a gap overnight. Set the opening from 0–100 percent, or use
自动 / 合上 / 半开 / 拉开. When either resident uses the balcony doorway,
the cloth briefly moves aside. Manual opening is a room-session choice.
The runtime deforms a private copy of the HD0 curtain panels and projects a
soft window pattern on diffuse surfaces. This is an artistic daylight model,
not geolocation, a cloth simulation, or ray-traced shadows.

Commands: home:curtain:auto, home:curtain:closed, home:curtain:half,
home:curtain:open; the room module exports setCurtains(s, fraction) and
indoorSnapshot(s, camera). The latter reports both target and actual gap.

The first interaction unlocks locally synthesized rain. Volume and mute
affect only this layer. Window distance, camera bearing, night and curtains
shape the stereo sound. A storm adds an intermittent low rumble. Fair,
cloudy, snowy and foggy skies are quiet. No audio download, microphone,
model calls or user accounts are involved. The room retains its fictional
rain at night when neither field is available.

[Shared World access](../../../docs/WORLD-ACCESS.md): the owner can choose
始终允许 for time and weather until revoked. It survives a room restart
using the same local configuration, not a change of source or installation.
Outdoor temperature and humidity remain time-limited or session-only.

Append #debug to the room URL. O → 家里 → 现实世界 → 窗景预览:
choose a time or drag across 24 hours, then choose the sky. 结束预览
returns to the latest live/simulated state. The projection only affects
the rendered sky, clock, lighting, fabric and rain sound, not the actual data
or climate. Adjustments to the curtains while previewing are temporary.
It requires no plugin or grants and is disabled during rehearsals.

### Motion continuity

Treat simulation, a visual frame and solver memory as three different lifetimes.

- The simulation owns navigation, time, seats and the two actor instances.
  A resident feed update is not an actor replacement.
- Fork a temporary visual layer with `poseView` in `scene/pose-frame.ts`.
  `motionSample` reads this frame's transform but keeps the original actor as
  an opaque continuity key. Do not serialize it or use a frame, activity ID,
  clock tick or server revision as the owner of a multi-frame motion.
- Strides, contacts and hip recovery live inside each rig, separately per actor.
  A movement discontinuity, seat, climb, or actor replacement can invalidate a
  stride. A fresh weather/household snapshot or overlay must not.
- A movement test must observe feet, not just the destination. The asset-free
  tests cover alternating feet, stable ground contact, sync gaps and resets.
  The optional local asset check also measures both Snow skeletons after IK.

### Body motion and the frame contract

Room animates [bodies](contracts/body.ts), one per participant. The EMA Actor decides how to respond. Do
not send a task, choose dialogue or synthesize an action from a rendering
callback. The resident feed still owns the resident's activity.

- `client/frame-runtime.ts` bounds input/sync, a synchronous simulation
  transaction, projection, pose, environment, camera, rendering and HUD.
  A failed tick restores the plain state (including the existing actor keys)
  without replaying effects. Keep remote calls outside the transaction. A
  visual receipt needs a successful tick, projection, measured pose and
  visible render. A panel problem is not a reason to roll back a rig.
- `rig/entry.ts` orchestrates support → task/props → overlays → measured
  contact IK. Do not add an unscoped final draw. Register layers in
  `rig/body-motion.ts` and test them with another activity running. A
  higher rank wins a disputed channel; ties refine in call order. A layer
  only claims values it changed. Existing curves supply their own weights;
  the composer also accepts a layer weight. The two hands and feet are
  independent. Gaze, expression and speech cannot take over a grip.
- Per-body motion continuity (stride, hip recovery and attention) stays
  local. A compatible hot swap copies those values once, never meshes,
  callbacks or serialized world state. The validation draw must never use
  the old rig with a cloned simulation identity.
- `window.snowStatus()` includes the current per-actor `motion` owners,
  denied channel writes and `faults` counts by stage. These diagnostics
  add no text, solver data or activity history to the resident service.
  A task blocked by a higher priority constraint is not consent or a new
  intention. Optional motion failures discard that layer on both actors;
  a failed support or wardrobe pose must not be published as a success.

Regression gates:

1. Run `pnpm test:room` from the repository root, or
   `node --test --test-concurrency=2 tests/*.test.mjs` from this directory.
   The suite covers actor identity,
   in-place edits, hand release, blending, contact masks, isolation, failed
   state merges, faults and the existing scene/action lifecycles. It does
   not require proprietary assets.
2. When local assets are available run the asset-backed check above too.
   `server/check-poses.mjs` mounts the actual room via the same mesh decoder
   as the browser. Otherwise the plant, laundry, sofa and climate solvers
   can all return early. Check the real post-IK positions, contact and face
   morphs, including a mid-stride rig replacement. See
   `server/check-motion.mjs` for the action combinations. A change of
   labels or finite coordinates alone is not a pass. No model, media,
   account, resident process or network session is bundled in these tests.


## Editing

- `scene/`: navigation, activity transitions, action layers and controls.
  `scene/floor.mjs` is the single source for collision and support geometry.
- `rig/`: Snow decoding, skeleton, separate per-stage motion layers and props.
  Compose them in `rig/entry.ts`. Do not attach state to a global rig.
- `client/`: camera, HTML, styles and desktop bootstrap.
- `server/`: read-only local resource adapters, book layout, optional chat,
  and the in-memory build. No checked-in bundles or previous builds as inputs.

The server recompiles the source dependency graph after a change. The open
page polls for a complete revision and hot-swaps behavior, rig, camera, tuning
and CSS. Reload for bootstrap, setup and HTML changes. Restart for changes
to the Node host, asset locations or optional input paths. A manual position
bookmark is stored under the ignored `.ema/room/` directory, not in source.

Make changes in a Git branch, run the checks above, inspect the staged paths
and commit the relevant sources and tests. Coordinate simultaneous edits in
source, not in a served bundle. No scene exports, vendor copies, credentials,
books, chat transcripts, recordings or hot-reload caches belong in this tree.

### TypeScript boundary (T0 / T1)

Live visits use [page.ts](client/page.ts) for the visitor's choices and
[access.ts](server/access.ts) for the pairing's grants. The
[resident port](../../ema-world-room-hd0/src/room-visit.ts) sees only what the
visit permits. The [HD0 scene](../../ema-world-room-hd0/runtime/scene.mjs)
confirms physical changes; the originating page confirms display.

Edit the TypeScript implementation for frame orchestration, pose projection,
per-rig motion history and composition, attention, locomotion, walking, body layers,
rig entry and motion math. The remaining matching .mjs files are compatibility
exports, not parallel implementations. No new package, generated JS, second
renderer, loader hook or extra network request is needed.

- Node 24 runs the ESM tests against the very same .ts modules. Use erasable
  syntax, explicit file extensions and type-only imports for contracts.
  Browser builds still deliver ES2022 .mjs entries. esbuild watches the
  runtime imports, not type-only edits. It does not typecheck.
- From the repository root use `pnpm typecheck:room` or `node --run typecheck:room`.
  Workspace typecheck includes this gate. Run it before publishing, then
  the behavioral tests and the local asset check. The no-emit check does
  not run inside the animation loop or block every development hot swap.
- `contracts/` describes the narrow frame, actor identity, pose, channel and
  IK inputs. WorldFrame is the view a solver needs, not a wire schema.
  Only pose-frame derives a MotionOwner. Never use the projected actor as
  the key. Register channels, contact dependencies and layer ranks in the
  typed composer. Keep rejected contracts in `tests/runtime-contracts.ts`.
- Remaining JS scene lifecycles, protocol validation, UI and prop solvers
  have not migrated. Validate untrusted data at the existing boundaries;
  type declarations cannot replace that validation or the motion checks.
