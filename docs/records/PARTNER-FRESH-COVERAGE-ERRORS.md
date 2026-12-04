# Wrong coverage readings of the whole flow, by direction (set "fresh", 11 wrong of 30)

Generated free from the saved answers: `pnpm exec tsx tools/scripts/coverage-errors.ts --set=fresh`.

| direction | count |
|---|---|
| A: read as reaching the destination (or not stated) when it STOPS SHORT | 3 |
| D: right direction, the place was dropped (read without the delivery place) | 7 |
| E: only the kind of place differs (port / airport / door / null) with the same place | 1 |

| case | truth | read |
|---|---|---|
| fr-01 (A) | `{"from":"port","to":"port","covers_to":"Jebel Ali"}` | `{"from":"port","to":"port","covers_to":null}` |
| fr-03 (A) | `{"from":"port","to":"port","covers_to":"Jebel Ali"}` | `{"from":null,"to":"port","covers_to":null}` |
| fr-09 (D) | `{"from":"port","to":"port","covers_to":"Hamad Port"}` | `{"from":null,"to":"port","covers_to":null}` |
| fr-13 (D) | `{"from":"airport","to":"airport","covers_to":"DOH"}` | `{"from":"airport","to":"airport","covers_to":null}` |
| fr-14 (D) | `{"from":"airport","to":"airport","covers_to":"DOH"}` | `{"from":"airport","to":"airport","covers_to":null}` |
| fr-16 (D) | `{"from":"airport","to":"airport","covers_to":"DOH"}` | `{"from":"airport","to":"airport","covers_to":null}` |
| fr-17 (A) | `{"from":"airport","to":"airport","covers_to":"DOH"}` | `{"from":"airport","to":"airport","covers_to":null}` |
| fr-20 (D) | `{"from":"airport","to":"airport","covers_to":"DOH"}` | `{"from":"airport","to":"airport","covers_to":null}` |
| fr-26 (D) | `{"from":"door","to":"door","covers_to":"Doha"}` | `{"from":null,"to":"door","covers_to":null}` |
| fr-28 (D) | `{"from":"door","to":"door","covers_to":"Doha"}` | `{"from":"door","to":"door","covers_to":null}` |
| fr-29 (E) | `{"from":"door","to":"door","covers_to":"Doha"}` | `{"from":null,"to":"door","covers_to":"Doha"}` |

What this means for the safeguard: direction A is the dangerous one (a rate that stops short is taken as reaching), B and C send a person to the review with a wrong place, D and E lose detail but not the meaning. The coverage confirmation on every chosen quote exists for A.
