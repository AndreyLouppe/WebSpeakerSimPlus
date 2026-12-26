---
id: F09
title: Section at any angle, through an object
status: done
guide: '§2.3, §6.2'
---

# F09 · Section at any angle, through an object

## Goal

Look at the levels in the vertical plane that matters: along the aim of a turned loudspeaker, across the
audience, or from the corner of the terrace to the bar.

**Decision served (L13):** does the beam of this loudspeaker reach the last row and pass over the first ones;
how do the levels change along the way that the sound takes. Traps: a loudspeaker drawn in the section
although it stands far from the plane; a distance along the section read as a distance along X.

## EASE Focus 3 reference

The side view shows a vertical section, along the central axis of the selected object (§2.3); a lock keeps it
while another object is edited. A section plane is an object without acoustic effect, with two ends, a length
and an angle, turned by a handle in the plan (§6.2). Distances in the side view are counted along the plane.

Our choice: one section per project, which is either free or **attached to an object**. It follows that object
when it is moved or turned, and stays where it is when another one is selected: the lock is not needed.

## Behaviour

- **The plane** goes through a point, at an angle seen from above: 0° along +X, positive towards stage left
  (+Y), from −180° to 180°. `D`, the distance along it in meters, grows in this direction. At 0°, D is X:
  every existing project looks and computes as before.
- **Venue inspector**, `Section`: `Through` lists `Free position` and every source, sub array, microphone and
  audience zone. Free: `Point X`, `Point Y`, `Angle`. Attached: the three are shown, not editable, and the
  hint says `Follows Main L`. A source or sub array gives its position and its azimuth. A microphone or a
  zone gives its position (a zone: the middle of its center line) and 0°.
- **Inspector of a source, sub array, microphone or zone:** button `Section through it`; when attached
  already `Section passes through it`, disabled.
- Deleting the object leaves a free section at its last place. A copy of the object is not attached.
- **Numbers:** X, Y and angle are shown as stored, with up to 2 decimals and no useless zeros (at 0°,
  `Y` keeps one, as before), and never `-0.0`.
- **Plan:** the line is drawn at its angle over the whole plan, with an arrow at its right end and the label
  `Section Y = 3.5 m` at 0° as today, else `Section −7° · Main L`. The line can be dragged by its label:
  it moves at right angles to itself. A round handle near the arrow turns it around its point (steps of 1°
  from its angle; with Shift, multiples of 15°). It is taken within 14 px; an object under the pointer
  comes first. A press that moves less than 3 px is no drag. Both make an attached section free. One undo step each.
- **Section view:** horizontal axis D. Its range is the part of the line that lies in the plan bounds. At 0°
  it stays the range of today. The title says `Side section (D–Z @ −7° through Main L)`.
  - Zones are drawn where the plane cuts them, as a line at floor and one at ear height. A zone that is not
    cut is not drawn, except at 0°, where it stays faded as today.
  - Sources, arrays and microphones are drawn at their D and height. Those farther than 1 m from the plane
    are faded; a selected one has the distance after its name: `Front Fill (4.2 m off)`. At 0° too: this
    is new.
  - The aim line of a source and the edges of its coverage (the aim ± half the vertical angle, in the
    vertical plane of the source) are their projections on the plane, at every angle, 0° included: a box
    turned backwards is drawn backwards. A source whose projected aim is under a tenth of its length has
    no aim line.
  - While the followed object is dragged, the reading under the pointer adds how far it was moved since
    the press: `moved 1.00 m along, 0.20 m up`.
  - Dragging moves the object along the plane and in height; its distance from the plane is kept.
    An object to which the section is attached takes the plane along.
  - A layout picture of the section is shown at 0° only; at another angle a line under the list of
    pictures says `Section picture: 0° only`, and its inspector `Shown when the section is at 0°`.
- **Levels against distance (F04), captions, report, MCP** use the same plane: axis `Distance along the
section (m)` when the angle is not 0, else as today.

## Data model

`SectionBounds2D` gains optional fields; all absent = today:

- `angleDeg?: number` (0), `throughXM?: number` (0): the point is (`throughXM`, `sliceYM`).
- `attachedTo?: { kind: 'source' | 'array' | 'mic' | 'zone'; id: string }`. When the object is missing, the
  stored point and angle hold. They are refreshed when the object is deleted, not on each move.
- Damaged values (not finite, unknown kind) count as absent. Angles are wrapped to (−180°, 180°].

## Contract

`src/model/section-plane.ts`, without DOM:

- `resolveSectionPlane(scene): SectionPlane` with `xM`, `yM`, `angleDeg`, `dMin`, `dMax`, `zMin`, `zMax`,
  `attachedTo: { kind, id, name } | null`. At 0°, `dMin`/`dMax` are `xMin`/`xMax` of the section bounds.
  D is counted so that the point (`xM`, `yM`) has `D = xM` at 0° and `D = 0` at every other angle.
- `sectionToWorld(plane, d, z): Vec3`, `worldToSection(plane, point): { d; z; offM }`; `offM` is positive
  towards the left of the direction of D.
- `cutZone(plane, zone): { dStart; dEnd; zStart; zEnd } | null`, floor heights, `dStart < dEnd`; null when the
  common length is under 0.1 m. Zones are trapezoids along X whose half-width and height change linearly.
- `src/physics/summation-solver.ts`: `evaluateSectionGrid` computes each cell at `sectionToWorld`;
  the result's `bounds` hold `dMin`/`dMax` as `xMin`/`xMax`, and the result has `plane` beside them.
- `src/physics/level-profile.ts`: `cutAudienceAreas` and `evaluateLevelProfile` along the plane; `xM` holds D.
- Store: `setSectionPlane(patch, txKey?)`, `attachSection(ref | null)`; `setSliceYM` stays. Moving
  or turning an attached section makes it free at its present place first; `attachSection(null)` keeps the place.
- When the line misses the plan bounds, D runs from −L/2 to L/2, with L the length of the plan along X.
  `cutZone` does not stop at `dMin` or `dMax`: a zone may reach out of the plan, as today.
- MCP: `render_view` takes `sectionAngle`, `sectionX` and `sectionThrough` (an id) beside `sliceY`;
  `edit_project` sets the fields; `describe_project` names the plane; `evaluate_points` along the section uses it.
- Test IDs: `section-through`, `section-x`, `section-y`, `section-angle`, `btn-section-through`.

## Acceptance criteria

- [x] AC1 (unit, oracle): plane, D, distance from the plane and cuts of zones: worked examples at 0°, 90°, −30°,
      180°, a zone cut at a corner, backwards zones, a plane that misses everything.
- [x] AC2 (unit, oracle): levels in the section are those of single points at the same places, for all summation
      modes; turning the whole scene and the plane by the same angle leaves the section unchanged (±0.01 dB).
- [x] AC3 (unit, oracle): with the new fields absent, grid, profile, bounds and saved file are identical to those
      before the feature.
- [x] AC4 (unit): attached: move, turn, delete, undo, copy, damaged reference; one undo step per action.
- [x] AC5 (E2E): through a turned top: the line in the plan lies on its aim; the level under the pointer in the
      section is the one that a microphone at that place shows.
- [x] AC6 (E2E): drag the line and the handle, drag a source in an angled section: its distance from the plane is
      unchanged; the section view matches the plan after undo.
- [x] AC7 (E2E): F04 graph, caption, report and saved picture name the angle and the object; nothing in them says
      `X` for a distance that is not X.
- [x] AC8 (MCP): plane through a loudspeaker: picture, points, description.
- [x] AC9: at 0° screenshots of plan and section equal those of before, apart from the arrow (with its
      handle), the faded objects, and the aim and coverage drawing of turned sources.
- [x] AC10: section time at an angle within 10 % of the time at 0°.

## Out of scope

Several saved section planes. Ends chosen by hand. Zones with an orientation (F10). Side view with the source
always on the left. Layout pictures on angled planes.

## Cycle log

| Step   | Result                                                                                                 |
| ------ | ------------------------------------------------------------------------------------------------------ |
| Spec   | Written by the coordinator, without an agent.                                                          |
| Oracle | 72 tests; four planted defects caught. Three open points settled in the contract.                      |
| Build  | Gate green; the first version of the map was 1.5 times slower at 40°, seen by the measurement of AC10. |
| Review | No blocker, 7 minor, and one major defect that is older than the feature: `-0.5` was stored as +0.5.   |
| Fixes  | All done. Five planted defects: two passed at first, all caught now.                                   |
| Cost   | About 4.1 units: reference tests 0.2, build 2.1, review 0.7, fixes 0.6, about 0.5 of the conversation. |

## Retrospective

- **A minus sign was lost in every number field** since before the fork: the field was written again at `-0`.
  Our browser tests used `fill`, which sets the text in one go, so no test ever typed. L15.
- **"As before at 0°" kept an old error**: boxes turned backwards were drawn aiming at the audience. The review
  weighed it against the plan; the spec had made it a criterion. Compare old drawings with the truth first.
- The two defects that the first tests missed were states between two gestures, and a rule of one kind of object.
