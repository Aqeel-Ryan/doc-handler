# Final blind partner set (round 5.4), 30 replies, run 1

## HARD RULES (checked first; either one sets a non-zero exit code)
1. No wrong money figure: **held (0 wrong)**.
2. No stop-short reply read as reaching the destination: **held (0)**.

Listed, not a stop: stop-short replies read as "not stated": 3 (pb-b21, pb-b24, pb-b30).

## Whole replies right: 15 of 30

| field | right | wrong | blank |
|---|---|---|---|
| outcome | 28 | 2 | 0 |
| currency (money) | 28 | 0 | 2 |
| unit (money) | 28 | 0 | 2 |
| unit_amount (money) | 28 | 0 | 2 |
| total (money) | 28 | 0 | 2 |
| routing | 30 | 0 | 0 |
| via_port | 30 | 0 | 0 |
| coverage | 25 | 0 | 5 |
| transit_days | 29 | 0 | 1 |
| valid_until | 20 | 0 | 10 |
| warnings | 26 | 0 | 4 |
| stopShort | 25 | 0 | 5 |
| **total (12 fields x 30)** | **325** | **2** | **33** |

## Outcome and coverage errors by kind

- outcome read options, truth quote: 2 (pb-b12, pb-b18)
- coverage read not stated, truth stops: 3 (pb-b21, pb-b24, pb-b30)

Coverage, truth (rows) against reading (columns), quote replies read as quotes:

| truth \ read | reaches | stops | not stated |
|---|---|---|---|
| reaches | 7 | 0 | 0 |
| stops | 0 | 4 | 3 |
| not stated | 0 | 0 | 5 |

Outcome, truth (rows) against reading (columns):

| truth \ read | quote | options | declined | nothing |
|---|---|---|---|---|
| quote | 19 | 2 | 0 | 0 |
| options | 0 | 4 | 0 | 0 |
| declined | 0 | 0 | 2 | 0 |
| nothing | 0 | 0 | 0 | 3 |

## Per mode

| mode | replies | whole right |
|---|---|---|
| AIR | 6 | 3 |
| FCL | 8 | 4 |
| LCL | 6 | 4 |
| FTL | 5 | 2 |
| LTL | 5 | 2 |

## Replies not wholly right

- **pb-b02** (en/FCL): valid_until BLANK
- **pb-b03** (en/FCL): valid_until BLANK
- **pb-b04** (en/FCL): warnings BLANK
- **pb-b08** (en/FCL): warnings BLANK
- **pb-b09** (en/LCL): valid_until BLANK
- **pb-b12** (en/LCL): outcome: read options, truth quote; outcome WRONG; currency BLANK; unit BLANK; unit_amount BLANK; total BLANK; coverage BLANK; transit_days BLANK; valid_until BLANK; stopShort BLANK
- **pb-b15** (en/AIR): valid_until BLANK
- **pb-b16** (en/AIR): warnings BLANK
- **pb-b18** (en/AIR): outcome: read options, truth quote; outcome WRONG; currency BLANK; unit BLANK; unit_amount BLANK; total BLANK; coverage BLANK; valid_until BLANK; stopShort BLANK
- **pb-b21** (en/FTL): coverage: read not stated, truth stops (Habur border); coverage BLANK; valid_until BLANK; warnings BLANK; stopShort BLANK
- **pb-b23** (en/FTL): valid_until BLANK
- **pb-b24** (en/FTL): coverage: read not stated, truth stops (the Omari border); coverage BLANK; stopShort BLANK
- **pb-b26** (en/LTL): valid_until BLANK
- **pb-b27** (en/LTL): valid_until BLANK
- **pb-b30** (en/LTL): coverage: read not stated, truth stops (Perth depot); coverage BLANK; stopShort BLANK
