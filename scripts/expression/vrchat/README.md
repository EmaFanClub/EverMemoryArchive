# Companion motion lab (desktop OSC)

This is an opt-in local puppetry experiment for a user-controlled test avatar.
It does not sign in, observe other accounts, send chat, move the player, or
upload an avatar. Personal Unity projects and model assets stay on the owner's
computer. The pure sampler lives in [ema-action-motion](../../../packages/ema-action-motion/src/index.ts).

After `pnpm --dir packages/ema-action-motion build`, run `node scripts/expression/vrchat/test.mjs`
for a synthetic two-socket test on ephemeral loopback ports. To use a compatible
avatar, enable OSC, run `node scripts/expression/vrchat/start.mjs --local`,
then toggle EMA on the avatar. Default OSC ports are 9001 in, 9000 out.
Keyboard: 1 attention, 2 one hand, 3 both, 0 release, Q quit.
Manual cues are local simulations, not sensor evidence.

The avatar owns the following **expression parameters** under EMA/:

* Active: unsaved bool, false by default. Changing avatar disarms the adapter.
* NearL, NearR: left/right forward-facing Head proximity receivers.
* HandL, HandR: left and right hand proximity receivers. All four sensors
  are local-only, reject self, and use unsynced floats. Contact permissions
  still apply. Contacts are anonymous. They cannot establish identity, intent
  or consent and multiple visitors can contribute to the same gesture.
* LookX, LookY: signed gaze floats; Reach: 0–1 arm openness. Beat is an int:
  0 idle, 1/2 alternating leases. These are the only outputs. On the avatar,
  bound each lease to 1.5 s; on timeout return tracking and require 0 or
  an explicit disarm before re-entry. Let manual gestures, VR tracking, AFK,
  sitting and locomotion override the desktop arm layer.

Do not rely on OSC sensor changes as a continuous stream. Stale readings
expire. When the adapter dies the avatar must release its own overrides.
Validate locally with SDK Build & Test before considering a shared setting.
See [Avatar OSC](https://docs.vrchat.com/docs/osc-avatar-parameters) and
[Contacts](https://creators.vrchat.com/common-components/contacts/).

### Windows desktop entry (separate from the motion lab)

On Node 24, `node scripts/expression/vrchat/world.mjs --attach` only checks
whether the isolated Profile 1 desktop client is running. Use `--observe-login`
only after seeing its login screen. Neither option can launch a client.
Only `--home` requests the official launcher, with a fixed desktop profile
and OSC ports 19020/19021. It never signs in or chooses a destination.
To use this control in Studio, enable the optional [VRChat plugin](../../../plugins/ema-world-vrc)
on this computer. It shares the CLI’s read-only Windows PowerShell probe. Missing
process details, competing profiles, busy endpoints or a changed preflight
prevent launch; process presence does not confirm an account or room.

### Local dialogue window (separate from OSC)

The Studio control in Live2D & voice is optional. Start a trusted local renderer on
http://127.0.0.1:17367 first. Click Connect, keep both windows visible and confirm
the requesting origin on the renderer. The connection does not enable speech.
Neither OSC nor a VRChat login is required. The Studio backend is unchanged.

The window at /#ema notifies its opener with the literal string ema-ready/v1.
Studio checks both window identity and origin and transfers a fresh MessagePort
with ema-pose/v1. After approval the window posts ready on the port. Pass only
DialogueSignal objects to createDialogueMotion().push(event, performance.now())
and sample .at(performance.now()) at render time. On bye or renderer disposal close
the port and release the pose. Discard the sampler between sessions. Keep rig,
credentials, models and input text outside the signal protocol.

listen starts when the user sends; reply passes delivery and either text timings
or decoded audio duration. sound drives the jaw from the current playback clock;
end / stop release the pose. Silence does not animate speech. New IDs supersede
old audio and delayed events. Text and voice use the same action layers, not
video clips. The avatar-specific renderer owns IK, gaze targets and props.
Actor gestures on the current path are reactions to turns and delivery;
page and headphones are explicit local rehearsal activities, not inferred
commands in chat.
