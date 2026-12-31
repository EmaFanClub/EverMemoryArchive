import { cliCommandNamedBy } from "@prismshadow/penguin-core/cli";
import { commands, printEmaCliUsage } from "./cli/commands.js";

export { printEmaCliUsage };

export async function runEmaCli(args: string[] = process.argv.slice(2)): Promise<void> {
  const [first] = args;
  if (!first || first === "help" || first === "--help" || first === "-h") {
    return printEmaCliUsage();
  }
  const command = cliCommandNamedBy(commands, args);
  if (command) return command.run(args, printEmaCliUsage);

  // A command group has no action of its own. Only list its installed children.
  const group = commands.filter(c => c.key.startsWith(first + "."));
  if (group.length && (!args[1] || args[1] === "-h" || args[1] === "--help")) {
    return printEmaCliUsage(group);
  }
  printEmaCliUsage();
  process.exitCode = 1;
}
