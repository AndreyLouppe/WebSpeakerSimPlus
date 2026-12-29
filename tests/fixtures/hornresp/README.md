# Exports of Hornresp

Rows of real files that Hornresp 55 wrote, thinned out, with its headers, tabs and line ends. They come from
[wavebox](https://github.com/Padwaywaydonc/wavebox) (MIT License, copyright 2026 Padwaywaydonc), folder
`tools/hornresp/exports`:

| File                     | Original            | Kept                 |
| ------------------------ | ------------------- | -------------------- |
| `sealed-floor-all.txt`   | `sealed2pi_all.txt` | every 12th frequency |
| `sealed-free-all.txt`    | `sealed4pi_all.txt` | every 12th frequency |
| `bandpass-spl-phase.txt` | `bp4_spl.txt`       | every 6th frequency  |
| `bandpass-impedance.txt` | `bp4_ze.txt`        | every 40th frequency |

The first two are one closed box, on the floor (`Ang = 2.0 x Pi`) and with air all round (`4.0 x Pi`).

`box-results.json` holds the results of nine more boxes of that project at eleven frequencies: level, impedance
and travel of the cone out of `<name>_all.txt`. Their designs are in `tools/calibrate.py` there; the tests write
them down again as design records.
