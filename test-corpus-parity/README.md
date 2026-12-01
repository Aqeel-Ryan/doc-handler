---
type: reference
status: current
summary: "Made-up documents of the seven Phase 3 types (CMR, air waybill, sea waybill, DG declaration, phytosanitary and health certificates, VGM): a PDF and four degraded scans each, with ground truth."
tags: [marsa/fixtures]
---
# Parity corpus (synthetic)

Every company, vessel and number here is made up. 10 documents, each as a PDF with a text layer and four scans: skewed 4 degrees, speckled, low resolution (520 px wide, JPEG), and a phone photo (perspective, uneven light, blur, tilt). `ground-truth.json` lists what each says by catalogue path. Regenerate with `pnpm fixtures:parity` (same files every time). Read by the accuracy gate `packages/module-consistency/test/parity.golden.test.ts`.
