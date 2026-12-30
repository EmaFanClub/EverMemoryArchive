# EMA Rooms · Penguin Workbench

`@penguinharness/ema-world-room` contributes **EMA 房间** to Penguin.
It doesn't run a second agent. The renderer is Three.js / WebGL. This build
doesn't require a headset or implement WebXR.

## Open a room

1. Install the plugin. Use HTTPS or localhost for browser file checks. Select
   **打开房间** and choose a .ema-room and an .ema-avatar together, or drop
   both on the title screen. If you pick just a room, select its EMA appearance
   next in **角色外观**. Choose **进入房间** to launch.
2. In **角色外观**, the player (**我**) uses an independent instance of
   the EMA appearance by default. You can choose a different .ema-avatar
   there. Use **完成** to save or **返回** (Esc) to cancel changes.
3. **工坊对话** lets you choose an existing EMA in the signed-in project
   for text chat. By default only explicitly submitted text, selected ID
   and project are sent. The optional checkbox also shares seat/activity and
   available local actions at send time. An asset cannot select an identity.
   An action must be on that turn's menu, still be possible on reply, and
   pass the original invitation/confirmation checks.
4. WASD moves, Enter opens chat. **换房间** releases the renderer and texture
   URLs. A verified set of assets is copied to IndexedDB in one transaction,
   scoped to the current Penguin origin and project. Reopening restores it.
   Use **移除本机资源** on the menu to remove the copy. Chat and action
   permissions are separate from appearance files.

## Live rooms on Penguin Desktop

When this device has a paired home for this project, opening the workbench
asks UseEma to start or reuse its Room child. Room displays the paired
resident; it has no Actor, attention scheduler or memory of its own. **换房间** returns to
the title screen; **回家** reconnects. A failed live connection does not
launch a simulated resident. Other rooms opened from files are independent
foreground scenes. Their starting pose is not a report from a life service.

**Watching is not a visit.** In a visit-enabled room, press **C** →
**实况与调试** → **来访设置** to choose what to share and whether to allow unsolicited
speech and gestures. Choose **开始来访** to enter. Moving, choosing a
seat, using a household item or sending a message with the scene can also start
a visit. Drafts, menus, **E** calls and moving a physical book do
not. The latest call invites at most one reply. **离开** returns to
watching. A lost connection is not a departure. See
[visiting and calling](../../scripts/expression/room/RESIDENT.md#visiting-and-calling).

Pairing is provisioned on the local device outside the package: the
owner's home host installs the two packs under its own `installed/`
directory and pins their digests and resident in a local .workbench file.
Penguin's `EMA/Rooms/device.json` under local app data selects the pairing
and project. Neither file is part of a room or avatar. Once the owned
child acknowledges its port over IPC, the authenticated local route
exchanges a signed challenge for a short-lived frame entry per open.
It never adopts an existing listener. The child stops when UseEma unloads
or the parent disappears.
The optional local player override stays with the host; without it the
host mounts two independent copies of the resident appearance.

Build the Room entry **on the target platform** from this source directory:
`node tools/build-host.mjs NEW_DIRECTORY`. Use a fresh directory under
`EMA/HD0-Visit/VISIT/room-code/` in local app data. The command checks
the entry with an empty PATH; it does not install assets or grant permissions.
Pair the device once:

```sh
node tools/pair.mjs --project PROJECT --visit VISIT --actor ACTOR --room FILE.ema-room --avatar FILE.ema-avatar --launcher ENTRY --host HOST
```

VISIT names an existing provisioned visit. ENTRY is the absolute path to that release's
`scripts/expression/room/start.mjs`; HOST is the configured SSH alias for an existing remote home.
For a local companion managed by this plugin, set `--host "@actor"` explicitly.
The Room uses the pinned actor over IPC, never SSH. It opens with an empty shelf,
not the remote library or rehearsal books. Remote-only voice, history, trajectory
and QQ screen access are not part of this binding.

Update the installed Room entry and UseEma together. An existing SSH
pairing also needs the matching remote pairing service and host. Remote
interaction requires `room-v2`; a working read-only projection does
not establish compatibility. Reopen the workbench after the update.

For an already paired device (including a legacy launcher), replace **only**
the launch record after installing a new release:

```sh
node tools/pair.mjs --project PROJECT --visit VISIT --actor ACTOR --update-launcher --launcher ENTRY --host HOST
```

Include the owner's optional `--assets DIR` and comma-separated `--features`
on every update. **Sharing and changing the home are separate permissions.**
For example, `--features notice-visit,world-attention` lets visitors share
nearby activity without giving them control of a lamp or a cup of tea.
`world-attention` requires `notice-visit`. Use `world-actions` for household
items; using them does not by itself share the activity. Moving a book
depends on the live shelf, not on `world-actions`. A hug also needs
`affection` and permission at the visitor's current position.

`share-life` (activities across the room) and `share-sky` (local weather)
require `world-attention`; weather also requires `real-world`. The paired
Room can request and read approved fields from the existing
[Real World](../ema-real-world/README.md) adapter through UseEma.
Configuration and approvals stay in Penguin.
The old standalone grant database is not imported. Pairing verifies the installed asset digests and
pins the entry, without starting a session. Opening a cold room uses Penguin's
own JavaScript runtime; users do not install Node.js or Python separately.
Never run code supplied by an asset pack. No personal model, proprietary
room, private settings or sampled piano bank ships here.

## Build and content

From packages/ema-world-room in the source workspace with dependencies installed:

```sh
pnpm build
pnpm test
node tools/pack.mjs avatar /path/to/model.bin /local/actor.ema-avatar
node tools/pack.mjs hd0 /path/to/HashidaWorks/HD0 /local/home.ema-room
node tools/check-release.mjs
npm pack --offline --ignore-scripts --pack-destination /local
```

Use an existing directory outside this checkout. The asset compiler never
overwrites existing files. It accepts one nonprivate ema.partner.v1 humanoid,
not raw FBX/VRM. HD0 imports only scene geometry and referenced textures.
These exports are for local use; verify redistribution permission separately.

An ema.assets.v1 file contains a little-endian uint32 UTF-8 manifest length,
JSON (format, kind, id, adapter, ordered files with name, size and sha256),
then exactly those bytes. Checksums detect corruption, not authorship. Use
trusted packs only. No extraction paths, executable entries or grants. New
layouts register a validator in ui/packages.mjs, a renderer in ui/app.mjs and
a build entry. HD0's furniture and coordinates belong to its adapter only.
The npm archive uses explicit files and excludes the source-side compiler.
