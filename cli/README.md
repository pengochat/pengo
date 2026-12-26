# pengo

Add [Pengo](https://pengo.chat), AI live chat for customer support, to your website from the terminal. Then test its answers, teach it more and read the report.

```bash
npx pengochat setup --site https://your-website.com
```

Run it in your website's project. Your browser opens on Pengo: sign in or make an account, and allow the command. It puts the chat in the file every page shares, shows you the lines first, and tells you what is left. It never asks for a password or a card.

## Commands

| Command | What it does |
| --- | --- |
| `pengochat setup` | Sign in, add your website and put the chat in this project |
| `pengochat install` | Only put the chat in this project |
| `pengochat check` | See whether the chat is live, and what is wrong if it isn't |
| `pengochat test "<question>" …` | See what Pengo would answer a customer |
| `pengochat report --days 7` | Chats, ratings and reply times for the last 7 days |
| `pengochat inbox` | Who is waiting for a person |
| `pengochat plan` | Your plan, and what each one costs |
| `pengochat plan start <plan>` | Get the page where you start a trial or a plan |
| `pengochat plan credits <number>` | Get the page where you buy AI credits |
| `pengochat tools [name]` | Every tool Pengo has, or what one of them takes |
| `pengochat call <tool> [input]` | Run one of them |
| `pengochat login`, `pengochat logout` | Sign in, or end the connection |

`npx pengochat --help` has the options.

## In scripts and for AI agents

- `--json` prints one JSON answer on stdout. Everything else goes to stderr.
- Exit codes: `0` done, `1` not done (for `check`: not live yet), `2` typed wrong, `3` a person has to do something first, usually open a link. Run the same command again after they have.
- On a server, set `PENGO_API_KEY` to a key from Pengo: Integrations, Developers. The command then never opens a browser.
- `--dry-run` shows what would change and changes nothing.

There is also a [skill](https://github.com/pengochat/pengo) that teaches Claude Code, Codex, Cursor and other agents to do all of this: `npx skills add pengochat/pengo`

## What it does on your computer

- Reads the project folder to find the file every page shares, and adds Pengo's code to it. It never commits or deploys.
- Keeps your sign-in in `~/.config/pengo` (`%APPDATA%\pengo` on Windows), readable only by you. `pengochat logout` ends the connection and deletes it.
- Talks only to `app.pengo.chat`. It sends no usage data, and it has no dependencies.

Node.js 20 or newer. [MIT license](LICENSE).
