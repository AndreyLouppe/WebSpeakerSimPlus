# Process review, 25 December 2026

Asked for by the user after three usage limits in a row, with this order: token efficiency, then error
handling and transparency, then an automatic restart. The figures come from `npm run agents:usage`. One
unit is the price of a million input tokens; a five-hour allowance holds about 18.

## What the first three allowances gave

| Subject                           | Figure                                                                 |
| --------------------------------- | ---------------------------------------------------------------------- |
| Used                              | 48.5 units                                                             |
| Time until the limit              | 58, 25 and 41 minutes                                                  |
| Agents cut half-way by the limits | 5, 8 and 4                                                             |
| Finished                          | the pipeline and one feature (F03)                                     |
| Started, not finished             | three features (F01, F05, F26), four specs, the reference tests of F02 |
| By role                           | coordinator 31 %, tests 22 %, specs 19 %, builds 16 %, reviews 12 %    |
| By kind                           | contexts written 45 %, output 31 %, contexts read 23 %                 |

## What went wrong

1. **Too much at once.** Up to 11 agents on 9 features. Every limit cut all of them, and one feature
   was finished.
2. **Contexts too large.** An agent carried about 220,000 tokens in each request and up to 365,000.
   Every further step paid for them.
3. **Contexts paid for twice.** 46 times a whole context was written again: 27 times after a summary,
   14 times after a limit, 5 times for other reasons. That is 18 % of everything.
4. **Outputs too long.** A third of the text read back from commands came in outputs of more than
   20,000 characters.
5. **Agents too heavy at the start.** Each one began at 58,000 tokens, because it received every tool.
6. **One ceremony for all.** A chart went through the same five roles as a change of the solver.
7. **The cost was never said.** The user learnt about it from the limits. The old rate, about 8 units
   per feature, meant about 11 allowances for the rest of the list.
8. **Everything lay on one machine.** Nothing was pushed or handed over after the first stage, and the
   continuous integration has never run.
9. **After a limit, nothing happened** until the user wrote.

## What stays

- Reference tests and review by someone other than the builder. After a green gate, the review still
  found 6 defects in F03 and 21 in F26; one of them was an edit lost without a word.
- The legacy lock, the gate tied to one exact state of the files, one commit per feature.

## What changed

| Problem | Change                                                                                                   |
| ------- | -------------------------------------------------------------------------------------------------------- |
| 1       | At most two open features, checked by `npm run parity:status`, and two agents                            |
| 2, 3    | One agent per deliverable, handed over through files; none resumed after a pause or above 150,000 tokens |
| 4       | Long output goes to a file; the gate already prints only verdicts and the end of a failure               |
| 5       | Role files with six tools and a limit of steps                                                           |
| 6       | A short cycle for what changes no computed number, unit or file format                                   |
| 7       | `npm run agents:usage`, a "Cost" line in every cycle log, [STATUS.md](STATUS.md)                         |
| 8       | Unfinished work committed on its branch after each step; the bundle handed over at every merge           |
| 9       | The restart is scheduled at the start of each allowance ([how](README.md#restart-after-the-usage-limit)) |

Target: 4 units for a full cycle and 2 for a short one, which makes about 5 allowances for the rest of
the list. The cycle logs will tell whether that holds.
