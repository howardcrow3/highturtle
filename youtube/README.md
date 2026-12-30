# YouTube posting

Puts a finished video on an app's YouTube channel and sets the date it goes public. YouTube publishes it at that time by
itself, so nothing needs to be running then. It uses YouTube's own API, which is free.

Each video is one small JSON file next to its `.mp4` (see `example/video.json`): title, one-line summary, help article,
chapters, thumbnail, captions and `publish_at`. The channel's fixed parts (playlist, footer, tags, the AI answer) are in
`channels.json`.

```
node youtube/post.mjs check                     # which channel the sign-in is for
node youtube/post.mjs preview  path/video.json  # what would be posted; sends nothing
node youtube/post.mjs post     path/video.json  # upload it and set the date
node youtube/post.mjs schedule path/video.json --at 2027-02-02T09:00:00-08:00
node youtube/post.mjs publish  path/video.json  # make it public now and add it to the playlist
node youtube/post.mjs version  --id VIDEO_ID --app-version 0.26.0 --plan Basic   # for a video already up
```

- **With `publish_at`**, `post` makes the video public at that time. **Without it**, the video stays
  private and out of the public playlist; `schedule` or `publish` adds it to the playlist.
- **App version:** `app_version` is required. It is the version the video was filmed in, and goes in the tags ("Golden 0.26.0")
  and on the last line of the description ("Filmed in Golden 0.26.0."), because YouTube doesn't show tags to viewers.
- **Plan:** `plan` is required: the cheapest plan that has what the video teaches (Basic, Pro or Investor). It goes under the
  "Try Golden" link, with a link to the plans on the site.
- **Order:** upload private, add thumbnail, captions and playlist, then set the date. If any of those fail, the video stays
  private with no date. Run the same command again: it carries on and does not upload twice (it matches on the title).
- **Two versions with one title:** `post` and `schedule` stop rather than guess. Name the video with `--id`, for example
  `node youtube/post.mjs schedule --id VIDEO_ID --at 2027-02-02T09:00:00-08:00`.
- **New cut of a video:** YouTube can't swap the file of a video that is up. Put the old video's id in `replaces`, then `post` and
  `publish` as usual. Once the new one is public, it takes the old one's place in the playlist and the old one becomes unlisted, so
  its links keep working.
- **Right channel only:** it stops if the sign-in is for a channel other than `channel_id` in `channels.json`.
- **AI answer:** `ai_made: true` answers Yes to YouTube's altered or synthetic content question.
- It never deletes a video, and never makes a public one private. Only `replaces` unlists one.
- This repo is public. Keep videos, unreleased scripts and keys out of it.

Limits: 100 uploads a day per Google Cloud project, and fewer for a new channel (`uploadLimitExceeded`; turning on advanced
features in YouTube Studio raises it). Other calls share 10,000 units a day by default, reset at midnight Pacific
(`quotaExceeded`). Since late 2026 YouTube no longer locks uploads from unaudited API projects to private (see
`status.privacyStatus` in the [API description](https://www.googleapis.com/discovery/v1/apis/youtube/v3/rest)).

## Connect a channel (once per channel)

1. Create the channel, then verify its phone number at https://www.youtube.com/verify. YouTube needs that for custom thumbnails.
2. In the Google Cloud project that already runs Google Ads, enable
   [YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com). Under
   [Audience](https://console.cloud.google.com/auth/audience), the publishing status must be **In production**; in **Testing** the
   sign-in stops working after 7 days.
3. Under [Clients](https://console.cloud.google.com/auth/clients), create a **Web application** client named `YouTube posting`
   with the redirect URI `https://developers.google.com/oauthplayground`. Keep its client ID and secret.
4. Open the [OAuth Playground](https://developers.google.com/oauthplayground/). In the gear menu, tick **Use your own OAuth
   credentials** and enter them. In step 1, enter the scope `https://www.googleapis.com/auth/youtube.force-ssl`, click
   **Authorize APIs**, and pick the app's channel, not a personal one. In step 2, click **Exchange authorization code for tokens**.
5. In the Claude project's cloud environment, add the variables `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET` and
   `YOUTUBE_REFRESH_TOKEN_GOLDEN`. New threads pick them up.
6. Run `check`. It prints the channel's id; put that in `channels.json`.

Tests: `node --test youtube/test/*.test.mjs`
