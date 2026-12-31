# Failures in TimeBox, as they happen

```
POST https://feedback.turtlebox.studio/v1/problem      -> 202 {"ok": true}
{"app": "timebox", "version": "0.1.7", "os": "macos", "code": "connect_google.no_mail_permission"}
```

`code` says what was being done and why it failed. There is no field for a message, a name, an address, a task or an id of the
computer, and any other field is refused. The app keeps the full message in its own log on the device. IP addresses are not
stored: the rate limiter keeps a one-way hash for two hours. No table: the function writes one line to its own log
(`/aws/lambda/highturtle-feedback`), which AWS deletes after 30 days.

Limits: 60 an hour for one IP address, 5000 a day in all.

## Reading them

```
feedback/problems.sh [hours]        # default 24. Needs gh, jq and openssl
```

It makes a key pair, runs the workflow "Read app problems" with the public half, and decrypts what the run printed. The logs of
this repository are public, so nothing is printed in the clear.
