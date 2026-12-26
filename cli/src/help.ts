export const HELP = `Pengo: AI live chat for your website, set up from the terminal.

Usage: npx pengochat <command> [options]

Set up
  setup                    Sign in, add your website and put the chat in this project
  install                  Only put the chat in this project
  check                    See whether the chat is live, and what is wrong if it isn't
  test "<question>" …      See what Pengo would answer a customer

Run
  report                   Chats, ratings and reply times (--days 30)
  inbox                    Who is waiting for a person
  plan                     Your plan, and what each one costs
  plan start <plan>        Get the page where the owner starts a trial or a plan (--yearly)
  plan credits <number>    Get the page where the owner buys AI credits

Everything else
  tools [name]             Every tool Pengo has, or what one of them takes
  call <tool> [input]      Run one: npx pengochat call change_settings '{"settings": {…}, "preview": true}'
  login, logout            Sign in with the browser (--inbox to allow conversations too), or out

Options
  --site <address>         Which website, by address, name or ID
  --name <name>            A new website's name, as visitors know it
  --dir <folder>           The project's folder (default: this one)
  --file <path>            The file every page shares, when it isn't found (repeatable)
  --platform <id>          Show the steps for one platform: shopify, webflow, wix, gtm …
  --dry-run                Show what would change, and change nothing
  --yes                    Don't ask before adding the code
  --replace                Change code that belongs to another Pengo website
  --wait <seconds>         How long to wait for the sign-in
  --no-browser             Only print links
  --paste <address>        login: finish with the address a browser on another computer ended on
  --json                   Answer in JSON
  --version, --help

Pengo's own page does the signing in: this command never asks for a password or a card.
On a server, set PENGO_API_KEY to a key from Pengo: Integrations, Developers.
Exit codes: 0 done, 1 not done (check: not live yet), 2 typed wrong, 3 a person has to do something first.
Help: https://pengo.chat/help/developers/command-line/`;
