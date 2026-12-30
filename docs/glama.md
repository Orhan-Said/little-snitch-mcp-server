# The Glama listing

[Glama](https://glama.ai/mcp/servers/Orhan-Said/little-snitch-mcp-server) rates the tools of a server only after a Glama release. That is not a GitHub release: Glama builds the repository in a Linux container, starts the server there and lists its tools.

Little Snitch runs on macOS only, so the server refuses to start anywhere else. `--list-tools-only` (or `LITTLE_SNITCH_MCP_LIST_TOOLS_ONLY=true`) is the one exception. With it the server starts on any system, lists its tools and runs none of them. Every call returns the error `list-tools-only`, on a Mac too, whatever other options say. npm has the option from the first version after 0.2.3. Glama builds from the repository, so it does not need a version on npm.

`glama.json` in the repository root names the maintainers.

## Make a Glama release

You need to be signed in to Glama with the GitHub account that maintains the listing.

1. Open the listing's [Dockerfile page](https://glama.ai/mcp/servers/Orhan-Said/little-snitch-mcp-server/admin/dockerfile). It takes values for its fields, not a Dockerfile:

   | Field | Value |
   |---|---|
   | Node.js version | `24` |
   | Build steps | `["npm ci --force", "npm run build"]` |
   | CMD arguments | `["--", "node", "dist/index.js", "--list-tools-only"]` |
   | Environment variables JSON schema | `{"type": "object", "properties": {}, "required": []}` |
   | Placeholder parameters | `{}` |

   Leave the other fields as they are.

2. Choose Deploy and wait until the build test has passed.
3. Choose Make Release, enter the version from `package.json`, and publish it.

`--force` is needed because `package.json` allows macOS only, and npm would stop with `EBADPLATFORM`. Glama puts the CMD arguments after its own program, `mcp-proxy`. The `--` keeps that program from reading the server's options as its own.

A visitor can also start the server from the listing. It lists its tools there and answers every call with the error above.

## What was tried

On 2026-12-30 these build steps and arguments ran in a Debian 12 container with Node.js 24 and `mcp-proxy`. The server started, listed its nine reading tools and refused a call. Without `--list-tools-only` it did not start. The field names come from [another project's notes](https://glama.ai/mcp/servers/@khalidsaidi/ragmap/blob/caf18d200ce06c6a367c0b09ed3bc3a25520f64f/docs/GLAMA-DOCKERFILE.md), because the page itself needs a maintainer's login. The steps come from [Glama's guide](https://glama.ai/blog/2026-03-15-how-to-make-a-release).
