# pengo

Add [Pengo](https://pengo.chat), AI live chat for customer support, to your website from the terminal. Then test it, teach it and see how it does.

```bash
npx pengo setup --site https://your-website.com
```

Run it in your website's project. Your browser opens on Pengo: sign in or make an account, and allow the command. It puts the chat in the file every page shares, shows you the lines first, and tells you what is left. It never asks for a password or a card.

## Commands

| Command | What it does |
| --- | --- |
| `pengo setup` | Sign in, add your website and put the chat in this project |
| `pengo install` | Only put the chat in this project |
| `pengo check` | See whether the chat is live, and what is wrong if it isn't |
| `pengo test "<question>" …` | See what Pengo would answer a customer |
| `pengo report --days 7` | How the last days went |
| `pengo inbox` | Who is waiting for a person |
| `pengo plan` | Your plan, and what each one costs |
| `pengo plan start <plan>` | Get the page where you start a trial or a plan |
| `pengo plan credits <number>` | Get the page where you buy AI credits |
| `pengo tools [name]` | Every tool Pengo has, or what one of them takes |
| `pengo call <tool> [input]` | Run one of them |
| `pengo login`, `pengo logout` | Sign in, or end the connection |

`npx pengo --help` has the options.

## In scripts and for AI agents

- `--json` prints one JSON answer on stdout. Everything else goes to stderr.
- Exit codes: `0` done, `1` not done (for `check`: not live yet), `2` typed wrong, `3` a person has to do something first, usually open a link. Run the same command again after they have.
- On a server, set `PENGO_API_KEY` to a key from Pengo: Integrations, Developers. The command then never opens a browser.
- `--dry-run` shows what would change and changes nothing.

There is also a [skill](https://github.com/pengochat/pengo) that teaches Claude Code, Codex, Cursor and other agents to do all of this: `npx skills add pengochat/pengo`

## What it does on your computer

- Reads the project folder to find the file every page shares, and adds Pengo's code to it. It never commits or deploys.
- Keeps your sign-in in `~/.config/pengo` (`%APPDATA%\pengo` on Windows), readable only by you. `pengo logout` ends the connection and deletes it.
- Talks only to `app.pengo.chat`. It sends no usage data, and it has no dependencies.

Node.js 20 or newer. [MIT license](LICENSE).
