# @prism-shadow/EverMemoryArchive

[`startEma`](src/main.ts) runs one EMA application inside its host. The [Penguin plugin](../../plugins/use-ema/README.md) supplies the project environment and installs the application’s handlers. EMA starts a World child process; a paired Room starts on demand. [Studio](../../plugins/ema-studio/README.md) is optional.

The published package provides the [`ema` command](src/cli/bin.ts) only. Running the CLI does not start this application. Neither the package root nor `/main` is a public JavaScript entry point.

## Quick start

From a checkout with workspace dependencies installed:

```sh
pnpm --filter @prism-shadow/EverMemoryArchive... run build
node packages/ema/dist/cli/bin.js --help
```

With `ema` on your path, use `ema --help` to see available commands. For example:

- `ema persona show --config <persona.toml>` inspects a [training persona](../../docs/TRAINING.md).
- `ema world ls --config <config.toml>` lists routes on a running host.
- `ema places list --persona <id> --config <config.toml>` reads an enabled local shelf. The [Telegram extension](../../plugins/ema-places-telegram/README.md) is optional.

The [command table](src/cli/commands.ts) loads handlers on demand. The [build](build.mjs) reads plugin declarations without running them. `penguin ema setup` belongs to the service, not this CLI.

## For contributors

The package root and former SDK subpaths are no longer importable. In this workspace, import the owning [private package](../../specs/ARCHITECTURE.md#2-monorepo-package-topology) through its declared exports. These packages are not independent npm releases. See [migration notes](../../docs/reference/migration.md#适配器与-sdk).

## License

Apache-2.0 © Ema Fan Club
