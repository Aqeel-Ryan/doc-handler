---
type: plan
status: current
summary: "Ports that carry two codes (Shanghai CNSHA/CNSGH): how they compare equal on sea legs, and the audit of every curated seed port against the UN/LOCODE release."
known-issues:
  - "Only the clear cases are aliased. The 'Pt' sub-entries UNECE lists beside a port (CNNBG Ningbo Pt, CNQDG Qingdao Pt, CNSZP Shenzhen Pt, CNSHG Shanghai Pt is the one exception, aliased on request) are not."
  - "Rows already saved with an old code (legs, rate lines, margin rules, company aliases) keep it; matching reads it as the canonical code, so nothing needed rewriting."
aliases: ["Port codes"]
tags: [marsa/workflow, marsa/reference]
---
# Port codes with two spellings

**Rule.** On a SEA (also road and rail) leg the codes in `SEA_CODE_ALIASES` (`packages/kernel/src/port-codes.ts`) mean the same place as their canonical code and compare equal everywhere a code is compared: the resolver and port index (so jobs, quotes and rate lanes), file-match (job against documents), leg and hub matching, and the arrival-notice hub check. On an AIR leg a code is read as UNECE has it (CNSHA = Shanghai Hongqiao Airport). The text and raw code as extracted stay on the document and the leg; the code saved for matching is the canonical one. Migration 0105 repaired the five seed rows.

| Seed code | UNECE (release 2025-1) | Canonical (sea) | Alias kept |
|---|---|---|---|
| CNSHA | airport (function `4`), "Shanghai Hongqiao International Apt" | CNSGH (Shanghai, `12345---`) | CNSHA, CNSHG (Shanghai Pt) |
| CNNGB | airport, "Ningbo Lishe International Apt" | CNNBO (Ningbo, `12-4----`) | CNNGB |
| CNSZX | airport, "Shenzhen Baoan International Apt" | CNSNZ (Shenzhen, `12345---`) | CNSZX |
| CNTAO | airport, "Qingdao Jiaodong International Apt" | CNQIN (Qingdao, `12-45---`) | CNTAO |
| QAMES | not in the table; Mesaieed is "Umm Sa'id (Mesaieed)" | QAUMS (`1-3-----`) | QAMES |

## Audit of the other 43 seed ports
All have the port function and the right code. Twelve have a different display name in UNECE; the seed already carries UNECE's wording as an extra name, so nothing changed: QAHMD ("BGN/PCGN1956 - HAMAD"), AEKHL (Mina Khalifa/Abu Dhabi), SADMM (Ad Dammam), CNYTN (Yantian Pt), INNSA, INMAA, BEANR (Antwerpen), MYPKG, AEMZD, PKBQM (Muhammad Bin Qasim/Karachi), BHMIN (Mina Sulman Port), OMSTQ.

## Not changed (your call)
UNECE also lists sub-entries "Pt" for ports above (CNNBG Ningbo Pt, CNBLG Beilun Pt, CNQDG Qingdao Pt, CNSZP Shenzhen Pt, CNSHK Shekou Pt, CNCWN Chiwan Pt, CNWGQ Waigaoqiao Pt, CNYSA/CNYSN Yangshan). They are real terminals of those ports; aliasing them would make a terminal equal to the whole port, so they are left as separate places.
