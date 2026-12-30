# Support inbox

Mail sent to **turtlebox@googlegroups.com** (the user support address) also lands in the private dashboard's **Support** tab.

```
person ──> turtlebox@googlegroups.com ──(group member)──> support@in.turtlebox.studio
        ──MX──> Amazon SES receiving (us-east-2; spam + virus scan) ──> S3 highturtle-support-mail-<account>/in/
        ──> Lambda highturtle-support-inbound ──> DynamoDB highturtle-support ──> dashboard (signed-in people only)
```

- The group keeps working as before (its other members still get the mail). The inbox is one more member.
- `in.turtlebox.studio` is a subdomain used only for receiving, so mail already set up on turtlebox.studio is untouched.
- **Never executed.** The Lambda keeps plain text (HTML is reduced to text, tags and scripts dropped), the sender, subject
  and attachment *names*. Attachments are not opened or served. Messages that fail SES's virus scan are deleted;
  spam-flagged messages and bounces are stored as `spam` and expire after 30 days. Only mail addressed to
  `support@in.turtlebox.studio` is kept. Raw messages stay in the private bucket for 90 days.
- Content is private: the table and bucket have no public access, and the dashboard serves messages only to signed-in
  people (see `funnel/`).

## Setting up (once, in this order)

1. Merge to `main`: the `Support inbox deploy` workflow makes the bucket, table and Lambda.
2. Run the `Support mail setup (one time)` workflow: adds the MX record and the SES receiving rule.
3. In Google Groups, open the group > Members > Add members, add `support@in.turtlebox.studio` (choose "Directly add
   members", no invitation needed). Under Group settings > Who can post, allow outside people to post, and make sure
   the address is not set to "no email".
4. Send a test message to the group; it shows on the dashboard within a few seconds.

## Tests

`npm test` (Node 26, no dependencies).
