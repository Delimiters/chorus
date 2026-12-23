# A dial for how hard to push about your routine

**22 December 2026.** Asked for: a mode somebody can turn on so the app really
pushes them to finish their routine items, hard to ignore without opening the app
and ticking them off — and a way for a housemate to be told how it went. Then,
having seen the first design: *"I think maybe there should be a dial for how
aggressive it is. The report to me needs to be loud."*

**This file deliberately says nothing about whose routine it was built against,
or what is in it.** The repository is public; the design constraints below are
counts, and counts are all that is needed.

## What a real routine looks like, and why it reshaped this

Measured against a shared household's actual data. **Twenty-nine active items.**
Nine carry a specific time, six of those sharing one minute. Twenty name only a
part of the day.

Three numbers decided the design:

| | |
|---|---|
| items with `remind` on | **10 of 29** |
| items with `nagUntilDone` on | **0 of 29** |
| items naming only a bucket, which **could not repeat at all** | **20 of 29** |

So the honest reading is that this is not a missing feature. Most of the
machinery existed and was unreachable: nineteen items produced no notification
whatsoever, the "keep reminding me" switch was unused on every item, and an
untimed item could not nag however many switches you threw — which is to say the
existing feature structurally missed two thirds of the routine it was for.

The mode is mostly **turning on what is already there**, plus closing the untimed
gap. That is why `gentle` exists as its own notch and is not a small one.

A routine this long can carry things that genuinely matter, so a dropped
notification is not merely an annoyance. That is why every notch's cost is
**asserted in tests** rather than estimated in a comment: a notch that silently
stopped mentioning the evening would be worse than no notch at all.

## The dial

Four notches, in `core/notify/insistence.ts`. Each one's cost is measured
against those twenty-nine items in `adhd.test.ts`, because iOS holds sixty-four
pending notifications and **drops the excess without a word** — a notch that
overran would present as a working feature that quietly stopped mentioning the
evening.

| notch | what it is called | bucket rungs | timed ladders | days ahead | audible |
|---|---|---|---|---|---|
| `off` | Off | 1 | per item | 3 | no |
| `gentle` | Everything, once | 1 | per item | 3 | no |
| `insistent` | Everything, and ask again | **3** — 0/45/120 min | per item | 3 | **yes** |
| `relentless` | Everything, and keep on at me | **5** — 0/20/45/90/150 | **yes, rationed** | **2** | yes |

Every notch but `off` reminds about **every** item, which is the whole point of
the first step up.

**`gentle` is the coverage notch and probably the one most people want.** It
takes her from nine notifications a day to twelve covering all twenty-nine
items, and adds no repeats and no noise. Wanting to be told about everything is
not the same as asking to be shouted at, and collapsing the two was the flaw in
the boolean this replaced.

**Bucket rungs widen, and they are hours apart rather than minutes.** The chore
ladder is 0/3/8/16/27/40 because a chore has a moment. A bucket means "sometime
this morning"; asking again three minutes later is nonsense against a promise
that loose, and six buzzes in forty minutes about a two-hour window is the
"trains you to swipe without reading" failure with no excuse behind it.

**`relentless` buys its extra asking by shortening the horizon.** Laddering the
timed items costs eighteen slots, which does not fit beside three days of
everything else. Two days does, and at the loudest notch what matters is today —
the keep-alive tops the queue up as the days roll.

**Timed ladders stay rationed at three a day**, sharing `MAX_NAGGING_PER_DAY`
with chores exactly as the per-item switch does. Six items share one minute; six full ladders from it is thirty-six notifications for one morning,
which is most of the queue spent on one hour.

**Ladders are for today only.** A ladder on Thursday's morning is insisting about
something that cannot be done yet, and it would triple the cost for nobody.

### What the dial honestly cannot do

**It cannot make a notification un-ignorable.** iOS lets any of them be swiped
away, and nothing in `expo-notifications` changes that. The ask — *"she cannot
ignore it without opening it up and checking it off"* — is met only by
**AlarmKit**, which `docs/decisions/nagging-reminders.md` already researched: iOS
26, both phones qualify, no Apple entitlement needed, rings through Silent mode
and Focus until somebody stops it. That is a Swift module and a Live Activity
target, comparable to the widget work, and it is **not in this change**.

**The count is fixed when a reminder is planned, not when it fires.** A second
rung saying "10 things to do" after three are done is the limit of scheduling
ahead. `reconcile()` corrects it the next time the app renders, which on a phone
in a pocket may be after the ladder has finished. Live counts need a push, which
the chore ladder's write-up already names as the fix for the same problem.

## Telling a housemate how it is going

`core/notify/watch.ts`. One alert per housemate per bucket, **today only**, three
hours after their own bucket reminder — an hour past the last rung at
`insistent`, so it never arrives while they are still being nudged.

> Sam — morning routine
> 4 of 16 still to do

**Silent on a day that went well.** A bucket with nothing outstanding produces
nothing. A report every morning regardless is the thing that gets switched off in
a week, and the silence is the feature.

### It cannot become surveillance, and the database is why

A housemate's routine items reach a phone **only when they have shared them**.
`share_routine` is theirs to set, and with it off the RLS policy on
`routine_items` returns nothing, the projector sees nothing, and this planner
receives nothing — so the switch produces nothing at all. A setting on one phone
cannot report on somebody who has not agreed to it, because the permission is
not this flag's to grant.

In the household this was built for it was already on, which is the only reason
this was buildable without a migration.

**It is loud, and that reverses a decision.** The first version was deliberately
quiet: a Time Sensitive alert about another person's behaviour is the version of
a good idea that gets the whole app muted, and it is the one such notification in
Chorus that is not a request to do something yourself. Then: *"The report to me needs to be loud."*
The recipient's phone, the recipient's call, made with the reasoning in front of
them.

The settings copy states the staleness plainly — counted when scheduled,
cancelled on the next app open — because being told off for something already
done is the failure that would make this worse than nothing.

## Why a device setting and not a column

`ReminderPolicy` is device-local, persisted in `AsyncStorage`, and both new
fields join it. That is correct rather than convenient: **a local notification
fires on the phone that scheduled it**, so how hard to push is a property of a
phone, not of a person in a household. It also means no migration, and that
the watch switch on one phone cannot alter anything on another.

The stored notch is validated on hydrate with a **membership test, not a
`typeof`**. `insistenceProfile` looks the notch up in a record, so any other
string returns `undefined` and every read of it throws — on launch, from a
preferences blob, before a screen renders. A `typeof value === 'string'` check
would have admitted exactly that.

## The labels, which were wrong first time

The notches shipped as **Off / Gentle / Insistent / Relentless** and that was a
mistake. Jake: *"Just make sure the setting options are clear and coherent; you
have a habit of making cryptic settings labels."*

Those four are a coherent scale of *feeling* and say nothing about what changes.
Nothing in them tells you that the second notch is the one covering every item,
or that the fourth plans two days instead of three. A reader deciding between
them sees four adjectives and picks blind.

They are now named for what they do — **Off**, **Everything, once**,
**Everything, and ask again**, **Everything, and keep on at me** — and the
control is a **list with a description on every option**, not a segmented
control with one caption underneath. A single caption makes the reader click
through the options to find out what they are, which is the same problem one
step along.

Both the names and the descriptions live in `insistence.ts` beside the profile
they describe and are **generated from it**, so neither can drift.
`docs/DECISIONS.md` has an entry about settings copy describing effects rather
than reasoning; a label typed next to a control is the thing that outlives the
behaviour it described.

## Verification

2,496 tests, `npm run verify` 0, coverage gate 0, `swift:typecheck` OK.

The fixture has **a real routine's shape** — the counts, the bucket
distribution, the times and the real `remind` flags — with synthetic titles. A
tidy fixture of three timed items would have shown a working feature and hidden
all three of the numbers at the top of this file. The titles are synthetic
because a routine's contents are nobody else's business and this repository is
public; nothing asserts on a title.

Mutation-tested, each confirmed red when reverted:

| reverted | tests that fail |
|---|---|
| the dial overriding per-item `remind` | 6 |
| the bucket ladder | 3 |
| laddering every day rather than today | 1 |
| the watch skipping your own routine | 1 |
| the watch skipping finished buckets | 1 |
| the watch's name check | 1 |
| the watch's reserved slots in the merge | 1 |

Two assertions in the first draft were wrong rather than the code: the timed
count with the dial off is seven, not six, and the bucket count two, not three.
Both had been counted by eye off the production dump.

## Not done

- **AlarmKit**, which is the only thing that answers the literal ask. Next.
- **A live count on later rungs**, which needs a push to the device.
- The dial is per device: two phones are set separately.
