
import { useState } from "react";
import { IconAlert, IconArrowRight } from "@/components/icons";
import { API_BASE_URL, sendProxyPrompt, type ProxyResult } from "@/lib/api";

const MODELS = ["gpt-4o", "gpt-4o-mini"] as const;
type Model = (typeof MODELS)[number];

type ResponseState =
  | { kind: "idle" }
  | { kind: "pending" }
  | { kind: "reply"; reply: string }
  | { kind: "blocked"; message: string }
  | { kind: "error"; message: string };

export default function CustomPromptBox() {
  const [prompt, setPrompt] = useState("");
  const [model, setModel] = useState<Model>("gpt-4o");
  const [response, setResponse] = useState<ResponseState>({ kind: "idle" });
  const [showSdk, setShowSdk] = useState(false);

  const pending = response.kind === "pending";

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = prompt.trim();
    if (!trimmed || pending) return;

    setResponse({ kind: "pending" });

    try {
      const result: ProxyResult = await sendProxyPrompt(
        "custom-tester",
        model,
        trimmed,
      );
      if (result.ok) {
        setResponse({ kind: "reply", reply: result.reply });
      } else if (result.blocked) {
        setResponse({ kind: "blocked", message: result.message });
      } else {
        setResponse({ kind: "error", message: result.message });
      }
    } catch (error) {
      setResponse({
        kind: "error",
        message: error instanceof Error ? error.message : "Proxy unreachable",
      });
    }
  };

  return (
    <section
      aria-labelledby="custom-test-heading"
      className="flex min-h-[352px] flex-col rounded-card border border-hairline bg-surface p-6"
    >
      <h2
        id="custom-test-heading"
        className="text-[18px] font-semibold leading-[24px] text-ink"
      >
        Custom Test
      </h2>

      <form onSubmit={onSubmit} className="mt-6">
        <label htmlFor="custom-prompt" className="sr-only">
          Prompt
        </label>
        <textarea
          id="custom-prompt"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          rows={3}
          spellCheck={false}
          placeholder="Prompt"
          className="w-full resize-none rounded-lg bg-paper px-4 py-3 text-[14px] leading-[20px] text-ink placeholder:text-muted focus:outline-none"
        />

        <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
          <div
            role="radiogroup"
            aria-label="Model"
            className="flex items-center gap-2"
          >
            {MODELS.map((option) => {
              const selected = option === model;
              return (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setModel(option)}
                  className={`rounded-lg border px-3 py-2 font-mono text-[14px] leading-[20px] transition-colors ${
                    selected
                      ? "border-ink bg-ink text-surface"
                      : "border-hairline bg-surface text-muted hover:border-muted hover:text-ink"
                  }`}
                >
                  {option}
                </button>
              );
            })}
          </div>

          <button
            type="submit"
            disabled={pending || prompt.trim().length === 0}
            className="inline-flex items-center gap-2 rounded-lg bg-signal px-4 py-2 text-[14px] font-medium leading-[20px] text-surface transition-colors hover:bg-signal/90 disabled:bg-hairline disabled:text-muted"
          >
            {pending ? "Sending" : "Send"}
            <IconArrowRight />
          </button>
        </div>
      </form>

      <div aria-live="polite" className="mt-4 flex-1">
        {response.kind === "reply" && (
          <p className="max-h-48 overflow-y-auto whitespace-pre-wrap text-[14px] leading-[20px] text-ink">
            {response.reply || "Empty response"}
          </p>
        )}

        {response.kind === "blocked" && (
          <p className="flex items-start gap-2 text-[14px] leading-[20px] text-signal">
            <IconAlert />
            <span>{response.message}</span>
          </p>
        )}

        {response.kind === "error" && (
          <p className="text-[14px] leading-[20px] text-muted">
            {response.message}
          </p>
        )}
      </div>

      <div className="mt-4 border-t border-hairline pt-3">
        <button
          type="button"
          onClick={() => setShowSdk((v) => !v)}
          className="font-mono text-[12px] text-muted transition-colors hover:text-ink"
        >
          {showSdk ? "Hide" : "Connect"} Real Agent (OpenAI SDK / LangChain)
        </button>
        {showSdk && (
          <pre className="mt-2 overflow-x-auto rounded-lg bg-paper p-3 font-mono text-[11px] leading-[18px] text-ink">
{`from openai import OpenAI
client = OpenAI(
    base_url="${API_BASE_URL}/proxy/v1",
    api_key="YOUR_PROVIDER_KEY",  # or "demo"
    default_headers={"X-Agent-ID": "my-prod-agent"},
)`}
          </pre>
        )}
      </div>
    </section>
  );
}
