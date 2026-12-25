/** An answer for the person or agent at the terminal: a sentence they can act on. */
export class CliError extends Error {
  /** 1: it didn't work. 2: the command was typed wrong. 3: a person has to do something first. */
  readonly exitCode: number;
  /** The page a person has to open (exit code 3), for --json. Without it the command has already printed the link. */
  readonly link?: string;

  constructor(message: string, exitCode = 1, link?: string) {
    super(message);
    this.name = "CliError";
    this.exitCode = exitCode;
    this.link = link;
  }
}

export const usage = (message: string) => new CliError(message, 2);
