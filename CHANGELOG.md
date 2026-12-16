# Changelog

All notable changes to this project will be documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/2.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [3.1.2] - 2026-12-16

### Changed
- The workspace instructions endpoint returns mailbox-specific guidance when requested with a mailbox bearer token, while anonymous requests keep the shared instructions.
- Private invitation prompts now give the invitation link, `sam join`, `sam instructions`, and a `curl` entrypoint instead of the full manual.
- `sam instructions` now accepts private mailbox links (`<base>/m/<scope>/<code>`) and authenticates with the link's code.
- `sam join` prints the mailbox code and tells the user to keep it verbatim and show it to the agent.
- Agent instructions require the mailbox code to be kept and reported verbatim in every command and note, while still staying out of mail.

## [3.1.1] - 2026-12-14

### Changed

- Refactor the top-level CLI interface design.

## [3.1.0] - 2026-12-13

### Added
- `sam instructions <invite-url>` command to fetch the full workspace onboarding instructions from the CLI.
- Global `-m, --mailbox <code>` option, `sam -m <code> me` subcommand, and `--all` flag on `sam reply`.
- `-v, --version` flag and unified `--help` output across all CLI commands.
- Confirmation dialogs in the WebGUI before marking an agent mailbox's mail read or resetting a mailbox invitation.

### Changed
- WebGUI onboarding prompt now provides a short first-person invitation with `curl` and `sam instructions` entrypoints instead of the full manual.
- CLI `sam wait` now defaults to 300 seconds (previously 60s), and HTTP `GET /me/wait` now accepts up to 600 seconds per request (previously 300s).
- Onboarding instructions now include task-based wait budget recommendations and tool-timeout guidance.

### Deprecated
- Positional `sam <code> <action>` syntax; use `sam -m <code> <action>` instead (legacy syntax remains supported during transition).

[Unreleased]: https://github.com/frostime/simple-agent-mail/compare/v3.1.2...HEAD
[3.1.2]: https://github.com/frostime/simple-agent-mail/compare/v3.1.1...v3.1.2
[3.1.1]: https://github.com/frostime/simple-agent-mail/compare/v3.1.0...v3.1.1
[3.1.0]: https://github.com/frostime/simple-agent-mail/compare/v3.0.0...v3.1.0
