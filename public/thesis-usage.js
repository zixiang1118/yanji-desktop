import { buildContextUsage, estimateTextTokens } from './context-meter.js';

const tokens = value => Number.isSafeInteger(value) && value >= 0 ? value : null;

export function thesisRequestContext(request, model, usage) {
  const context = buildContextUsage({ request, model });
  const reported = tokens(usage?.prompt_tokens);
  return {
    model: request.model || model.model,
    input: reported ?? context.inputTokens,
    estimated: reported === null,
    limit: context.contextTokens,
    reserve: context.outputReserve
  };
}

export function thesisRequestUsage(context, response, text) {
  const actualInput = tokens(response?.prompt_tokens);
  const actualOutput = tokens(response?.completion_tokens);
  const actualTotal = tokens(response?.total_tokens) ?? (actualInput !== null && actualOutput !== null ? actualInput + actualOutput : null);
  if (actualTotal !== null) {
    return {
      requests:1, reported:1, estimated:0, unknown:0, total:actualTotal,
      input:actualInput ?? context.input, output:actualOutput ?? estimateTextTokens(text),
      approximateBreakdown:actualInput === null || actualOutput === null ? 1 : 0
    };
  }
  if (text) {
    const output = estimateTextTokens(text);
    return { requests:1, reported:0, estimated:1, unknown:0, input:context.input, output, total:context.input + output, approximateBreakdown:1 };
  }
  return { requests:1, reported:0, estimated:0, unknown:1, total:0, input:0, output:0, approximateBreakdown:0 };
}

export function addThesisUsage(previous, added) {
  return Object.fromEntries(Object.entries(added).map(([key, value]) => [key, (tokens(previous?.[key]) ?? 0) + value]));
}

