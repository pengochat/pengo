<img src="assets/logo.png" width="72" height="72" alt="">

# Pengo for coding agents and the terminal

[Pengo](https://pengo.chat) is AI live chat for customer support. It answers customers on your website from your own pages, and hands the conversation to your team when a person should step in.

This repository has the pieces that let you, or an AI working for you, add it to a website and run it:

- **[`pengochat`](cli)**, the command-line tool
- **[The Pengo skill](skills/pengo/SKILL.md)**, a short guide that Claude Code, Codex, Cursor and other agents read
- **[Examples](examples)**: where the code goes in plain HTML, Next.js, and Vite with React

## One command

In your website's project:

```bash
npx pengochat setup --site https://your-website.com
```

Your browser opens on Pengo. Sign in or make an account, and allow the command. It adds the chat to the file every page shares and tells you what is left. The command never asks for a password or a card.

It finds the shared file in Next.js, Nuxt, Astro, SvelteKit, React Router, Remix, TanStack Start, Vite, Angular, Shopify themes, WordPress themes, Hugo, Jekyll, Eleventy, Laravel, Rails, Django and plain HTML. For Webflow, Wix, Squarespace and other hosted builders it prints the steps.

## Give it to your AI

**Any agent that reads skills** (Claude Code, Codex, Cursor, GitHub Copilot, Gemini CLI and more):

```bash
npx skills add pengochat/pengo
```

**Claude Code**, with Pengo's tools connected too:

```
/plugin marketplace add pengochat/pengo
/plugin install pengo@pengo
```

**Only the tools**, in any app that takes an MCP server: `https://app.pengo.chat/api/mcp`

Then ask for what you want: *"Add a support chat to this website with Pengo, test it with ten customer questions, and tell me what it couldn't answer."*

## What an AI may do

You decide on Pengo's page when it connects, and you can end the connection there at any time.

- Small changes, such as the color or the opening hours, work at once. Each one is listed in Pengo and can be undone.
- Anything bigger waits for you on a Pengo page: invitations, workflows, popups, help articles.
- Only you can start a trial or pay. An AI can prepare the page where you do it, with the price on it.

## Help

- [Command-line guide](https://pengo.chat/help/developers/command-line/)
- [Connect your AI](https://pengo.chat/help/developers/connect-your-ai-assistant/)
- [Report a problem](https://github.com/pengochat/pengo/issues), or email support@pengo.chat

The code here is under the [MIT license](LICENSE). Pengo itself is a paid service with a free trial: see [pricing](https://pengo.chat/pricing/).
