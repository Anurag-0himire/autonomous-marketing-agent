import { useState, type FormEvent } from "react";
import {
  ApiError,
  generateCompanyAiTest,
  type AiGenerationResult,
  type CompanyContext,
} from "../../lib/api";
import { DashboardPanel, EmptyState, PageHeading } from "./DashboardPrimitives";

const fieldClass =
  "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 disabled:bg-slate-100";

function messageFor(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Could not generate content. Please try again.";
}

export function AiContentStudioPage({ context }: { context: CompanyContext }) {
  const [prompt, setPrompt] = useState("");
  const [result, setResult] = useState<AiGenerationResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [pendingOperationId, setPendingOperationId] = useState<string | null>(null);
  const canGenerate = context.permissions.includes("resources:write");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canGenerate || loading) return;

    const operationId = pendingOperationId ?? crypto.randomUUID();
    setPendingOperationId(operationId);
    setLoading(true);
    setError("");
    setResult(null);
    try {
      const generated = await generateCompanyAiTest(
        context.company.id,
        prompt,
        operationId,
      );
      setResult(generated);
      setPendingOperationId(null);
    } catch (requestError) {
      setError(messageFor(requestError));
      if (requestError instanceof ApiError) setPendingOperationId(null);
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <PageHeading
        eyebrow="AI content studio"
        title="Brand-aware generation test"
        description={`Try a short marketing request for ${context.company.name}. Generation uses this workspace's saved brand profile and is not saved as content.`}
      />

      {!canGenerate ? (
        <EmptyState
          title="Generation permission required"
          description="An authorized workspace administrator or editor can run AI generation tests."
        />
      ) : (
        <div className="space-y-5">
          <DashboardPanel
            title="Test a marketing request"
            description="The request is sent to the server-side Gemini integration. Prompts and generated text are not stored by this application."
          >
            <form className="space-y-4" onSubmit={(event) => void handleSubmit(event)}>
              <label className="block text-sm font-medium text-slate-700" htmlFor="ai-test-prompt">
                What would you like to create?
                <textarea
                  className={fieldClass}
                  id="ai-test-prompt"
                  maxLength={2_000}
                  onChange={(event) => {
                    setPrompt(event.target.value);
                    setPendingOperationId(null);
                  }}
                  placeholder="For example: Write a short social post introducing one of our services."
                  required
                  rows={5}
                  value={prompt}
                  disabled={loading}
                />
              </label>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-500">
                  {prompt.length}/2,000 characters · A saved brand profile is required.
                </p>
                <button
                  className="rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
                  disabled={loading || prompt.trim().length === 0}
                  type="submit"
                >
                  {loading ? "Generating…" : "Generate test"}
                </button>
              </div>
            </form>
          </DashboardPanel>

          {loading && (
            <p aria-live="polite" className="rounded-lg border border-indigo-200 bg-indigo-50 p-3 text-sm text-indigo-800">
              Generating a response for this workspace…
            </p>
          )}

          {error && (
            <p aria-live="polite" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
              {error}
            </p>
          )}

          {result && (
            <DashboardPanel title="Generated response">
              <div className="whitespace-pre-wrap break-words rounded-xl bg-slate-50 p-4 text-sm leading-7 text-slate-800">
                {result.text}
              </div>
              <p className="mt-4 text-xs text-slate-500">
                Model: {result.usage.model} · {result.usage.requestCount} request
                {result.usage.requestCount === 1 ? "" : "s"}
                {result.usage.inputTokens !== undefined &&
                  ` · ${result.usage.inputTokens} input tokens`}
                {result.usage.outputTokens !== undefined &&
                  ` · ${result.usage.outputTokens} output tokens`}
              </p>
            </DashboardPanel>
          )}
        </div>
      )}
    </>
  );
}
