# Sample quotation PDFs

Three PDFs for looking at the quotation layout:

- `docs/records/sample-quotation-en.pdf` (English)
- `docs/records/sample-quotation-ar.pdf` (Arabic, right to left)
- `docs/records/sample-quotation-both.pdf` (both languages on one page)

**These are synthetic.** The company ("Sample Freight Co"), the customer ("Sample Customer"), the lane (Shanghai to Hamad Port, 2 x 40HC, FOB), the price, the dates and the terms are invented. No real company, customer, partner or price is in them, and no database was used.

They are made by `tools/scripts/sample-quotation-pdf.ts` through the real quotation PDF code (`quoteHtml` and `renderQuotePdf` from `packages/quoting`), so they are how a real quotation looks. Run it again with:

    pnpm exec tsx tools/scripts/sample-quotation-pdf.ts

It needs Chrome or Chromium. After it writes the files it reads them back and fails if the sell price or the validity date is missing, if the exclusion line ("Destination charges not included") or the routing ("Direct") is missing, or if a cost, a markup or a partner name appears on any page.

One limit of that read-back: Chrome's PDF text layer scrambles Arabic letters, so for the Arabic and both-language PDFs the script proves that Arabic text is on the page and checks the exact Arabic lines in the HTML the PDF is printed from. A person should read the Arabic PDF by eye.

**The Arabic is AI-written and awaits native review.** This covers the labels on the quotation, the exclusion line ("رسوم الوجهة غير مشمولة"), the routing word, the sample company name and the sample terms. It is an item of `docs/END-CHECKLIST.md`: a native Arabic speaker who works in freight should read the Arabic PDF and the Arabic labels before any customer sees a quotation.
