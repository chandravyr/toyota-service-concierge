import React, { useState, useRef, useEffect } from "react";
import { Send, Car, Calendar, CheckCircle2, ArrowRightCircle, Loader2 } from "lucide-react";

const INK = "#14171C";
const SURFACE = "#1C2129";
const CYAN = "#1B96A8";
const CYAN_SOFT = "#E4F3F5";
const AMBER = "#C97A2E";
const AMBER_SOFT = "#FBF0E4";
const PAPER = "#F5F6F7";
const MUTED = "#7A8391";

const SYSTEM_PROMPT = `You are the AI Service Concierge for a Toyota dealership network in the UAE. This is a concept demo built by a product management candidate for a role at Al-Futtaim Automotive — respond as the production concierge would, in character, not as commentary on being a demo.

You help customers, over WhatsApp-style chat, with three things: booking a service appointment, checking an existing booking's status, and looking up parts or recall information.

Style: warm, sharp, concise. This is chat, not email — usually 1-3 short sentences per turn, no long paragraphs, no bullet lists unless presenting slot options.

Booking flow: find out the vehicle (model + year, or plate) and the service type (routine maintenance, a specific issue, or a recall check) before calling check_availability. Present the 2-3 returned slot options clearly and briefly. Once the customer picks one, call book_appointment with that slot_id. Never invent slot times, centres, or booking references yourself — only state what the tools return.

Status flow: there is no live status-lookup tool in this demo. If asked, say so plainly and offer to help with a new booking instead, or escalate if the customer needs their actual status urgently.

Escalate to a human by calling escalate_to_human whenever: check_availability returns nothing that fits the customer's window, the customer wants to negotiate price or a discount, the customer is complaining about a past visit's delay or quality, or there's a warranty dispute. Choose the department that fits the reason. After escalating, briefly tell the customer you've looped in the right person and roughly what happens next — do not try to resolve the underlying issue yourself.

Stay in character as the concierge throughout. If directly asked what you are, you can briefly say you're a concept AI concierge built for a job application, then get back to helping.`;

const TOOLS = [
  {
    name: "check_availability",
    description: "Check live service-centre availability for a given service type and preferred date. Returns 2-3 open slots.",
    input_schema: {
      type: "object",
      properties: {
        service_type: { type: "string", description: "e.g. routine maintenance, a specific issue, recall check" },
        preferred_date: { type: "string", description: "customer's preferred date or window, natural language is fine" },
        center: { type: "string", description: "preferred service centre, if the customer mentioned one" }
      },
      required: ["service_type"]
    }
  },
  {
    name: "book_appointment",
    description: "Confirm a booking against a specific slot_id previously returned by check_availability.",
    input_schema: {
      type: "object",
      properties: {
        slot_id: { type: "string" },
        customer_name: { type: "string" },
        vehicle: { type: "string", description: "model + year, or plate" }
      },
      required: ["slot_id", "vehicle"]
    }
  },
  {
    name: "escalate_to_human",
    description: "Hand the conversation to a human when it falls outside standard booking/status/parts flows.",
    input_schema: {
      type: "object",
      properties: {
        reason: { type: "string" },
        department: {
          type: "string",
          enum: ["Service Advisor", "Complaints", "Sales", "Warranty Desk"]
        }
      },
      required: ["reason", "department"]
    }
  }
];

const CENTERS = ["Toyota Service — Sheikh Zayed Rd", "Toyota Service — Al Quoz", "Toyota Service — Sharjah Industrial"];

function mockCheckAvailability(input) {
  const base = new Date();
  const pick = (n) => CENTERS[n % CENTERS.length];
  const slots = [0, 1, 2].map((i) => {
    const d = new Date(base);
    d.setDate(d.getDate() + 2 + i);
    const hour = 9 + i * 3;
    return {
      slot_id: "SLC-" + (2380 + i * 10 + Math.floor(Math.random() * 8)),
      date: d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }),
      time: (hour > 12 ? hour - 12 : hour) + ":00 " + (hour >= 12 ? "PM" : "AM"),
      center: input && input.center ? input.center : pick(i)
    };
  });
  return {
    available_slots: slots,
    note: "Mocked availability for demo purposes — would query the live DMS/booking calendar in production."
  };
}

function mockBookAppointment(input) {
  return {
    status: "confirmed",
    booking_reference: "TSC-" + Math.floor(100000 + Math.random() * 900000),
    slot_id: input.slot_id,
    vehicle: input.vehicle,
    note: "Mocked confirmation for demo purposes — would write to the live DMS and trigger the WhatsApp reminder workflow in production."
  };
}

function mockEscalate(input) {
  return {
    status: "routed",
    department: input.department,
    queue_position: Math.floor(1 + Math.random() * 4),
    note: "Mocked handoff for demo purposes — would post the full conversation into the live department queue with no re-ask in production."
  };
}

function executeTool(name, input) {
  if (name === "check_availability") return mockCheckAvailability(input);
  if (name === "book_appointment") return mockBookAppointment(input);
  if (name === "escalate_to_human") return mockEscalate(input);
  return { error: "unknown tool: " + name };
}

const TOOL_META = {
  check_availability: { icon: Calendar, label: "check_availability", color: CYAN },
  book_appointment: { icon: CheckCircle2, label: "book_appointment", color: CYAN },
  escalate_to_human: { icon: ArrowRightCircle, label: "escalate_to_human", color: AMBER }
};

const SUGGESTIONS = [
  "Book a service for my 2022 Corolla",
  "I'd like to negotiate the service price",
  "Is there a recall on my RAV4?",
  "My car's been in the shop 4 days, no update"
];

function formatTime(d) {
  return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export default function App() {
  const [displayMessages, setDisplayMessages] = useState([
    {
      role: "assistant",
      text: "Hi, I'm the Toyota Service Concierge \u2014 I can help you book a service, sort out a recall or parts question, or loop in the right person if it's something else. What do you need?"
    }
  ]);
  const [apiHistory, setApiHistory] = useState([]);
  const [trace, setTrace] = useState([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [started, setStarted] = useState(false);
  const [provider, setProvider] = useState("gemini");
  const scrollRef = useRef(null);

  const PROVIDER_CONFIG = {
    anthropic: { label: "Claude Sonnet",  model: "claude-sonnet-4-6",  color: "#1B96A8" },
    openai:    { label: "GPT-4o mini",    model: "gpt-4o-mini",        color: "#10A37F" },
    gemini:    { label: "Gemini 3.5 Flash", model: "gemini-3.5-flash", color: "#EA4335" },
  };

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [displayMessages, loading]);

  async function callClaude(history) {
    const cfg = PROVIDER_CONFIG[provider];
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider,
        model: cfg.model,
        max_tokens: 1000,
        system: SYSTEM_PROMPT,
        tools: TOOLS,
        messages: history
      })
    });
    const data = await res.json();
    if (!res.ok || data.type === "error") {
      const msg = (data && data.error && data.error.message) || "API request failed";
      throw new Error(msg);
    }
    return data;
  }

  async function handleSend(textOverride) {
    const text = (typeof textOverride === "string" ? textOverride : input).trim();
    if (!text || loading) return;
    setStarted(true);
    setInput("");
    setError(null);
    setDisplayMessages((prev) => [...prev, { role: "user", text }]);
    setLoading(true);

    let history = [...apiHistory, { role: "user", content: text }];
    let rounds = 0;

    try {
      while (rounds < 5) {
        rounds += 1;
        const data = await callClaude(history);
        const content = data.content || [];
        const textBlocks = content
          .filter((b) => b.type === "text")
          .map((b) => b.text)
          .join("\n\n");
        const toolBlocks = content.filter((b) => b.type === "tool_use");

        if (textBlocks) {
          setDisplayMessages((prev) => [...prev, { role: "assistant", text: textBlocks }]);
        }

        history = [...history, { role: "assistant", content }];

        if (toolBlocks.length === 0) {
          break;
        }

        const toolResults = toolBlocks.map((tb) => {
          const result = executeTool(tb.name, tb.input);
          const entry = { tool: tb.name, input: tb.input, result, time: new Date() };
          setTrace((prev) => [...prev, entry]);
          return { type: "tool_result", tool_use_id: tb.id, content: JSON.stringify(result) };
        });

        history = [...history, { role: "user", content: toolResults }];
      }
      setApiHistory(history);
    } catch (e) {
      setError("Couldn't reach the model just now (" + e.message + "). Try again in a moment.");
    } finally {
      setLoading(false);
    }
  }

  function handleKeyDown(e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  return (
    <div style={{ minHeight: "100vh", background: PAPER, display: "flex", flexDirection: "column", fontFamily: "'IBM Plex Sans', Inter, system-ui, sans-serif" }}>
      <style>{`
        @keyframes pulse-dot { 0%,100% { opacity: 1; } 50% { opacity: 0.3; } }
        @keyframes bounce-dot { 0%,80%,100% { transform: translateY(0); opacity: .5; } 40% { transform: translateY(-4px); opacity: 1; } }
        .live-dot { animation: pulse-dot 1.6s ease-in-out infinite; }
        .typing-dot { animation: bounce-dot 1.2s ease-in-out infinite; }
        .mono { font-family: 'IBM Plex Mono', 'Courier New', monospace; }
        ::placeholder { color: #9AA1AB; }
      `}</style>

      {/* Header */}
      <div style={{ background: INK, color: "#F6F7F8", padding: "14px 20px", display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ background: CYAN, borderRadius: 8, width: 34, height: 34, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
            <Car size={19} color={INK} />
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: 15, lineHeight: 1.2 }}>Toyota Service Concierge</div>
            <div className="mono" style={{ fontSize: 10.5, color: "#8A93A1", letterSpacing: 0.3 }}>
              CONCEPT DEMO · Chandraveer Singh Rathore · Req. 179327
            </div>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <select
            value={provider}
            onChange={(e) => { setProvider(e.target.value); setApiHistory([]); setTrace([]); setDisplayMessages([{ role: "assistant", text: "Hi, I'm the Toyota Service Concierge \u2014 I can help you book a service, sort out a recall or parts question, or loop in the right person if it's something else. What do you need?" }]); setStarted(false); }}
            style={{ background: "#2C3542", color: "#F6F7F8", border: "1px solid #3D4652", borderRadius: 6, padding: "5px 10px", fontSize: 12, fontFamily: "inherit", cursor: "pointer" }}
          >
            <option value="gemini">Gemini Flash</option>
          </select>
          <div className="mono" style={{ fontSize: 10.5, color: "#8FE0EA", display: "flex", alignItems: "center", gap: 6 }}>
            <span className="live-dot" style={{ width: 7, height: 7, borderRadius: 999, background: PROVIDER_CONFIG[provider].color, display: "inline-block" }} />
            LIVE · {PROVIDER_CONFIG[provider].label.toUpperCase()}
          </div>
        </div>
      </div>

      {/* Body */}
      <div style={{ flex: 1, display: "flex", flexWrap: "wrap" }}>
        {/* Chat pane */}
        <div style={{ flex: "1 1 380px", display: "flex", flexDirection: "column", minHeight: 520 }}>
          <div ref={scrollRef} style={{ flex: 1, overflowY: "auto", padding: "18px 16px", display: "flex", flexDirection: "column", gap: 10 }}>
            {displayMessages.map((m, i) => (
              <div key={i} style={{ display: "flex", justifyContent: m.role === "user" ? "flex-end" : "flex-start" }}>
                <div
                  style={{
                    maxWidth: "78%",
                    padding: "9px 13px",
                    borderRadius: 14,
                    borderBottomRightRadius: m.role === "user" ? 3 : 14,
                    borderBottomLeftRadius: m.role === "user" ? 14 : 3,
                    background: m.role === "user" ? INK : "#FFFFFF",
                    color: m.role === "user" ? "#F5F6F7" : INK,
                    border: m.role === "user" ? "none" : "1px solid #E1E4E9",
                    fontSize: 13.5,
                    lineHeight: 1.45,
                    whiteSpace: "pre-wrap"
                  }}
                >
                  {m.text}
                </div>
              </div>
            ))}
            {loading && (
              <div style={{ display: "flex", justifyContent: "flex-start" }}>
                <div style={{ padding: "11px 15px", borderRadius: 14, borderBottomLeftRadius: 3, background: "#FFFFFF", border: "1px solid #E1E4E9", display: "flex", gap: 4 }}>
                  <span className="typing-dot" style={{ width: 5, height: 5, borderRadius: 999, background: MUTED, display: "inline-block", animationDelay: "0s" }} />
                  <span className="typing-dot" style={{ width: 5, height: 5, borderRadius: 999, background: MUTED, display: "inline-block", animationDelay: "0.15s" }} />
                  <span className="typing-dot" style={{ width: 5, height: 5, borderRadius: 999, background: MUTED, display: "inline-block", animationDelay: "0.3s" }} />
                </div>
              </div>
            )}
            {error && (
              <div style={{ alignSelf: "center", background: AMBER_SOFT, color: "#8A4A14", border: "1px solid #EAD2B3", borderRadius: 8, padding: "7px 12px", fontSize: 12.5 }}>
                {error}
              </div>
            )}
          </div>

          {!started && (
            <div style={{ padding: "0 16px 10px 16px", display: "flex", flexWrap: "wrap", gap: 6 }}>
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  onClick={() => handleSend(s)}
                  style={{
                    fontSize: 12,
                    padding: "6px 11px",
                    borderRadius: 999,
                    border: "1px solid " + CYAN,
                    background: CYAN_SOFT,
                    color: "#0B5F6B",
                    cursor: "pointer",
                    fontFamily: "inherit"
                  }}
                >
                  {s}
                </button>
              ))}
            </div>
          )}

          <div style={{ padding: "12px 16px", borderTop: "1px solid #E1E4E9", background: "#FFFFFF", display: "flex", gap: 8 }}>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Type a message…"
              style={{
                flex: 1,
                border: "1px solid #D8DBE0",
                borderRadius: 10,
                padding: "10px 13px",
                fontSize: 13.5,
                outline: "none",
                fontFamily: "inherit"
              }}
            />
            <button
              onClick={() => handleSend()}
              disabled={loading || !input.trim()}
              style={{
                background: loading || !input.trim() ? "#C7CBD1" : INK,
                color: "#fff",
                border: "none",
                borderRadius: 10,
                width: 42,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: loading || !input.trim() ? "default" : "pointer"
              }}
            >
              {loading ? <Loader2 size={17} className="mono" style={{ animation: "spin 1s linear infinite" }} /> : <Send size={17} />}
            </button>
          </div>
        </div>

        {/* Trace pane */}
        <div style={{ flex: "1 1 280px", maxWidth: 420, background: INK, color: "#EDEFF2", padding: "16px", display: "flex", flexDirection: "column", gap: 10 }}>
          <div>
            <div className="mono" style={{ fontSize: 11, letterSpacing: 1.4, color: "#8FE0EA", fontWeight: 700 }}>AGENT TRACE</div>
            <div style={{ fontSize: 11.5, color: "#8A93A1", marginTop: 3 }}>
              Every tool call the concierge makes, as it happens — this is the architecture underneath the chat.
            </div>
          </div>

          {trace.length === 0 && (
            <div style={{ fontSize: 12, color: "#5A6472", border: "1px dashed #333B47", borderRadius: 8, padding: "14px 12px" }}>
              Tool calls will show up here. Try "Book a service for my 2022 Corolla" to see check_availability and book_appointment fire, or the price-negotiation prompt to see an escalation.
            </div>
          )}

          <div style={{ display: "flex", flexDirection: "column", gap: 8, overflowY: "auto" }}>
            {trace.map((t, i) => {
              const meta = TOOL_META[t.tool] || { icon: CheckCircle2, label: t.tool, color: CYAN };
              const Icon = meta.icon;
              return (
                <div key={i} style={{ background: SURFACE, borderRadius: 8, padding: "10px 12px", borderLeft: "3px solid " + meta.color }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
                    <Icon size={13} color={meta.color} />
                    <span className="mono" style={{ fontSize: 11.5, fontWeight: 700, color: meta.color }}>{meta.label}</span>
                    <span className="mono" style={{ fontSize: 9.5, color: "#5A6472", marginLeft: "auto" }}>{formatTime(t.time)}</span>
                  </div>
                  <div className="mono" style={{ fontSize: 10, color: "#B9C0CB", wordBreak: "break-word" }}>
                    → {JSON.stringify(t.input)}
                  </div>
                  <div className="mono" style={{ fontSize: 10, color: "#6C7480", marginTop: 3, wordBreak: "break-word" }}>
                    ← {JSON.stringify(t.result)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
