# Local MCP access

An MCP client can launch the Tskr server over stdio. The local process uses your
Tskr credential to call the task API on your Tskr instance. It needs a local copy
of this repository with Node.js 24 and the dependencies installed via
`pnpm install --frozen-lockfile`. The Tskr instance needs the MCP credential
migration applied and `NEXTAUTH_URL` set to its public origin for task links.

## Issue a credential

In the shell where you will start the MCP client, generate a fresh secret and
print its SHA-256 digest. The secret stays in the environment for the local
client process.

```sh
export TSKR_MCP_TOKEN="tskr_mcp_$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')"
node -e 'console.log(require("node:crypto").createHash("sha256").update(process.env.TSKR_MCP_TOKEN).digest("hex"))'
```

Sign in to Tskr and open the household. Copy its ID from the URL. In your Tskr
tab's developer console, define this helper for the authenticated credential API.

```js
const mcpCredential = async (operation, fields) => {
  const response = await fetch(`/api/trpc/assignedTasks.mcpCredentials.${operation}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ json: fields }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.json?.message ?? `HTTP ${response.status}`);
  return result.result.data.json;
};
```

Call the helper with your household ID, the **digest** from the shell, and the
smallest scope you need. Keep the returned credential ID for revocation.

```js
await mcpCredential("issue", {
  householdId: "YOUR_HOUSEHOLD_ID",
  scope: "READ",
  tokenHash: "YOUR_SHA256_DIGEST",
});
```

| Scope | Access |
| --- | --- |
| `READ` | List the household's To do tasks. |
| `ADD_SELF` | List and add one-off tasks for yourself. |
| `ASSIGN` | Also add shared tasks for another member or Open. Requires an approver or dictator role. |

## Configure the client

Use the following server entry in a local MCP client that supports stdio and
environment-variable references. For GitHub Copilot CLI, put this in the
workspace's `.mcp.json` and start `copilot` from the shell that holds
`TSKR_MCP_TOKEN`. [GitHub Copilot CLI configuration reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-config-dir-reference#mcp-configjson)

Use the absolute path to the checkout and your Tskr origin. The server accepts
HTTPS origins and loopback HTTP for local testing.

```json
{
  "mcpServers": {
    "tskr": {
      "type": "stdio",
      "command": "pnpm",
      "args": ["--dir", "/absolute/path/to/tskr", "exec", "tsx", "scripts/tskr-mcp.ts"],
      "tools": ["list_tasks", "add_task"],
      "env": {
        "TSKR_URL": "https://tskr.example.com",
        "TSKR_MCP_TOKEN": "${TSKR_MCP_TOKEN}"
      }
    }
  }
}
```

`list_tasks` takes `{}` and shows the same task state as the household's To do
board. Write credentials also see the shared task IDs. Assignment access includes
member IDs. `add_task` accepts any of these inputs.

```json
{ "label": "Fold the towels" }
{ "sharedTaskId": "SHARED_TASK_ID" }
{ "sharedTaskId": "SHARED_TASK_ID", "assigneeId": "MEMBER_ID" }
{ "sharedTaskId": "SHARED_TASK_ID", "assigneeId": null }
```

A typed name creates a list-only task for you. A shared task goes on your list by
default. A member ID targets that member, and `null` puts it on the Open list.
Task links open the relevant To do row in Tskr using your browser's sign-in.

## Revoke access

Call the helper again from your signed-in Tskr tab to revoke the credential.

```js
await mcpCredential("revoke", {
  householdId: "YOUR_HOUSEHOLD_ID",
  id: "YOUR_CREDENTIAL_ID",
});
```

Revocation and membership removal take effect on the next call. An approver or
dictator demoted to doer keeps read and self-add access on an `ASSIGN` credential
and loses access to adding for others or Open.

## Run the integration check

Run `E2E_PORT=53986 pnpm test:e2e e2e/mcp.spec.ts`. The test uses the MCP SDK
client over stdio with a throwaway Tskr database and signed-in browser sessions.
Set `E2E_SKIP_BUILD=1` to reuse the build from `pnpm check`.
