# EMA Rooms · Penguin Workbench

`@penguinharness/ema-world-room` contributes **EMA 房间** to Penguin.
It doesn't run a second agent. The renderer is Three.js / WebGL. This build
doesn't require a headset or implement WebXR.

Room is the visitor’s side. A companion can run without Room or a home.
For a [live HD0 visit](#live-rooms-on-penguin-desktop), the optional
[`@penguinharness/ema-world-room-hd0`](../ema-world-room-hd0/README.md) plugin
provides the physical World. Reading continues when you close Room. Neither plugin
includes HD0 assets. The [local lab](runtime/README.md#from-a-checkout) and the example below need no resident.

## Open a room

1. On an unpaired device, choose **体验示例房间**. Walk around with WASD.
   The built-in room and **星猫** appearance need no imports or existing companion.
   The example uses Three.js geometry and matches some HD0 interaction points
   (book spines and potted plants) without including HD0’s original FBX or textures.
   An appearance changes what you see. It does not choose who hears you.
2. Room chat uses the [HD0 connection](../use-ema/src/studio-chat.ts). Without HD0,
   use Studio for private chat. In Room, select **只看房间 · 选择对话伙伴**. Choose a
   companion and click **完成**. If the list is empty, [create a companion
   in Studio](../ema-studio/README.md#first-run-in-penguin), then **重新加载**.
   Only the text you send is shared by default. **场景互动** also shares your
   position, activity and available actions for that message.
3. Press Enter to write. **回看** shows recent conversation from this visit only.
   **换房间** returns to the title screen. Reopen a local room in the same tab
   and press Enter to continue a draft for the same companion. Drafts never
   send automatically. Reloading clears them.

**Appearance.** Import a `.ema-avatar` or use the built-in appearance.
In **角色外观**, **我** defaults to a separate instance of the same appearance.
Choose a different avatar and click **完成** to change it.

### Open HD0 locally

**Already paired?** The pairing still points to the original home, not a replacement.
Open that home as usual. If you have
`installed/world.ema-room`, there’s no need to find a ZIP, download HD0
again or repeat pairing.

For a local preview, select your original ZIP or `.unitypackage` with
**从本机导入** (or **换房间**), or drop it on the title screen. You can also
open an existing authorized `.ema-room`. If already extracted, choose
**打开 HD0 文件夹** and select `Assets/HashidaWorks/HD0` itself. This folder
is for local preview only, not for pairing.

**Only if you have no copy**, choose
**从作者处获取 HD0**, sign in on [橋田製作所’s BOOTH page](https://booth.pm/ja/items/8963569),
check the terms and download the original. Then select it in Room.

The preview and paired launcher open original archives in memory with the
same [`@penguinharness/ema-world-room-hd0/acquire` reader](../ema-world-room-hd0/src/acquire.ts).
It neither calls a model nor creates a room pack. Previewing an original
archive leaves saved rooms and avatars untouched. Select it again next time.
**移除本机资源** clears saved copies, not your originals.

Use your own copy locally only where the author’s terms permit it.
Permission to publish a VRChat world does not allow redistribution of
reusable 3D data, including modified versions. EMA’s licenses do not cover
third-party originals or converted packs. Keep both out of repositories,
installers and releases.

## Live rooms on Penguin Desktop

With the [Studio and Room workbenches](../../docs/reference/migration.md#升级工坊),
an administrator with project access can select **进入房间** in a companion’s Studio chat.
The local **EMA 房间** checks the project, resident and host against this device’s
pairing before it opens. For a remote resident, connect the machine in Penguin
first. Its active SSH alias must match the pairing. A mismatch leaves you in the
chat. The current Room client does not create a pairing, start the resident or announce a visit on open.

When this device has a paired home for this project, opening the workbench
asks UseEma to start or reuse its Room child. Room displays the paired
resident; it has no Actor, attention scheduler or memory of its own. **换房间** returns to
the title screen without changing the companion’s residence; **回家** reconnects. A failed live connection does not
launch a simulated resident. The example and imported rooms are local scenes.
Their starting pose and objects are independent of the resident’s actual home.

**Watching is not a visit.** In a visit-enabled room, press **C** →
**实况与调试** → **来访设置** to choose what to share and whether to allow unsolicited
speech and gestures. Choose **开始来访** to enter. Moving, choosing a
seat, using a household item or sending a message with the scene can also start
a visit. Drafts, menus, **E** calls and moving a physical book do
not. The latest call invites at most one reply. **离开** returns to
watching. A lost connection is not a departure. See
[visiting and calling](runtime/RESIDENT.md#visiting-and-calling).

For a new pairing, replace `HD0_FILE` with the path to your
[local HD0 file](#open-hd0-locally). The local `.workbench` records the
path and SHA-256 digest, even for a legacy `.ema-room`. Keep the file
in place and unchanged. Only the avatar is copied to `installed/`.

Penguin's `EMA/Rooms/device.json` under local app data selects the pairing
and project. Neither configuration file is part of a room or avatar.
Once the owned child acknowledges its port over IPC, the authenticated local route
exchanges a signed challenge for a short-lived frame entry per open.
It never adopts an existing listener. The child stops when UseEma unloads
or the parent disappears.
The optional local player override stays with the host; without it the
host mounts two independent copies of the resident appearance.

From the repository root, build Room's workspace dependencies with
`pnpm --filter "@penguinharness/ema-world-room^..." run build`.
Run the following commands from `plugins/ema-world-room`.
Build the Room entry **on the target platform** with
`node tools/build-host.mjs NEW_DIRECTORY`. Use a fresh directory under
`EMA/HD0-Visit/VISIT/room-code/` in local app data. The command checks
the entry with an empty PATH; it does not install assets or grant permissions.
Pair the device once:

```sh
node tools/pair.mjs --project PROJECT --visit VISIT --actor ACTOR --room HD0_FILE --avatar FILE.ema-avatar --launcher ENTRY --host HOST
```

VISIT names an existing provisioned visit. ENTRY is the absolute path to
`NEW_DIRECTORY/plugins/ema-world-room/runtime/start.mjs` in the new release,
not the launcher in the checkout. HOST is the configured SSH alias for an
existing remote home.
For a local companion managed by this plugin, set `--host "@actor"` explicitly.
The Room uses the pinned actor over IPC, never SSH. It opens with an empty shelf,
not the remote library or rehearsal books. Remote-only voice, history, trajectory
and QQ screen access are not part of this binding.

For an SSH home moving from `book-v1` to `room-v2`, update the visitor
program on this device. On the original host, update UseEma and the bundled
[resident relay](../ema-world-room-hd0/resident/owner.mjs) at `current/life/owner.mjs`.
Match the [paired programs](../../docs/reference/migration.md#升级配对房间) to the service for chat, turn receipts and playback.
Updating the workbenches alone is not enough. A live view only verifies viewing. Local `@actor` homes use IPC instead.

Check the installed visitor program separately. Older builds such as
`9bba0582` with `notice-visit` can announce a visit after about six seconds
of viewing the live scene. In this source package,
`node tools/pair.mjs --inspect --project PROJECT --actor ACTOR` prints only the
SHA-256 hashes of its server modules `identity.mjs` and `resident.mjs`. It does
not open a room, check connectivity or verify the client’s visit behavior.

To update an existing `penguin-v1` pairing, build the new ENTRY in a fresh
directory under the **same** visit’s `room-code/`. Then run:

```sh
node tools/pair.mjs --project PROJECT --actor ACTOR --update-launcher --launcher ENTRY
```

The [launcher check](src/launcher.ts) accepts the old layout only when
reading an existing pairing. New builds and updates use the path above.
Only the entry path and digest change. Updating the launcher rechecks the
paired files; it does not replace them. Do not repeat the original options
or pair again. Reopen the workbench after updating both ends.

**Sharing and changing the home are separate permissions.**
For example, `--features notice-visit,world-attention` lets visitors share
nearby activity without giving them control of a lamp or a cup of tea.
`world-attention` requires `notice-visit`. Use `world-actions` for household
items; using them does not by itself share the activity. Moving a book
depends on the live shelf, not on `world-actions`. A hug also needs
`affection` and permission at the visitor's current position.

`share-life` (activities across the room) and `share-sky` (local weather)
require `world-attention`; weather also requires `real-world`. The paired
Room can request and read approved fields from the existing
[Real World](../ema-world-real/README.md) adapter only when the local residence
matches the viewer. Without a local HD0, an existing remote pairing can still
reach its original home but cannot use another residence’s weather access.
Configuration and approvals stay in Penguin.
The old standalone grant database is not imported. Pairing pins the entry
without starting a session. Opening a cold room uses Penguin's
own JavaScript runtime; users do not install Node.js or Python separately.
Never run code supplied by an asset pack. No personal model, proprietary
room, private settings or sampled piano bank ships here.

## Build and content

With dependencies installed and [EMA built](#live-rooms-on-penguin-desktop),
run these commands from `plugins/ema-world-room` to build and check
the plugin. No third-party room or avatar is needed. For an npm archive,
replace `OUTPUT_DIRECTORY` with an existing directory outside the checkout.

```sh
pnpm build
pnpm test
node tools/check-release.mjs
npm pack --offline --ignore-scripts --pack-destination OUTPUT_DIRECTORY
```

### Optional avatar conversion

The [converter](tools/pack.mjs) accepts one nonprivate `ema.partner.v1`
humanoid, not raw FBX/VRM. Choose a new output file outside the checkout.

```sh
node tools/pack.mjs avatar MODEL.bin OUTPUT.ema-avatar
```

An ema.assets.v1 file contains a little-endian uint32 UTF-8 manifest length,
JSON (format, kind, id, adapter, ordered files with name, size and sha256),
then exactly those bytes. Checksums detect corruption, not authorship. Use
trusted packs only. No extraction paths, executable entries or grants. New
layouts register a [validator](runtime/contracts/assets.mjs), a
[renderer](workbenches/room/ui/app.mjs) and a [build entry](build.mjs).
HD0's furniture and coordinates belong to its adapter only.
The npm archive uses explicit files and excludes the source-side compiler.
