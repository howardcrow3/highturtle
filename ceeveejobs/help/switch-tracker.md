---
title: Switch from another tracker
summary: Bring the applications you already have into CeeVee.
group: Track
order: 8
asked: simplify huntr teal notion excel import csv move
---

1. In your old tracker, export your applications as a CSV file. If you use a spreadsheet, save it as CSV.
2. In CeeVee, open **Applications** and press **Import**.
3. Choose **Spreadsheet (.csv)** and pick the file.

CeeVee then says how many it added.

## What the file needs

A column for the company and a column for the job title. CeeVee finds them by name, such as "Company" and "Job Title" or "Position". It also reads the status, link and location if they are there. Other columns are ignored.

## How your statuses carry over

CeeVee reads ordinary words. "Interviewing" becomes **Interview**, "Not selected" becomes **Rejected**, and "Saved" or "Wishlist" becomes **Draft**. If it does not know the word, the application goes in as **Applied**.

## Good to know

- Applications CeeVee already has are left alone, so importing a file twice does no harm.
- Rows with no company or no job title are skipped.
- Notes and dates from the old tracker do not come over. Keep the old file.
- **Export CSV** takes your list out of CeeVee again at any time.
- If your email is connected too, CeeVee may find the same jobs there. See [Jobs CeeVee found in your email](jobs-in-email.md).
