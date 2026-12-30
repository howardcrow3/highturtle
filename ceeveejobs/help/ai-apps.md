---
title: Use CeeVee from Claude or ChatGPT
summary: Let an AI app on your computer read your job search and suggest changes.
group: Chat and AI
order: 4
asked: mcp connect claude desktop code chatgpt assistant
---

Claude can read your jobs, applications, companies and profile from CeeVee, and can ask to change something. Nothing changes until you approve it in CeeVee.

## Claude Desktop

1. In CeeVee, open **Settings**, then **Claude & ChatGPT**.
2. Check that **Let Claude, ChatGPT and other AI apps on this computer use CeeVee** is on.
3. Press **Copy Claude Desktop settings**.
4. In Claude Desktop, open "Settings", "Developer", then "Edit Config". Paste it into the file. If the file already has something in it, add this beside it rather than over it.
5. Close Claude Desktop completely and open it again.

## Claude Code

Press **Copy command** and run it in a terminal.

## ChatGPT

ChatGPT in your browser cannot reach CeeVee, because CeeVee is only on your computer. Its desktop app has a setting for local servers, described on the same page, but we have not confirmed that it works in ordinary chats.

## Try asking

- "Which of my new jobs fit me best, and why?"
- "Which applications have gone quiet?"
- "Mark the Acme application as rejected." Then [approve it](approvals.md) in CeeVee.

## Good to know

- CeeVee has to be running.
- What the other app reads goes to that app's company, under its own privacy terms. Turn the switch off if you do not want that.
- The secret lets an app in, so do not share it. **Make a new secret** shuts out every app until you set it up again.
- Other apps cannot see your license or change your settings.
