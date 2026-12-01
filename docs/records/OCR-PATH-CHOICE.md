---
type: record
status: current
summary: "Per page: which OCR reading was kept (cleaned or as it arrived) and the mean word confidence of each. From the recorded cassettes."
tags: [marsa/ocr, marsa/eval]
---
# OCR: which reading won, per page

Written by `pnpm ocr:paths` from `fixtures/ocr-cassettes`. Every page is read twice by the local OCR: cleaned (smooth if noisy, flatten light, straighten) and as it arrived. The reading with the higher mean word confidence is kept; a tie keeps the page as it arrived. Confidence is the engine's own, not a measure of correctness: [[docs/records/OCR-PREPROCESS-AB]] measures correctness on synthetic pages.

42 pages recorded this way: **cleaned won 22**, **as-it-arrived won 20**. Mean confidence of the kept reading 0.961; had the cleaned reading always been kept, 0.911.

| Page (recording) | Cleaned | As it arrived | Kept | Clean-up steps |
|---|---|---|---|---|
| 0486e42b87d8 | 0.970 | 0.988 | as it arrived | none |
| 079ccf6160a0 | 0.902 | 0.907 | as it arrived | none |
| 0b414766252a | 0.972 | 0.963 | cleaned | flatten, deskew -0.6° |
| 0da5c97a5060 | 0.968 | 0.959 | cleaned | flatten, deskew 4.3° |
| 0e5c20b14998 | 0.885 | 0.912 | as it arrived | none |
| 145bdf8e8a49 | 0.980 | 0.957 | cleaned | flatten, deskew 4.2° |
| 14baae34b0a4 | 0.911 | 0.911 | as it arrived | none |
| 17c7aca1be3e | 0.634 | 0.978 | as it arrived | none |
| 26b31ef6b78c | 0.967 | 0.969 | as it arrived | none |
| 353c48d10371 | 0.977 | 0.976 | cleaned | flatten, deskew -4.0° |
| 39b2ffaf0812 | 0.851 | 0.978 | as it arrived | none |
| 6ea3f9ffebf3 | 0.966 | 0.964 | cleaned | flatten, deskew -0.6° |
| 7503dca669e7 | 0.777 | 0.979 | as it arrived | none |
| 75f4cdd9872c | 0.948 | 0.968 | as it arrived | none |
| 786e9519629d | 0.964 | 0.954 | cleaned | flatten, deskew -0.6° |
| 7bce1bfdb9d6 | 0.978 | 0.975 | cleaned | flatten, deskew 4.2° |
| 7fe67b126bd9 | 0.754 | 0.983 | as it arrived | none |
| 82244edba62c | 0.965 | 0.956 | cleaned | flatten, deskew -0.6° |
| 934be820bf42 | 0.725 | 0.982 | as it arrived | none |
| 9426ff9e2549 | 0.968 | 0.960 | cleaned | flatten, deskew -0.6° |
| a047c05564c9 | 0.968 | 0.964 | cleaned | flatten, deskew -0.6° |
| b52015063a0d | 0.980 | 0.985 | as it arrived | none |
| be73f4bc4127 | 0.813 | 0.878 | as it arrived | none |
| becf14ff5ad1 | 0.630 | 0.981 | as it arrived | none |
| bed5db1ddf80 | 0.856 | 0.965 | as it arrived | none |
| c2e76e402ba1 | 0.954 | 0.964 | as it arrived | none |
| c6d01f988475 | 0.978 | 0.961 | cleaned | flatten, deskew 4.3° |
| c7ed05cbdc12 | 0.960 | 0.984 | as it arrived | none |
| c8310b7775a3 | 0.966 | 0.957 | cleaned | flatten, deskew -0.6° |
| c977e6bd88f5 | 0.707 | 0.982 | as it arrived | none |
| d7e0bfd19a25 | 0.970 | 0.962 | cleaned | flatten, deskew -0.6° |
| e110601219f6 | 0.960 | 0.958 | cleaned | flatten, deskew -0.6° |
| e21551a5b3f8 | 0.971 | 0.980 | as it arrived | none |
| e3d9754d5957 | 0.918 | 0.893 | cleaned | upscale 2.17, flatten |
| e56c08b72e9f | 0.977 | 0.975 | cleaned | flatten, deskew 4.2° |
| e699bfaa9234 | 0.975 | 0.974 | cleaned | flatten, deskew 4.2° |
| e8442aea92a0 | 0.965 | 0.965 | cleaned | flatten, deskew -4.0° |
| e87b0ee18af8 | 0.976 | 0.969 | cleaned | flatten, deskew 4.2° |
| e900bdc4b255 | 0.875 | 0.866 | cleaned | upscale 2.17, flatten |
| f5a77ffcff97 | 0.962 | 0.980 | as it arrived | none |
| f7897055ae38 | 0.895 | 0.889 | cleaned | upscale 2.17, flatten |
| f7bc029d0e7f | 0.961 | 0.944 | cleaned | flatten, deskew -0.6° |
