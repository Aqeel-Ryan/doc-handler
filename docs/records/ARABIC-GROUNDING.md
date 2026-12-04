# Arabic grounding (the check of what the model read from Arabic text)

The check keeps a model's value only when the sentence states it. Words below were added to the check only; no model instruction or schema changed. Code: `packages/intake/src/read/arabic.ts`. Text is compared with vowel marks and tatweel dropped, one alef, ى as ي, ة as ه; attached و ف ب ل ال are allowed on nouns, و ف ب on numbers.

## Words added

| What | Words |
|---|---|
| FCL | حاوية، حاويات، حاويتين، حاويتان، كونتينر، كونتينير، كونتينرات، كونتينرين |
| LCL | تجميع، تجميعي |
| AIR | بالجو، جوا (جوًا)، جوية، طائرة |
| FTL | تريلا، تريلة، تريلات، تريلتين، تريلتان، برادة، برادات، برادتين، برادتان |
| LTL | تجميع، تجميعي، طبلية، طبليات، طبليتين، طبليتان، منصتين، منصتان |
| Reefer (images) | برادة، برادات، برادتين، برادتان |
| Container type (size AND kind together) | sizes 20/40/45 (with or without قدم / أقدام); high cube: هاي كيوب، مرتفعة، عالية; reefer: مبردة، مبرد; standard: ستاندرد، ستاندارد، قياسية، عادية; open top: مفتوحة السقف، مفتوحة من الأعلى. Order "size kind" or "حاوية/كونتينر kind (بحجم، مقاس، قياس) size" |
| Counts | واحد(ة)، اثنان، اثنين، اثنتين، اثنتان، ثلاث(ة)، أربع(ة)، خمس(ة)، ست(ة)، سبع(ة)، ثمان، ثماني(ة)، تسع(ة)، عشر(ة)، أحد عشر، إحدى عشرة، اثنا عشر، اثني عشر |
| Duals (two of that noun only) | containers: حاويتين/ان، كونتينرين/ان; trucks: شاحنتين/ان، تريلتين/ان، برادتين/ان; pallets: منصتين/ان، طبليتين/ان; pieces: قطعتين/ان، طردين/ان، صندوقين/ان، كرتونتين/ان |
| Months | يناير، فبراير، مارس، أبريل، مايو، يونيو/يونيه، يوليو/يوليه، أغسطس، سبتمبر، أكتوبر، نوفمبر، ديسمبر; كانون الثاني، شباط، آذار، نيسان، أيار، حزيران، تموز، آب، أيلول، تشرين الأول، تشرين الثاني، كانون الأول |
| Date forms | day [من] [شهر] month [year]; نهاية / آخر / أواخر [شهر] month [year]; Western or Arabic-Indic digits |
| Transit days (partner replies) | يومين، يومان (2); يوم واحد (1); number word + أيام / يومًا |
| Units (partner replies) | per container: حاويتين، حاويتان; per truck: شاحنات، شاحنتين، شاحنتان، تريلا، تريلة، تريلات، برادة، برادات; per pallet: طبليات، طبليتين، منصات، منصتين |
| Table row equipment | the container type words above |

## Words that must NOT ground (tests: `packages/intake/test/arabic-grounding.unit.test.ts`)

- بحري، بحرًا، بري: sea or road alone states neither a full nor a part load, so no mode.
- جواز، جواب (not air); برادة حديد / برادة خشب (filings, not a truck); شحنة (not a container).
- حاوية 40 قدم (no kind), حاوية مبردة (no size), هاي كيوب alone.
- حاويات (no number); يوم الاثنين، الأربعاء، خمسين، خمسة وعشرين، ثلاثمائة; خمسة عشر is not 5 or 10; حاويتين is not two trucks.
- أسبوعين (weeks are not turned into days); a month with no day; "40 اب"; كانون or تشرين الأول with no day.

Not added: weights written as words (طنين), Incoterms in Arabic words, Maghrebi month names (جانفي and the like).

## Replay before and after (216 cases: mail, partner, partner-fresh, partner-heldout, image; no live call)

| case | field | before | after | truth |
|---|---|---|---|---|
| image/rfq-whatsapp-arabic | mode | dropped | FCL | FCL |
| image/rfq-whatsapp-arabic | container type / size | dropped | 40HC / 40 | 40HC |
| image/rfq-whatsapp-arabic | ready date | dropped | 2026-12-20 | 2026-12-20 |
| image/wa-arabic | validity | dropped | 2026-12-20 | 2026-12-20 |
| image/ar-sheet-western | validity | dropped | 2026-12-31 | 2026-12-31 |
| image/ar-sheet-indic | validity | dropped | 2026-12-20 | 2026-12-20 |
| partner-fresh/fr-22 | transit days | dropped | 2 | 2 |

No other field of an Arabic case changed. Mail cases: no change. The two other changed cases (image/merged-two-origins, partner-fresh/fr-15) come from the blank-currency options, not from these words.
