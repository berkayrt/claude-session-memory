#!/usr/bin/env node
import { readFileSync, appendFileSync, existsSync, mkdirSync, writeFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";

const MODEL = "claude-haiku-4-5-20251001";
const API_URL = "https://api.anthropic.com/v1/messages";
const MAX_MESSAGES = 40;
const MAX_CHARS = 500;
const MAX_HISTORY_BLOCKS = 5;

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", () => resolve(data));
  });
}

function logError(cwd, err) {
  try {
    const logDir = join(cwd || process.cwd(), ".claude", "logs");
    if (!existsSync(logDir)) mkdirSync(logDir, { recursive: true });
    const line = `[${new Date().toISOString()}] ${err?.stack || err?.message || String(err)}\n`;
    appendFileSync(join(logDir, "hook-errors.log"), line);
  } catch {}
}

function truncate(s, n) {
  if (!s) return "";
  s = String(s).replace(/\s+/g, " ").trim();
  return s.length > n ? s.slice(0, n) + "…" : s;
}

function extractText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((b) => {
        if (typeof b === "string") return b;
        if (b?.type === "text") return b.text || "";
        if (b?.type === "tool_use") return `[tool:${b.name || "?"}]`;
        if (b?.type === "tool_result") {
          const tr = b.content;
          if (typeof tr === "string") return `[tool_result] ${tr}`;
          if (Array.isArray(tr)) return "[tool_result] " + tr.map((x) => x?.text || "").join(" ");
          return "[tool_result]";
        }
        return "";
      })
      .filter(Boolean)
      .join(" ");
  }
  return "";
}

function parseTranscript(transcriptPath) {
  const raw = readFileSync(transcriptPath, "utf8");
  const lines = raw.split("\n").filter((l) => l.trim());
  const msgs = [];
  for (const line of lines) {
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    const type = obj?.type;
    if (type !== "user" && type !== "assistant") continue;
    const role = type === "user" ? "human" : "assistant";
    const content = obj?.message?.content ?? obj?.content;
    const text = truncate(extractText(content), MAX_CHARS);
    if (text) msgs.push({ role, text });
  }
  return msgs.slice(-MAX_MESSAGES);
}

async function callHaiku(apiKey, messages) {
  const transcriptText = messages.map((m) => `${m.role.toUpperCase()}: ${m.text}`).join("\n");
  const prompt = `Aşağıda bir Claude Code oturumunun son mesajları var. Türkçe, kısa ve öz bir özet çıkar.

Şu formatta yaz:

**Yapılanlar:**
- ...

**Kararlar:**
- ...

**Bekleyen işler:**
- ...

**Değişen dosyalar:**
- ...

Maddeler kısa olsun (her biri tek satır). Bilgi yoksa "yok" yaz.

--- TRANSCRIPT ---
${transcriptText}
--- SON ---`;

  const body = {
    model: MODEL,
    max_tokens: 800,
    messages: [{ role: "user", content: prompt }],
  };

  const res = await fetch(API_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const t = await res.text();
    throw new Error(`Haiku API ${res.status}: ${t.slice(0, 300)}`);
  }
  const data = await res.json();
  const text = (data?.content || []).map((b) => b?.text || "").join("").trim();
  if (!text) throw new Error("Haiku boş yanıt döndü");
  return text;
}

function appendDailyLog(cwd, summary, sessionId) {
  const logDir = join(cwd, ".claude", "logs");
  if (!existsSync(logDir)) mkdirSync(logDir, { recursive: true });
  const now = new Date();
  const date = now.toISOString().slice(0, 10);
  const time = now.toTimeString().slice(0, 5);
  const shortId = (sessionId || "unknown").slice(0, 8);
  const file = join(logDir, `${date}.md`);
  const block = `\n## ${time} — session ${shortId}\n\n${summary}\n`;
  appendFileSync(file, block);
  return file;
}

function updateClaudeMdHistory(cwd, summary, sessionId) {
  const mdPath = join(cwd, "CLAUDE.md");
  if (!existsSync(mdPath)) return;
  const content = readFileSync(mdPath, "utf8");
  const startMarker = "<!-- SESSION_HISTORY_START -->";
  const endMarker = "<!-- SESSION_HISTORY_END -->";
  const startIdx = content.indexOf(startMarker);
  const endIdx = content.indexOf(endMarker);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) return;

  const before = content.slice(0, startIdx + startMarker.length);
  const after = content.slice(endIdx);
  const middle = content.slice(startIdx + startMarker.length, endIdx);

  const now = new Date();
  const stamp = `${now.toISOString().slice(0, 10)} ${now.toTimeString().slice(0, 5)}`;
  const shortId = (sessionId || "unknown").slice(0, 8);
  const newBlock = `\n\n### ${stamp} — session ${shortId}\n\n${summary}\n`;

  const existingBlocks = middle.split(/\n### /).filter((b) => b.trim());
  const normalized = existingBlocks.map((b, i) => (i === 0 && !middle.startsWith("\n### ") ? b : "### " + b));
  const allBlocks = [newBlock.trim(), ...normalized].slice(0, MAX_HISTORY_BLOCKS);
  const rebuilt = "\n\n" + allBlocks.join("\n\n") + "\n\n";

  writeFileSync(mdPath, before + rebuilt + after);
}

async function main() {
  let cwd = process.cwd();
  let input = {};
  try {
    const raw = await readStdin();
    if (raw.trim()) input = JSON.parse(raw);
  } catch (e) {
    logError(cwd, e);
  }

  const sessionId = input.session_id || "";
  const transcriptPath = input.transcript_path || "";
  cwd = input.cwd || cwd;

  try {
    if (!transcriptPath || !existsSync(transcriptPath)) {
      throw new Error(`transcript_path bulunamadı: ${transcriptPath}`);
    }
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new Error("ANTHROPIC_API_KEY tanımlı değil");

    const msgs = parseTranscript(transcriptPath);
    if (msgs.length === 0) throw new Error("transcript'te parse edilebilir mesaj yok");

    const summary = await callHaiku(apiKey, msgs);
    appendDailyLog(cwd, summary, sessionId);
    updateClaudeMdHistory(cwd, summary, sessionId);

    process.stdout.write(JSON.stringify({ ok: true }) + "\n");
  } catch (e) {
    logError(cwd, e);
    process.stdout.write(JSON.stringify({ ok: false, error: e?.message || String(e) }) + "\n");
  }
}

main();
