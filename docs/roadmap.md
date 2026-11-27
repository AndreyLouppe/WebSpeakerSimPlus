# WebSpeakerSim Roadmap & Deferred Work

This document tracks planned acoustic solver extensions, array-design tools, and CAD workflow upgrades for `WebSpeakerSim`.

---

## 1. Flown Line Arrays & Splay-Angle Designer

`WebSpeakerSim`'s 6-DOF 3D rigid-body radiator model (`src/physics/transform3d.ts`) is already structured so multi-element flown arrays can plug into the same complex summation solver as point sources and subwoofer arrays:

- **Flown Array Entity & Rigging Geometry:**
  - Add a first-class `LineArray` entity supporting bumper trim height `(x, y, z)`, bumper tilt, cabinet count (`2`–`24` boxes), per-box inter-cabinet splay angles, mechanical pin-stop constraints, and symmetric L/R mirroring.
  - Render individual cabinets and acoustic aiming vectors accurately in both the 2D Side Section and Plan CAD viewports.
- **Automated Splay-Angle & Level Shading Optimizer:**
  - Compute target splay angles from the selected audience zone profile (orchestra + raked seating + balcony) to equalize front-to-back SPL coverage.
  - Support per-box or per-zone DSP shading (level trim, delay, HF air-loss compensation, and FIR/all-pass contour filters).
- **Multi-Element `.GLL` Array Support:**
  - Extend the `.gll` binary importer (`src/library/importers/gll/`) to parse line-array configurations, rigging frame offsets, and manufacturer splay-angle presets.

---

## 2. Additional Room Boundaries & Acoustic Occlusion

Currently, `WebSpeakerSim` models direct-field summation plus a toggleable 1st-order ground-plane reflection (`Z = 0 m`) via Householder pose mirroring (`reflectPoseAcrossPlane()`). Planned physical acoustics upgrades:

- **Side Walls, Rear Wall & Ceiling Reflections:**
  - Extend the planar image-source model to support configurable room boundary planes with frequency-dependent absorption coefficients (or broad reflection attenuation) so engineers can inspect slap-back, side-wall comb filtering, and rear-wall low-frequency cancellation.
- **Balcony Overhang & Architectural Occlusion:**
  - Add 3D ray-plane line-of-sight intersection checks against overhanging balconies, stage walls, and architectural obstacles so upper-balcony underside shadowing is predicted accurately when designing under-balcony fill loudspeakers.

---

## 3. CAD Floorplan Underlay & Venue Drawing Tools

Make it fast to model real venues directly from architectural drawings instead of manually entering bounding rectangles:

- **Scaled Floorplan Image / SVG / DXF Underlay:**
  - Import venue floorplans and side-elevation drawings (`PNG`, `JPG`, `SVG`, and basic 2D `DXF` polylines) as semi-transparent background layers in the Plan and Section CAD viewports.
  - Provide a two-point reference ruler tool (`Set Scale`) to calibrate real-world meters and align the venue origin `(0, 0)` and rotation.
- **Custom Polygon Audience Zones & Obstacles:**
  - Expand audience zones beyond rectangular and trapezoidal surfaces to arbitrary multi-vertex polygons (with interactive vertex insertion/dragging in the Plan viewport) and define non-audience acoustic obstacle surfaces for occlusion modeling.
