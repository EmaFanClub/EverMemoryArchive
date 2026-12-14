# Companion motion lab (desktop OSC)

This is an opt-in local puppetry experiment for a user-controlled test avatar.
It does not sign in, observe other accounts, send chat, move the player, or
upload an avatar. Personal Unity projects and model assets stay on the owner's
computer. The pure sampler lives in the existing EMA expression package.

After building packages/ema, run `node scripts/expression/vrchat/test.mjs`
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
