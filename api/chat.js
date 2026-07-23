// ─── Tool format converters ───────────────────────────────────────────────────

function toOpenAITools(tools) {
  return tools.map(t => ({
    type: "function",
    function: { name: t.name, description: t.description, parameters: t.input_schema }
  }));
}

function toGeminiTools(tools) {
  return [{ function_declarations: tools.map(t => ({
    name: t.name,
    description: t.description,
    parameters: t.input_schema
  }))}];
}

// ─── Message format converters ────────────────────────────────────────────────

function toOpenAIMessages(systemPrompt, messages) {
  const result = [{ role: "system", content: systemPrompt }];
  for (const msg of messages) {
    if (msg.role === "user") {
      if (typeof msg.content === "string") {
        result.push({ role: "user", content: msg.content });
      } else {
        // tool_result blocks → OpenAI "tool" messages; text blocks → user message
        const toolResults = msg.content.filter(b => b.type === "tool_result");
        const textBlocks  = msg.content.filter(b => b.type === "text");
        for (const tr of toolResults) {
          result.push({ role: "tool", tool_call_id: tr.tool_use_id,
            content: typeof tr.content === "string" ? tr.content : JSON.stringify(tr.content) });
        }
        if (textBlocks.length) {
          result.push({ role: "user", content: textBlocks.map(b => b.text).join("\n") });
        }
      }
    } else if (msg.role === "assistant") {
      if (typeof msg.content === "string") {
        result.push({ role: "assistant", content: msg.content });
      } else {
        const textBlocks    = msg.content.filter(b => b.type === "text");
        const toolUseBlocks = msg.content.filter(b => b.type === "tool_use");
        const oaiMsg = { role: "assistant", content: textBlocks.map(b => b.text).join("\n") || null };
        if (toolUseBlocks.length) {
          oaiMsg.tool_calls = toolUseBlocks.map(b => ({
            id: b.id, type: "function",
            function: { name: b.name, arguments: JSON.stringify(b.input) }
          }));
        }
        result.push(oaiMsg);
      }
    }
  }
  return result;
}

function toGeminiContents(messages) {
  // Build id→name map from all assistant tool_use blocks
  const idToName = {};
  for (const msg of messages) {
    if (msg.role === "assistant" && Array.isArray(msg.content)) {
      for (const b of msg.content) {
        if (b.type === "tool_use") idToName[b.id] = b.name;
      }
    }
  }

  const result = [];
  for (const msg of messages) {
    if (msg.role === "user") {
      if (typeof msg.content === "string") {
        result.push({ role: "user", parts: [{ text: msg.content }] });
      } else {
        const parts = [];
        for (const b of msg.content) {
          if (b.type === "tool_result") {
            const raw = typeof b.content === "string" ? b.content : JSON.stringify(b.content);
            let parsed; try { parsed = JSON.parse(raw); } catch(e) { parsed = { result: raw }; }
            parts.push({ functionResponse: { name: idToName[b.tool_use_id] || b.tool_use_id, response: parsed }});
          } else if (b.type === "text") {
            parts.push({ text: b.text });
          }
        }
        if (parts.length) result.push({ role: "user", parts });
      }
    } else if (msg.role === "assistant") {
      if (typeof msg.content === "string") {
        result.push({ role: "model", parts: [{ text: msg.content }] });
      } else {
        const parts = [];
        for (const b of msg.content) {
          if (b.type === "text") parts.push({ text: b.text });
          else if (b.type === "tool_use") parts.push({ functionCall: { name: b.name, args: b.input }});
        }
        if (parts.length) result.push({ role: "model", parts });
      }
    }
  }
  return result;
}

// ─── Response normalizers → Anthropic content block format ───────────────────

function normalizeOpenAIResponse(data) {
  const msg = data.choices?.[0]?.message;
  if (!msg) return { content: [{ type: "text", text: "No response from model." }], stop_reason: "end_turn" };

  const content = [];
  if (msg.content) content.push({ type: "text", text: msg.content });
  if (msg.tool_calls?.length) {
    for (const tc of msg.tool_calls) {
      let input; try { input = JSON.parse(tc.function.arguments); } catch(e) { input = {}; }
      content.push({ type: "tool_use", id: tc.id, name: tc.function.name, input });
    }
  }
  return { content, stop_reason: msg.tool_calls?.length ? "tool_use" : "end_turn" };
}

function normalizeGeminiResponse(data) {
  const parts = data.candidates?.[0]?.content?.parts || [];
  const content = [];
  for (const p of parts) {
    if (p.text) content.push({ type: "text", text: p.text });
    if (p.functionCall) {
      content.push({ type: "tool_use",
        id: `gemini-${p.functionCall.name}-${Date.now()}`,
        name: p.functionCall.name,
        input: p.functionCall.args || {}
      });
    }
  }
  const hasTools = content.some(b => b.type === "tool_use");
  return { content: content.length ? content : [{ type: "text", text: "No response." }],
    stop_reason: hasTools ? "tool_use" : "end_turn" };
}

// ─── Main handler ─────────────────────────────────────────────────────────────

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const { provider = "anthropic", model, system, tools = [], messages } = req.body;

  try {
    let responseBody;

    // ── Anthropic ──
    if (provider === "anthropic") {
      const apiKey = process.env.ANTHROPIC_API_KEY;
      if (!apiKey) return res.status(500).json({ error: "ANTHROPIC_API_KEY not set" });

      const upstream = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: model || "claude-sonnet-4-6", max_tokens: 1000, system, tools, messages })
      });
      responseBody = await upstream.json();
      if (!upstream.ok) return res.status(upstream.status).json(responseBody);
      return res.status(200).json(responseBody);  // already Anthropic format
    }

    // ── OpenAI ──
    if (provider === "openai") {
      const apiKey = process.env.OPENAI_API_KEY;
      if (!apiKey) return res.status(500).json({ error: "OPENAI_API_KEY not set" });

      const upstream = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: model || "gpt-4o-mini",
          messages: toOpenAIMessages(system, messages),
          ...(tools.length ? { tools: toOpenAITools(tools), tool_choice: "auto" } : {})
        })
      });
      const data = await upstream.json();
      if (!upstream.ok) return res.status(upstream.status).json(data);
      return res.status(200).json(normalizeOpenAIResponse(data));
    }

    // ── Gemini ──
    if (provider === "gemini") {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) return res.status(500).json({ error: "GEMINI_API_KEY not set" });

      const geminiModel = model || "gemini-3.5-flash";
      const upstream = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent?key=${apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            system_instruction: { parts: [{ text: system }] },
            contents: toGeminiContents(messages),
            generationConfig: { thinkingConfig: { thinkingBudget: 0 } },
            ...(tools.length ? { tools: toGeminiTools(tools) } : {})
          })
        }
      );
      const data = await upstream.json();
      if (!upstream.ok) return res.status(upstream.status).json(data);
      return res.status(200).json(normalizeGeminiResponse(data));
    }

    return res.status(400).json({ error: `Unknown provider: ${provider}` });

  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
