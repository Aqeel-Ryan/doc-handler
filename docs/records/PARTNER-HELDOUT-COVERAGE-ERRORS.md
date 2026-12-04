# Wrong coverage readings of the whole flow, by direction (set "heldout", 11 wrong of 25)

Generated free from the saved answers: `pnpm exec tsx tools/scripts/coverage-errors.ts --set=heldout`.

| direction | count |
|---|---|
| A: read as reaching the destination (or not stated) when it STOPS SHORT | 3 |
| C: wrong place (both name a place, they differ) | 1 |
| D: right direction, the place was dropped (read without the delivery place) | 6 |
| E: only the kind of place differs (port / airport / door / null) with the same place | 1 |

| case | truth | read |
|---|---|---|
| ho-fcl-01 (D) | `{"from":"port","to":"port","covers_to":"Hamad Port"}` | `{"from":"port","to":"port","covers_to":null}` |
| ho-fcl-05 (A) | `{"from":"port","to":"port","covers_to":"Dammam"}` | `{"from":null,"to":"port","covers_to":null}` |
| ho-lcl-01 (D) | `{"from":"port","to":"port","covers_to":"Doha"}` | `{"from":"port","to":"port","covers_to":null}` |
| ho-lcl-05 (A) | `{"from":"port","to":"port","covers_to":"Hamad Port"}` | `{"from":"port","to":"port","covers_to":null}` |
| ho-air-02 (D) | `{"from":"airport","to":"airport","covers_to":"DOH"}` | `{"from":"airport","to":"airport","covers_to":null}` |
| ho-air-04 (E) | `{"from":"airport","to":"airport","covers_to":"DOH"}` | `{"from":null,"to":null,"covers_to":"DOH"}` |
| ho-ftl-01 (C) | `{"from":"door","to":"door","covers_to":"Doha"}` | `{"from":"door","to":"door","covers_to":"DOHA DOOR TO"}` |
| ho-ftl-02 (A) | `{"from":"door","to":null,"covers_to":"Abu Samra border"}` | `{"from":null,"to":"port","covers_to":null}` |
| ho-ftl-05 (D) | `{"from":"door","to":"door","covers_to":"Doha"}` | `{"from":"door","to":"door","covers_to":null}` |
| ho-ltl-02 (D) | `{"from":"door","to":"door","covers_to":"Doha"}` | `{"from":null,"to":"door","covers_to":null}` |
| ho-ltl-04 (D) | `{"from":"door","to":"door","covers_to":"Doha"}` | `{"from":null,"to":"door","covers_to":null}` |

What this means for the safeguard: direction A is the dangerous one (a rate that stops short is taken as reaching), B and C send a person to the review with a wrong place, D and E lose detail but not the meaning. The coverage confirmation on every chosen quote exists for A.
