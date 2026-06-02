import React, { useState, useRef, useEffect } from "react";
import { Send, MessageSquare, X, Activity, User, ShieldAlert, Cpu } from "lucide-react";
import { User as UserType, Vitals } from "../types";

interface OrchestratorChatProps {
  user: UserType;
  vitalsHistory: Vitals[];
}

interface ChatMessage {
  id: string;
  sender: "user" | "agent";
  text: string;
  timestamp: Date;
}

export default function OrchestratorChat({ user, vitalsHistory }: OrchestratorChatProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "initial",
      sender: "agent",
      text: `[ORCHESTRATOR ACTIVE] Welcome back, ${user.name}. I am the Healthcare Triage Orchestrator. I can parse your symptoms, analyze vital trend graphs, or summon sub-agents like the VITALS DIAGNOSTIC AGENT to check clinical risk status. How can I assist you today?`,
      timestamp: new Date()
    }
  ]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const msgEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    msgEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isOpen]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || isLoading) return;

    const userMsgText = input;
    const userMsg: ChatMessage = {
      id: Date.now().toString(),
      sender: "user",
      text: userMsgText,
      timestamp: new Date()
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setIsLoading(true);

    try {
      const response = await fetch("/api/agent/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: userMsgText,
          user_role: user.role,
          user_name: user.name,
          vitals_history: vitalsHistory
        })
      });

      const data = await response.json();
      if (response.ok && data.response) {
        setMessages((prev) => [
          ...prev,
          {
            id: (Date.now() + 1).toString(),
            sender: "agent",
            text: data.response,
            timestamp: new Date()
          }
        ]);
      } else {
        throw new Error(data.error || "Failed to process message");
      }
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        {
          id: (Date.now() + 1).toString(),
          sender: "agent",
          text: `[ORCHESTRATOR ERROR] I was unable to coordinate with specialized sub-agents. Details: ${err.message}. Math and clinical calculators remain online.`,
          timestamp: new Date()
        }
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <>
      {/* Floating Chat Button */}
      <button
        id="toggle-agent-chat-btn"
        onClick={() => setIsOpen(!isOpen)}
        className="fixed bottom-6 right-6 z-50 flex items-center gap-2 bg-slate-900 border border-slate-700 text-white rounded-full px-5 py-3 hover:bg-slate-800 shadow-2xl transition duration-300 transform scale-100 active:scale-95 cursor-pointer"
      >
        {isOpen ? <X className="w-5 h-5" /> : <MessageSquare className="w-5 h-5 text-emerald-400 animate-pulse" />}
        <span className="font-sans font-medium text-sm">Consult Clinical Orchestrator</span>
      </button>

      {/* Slide-over chatbot panel */}
      {isOpen && (
        <div id="orchestrator-chat-panel" className="fixed bottom-24 right-6 w-96 max-w-[calc(100vw-2rem)] h-[500px] bg-slate-950 border border-slate-800 rounded-2xl flex flex-col z-50 overflow-hidden shadow-2xl">
          {/* Header */}
          <div className="bg-slate-900 px-4 py-3.5 border-b border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="bg-emerald-950 p-1.5 rounded-lg border border-emerald-800">
                <Cpu className="w-4 h-4 text-emerald-400" />
              </div>
              <div>
                <h4 className="text-white font-sans font-medium text-sm">Orchestrator Medical Agent</h4>
                <div className="flex items-center gap-1.5 mt-0.5">
                  <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-ping"></span>
                  <p className="text-[10px] text-slate-400 font-mono">Multi-Agent Router Active</p>
                </div>
              </div>
            </div>
            <button
              onClick={() => setIsOpen(false)}
              className="text-slate-400 hover:text-white transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Messages Body */}
          <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4 bg-slate-950/50">
            {messages.map((message) => {
              const isAgent = message.sender === "agent";
              // Check for sub agent badges
              let badge = "";
              let renderedText = message.text;
              if (message.text.startsWith("[ORCHESTRATOR ACTIVE]")) {
                badge = "Orchestrator Active";
                renderedText = message.text.replace("[ORCHESTRATOR ACTIVE]", "").trim();
              } else if (message.text.startsWith("[ORCHESTRATOR RULE-BASED BACKUP]")) {
                badge = "Orchestrator Backup (Rule-Based)";
                renderedText = message.text.replace("[ORCHESTRATOR RULE-BASED BACKUP]", "").trim();
              } else if (message.text.startsWith("[VITALS DIAGNOSTIC AGENT ACTIVE]")) {
                badge = "Vitals Diagnostic Agent Active";
                renderedText = message.text.replace("[VITALS DIAGNOSTIC AGENT ACTIVE]", "").trim();
              } else if (message.text.startsWith("[VITALS DIAGNOSTIC AGENT BACKUP]")) {
                badge = "Vitals Diagnostic Backup (Rule-Based)";
                renderedText = message.text.replace("[VITALS DIAGNOSTIC AGENT BACKUP]", "").trim();
              } else if (message.text.startsWith("[TRIAGE SPECIALIST ACTIVE]")) {
                badge = "Triage Priority Specialist Active";
                renderedText = message.text.replace("[TRIAGE SPECIALIST ACTIVE]", "").trim();
              } else if (message.text.startsWith("[TRIAGE SPECIALIST BACKUP]")) {
                badge = "Triage Specialist Backup (Rule-Based)";
                renderedText = message.text.replace("[TRIAGE SPECIALIST BACKUP]", "").trim();
              } else if (message.text.startsWith("[SYSTEM MESSAGE]")) {
                badge = "System Rules Engine";
                renderedText = message.text.replace("[SYSTEM MESSAGE]", "").trim();
              }

              return (
                <div key={message.id} className={`flex flex-col ${isAgent ? "items-start" : "items-end"}`}>
                  {badge && (
                    <span className="text-[9px] font-mono font-medium tracking-wider uppercase px-2 py-0.5 rounded-md bg-slate-900 border border-slate-800 text-slate-300 mb-1 flex items-center gap-1">
                      <span className="w-1 h-1 rounded-full bg-emerald-400 animate-pulse"></span>
                      {badge}
                    </span>
                  )}
                  <div className={`p-3 rounded-xl max-w-[85%] text-sm font-sans ${
                    isAgent
                      ? "bg-slate-900 text-slate-100 rounded-tl-none border border-slate-800/80 leading-relaxed"
                      : "bg-emerald-600 text-white rounded-tr-none"
                  }`}>
                    {renderedText}
                  </div>
                  <span className="text-[10px] text-slate-500 font-mono mt-1 px-1">
                    {message.timestamp.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
              );
            })}
            {isLoading && (
              <div className="flex items-center gap-2 text-slate-400">
                <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-bounce"></span>
                <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-bounce [animation-delay:0.2s]"></span>
                <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-bounce [animation-delay:0.4s]"></span>
                <span className="text-xs font-mono text-slate-500 ml-1.5">Orchestrator Routing...</span>
              </div>
            )}
            <div ref={msgEndRef} />
          </div>

          {/* Chat Footer Input */}
          <form onSubmit={handleSend} className="p-3.5 bg-slate-900 border-t border-slate-800 flex gap-2">
            <input
              id="agent-chat-input"
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about symptoms, vitals, or score..."
              className="flex-1 bg-slate-950 border border-slate-800 text-white placeholder-slate-500 text-xs rounded-xl px-3.5 py-2.5 focus:outline-none focus:border-emerald-500 transition font-sans"
            />
            <button
              id="send-agent-chat-btn"
              type="submit"
              disabled={isLoading || !input.trim()}
              className="bg-emerald-600 text-white p-2.5 rounded-xl hover:bg-emerald-500 transition disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center cursor-pointer"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}
    </>
  );
}
