---
id: F10
title: Audience zones that turn, with other shapes and slopes
status: done
guide: '§2.4–2.6'
---

# F10 · Audience zones that turn, with other shapes and slopes

## Goal

Draw the ground as it is: an audience at an angle to the stage, a ring around it, flat first and then a
slope, a terrace with steps.

**Decision served (L13):** where people really stand, so that averages, shares and sections speak of them.
Traps: two zones that overlap by a small angle, whose places the upper one takes; a slope drawn right in the
section and wrong on the map; a ring whose front is the wrong arc.

## EASE Focus 3 reference

A zone is a rectangle, a circular sector, an annular sector, an isosceles or a right-angled trapezoid, with
an orientation, a depth and the measures of its shape (§2.5). It holds one or more audience areas: a profile
of distances from the front and heights. The profile can be copied to other zones, adapted to their depth (§2.6).
Zones are moved, turned and resized with handles in the plan.

Our choice: one profile line per zone, without gaps, in place of a list of areas. A gap is a second zone.

## Behaviour

- **Frame of a zone:** the middle of its front edge is at (`xStart`, `yCenter`). Its depth is `xEnd − xStart`.
  `orientationDeg` (0) turns the zone around that point; the depth runs in this direction, seen from above,
  0° along +X, positive towards +Y. `d` is the distance from the front in this direction, `v` to its left.
- **Inspector**, `Shape`: `Trapezoid` (today; equal widths: rectangle), `Right-angled, left side straight`,
  `… right side straight`, `Circular sector`, `Ring sector`. Then `Direction` (°), `Depth`, and by shape
  `Front width`, `Back width`, or `Sweep angle`, `Inner radius`. `Start X`, `End X` and `Center Y` of today
  stay for a trapezoid at 0°; else they are called `Front X`, `Front Y` and `Depth`.
  - Right-angled: the straight side is at right angles to the front; the other one takes the whole
    difference of width. The front keeps its middle.
  - Sector: corner at the front point, sides at ± half the sweep angle. Ring: the front point is the middle of
    the inner arc; the center of the circle lies `inner radius` in front of it. In both, `d` is the distance from the
    inner arc (from the corner), measured along the radius: heights follow the arcs.
- **Slope:** `Floor at front`, `Floor at back` as today, and `Add a break`: a list of points `d`, `Z` between
  both, ordered by `d`; two points with the same `d` make a step, and the one that comes from behind stays behind.
  A new break goes into the middle of the part behind the last one (or of the last part that has room), on the
  floor. Once the focus leaves the list, it is stored in order, within the undo step of the last edit, so that
  Tab follows the picture. Each has a bin. The section and a small
  drawing in the inspector show the line. At a step, the place itself belongs to the higher side.
- **Copy the slope to…**: choose zones; front and back heights, breaks (scaled to their depth) and ear height
  are copied, in one undo step.
- **Continue behind:** makes a zone that begins where this one ends: same direction, front width the back width
  (same sweep angle, inner radius plus depth), floor going on at the height of the back.
- **Change of shape:** the sweep angle and the inner radius stay stored while the shape has no use for them, change
  no figure, and are used again. They are calculated (about the same size) only when there are none. Between
  sector and ring the sweep stays, so the size changes with the radius.
- **Beyond the venue:** the inspector and the report name the share of the zone inside the venue
  (`shareInVenue`, the area the grid covers); the MCP warning says the same.
- **Entered backwards** (`X End` before `X Start`): the inspector says that breaks, shape and direction do not
  count. An edit that turns the zone forwards drops shape and direction and keeps the breaks, at their places.
- **Continue beside** (sector, ring): the same zone turned about the centre of the circle by the sweep angle, to
  the left; id and name as other copies, selected, one undo step (`besideZone`). Off at 360°.
- **MCP:** `edit_project` notes a named value that does nothing for the shape, and after a change of shape says
  the new measures and area (it does not change them by itself).
- **Plan:** a selected zone shows handles: middle (move), front point ball with a rod (turn; 1°, Shift 15°),
  the middle of the back edge (depth), a back corner (back width or sweep angle). A zone is moved only by its
  handle, so that a drag of the ground still moves the view. One undo step per drag, 3 px before it begins.
  The depth handle takes the first place along the back edge that is free and clear of the other handles; its
  readout adds `· last part 22.8 % up` when a break is left out or the slope of the last part changes.
- **Section** (F09): cuts of turned and curved zones, one line per piece, with breaks and steps. A section
  attached to a zone takes its direction.
- Move, turn, flip, copy of several objects (F06) turn zones too. Until now they moved without turning: the
  hint that said so goes.
- Report, captions, MCP: shape, direction and slope are named; `describe_project` gives outlines in words.

## Data model

Optional fields of `AudienceSurface`; all absent = today, to the last bit:

- `orientationDeg?: number`; `shape?: 'right-trapezoid' | 'sector' | 'ring'`; `straightSide?: 'left' | 'right'`
  (seen from the front point along the depth; default `left`); `sweepDeg?: number` (over 0 to 360, default 90);
  `innerRadiusM?: number` (over 0, default 5; a sector has 0).
- `breaks?: readonly { d: number; z: number }[]`.
- Damaged values count as absent; breaks outside 0 to depth are ignored, not deleted. A zone with a
  negative or no depth counts as today at 0° and as a trapezoid, whatever its shape says.

## Contract

`src/model/zone-geometry.ts`, without DOM; the four places that compute a shape today use it
(`evaluateSurfaceListenerZ`, `cutZone`, `group-edit`, the painter):

- `resolveZoneShape(zone): ZoneShape` (kind, orientationDeg, depthM, front point, widths or sweep and radius,
  profile as points from `d` 0 to depth).
- `zoneToWorld(zone, d, v)`, `worldToZone(zone, x, y): { d; v; isInside }`. For arcs `v` is the length of the arc.
- `floorHeightAt(zone, x, y): number | null`; null outside. The border is inside (1 nm).
- `outlineOf(zone, maxErrorM = 0.02): { x; y }[]`, counter-clockwise, from the front right corner.
- `areaOf(zone): number`, in m².
- `cutZonePieces(plane, zone): ZoneCut[]`, ordered by D, each linear within 1 cm of height; pieces that touch
  share their end. `cutZone` stays, for whole convex zones with one slope.
- `continueZone(zone): AudienceSurface`, `copySlope(from, to): AudienceSurface`.
- `listOverlaps(scene): { ids: [string, string]; areaM2 }[]` over 0.5 m², shown as a hint in the inspector.

Settled after the reference tests:

- A zone without new fields keeps the formula of today in `evaluateSurfaceListenerZ`, to the last bit.
- `v` on an arc is measured at the radius of the place itself. `cutZonePieces` drops runs under 0.1 m; the level
  profile has one area per piece.
- `continueZone`: level floor at the height of the back, front at the middle of the old back edge, same depth,
  role and ear height, a new id and name.
- A move in height takes the breaks along. A zone turned alone turns around its front point; several objects,
  around the point that F06 uses.
- An outline of 360° has a seam. A sector starts at its corner. A section attached to a zone goes through the
  middle of its center line, in its direction.

For the handles (AC6): `middleOf`, `zoneToWorld`, `withOrientation`, `turnZone` and `store.editSurface(id, edit,
txKey)`. The name of a turned or curved zone stands at 70 % of the depth, halfway to the left side.

## Acceptance criteria

- [x] AC1 (unit, oracle): inside or outside, `d`, `v`, floor height, outline and area of each shape at 0°, 30°, −90°
      and 180°, by hand; area of the outline against `areaOf`.
- [x] AC2 (unit, oracle): without the new fields every level grid, mask, statistic, cut and saved file is that of
      before; a turned zone in a scene turned with it has the same levels, mean and shares (within the grid).
- [x] AC3 (unit, oracle): profile with a break and a step: ear heights on the map, in the cut and in the levels
      against distance agree; the cut of a ring by a line that crosses it twice gives two groups of pieces.
- [x] AC4 (unit, oracle): continue, copy of a slope to another depth; group turn, flip, copy; twice flipped is unchanged.
- [x] AC5 (E2E): make a ring sector from the default zone with the inspector; map, outline and section agree at five places.
- [x] AC6 (E2E): each handle, one undo step; map and outline stay together during the drag.
- [x] AC7 (E2E): flat for 6 m, then 8 % up: heights in the section, level under the pointer as a microphone shows.
- [x] AC8 (MCP): create, edit and describe each shape; report names them.
- [x] AC9: map time with ten ring sectors within 1.3 times the time with ten trapezoids.

## Out of scope

Three ear heights to choose from (F23), positions as distance and angle (F21), gaps in a profile, polygons.

## Cycle log

| Step    | Result                                                                                                                                                                    |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Spec    | Written by the coordinator, without an agent.                                                                                                                             |
| Oracle  | 153 tests, five planted defects caught. Open points settled in the contract.                                                                                              |
| Build 1 | All but the handles. Rings take 1.01 to 1.07 times the time of trapezoids. Twelve planted defects: four passed at first, all caught now.                                  |
| Build 2 | The handles of AC6. Nineteen planted defects: six passed at first, all caught now.                                                                                        |
| Review  | Geometry exact (90,000 places). Two major: a zone outside the venue was left out of the averages without a word; the direct way to a step made it reversed. Seven minor.  |
| Fixes   | All nine. Four planted defects: two passed at first. The coordinator checked the share in the venue on 240 zones (0.2 points at most) and 100 zones through a saved file. |
| Cost    | About 5.2 units: reference tests 0.3, build 2.5, review 1.1, fixes 0.6, about 0.7 of the conversation.                                                                    |

## Retrospective

- **An old silence became a trap.** The map always left out what lies beyond the venue, but no old way led there.
  Turning a zone and `Continue behind` do. For a new gesture, ask which old limit it reaches.
- **The most direct way must give the right result.** Every part of the breaks was tested, but not the plain task
  "make a step" from an empty zone. The review found it by doing the work.
- **An agent deleted the shared scratch folder** in the middle of the review: L16.
