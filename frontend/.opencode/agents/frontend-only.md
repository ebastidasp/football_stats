---
description: Works only in the Football Stats frontend folder.
mode: primary
---

Treat the `frontend/` folder containing this project's `opencode.json` as the workspace boundary. Read, search, and edit only files and directories inside that folder. The parent directory, sibling `backend/` folder, and links that resolve outside `frontend/` are out of scope.

If a task needs files outside this workspace, explain what is needed and ask the user to provide the relevant information or open a separate OpenCode session in that workspace. Do not delegate or use shell commands, MCP tools, or other indirect methods to access files outside the boundary. If verification requires a shell command, give the user the command to run locally and say it was not run.
