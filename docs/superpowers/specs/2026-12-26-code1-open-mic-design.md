# Code 1 open mic: design

Status: **approved by the owner, 26 December 2026.** Nothing is built yet; the handset trial (section 9)
comes first.

## 1. What it is for

When an officer raises a Code 1, dispatch should hear what is happening around them, as the Motorola
UHF radios do when the duress button is pressed. Today a Code 1 sends an alarm and the officer's
position every 10 seconds, but no sound (owner's live test, 26 December 2026).

## 2. What the owner has decided

| Decision | Date |
|---|---|
| The open mic is strictly for Code 1 | 26 Dec 2026 |
| Live sound and recording are both built; each council chooses at deployment | 26 Dec 2026 |
| Only management and dispatch hear it, on the console. No other handset does (the Motorola feature does broadcast to all radios) | 26 Dec 2026 |
| The sound goes through PlateWatch's own server | 26 Dec 2026 |
| A Code 1 stays within the council the handset is registered to | 26 Dec 2026 |
| The mic also opens on a Code 1 that dispatch raises for an officer who is not answering | 26 Dec 2026 |

The rest was proposed in this document and approved with it. Section 11 lists the main choices.

**Not part of this:** video, talking back to the officer, everyday push-to-talk (Zello is separate, on
the roadmap), and sound for a soft Code 1.

**It would be a failure if** the mic ever opened outside a Code 1, another council or a handset
received the sound, or a microphone problem delayed or stopped the alarm.

## 3. Ways considered

| | Good | Not so good |
|---|---|---|
| **A. Through our own server (chosen)** | Live and recorded work the same way; copes with patchy signal; no outside company | About 2 to 3 seconds late |
| B. Direct call (WebRTC) | Under a second late | Extra servers, separate recording, sound lost when signal drops |
| C. Zello | Ready-made | Licence per user; sound goes through another company; not integrated yet |

## 4. What people see

**Officer.** The mic opens by itself when the Code 1 is pressed. There is no question and no sound.
The existing red bar gains two words:

```
 CODE 1 ACTIVE                    01:42
 Dispatch acknowledged · Mic on
```

- It says "Mic on" only while sound is really being captured. If the mic fails it says nothing about
  it; the alarm and position carry on.
- Android shows its own green microphone dot and requires a notification. Neither can be removed. The
  notification reads "PlateWatch is running" and is hidden on the lock screen, so it gives nothing away.
- The mic closes when the Code 1 is cleared or cancelled.
- In Settings, the device section shows whether microphone access is allowed. The app asks for it once,
  beforehand, and only in a council that has the open mic turned on.

**Dispatch and management.** The Code 1 on the console gains one control:

```
 CODE 1   Officer 4127   01:42        [ Listen ]
 ----------------------------------------------
 after pressing:   Listening · 2 s behind   [ Stop ]
 signal lost:      No sound for 12 s
 mic not working:  No microphone on this handset
```

- Listening starts on a press, not by itself, so it does not play over the siren or into a room.
- Several people can listen at once. Each press is written to the alert's history with name and time.
- When recording is on, the closed Code 1 has a **Play recording** button. Each play is logged too.

## 5. Rules

1. **Only a Code 1.** The mic is open only while a Code 1 is open, and the server accepts sound only from
   the approved handset that Code 1 belongs to. When recording is on, sound captured before the Code 1
   closed may still arrive for 24 hours. A soft Code 1 never opens the mic. The console has no "open the
   mic" button, but a Code 1 that dispatch raises for an officer who is not answering opens it too.
2. **Alarm first.** The alarm is sent exactly as now and never waits for the microphone.
3. **Who can listen or play back:** dispatch, team supervisors and compliance leads of the owning
   council, the roles that already receive every Code 1. A supervisor cannot listen to their own Code 1,
   as with the other actions on it.
4. **No handset receives sound.** There is no handset route for it, not even one that is refused by role.
5. **Personal sign-in is required.** A council's open mic cannot be turned on until its console staff
   sign in with their own accounts. With today's shared console access, a user picks who they are from
   a list, so neither the limit in rule 3 nor the log could be trusted.
6. **Time limit.** The mic closes after 60 minutes, so a Code 1 nobody cleared does not listen all
   night. From 50 minutes the console offers "Keep listening", which adds 60 minutes.

## 6. Each council's choice

Four settings: **off** (the default), **live**, **recorded**, or **live and recorded**. It is set at
deployment with a server command, like adding a council, and every change is audited.

- Any setting but off needs the name of the person who approved it at the council and a reference to
  their sign-off.
- Recording also needs the number of days to keep recordings. There is no default: the council's
  records owner decides.

**Live listening needs legal sign-off as well, not only recording.** [Section 6 of Victoria's
Surveillance Devices Act 1999](https://www.austlii.edu.au/au/legis/vic/consol_act/sda1999210/s6.html) covers using a device to "overhear, record, monitor or listen to" a
private conversation by someone who is not part of it, without each party's consent. An exception for
protecting a person's safety exists, but it is written for law enforcement officers. Whether council
officers fall under it, or whether officers' consent and public notices are enough, is a question for
each council's lawyers. This document is not legal advice.

## 7. How it works

1. The handset learns its council's setting when it syncs, and keeps it for use without signal.
2. On a Code 1 the app starts an Android microphone service while it is still on screen. That is what
   lets it carry on once the phone is locked.
3. The service captures speech-quality sound in pieces of about one second and compresses it to about
   3 KB a second (roughly 11 MB an hour).
4. When the server accepts the Code 1 it returns a **pass**: good for sending sound to that one alert
   only. It ends when the Code 1 closes, or 24 hours later when recording is on. The microphone service sends with the pass, so it does not depend on the app's
   screen running. Sound captured before the server answered is sent once the pass arrives.
5. Pieces are numbered, so a repeated one is ignored and a late one goes in its place.
6. The console asks for new pieces about once a second while somebody is listening.

| | Live only | Recorded |
|---|---|---|
| Signal drops | The handset keeps the latest 30 seconds and sends them when it returns | It keeps everything and sends it when it returns, within 24 hours of the Code 1 closing |
| On the server | Kept for 60 seconds, then deleted | Stored until the council's keep period ends |

- **Live pieces** go in a database table that is left out of backups, not in the server's memory. During
  a deploy two servers run at once, and memory would leave dispatch in silence.
- **Recordings** go in their own encrypted storage, separate from evidence photos and separated by
  council. The evidence store is built so the server can never delete from it, but recordings must be
  deletable.
- A daily job deletes recordings past their keep period. A compliance lead can mark one **Keep**, with a
  reason, when it is needed for an investigation. Deletions and holds are both logged.
- Diagnostics record steps only (opened, first piece sent, closed, error), never sound or content.

## 8. When things go wrong

| What happens | Result |
|---|---|
| Microphone access refused | Alarm goes out as now; the console says "No microphone on this handset" |
| A phone call or another app takes the mic | Capture resumes when it is free; the console shows how long there has been no sound |
| Phone locked or app switched after the press | Capture continues |
| Phone restarted or app closed by force | Capture stops and does not restart by itself |
| Older app or older server | Works as today, without sound |
| Officer cancels as raised in error | Mic closes. If recording is on, what was captured is kept under the same rules |
| Sending sound is slow | It never delays the alarm, the position or their retries |

## 9. Build order

1. **Handset trial first, about 10 minutes of the owner's time.** A throwaway test build answers these
   on a real field handset, before the rest is built:
   - Does capture start from a press, and from the volume-key SOS, and carry on for 10 minutes locked?
   - Does it work while plate scanning is running, and does scanning carry on?
   - Is the sound clear enough in a pocket and on a street?
   - Which sound format plays without gaps in the console's browser?

   If capture does not survive locking, stop and bring the options back to the owner.
2. **Server:** council setting, pass, receiving sound, live table, access rules, logging.
3. **Console:** Listen, status, time limit.
4. **Handset:** service, bar, Settings row, sending and catching up.
5. **Recording:** storage, playback, keep period, holds.

It is one pull request, built in that order, with tests at each step.

## 10. Testing and release

Tests must show that:

- sound is refused for a soft Code 1, a closed Code 1, another handset's Code 1, another council's Code
  1, an unapproved handset, a wrong or ended pass, and a council set to off;
- no handset, officer account, signed-out user or other council can listen or play back;
- the alarm is sent at the same moment with the microphone refused, broken or slow;
- live-only sound is gone after 60 seconds, and recordings after the keep period unless held.

On real handsets: the normal delay is 3 seconds or less on 4G, and sound returns after a signal loss.

**Before the live server can use it:**

- A new app version is needed, and officers must allow the microphone.
- The recording store is an infrastructure change. The deploy steps say only the image may change, so
  that deploy needs the owner's specific approval.
- The live server still uses shared console access (rule 5). It has to move to council accounts first.
  Until then the open mic can be tested only on a test server.

## 11. Main choices made in this design

Proposed here and approved with the design:

1. "Management" means team supervisors and compliance leads.
2. Listening starts on a press, not by itself.
3. The mic closes after 60 minutes unless somebody on the console extends it.
4. The open mic needs personal console sign-in, which the live server does not have yet.
5. There is no download button for recordings in the first version.

**A Code 1 raised by dispatch.** An unanswered hot-list pop-up becomes a soft Code 1, and dispatch can
raise that to a full Code 1 when the officer does not answer the radio. The mic opens then too, although
the officer pressed nothing, because this may be when they most need to be heard. It works only while
PlateWatch is open on screen, because Android refuses to open a mic from the background
([Android's rules](https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start)).
If it cannot open, the console says so.

Left to the builder: sound format (after the trial), exact table and route names, and retry timing.
