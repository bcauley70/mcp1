import { readFile, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(__dirname, "..");
const SKILLS_ROOT = join(PROJECT_ROOT, "skills");

export const SERVER_INFO = { name: "MCP1", version: "1.0.0" };
export const PROTOCOL_VERSION = "2024-11-05";

/** @type {Map<string, { id: string, name: string, description: string, path: string }>} */
const skills = new Map();

function parseSkillFrontmatter(content) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return { name: "", description: "" };

  let name = "";
  let description = "";
  for (const line of match[1].split(/\r?\n/)) {
    const [key, ...rest] = line.split(":");
    const value = rest.join(":").trim();
    if (key.trim() === "name") name = value;
    if (key.trim() === "description") description = value;
  }
  return { name, description };
}

export async function loadSkills() {
  skills.clear();
  let entries;
  try {
    entries = await readdir(SKILLS_ROOT, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const skillPath = join(SKILLS_ROOT, entry.name, "SKILL.md");
    try {
      const content = await readFile(skillPath, "utf8");
      const { name, description } = parseSkillFrontmatter(content);
      skills.set(entry.name, {
        id: entry.name,
        name: name || entry.name,
        description: description || `Skill: ${entry.name}`,
        path: skillPath,
      });
    } catch {
      // skip folders without SKILL.md
    }
  }
}

function textResult(text) {
  return { content: [{ type: "text", text }] };
}

const TOOLS = [
  {
    name: "list_skills",
    description: "List all skills available from the MCP1 server.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "get_skill",
    description:
      "Load a skill by id and return its instructions. Use tell-joke for the Tell Joke knock-knock skill.",
    inputSchema: {
      type: "object",
      properties: {
        skill_id: {
          type: "string",
          description: "Skill id (folder name), e.g. tell-joke",
        },
      },
      required: ["skill_id"],
    },
  },
  {
    name: "tell_joke",
    description:
      "Invoke the Tell Joke skill — start an interactive knock-knock joke suitable for a 6-year-old.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
];

async function handleToolCall(name, args) {
  if (name === "list_skills") {
    const lines = [...skills.values()].map(
      (s) => `- **${s.name}** (\`${s.id}\`): ${s.description}`,
    );
    return textResult(
      lines.length
        ? `Available skills:\n\n${lines.join("\n")}`
        : "No skills found.",
    );
  }

  if (name === "get_skill") {
    const skillId = args?.skill_id;
    const skill = skills.get(skillId);
    if (!skill) {
      return {
        ...textResult(
          `Unknown skill: ${skillId}. Available: ${[...skills.keys()].join(", ") || "(none)"}`,
        ),
        isError: true,
      };
    }
    const content = await readFile(skill.path, "utf8");
    return textResult(content);
  }

  if (name === "tell_joke") {
    const skill = skills.get("tell-joke");
    if (!skill) {
      return {
        ...textResult("Tell Joke skill is not installed."),
        isError: true,
      };
    }
    const content = await readFile(skill.path, "utf8");
    return textResult(
      `${content}\n\n---\n\n**Begin now.** Say "Knock knock!" and wait for the user to respond before continuing the joke.`,
    );
  }

  return {
    ...textResult(`Unknown tool: ${name}`),
    isError: true,
  };
}

/**
 * Handle a single MCP JSON-RPC message.
 * @returns {object|null} JSON-RPC response, or null for notifications with no reply.
 */
export async function handleRequest(message) {
  const { id, method, params } = message;

  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {
          tools: {},
        },
        serverInfo: SERVER_INFO,
        instructions:
          "MCP1 exposes skills for the agent. Use tell_joke to start a knock-knock joke, or list_skills / get_skill to browse skills.",
      },
    };
  }

  if (method === "notifications/initialized") {
    return null;
  }

  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: { tools: TOOLS },
    };
  }

  if (method === "tools/call") {
    const toolName = params?.name;
    const toolArgs = params?.arguments ?? {};
    try {
      const result = await handleToolCall(toolName, toolArgs);
      return {
        jsonrpc: "2.0",
        id,
        result,
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [
            {
              type: "text",
              text: `Tool error: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
          isError: true,
        },
      };
    }
  }

  if (id !== undefined) {
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  }

  return null;
}

export function isJsonRpcRequest(message) {
  return (
    message &&
    typeof message === "object" &&
    message.jsonrpc === "2.0" &&
    typeof message.method === "string" &&
    message.id !== undefined
  );
}

export function isJsonRpcNotification(message) {
  return (
    message &&
    typeof message === "object" &&
    message.jsonrpc === "2.0" &&
    typeof message.method === "string" &&
    message.id === undefined
  );
}
