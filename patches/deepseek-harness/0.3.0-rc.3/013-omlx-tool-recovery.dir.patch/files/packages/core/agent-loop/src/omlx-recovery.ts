import { expandAssistantStream, type AssistantStreamRecord, type GenerateOptions, type LlmFailure } from '@deepseek-ai/dsh-llm'

// Only the release's terminal, pre-dispatch Responses error may trigger repair.
// Neither rejected arguments nor provider-controlled prose become instructions.
const hints = new Map([
  ['orphan_parameter', 'The previous argument was outside a function call.'],
  ['missing_close', 'The previous call was unfinished.'],
  ['malformed_envelope', 'The previous tool-call structure was invalid.'],
  ['unknown_tool', 'The previous tool name was not declared.'],
  ['invalid_json', 'The previous arguments were not valid JSON.'],
  ['missing_required', 'A required argument was missing.'],
  ['wrong_type', 'An argument had the wrong type.'],
  ['unexpected_field', 'Remove undeclared arguments.'],
  ['invalid_value', 'Use values allowed by the declared schema.'],
  ['duplicate_field', 'Supply each argument only once.'],
])

export function toolCorrection(
  request: GenerateOptions,
  failure: LlmFailure,
  stream: readonly AssistantStreamRecord[],
  rejected: Set<string>,
): string | undefined {
  if (request.provider !== 'omlx' || !request.tools?.some(tool => tool.name === 'run_code')
    || failure.code !== 'PI_AI_ERROR' || (failure.status !== undefined && failure.status !== 200)) return
  const match = /^(invalid_tool_call|incomplete_tool_call): NC_V41_NO_CALL_V2\/([a-z_]+)\/([0-9a-f]{32}): No tool call was issued\.$/.exec(failure.message)
  if (!match) return
  const [, code, reason, fingerprint] = match
  const hint = hints.get(reason!)
  const incomplete = reason === 'orphan_parameter' || reason === 'missing_close'
  if (!hint || incomplete !== (code === 'incomplete_tool_call') || rejected.has(fingerprint!)) return

  // Reasoning and whitespace can precede a rejection. A partially emitted call,
  // visible answer or any other payload makes automatic replacement ambiguous.
  for (const { chunk } of expandAssistantStream(stream)) {
    if (chunk.type === 'block-start' && chunk.blockType !== 'text' && chunk.blockType !== 'reasoning') return
    if (chunk.type === 'tool-call-delta' || (chunk.type === 'text-delta' && chunk.text.trim())) return
    if (chunk.type === 'block-end' && chunk.block.type !== 'reasoning'
      && (chunk.block.type !== 'text' || chunk.block.text.trim())) return
  }

  rejected.add(fingerprint!)
  return [
    'The last generation issued no tool call.', hint,
    'Regenerate the intended call using the available tool definitions. For run_code provide both code and description as strings.',
    'Do not repeat actions from earlier tool results. Do not print tool markup as text.',
  ].join(' ')
}
