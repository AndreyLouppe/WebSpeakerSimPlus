# WebSpeakerSim and EASE Focus 3: feature matrix

Reference: AFMG, _EASE Focus 3 User's Guide_, 82 pages, revision of February 2019
([guide page](https://www.afmg.eu/en/ease-focus-3-users-guide)), completed with the
[upgrade history](https://www.afmg.eu/en/ease-focus-upgrade-history) up to version 3.1.321.
Section numbers (§) are those of the guide. "Before the fork" describes upstream commit `d7132fc`.

Status: **done** (merged in this fork), **in progress**, **planned**, **out** (not possible or not
wanted here). [STATUS.md](STATUS.md) says where the open ones stand.

## Gaps, in the planned order

| ID  | EASE Focus 3 feature                                                                   | §          | Before the fork                                             | Status  |
| --- | -------------------------------------------------------------------------------------- | ---------- | ----------------------------------------------------------- | ------- |
| F01 | Map bandwidth of 1/3, 1 or 3 octaves around any 1/3-octave centre                      | 4.1        | Single frequencies are pure tones, octave centres only      | done    |
| F02 | Hybrid summation: complex between sources below a limit, power above                   | 4.2, 4.3   | Always complex, at every frequency                          | done    |
| F03 | Distribution graph with class width, standard deviation, share within a range, count   | 4.5        | Fixed 2 dB classes, no figures                              | done    |
| F04 | Levels against distance along the section, on each audience area                       | 4.4        | Missing                                                     | done    |
| F05 | Sub arrays: stacked boxes, one-sided arrays, width or spacing, usable frequency limit  | 3.1        | One layer, centred, spacing only                            | done    |
| F06 | Move, rotate, flip, copy and delete several objects together                           | 2.2, 2.16  | One source at a time, no copy                               | done    |
| F27 | Stack box on box, beside, on the ground; space evenly; copy to the other side          | 2.17       | Missing                                                     | done    |
| F28 | Auto Time-Alignment in phase at the crossover, with the setting before and after       | none       | First arrivals only; inverted reference ignored             | done    |
| F07 | Named sets of active sources and of visible audience areas                             | 4.8, 4.9   | One switch per object, no sets                              | done    |
| F08 | Relative map: highlights what is outside a tolerance around the average                | 4.1        | Automatic colour windows around the average only            | done    |
| F09 | Section plane at any angle, side view along the axis of an object, lock                | 2.3, 6.2   | Section parallel to the throw axis only                     | done    |
| F10 | Audience zones with an orientation, sector and ring shapes, several slopes, copy areas | 2.4–2.6    | One trapezoid along the throw axis, one slope               | done    |
| F11 | Picture export and copy to the clipboard for every view                                | 4.10       | Missing                                                     | done    |
| F12 | Printable report of the whole project                                                  | 4.11       | Missing                                                     | done    |
| F13 | Layout picture behind the plan and the section, scaled with two points                 | 6.1        | Missing                                                     | done    |
| F14 | Line arrays: flown or ground-stacked, splay angles, presets, limits, gain grouping     | 2.10–2.14  | Missing                                                     | done    |
| F15 | Auto-splay (conventional, arcuate, spiral) and overlap regions                         | 2.12, 2.13 | Missing                                                     | done    |
| F16 | Standard input signals, band levels as an analyser reads them                          | 4.3        | Pink and a "music" contour, levels as if all power is there | planned |
| F17 | Receivers tied to an audience area; response in bands, relative to a chosen receiver   | 4.6, 4.7   | Free microphones, absolute response                         | planned |
| F18 | Background noise per band, signal-to-noise map                                         | 6.11       | Missing                                                     | planned |
| F19 | Global filter, bypass and solo, filter file import and export                          | 6.4        | One EQ per group, no global filter                          | done    |
| F20 | Height limits, position from the lowest or highest point, snap to the ground           | 2.11, 6.3  | Position of the reference point only                        | planned |
| F21 | Move the origin; enter areas as distance and angle, for a laser rangefinder            | 2.5, 6.10  | Missing                                                     | planned |
| F22 | Grid and snap options, metres or feet                                                  | 5.1–5.3    | Fixed 5 cm snap, metres                                     | planned |
| F23 | Project title, company, author, notes; ear height presets                              | 2.1        | Name only, one ear height per zone                          | planned |
| F24 | Interface in French                                                                    | 5.3        | English                                                     | planned |
| F25 | System definition exported as text                                                     | history    | Missing                                                     | planned |

## Beyond EASE Focus 3

| ID  | Feature                                                                                 | §    | Before the fork                                     | Status |
| --- | --------------------------------------------------------------------------------------- | ---- | --------------------------------------------------- | ------ |
| F26 | MCP server: an AI assistant builds, computes, compares and draws systems by itself      | none | Missing                                             | done   |
| F29 | Broadband maps with a precision that can be set, on several cores                       | none | One tone per 1/3 octave, one core                   | done   |
| F30 | Work kept per tab, a word when calculation or storage fails (from the original project) | none | Two tabs overwrote each other, failures were silent | done   |
| F31 | Bands of line arrays right in every direction                                           | 4.2  | Up to 6 dB wrong off the aim                        | done   |
| F32 | Real GLL files come in right, line array boxes with their own sources                   | 3.2  | Horns on their side, no crossover, level invented   | done   |
| F33 | Interface with priorities: result first, then the selected object                       | none | Everything had the same weight                      | done   |
| F34 | Own boxes from curves, with labels that say what is measured and what is a guess        | none | Level made up without a word, floor counted twice   | done   |
| F35 | Subwoofers and bass bins calculated from the plan of a box and its driver               | none | Another program needed                              | done   |
| F36 | Recipes written by any AI from a plan, checked by the app                               | none | The user types every figure                         | done   |
| F39 | Tops with several ways, from curves or plans of each way and the angles of its horns    | none | One curve and one pair of angles for the whole box  | done   |

## Out of reach

| EASE Focus 3 feature                         | §         | Reason                                                                    |
| -------------------------------------------- | --------- | ------------------------------------------------------------------------- |
| Plug-ins inside GLL files, secondary windows | 2.18–2.19 | Compiled manufacturer code, closed interface                              |
| Steerable columns through a DLL              | 2.15      | Windows library supplied by each manufacturer                             |
| FIRmaker, XGLC export                        | 6.8, 6.9  | Licensed AFMG technology, closed format                                   |
| Encrypted or restricted GLL data             | 2.9       | The importer reads what the file exposes and falls back to its data sheet |

## Already equal or better in WebSpeakerSim

| Subject                  | WebSpeakerSim                                                   | EASE Focus 3                                          |
| ------------------------ | --------------------------------------------------------------- | ----------------------------------------------------- |
| Ground reflection        | First-order image source with directivity                       | Direct field only (§4.2)                              |
| Sub array types          | Broadside, cardioid, end-fire, delay arc, with the box schedule | Straight arrays only; others built by hand (§3.1–3.2) |
| Response at a microphone | 241 points, magnitude, phase, group delay, export as `.frd`     | Octave or 1/3-octave levels (§4.7)                    |
| Time alignment           | Automatic delay and polarity between two groups at a microphone | Time response to read by eye (§6.7)                   |
| Level on stage           | Stage zones and audience-to-stage rejection                     | None                                                  |
| Loudspeaker sources      | GLL, CLF, FRD, data sheet builder                               | GLL (§2.9)                                            |
| Platform                 | Any browser, works offline                                      | Windows                                               |
